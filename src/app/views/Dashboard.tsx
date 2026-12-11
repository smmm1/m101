import { useEffect, useState, type ReactNode } from 'react';
import { ArrowRight, Building2, CheckCircle2, Clock, ShieldAlert } from 'lucide-react';
import { Avatar, Badge, Card, EmptyState } from '../ui';
import { formatDate } from '../format';
import { STATUS_LABEL, TYPE_LABEL, type BusinessRecord, type BusinessStatus, type BusinessType } from '../types';

// Counts from 0 to the target once on mount, so KPI numbers feel alive.
function useCountUp(target: number, duration = 700) {
  const [shown, setShown] = useState(0);
  useEffect(() => {
    let frame = 0;
    const start = performance.now();
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / duration);
      setShown(Math.round(target * (1 - Math.pow(1 - t, 3))));
      if (t < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [target, duration]);
  return shown;
}

type Route = 'dashboard' | 'businesses' | 'tasks' | 'settings';

const STATUS_COLOR: Record<BusinessStatus, string> = {
  pending: 'bg-amber-400',
  in_progress: 'bg-indigo-500',
  completed: 'bg-emerald-500',
};

export function Dashboard({
  records,
  year,
  displayName,
  onNavigate,
}: {
  records: BusinessRecord[];
  year: string;
  displayName: string;
  onNavigate: (r: Route) => void;
}) {
  const total = records.length;
  const count = (s: BusinessStatus) => records.filter((r) => r.status === s).length;
  const byStatus = (Object.keys(STATUS_LABEL) as BusinessStatus[]).map((s) => ({ id: s, label: STATUS_LABEL[s], count: count(s) }));
  const byType = (Object.keys(TYPE_LABEL) as BusinessType[]).map((t) => ({
    id: t,
    label: TYPE_LABEL[t],
    count: records.filter((r) => r.type === t).length,
  }));
  const completed = count('completed');
  const percent = total ? Math.round((completed / total) * 100) : 0;
  const incomplete = records.filter((r) => !r.password || !r.eFilingCode).length;
  const recent = [...records].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 6);

  return (
    <div className="stagger mx-auto flex max-w-6xl flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-sm text-ink-muted">พ.ศ. {Number(year) + 2500}</p>
          <h1 className="grad-text mt-1 text-2xl font-semibold tracking-tight">สวัสดี, {displayName}</h1>
        </div>
        <button onClick={() => onNavigate('businesses')} className="flex items-center gap-1 text-sm font-medium text-accent hover:opacity-80">
          ไปที่ทะเบียนกิจการ <ArrowRight size={15} />
        </button>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Kpi icon={<Building2 size={18} />} tone="indigo" label="กิจการทั้งหมด" value={total} />
        <Kpi icon={<CheckCircle2 size={18} />} tone="emerald" label="เสร็จสิ้นแล้ว" value={`${percent}%`} hint={`${completed} จาก ${total} รายการ`} />
        <Kpi icon={<Clock size={18} />} tone="amber" label="รอดำเนินการ" value={count('pending')} />
        <Kpi icon={<ShieldAlert size={18} />} tone="rose" label="ข้อมูลไม่ครบ" value={incomplete} hint="ขาดรหัสผ่านหรือ e-Filing" />
      </div>

      <div className="grid gap-4 lg:grid-cols-5">
        <Card className="p-6 lg:col-span-2">
          <h2 className="text-sm font-semibold">ความคืบหน้า</h2>
          <div className="mt-5 flex justify-center">
            <Ring percent={percent} />
          </div>
          <div className="mt-6 flex h-2.5 overflow-hidden rounded-full bg-surface-muted">
            {byStatus.map((s) =>
              s.count ? <span key={s.id} className={STATUS_COLOR[s.id]} style={{ width: `${(s.count / total) * 100}%` }} /> : null,
            )}
          </div>
          <ul className="mt-4 flex flex-col gap-2.5 text-sm">
            {byStatus.map((s) => (
              <li key={s.id} className="flex items-center justify-between">
                <span className="flex items-center gap-2">
                  <span className={`size-2 rounded-full ${STATUS_COLOR[s.id]}`} />
                  {s.label}
                </span>
                <span className="font-medium">{s.count}</span>
              </li>
            ))}
          </ul>
          <div className="mt-6 border-t border-line pt-5">
            <h3 className="mb-3 text-xs font-medium uppercase tracking-wide text-ink-muted">ประเภท</h3>
            <div className="flex flex-col gap-3">
              {byType.map((t) => (
                <Bar key={t.id} label={t.label} count={t.count} total={total} />
              ))}
            </div>
          </div>
        </Card>

        <Card className="p-6 lg:col-span-3">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-sm font-semibold">แก้ไขล่าสุด</h2>
            <span className="text-xs text-ink-muted">{recent.length} รายการล่าสุด</span>
          </div>
          {recent.length === 0 ? (
            <EmptyState title="ยังไม่มีกิจการในรอบนี้" hint="เพิ่มกิจการแรกจากหน้าทะเบียน หรือนำเข้าจากไฟล์ Excel" />
          ) : (
            <ul className="divide-y divide-line">
              {recent.map((r) => (
                <li key={r.id} className="flex items-center gap-3 py-3">
                  <Avatar name={r.companyName || '?'} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">{r.companyName || '—'}</p>
                    <p className="text-xs text-ink-muted">
                      {TYPE_LABEL[r.type]} · แก้ไข {formatDate(r.updatedAt)}
                    </p>
                  </div>
                  <Badge tone={r.status === 'completed' ? 'success' : r.status === 'in_progress' ? 'accent' : 'warn'}>
                    {STATUS_LABEL[r.status]}
                  </Badge>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </div>
  );
}

function CountValue({ target }: { target: number }) {
  const shown = useCountUp(target);
  return <>{shown.toLocaleString('th-TH')}</>;
}

function Kpi({ icon, tone, label, value, hint }: { icon: ReactNode; tone: 'indigo' | 'emerald' | 'amber' | 'rose'; label: string; value: string | number; hint?: string }) {
  const toneClass = {
    indigo: 'from-indigo-500 to-violet-500 shadow-indigo-500/30',
    emerald: 'from-emerald-400 to-teal-500 shadow-emerald-500/30',
    amber: 'from-amber-400 to-orange-500 shadow-amber-500/30',
    rose: 'from-rose-400 to-pink-500 shadow-rose-500/30',
  }[tone];
  return (
    <Card className="card-lift sheen p-5">
      <div className="flex items-center justify-between">
        <p className="text-sm text-ink-muted">{label}</p>
        <span className={`grid size-9 place-items-center rounded-xl bg-gradient-to-br text-white shadow-lg ${toneClass}`}>{icon}</span>
      </div>
      <p className="tabular mt-3 text-3xl font-semibold tracking-tight">{typeof value === 'number' ? <CountValue target={value} /> : value}</p>
      {hint && <p className="mt-1 text-xs text-ink-muted">{hint}</p>}
    </Card>
  );
}

function Ring({ percent }: { percent: number }) {
  const r = 58;
  const c = 2 * Math.PI * r;
  // Start the arc empty, then animate to the real percentage after mount.
  const [drawn, setDrawn] = useState(0);
  useEffect(() => {
    const id = requestAnimationFrame(() => setDrawn(percent));
    return () => cancelAnimationFrame(id);
  }, [percent]);
  return (
    <div className="relative grid size-40 place-items-center">
      <svg viewBox="0 0 140 140" className="absolute inset-0 -rotate-90" aria-hidden>
        <circle cx="70" cy="70" r={r} fill="none" strokeWidth="12" className="stroke-surface-muted" />
        <circle
          cx="70"
          cy="70"
          r={r}
          fill="none"
          strokeWidth="12"
          strokeLinecap="round"
          className="stroke-accent transition-[stroke-dashoffset] duration-700 ease-out"
          strokeDasharray={c}
          strokeDashoffset={c * (1 - drawn / 100)}
        />
      </svg>
      <div className="text-center">
        <p className="text-3xl font-semibold tracking-tight">{percent}%</p>
        <p className="text-xs text-ink-muted">เสร็จสิ้น</p>
      </div>
    </div>
  );
}

function Bar({ label, count, total }: { label: string; count: number; total: number }) {
  const width = total ? (count / total) * 100 : 0;
  return (
    <div>
      <div className="mb-1.5 flex justify-between text-sm">
        <span>{label}</span>
        <span className="text-ink-muted">{count}</span>
      </div>
      <div className="h-1.5 overflow-hidden rounded-full bg-surface-muted">
        <div className="h-full rounded-full bg-accent transition-all" style={{ width: `${width}%` }} />
      </div>
    </div>
  );
}
