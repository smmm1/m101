import { useState, type FormEvent } from 'react';
import { api } from './api';
import { BrandMark, Button, Field, Input } from './ui';
import type { SessionUser } from './types';

export function Login({ onSuccess }: { onSuccess: (user: SessionUser) => Promise<void> | void }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const { user } = await api.login(username.trim(), password);
      await onSuccess(user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'เข้าสู่ระบบไม่สำเร็จ');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid h-full place-items-center p-4">
      <form onSubmit={submit} className="w-full max-w-sm rounded-xl border border-line bg-surface p-7 shadow-sm">
        <div className="mb-6 flex flex-col items-start gap-4">
          <BrandMark size={40} />
          <div>
            <h1 className="text-xl font-semibold tracking-tight">เข้าสู่ระบบ</h1>
            <p className="mt-1 text-sm text-ink-muted">ระบบจัดการทะเบียนกิจการ</p>
          </div>
        </div>
        <div className="flex flex-col gap-4">
          <Field label="ชื่อผู้ใช้">
            <Input value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" autoFocus required />
          </Field>
          <Field label="รหัสผ่าน">
            <Input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required />
          </Field>
          {error && <p className="text-sm text-danger" role="alert">{error}</p>}
          <Button type="submit" variant="primary" disabled={busy} className="mt-1 w-full py-2.5">
            {busy ? 'กำลังเข้าสู่ระบบ…' : 'เข้าสู่ระบบ'}
          </Button>
        </div>
      </form>
    </div>
  );
}
