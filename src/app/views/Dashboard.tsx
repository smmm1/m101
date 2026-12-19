import { useEffect, useState } from 'react';
import { formatDate } from '../format';
import { Building2, CircleCheck, Clock, Loader, Store, TriangleAlert, UserRound } from 'lucide-react';
import { EmptyState } from '../ui';

const TYPE_TINT: Record<string, string> = {
  company: 'border-sky-200 bg-sky-50 text-sky-700',
  partnership: 'border-amber-200 bg-amber-50 text-amber-700',
  individual: 'border-emerald-200 bg-emerald-50 text-emerald-700',
};
import { STATUS_LABEL, TYPE_LABEL, type BusinessRecord, type BusinessStatus, type BusinessType } from '../types';

type Route = 'dashboard' | 'businesses' | 'tasks' | 'settings';

const STATUS_BAR: Record<BusinessStatus, string> = {
  pending: 'bg-ink-muted/40',
  in_progress: 'bg-ink/70',
  completed: 'bg-ink',
};

// Eases from 0 to the target once on mount.
function useCountUp(target: number, duration = 800) {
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

function Figure({ value }: { value: number }) {
  const shown = useCountUp(value);
  return <>{shown.toLocaleString('th-TH')}</>;
}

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
  const completed = count('completed');
  const percent = total ? Math.round((completed / total) * 100) : 0;
  const incomplete = records.filter((r) => !r.password || !r.eFilingCode).length;
  const recent = [...records].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 8);
  const statuses = (Object.keys(STATUS_LABEL) as BusinessStatus[]).map((s) => ({ id: s, label: STATUS_LABEL[s], count: count(s) }));
  const types = (Object.keys(TYPE_LABEL) as BusinessType[]).map((t) => ({ id: t, label: TYPE_LABEL[t], count: records.filter((r) => r.type === t).length }));

  return (
    <div className="stagger mx-auto flex max-w-5xl flex-col gap-14 pb-16">
      <header className="flex flex-col gap-2">
        <p className="text-xs uppercase tracking-[0.18em] text-ink-muted">พ.ศ. {Number(year) + 2500}</p>
        <h1 className="text-3xl font-medium tracking-tight">สวัสดี, {displayName}</h1>
      </header>

      <section aria-label="ภาพรวม" className="flex flex-col gap-8">
        <div className="flex flex-wrap items-end gap-x-12 gap-y-6">
          <div>
            <p className="text-sm text-ink-muted">กิจการทั้งหมด</p>
            <p className="tabular mt-1 text-7xl font-light tracking-tight"><Figure value={total} /></p>
          </div>
          <div>
            <p className="text-sm text-ink-muted">เสร็จสิ้น</p>
            <p className="tabular mt-1 text-5xl font-light tracking-tight"><Figure value={percent} />%</p>
          </div>
        </div>

        <div className="flex h-[3px] w-full overflow-hidden rounded-full bg-line" role="img" aria-label="สัดส่วนสถานะ">
          {statuses.map((s) =>
            s.count ? <span key={s.id} className={STATUS_BAR[s.id]} style={{ width: `${(s.count / total) * 100}%` }} /> : null,
          )}
        </div>

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {[
            { key: 'pending', label: STATUS_LABEL.pending, value: count('pending'), icon: <Clock size={16} />, tone: 'text-ink-muted' },
            { key: 'in_progress', label: STATUS_LABEL.in_progress, value: count('in_progress'), icon: <Loader size={16} />, tone: 'text-ink' },
            { key: 'completed', label: STATUS_LABEL.completed, value: completed, icon: <CircleCheck size={16} />, tone: 'text-ink' },
            { key: 'incomplete', label: 'ข้อมูลไม่ครบ', value: incomplete, icon: <TriangleAlert size={16} />, tone: incomplete ? 'text-warn' : 'text-ink-muted' },
          ].map((c) => (
            <div key={c.key} className="flex flex-col gap-4 rounded-xl border border-line bg-surface p-5">
              <div className="flex items-center justify-between text-ink-muted">
                <span className="text-sm">{c.label}</span>
                <span className={c.tone}>{c.icon}</span>
              </div>
              <p className="tabular text-3xl font-light"><Figure value={c.value} /></p>
            </div>
          ))}
        </div>
      </section>

      <div className="grid gap-12 lg:grid-cols-5">
        <section className="flex flex-col gap-4 lg:col-span-3" aria-labelledby="recent-title">
          <div className="flex items-baseline justify-between border-b border-line pb-3">
            <h2 id="recent-title" className="text-sm font-medium">กิจกรรมล่าสุด</h2>
            <button onClick={() => onNavigate('businesses')} className="text-xs text-ink-muted hover:text-ink">ดูทั้งหมด</button>
          </div>
          {recent.length === 0 ? (
            <EmptyState title="ยังไม่มีกิจการในรอบนี้" hint="เพิ่มกิจการแรกจากหน้าทะเบียนกิจการ" />
          ) : (
            <ol className="flex flex-col">
              {recent.map((r) => (
                <li key={r.id} className="grid grid-cols-[1fr_auto] items-baseline gap-4 border-b border-line/60 py-3.5 last:border-0">
                  <div className="min-w-0">
                    <p className="truncate text-sm">{r.companyName || '—'}</p>
                    <p className="mt-0.5 text-xs text-ink-muted">{TYPE_LABEL[r.type]} · {formatDate(r.updatedAt)}</p>
                  </div>
                  <span className="text-xs text-ink-muted">{STATUS_LABEL[r.status]}</span>
                </li>
              ))}
            </ol>
          )}
        </section>

        <section className="flex flex-col gap-4 lg:col-span-2" aria-labelledby="type-title">
          <div className="border-b border-line pb-3">
            <h2 id="type-title" className="text-sm font-medium">ประเภทนิติบุคคล</h2>
          </div>
          <ul className="flex flex-col gap-5">
            {types.map((t) => {
              const width = total ? (t.count / total) * 100 : 0;
              return (
                <li key={t.id} className="flex flex-col gap-2">
                  <div className="flex items-center justify-between text-sm">
                    <span className="flex items-center gap-2.5">
                      <span className={`grid size-7 place-items-center rounded-md border ${TYPE_TINT[t.id] ?? "border-line bg-surface-muted text-ink-muted"}`}>
                        {t.id === 'company' ? <Building2 size={14} /> : t.id === 'partnership' ? <Store size={14} /> : <UserRound size={14} />}
                      </span>
                      {t.label}
                    </span>
                    <span className="tabular text-ink-muted">{t.count}</span>
                  </div>
                  <div className="h-px w-full bg-line">
                    <div className="h-px bg-ink transition-all duration-700" style={{ width: `${width}%` }} />
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      </div>
    </div>
  );
}
