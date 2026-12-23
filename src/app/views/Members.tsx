import { useEffect, useState } from 'react';
import { History, KeyRound, Plus, Users } from 'lucide-react';
import { api, type ActivityEvent, type ManagedUser } from '../api';
import { Badge, Button, Dialog, EmptyState, ErrorNotice, Field, FilterTabs, HEADING_CLASS, Input, PageHeader, SearchField, Spinner, Stat, StatRow } from '../ui';
import { formatDate } from '../format';

type Tab = 'members' | 'activity';

export function Members() {
  const [tab, setTab] = useState<Tab>('members');
  return (
    <>
      <PageHeader title="สมาชิกและกิจกรรม" description="จัดการบัญชีสมาชิกและดูประวัติการใช้งาน (เฉพาะ Owner)" />
      <div className="mb-6">
        <FilterTabs<Tab>
          items={[
            { id: 'members', label: 'สมาชิก' },
            { id: 'activity', label: 'กิจกรรม' },
          ]}
          value={tab}
          onChange={setTab}
        />
      </div>
      {tab === 'members' ? <MemberList /> : <ActivityList />}
    </>
  );
}

function MemberList() {
  const [users, setUsers] = useState<ManagedUser[] | null>(null);
  const [error, setError] = useState('');
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<ManagedUser | null>(null);

  const load = () =>
    api
      .listUsers()
      .then((r) => setUsers(r.users))
      .catch((e) => setError(e instanceof Error ? e.message : 'โหลดรายชื่อไม่สำเร็จ'));

  useEffect(() => {
    load();
  }, []);

  const [query, setQuery] = useState('');
  const all = users ?? [];
  const activeCount = all.filter((u) => u.account_status === 'active').length;
  const visibleUsers = all.filter((u) => {
    const q = query.trim().toLowerCase();
    return !q || u.username.toLowerCase().includes(q) || (u.display_name ?? '').toLowerCase().includes(q);
  });

  return (
    <>
      <div className="mb-8">
        <StatRow>
          <Stat label="สมาชิกทั้งหมด" value={all.length} />
          <Stat label="ใช้งานอยู่" value={activeCount} />
          <Stat label="ถูกระงับ" value={all.length - activeCount} />
        </StatRow>
      </div>
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <SearchField value={query} onChange={setQuery} placeholder="ค้นหาชื่อผู้ใช้หรือชื่อที่แสดง" className="w-full sm:w-72" />
        <Button variant="primary" onClick={() => setCreating(true)} className="ml-auto">
          <Plus size={16} /> เพิ่มสมาชิก
        </Button>
      </div>
      {error && <ErrorNotice className="mb-3" message={error} onRetry={load} />}
      {!users && !error && <Spinner label="กำลังโหลดสมาชิก…" />}
      {users && (
        <div className="overflow-x-auto">
          <table className="w-full table-fixed text-sm"><colgroup><col className="hidden w-44 md:table-column" /><col /><col className="hidden w-32 md:table-column" /><col className="w-28 md:w-32" /><col className="hidden w-40 md:table-column" /><col className="w-12" /></colgroup>
            <thead className={`border-b border-line text-left ${HEADING_CLASS}`}>
              <tr>
                <th className="hidden px-4 py-3 font-normal md:table-cell">ชื่อผู้ใช้</th>
                <th className="px-4 py-3 font-normal">ชื่อที่แสดง</th>
                <th className="hidden px-4 py-3 font-normal md:table-cell">บทบาท</th>
                <th className="px-4 py-3 font-normal">สถานะ</th>
                <th className="hidden px-4 py-3 font-normal md:table-cell">เข้าระบบได้</th>
                <th className="w-12 px-4 py-3" />
              </tr>
            </thead>
            <tbody>
              {visibleUsers.map((u) => (
                <tr key={u.id} className="border-b border-line/70 transition-colors last:border-0 hover:bg-surface-muted/70">
                  <td className="hidden truncate px-4 py-3 font-mono text-xs md:table-cell" title={u.username}>{u.username}</td>
                  <td className="truncate px-4 py-3" title={u.display_name || undefined}>{u.display_name || '—'}</td>
                  <td className="hidden truncate px-4 py-3 md:table-cell" title={u.role === 'admin' ? 'Owner' : 'สมาชิก'}>{u.role === 'admin' ? 'Owner' : 'สมาชิก'}</td>
                  <td className="px-4 py-3">
                    <Badge tone={u.account_status === 'active' ? 'success' : 'danger'}>
                      {u.account_status === 'active' ? 'ใช้งาน' : 'ระงับ'}
                    </Badge>
                  </td>
                  <td className="hidden px-4 py-3 md:table-cell">
                    {u.local_password_set ? 'ได้' : <span className="text-warn">ยังไม่ตั้งรหัสผ่าน</span>}
                  </td>
                  <td className="px-4 py-3">
                    {u.role !== 'admin' && (
                      <button onClick={() => setEditing(u)} className="text-ink-muted hover:text-ink" aria-label="แก้ไข" title="แก้ไข">
                        <KeyRound size={16} />
                      </button>
                    )}
                  </td>
                </tr>
              ))}
              {visibleUsers.length === 0 && (
                <tr>
                  <td colSpan={6}>
                    <EmptyState
                      icon={<Users size={20} />}
                      title={query.trim() ? 'ไม่พบสมาชิกที่ตรงกับคำค้น' : 'ยังไม่มีสมาชิก'}
                      hint={query.trim() ? 'ลองค้นหาด้วยคำอื่น' : 'กดเพิ่มสมาชิกเพื่อสร้างบัญชีให้ผู้ใช้'}
                    />
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {creating && (
        <CreateMember
          onClose={() => setCreating(false)}
          onDone={() => {
            setCreating(false);
            load();
          }}
        />
      )}
      {editing && (
        <EditMember
          user={editing}
          onClose={() => setEditing(null)}
          onDone={() => {
            setEditing(null);
            load();
          }}
        />
      )}
    </>
  );
}

function CreateMember({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    if (!/^[A-Za-z0-9._-]{3,32}$/.test(username)) return setError('ID ต้องยาว 3–32 ตัว ใช้ได้เฉพาะ a-z, 0-9, จุด, ขีดกลาง หรือขีดล่าง');
    if (password.length < 12) return setError('รหัสผ่านต้องมีอย่างน้อย 12 ตัวอักษร');
    setBusy(true);
    try {
      await api.createUser({ username, displayName: displayName.trim(), password });
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'สร้างบัญชีไม่สำเร็จ');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open
      title="เพิ่มสมาชิก"
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            ยกเลิก
          </Button>
          <Button variant="primary" onClick={submit} disabled={busy}>
            สร้างบัญชี
          </Button>
        </>
      }
    >
      <div className="grid gap-4">
        <Field label="ชื่อผู้ใช้">
          <Input value={username} onChange={(e) => setUsername(e.target.value)} autoFocus />
        </Field>
        <Field label="ชื่อที่แสดง">
          <Input value={displayName} onChange={(e) => setDisplayName(e.target.value)} />
        </Field>
        <Field label="รหัสผ่านเริ่มต้น" hint="อย่างน้อย 12 ตัวอักษร ส่งให้สมาชิกผ่านช่องทางที่ปลอดภัย">
          <Input type="password" value={password} onChange={(e) => setPassword(e.target.value)} />
        </Field>
        {error && <p className="text-sm text-danger" role="alert">{error}</p>}
      </div>
    </Dialog>
  );
}

function EditMember({ user, onClose, onDone }: { user: ManagedUser; onClose: () => void; onDone: () => void }) {
  const [displayName, setDisplayName] = useState(user.display_name ?? '');
  const [active, setActive] = useState(user.account_status === 'active');
  const [newPassword, setNewPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    if (newPassword && newPassword.length < 12) return setError('รหัสผ่านใหม่ต้องมีอย่างน้อย 12 ตัวอักษร');
    setBusy(true);
    try {
      await api.updateUser(user.id, {
        displayName: displayName.trim(),
        accountStatus: active ? 'active' : 'suspended',
        ...(newPassword ? { newPassword } : {}),
      });
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'บันทึกไม่สำเร็จ');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open
      title={`แก้ไข ${user.username}`}
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            ยกเลิก
          </Button>
          <Button variant="primary" onClick={submit} disabled={busy}>
            บันทึก
          </Button>
        </>
      }
    >
      <div className="grid gap-4">
        <Field label="ชื่อที่แสดง">
          <Input value={displayName} onChange={(e) => setDisplayName(e.target.value)} />
        </Field>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} className="size-4 accent-[var(--accent)]" />
          อนุญาตให้เข้าระบบ
        </label>
        <Field label="ตั้งรหัสผ่านใหม่" hint="เว้นว่างไว้หากไม่ต้องการเปลี่ยน ระบบจะออกจากระบบทุกเครื่องของบัญชีนี้">
          <Input type="password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} />
        </Field>
        {error && <p className="text-sm text-danger" role="alert">{error}</p>}
      </div>
    </Dialog>
  );
}

function ActivityList() {
  const [events, setEvents] = useState<ActivityEvent[] | null>(null);
  const [error, setError] = useState('');
  const load = () => {
    setError('');
    api
      .activity()
      .then((r) => setEvents(r.events))
      .catch((e) => setError(e instanceof Error ? e.message : 'โหลดกิจกรรมไม่สำเร็จ'));
  };
  useEffect(() => {
    load();
  }, []);

  if (error) return <ErrorNotice message={error} onRetry={load} />;
  if (!events) return <Spinner label="กำลังโหลดกิจกรรม…" />;

  return (
    <div className="overflow-x-auto">
      <table className="w-full table-fixed text-sm"><colgroup><col className="w-[104px] md:w-40" /><col className="w-[120px] md:w-48" /><col className="hidden w-32 md:table-column" /><col /></colgroup>
        <thead className={`border-b border-line text-left ${HEADING_CLASS}`}>
          <tr>
            <th className="px-4 py-3 font-normal">เวลา</th>
            <th className="px-4 py-3 font-normal">การกระทำ</th>
            <th className="hidden px-4 py-3 font-normal md:table-cell">ประเภท</th>
            <th className="px-4 py-3 font-normal">รายละเอียด</th>
          </tr>
        </thead>
        <tbody>
          {events.map((e) => (
            <tr key={e.id} className="border-b border-line/70 transition-colors last:border-0 hover:bg-surface-muted/70">
              <td className="truncate px-4 py-3 text-ink-muted" title={formatDate(e.created_at)}>{formatDate(e.created_at)}</td>
              <td className="truncate px-4 py-3 font-mono text-xs" title={e.action}>{e.action}</td>
              <td className="hidden truncate px-4 py-3 md:table-cell" title={e.resource_type}>{e.resource_type}</td>
              <td className="truncate px-4 py-3 text-ink-muted" title={e.metadata_json ? truncate(e.metadata_json) : undefined}>{e.metadata_json ? truncate(e.metadata_json) : '—'}</td>
            </tr>
          ))}
          {events.length === 0 && (
            <tr>
              <td colSpan={4}>
                <EmptyState icon={<History size={20} />} title="ยังไม่มีกิจกรรม" />
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

function truncate(s: string) {
  return s.length > 120 ? s.slice(0, 117) + '…' : s;
}
