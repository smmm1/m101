import { useEffect, useMemo, useState } from 'react';
import { formatDate } from '../format';
import { Building2, Store, TriangleAlert, UserRound } from 'lucide-react';
import { api } from '../api';
import { EmptyState, HEADING_CLASS, PageHeader, Stat, StatRow } from '../ui';
import { daysUntil } from './Tasks';
import { STATUS_LABEL, TYPE_LABEL, type AnnualTask, type BusinessRecord, type BusinessStatus, type BusinessType } from '../types';

const TYPE_TINT: Record<string, string> = {
  company: 'border-sky-200 bg-sky-50 text-sky-700',
  partnership: 'border-amber-200 bg-amber-50 text-amber-700',
  individual: 'border-emerald-200 bg-emerald-50 text-emerald-700',
};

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

  const [tasks, setTasks] = useState<AnnualTask[] | null>(null);
  const [tasksError, setTasksError] = useState('');
  const today = useMemo(() => {
    const local = new Date(Date.now() + 7 * 3600_000);
    return Date.parse(`${local.toISOString().slice(0, 10)}T00:00:00+07:00`);
  }, []);
  useEffect(() => {
    let alive = true;
    setTasks(null);
    setTasksError('');
    api
      .listTasks(year)
      .then(({ tasks: list }) => alive && setTasks(list))
      .catch((err) => alive && setTasksError(err instanceof Error ? err.message : 'โหลดงานไม่สำเร็จ'));
    return () => {
      alive = false;
    };
  }, [year]);
  // Open tasks due today or within the next 7 days, earliest first, at most 5 rows.
  const upcoming = (tasks ?? [])
    .filter((t) => t.status !== 'completed' && t.dueDate && daysUntil(t.dueDate, today) >= 0 && daysUntil(t.dueDate, today) <= 7)
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate))
    .slice(0, 5);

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

      <section aria-labelledby="upcoming-title" className="flex flex-col gap-3">
        <div className="flex items-baseline justify-between border-b border-line pb-3">
          <h2 id="upcoming-title" className={HEADING_CLASS}>ใกล้ถึงกำหนดใน 7 วัน</h2>
          <button onClick={() => onNavigate('tasks')} className="text-xs text-ink-muted hover:text-ink">ดูทั้งหมด</button>
        </div>
        {tasksError ? (
          <p className="text-sm text-danger" role="alert">{tasksError}</p>
        ) : tasks === null ? (
          <p className="text-sm text-ink-muted">กำลังโหลดงาน…</p>
        ) : upcoming.length === 0 ? (
          <p className="text-sm text-ink-muted">ไม่มีงานที่ถึงกำหนดใน 7 วัน</p>
        ) : (
          <ul className="flex flex-col">
            {upcoming.map((t) => {
              const days = daysUntil(t.dueDate, today);
              return (
                <li key={t.id} className="border-b border-line/60 last:border-0">
                  <button
                    type="button"
                    onClick={() => onNavigate('tasks')}
                    className="grid w-full grid-cols-[1fr_auto] items-baseline gap-4 rounded-sm py-3 text-left transition-colors hover:bg-surface-muted/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink/30"
                  >
                    <span className="min-w-0">
                      <span className="block truncate text-sm">{t.taskName}</span>
                      <span className="mt-0.5 block truncate text-xs text-ink-muted">{t.businessName || '—'}</span>
                    </span>
                    <span className="text-xs text-ink-muted tabular">{days === 0 ? 'วันนี้' : `อีก ${days} วัน`}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section aria-label="ตัวเลขสรุป" className="flex flex-col gap-y-8">
        <StatRow>
          <Stat label="กิจการทั้งหมด" value={<Figure value={total} />} />
          <Stat label={STATUS_LABEL.pending} value={<Figure value={count('pending')} />} tone="text-ink-muted" />
          <Stat label={STATUS_LABEL.in_progress} value={<Figure value={count('in_progress')} />} />
          <Stat label={STATUS_LABEL.completed} value={<><Figure value={completed} /><span className="ml-1.5 text-sm text-ink-muted">{percent}%</span></>} />
        </StatRow>

        <div>
          <div className="flex h-[3px] w-full overflow-hidden rounded-full bg-line" role="img" aria-label="สัดส่วนสถานะ">
            {statuses.map((s) =>
              s.count ? <span key={s.id} className={STATUS_BAR[s.id]} style={{ width: `${(s.count / total) * 100}%` }} /> : null,
            )}
          </div>
          <ul className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-xs text-ink-muted">
            {statuses.map((s) => (
              <li key={s.id} className="flex items-center gap-2">
                <span className={`size-1.5 rounded-full ${STATUS_BAR[s.id]}`} />
                {s.label} <span className="tabular">{s.count.toLocaleString('th-TH')}</span>
              </li>
            ))}
          </ul>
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
                    <div className="h-px bg-ink transition-all duration-700" style={{ width: `${width}%` }} />
                  </div>
                </li>
              );
            })}
          </ul>
          {incomplete > 0 && (
            <p className="flex items-center gap-2 pt-2 text-sm text-warn">
              <TriangleAlert size={15} aria-hidden />
              ข้อมูลเข้าระบบไม่ครบ {incomplete.toLocaleString('th-TH')} รายการ
            </p>
          )}
        </section>
      </div>
    </div>
  );
}
