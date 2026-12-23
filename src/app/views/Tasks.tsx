import { useCallback, useEffect, useMemo, useState } from 'react';
import { CalendarCheck, CircleAlert, CircleCheck, ClipboardList, Clock, Loader, Plus, Trash2 } from 'lucide-react';
import { api } from '../api';
import { Badge, Button, Dialog, EmptyState, Field, FilterTabs, HEADING_CLASS, Input, loadStoredState, PageHeader, saveStoredState, SearchField, Select, Spinner, Stat, StatRow } from '../ui';
import { formatDate } from '../format';
import { TASK_TYPES, type AnnualTask, type BusinessRecord, type TaskStatus } from '../types';

const STATUS_OPTIONS: { id: TaskStatus; label: string; dot: string; icon: typeof Clock }[] = [
  { id: 'pending', label: 'รอดำเนินการ', dot: 'bg-ink-muted/50', icon: Clock },
  { id: 'in_progress', label: 'กำลังดำเนินการ', dot: 'bg-ink', icon: Loader },
  { id: 'completed', label: 'เสร็จสิ้น', dot: 'bg-ink/25', icon: CircleCheck },
];

type Filter = 'all' | 'overdue' | 'week' | TaskStatus;

/** localStorage key for the remembered Tasks filter and search. */
const TASKS_FILTERS_KEY = 'm101.filters.tasks';
const FILTER_IDS: Filter[] = ['all', 'overdue', 'week', 'pending', 'in_progress', 'completed'];

const DAY = 86_400_000;

// Whole days from today to a yyyy-mm-dd date; negative means already past.
function daysUntil(date: string, today: number): number {
  const target = Date.parse(`${date}T00:00:00+07:00`);
  return Math.round((target - today) / DAY);
}

