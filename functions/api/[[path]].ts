type Env = { DB: any; PREVIEW_DB?: any; M101_BOOTSTRAP_KEY?: string; M101_DATA_KEY?: string };
type UserRow = { id: string; email: string; username: string; display_name: string; role: 'admin' | 'member'; account_status: 'active' | 'suspended'; local_password_set: number; password_hash: string; password_salt: string; created_at: string; pin_hash?: string | null; pin_salt?: string | null };

const COOKIE_NAME = 'm101_session';
// Sessions expire after 12 hours without activity, and never run longer than 7 days in total.
const SESSION_IDLE_SECONDS = 60 * 60 * 12;
const SESSION_SECONDS = 60 * 60 * 24 * 7;
// Cloudflare Workers WebCrypto rejects PBKDF2 iteration counts above 100,000.
const PBKDF2_ITERATIONS = 100000;

function json(data: unknown, status = 200, headers: HeadersInit = {}) {
  const responseHeaders = new Headers(headers);
  responseHeaders.set('Content-Type', 'application/json; charset=utf-8');
  responseHeaders.set('Cache-Control', 'no-store');
  responseHeaders.set('X-Content-Type-Options', 'nosniff');
  responseHeaders.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  responseHeaders.set('X-Frame-Options', 'DENY');
  responseHeaders.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  return new Response(JSON.stringify(data), { status, headers: responseHeaders });
}

function getCookie(request: Request, name: string) {
  const value = request.headers.get('Cookie') || '';
  const entry = value.split(';').map((part) => part.trim()).find((part) => part.startsWith(name + '='));
  return entry ? entry.slice(name.length + 1) : null;
}

function toBase64Url(bytes: Uint8Array) {
  let binary = '';
  bytes.forEach((byte) => { binary += String.fromCharCode(byte); });
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

// Field-level encryption for credential fields stored inside the records JSON.
// Requires the M101_DATA_KEY secret (base64 of 32 random bytes). Without it,
// values are stored as before so the app keeps working until the key is set.
const SECRET_FIELDS = ['password', 'eFilingCode', 'ssoCode'] as const;
const ENC_PREFIX = 'enc:v1:';

async function getDataKey(env: Env): Promise<CryptoKey | null> {
  if (!env.M101_DATA_KEY) return null;
  const raw = Uint8Array.from(atob(env.M101_DATA_KEY.trim()), (char) => char.charCodeAt(0));
  if (raw.length !== 32) return null;
  return crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
}

async function encryptSecret(key: CryptoKey, value: string) {
  if (!value || value.startsWith(ENC_PREFIX)) return value;
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(value)));
  const packed = new Uint8Array(iv.length + cipher.length);
  packed.set(iv, 0);
  packed.set(cipher, iv.length);
  return ENC_PREFIX + toBase64Url(packed);
}

async function decryptSecret(key: CryptoKey | null, value: string) {
  if (!value || !value.startsWith(ENC_PREFIX) || !key) return value;
  try {
    const packed = fromBase64Url(value.slice(ENC_PREFIX.length));
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: packed.slice(0, 12) }, key, packed.slice(12));
    return new TextDecoder().decode(plain);
  } catch {
    // Leave undecryptable values untouched rather than dropping them.
    return value;
  }
}

async function transformSecrets(records: Array<Record<string, unknown>>, transform: (value: string) => Promise<string>) {
  const out: Array<Record<string, unknown>> = [];
  for (const record of records) {
    const copy: Record<string, unknown> = { ...record };
    for (const field of SECRET_FIELDS) {
      if (typeof copy[field] === 'string') copy[field] = await transform(copy[field] as string);
    }
    out.push(copy);
  }
  return out;
}

function fromBase64Url(value: string) {
  const normalized = value.replace(/-/g, '+').replace(/_/g, '/');
  const binary = atob(normalized + '='.repeat((4 - normalized.length % 4) % 4));
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

function randomToken(bytes = 32) {
  const value = new Uint8Array(bytes);
  crypto.getRandomValues(value);
  return toBase64Url(value);
}

async function digest(value: string) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return toBase64Url(new Uint8Array(bytes));
}

async function hashPassword(password: string, salt = randomToken(16), iterations = PBKDF2_ITERATIONS, onStage?: (stage: string) => void) {
  onStage?.('hash-import-key');
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  onStage?.('hash-derive-bits');
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt: fromBase64Url(salt), iterations, hash: 'SHA-256' }, key, 256);
  onStage?.('hash-encode-result');
  return { salt, hash: toBase64Url(new Uint8Array(bits)) };
}

function constantTimeEqual(a: string, b: string) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function sessionCookie(token: string) {
  return `${COOKIE_NAME}=${token}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${SESSION_SECONDS}`;
}

async function getUser(request: Request, env: Env): Promise<UserRow | null> {
  const token = getCookie(request, COOKIE_NAME);
  if (!token) return null;
  const tokenHash = await digest(token);
  const row = await env.DB.prepare(
    "SELECT u.id, u.email, u.username, u.display_name, u.role, u.account_status, u.local_password_set, u.password_hash, u.password_salt, s.created_at AS session_created_at, s.expires_at AS session_expires_at FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > ? AND u.account_status = 'active' AND u.local_password_set = 1"
  ).bind(tokenHash, Math.floor(Date.now() / 1000)).first();
  if (!row) return null;
  // Sliding idle timeout: active use pushes expiry forward, but the absolute cap from login still applies.
  const nowSec = Math.floor(Date.now() / 1000);
  const createdMs = Date.parse(String((row as { session_created_at?: string }).session_created_at || ''));
  const absoluteCap = Number.isFinite(createdMs) ? Math.floor(createdMs / 1000) + SESSION_SECONDS : nowSec + SESSION_IDLE_SECONDS;
  const currentExpiry = Number((row as { session_expires_at?: number }).session_expires_at || 0);
  if (currentExpiry - nowSec < SESSION_IDLE_SECONDS - 300) {
    const nextExpiry = Math.min(nowSec + SESSION_IDLE_SECONDS, absoluteCap);
    if (nextExpiry <= nowSec) return null;
    await env.DB.prepare('UPDATE sessions SET expires_at = ? WHERE token_hash = ?').bind(nextExpiry, tokenHash).run();
  }
  return row;
}

function publicUser(user: UserRow) {
  return { id: user.id, username: user.username, displayName: user.display_name, role: user.role };
}


type WorkspaceAccess = { user: UserRow; workspaceId: string; membershipType: 'owner' | 'collaborator' };

async function getWorkspaceAccess(user: UserRow, env: Env): Promise<WorkspaceAccess | null> {
  const row = await env.DB.prepare(
    "SELECT wm.workspace_id, wm.membership_type FROM workspace_memberships wm JOIN workspaces w ON w.id = wm.workspace_id WHERE wm.user_id = ? AND wm.status = 'active' AND w.status = 'active' ORDER BY CASE wm.membership_type WHEN 'owner' THEN 0 ELSE 1 END LIMIT 1"
  ).bind(user.id).first() as { workspace_id?: string; membership_type?: 'owner' | 'collaborator' } | null;
  if (!row?.workspace_id || !row.membership_type) return null;
  return { user, workspaceId: String(row.workspace_id), membershipType: row.membership_type };
}


