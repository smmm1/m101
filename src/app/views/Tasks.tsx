import { useCallback, useEffect, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { api } from '../api';
import { Badge, Button, Card, Dialog, Field, Input, PageHeader, Select, Spinner } from '../ui';
import { formatDate } from '../format';
import { TASK_TYPES, type AnnualTask, type BusinessRecord, type TaskStatus } from '../types';

const STATUS_OPTIONS: { id: TaskStatus; label: string; tone: 'warn' | 'accent' | 'success' }[] = [
  { id: 'pending', label: 'รอดำเนินการ', tone: 'warn' },
  { id: 'in_progress', label: 'กำลังดำเนินการ', tone: 'accent' },
  { id: 'completed', label: 'เสร็จสิ้น', tone: 'success' },
];

export function Tasks({ year, businesses, canEdit }: { year: string; businesses: BusinessRecord[]; canEdit: boolean }) {
  const [tasks, setTasks] = useState<AnnualTask[] | null>(null);
  const [error, setError] = useState('');
  const [adding, setAdding] = useState(false);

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

  const changeStatus = async (task: AnnualTask, status: TaskStatus) => {
    setTasks((list) => list?.map((t) => (t.id === task.id ? { ...t, status } : t)) ?? list);
    try {
      await api.updateTask(task.id, { businessName: task.businessName, taskCode: task.taskCode, taskName: task.taskName, status, dueDate: task.dueDate, note: task.note });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'อัปเดตไม่สำเร็จ');
      load();
    }
  };

  const remove = async (task: AnnualTask) => {
    try {
      await api.deleteTask(task.id);
      setTasks((list) => list?.filter((t) => t.id !== task.id) ?? list);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'ลบไม่สำเร็จ');
    }
  };

  return (
    <>
      <PageHeader
        title="งานประจำปี"
        description={`ภ.ง.ด. งบการเงิน และงานประจำปีของแต่ละกิจการ`}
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
        <Card className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-sm">
            <thead className="border-b border-line text-left text-ink-muted">
              <tr>
                <th className="px-4 py-3 font-medium">กิจการ</th>
                <th className="px-4 py-3 font-medium">งาน</th>
                <th className="px-4 py-3 font-medium">กำหนดส่ง</th>
                <th className="px-4 py-3 font-medium">สถานะ</th>
                <th className="w-12 px-4 py-3" />
              </tr>
            </thead>
            <tbody>
              {tasks.map((t) => {
                const overdue = t.status !== 'completed' && t.dueDate && t.dueDate < new Date().toISOString().slice(0, 10);
                return (
                  <tr key={t.id} className="border-b border-line last:border-0">
                    <td className="px-4 py-3 font-medium">{t.businessName}</td>
                    <td className="px-4 py-3">{t.taskName}</td>
                    <td className="px-4 py-3">
                      <span className={overdue ? 'text-danger' : 'text-ink-muted'}>{t.dueDate ? formatDate(t.dueDate) : '—'}</span>
                    </td>
                    <td className="px-4 py-3">
                      <Select value={t.status} disabled={!canEdit} onChange={(e) => changeStatus(t, e.target.value as TaskStatus)} className="w-auto py-1">
                        {STATUS_OPTIONS.map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.label}
                          </option>
                        ))}
                      </Select>
                    </td>
                    <td className="px-4 py-3">
                      {canEdit && (
                        <button onClick={() => remove(t)} className="text-ink-muted hover:text-danger" aria-label="ลบงาน">
                          <Trash2 size={16} />
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
              {tasks.length === 0 && (
                <tr>
                  <td colSpan={5} className="px-4 py-12 text-center text-ink-muted">
                    ยังไม่มีงานในรอบปีนี้
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </Card>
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