export function Tasks({ year, businesses, canEdit }: { year: string; businesses: BusinessRecord[]; canEdit: boolean }) {
  const [tasks, setTasks] = useState<AnnualTask[] | null>(null);
  const [error, setError] = useState('');
  const [adding, setAdding] = useState(false);
  const [stored] = useState(() => loadStoredState(TASKS_FILTERS_KEY));
  const [filter, setFilter] = useState<Filter>(() => (FILTER_IDS as unknown[]).includes(stored?.filter) ? (stored?.filter as Filter) : 'all');
  const [query, setQuery] = useState(() => (typeof stored?.query === 'string' ? stored.query : ''));
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkResult, setBulkResult] = useState('');
  const today = useMemo(() => {
    const local = new Date(Date.now() + 7 * 3600_000);
    return Date.parse(`${local.toISOString().slice(0, 10)}T00:00:00+07:00`);
  }, []);

  const load = useCallback(async () => {
    setError('');
    try {
      const { tasks: list } = await api.listTasks(year);
      setTasks(list);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'โหลดงานไม่สำเร็จ');
    }
  }, [year]);

  useEffect(() => {
    setTasks(null);
    load();
  }, [load]);

  useEffect(() => {
    saveStoredState(TASKS_FILTERS_KEY, { filter, query });
  }, [filter, query]);

  // A selection only applies to the rows the user picked under the current filter and search.
  useEffect(() => {
    setSelected(new Set());
    setBulkResult('');
  }, [filter, query]);

  const changeStatus = async (task: AnnualTask, status: TaskStatus) => {
    setTasks((list) => list?.map((t) => (t.id === task.id ? { ...t, status } : t)) ?? list);
    try {
      await api.updateTask(task.id, { businessName: task.businessName, taskCode: task.taskCode, taskName: task.taskName, status, dueDate: task.dueDate, note: task.note });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'อัปเดตไม่สำเร็จ');
      load();
    }
  };

  // Applies one status to each selected task using the same update call as the row select.
  // Failed rows stay selected so the user can retry them.
  const bulkChange = async (status: TaskStatus) => {
    const targets = all.filter((t) => selected.has(t.id));
    if (targets.length === 0) return;
    setBulkBusy(true);
    setBulkResult('');
    const failed = new Set<string>();
    for (const task of targets) {
      try {
        await api.updateTask(task.id, { businessName: task.businessName, taskCode: task.taskCode, taskName: task.taskName, status, dueDate: task.dueDate, note: task.note });
      } catch {
        failed.add(task.id);
      }
    }
    const ok = targets.length - failed.size;
    setBulkResult(`เปลี่ยนสถานะสำเร็จ ${ok} จาก ${targets.length} รายการ${failed.size ? ` · ไม่สำเร็จ ${failed.size} รายการ` : ''}`);
    setSelected(failed);
    setBulkBusy(false);
    load();
  };

  const toggleSelected = (id: string) =>
    setSelected((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const remove = async (task: AnnualTask) => {
    try {
      await api.deleteTask(task.id);
      setSelected((s) => {
        const next = new Set(s);
        next.delete(task.id);
        return next;
      });
      setTasks((list) => list?.filter((t) => t.id !== task.id) ?? list);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'ลบไม่สำเร็จ');
    }
  };

  const all = tasks ?? [];
  const open = all.filter((t) => t.status !== 'completed');
  const overdueCount = open.filter((t) => t.dueDate && daysUntil(t.dueDate, today) < 0).length;
  const weekCount = open.filter((t) => t.dueDate && daysUntil(t.dueDate, today) >= 0 && daysUntil(t.dueDate, today) <= 7).length;
  const doneCount = all.length - open.length;
  const donePercent = all.length ? Math.round((doneCount / all.length) * 100) : 0;

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = all.filter((t) => {
      if (q && !t.businessName.toLowerCase().includes(q) && !t.taskName.toLowerCase().includes(q)) return false;
      if (filter === 'all') return true;
      if (filter === 'overdue') return t.status !== 'completed' && !!t.dueDate && daysUntil(t.dueDate, today) < 0;
      if (filter === 'week') return t.status !== 'completed' && !!t.dueDate && daysUntil(t.dueDate, today) >= 0 && daysUntil(t.dueDate, today) <= 7;
      return t.status === filter;
    });
    // Open work first, earliest deadline first; finished work sinks to the bottom.
    return [...list].sort((a, b) => {
      if ((a.status === 'completed') !== (b.status === 'completed')) return a.status === 'completed' ? 1 : -1;
      return (a.dueDate || '9999').localeCompare(b.dueDate || '9999');
    });
  }, [all, filter, query, today]);

  const allVisibleSelected = visible.length > 0 && visible.every((t) => selected.has(t.id));
  const toggleAllVisible = () => setSelected(allVisibleSelected ? new Set() : new Set(visible.map((t) => t.id)));

  const filters: { id: Filter; label: string }[] = [
    { id: 'all', label: 'ทั้งหมด' },
    { id: 'overdue', label: 'เกินกำหนด' },
    { id: 'week', label: 'ภายใน 7 วัน' },
    { id: 'pending', label: 'รอดำเนินการ' },
    { id: 'in_progress', label: 'กำลังดำเนินการ' },
    { id: 'completed', label: 'เสร็จสิ้น' },
  ];

  return (
    <>
      <PageHeader
        title="งานประจำปี"
        description="ภ.ง.ด. งบการเงิน และงานประจำปีของแต่ละกิจการ"
        actions={
          canEdit ? (
            <Button variant="primary" onClick={() => setAdding(true)} disabled={businesses.length === 0}>
              <Plus size={16} /> เพิ่มงาน
            </Button>
          ) : undefined
        }
      />

      {error && <p className="mb-4 text-sm text-danger" role="alert">{error}</p>}
      {!tasks && !error && <Spinner label="กำลังโหลดงาน…" />}

      {tasks && (
        <>
          <StatRow>
            <Stat label="เกินกำหนด" value={overdueCount} tone={overdueCount ? 'text-danger' : ''} />
            <Stat label="ภายใน 7 วัน" value={weekCount} />
            <Stat label="ค้างอยู่" value={open.length} />
            <Stat label="เสร็จแล้ว" value={`${donePercent}%`} />
          </StatRow>

          <div className="mb-4 flex flex-wrap items-center gap-x-6 gap-y-3">
            <FilterTabs items={filters} value={filter} onChange={setFilter} />
            <SearchField
              value={query}
              onChange={setQuery}
              placeholder="ค้นหาชื่อกิจการ หรือชื่องาน"
              className="ml-auto w-full sm:w-72"
            />
          </div>

          {bulkResult && (
            <p className="mb-3 text-sm text-ink-muted" role="status">
              {bulkResult}
            </p>
          )}

          {canEdit && selected.size > 0 && (
            <div className="mb-3 flex flex-wrap items-center gap-3 rounded-lg border border-line bg-accent-soft px-4 py-2.5 text-sm">
              <span>เลือกไว้ {selected.size} รายการ</span>
              <div className="ml-auto flex flex-wrap items-center gap-2">
                <Select
                  aria-label="เปลี่ยนสถานะที่เลือก"
                  value=""
                  disabled={bulkBusy}
                  onChange={(e) => e.target.value && bulkChange(e.target.value as TaskStatus)}
                  className="!w-44 py-1.5 text-sm"
                >
                  <option value="" disabled>
                    เปลี่ยนสถานะที่เลือก…
                  </option>
                  {STATUS_OPTIONS.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.label}
                    </option>
                  ))}
                </Select>
                <Button variant="ghost" onClick={() => setSelected(new Set())} disabled={bulkBusy}>
                  ยกเลิกการเลือก
                </Button>
              </div>
            </div>
          )}

          <div className="overflow-x-auto">
            <table className="w-full table-fixed text-sm"><colgroup><col className="w-10" /><col /><col /><col className="w-40" /><col className="w-44" /><col className="w-12" /></colgroup>
              <thead className={`border-b border-line text-left ${HEADING_CLASS}`}>
                <tr>
                  <th className="w-10 px-4 py-3">
                    {canEdit && (
                      <input type="checkbox" aria-label="เลือกทั้งหมดที่แสดง" checked={allVisibleSelected} onChange={toggleAllVisible} className="size-4 accent-[var(--accent)]" />
                    )}
                  </th>
                  <th className="px-4 py-3 font-normal">กิจการ</th>
                  <th className="px-4 py-3 font-normal">งาน</th>
                  <th className="px-4 py-3 font-normal">กำหนดส่ง</th>
                  <th className="px-4 py-3 font-normal">สถานะ</th>
                  <th className="w-12 px-4 py-3" />
                </tr>
              </thead>
              <tbody className="stagger">
                {visible.map((t) => {
                  const days = t.dueDate ? daysUntil(t.dueDate, today) : null;
                  const overdue = t.status !== 'completed' && days !== null && days < 0;
                  const soon = t.status !== 'completed' && days !== null && days >= 0 && days <= 7;
                  return (
                    <tr key={t.id} className="border-b border-line/70 transition-colors last:border-0 hover:bg-surface-muted/70">
                      <td className="px-4 py-3.5">
                        {canEdit && (
                          <input
                            type="checkbox"
                            aria-label={`เลือกงาน ${t.taskName} ของ ${t.businessName}`}
                            checked={selected.has(t.id)}
                            onChange={() => toggleSelected(t.id)}
                            className="size-4 accent-[var(--accent)]"
                          />
                        )}
                      </td>
                      <td className="px-4 py-3.5 font-medium">{t.businessName}</td>
                      <td className="px-4 py-3.5">{t.taskName}</td>
                      <td className="px-4 py-3.5">
                        <div className="flex flex-col">
                          <span className={`inline-flex items-center gap-1.5 ${overdue ? 'text-danger' : 'text-ink'}`}>{overdue && <CircleAlert size={14} aria-hidden />}{t.dueDate ? formatDate(t.dueDate) : '—'}</span>
                          {days !== null && t.status !== 'completed' && (
                            <span className={`text-xs ${overdue ? 'text-danger' : soon ? 'text-ink' : 'text-ink-muted'}`}>
                              {overdue ? `เกินมา ${Math.abs(days)} วัน` : days === 0 ? 'วันนี้' : `อีก ${days} วัน`}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-3.5">
                        <div className="flex items-center gap-2">
                          {(() => { const o = STATUS_OPTIONS.find((x) => x.id === t.status); const Icon = o?.icon ?? Clock; return <Icon size={14} aria-hidden className="shrink-0 text-ink-muted" />; })()}
                          <Select
                            aria-label="สถานะงาน"
                            value={t.status}
                            disabled={!canEdit}
                            onChange={(e) => changeStatus(t, e.target.value as TaskStatus)}
                            className="!w-44 border-transparent bg-transparent py-1 pl-1 text-sm"
                          >
                            {STATUS_OPTIONS.map((s) => (
                              <option key={s.id} value={s.id}>
                                {s.label}
                              </option>
                            ))}
                          </Select>
                        </div>
                      </td>
                      <td className="px-4 py-3.5">
                        {canEdit && (
                          <button onClick={() => remove(t)} className="text-ink-muted transition hover:text-danger" aria-label="ลบงาน">
                            <Trash2 size={16} />
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
                {visible.length === 0 && (
                  <tr>
                    <td colSpan={6}>
                      <EmptyState
                        icon={all.length === 0 ? <ClipboardList size={20} /> : <CalendarCheck size={20} />}
                        title={all.length === 0 ? 'ยังไม่มีงานในรอบปีนี้' : 'ไม่มีงานในตัวกรองนี้'}
                        hint={all.length === 0 ? (canEdit ? 'กดเพิ่มงานเพื่อเริ่มติดตามกำหนดส่ง' : undefined) : 'ลองเปลี่ยนตัวกรองหรือคำค้นหา'}
                      />
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </>
      )}

      {adding && (
        <AddTaskDialog
          year={year}
          businesses={businesses}
          onClose={() => setAdding(false)}
          onCreated={() => {
            setAdding(false);
            load();
          }}
        />
      )}
    </>
  );
}

function AddTaskDialog({
  year,
  businesses,
  onClose,
  onCreated,
}: {
  year: string;
  businesses: BusinessRecord[];
  onClose: () => void;
  onCreated: () => void;
}) {
  const [businessId, setBusinessId] = useState(businesses[0]?.id ?? '');
  const [taskCode, setTaskCode] = useState(TASK_TYPES[0].code);
  const [customName, setCustomName] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    const business = businesses.find((b) => b.id === businessId);
    const preset = TASK_TYPES.find((t) => t.code === taskCode);
    const taskName = taskCode === 'CUSTOM' ? customName.trim() : preset?.name ?? '';
    if (!business) return setError('กรุณาเลือกกิจการ');
    if (!taskName) return setError('กรุณาระบุชื่องาน');
    setBusy(true);
    try {
      await api.createTask({
        fiscalYear: year,
        businessId: business.id,
        businessName: business.companyName,
        taskCode,
        taskName,
        status: 'pending',
        dueDate,
        note: note.trim(),
      });
      onCreated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'สร้างงานไม่สำเร็จ');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open
      title="เพิ่มงานประจำปี"
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            ยกเลิก
          </Button>
          <Button variant="primary" onClick={submit} disabled={busy}>
            เพิ่มงาน
          </Button>
        </>
      }
    >
      <div className="grid gap-4">
        <Field label="กิจการ">
          <Select value={businessId} onChange={(e) => setBusinessId(e.target.value)}>
            {businesses.map((b) => (
              <option key={b.id} value={b.id}>
                {b.companyName}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="ประเภทงาน">
          <Select value={taskCode} onChange={(e) => setTaskCode(e.target.value)}>
            {TASK_TYPES.map((t) => (
              <option key={t.code} value={t.code}>
                {t.name}
              </option>
            ))}
          </Select>
        </Field>
        {taskCode === 'CUSTOM' && (
          <Field label="ชื่องาน">
            <Input value={customName} onChange={(e) => setCustomName(e.target.value)} />
          </Field>
        )}
        <Field label="กำหนดส่ง">
          <Input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
        </Field>
        <Field label="หมายเหตุ">
          <Input value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
        {error && <p className="text-sm text-danger" role="alert">{error}</p>}
        <Badge>รอบปี พ.ศ. {Number(year) + 2500}</Badge>
      </div>
    </Dialog>
  );
}
