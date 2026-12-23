import { useState, type FormEvent } from 'react';
import { api } from './api';
import { Button, Input } from './ui';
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
    <div className="login-bg grid h-full place-items-center p-6 text-[#111827]">
      <form onSubmit={submit} className="flex w-full max-w-[340px] flex-col gap-3 rounded-2xl border border-[#e5e7eb] bg-white px-8 py-10 shadow-[0_1px_2px_rgb(17_24_39/0.04),0_8px_24px_-12px_rgb(17_24_39/0.12)]">
        <div className="mb-6 flex flex-col items-center gap-[18px]">
          <span className="grid size-11 place-items-center rounded-xl bg-[#111827] text-lg font-semibold text-white">M</span>
          <div className="text-center">
            <h1 className="text-lg font-medium tracking-tight">เข้าสู่ระบบ</h1>
            <p className="mt-1 text-sm text-[#6b7280]">ทะเบียนกิจการ</p>
          </div>
        </div>
        <Input
          aria-label="ชื่อผู้ใช้"
          placeholder="ชื่อผู้ใช้"
          value={username}
          onChange={(e) => setUsername(e.target.value)}
          autoComplete="username"
          autoFocus
          required
          className="h-11 rounded-[10px] border-[#e5e7eb] bg-white px-3.5 text-sm text-[#111827] placeholder:text-[#9aa3ae] focus:!border-[#4f46e5] focus:!shadow-none focus:!ring-0 focus:!outline-none"
        />
        <Input
          type="password"
          aria-label="รหัสผ่าน"
          placeholder="รหัสผ่าน"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          autoComplete="current-password"
          required
          className="h-11 rounded-[10px] border-[#e5e7eb] bg-white px-3.5 text-sm text-[#111827] placeholder:text-[#9aa3ae] focus:!border-[#4f46e5] focus:!shadow-none focus:!ring-0 focus:!outline-none"
        />
        {error && <p className="text-sm text-[#111827]" role="alert">{error}</p>}
        <Button
          type="submit"
          variant="primary"
          disabled={busy}
          className="mt-1 h-11 w-full rounded-[10px] !bg-none !bg-[#111827] text-sm font-medium !text-white shadow-none hover:!bg-black hover:shadow-none hover:translate-y-0"
        >
          {busy ? 'กำลังเข้าสู่ระบบ…' : 'เข้าสู่ระบบ'}
        </Button>
      </form>
    </div>
  );
}
