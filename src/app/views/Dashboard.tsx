import { ArrowRight } from 'lucide-react';
import { Badge, Card, PageHeader } from '../ui';
import { formatDate } from '../format';
import { STATUS_LABEL, TYPE_LABEL, type BusinessRecord, type BusinessStatus, type BusinessType } from '../types';

type Route = 'dashboard' | 'businesses' | 'tasks' | 'settings';

export function Dashboard({ records, year, onNavigate }: { records: BusinessRecord[]; year: string; onNavigate: (r: Route) => void }) {
  const total = records.length;
  const byStatus = (Object.keys(STATUS_LABEL) as BusinessStatus[]).map((s) => ({
    id: s,
    label: STATUS_LABEL[s],
    count: records.filter((r) => r.status === s).length,
  }));
  const byType = (Object.keys(TYPE_LABEL) as BusinessType[]).map((t) => ({
    id: t,
    label: TYPE_LABEL[t],
    count: records.filter((r) => r.type === t).length,
  }));
  const completed = byStatus.find((s) => s.id === 'completed')?.count ?? 0;
  const percent = total ? Math.round((completed / total) * 100) : 0;
  const missingSecrets = records.filter((r) => !r.password || !r.eFilingCode).length;
  const recent = [...records].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 6);

  return (
    <>
      <PageHeader title="ภาพรวม" description={`พ.ศ. ${Number(year) + 2500}`} />

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Stat label="กิจการทั้งหมด" value={total} />
        <Stat label="เสร็จสิ้นแล้ว" value={`${percent}%`} hint={`${completed} จาก ${total} รายการ`} />
        <Stat label="รอดำเนินการ" value={byStatus[0].count} />
        <Stat label="ข้อมูลไม่ครบ" value={missingSecrets} hint="ขาดรหัสผ่านหรือ e-Filing" />
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        <Card className="p-5 lg:col-span-1">
          <h2 className="mb-4 text-sm font-semibold">สถานะ</h2>
          <div className="flex flex-col gap-4">
            {byStatus.map((s) => (
              <Bar key={s.id} label={s.label} count={s.count} total={total} />
            ))}
          </div>
          <h2 className="mt-6 mb-4 text-sm font-semibold">ประเภท</h2>
          <div className="flex flex-col gap-4">
            {byType.map((t) => (
              <Bar key={t.id} label={t.label} count={t.count} total={total} />
            ))}
          </div>
        </Card>

        <Card className="p-5 lg:col-span-2">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-sm font-semibold">แก้ไขล่าสุด</h2>
            <button onClick={() => onNavigate('businesses')} className="flex items-center gap-1 text-sm text-accent hover:underline">
              ดูทั้งหมด <ArrowRight size={14} />
            </button>
          </div>
          <ul className="divide-y divide-line">
            {recent.map((r) => (
              <li key={r.id} className="flex items-center justify-between gap-4 py-3">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium">{r.companyName || '—'}</p>
                  <p className="text-xs text-ink-muted">
                    {TYPE_LABEL[r.type]} · {formatDate(r.updatedAt)}
                  </p>
                </div>
                <Badge tone={r.status === 'completed' ? 'success' : r.status === 'in_progress' ? 'accent' : 'warn'}>
                  {STATUS_LABEL[r.status]}
                </Badge>
              </li>
            ))}
            {recent.length === 0 && <li className="py-8 text-center text-sm text-ink-muted">ยังไม่มีกิจการในรอบปีนี้</li>}
          </ul>
        </Card>
      </div>
    </>
  );
}

function Stat({ label, value, hint }: { label: string; value: string | number; hint?: string }) {
  return (
    <Card className="p-5">
      <p className="text-sm text-ink-muted">{label}</p>
      <p className="mt-2 text-3xl font-semibold tracking-tight">{value}</p>
      {hint && <p className="mt-1 text-xs text-ink-muted">{hint}</p>}
    </Card>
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
      <div className="h-2 overflow-hidden rounded-full bg-surface-muted">
        <div className="h-full rounded-full bg-accent transition-all" style={{ width: `${width}%` }} />
      </div>
    </div>
  );
}
