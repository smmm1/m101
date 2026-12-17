import { CheckCircle2, Clock, Layers, Loader2 } from 'lucide-react';
import type { BusinessRecord, BusinessStatus } from '../types';

type Filter = 'all' | BusinessStatus;

const CARDS: { id: Filter; label: string; icon: typeof Layers; tone: string; bar: string }[] = [
  { id: 'all', label: 'ทั้งหมด', icon: Layers, tone: 'text-ink bg-surface-muted', bar: 'bg-ink' },
  { id: 'pending', label: 'รอดำเนินการ', icon: Clock, tone: 'text-ink bg-surface-muted', bar: 'bg-ink-muted' },
  { id: 'in_progress', label: 'กำลังดำเนินการ', icon: Loader2, tone: 'text-ink bg-surface-muted', bar: 'bg-ink/60' },
  { id: 'completed', label: 'เสร็จสิ้น', icon: CheckCircle2, tone: 'text-ink bg-surface-muted', bar: 'bg-ink/30' },
];

/** Compact overview of the register. Each card doubles as a shortcut that filters the list below. */
export function BusinessSummary({
  records,
  active,
  onSelect,
}: {
  records: BusinessRecord[];
  active: Filter;
  onSelect: (filter: Filter) => void;
}) {
  const total = records.length;
  const countOf = (id: Filter) => (id === 'all' ? total : records.filter((r) => r.status === id).length);

  return (
    <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
      {CARDS.map(({ id, label, icon: Icon, tone, bar }) => {
        const count = countOf(id);
        const share = total ? Math.round((count / total) * 100) : 0;
        const selected = active === id;
        return (
          <button
            key={id}
            onClick={() => onSelect(id)}
            aria-pressed={selected}
            className={`card-lift group rounded-xl border bg-surface p-3.5 text-left transition ${
              selected ? 'border-accent ring-2 ring-accent/20' : 'border-line/70'
            }`}
          >
            <div className="flex items-center justify-between">
              <span className="text-xs text-ink-muted">{label}</span>
              <span className={`grid size-7 place-items-center rounded-lg ${tone}`}>
                <Icon size={14} />
              </span>
            </div>
            <div className="mt-2 flex items-baseline gap-2">
              <span className="tabular text-xl font-semibold">{count.toLocaleString('th-TH')}</span>
              {id !== 'all' && <span className="text-xs text-ink-muted">{share}%</span>}
            </div>
            <div className="mt-2.5 h-1.5 overflow-hidden rounded-full bg-surface-muted">
              <div className={`h-full rounded-full ${bar} transition-[width] duration-700 ease-out`} style={{ width: `${id === 'all' ? 100 : share}%` }} />
            </div>
          </button>
        );
      })}
    </div>
  );
}
