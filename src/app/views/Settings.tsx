import { useRef, useState } from 'react';
import { CalendarDays, Copy, Database, Download, FileSpreadsheet, Monitor, Moon, Palette, Sun, Trash2, Upload, UserRound } from 'lucide-react';
import { api } from '../api';
import { Button, Dialog, Field, HEADING_CLASS, Input, PageHeader, Select } from '../ui';
import { fiscalYearLabel } from '../format';
import { exportRecords } from '../excel';
import type { BusinessRecord, DirectoryData, SessionUser } from '../types';

export type ThemeChoice = 'light' | 'dark' | 'system';

const THEMES: { id: ThemeChoice; label: string; icon: typeof Sun }[] = [
  { id: 'light', label: 'สว่าง', icon: Sun },
  { id: 'dark', label: 'มืด', icon: Moon },
  { id: 'system', label: 'ตามอุปกรณ์', icon: Monitor },
];

interface Props {
  data: DirectoryData;
  year: string;
  records: BusinessRecord[];
  user: SessionUser | null;
  theme: ThemeChoice;
  onThemeChange: (t: ThemeChoice) => void;
  onReplaceData: (next: DirectoryData) => void;
  onEditData: (fn: (prev: DirectoryData) => DirectoryData) => void;
  onSelectYear: (code: string) => void;
}

