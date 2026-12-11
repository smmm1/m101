import type { AnnualTask, DirectoryData, SessionUser } from './types';

export class ApiError extends Error {
  status: number;
  conflict: boolean;
  constructor(message: string, status: number, conflict = false) {
    super(message);
    this.status = status;
    this.conflict = conflict;
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(path, {
    credentials: 'same-origin',
    cache: 'no-store',
    ...init,
    headers: init.body ? { 'Content-Type': 'application/json' } : undefined,
  });
  const data = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (!response.ok) {
    throw new ApiError(
      String(data.error || `เกิดข้อผิดพลาด (${response.status})`),
      response.status,
      Boolean(data.conflict),
    );
  }
  return data as T;
}

const json = (body: unknown) => JSON.stringify(body);

export const api = {
  me: () => request<{ user: SessionUser | null }>('/api/auth/me'),
  login: (username: string, password: string) =>
    request<{ user: SessionUser }>('/api/auth/login', { method: 'POST', body: json({ username, password }) }),
  logout: () => request<{ ok?: boolean }>('/api/auth/logout', { method: 'POST' }),
  loadData: () => request<DirectoryData>('/api/data'),
  saveData: (payload: {
    availableYears: string[];
    recordsByYear: DirectoryData['recordsByYear'];
    expectedDirectoryRevision: number;
  }) => request<unknown>('/api/data', { method: 'PUT', body: json(payload) }),
  listTasks: (year: string) => request<{ tasks: AnnualTask[] }>(`/api/annual-tasks?year=${encodeURIComponent(year)}`),
  createTask: (task: Omit<AnnualTask, 'id'>) =>
    request<{ task?: AnnualTask }>('/api/annual-tasks', { method: 'POST', body: json(task) }),
  updateTask: (id: string, task: Omit<AnnualTask, 'id' | 'fiscalYear' | 'businessId'>) =>
    request<unknown>(`/api/annual-tasks/${encodeURIComponent(id)}`, { method: 'PUT', body: json(task) }),
  deleteTask: (id: string) =>
    request<unknown>(`/api/annual-tasks/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  bootstrapStatus: () =>
    request<{ needsBootstrap: boolean; bootstrapReady: boolean; bootstrapMode: string }>('/api/auth/bootstrap-status'),
  bootstrap: (payload: { bootstrapKey: string; username: string; password: string; passwordConfirm: string }) =>
    request<{ user: SessionUser }>('/api/auth/bootstrap', { method: 'POST', body: json(payload) }),
  changePassword: (currentPassword: string, newPassword: string) =>
    request<{ ok: boolean }>('/api/auth/change-password', { method: 'POST', body: json({ currentPassword, newPassword }) }),
  listUsers: () =>
    request<{ users: ManagedUser[] }>('/api/admin/users'),
  createUser: (payload: { username: string; displayName: string; password: string }) =>
    request<{ ok: boolean }>('/api/admin/users', { method: 'POST', body: json(payload) }),
  updateUser: (id: string, payload: { username?: string; displayName?: string; accountStatus?: string; newPassword?: string }) =>
    request<{ ok: boolean }>(`/api/admin/users/${encodeURIComponent(id)}`, { method: 'PATCH', body: json(payload) }),
  activity: () => request<{ events: ActivityEvent[] }>('/api/admin/activity'),
};

export interface ManagedUser {
  id: string;
  username: string;
  display_name: string | null;
  role: string;
  account_status: string;
  local_password_set: number;
  created_at: string;
}

export interface ActivityEvent {
  id: string;
  actor_user_id: string | null;
  action: string;
  resource_type: string;
  resource_id: string | null;
  metadata_json: string | null;
  created_at: string;
}
