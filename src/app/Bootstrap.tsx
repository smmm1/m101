import { useState, type FormEvent } from 'react';
import { api } from './api';
import { Button, Field, Input } from './ui';
import type { SessionUser } from './types';

/** First-run setup: creates or claims the Owner account using the deployment bootstrap key. */
export function Bootstrap({ onDone }: { onDone: (user: SessionUser) => void }) {
  const [bootstrapKey, setBootstrapKey] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [passwordConfirm, setPasswordConfirm] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setError('');
    if (password.length < 11) return setError('รหัสผ่าน Owner ต้องมีอย่างน้อย 11 ตัวอักษร');
    if (password !== passwordConfirm) return setError('รหัสผ่านทั้งสองช่องไม่ตรงกัน');
    setBusy(true);
    try {
      const { user } = await api.bootstrap({ bootstrapKey, username: username.trim(), password, passwordConfirm });
      onDone(user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'ตั้งค่าไม่สำเร็จ');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid h-full place-items-center p-4">
      <form onSubmit={submit} className="w-full max-w-sm rounded-xl border border-line bg-surface p-7 shadow-sm">
        <h1 className="text-xl font-semibold">ตั้งค่า Owner ครั้งแรก</h1>
        <p className="mt-1 mb-6 text-sm text-ink-muted">ใช้รหัสตั้งค่าที่ผู้ดูแลระบบให้ไว้ตอน deploy</p>
        <div className="flex flex-col gap-4">
          <Field label="รหัสตั้งค่า (Bootstrap key)">
            <Input type="password" value={bootstrapKey} onChange={(e) => setBootstrapKey(e.target.value)} required />
          </Field>
          <Field label="ชื่อผู้ใช้ Owner" hint="3–32 ตัว: a-z, 0-9, จุด, ขีดกลาง, ขีดล่าง">
            <Input value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" required />
          </Field>
          <Field label="รหัสผ่าน (อย่างน้อย 11 ตัว)">
            <Input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" required />
          </Field>
          <Field label="ยืนยันรหัสผ่าน">
            <Input type="password" value={passwordConfirm} onChange={(e) => setPasswordConfirm(e.target.value)} autoComplete="new-password" required />
          </Field>
          {error && <p className="text-sm text-danger" role="alert">{error}</p>}
          <Button type="submit" variant="primary" disabled={busy} className="mt-1 w-full py-2.5">
            {busy ? 'กำลังตั้งค่า…' : 'สร้าง Owner'}
          </Button>
        </div>
      </form>
    </div>
  );
}