export function Settings({ data, year, records, user, theme, onThemeChange, onReplaceData, onEditData, onSelectYear }: Props) {
  const isOwner = user?.role === 'admin';
  const fileRef = useRef<HTMLInputElement>(null);
  const [message, setMessage] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);
  const [copyFrom, setCopyFrom] = useState('');
  const [pwOpen, setPwOpen] = useState(false);

  const flash = (tone: 'ok' | 'error', text: string) => setMessage({ tone, text });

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
      onReplaceData({ recordsByYear: parsed.recordsByYear, availableYears: years, directoryRevision: data.directoryRevision });
      flash('ok', 'กู้คืนข้อมูลแล้ว ระบบจะบันทึกอัตโนมัติ');
    } catch (err) {
      flash('error', err instanceof Error ? err.message : 'กู้คืนไม่สำเร็จ');
    } finally {
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const copyYear = () => {
    if (!copyFrom || copyFrom === year) return;
    if (!window.confirm(`คัดลอกรายชื่อจากรอบ ${fiscalYearLabel(copyFrom)} มาเพิ่มในรอบ ${fiscalYearLabel(year)} ?`)) return;
    const now = new Date().toISOString();
    const source = data.recordsByYear[copyFrom] || [];
    const copies: BusinessRecord[] = source.map((r) => ({ ...r, id: crypto.randomUUID(), status: 'pending', createdAt: now, updatedAt: now }));
    onEditData((prev) => ({ ...prev, recordsByYear: { ...prev.recordsByYear, [year]: [...(prev.recordsByYear[year] || []), ...copies] } }));
    flash('ok', `คัดลอก ${copies.length} รายการแล้ว`);
  };

  const deleteYear = (code: string) => {
    if (data.availableYears.length <= 1) return flash('error', 'ต้องเหลืออย่างน้อยหนึ่งรอบปี');
    if (!window.confirm(`ลบรอบ ${fiscalYearLabel(code)} และรายการทั้งหมดในรอบนั้น? ไม่สามารถย้อนกลับได้`)) return;
    const remaining = data.availableYears.filter((y) => y !== code);
    onEditData((prev) => {
      const { [code]: _removed, ...rest } = prev.recordsByYear;
      return { ...prev, availableYears: remaining, recordsByYear: rest };
    });
    onSelectYear(remaining[0]);
    flash('ok', `ลบรอบ ${fiscalYearLabel(code)} แล้ว`);
  };

  return (
    <>
      <PageHeader title="ตั้งค่า" description="ธีม รอบปี ข้อมูล และบัญชีของคุณ" />

      <div className="grid gap-4 lg:grid-cols-2">
        <section className="rounded-xl border border-line bg-surface p-6">
          <div className="mb-5 flex items-center gap-3">
            <span className="grid size-8 place-items-center rounded-lg text-rb-indigo bg-rb-indigo/10" aria-hidden><Palette size={16} /></span>
            <h2 className={HEADING_CLASS}>ธีม</h2>
          </div>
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
        </section>

        <section className="rounded-xl border border-line bg-surface p-6">
          <div className="mb-5 flex items-center gap-3">
            <span className="grid size-8 place-items-center rounded-lg text-rb-teal-ink bg-rb-teal/10" aria-hidden><UserRound size={16} /></span>
            <h2 className={HEADING_CLASS}>บัญชี</h2>
          </div>
          <dl className="mt-4 text-sm">
            <div className="flex justify-between py-1.5">
              <dt className="text-ink-muted">ชื่อผู้ใช้</dt>
              <dd>{user?.username ?? '—'}</dd>
            </div>
            <div className="flex justify-between py-1.5">
              <dt className="text-ink-muted">สิทธิ์</dt>
              <dd>{isOwner ? 'Owner' : 'สมาชิก'}</dd>
            </div>
          </dl>
          <Button className="mt-4" onClick={() => setPwOpen(true)}>
            เปลี่ยนรหัสผ่าน
          </Button>
        </section>

        <section className="rounded-xl border border-line bg-surface p-6 lg:col-span-2">
          <div className="mb-5 flex items-center gap-3">
            <span className="grid size-8 place-items-center rounded-lg text-rb-sky bg-rb-sky/10" aria-hidden><CalendarDays size={16} /></span>
            <h2 className={HEADING_CLASS}>รอบปีบัญชี</h2>
          </div>
          <ul className="mt-4 divide-y divide-line text-sm">
            {data.availableYears.map((code) => (
              <li key={code} className="flex items-center justify-between py-2.5">
                <span>
                  พ.ศ. {fiscalYearLabel(code)} <span className="text-ink-muted">· {(data.recordsByYear[code] || []).length} รายการ</span>
                </span>
                {isOwner && (
                  <button onClick={() => deleteYear(code)} className="text-ink-muted hover:text-danger" aria-label={`ลบรอบ ${fiscalYearLabel(code)}`}>
                    <Trash2 size={16} />
                  </button>
                )}
              </li>
            ))}
          </ul>
          {isOwner && data.availableYears.length > 1 && (
            <div className="mt-5 flex flex-wrap items-end gap-3 border-t border-line pt-5">
              <Field label={`คัดลอกรายชื่อจากรอบอื่นมายัง พ.ศ. ${fiscalYearLabel(year)}`}>
                <Select value={copyFrom} onChange={(e) => setCopyFrom(e.target.value)} className="w-56">
                  <option value="">เลือกรอบต้นทาง</option>
                  {data.availableYears
                    .filter((y) => y !== year)
                    .map((y) => (
                      <option key={y} value={y}>
                        พ.ศ. {fiscalYearLabel(y)}
                      </option>
                    ))}
                </Select>
              </Field>
              <Button onClick={copyYear} disabled={!copyFrom}>
                <Copy size={16} /> คัดลอก
              </Button>
            </div>
          )}
        </section>

        <section className="rounded-xl border border-line bg-surface p-6 lg:col-span-2">
          <div className="mb-5 flex items-center gap-3">
            <span className="grid size-8 place-items-center rounded-lg text-rb-amber-ink bg-rb-amber/15" aria-hidden><Database size={16} /></span>
            <h2 className={HEADING_CLASS}>ส่งออกและสำรองข้อมูล</h2>
          </div>
          <p className="mt-1 text-sm text-ink-muted">ไฟล์สำรองและไฟล์ Excel มีรหัสผ่านและรหัส e-Filing ในรูปแบบข้อความธรรมดา เก็บไว้ในที่ปลอดภัย</p>
          <div className="mt-4 flex flex-wrap gap-2">
            <Button onClick={() => exportRecords(records, year)}>
              <FileSpreadsheet size={16} /> ส่งออก Excel รอบนี้
            </Button>
            <Button onClick={backup}>
              <Download size={16} /> ดาวน์โหลดไฟล์สำรอง JSON
            </Button>
            {isOwner && (
              <>
                <Button onClick={() => fileRef.current?.click()}>
                  <Upload size={16} /> กู้คืนจากไฟล์ JSON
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
              </>
            )}
          </div>
          {message && (
            <p className={`mt-3 text-sm ${message.tone === 'ok' ? 'text-success' : 'text-danger'}`} role="status">
              {message.text}
            </p>
          )}
        </section>
      </div>

      {pwOpen && <ChangePassword onClose={() => setPwOpen(false)} onDone={() => flash('ok', 'เปลี่ยนรหัสผ่านแล้ว')} />}
    </>
  );
}

function ChangePassword({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    if (next.length < 12) return setError('รหัสผ่านใหม่ต้องมีอย่างน้อย 12 ตัวอักษร');
    if (next !== confirm) return setError('รหัสผ่านใหม่ทั้งสองช่องไม่ตรงกัน');
    setBusy(true);
    try {
      await api.changePassword(current, next);
      onDone();
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'เปลี่ยนรหัสผ่านไม่สำเร็จ');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open
      title="เปลี่ยนรหัสผ่าน"
      onClose={onClose}
      width="max-w-sm"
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
        <Field label="รหัสผ่านปัจจุบัน">
          <Input type="password" value={current} onChange={(e) => setCurrent(e.target.value)} autoComplete="current-password" />
        </Field>
        <Field label="รหัสผ่านใหม่" hint="อย่างน้อย 12 ตัวอักษร">
          <Input type="password" value={next} onChange={(e) => setNext(e.target.value)} autoComplete="new-password" />
        </Field>
        <Field label="ยืนยันรหัสผ่านใหม่">
          <Input type="password" value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="new-password" />
        </Field>
        {error && <p className="text-sm text-danger" role="alert">{error}</p>}
      </div>
    </Dialog>
  );
}
