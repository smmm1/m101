import { useEffect, useState } from 'react';
import { formatDate } from '../format';
import { Building2, Store, TriangleAlert, UserRound } from 'lucide-react';
import { EmptyState, HEADING_CLASS, PageHeader } from '../ui';
import { STATUS_LABEL, TYPE_LABEL, type BusinessRecord, type BusinessStatus, type BusinessType } from '../types';

const TYPE_TINT: Record<string, string> = {
  company: 'border-rb-indigo/30 bg-rb-indigo/5 text-rb-indigo',
  partnership: 'border-rb-amber/30 bg-rb-amber/5 text-rb-amber-ink',
  individual: 'border-rb-teal/30 bg-rb-teal/5 text-rb-teal-ink',
};

type Route = 'dashboard' | 'businesses' | 'tasks' | 'settings';

// Status colours stay neutral; the only accent on this screen is the indigo progress bar.
const STATUS_BAR: Record<BusinessStatus, string> = {
  pending: 'bg-ink-muted/40',
  in_progress: 'bg-ink/70',
  completed: 'bg-rb-indigo',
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
    <div className="stagger mx-auto flex max-w-5xl flex-col gap-y-8 pb-16">
      <PageHeader
        title={`สวัสดี, ${displayName}`}
        description={`ภาพรวมรอบ พ.ศ. ${Number(year) + 2500} · ${total.toLocaleString('th-TH')} กิจการ`}
        actions={
          <button onClick={() => onNavigate('businesses')} className="text-sm text-ink-muted transition hover:text-ink">
            ไปที่ทะเบียนกิจการ →
          </button>
        }
      />

      <section aria-label="ตัวเลขสรุป" className="flex flex-col gap-y-6">
        <div className="flex flex-col items-center gap-2 py-4 text-center">
          <p className={HEADING_CLASS}>กิจการทั้งหมด {total.toLocaleString('th-TH')} · เสร็จแล้ว</p>
          <p className="tabular text-7xl font-light tracking-tight text-ink sm:text-8xl">
            <Figure value={percent} />
            <span className="ml-1 text-3xl font-light text-ink-muted">%</span>
          </p>
          <p className="text-sm text-ink-muted">
            เสร็จแล้ว <span className="tabular text-ink">{completed.toLocaleString('th-TH')}</span> จาก <span className="tabular">{total.toLocaleString('th-TH')}</span> กิจการ
          </p>
          <div className="mt-3 h-1.5 w-full max-w-md overflow-hidden rounded-full bg-line" aria-hidden>
            <div className="h-full rounded-full bg-rb-indigo transition-all duration-700" style={{ width: `${percent}%` }} />
          </div>
        </div>

        <ul className="grid grid-cols-2 gap-3 lg:grid-cols-4" aria-label="สถานะ">
          {statuses.map((s) => (
            <li key={s.id} className="flex flex-col gap-2 rounded-xl border border-line bg-surface p-4">
              <div className="flex items-center gap-2 text-xs text-ink-muted">
                <span className={`size-2 rounded-full ${STATUS_BAR[s.id]}`} />
                {s.label}
              </div>
              <span className="tabular text-2xl font-light tracking-tight">
                <Figure value={s.count} />
              </span>
            </li>
          ))}
        </ul>

        <div>
          <div className="flex h-[3px] w-full overflow-hidden rounded-full bg-line" role="img" aria-label="สัดส่วนสถานะ">
            {statuses.map((s) =>
              s.count ? <span key={s.id} className={STATUS_BAR[s.id]} style={{ width: `${(s.count / total) * 100}%` }} /> : null,
            )}
          </div>
        </div>
      </section>

      <div className="grid gap-12 lg:grid-cols-5">
        <section className="flex flex-col gap-4 lg:col-span-3" aria-labelledby="recent-title">
          <div className="flex items-baseline justify-between border-b border-line pb-3">
            <h2 id="recent-title" className={HEADING_CLASS}>กิจกรรมล่าสุด</h2>
            <button onClick={() => onNavigate('businesses')} className="text-xs text-ink-muted hover:text-ink">ดูทั้งหมด</button>
          </div>
          {recent.length === 0 ? (
            <EmptyState title="ยังไม่มีกิจการในรอบนี้" hint="เพิ่มกิจการแรกจากหน้าทะเบียนกิจการ" icon={<Building2 size={20} />} />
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
            <h2 id="type-title" className={HEADING_CLASS}>ประเภทนิติบุคคล</h2>
          </div>
          <ul className="flex flex-col gap-5">
            {types.map((t) => {
              const width = total ? (t.count / total) * 100 : 0;
              const Icon = t.id === 'company' ? Building2 : t.id === 'partnership' ? Store : UserRound;
              return (
                <li key={t.id} className="flex flex-col gap-2">
                  <div className="flex items-center justify-between text-sm">
                    <span className="flex items-center gap-2.5">
                      <span className={`grid size-7 place-items-center rounded-md border ${TYPE_TINT[t.id] ?? 'border-line bg-surface-muted text-ink-muted'}`}>
                        <Icon size={14} />
                      </span>
                      {t.label}
                    </span>
                    <span className="tabular text-ink-muted">{t.count}</span>
                  </div>
                  <div className="h-px w-full bg-line">
                    <div className="h-px bg-rb-indigo transition-all duration-700" style={{ width: `${width}%` }} />
                  </div>
                </li>
              );
            })}
          </ul>
          {incomplete > 0 && (
            <p className="flex items-center gap-2 pt-2 text-sm text-rb-amber-ink">
              <TriangleAlert size={15} aria-hidden />
              ข้อมูลเข้าระบบไม่ครบ {incomplete.toLocaleString('th-TH')} รายการ
            </p>
          )}
        </section>
      </div>
    </div>
  );
}
