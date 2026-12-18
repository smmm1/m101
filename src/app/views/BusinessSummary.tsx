import type { BusinessRecord, BusinessStatus } from '../types';

type Filter = 'all' | BusinessStatus;

const CARDS: { id: Filter; label: string }[] = [
  { id: 'all', label: 'ทั้งหมด' },
  { id: 'pending', label: 'รอดำเนินการ' },
  { id: 'in_progress', label: 'กำลังดำเนินการ' },
  { id: 'completed', label: 'เสร็จสิ้น' },
];

/** Register totals as a quiet row of figures. Each figure also filters the list below. */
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
    <div className="mb-8 grid grid-cols-2 gap-x-6 gap-y-4 border-y border-line py-4 lg:grid-cols-4">
      {CARDS.map(({ id, label }) => {
        const selected = active === id;
        return (
          <button
            key={id}
            onClick={() => onSelect(id)}
            aria-pressed={selected}
            className={`group flex flex-col items-start text-left transition ${selected ? 'text-ink' : 'text-ink-muted hover:text-ink'}`}
          >
            <span className="text-xs">{label}</span>
            <span className={`tabular mt-1 text-2xl font-light tracking-tight ${selected ? 'text-ink' : ''}`}>{countOf(id).toLocaleString('th-TH')}</span>
            <span className={`mt-2 h-px w-8 transition-all ${selected ? 'w-full bg-ink' : 'bg-transparent group-hover:bg-line'}`} />
          </button>
        );
      })}
    </div>
  );
}
