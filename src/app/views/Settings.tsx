import { useRef, useState } from 'react';
import { Download, Monitor, Moon, Sun, Upload } from 'lucide-react';
import { Button, Card, PageHeader } from '../ui';
import type { DirectoryData, SessionUser } from '../types';

export type ThemeChoice = 'light' | 'dark' | 'system';

const THEMES: { id: ThemeChoice; label: string; icon: typeof Sun }[] = [
  { id: 'light', label: 'สว่าง', icon: Sun },
  { id: 'dark', label: 'มืด', icon: Moon },
  { id: 'system', label: 'ตามอุปกรณ์', icon: Monitor },
];

interface Props {
  data: DirectoryData;
  user: SessionUser | null;
  theme: ThemeChoice;
  onThemeChange: (t: ThemeChoice) => void;
  onReplaceData: (next: DirectoryData) => void;
}

export function Settings({ data, user, theme, onThemeChange, onReplaceData }: Props) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [message, setMessage] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);

  const backup = () => {
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `m101-backup-${new Date().toISOString().slice(0, 10)}.json`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const restore = async (file: File) => {
    try {
      const parsed = JSON.parse(await file.text()) as Partial<DirectoryData>;
      if (!parsed.recordsByYear || typeof parsed.recordsByYear !== 'object') throw new Error('ไฟล์ไม่ได้อยู่ในรูปแบบที่ถูกต้อง');
      const years = Object.keys(parsed.recordsByYear);
      if (!years.length) throw new Error('ไฟล์ไม่มีข้อมูลรอบปี');
      if (!window.confirm(`จะแทนที่ข้อมูลปัจจุบันด้วยไฟล์นี้ (${years.length} รอบปี) ดำเนินการต่อ?`)) return;
      onReplaceData({
        recordsByYear: parsed.recordsByYear,
        availableYears: years,
        directoryRevision: data.directoryRevision,
      });
      setMessage({ tone: 'ok', text: 'กู้คืนข้อมูลแล้ว ระบบจะบันทึกอัตโนมัติ' });
    } catch (err) {
      setMessage({ tone: 'error', text: err instanceof Error ? err.message : 'กู้คืนไม่สำเร็จ' });
    } finally {
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  return (
    <>
      <PageHeader title="ตั้งค่า" description="ธีมการแสดงผลและการสำรองข้อมูล" />

      <div className="grid gap-4 lg:grid-cols-2">
        <Card className="p-5">
          <h2 className="text-sm font-semibold">ธีม</h2>
          <div className="mt-4 grid grid-cols-3 gap-2">
            {THEMES.map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                onClick={() => onThemeChange(id)}
                className={`flex flex-col items-center gap-2 rounded-lg border p-4 text-sm transition ${
                  theme === id ? 'border-accent bg-accent-soft text-accent' : 'border-line text-ink-muted hover:text-ink'
                }`}
              >
                <Icon size={20} />
                {label}
              </button>
            ))}
          </div>
        </Card>

        <Card className="p-5">
          <h2 className="text-sm font-semibold">บัญชี</h2>
          <dl className="mt-4 text-sm">
            <div className="flex justify-between py-1.5">
              <dt className="text-ink-muted">ชื่อผู้ใช้</dt>
              <dd>{user?.username ?? '—'}</dd>
            </div>
            <div className="flex justify-between py-1.5">
              <dt className="text-ink-muted">สิทธิ์</dt>
              <dd>{user?.membershipType === 'owner' ? 'Owner' : 'สมาชิก'}</dd>
            </div>
          </dl>
        </Card>

        <Card className="p-5 lg:col-span-2">
          <h2 className="text-sm font-semibold">สำรองและกู้คืนข้อมูล</h2>
          <p className="mt-1 text-sm text-ink-muted">
            ไฟล์สำรองมีรหัสผ่านและรหัส e-Filing ในรูปแบบข้อความธรรมดา เก็บไว้ในที่ปลอดภัยและอย่าส่งต่อ
          </p>
          <div className="mt-4 flex flex-wrap gap-2">
            <Button onClick={backup}>
              <Download size={16} /> ดาวน์โหลดไฟล์สำรอง
            </Button>
            <Button onClick={() => fileRef.current?.click()}>
              <Upload size={16} /> กู้คืนจากไฟล์
            </Button>
            <input
              ref={fileRef}
              type="file"
              accept="application/json,.json"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) restore(file);
              }}
            />
          </div>
          {message && (
            <p className={`mt-3 text-sm ${message.tone === 'ok' ? 'text-success' : 'text-danger'}`} role="status">
              {message.text}
            </p>
          )}
        </Card>
      </div>
    </>
  );
}