async function migratePreviewWorkspace(env: Env, authenticatedOwner: UserRow) {
  if (!env.PREVIEW_DB || authenticatedOwner.role !== 'admin') throw new Error('Preview account migration is unavailable');
  const migrationKey = 'preview_workspace_migration_v1';
  const alreadyMigrated = await env.DB.prepare('SELECT config_value FROM app_config WHERE config_key = ?').bind(migrationKey).first();
  if (alreadyMigrated) return;

  const workspaceId = 'm101-primary-workspace';
  const previewUsersResult = await env.PREVIEW_DB.prepare('SELECT * FROM users').all();
  const previewUsers = (previewUsersResult.results || []) as UserRow[];
  const previewOwner = previewUsers.find((user) => user.id === authenticatedOwner.id && user.role === 'admin' && Number(user.local_password_set) === 1);
  if (!previewOwner) throw new Error('Preview Owner account mapping could not be verified');

  const [previewWorkspace, productionWorkspace, previewDirectoryResult, productionDirectoryResult] = await Promise.all([
    env.PREVIEW_DB.prepare('SELECT * FROM workspaces WHERE id = ? AND status = ?').bind(workspaceId, 'active').first(),
    env.DB.prepare('SELECT * FROM workspaces WHERE id = ? AND status = ?').bind(workspaceId, 'active').first(),
    env.PREVIEW_DB.prepare('SELECT fiscal_year, records, revision, updated_at FROM workspace_directory_year_data WHERE workspace_id = ? ORDER BY fiscal_year').bind(workspaceId).all(),
    env.DB.prepare('SELECT fiscal_year, records, revision, updated_at FROM workspace_directory_year_data WHERE workspace_id = ? ORDER BY fiscal_year').bind(workspaceId).all(),
  ]);
  if (!previewWorkspace || !productionWorkspace) throw new Error('M101 workspace mapping could not be verified');

  const previewDirectory = (previewDirectoryResult.results || []) as Array<{ fiscal_year: string; records: string; revision: number; updated_at: string }>;
  const productionDirectory = (productionDirectoryResult.results || []) as Array<{ fiscal_year: string; records: string; revision: number; updated_at: string }>;
  const productionByYear = new Map(productionDirectory.map((row) => [String(row.fiscal_year), row]));
  const idMap = new Map<string, string>();
  const directoryWrites: Array<{ fiscalYear: string; records: unknown[]; revision: number; updatedAt: string; insert: boolean }> = [];
  let previewRecordCount = 0;
  let matchedRecordCount = 0;
  let newRecordCount = 0;
  let previewFieldCount = 0;
  const normalize = (value: unknown) => String(value || '').replace(/\s+/g, '').toLowerCase();

  for (const previewRow of previewDirectory) {
    const fiscalYear = String(previewRow.fiscal_year);
    const currentRow = productionByYear.get(fiscalYear);
    const productionRecords = currentRow ? JSON.parse(String(currentRow.records || '[]')) as Array<Record<string, unknown>> : [];
    const previewRecords = JSON.parse(String(previewRow.records || '[]')) as Array<Record<string, unknown>>;
    const byName = new Map<string, Array<Record<string, unknown>>>();
    const byTaxId = new Map<string, Array<Record<string, unknown>>>();
    const addIndex = (index: Map<string, Array<Record<string, unknown>>>, key: string, record: Record<string, unknown>) => {
      if (!key) return;
      const rows = index.get(key) || [];
      rows.push(record);
      index.set(key, rows);
    };
    for (const record of productionRecords) {
      addIndex(byName, normalize(record.companyName), record);
      addIndex(byTaxId, normalize(record.taxId), record);
    }
    const existingIds = new Set(productionRecords.map((record) => String(record.id || '')));
    for (const record of previewRecords) {
      previewRecordCount++;
      const previewId = String(record.id || '');
      // Preview and Production were created from the same M101 dataset, so preserve
      // exact record identity first (important for rows already safely merged).
      let target = previewId ? productionRecords.find((item) => String(item.id || '') === previewId) || null : null;
      if (!target) {
        const nameMatches = byName.get(normalize(record.companyName)) || [];
        target = nameMatches.length === 1 ? nameMatches[0] : null;
      }
      if (!target) {
        const taxMatches = byTaxId.get(normalize(record.taxId)) || [];
        if (taxMatches.length === 1) target = taxMatches[0];
      }
      if (target) {
        matchedRecordCount++;
        idMap.set(previewId, String(target.id || previewId));
        for (const [key, value] of Object.entries(record)) {
          if (key === 'id' || key === 'createdAt') continue;
          // Preview is the source of truth for fields it actually contains.
          // Keep Production values only where Preview has no value.
          if (value !== undefined && value !== null && value !== '') {
            target[key] = value;
            previewFieldCount++;
          }
        }
      } else {
        if (!previewId || existingIds.has(previewId)) throw new Error('Preview business ID conflicts with Production data');
        const copy = { ...record };
        productionRecords.push(copy);
        existingIds.add(previewId);
        idMap.set(previewId, previewId);
        addIndex(byName, normalize(copy.companyName), copy);
        addIndex(byTaxId, normalize(copy.taxId), copy);
        newRecordCount++;
      }
    }
    directoryWrites.push({
      fiscalYear,
      records: productionRecords,
      revision: currentRow ? Number(currentRow.revision || 1) + 1 : Math.max(1, Number(previewRow.revision || 1)),
      updatedAt: new Date().toISOString(),
      insert: !currentRow,
    });
  }

  const statements: any[] = [];
  for (const row of directoryWrites) {
    if (row.insert) {
      statements.push(env.DB.prepare(
        'INSERT INTO workspace_directory_year_data (workspace_id, fiscal_year, records, revision, updated_by, updated_at) VALUES (?, ?, ?, ?, ?, ?)'
      ).bind(workspaceId, row.fiscalYear, JSON.stringify(row.records), row.revision, previewOwner.id, row.updatedAt));
    } else {
      statements.push(env.DB.prepare(
        'UPDATE workspace_directory_year_data SET records = ?, revision = ?, updated_by = ?, updated_at = ? WHERE workspace_id = ? AND fiscal_year = ?'
      ).bind(JSON.stringify(row.records), row.revision, previewOwner.id, row.updatedAt, workspaceId, row.fiscalYear));
    }
  }

  for (const user of previewUsers) {
    if (user.id === previewOwner.id) {
      statements.push(env.DB.prepare(
        "UPDATE users SET username = ?, password_hash = ?, password_salt = ?, pin_hash = ?, pin_salt = ?, account_status = 'active', local_password_set = 1 WHERE id = ? AND role = 'admin'"
      ).bind(user.username, user.password_hash, user.password_salt, user.pin_hash || null, user.pin_salt || null, user.id));
      continue;
    }
    const existing = await env.DB.prepare('SELECT id FROM users WHERE id = ?').bind(user.id).first();
    if (existing) {
      statements.push(env.DB.prepare(
        "UPDATE users SET username = ?, password_hash = ?, password_salt = ?, pin_hash = ?, pin_salt = ?, account_status = ?, local_password_set = ? WHERE id = ?"
      ).bind(user.username, user.password_hash, user.password_salt, user.pin_hash || null, user.pin_salt || null, user.account_status, Number(user.local_password_set), user.id));
    } else {
      const conflict = await env.DB.prepare('SELECT id FROM users WHERE username = ? COLLATE NOCASE OR email = ? COLLATE NOCASE LIMIT 1')
        .bind(user.username, user.email).first();
      if (conflict) throw new Error('Preview user identity conflicts with an existing Production account');
      statements.push(env.DB.prepare(
        'INSERT INTO users (id, email, display_name, role, password_hash, password_salt, created_at, pin_hash, pin_salt, username, account_status, local_password_set) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
      ).bind(user.id, user.email, user.display_name, user.role, user.password_hash, user.password_salt, user.created_at, user.pin_hash || null, user.pin_salt || null, user.username, user.account_status, Number(user.local_password_set)));
    }
  }

  const [memberships, groups, groupMembers, assignments, grants, invitations, audits, annualTasks] = await Promise.all([
    env.PREVIEW_DB.prepare('SELECT * FROM workspace_memberships WHERE workspace_id = ?').bind(workspaceId).all(),
    env.PREVIEW_DB.prepare('SELECT * FROM business_relationship_groups WHERE workspace_id = ?').bind(workspaceId).all(),
    env.PREVIEW_DB.prepare('SELECT gm.* FROM business_relationship_group_memberships gm JOIN business_relationship_groups g ON g.id = gm.group_id WHERE g.workspace_id = ?').bind(workspaceId).all(),
    env.PREVIEW_DB.prepare('SELECT * FROM business_assignments WHERE workspace_id = ?').bind(workspaceId).all(),
    env.PREVIEW_DB.prepare('SELECT * FROM business_credential_grants WHERE workspace_id = ?').bind(workspaceId).all(),
    env.PREVIEW_DB.prepare('SELECT * FROM workspace_invitations WHERE workspace_id = ?').bind(workspaceId).all(),
    env.PREVIEW_DB.prepare('SELECT * FROM audit_events WHERE workspace_id = ?').bind(workspaceId).all(),
    env.PREVIEW_DB.prepare('SELECT * FROM annual_tasks WHERE workspace_id = ?').bind(workspaceId).all(),
  ]);

  for (const item of memberships.results || []) {
    statements.push(env.DB.prepare(
      'INSERT OR REPLACE INTO workspace_memberships (id, workspace_id, user_id, membership_type, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
    ).bind(item.id, item.workspace_id, item.user_id, item.membership_type, item.status, item.created_at, item.updated_at));
  }
  for (const item of groups.results || []) {
    statements.push(env.DB.prepare(
      'INSERT OR REPLACE INTO business_relationship_groups (id, workspace_id, name, created_at, updated_at) VALUES (?, ?, ?, ?, ?)'
    ).bind(item.id, item.workspace_id, item.name, item.created_at, item.updated_at));
  }
  for (const item of groupMembers.results || []) {
    statements.push(env.DB.prepare(
      'INSERT OR REPLACE INTO business_relationship_group_memberships (group_id, business_id, created_at) VALUES (?, ?, ?)'
    ).bind(item.group_id, idMap.get(String(item.business_id)) || item.business_id, item.created_at));
  }
  for (const item of assignments.results || []) {
    statements.push(env.DB.prepare(
      'INSERT OR REPLACE INTO business_assignments (id, workspace_id, business_id, user_id, assigned_by, created_at) VALUES (?, ?, ?, ?, ?, ?)'
    ).bind(item.id, item.workspace_id, idMap.get(String(item.business_id)) || item.business_id, item.user_id, item.assigned_by, item.created_at));
  }
  for (const item of grants.results || []) {
    statements.push(env.DB.prepare(
      'INSERT OR REPLACE INTO business_credential_grants (id, workspace_id, business_id, user_id, granted_by, created_at) VALUES (?, ?, ?, ?, ?, ?)'
    ).bind(item.id, item.workspace_id, idMap.get(String(item.business_id)) || item.business_id, item.user_id, item.granted_by, item.created_at));
  }
  for (const item of invitations.results || []) {
    statements.push(env.DB.prepare(
      'INSERT OR REPLACE INTO workspace_invitations (id, workspace_id, email, token_hash, expires_at, invited_by, accepted_by, accepted_at, revoked_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    ).bind(item.id, item.workspace_id, item.email, item.token_hash, item.expires_at, item.invited_by, item.accepted_by, item.accepted_at, item.revoked_at, item.created_at));
  }
  for (const item of audits.results || []) {
    statements.push(env.DB.prepare(
      'INSERT OR IGNORE INTO audit_events (id, workspace_id, actor_user_id, action, resource_type, resource_id, metadata_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
    ).bind(item.id, item.workspace_id, item.actor_user_id, item.action, item.resource_type, idMap.get(String(item.resource_id || '')) || item.resource_id, item.metadata_json, item.created_at));
  }
  for (const item of annualTasks.results || []) {
    statements.push(env.DB.prepare(
      'INSERT OR REPLACE INTO annual_tasks (id, fiscal_year, business_id, business_name, task_code, task_name, status, due_date, note, created_by, updated_by, created_at, updated_at, workspace_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    ).bind(item.id, item.fiscal_year, idMap.get(String(item.business_id)) || item.business_id, item.business_name, item.task_code, item.task_name, item.status, item.due_date, item.note, item.created_by, item.updated_by, item.created_at, item.updated_at, workspaceId));
  }

  // Preview workspace metadata is authoritative; retain Production's database identity.
  const now = new Date().toISOString();
  statements.push(env.DB.prepare('UPDATE workspaces SET name = ?, owner_user_id = ?, status = ?, directory_revision = ?, directory_write_token = NULL, updated_at = ? WHERE id = ?')
    .bind(previewWorkspace.name, previewWorkspace.owner_user_id, previewWorkspace.status, Math.max(Number(productionWorkspace.directory_revision || 1), Number(previewWorkspace.directory_revision || 1)) + 1, now, workspaceId));
  statements.push(env.DB.prepare('DELETE FROM sessions'));
  statements.push(env.DB.prepare('DELETE FROM auth_rate_limit_attempts'));
  statements.push(env.DB.prepare('INSERT OR REPLACE INTO app_config (config_key, config_value, updated_at) VALUES (?, ?, ?)')
    .bind(migrationKey, JSON.stringify({ migratedAt: now, previewRecords: previewRecordCount, matchedRecords: matchedRecordCount, newRecords: newRecordCount, previewFieldsApplied: previewFieldCount, users: previewUsers.length }), now));

  // Keep each D1 transaction below the statement limit. All imported rows are
  // idempotent upserts, so a retry can safely resume after a partial run.
  for (let offset = 0; offset < statements.length; offset += 80) {
    const result = await env.DB.batch(statements.slice(offset, offset + 80));
    if (result.some((item: { success?: boolean }) => item.success === false)) throw new Error('Preview workspace migration did not complete');
  }
  return { previewRecords: previewRecordCount, matchedRecords: matchedRecordCount, newRecords: newRecordCount, previewFieldsApplied: previewFieldCount, users: previewUsers.length };
}

async function findWorkspaceBusiness(workspaceId: string, businessId: string, env: Env): Promise<{ id: string; companyName: string } | null> {
  const result = await env.DB.prepare(
    'SELECT records FROM workspace_directory_year_data WHERE workspace_id = ?'
  ).bind(workspaceId).all();
  for (const row of result.results || []) {
    let records: unknown;
    try { records = JSON.parse(String((row as { records?: string }).records || '[]')); }
    catch { continue; }
    if (!Array.isArray(records)) continue;
    const match = records.find((record: unknown) => record && typeof record === 'object'
      && String((record as { id?: unknown }).id || '') === businessId);
    if (match) {
      const companyName = String((match as { companyName?: unknown }).companyName || '').trim();
      if (companyName) return { id: businessId, companyName };
    }
  }
  return null;
}

async function requireWorkspaceAccess(request: Request, env: Env): Promise<WorkspaceAccess | null> {
  const user = await getUser(request, env);
  if (!user) return null;
  return getWorkspaceAccess(user, env);
}

async function requireUser(request: Request, env: Env) {
  const user = await getUser(request, env);
  return user;
}

function isSameOriginMutation(request: Request, url: URL) {
  const origin = request.headers.get('Origin');
  if (origin && origin !== url.origin) return false;
  const fetchSite = request.headers.get('Sec-Fetch-Site');
  if (fetchSite === 'cross-site') return false;
  // Browser fetch requests for state changes should carry Origin. Reject ambiguous
  // browser requests rather than silently accepting a cross-site form submission.
  if (!origin && fetchSite !== 'same-origin') return false;
  return true;
}

export async function onRequest(context: { request: Request; env: Env }) {
  const { request, env } = context;
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, '') || '/';
  if (!path.startsWith('/api/')) return new Response('Not found', { status: 404 });
  if (request.method === 'OPTIONS') return new Response(null, { status: 204 });
  if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(request.method) && !isSameOriginMutation(request, url)) {
    return json({ error: 'คำขอไม่ผ่านการตรวจสอบแหล่งที่มา กรุณาโหลดหน้าเว็บใหม่' }, 403);
  }

  let bootstrapStage = 'request';
  try {
    if (path === '/api/health' && request.method === 'GET') {
      await env.DB.prepare('SELECT 1 AS ok').first();
      return json({ ok: true, database: 'connected' });
    }

    if (path === '/api/auth/bootstrap-status' && request.method === 'GET') {
      const row = await env.DB.prepare('SELECT COUNT(*) AS count FROM users').first() as { count?: number } | null;
      const userCount = Number(row?.count || 0);
      const existingOwner = userCount > 0 ? await env.DB.prepare(
        "SELECT u.id, u.username FROM users u JOIN workspace_memberships wm ON wm.user_id = u.id JOIN workspaces w ON w.id = wm.workspace_id WHERE u.role = 'admin' AND u.local_password_set = 0 AND u.account_status = 'active' AND wm.membership_type = 'owner' AND wm.status = 'active' AND w.status = 'active' LIMIT 1"
      ).first() : null;
      const needsBootstrap = userCount === 0 || (Boolean(existingOwner) && !env.PREVIEW_DB);
      return json({ needsBootstrap, bootstrapReady: Boolean(env.M101_BOOTSTRAP_KEY), bootstrapMode: userCount === 0 ? 'create' : existingOwner ? 'claim-existing-owner' : 'unavailable' });
    }

    if (path === '/api/auth/bootstrap' && request.method === 'POST') {
      bootstrapStage = 'read-request';
      const body = await request.json() as { username?: string; password?: string; passwordConfirm?: string; bootstrapKey?: string };
      if (!env.M101_BOOTSTRAP_KEY) return json({ error: 'ระบบยังไม่ได้เปิดการตั้งค่า Owner ครั้งแรก' }, 503);
      bootstrapStage = 'cleanup-rate-limit';
      const nowSeconds = Math.floor(Date.now() / 1000);
      await env.DB.prepare('DELETE FROM auth_rate_limit_attempts WHERE attempted_at <= ?').bind(nowSeconds - 15 * 60).run();
      const bootstrapIp = request.headers.get('CF-Connecting-IP') || 'unknown-client';
      const bootstrapAttemptKey = await digest(`bootstrap:${bootstrapIp}`);
      bootstrapStage = 'reserve-rate-limit';
      const bootstrapReservation = await env.DB.prepare(
        'INSERT INTO auth_rate_limit_attempts (attempt_key, attempted_at) SELECT ?, ? WHERE (SELECT COUNT(*) FROM auth_rate_limit_attempts WHERE attempt_key = ? AND attempted_at > ?) < 5'
      ).bind(bootstrapAttemptKey, nowSeconds, bootstrapAttemptKey, nowSeconds - 15 * 60).run();
      if (Number(bootstrapReservation.meta?.changes || 0) !== 1) return json({ error: 'มีการลองตั้งค่าหลายครั้งเกินไป กรุณารอ 15 นาที' }, 429);
      bootstrapStage = 'verify-bootstrap-key';
      if (!constantTimeEqual(String(body.bootstrapKey || ''), env.M101_BOOTSTRAP_KEY)) return json({ error: 'รหัสตั้งค่าครั้งแรกไม่ถูกต้อง' }, 403);
      await env.DB.prepare('DELETE FROM auth_rate_limit_attempts WHERE attempt_key = ?').bind(bootstrapAttemptKey).run();
      bootstrapStage = 'validate-owner-input';
      const username = String(body.username || '').trim();
      const password = String(body.password || '');
      if (!/^[A-Za-z0-9._-]{3,32}$/.test(username)) return json({ error: 'ID ต้องยาว 3–32 ตัว และใช้ได้เฉพาะ a-z, 0-9, จุด, ขีดกลาง หรือขีดล่าง' }, 400);
      if (password.length < 12 || password.length > 1024) return json({ error: 'รหัสผ่าน Owner ต้องมีอย่างน้อย 12 ตัวอักษร' }, 400);
      if (password !== String(body.passwordConfirm || '')) return json({ error: 'รหัสผ่านทั้งสองช่องไม่ตรงกัน' }, 400);
      bootstrapStage = 'count-existing-users';
      const existing = await env.DB.prepare('SELECT COUNT(*) AS count FROM users').first() as { count?: number } | null;
      const userCount = Number(existing?.count || 0);
      const now = new Date().toISOString();
      bootstrapStage = 'hash-owner-password';
      const encoded = await hashPassword(password, undefined, PBKDF2_ITERATIONS, (stage) => { bootstrapStage = stage; });
      let ownerId: string;
      let workspaceId: string;
      let status = 201;
      if (userCount === 0) {
        bootstrapStage = 'create-owner-workspace-batch';
        ownerId = 'x8wLRj5Iw1zqsyWnMrF65w';
        workspaceId = 'm101-primary-workspace';
        const statements = await env.DB.batch([
          env.DB.prepare("INSERT INTO users (id, email, display_name, role, password_hash, password_salt, created_at, username, account_status, local_password_set) VALUES (?, ?, 'Owner', 'admin', ?, ?, ?, ?, 'active', 1)").bind(ownerId, `${username.toLowerCase()}@m101.local`, encoded.hash, encoded.salt, now, username),
          env.DB.prepare("INSERT INTO workspaces (id, name, owner_user_id, status, created_at, updated_at) VALUES (?, 'M101 Workspace', ?, 'active', ?, ?)").bind(workspaceId, ownerId, now, now),
          env.DB.prepare("INSERT INTO workspace_memberships (id, workspace_id, user_id, membership_type, status, created_at, updated_at) VALUES ('m101-primary-owner-membership', ?, ?, 'owner', 'active', ?, ?)").bind(workspaceId, ownerId, now, now),
          env.DB.prepare("INSERT INTO workspace_directory_year_data (workspace_id, fiscal_year, records, revision, updated_by, updated_at) VALUES (?, '69', '[]', 1, ?, ?)").bind(workspaceId, ownerId, now),
        ]);
        if (!statements.every((item: { meta?: { changes?: number } }) => Number(item.meta?.changes || 0) === 1)) return json({ error: 'สร้างบัญชี Owner ไม่สำเร็จ กรุณาตรวจสอบฐานข้อมูล' }, 500);
      } else {
        bootstrapStage = 'claim-existing-owner';
        const existingOwner = await env.DB.prepare(
          "SELECT u.id, wm.workspace_id FROM users u JOIN workspace_memberships wm ON wm.user_id = u.id JOIN workspaces w ON w.id = wm.workspace_id WHERE u.role = 'admin' AND u.local_password_set = 0 AND u.account_status = 'active' AND wm.membership_type = 'owner' AND wm.status = 'active' AND w.status = 'active' LIMIT 1"
        ).first() as { id?: string; workspace_id?: string } | null;
        if (!existingOwner?.id || !existingOwner.workspace_id) return json({ error: 'ไม่พบบัญชี Owner เดิมที่รอตั้งรหัสผ่าน หรือบัญชีนี้ถูกตั้งค่าไปแล้ว' }, 409);
        const duplicate = await env.DB.prepare('SELECT id FROM users WHERE username = ? COLLATE NOCASE AND id != ?').bind(username, existingOwner.id).first();
        if (duplicate) return json({ error: 'ID นี้ถูกใช้งานแล้ว กรุณาเลือก ID อื่น' }, 409);
        ownerId = String(existingOwner.id);
        workspaceId = String(existingOwner.workspace_id);
        // Claim the legacy Owner with a compare-and-set update before touching sessions.
        // A concurrent second bootstrap must not revoke the first request's new session.
        const updated = await env.DB.prepare(
          "UPDATE users SET username = ?, password_hash = ?, password_salt = ?, local_password_set = 1 WHERE id = ? AND role = 'admin' AND local_password_set = 0 AND EXISTS (SELECT 1 FROM workspace_memberships wm JOIN workspaces w ON w.id = wm.workspace_id WHERE wm.user_id = users.id AND wm.workspace_id = ? AND wm.membership_type = 'owner' AND wm.status = 'active' AND w.status = 'active')"
        ).bind(username, encoded.hash, encoded.salt, ownerId, workspaceId).run();
        if (Number(updated.meta?.changes || 0) !== 1) return json({ error: 'บัญชี Owner เดิมถูกเปลี่ยนแปลงระหว่างตั้งค่า กรุณาโหลดหน้าใหม่' }, 409);
        await env.DB.batch([
          env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(ownerId),
          env.DB.prepare("INSERT INTO audit_events (id, workspace_id, actor_user_id, action, resource_type, resource_id, metadata_json, created_at) VALUES (?, ?, ?, 'owner.password_initialized', 'user', ?, ?, ?)").bind(randomToken(18), workspaceId, ownerId, ownerId, JSON.stringify({ username, setup: 'bootstrap' }), now),
        ]);
        status = 200;
      }
      bootstrapStage = 'create-owner-session';
      const token = randomToken();
      await env.DB.prepare('INSERT INTO sessions (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)')
        .bind(await digest(token), ownerId, Math.floor(Date.now() / 1000) + SESSION_IDLE_SECONDS, now).run();
      bootstrapStage = 'read-created-owner';
      const user = await env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(ownerId).first() as UserRow;
      return json({ user: publicUser(user) }, status, { 'Set-Cookie': sessionCookie(token) });
    }

    if (path === '/api/auth/login' && request.method === 'POST') {
      const body = await request.json() as { username?: string; password?: string };
      const username = String(body.username || '').trim();
      const password = String(body.password || '');
      if (!username || username.length > 32 || !password || password.length > 1024) return json({ error: 'กรุณากรอก ID และรหัสผ่าน' }, 400);

      const now = Math.floor(Date.now() / 1000);
      // Keep the rate-limit table bounded by removing expired attempts as requests arrive.
      await env.DB.prepare('DELETE FROM auth_rate_limit_attempts WHERE attempted_at <= ?').bind(now - 15 * 60).run();
      const clientIp = request.headers.get('CF-Connecting-IP') || 'unknown-client';
      const attemptKey = await digest(`${clientIp}:${username.toLowerCase()}`);
      // Reserve one of five attempts atomically. A separate COUNT followed by
      // INSERT lets concurrent requests all pass the limit before any insert lands.
      const reservation = await env.DB.prepare(
        'INSERT INTO auth_rate_limit_attempts (attempt_key, attempted_at) SELECT ?, ? WHERE (SELECT COUNT(*) FROM auth_rate_limit_attempts WHERE attempt_key = ? AND attempted_at > ?) < 5'
      ).bind(attemptKey, now, attemptKey, now - 15 * 60).run();
      if (Number(reservation.meta?.changes || 0) !== 1) return json({ error: 'เข้าสู่ระบบผิดหลายครั้ง กรุณารอ 15 นาที' }, 429);
      // Second, broader limit per IP so an attacker cannot rotate usernames to avoid the per-account limit.
      const ipKey = await digest(`ip:${clientIp}`);
      const ipReservation = await env.DB.prepare(
        'INSERT INTO auth_rate_limit_attempts (attempt_key, attempted_at) SELECT ?, ? WHERE (SELECT COUNT(*) FROM auth_rate_limit_attempts WHERE attempt_key = ? AND attempted_at > ?) < 30'
      ).bind(ipKey, now, ipKey, now - 15 * 60).run();
      if (Number(ipReservation.meta?.changes || 0) !== 1) return json({ error: 'มีการเข้าสู่ระบบจากเครือข่ายนี้ผิดหลายครั้ง กรุณารอ 15 นาที' }, 429);

      let user = await env.DB.prepare('SELECT * FROM users WHERE username = ? COLLATE NOCASE').bind(username).first() as UserRow | null;
      if ((!user || Number(user.local_password_set) !== 1) && env.PREVIEW_DB) {
        const previewUser = await env.PREVIEW_DB.prepare('SELECT * FROM users WHERE username = ? COLLATE NOCASE').bind(username).first() as UserRow | null;
        const previewCandidate = await hashPassword(password, previewUser?.password_salt || 'bTEwMS1sb2dpbi1kdW1teS1zYWx0');
        if (previewUser && previewUser.role === 'admin' && previewUser.account_status === 'active'
          && Number(previewUser.local_password_set) === 1 && constantTimeEqual(previewCandidate.hash, previewUser.password_hash)) {
          await migratePreviewWorkspace(env, previewUser);
          user = await env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(previewUser.id).first() as UserRow | null;
        }
      }
      // Perform the same PBKDF2 work for unknown, suspended, and active accounts
      // so login timing does not reveal whether a username exists or is enabled.
      const candidate = await hashPassword(password, user?.password_salt || 'bTEwMS1sb2dpbi1kdW1teS1zYWx0');
      if (!user || user.account_status !== 'active' || Number(user.local_password_set) !== 1 || !constantTimeEqual(candidate.hash, user.password_hash)) {
        return json({ error: 'ID หรือรหัสผ่านไม่ถูกต้อง' }, 401);
      }
      // Valid credentials clear this IP+username window before workspace checks.
      await env.DB.prepare('DELETE FROM auth_rate_limit_attempts WHERE attempt_key = ?').bind(attemptKey).run();
      const workspaceAccess = await getWorkspaceAccess(user, env);
      if (!workspaceAccess) return json({ error: 'บัญชีนี้ไม่มีสิทธิ์เข้า Workspace M101 กรุณาติดต่อ Owner' }, 403);
      const token = randomToken();
      const createdAt = new Date().toISOString();
      const tokenHash = await digest(token);
      await env.DB.batch([
        env.DB.prepare('INSERT INTO sessions (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)').bind(tokenHash, user.id, now + SESSION_IDLE_SECONDS, createdAt),
        env.DB.prepare("INSERT INTO audit_events (id, workspace_id, actor_user_id, action, resource_type, resource_id, metadata_json, created_at) VALUES (?, ?, ?, 'auth.login', 'session', ?, ?, ?)").bind(randomToken(18), workspaceAccess.workspaceId, user.id, user.id, JSON.stringify({ username: user.username }), createdAt),
      ]);
      return json({ user: publicUser(user) }, 200, { 'Set-Cookie': sessionCookie(token) });
    }

    if (path === '/api/auth/change-password' && request.method === 'POST') {
      const user = await requireUser(request, env);
      if (!user) return json({ error: 'กรุณาเข้าสู่ระบบใหม่' }, 401);
      const body = await request.json() as { currentPassword?: string; newPassword?: string };
      const currentPassword = String(body.currentPassword || '');
      const newPassword = String(body.newPassword || '');
      if (newPassword.length < 12 || newPassword.length > 1024) return json({ error: 'รหัสผ่านใหม่ต้องมีอย่างน้อย 12 ตัวอักษร' }, 400);
      const currentHash = await hashPassword(currentPassword, user.password_salt);
      if (!constantTimeEqual(currentHash.hash, user.password_hash)) return json({ error: 'รหัสผ่านปัจจุบันไม่ถูกต้อง' }, 401);
      const encoded = await hashPassword(newPassword);
      const token = getCookie(request, COOKIE_NAME);
      const tokenHash = token ? await digest(token) : '';
      const now = new Date().toISOString();
      const changed = await env.DB.batch([
        env.DB.prepare('UPDATE users SET password_hash = ?, password_salt = ?, local_password_set = 1 WHERE id = ? AND password_hash = ? AND password_salt = ? AND account_status = \'active\'')
          .bind(encoded.hash, encoded.salt, user.id, user.password_hash, user.password_salt),
        env.DB.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash != ? AND EXISTS (SELECT 1 FROM users WHERE id = ? AND password_hash = ? AND password_salt = ?)')
          .bind(user.id, tokenHash, user.id, encoded.hash, encoded.salt),
      ]);
      if (Number(changed[0]?.meta?.changes || 0) !== 1) return json({ error: 'รหัสผ่านบัญชีนี้ถูกเปลี่ยนระหว่างดำเนินการ กรุณาเข้าสู่ระบบใหม่' }, 409);
      return json({ ok: true, message: 'เปลี่ยนรหัสผ่านแล้ว' });
    }

    if (path === '/api/auth/me' && request.method === 'GET') {
      const user = await getUser(request, env);
      return json({ user: user ? publicUser(user) : null });
    }

    if (path === '/api/auth/logout' && request.method === 'POST') {
      const token = getCookie(request, COOKIE_NAME);
      if (token) {
        const tokenHash = await digest(token);
        const activeUser = await getUser(request, env);
        if (activeUser) {
          const access = await getWorkspaceAccess(activeUser, env);
          if (access) await env.DB.batch([
            env.DB.prepare("INSERT INTO audit_events (id, workspace_id, actor_user_id, action, resource_type, resource_id, metadata_json, created_at) VALUES (?, ?, ?, 'auth.logout', 'session', ?, ?, ?)").bind(randomToken(18), access.workspaceId, activeUser.id, activeUser.id, JSON.stringify({ username: activeUser.username, logoutType: 'explicit' }), new Date().toISOString()),
            env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(tokenHash),
          ]);
          else await env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(tokenHash).run();
        } else {
          await env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(tokenHash).run();
        }
      }
      return json({ ok: true }, 200, { 'Set-Cookie': `${COOKIE_NAME}=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0` });
    }

    if (path === '/api/admin/activity' && request.method === 'GET') {
      const access = await requireWorkspaceAccess(request, env);
      if (!access) return json({ error: 'กรุณาเข้าสู่ระบบใหม่' }, 401);
      if (access.membershipType !== 'owner' || access.user.role !== 'admin') return json({ error: 'เฉพาะ Owner เท่านั้นที่ดูประวัติกิจกรรมได้' }, 403);
      const requestedLimit = Number(url.searchParams.get('limit') || 250);
      const limit = Number.isFinite(requestedLimit) ? Math.min(500, Math.max(1, Math.floor(requestedLimit))) : 250;
      const memberId = String(url.searchParams.get('memberId') || '').slice(0, 100);

      // Distinguish an expired session from an explicit Logout. Expired sessions
      // are recorded once when the Owner opens the audit page, using expires_at.
      const expiredSessions = await env.DB.prepare(
        "SELECT s.token_hash, s.user_id, u.username, s.expires_at FROM sessions s JOIN users u ON u.id = s.user_id JOIN workspace_memberships wm ON wm.user_id = u.id WHERE wm.workspace_id = ? AND wm.status = 'active' AND s.expires_at <= ? LIMIT 500"
      ).bind(access.workspaceId, Math.floor(Date.now() / 1000)).all();
      const expiryNow = Math.floor(Date.now() / 1000);
      const expiryStatements: any[] = [];
      for (const session of (expiredSessions.results || []) as Array<{ token_hash: string; user_id: string; username: string; expires_at: number }>) {
        const expiredAt = new Date(Number(session.expires_at) * 1000).toISOString();
        expiryStatements.push(
          env.DB.prepare("INSERT INTO audit_events (id, workspace_id, actor_user_id, action, resource_type, resource_id, metadata_json, created_at) SELECT ?, ?, ?, 'auth.session_expired', 'session', ?, ?, ? WHERE NOT EXISTS (SELECT 1 FROM audit_events WHERE workspace_id = ? AND action = 'auth.session_expired' AND resource_id = ?)")
            .bind(randomToken(18), access.workspaceId, session.user_id, session.token_hash, JSON.stringify({ username: session.username, expirationType: 'session_timeout' }), expiredAt, access.workspaceId, session.token_hash),
          env.DB.prepare('DELETE FROM sessions WHERE token_hash = ? AND expires_at <= ?').bind(session.token_hash, expiryNow),
        );
      }
      for (let offset = 0; offset < expiryStatements.length; offset += 80) await env.DB.batch(expiryStatements.slice(offset, offset + 80));

      const result = await env.DB.prepare(
        `SELECT e.id, e.actor_user_id, e.action, e.resource_type, e.resource_id, e.metadata_json, e.created_at,
          u.username AS actor_username, u.display_name AS actor_display_name
         FROM audit_events e LEFT JOIN users u ON u.id = e.actor_user_id
         WHERE e.workspace_id = ? AND (? = '' OR e.actor_user_id = ?)
         ORDER BY e.created_at DESC LIMIT ?`
      ).bind(access.workspaceId, memberId, memberId, limit).all();
      return json({ events: result.results || [] });
    }

    if (path === '/api/activity' && request.method === 'POST') {
      const access = await requireWorkspaceAccess(request, env);
      if (!access) return json({ error: 'กรุณาเข้าสู่ระบบใหม่' }, 401);
      const body = await request.json() as { action?: string; resourceType?: string; resourceId?: string; label?: string; fiscalYear?: string };
      const action = String(body.action || '');
      if (!['business.viewed', 'navigation.opened', 'report.exported'].includes(action)) return json({ error: 'กิจกรรมนี้ไม่อนุญาตให้บันทึก' }, 400);
      const resourceType = String(body.resourceType || (action === 'business.viewed' ? 'business' : 'workspace')).slice(0, 40);
      const resourceId = String(body.resourceId || '').slice(0, 160);
      const metadata = {
        username: access.user.username,
        label: String(body.label || '').slice(0, 160),
        fiscalYear: String(body.fiscalYear || '').slice(0, 8),
      };
      await env.DB.prepare('INSERT INTO audit_events (id, workspace_id, actor_user_id, action, resource_type, resource_id, metadata_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
        .bind(randomToken(18), access.workspaceId, access.user.id, action, resourceType, resourceId || null, JSON.stringify(metadata), new Date().toISOString()).run();
      return json({ ok: true }, 201);
    }

    if (path === '/api/admin/users' && request.method === 'GET') {
      const access = await requireWorkspaceAccess(request, env);
      if (!access) return json({ error: 'กรุณาเข้าสู่ระบบใหม่' }, 401);
      if (access.membershipType !== 'owner' || access.user.role !== 'admin') return json({ error: 'เฉพาะ Owner เท่านั้นที่จัดการบัญชีได้' }, 403);
      const result = await env.DB.prepare(
        "SELECT u.id, u.username, u.display_name, u.role, u.account_status, u.local_password_set, u.created_at FROM users u JOIN workspace_memberships wm ON wm.user_id = u.id WHERE wm.workspace_id = ? AND wm.status = 'active' ORDER BY CASE u.role WHEN 'admin' THEN 0 ELSE 1 END, u.created_at ASC"
      ).bind(access.workspaceId).all();
      return json({ users: result.results || [] });
    }

    if (path === '/api/admin/users' && request.method === 'POST') {
      const access = await requireWorkspaceAccess(request, env);
      if (!access) return json({ error: 'กรุณาเข้าสู่ระบบใหม่' }, 401);
      if (access.membershipType !== 'owner' || access.user.role !== 'admin') return json({ error: 'เฉพาะ Owner เท่านั้นที่สร้างบัญชีได้' }, 403);
      const body = await request.json() as { username?: string; displayName?: string; password?: string };
      const username = String(body.username || '').trim();
      const displayName = String(body.displayName || '').trim();
      const password = String(body.password || '');
      if (!/^[A-Za-z0-9._-]{3,32}$/.test(username)) return json({ error: 'ID ต้องยาว 3–32 ตัว และใช้ได้เฉพาะ a-z, 0-9, จุด, ขีดกลาง หรือขีดล่าง' }, 400);
      if (!displayName || displayName.length > 80) return json({ error: 'กรุณากรอกชื่อผู้ใช้ไม่เกิน 80 ตัวอักษร' }, 400);
      if (password.length < 12 || password.length > 1024) return json({ error: 'รหัสผ่านต้องมีอย่างน้อย 12 ตัวอักษร' }, 400);
      const duplicate = await env.DB.prepare('SELECT id FROM users WHERE username = ? COLLATE NOCASE').bind(username).first();
      if (duplicate) return json({ error: 'ID นี้ถูกใช้งานแล้ว กรุณาเลือก ID อื่น' }, 409);
      const id = randomToken(18), now = new Date().toISOString(), encoded = await hashPassword(password);
      const email = `${username.toLowerCase()}@m101.local`;
      const workspaceId = access.workspaceId;
      let result: Array<{ meta?: { changes?: number } }>;
      try {
        result = await env.DB.batch([
          env.DB.prepare("INSERT INTO users (id, email, display_name, role, password_hash, password_salt, created_at, username, account_status, local_password_set) VALUES (?, ?, ?, 'member', ?, ?, ?, ?, 'active', 1)").bind(id, email, displayName, encoded.hash, encoded.salt, now, username),
          env.DB.prepare("INSERT INTO workspace_memberships (id, workspace_id, user_id, membership_type, status, created_at, updated_at) VALUES (?, ?, ?, 'collaborator', 'active', ?, ?)").bind(randomToken(18), workspaceId, id, now, now),
          env.DB.prepare("INSERT INTO audit_events (id, workspace_id, actor_user_id, action, resource_type, resource_id, metadata_json, created_at) VALUES (?, ?, ?, 'user.created', 'user', ?, ?, ?)").bind(randomToken(18), workspaceId, access.user.id, id, JSON.stringify({ username }), now)
        ]);
      } catch (error) {
        // The unique username index is the concurrency-safe authority; translate
        // a competing create with the same ID into a conflict instead of a 500.
        const duplicateAfterRace = await env.DB.prepare('SELECT id FROM users WHERE username = ? COLLATE NOCASE').bind(username).first();
        if (duplicateAfterRace) return json({ error: 'ID นี้ถูกใช้งานแล้ว กรุณาเลือก ID อื่น' }, 409);
        throw error;
      }
      if (!result.every((item) => Number(item.meta?.changes || 0) === 1)) return json({ error: 'สร้างบัญชีไม่สำเร็จ' }, 500);
      return json({ ok: true, user: { id, username, displayName, role: 'member', accountStatus: 'active', createdAt: now } }, 201);
    }

    const adminUserMatch = path.match(new RegExp("^/api/admin/users/([A-Za-z0-9_-]+)$"));
    if (adminUserMatch && request.method === 'PATCH') {
      const access = await requireWorkspaceAccess(request, env);
      if (!access) return json({ error: 'กรุณาเข้าสู่ระบบใหม่' }, 401);
      if (access.membershipType !== 'owner' || access.user.role !== 'admin') return json({ error: 'เฉพาะ Owner เท่านั้นที่แก้ไขบัญชีได้' }, 403);
      const targetId = adminUserMatch[1];
      const target = await env.DB.prepare(
        "SELECT u.id, u.username, u.role FROM users u JOIN workspace_memberships wm ON wm.user_id = u.id WHERE u.id = ? AND wm.workspace_id = ? AND wm.status = 'active' LIMIT 1"
      ).bind(targetId, access.workspaceId).first() as { id?: string; username?: string; role?: string } | null;
      if (!target) return json({ error: 'ไม่พบบัญชีนี้' }, 404);
      if (target.role === 'admin' || target.id === access.user.id) return json({ error: 'ไม่อนุญาตให้แก้ไขบัญชี Owner ผ่านรายการสมาชิก' }, 403);
      const body = await request.json() as { username?: string; displayName?: string; accountStatus?: string; newPassword?: string };
      const username = String(body.username ?? target.username).trim();
      const displayName = String(body.displayName ?? '').trim();
      const accountStatus = String(body.accountStatus ?? 'active');
      const newPassword = String(body.newPassword || '');
      if (!/^[A-Za-z0-9._-]{3,32}$/.test(username)) return json({ error: 'ID ไม่ถูกต้อง' }, 400);
      if (displayName.length > 80) return json({ error: 'ชื่อผู้ใช้ยาวเกินไป' }, 400);
      if (!['active', 'suspended'].includes(accountStatus)) return json({ error: 'สถานะบัญชีไม่ถูกต้อง' }, 400);
      if (newPassword && (newPassword.length < 12 || newPassword.length > 1024)) return json({ error: 'รหัสผ่านใหม่ต้องมีอย่างน้อย 12 ตัวอักษร' }, 400);
      const duplicate = await env.DB.prepare('SELECT id FROM users WHERE username = ? COLLATE NOCASE AND id != ?').bind(username, targetId).first();
      if (duplicate) return json({ error: 'ID นี้ถูกใช้งานแล้ว' }, 409);
      const encoded = newPassword ? await hashPassword(newPassword) : null;
      const now = new Date().toISOString();
      let updated: { meta?: { changes?: number } };
      try {
        updated = await env.DB.prepare("UPDATE users SET username = ?, email = ?, display_name = CASE WHEN ? = '' THEN display_name ELSE ? END, account_status = ?, password_hash = COALESCE(?, password_hash), password_salt = COALESCE(?, password_salt), local_password_set = CASE WHEN ? IS NULL THEN local_password_set ELSE 1 END WHERE id = ? AND role = 'member' AND EXISTS (SELECT 1 FROM workspace_memberships wm JOIN workspaces w ON w.id = wm.workspace_id WHERE wm.user_id = users.id AND wm.workspace_id = ? AND wm.membership_type = 'collaborator' AND wm.status = 'active' AND w.status = 'active')")
          .bind(username, `${username.toLowerCase()}@m101.local`, displayName, displayName, accountStatus, encoded?.hash || null, encoded?.salt || null, encoded?.hash || null, targetId, access.workspaceId).run();
      } catch (error) {
        // A concurrent username change can win after the preflight duplicate
        // query. Keep the database unique index authoritative and return 409.
        const duplicateAfterRace = await env.DB.prepare('SELECT id FROM users WHERE username = ? COLLATE NOCASE AND id != ?').bind(username, targetId).first();
        if (duplicateAfterRace) return json({ error: 'ID นี้ถูกใช้งานแล้ว' }, 409);
        throw error;
      }
      if (Number(updated.meta?.changes || 0) !== 1) return json({ error: 'บัญชีสมาชิกนี้ไม่มีสิทธิ์อยู่ใน Workspace แล้ว กรุณารีเฟรชรายการ' }, 404);
      const statements = [];
      if (newPassword || accountStatus === 'suspended') {
        // Revoke sessions only if the new credential/state is the value this
        // request just wrote. Batch keeps revocation and audit atomic.
        statements.push(env.DB.prepare(
          "DELETE FROM sessions WHERE user_id = ? AND ((? = 1 AND EXISTS (SELECT 1 FROM users WHERE id = ? AND password_hash = ? AND local_password_set = 1)) OR (? = 'suspended' AND EXISTS (SELECT 1 FROM users WHERE id = ? AND account_status = 'suspended')))"
        ).bind(targetId, newPassword ? 1 : 0, targetId, encoded?.hash || '', accountStatus, targetId));
      }
      statements.push(env.DB.prepare("INSERT INTO audit_events (id, workspace_id, actor_user_id, action, resource_type, resource_id, metadata_json, created_at) VALUES (?, ?, ?, 'user.updated', 'user', ?, ?, ?)").bind(randomToken(18), access.workspaceId, access.user.id, targetId, JSON.stringify({ username, accountStatus, passwordReset: Boolean(newPassword) }), now));
      await env.DB.batch(statements);
      return json({ ok: true });
    }

    if (path === '/api/data' && request.method === 'GET') {

      const authenticatedUser = await requireUser(request, env);
      if (!authenticatedUser) return json({ error: 'กรุณาเข้าสู่ระบบใหม่' }, 401);
      const workspaceAccess = await getWorkspaceAccess(authenticatedUser, env);
      if (!workspaceAccess) return json({ error: 'บัญชีนี้ไม่มีสิทธิ์เข้า Workspace M101' }, 403);
      const user = workspaceAccess.user;
      const result = await env.DB.prepare('SELECT fiscal_year, records FROM workspace_directory_year_data WHERE workspace_id = ? ORDER BY fiscal_year').bind(workspaceAccess.workspaceId).all();
      const workspaceState = await env.DB.prepare('SELECT directory_revision FROM workspaces WHERE id = ?').bind(workspaceAccess.workspaceId).first();
      if (!workspaceState) return json({ error: 'ไม่พบ Workspace ที่ใช้งานอยู่' }, 404);
      const directoryRevision = Number((workspaceState as { directory_revision?: number }).directory_revision || 1);
      const recordsByYear: Record<string, unknown[]> = {};
      const dataKey = await getDataKey(env);
      for (const row of result.results || []) {
        const parsed = JSON.parse(String(row.records || '[]')) as Array<Record<string, unknown>>;
        // Credentials are visible only to the workspace Owner. Other members get blank secret fields.
        recordsByYear[String(row.fiscal_year)] = workspaceAccess.membershipType === 'owner'
          ? await transformSecrets(parsed, (value) => decryptSecret(dataKey, value))
          : parsed.map((record) => ({ ...record, password: '', eFilingCode: '', ssoCode: '' }));
      }
      const availableYears = Object.keys(recordsByYear);
      if (!availableYears.length) {
        recordsByYear['69'] = [];
        availableYears.push('69');
      }
      return json({ recordsByYear, availableYears, directoryRevision });
    }

    if (path === '/api/data' && request.method === 'PUT') {

      const authenticatedUser = await requireUser(request, env);
      if (!authenticatedUser) return json({ error: 'กรุณาเข้าสู่ระบบใหม่' }, 401);
      const workspaceAccess = await getWorkspaceAccess(authenticatedUser, env);
      if (!workspaceAccess) return json({ error: 'บัญชีนี้ไม่มีสิทธิ์เข้า Workspace M101' }, 403);
      const user = workspaceAccess.user;
      if (!user) return json({ error: 'กรุณาเข้าสู่ระบบใหม่' }, 401);

      // Only the workspace Owner may replace the directory snapshot.
      if (workspaceAccess.membershipType !== 'owner') return json({ error: 'เฉพาะ Owner เท่านั้นที่แก้ไขทะเบียนได้' }, 403);

      const body = await request.json() as {
        availableYears?: string[];
        recordsByYear?: Record<string, unknown[]>;
        expectedDirectoryRevision?: number;
        changeContext?: { type?: string; fileName?: string; fiscalYear?: string } | null;
      };
      const expectedRevision = Number(body.expectedDirectoryRevision);
      const changeContext = body.changeContext?.type === 'import' ? { type: 'import' as const, fileName: String(body.changeContext.fileName || '').slice(0, 240), fiscalYear: String(body.changeContext.fiscalYear || '').slice(0, 8) } : null;
      if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 1) {
        return json({ error: 'ไม่พบเวอร์ชันข้อมูลที่อ่านล่าสุด กรุณาโหลดข้อมูลใหม่ก่อนบันทึก' }, 428);
      }

      let years = Array.from(new Set((body.availableYears || Object.keys(body.recordsByYear || {})).map((year: string) => String(year === '2569' ? '69' : year))))
        .filter((year) => /^\d{2,4}$/.test(year)).slice(0, 100);
      if (!years.length) years.push('69');
      const records = body.recordsByYear || {};
      const recordsToWrite: Record<string, unknown[]> = {};
      for (const year of years) {
        recordsToWrite[year] = Array.isArray(records[year]) ? records[year] as unknown[] : [];
      }
      for (const year of years) if ((recordsToWrite[year] || []).length > 10000) return json({ error: `ข้อมูลปี ${year} มีรายการมากเกินไป` }, 413);

      // Encrypt credential fields before they reach D1 (plaintext if no key is configured).
      const dataKey = await getDataKey(env);
      const storedByYear: Record<string, string> = {};
      for (const year of years) {
        const rows = dataKey ? await transformSecrets(recordsToWrite[year] as Array<Record<string, unknown>>, (value) => encryptSecret(dataKey, value)) : recordsToWrite[year];
        storedByYear[year] = JSON.stringify(rows || []);
      }

      // The first statement claims the exact snapshot revision using a unique
      // write token. Revision alone is insufficient: a stale competing batch could
      // observe the winner's incremented revision and otherwise pass its own gate.
      const nextRevision = expectedRevision + 1;
      const writeToken = crypto.randomUUID();
      const now = new Date().toISOString();
      const statements = [
        env.DB.prepare('UPDATE workspaces SET directory_revision = directory_revision + 1, directory_write_token = ?, updated_at = ? WHERE id = ? AND directory_revision = ?')
          .bind(writeToken, now, workspaceAccess.workspaceId, expectedRevision),
        ...years.map((year: string) => env.DB.prepare(
          'INSERT INTO workspace_directory_year_data (workspace_id, fiscal_year, records, revision, updated_by, updated_at) SELECT ?, ?, ?, 1, ?, ? WHERE EXISTS (SELECT 1 FROM workspaces WHERE id = ? AND directory_revision = ? AND directory_write_token = ?) ON CONFLICT(workspace_id, fiscal_year) DO UPDATE SET records = excluded.records, revision = workspace_directory_year_data.revision + 1, updated_by = excluded.updated_by, updated_at = excluded.updated_at'
        ).bind(workspaceAccess.workspaceId, year, storedByYear[year], user.id, now, workspaceAccess.workspaceId, nextRevision, writeToken)),
      ];

      const existing = await env.DB.prepare('SELECT fiscal_year, records FROM workspace_directory_year_data WHERE workspace_id = ?')
        .bind(workspaceAccess.workspaceId).all();
      const previousByYear = new Map<string, Array<Record<string, unknown>>>();
      for (const row of existing.results || []) previousByYear.set(String((row as { fiscal_year: string }).fiscal_year), await transformSecrets(JSON.parse(String((row as { records?: string }).records || '[]')), (value) => decryptSecret(dataKey, value)));
      const existingYears = Array.from(previousByYear.keys());
      for (const removed of existingYears.filter((year: string) => !years.includes(year))) {
        statements.push(env.DB.prepare(
          'DELETE FROM workspace_directory_year_data WHERE workspace_id = ? AND fiscal_year = ? AND EXISTS (SELECT 1 FROM workspaces WHERE id = ? AND directory_revision = ? AND directory_write_token = ?)'
        ).bind(workspaceAccess.workspaceId, removed, workspaceAccess.workspaceId, nextRevision, writeToken));
      }

      const auditSql = 'INSERT INTO audit_events (id, workspace_id, actor_user_id, action, resource_type, resource_id, metadata_json, created_at) SELECT ?, ?, ?, ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM workspaces WHERE id = ? AND directory_revision = ? AND directory_write_token = ?)';
      const auditGuard = [workspaceAccess.workspaceId, nextRevision, writeToken];
      // Audit rows are built before the write and committed in the same D1 batch. Each one only
      // inserts if this request won the revision claim, so a conflict cannot leave a false audit trail.
      const auditStatements: any[] = [];
      const importCreated: Array<Record<string, unknown>> = [];
      const importUpdated: Array<Record<string, unknown>> = [];
      const previewFields = ['companyName', 'type', 'status', 'auditorDate', 'remark', 'topic', 'sourceType', 'sourceFileName', 'sequenceNo'];
      const previewRecord = (record: Record<string, unknown>) => Object.fromEntries(previewFields.filter((field) => record[field] !== undefined && record[field] !== null && String(record[field]).trim() !== '').map((field) => [field, String(record[field]).slice(0, 240)]));
      for (const year of years) {
        const before = previousByYear.get(year) || [];
        const after = recordsToWrite[year] || [];
        const beforeById = new Map(before.map((record) => [String(record.id || ''), record]));
        const afterById = new Map(after.map((record) => [String(record.id || ''), record]));
        for (const [id, record] of afterById) {
          if (!id) continue;
          const previous = beforeById.get(id);
          if (!previous) {
            if (changeContext) importCreated.push({ id, fiscalYear: year, ...previewRecord(record) });
            auditStatements.push(env.DB.prepare(auditSql)
              .bind(randomToken(18), workspaceAccess.workspaceId, user.id, 'business.created', 'business', id, JSON.stringify({ username: user.username, businessName: String(record.companyName || '').slice(0, 200), fiscalYear: year, recordPreview: previewRecord(record), source: changeContext ? 'import' : 'manual' }), now, ...auditGuard));
          } else {
            const changedFields = Array.from(new Set([...Object.keys(previous), ...Object.keys(record)])).filter((field) => !['id', 'createdAt'].includes(field) && JSON.stringify(previous[field] ?? null) !== JSON.stringify(record[field] ?? null)).slice(0, 60);
            const changes = changedFields.filter((field) => previewFields.includes(field)).slice(0, 30).map((field) => ({ field, before: previous[field] === undefined || previous[field] === null ? '' : String(previous[field]).slice(0, 240), after: record[field] === undefined || record[field] === null ? '' : String(record[field]).slice(0, 240) }));
            if (changeContext) importUpdated.push({ id, fiscalYear: year, companyName: String(record.companyName || previous.companyName || ''), changes });
            if (changedFields.length) auditStatements.push(env.DB.prepare(auditSql)
              .bind(randomToken(18), workspaceAccess.workspaceId, user.id, 'business.updated', 'business', id, JSON.stringify({ username: user.username, businessName: String(record.companyName || previous.companyName || '').slice(0, 200), fiscalYear: year, changedFields, changes, source: changeContext ? 'import' : 'manual' }), now, ...auditGuard));
          }
        }
        for (const [id, record] of beforeById) {
          if (id && !afterById.has(id)) auditStatements.push(env.DB.prepare(auditSql)
            .bind(randomToken(18), workspaceAccess.workspaceId, user.id, 'business.deleted', 'business', id, JSON.stringify({ username: user.username, businessName: String(record.companyName || '').slice(0, 200), fiscalYear: year }), now, ...auditGuard));
        }
      }
      if (changeContext && (importCreated.length || importUpdated.length)) {
        const summary = { username: user.username, fileName: changeContext.fileName, fiscalYear: changeContext.fiscalYear, createdCount: importCreated.length, updatedCount: importUpdated.length, totalChanged: importCreated.length + importUpdated.length, createdSamples: importCreated.slice(0, 12), updatedSamples: importUpdated.slice(0, 12) };
        auditStatements.push(env.DB.prepare(auditSql)
          .bind(randomToken(18), workspaceAccess.workspaceId, user.id, 'business.imported', 'import', null, JSON.stringify(summary), now, ...auditGuard));
      }
      // D1 limits statements per batch, so very large imports keep their audit rows in follow-up
      // batches. Those still carry the same write-token guard, so they only land after a successful claim.
      const auditInline = statements.length + auditStatements.length <= 80;
      if (auditInline) statements.push(...auditStatements);
      const results = await env.DB.batch(statements);
      const claimedRevision = Number(results[0]?.meta?.changes || 0);
      if (claimedRevision !== 1) {
        return json({
          error: 'ข้อมูลถูกบันทึกจากอุปกรณ์อื่นก่อนแล้ว ระบบจึงยังไม่บันทึกข้อมูลชุดเก่านี้ เพื่อป้องกันข้อมูลใหม่สูญหาย กรุณาโหลดข้อมูลล่าสุดก่อนแก้ไขต่อ',
          conflict: true,
        }, 409);
      }

      if (!auditInline) {
        for (let offset = 0; offset < auditStatements.length; offset += 80) await env.DB.batch(auditStatements.slice(offset, offset + 80));
      }
      return json({ ok: true, savedYears: years.length, directoryRevision: nextRevision });
    }

    // Annual work tracking is stored in its own D1 table, separate from directory JSON.
    if (path === '/api/annual-tasks' && request.method === 'GET') {
      const authenticatedUser = await requireUser(request, env);
      if (!authenticatedUser) return json({ error: 'กรุณาเข้าสู่ระบบใหม่' }, 401);
      const workspaceAccess = await getWorkspaceAccess(authenticatedUser, env);
      if (!workspaceAccess) return json({ error: 'บัญชีนี้ไม่มีสิทธิ์เข้า Workspace M101' }, 403);
      const user = workspaceAccess.user;
      const fiscalYear = String(url.searchParams.get('year') || '').trim();
      if (!/^\d{2,4}$/.test(fiscalYear)) return json({ error: 'รอบปีบัญชีไม่ถูกต้อง' }, 400);
      const result = await env.DB.prepare(
        'SELECT id, fiscal_year, business_id, business_name, task_code, task_name, status, due_date, note, created_at, updated_at FROM annual_tasks WHERE workspace_id = ? AND fiscal_year = ? ORDER BY CASE WHEN due_date IS NULL THEN 1 ELSE 0 END, due_date ASC, business_name COLLATE NOCASE ASC, task_name COLLATE NOCASE ASC'
      ).bind(workspaceAccess.workspaceId, fiscalYear).all();
      const tasks = (result.results || []).map((row: Record<string, unknown>) => ({
        id: String(row.id),
        fiscalYear: String(row.fiscal_year),
        businessId: String(row.business_id),
        businessName: String(row.business_name),
        taskCode: String(row.task_code),
        taskName: String(row.task_name),
        status: String(row.status),
        dueDate: row.due_date ? String(row.due_date) : '',
        note: String(row.note || ''),
        createdAt: String(row.created_at),
        updatedAt: String(row.updated_at),
      }));
      return json({ tasks });
    }

    if (path === '/api/annual-tasks' && request.method === 'POST') {
      const authenticatedUser = await requireUser(request, env);
      if (!authenticatedUser) return json({ error: 'กรุณาเข้าสู่ระบบใหม่' }, 401);
      const workspaceAccess = await getWorkspaceAccess(authenticatedUser, env);
      if (!workspaceAccess) return json({ error: 'บัญชีนี้ไม่มีสิทธิ์เข้า Workspace M101' }, 403);
      if (workspaceAccess.membershipType !== 'owner') return json({ error: 'เฉพาะ Owner เท่านั้นที่จัดการงานประจำปีได้' }, 403);
      const user = workspaceAccess.user;
      if (!user) return json({ error: 'กรุณาเข้าสู่ระบบใหม่' }, 401);
      const body = await request.json() as {
        fiscalYear?: string; businessId?: string; businessName?: string;
        taskCode?: string; taskName?: string; status?: string; dueDate?: string; note?: string;
      };
      const fiscalYear = String(body.fiscalYear || '').trim();
      const businessId = String(body.businessId || '').trim();
      const businessName = String(body.businessName || '').trim();
      const taskCode = String(body.taskCode || '').trim().toUpperCase();
      const taskName = String(body.taskName || '').trim();
      const status = String(body.status || 'pending');
      const dueDate = String(body.dueDate || '').trim();
      const note = String(body.note || '').trim();
      if (!/^\d{2,4}$/.test(fiscalYear) || !businessId || businessId.length > 160 || !businessName || businessName.length > 300 || !/^[A-Z0-9_-]{2,60}$/.test(taskCode) || !taskName || taskName.length > 120) {
        return json({ error: 'กรุณาตรวจสอบรอบปี กิจการ และประเภทงาน' }, 400);
      }
      if (!['pending', 'in_progress', 'completed'].includes(status)) return json({ error: 'สถานะงานไม่ถูกต้อง' }, 400);
      if (dueDate && !/^\d{4}-\d{2}-\d{2}$/.test(dueDate)) return json({ error: 'รูปแบบกำหนดส่งไม่ถูกต้อง' }, 400);
      if (note.length > 2000) return json({ error: 'หมายเหตุยาวเกินไป' }, 400);
      const business = await findWorkspaceBusiness(workspaceAccess.workspaceId, businessId, env);
      if (!business) return json({ error: 'ไม่พบกิจการนี้ในทะเบียนของ Workspace' }, 404);
      const id = randomToken(18);
      const now = new Date().toISOString();
      try {
        const inserted = await env.DB.prepare(
          "INSERT INTO annual_tasks (id, workspace_id, fiscal_year, business_id, business_name, task_code, task_name, status, due_date, note, created_by, updated_by, created_at, updated_at) SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM workspace_memberships wm JOIN workspaces w ON w.id = wm.workspace_id WHERE wm.user_id = ? AND wm.workspace_id = ? AND wm.status = 'active' AND w.status = 'active')"
        ).bind(id, workspaceAccess.workspaceId, fiscalYear, businessId, business.companyName, taskCode, taskName, status, dueDate || null, note, user.id, user.id, now, now, user.id, workspaceAccess.workspaceId).run();
        if (Number(inserted.meta?.changes || 0) !== 1) return json({ error: 'สิทธิ์ Workspace เปลี่ยนแปลงระหว่างดำเนินการ กรุณารีเฟรชแล้วลองใหม่' }, 403);
      } catch (error) {
        const existing = await env.DB.prepare('SELECT id FROM annual_tasks WHERE fiscal_year = ? AND business_id = ? AND task_code = ?').bind(fiscalYear, businessId, taskCode).first();
        if (existing) return json({ error: 'กิจการนี้มีงานประเภทนี้ในรอบปีดังกล่าวแล้ว' }, 409);
        throw error;
      }
      await env.DB.prepare("INSERT INTO audit_events (id, workspace_id, actor_user_id, action, resource_type, resource_id, metadata_json, created_at) VALUES (?, ?, ?, 'annual_task.created', 'annual_task', ?, ?, ?)")
        .bind(randomToken(18), workspaceAccess.workspaceId, user.id, id, JSON.stringify({ username: user.username, businessName: business.companyName, taskName, fiscalYear }), now).run();
      return json({ ok: true, id, createdAt: now, updatedAt: now }, 201);
    }

    const annualTaskMatch = path.match(/^\/api\/annual-tasks\/([A-Za-z0-9_-]+)$/);
    if (annualTaskMatch && request.method === 'PUT') {
      const authenticatedUser = await requireUser(request, env);
      if (!authenticatedUser) return json({ error: 'กรุณาเข้าสู่ระบบใหม่' }, 401);
      const workspaceAccess = await getWorkspaceAccess(authenticatedUser, env);
      if (!workspaceAccess) return json({ error: 'บัญชีนี้ไม่มีสิทธิ์เข้า Workspace M101' }, 403);
      if (workspaceAccess.membershipType !== 'owner') return json({ error: 'เฉพาะ Owner เท่านั้นที่จัดการงานประจำปีได้' }, 403);
      const user = workspaceAccess.user;
      if (!user) return json({ error: 'กรุณาเข้าสู่ระบบใหม่' }, 401);
      const id = annualTaskMatch[1];
      const currentTask = await env.DB.prepare('SELECT business_id FROM annual_tasks WHERE id = ? AND workspace_id = ?')
        .bind(id, workspaceAccess.workspaceId).first() as { business_id?: string } | null;
      if (!currentTask) return json({ error: 'ไม่พบรายการงานนี้' }, 404);
      const business = await findWorkspaceBusiness(workspaceAccess.workspaceId, String(currentTask.business_id || ''), env);
      if (!business) return json({ error: 'ไม่พบกิจการต้นทางในทะเบียน Workspace จึงไม่สามารถแก้ไขงานนี้ได้' }, 409);
      const body = await request.json() as {
        businessName?: string; taskCode?: string; taskName?: string;
        status?: string; dueDate?: string; note?: string;
      };
      const taskName = String(body.taskName || '').trim();
      const taskCode = String(body.taskCode || '').trim().toUpperCase();
      const businessName = String(body.businessName || '').trim();
      const status = String(body.status || '');
      const dueDate = String(body.dueDate || '').trim();
      const note = String(body.note || '').trim();
      if (!/^[A-Z0-9_-]{2,60}$/.test(taskCode) || !taskName || taskName.length > 120) return json({ error: 'ข้อมูลกิจการหรือประเภทงานไม่ถูกต้อง' }, 400);
      if (!['pending', 'in_progress', 'completed'].includes(status)) return json({ error: 'สถานะงานไม่ถูกต้อง' }, 400);
      if (dueDate && !/^\d{4}-\d{2}-\d{2}$/.test(dueDate)) return json({ error: 'รูปแบบกำหนดส่งไม่ถูกต้อง' }, 400);
      if (note.length > 2000) return json({ error: 'หมายเหตุยาวเกินไป' }, 400);
      let result;
      try {
        result = await env.DB.prepare(
          "UPDATE annual_tasks SET business_name = ?, task_code = ?, task_name = ?, status = ?, due_date = ?, note = ?, updated_by = ?, updated_at = ? WHERE id = ? AND workspace_id = ? AND EXISTS (SELECT 1 FROM workspace_memberships wm JOIN workspaces w ON w.id = wm.workspace_id WHERE wm.user_id = ? AND wm.workspace_id = ? AND wm.status = 'active' AND w.status = 'active')"
        ).bind(business.companyName, taskCode, taskName, status, dueDate || null, note, user.id, new Date().toISOString(), id, workspaceAccess.workspaceId, user.id, workspaceAccess.workspaceId).run();
      } catch (error) {
        const current = await env.DB.prepare('SELECT fiscal_year, business_id FROM annual_tasks WHERE id = ? AND workspace_id = ?').bind(id, workspaceAccess.workspaceId).first() as { fiscal_year?: string; business_id?: string } | null;
        if (!current) return json({ error: 'ไม่พบรายการงานนี้' }, 404);
        const duplicate = await env.DB.prepare('SELECT id FROM annual_tasks WHERE workspace_id = ? AND fiscal_year = ? AND business_id = ? AND task_code = ? AND id != ?').bind(workspaceAccess.workspaceId, current.fiscal_year, current.business_id, taskCode, id).first();
        if (duplicate) return json({ error: 'กิจการนี้มีงานประเภทนี้ในรอบปีดังกล่าวแล้ว' }, 409);
        throw error;
      }
      if (!result.meta?.changes) return json({ error: 'ไม่พบรายการงานนี้' }, 404);
      await env.DB.prepare("INSERT INTO audit_events (id, workspace_id, actor_user_id, action, resource_type, resource_id, metadata_json, created_at) VALUES (?, ?, ?, 'annual_task.updated', 'annual_task', ?, ?, ?)")
        .bind(randomToken(18), workspaceAccess.workspaceId, user.id, id, JSON.stringify({ username: user.username, businessName: business.companyName, taskName, status }), new Date().toISOString()).run();
      return json({ ok: true });
    }

    if (annualTaskMatch && request.method === 'DELETE') {
      const authenticatedUser = await requireUser(request, env);
      if (!authenticatedUser) return json({ error: 'กรุณาเข้าสู่ระบบใหม่' }, 401);
      const workspaceAccess = await getWorkspaceAccess(authenticatedUser, env);
      if (!workspaceAccess) return json({ error: 'บัญชีนี้ไม่มีสิทธิ์เข้า Workspace M101' }, 403);
      if (workspaceAccess.membershipType !== 'owner') return json({ error: 'เฉพาะ Owner เท่านั้นที่จัดการงานประจำปีได้' }, 403);
      const user = workspaceAccess.user;
      if (!user) return json({ error: 'กรุณาเข้าสู่ระบบใหม่' }, 401);
      const task = await env.DB.prepare('SELECT business_id, business_name, task_name, fiscal_year FROM annual_tasks WHERE id = ? AND workspace_id = ?').bind(annualTaskMatch[1], workspaceAccess.workspaceId).first() as { business_id?: string; business_name?: string; task_name?: string; fiscal_year?: string } | null;
      if (!task) return json({ error: 'ไม่พบรายการงานนี้' }, 404);
      const result = await env.DB.prepare(
        "DELETE FROM annual_tasks WHERE id = ? AND workspace_id = ? AND EXISTS (SELECT 1 FROM workspace_memberships wm JOIN workspaces w ON w.id = wm.workspace_id WHERE wm.user_id = ? AND wm.workspace_id = ? AND wm.status = 'active' AND w.status = 'active')"
      ).bind(annualTaskMatch[1], workspaceAccess.workspaceId, user.id, workspaceAccess.workspaceId).run();
      if (!result.meta?.changes) return json({ error: 'ไม่พบรายการงานนี้ หรือสิทธิ์ Workspace เปลี่ยนแปลงระหว่างดำเนินการ' }, 404);
      await env.DB.prepare("INSERT INTO audit_events (id, workspace_id, actor_user_id, action, resource_type, resource_id, metadata_json, created_at) VALUES (?, ?, ?, 'annual_task.deleted', 'annual_task', ?, ?, ?)")
        .bind(randomToken(18), workspaceAccess.workspaceId, user.id, annualTaskMatch[1], JSON.stringify({ username: user.username, businessName: String(task.business_name || ''), taskName: String(task.task_name || ''), fiscalYear: String(task.fiscal_year || '') }), new Date().toISOString()).run();
      return json({ ok: true });
    }



    if (path.startsWith('/api/workspace/invitations')) return json({ error: 'ระบบคำเชิญผ่านอีเมลถูกแทนที่ด้วยบัญชีที่ Owner สร้างโดยตรง' }, 410);

    if (path === '/api/workspace/assignments' && request.method === 'GET') {
      const access = await requireWorkspaceAccess(request, env);
      if (!access) return json({ error: 'กรุณาเข้าสู่ระบบใหม่' }, 401);
      if (access.membershipType !== 'owner') return json({ error: 'เฉพาะ Owner เท่านั้นที่ดูแลการมอบหมายได้' }, 403);
      const result = await env.DB.prepare("SELECT ba.id, ba.business_id, ba.user_id, u.email, u.display_name, ba.assigned_by, ba.created_at FROM business_assignments ba JOIN users u ON u.id = ba.user_id JOIN workspace_memberships wm ON wm.workspace_id = ba.workspace_id AND wm.user_id = ba.user_id WHERE ba.workspace_id = ? AND wm.status = 'active' AND wm.membership_type = 'collaborator' ORDER BY ba.created_at DESC").bind(access.workspaceId).all();
      return json({ assignments: result.results || [] });
    }

    if (path === '/api/workspace/assignments' && request.method === 'POST') {
      const access = await requireWorkspaceAccess(request, env);
      if (!access) return json({ error: 'กรุณาเข้าสู่ระบบใหม่' }, 401);
      if (access.membershipType !== 'owner') return json({ error: 'เฉพาะ Owner เท่านั้นที่มอบหมายกิจการได้' }, 403);
      const body = await request.json() as { businessId?: string; userId?: string };
      const businessId = String(body.businessId || '').trim(), userId = String(body.userId || '').trim();
      if (!businessId || businessId.length > 160 || !userId || userId.length > 160) return json({ error: 'รหัสกิจการหรือสมาชิกไม่ถูกต้อง' }, 400);
      const business = await findWorkspaceBusiness(access.workspaceId, businessId, env);
      if (!business) return json({ error: 'ไม่พบกิจการนี้ในทะเบียนของ Workspace' }, 404);
      const collaborator = await env.DB.prepare("SELECT user_id FROM workspace_memberships WHERE workspace_id = ? AND user_id = ? AND membership_type = 'collaborator' AND status = 'active'").bind(access.workspaceId, userId).first();
      if (!collaborator) return json({ error: 'ไม่พบสมาชิกที่มีสถานะ Collaborator ใน Workspace นี้' }, 404);
      const existing = await env.DB.prepare('SELECT id FROM business_assignments WHERE workspace_id = ? AND business_id = ? AND user_id = ?').bind(access.workspaceId, businessId, userId).first();
      if (existing) return json({ ok: true, alreadyAssigned: true });
      const id = randomToken(18), now = new Date().toISOString();
      const results = await env.DB.batch([
        env.DB.prepare("INSERT INTO business_assignments (id, workspace_id, business_id, user_id, assigned_by, created_at) SELECT ?, ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM workspace_memberships wm JOIN workspaces w ON w.id = wm.workspace_id WHERE wm.workspace_id = ? AND wm.user_id = ? AND wm.membership_type = 'collaborator' AND wm.status = 'active' AND w.status = 'active') AND EXISTS (SELECT 1 FROM workspace_memberships owner_membership JOIN workspaces owner_workspace ON owner_workspace.id = owner_membership.workspace_id WHERE owner_membership.workspace_id = ? AND owner_membership.user_id = ? AND owner_membership.membership_type = 'owner' AND owner_membership.status = 'active' AND owner_workspace.status = 'active')").bind(id, access.workspaceId, businessId, userId, access.user.id, now, access.workspaceId, userId, access.workspaceId, access.user.id),
        env.DB.prepare("INSERT INTO audit_events (id, workspace_id, actor_user_id, action, resource_type, resource_id, metadata_json, created_at) SELECT ?, ?, ?, ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM business_assignments WHERE id = ?)").bind(randomToken(18), access.workspaceId, access.user.id, 'business.assignment.created', 'business_assignment', id, JSON.stringify({ businessId, collaboratorUserId: userId }), now, id)
      ]);
      if (Number(results[0]?.meta?.changes || 0) !== 1) return json({ error: 'สมาชิกหรือสิทธิ์ Owner เปลี่ยนแปลงระหว่างดำเนินการ กรุณารีเฟรชแล้วลองใหม่' }, 409);
      return json({ ok: true, id }, 201);
    }

    const assignmentDeleteMatch = path.match(/^\/api\/workspace\/assignments\/([A-Za-z0-9_-]+)$/);
    if (assignmentDeleteMatch && request.method === 'DELETE') {
      const access = await requireWorkspaceAccess(request, env);
      if (!access) return json({ error: 'กรุณาเข้าสู่ระบบใหม่' }, 401);
      if (access.membershipType !== 'owner') return json({ error: 'เฉพาะ Owner เท่านั้นที่ยกเลิกการมอบหมายได้' }, 403);
      const id = assignmentDeleteMatch[1];
      const assignment = await env.DB.prepare('SELECT business_id, user_id FROM business_assignments WHERE id = ? AND workspace_id = ?').bind(id, access.workspaceId).first() as { business_id?: string; user_id?: string } | null;
      if (!assignment) return json({ error: 'ไม่พบรายการมอบหมายนี้' }, 404);
      const now = new Date().toISOString();
      const results = await env.DB.batch([
        env.DB.prepare("DELETE FROM business_assignments WHERE id = ? AND workspace_id = ? AND EXISTS (SELECT 1 FROM workspace_memberships wm JOIN workspaces w ON w.id = wm.workspace_id WHERE wm.user_id = ? AND wm.workspace_id = ? AND wm.membership_type = 'owner' AND wm.status = 'active' AND w.status = 'active')").bind(id, access.workspaceId, access.user.id, access.workspaceId),
        env.DB.prepare("INSERT INTO audit_events (id, workspace_id, actor_user_id, action, resource_type, resource_id, metadata_json, created_at) SELECT ?, ?, ?, ?, ?, ?, ?, ? WHERE changes() = 1").bind(randomToken(18), access.workspaceId, access.user.id, 'business.assignment.revoked', 'business_assignment', id, JSON.stringify({ businessId: assignment.business_id || '', collaboratorUserId: assignment.user_id || '' }), now)
      ]);
      if (!results[0]?.meta?.changes) return json({ error: 'ไม่พบรายการมอบหมายนี้ หรือสิทธิ์ Owner เปลี่ยนแปลงแล้ว' }, 404);
      return json({ ok: true });
    }

    return json({ error: 'API route not found' }, 404);
  } catch (error) {
    if (path === '/api/auth/bootstrap' && request.method === 'POST') {
      console.error('M101 bootstrap failed at stage:', bootstrapStage, error);
      return json({ error: 'ตั้งค่า Owner ไม่สำเร็จ กรุณาลองใหม่หลังตรวจสอบระบบ' }, 500);
    }
    console.error('M101 API error', error);
    return json({ error: 'เกิดข้อผิดพลาดภายในระบบ Cloudflare' }, 500);
  }
}
