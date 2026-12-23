import { useEffect, useMemo, useState } from 'react';
import { BadgeCheck, Building2, Download, Store, UserRound, CalendarDays, Eye, EyeOff, FileText, Hash, KeyRound, Pencil, Plus, Search, StickyNote, Trash2, TriangleAlert } from 'lucide-react';
import type { ReactNode } from 'react';
import { BusinessSummary } from './BusinessSummary';
import { Badge, Button, Dialog, EmptyState, FilterTabs, Field, HEADING_CLASS, Input, loadStoredState, PageHeader, saveStoredState, SearchField, Select, Textarea } from '../ui';
import { exportRecords } from '../excel';
import { formatDate, isValidTaxId, onlyDigits, randomSecret } from '../format';
import { STATUS_LABEL, TYPE_LABEL, type BusinessRecord, type BusinessStatus, type BusinessType } from '../types';

const TYPE_TEXT: Record<BusinessType, string> = {
  company: 'text-sky-700',
  partnership: 'text-amber-700',
  individual: 'text-emerald-700',
};

const TYPE_ICON: Record<BusinessType, typeof Building2> = {
  company: Building2,
  partnership: Store,
  individual: UserRound,
};

const STATUS_DOT: Record<BusinessStatus, string> = {
  pending: 'bg-ink-muted/50',
  in_progress: 'bg-ink',
  completed: 'bg-ink/25',
};

interface Props {
  records: BusinessRecord[];
  year: string;
  search: string;
  onSearchChange: (value: string) => void;
  onChange: (next: BusinessRecord[]) => void;
  /** Bumped by the parent (N shortcut) to open the add-business dialog. */
  newSignal?: number;
}

type Filter = 'all' | BusinessStatus;

/** localStorage key for the remembered Businesses filters and search. */
export const BUSINESS_FILTERS_KEY = 'm101.filters.businesses';
const FILTER_IDS: Filter[] = ['all', 'pending', 'in_progress', 'completed'];
const TYPE_IDS: ('all' | BusinessType)[] = ['all', 'company', 'partnership', 'individual'];

export function Businesses({ records, year, search, onSearchChange, onChange, newSignal = 0 }: Props) {
  const [stored] = useState(() => loadStoredState(BUSINESS_FILTERS_KEY));
  const [filter, setFilter] = useState<Filter>(() => (FILTER_IDS as unknown[]).includes(stored?.filter) ? (stored?.filter as Filter) : 'all');
  const [typeFilter, setTypeFilter] = useState<'all' | BusinessType>(() => (TYPE_IDS as unknown[]).includes(stored?.typeFilter) ? (stored?.typeFilter as 'all' | BusinessType) : 'all');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [editing, setEditing] = useState<BusinessRecord | 'new' | null>(null);
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [bulkConfirm, setBulkConfirm] = useState(false);

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return records
      .filter((r) => filter === 'all' || r.status === filter)
      .filter((r) => typeFilter === 'all' || r.type === typeFilter)
      .filter((r) => !q || r.companyName.toLowerCase().includes(q) || r.taxId.includes(q) || r.sequenceNo.includes(q))
      .sort((a, b) => a.sequenceNo.localeCompare(b.sequenceNo, 'th', { numeric: true }) || a.companyName.localeCompare(b.companyName, 'th'));
  }, [records, filter, typeFilter, search]);

  useEffect(() => {
    saveStoredState(BUSINESS_FILTERS_KEY, { filter, typeFilter, search });
  }, [filter, typeFilter, search]);

  // N shortcut: open the same add dialog as the button. Skips the initial mount (signal 0).
  useEffect(() => {
    if (newSignal > 0) setEditing('new');
  }, [newSignal]);

  const selected = selectedId ? records.find((r) => r.id === selectedId) ?? null : null;

  const save = (record: BusinessRecord) => {
    const exists = records.some((r) => r.id === record.id);
    onChange(exists ? records.map((r) => (r.id === record.id ? record : r)) : [...records, record]);
    setEditing(null);
  };

  const remove = (id: string) => {
    onChange(records.filter((r) => r.id !== id));
    setSelectedId(null);
    setChecked((s) => {
      const next = new Set(s);
      next.delete(id);
      return next;
    });
  };

  const toggle = (id: string) =>
    setChecked((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const allVisibleChecked = visible.length > 0 && visible.every((r) => checked.has(r.id));
  const toggleAll = () => setChecked(allVisibleChecked ? new Set() : new Set(visible.map((r) => r.id)));

  const removeChecked = () => {
    onChange(records.filter((r) => !checked.has(r.id)));
    setChecked(new Set());
    setBulkConfirm(false);
  };

  const filters: { id: Filter; label: string }[] = [
    { id: 'all', label: 'ทั้งหมด' },
    { id: 'pending', label: STATUS_LABEL.pending },
    { id: 'in_progress', label: STATUS_LABEL.in_progress },
    { id: 'completed', label: STATUS_LABEL.completed },
  ];

  return (
    <>
      <PageHeader
        title="ทะเบียนกิจการ"
        description={`พ.ศ. ${Number(year) + 2500} · ${records.length} รายการ`}
        actions={
          <Button variant="primary" onClick={() => setEditing('new')}>
            <Plus size={16} /> เพิ่มกิจการ
          </Button>
        }
      />

      <BusinessSummary records={records} active={filter} onSelect={setFilter} />

      <div className="mb-4 flex flex-wrap items-center gap-x-6 gap-y-3">
        <FilterTabs items={filters} value={filter} onChange={setFilter} />
        <div className="ml-auto flex w-full flex-wrap items-center gap-3 sm:w-auto">
          <Button variant="ghost" onClick={() => exportRecords(visible, year)} disabled={visible.length === 0} title="ส่งออกเฉพาะรายการที่แสดงอยู่ตามตัวกรองและคำค้นหา">
            <Download size={15} /> ส่งออก Excel ตามตัวกรอง
          </Button>
          <Select
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value as 'all' | BusinessType)}
            aria-label="กรองตามประเภท"
            className="!w-44"
          >
            <option value="all">ทุกประเภท</option>
            {(Object.keys(TYPE_LABEL) as BusinessType[]).map((t) => (
              <option key={t} value={t}>
                {TYPE_LABEL[t]}
              </option>
            ))}
          </Select>
          <SearchField
            value={search}
            onChange={onSearchChange}
            placeholder="ค้นหาชื่อกิจการ หรือเลขผู้เสียภาษี"
            className="w-full sm:w-72"
          />
        </div>
      </div>

      {checked.size > 0 && (
        <div className="mb-3 flex flex-wrap items-center gap-3 rounded-lg border border-line bg-accent-soft px-4 py-2.5 text-sm">
          <span>เลือกไว้ {checked.size} รายการ</span>
          <div className="ml-auto flex gap-2">
            <Button variant="ghost" onClick={() => setChecked(new Set())}>
              ยกเลิกการเลือก
            </Button>
            {bulkConfirm ? (
              <>
                <Button variant="ghost" onClick={() => setBulkConfirm(false)}>
                  ไม่ลบ
                </Button>
                <Button variant="danger" onClick={removeChecked}>
                  ยืนยันลบ {checked.size} รายการ
                </Button>
              </>
            ) : (
              <Button variant="danger" onClick={() => setBulkConfirm(true)}>
                <Trash2 size={15} /> ลบที่เลือก
              </Button>
            )}
          </div>
        </div>
      )}

      <div className="overflow-x-auto">
        <table className="w-full table-fixed text-sm">
          <colgroup>
            <col className="w-12" />
            <col className="w-20" />
            <col />
            <col className="w-44" />
            <col className="w-36" />
            <col className="w-36" />
            <col className="w-36" />
          </colgroup>
          <thead className={`border-b border-line text-left ${HEADING_CLASS}`}>
            <tr>
              <th className="w-10 px-4 py-3">
                <input type="checkbox" aria-label="เลือกทั้งหมด" checked={allVisibleChecked} onChange={toggleAll} className="size-4 accent-[var(--accent)]" />
              </th>
              <th className="px-4 py-3 font-normal">ลำดับ</th>
              <th className="px-4 py-3 font-normal">ชื่อกิจการ</th>
              <th className="px-4 py-3 font-normal">เลขผู้เสียภาษี</th>
              <th className="px-4 py-3 font-normal">ประเภท</th>
              <th className="px-4 py-3 font-normal">สถานะ</th>
              <th className="px-4 py-3 font-normal">แก้ไขล่าสุด</th>
            </tr>
          </thead>
          <tbody className="stagger">
            {visible.map((r) => (
              <tr
                key={r.id}
                onClick={() => setSelectedId(r.id)}
                className="cursor-pointer border-b border-line/70 transition-colors last:border-0 hover:bg-surface-muted/70"
              >
                <td className="px-4 py-3" onClick={(e) => e.stopPropagation()}>
                  <input
                    type="checkbox"
                    aria-label={`เลือก ${r.companyName}`}
                    checked={checked.has(r.id)}
                    onChange={() => toggle(r.id)}
                    className="size-4 accent-[var(--accent)]"
                  />
                </td>
                <td className="px-4 py-3 text-ink-muted">{r.sequenceNo}</td>
                <td className="px-4 py-3">
                  <span className="block truncate font-medium">{r.companyName || '—'}</span>
                </td>
                <td className="whitespace-nowrap px-4 py-3 font-mono text-xs text-ink-muted">{r.taxId || '—'}</td>
                <td className="truncate px-4 py-3"><span className="inline-flex items-center gap-2">{(() => { const Icon = TYPE_ICON[r.type]; return <Icon size={14} className={TYPE_TEXT[r.type]} />; })()}{TYPE_LABEL[r.type]}</span></td>
                <td className="px-4 py-3">
                  <span className="inline-flex items-center gap-2 text-ink-muted"><span className={`size-1.5 rounded-full ${STATUS_DOT[r.status]}`} />{STATUS_LABEL[r.status]}</span>
                </td>
                <td className="whitespace-nowrap px-4 py-3 text-ink-muted">{formatDate(r.updatedAt)}</td>
              </tr>
            ))}
            {visible.length === 0 && (
              <tr>
                <td colSpan={7}>
                  <EmptyState
                    icon={search || filter !== 'all' || typeFilter !== 'all' ? <Search size={20} /> : <Building2 size={20} />}
                    title={search || filter !== 'all' || typeFilter !== 'all' ? 'ไม่พบรายการที่ตรงกับตัวกรอง' : 'ยังไม่มีกิจการในรอบนี้'}
                    hint={search || filter !== 'all' || typeFilter !== 'all' ? 'ลองล้างตัวกรองหรือค้นหาด้วยคำอื่น' : 'กดเพิ่มกิจการ หรือนำเข้าจากไฟล์ Excel'}
                  />
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <DetailDialog
        record={selected}
        onClose={() => setSelectedId(null)}
        onEdit={(r) => {
          setSelectedId(null);
          setEditing(r);
        }}
        onDelete={remove}
      />

      {editing && (
        <RecordForm
          key={editing === 'new' ? 'new' : editing.id}
          initial={editing === 'new' ? null : editing}
          records={records}
          nextSequence={String(records.length + 1).padStart(3, '0')}
          onCancel={() => setEditing(null)}
          onSave={save}
        />
      )}
    </>
  );
}

function Secret({ label, value }: { label: string; value: string }) {
  const [shown, setShown] = useState(false);
  return (
    <div className={`flex flex-col gap-1.5 rounded-xl border p-3 ${value ? 'border-line bg-surface' : 'border-warn/40 bg-warn/10'}`}>
      <span className="flex items-center gap-1.5 text-xs text-ink-muted">
        <KeyRound size={13} /> {label}
      </span>
      <div className="flex items-center gap-2">
        <span className={`font-mono text-sm ${value ? '' : 'text-warn'}`}>{value ? (shown ? value : '••••••••') : 'ยังไม่มีข้อมูล'}</span>
        {value && (
          <button onClick={() => setShown((v) => !v)} className="text-ink-muted hover:text-ink" aria-label={shown ? 'ซ่อน' : 'แสดง'}>
            {shown ? <EyeOff size={15} /> : <Eye size={15} />}
          </button>
        )}
      </div>
    </div>
  );
}

function DetailDialog({
  record,
  onClose,
  onEdit,
  onDelete,
}: {
  record: BusinessRecord | null;
  onClose: () => void;
  onEdit: (r: BusinessRecord) => void;
  onDelete: (id: string) => void;
}) {
  const [confirming, setConfirming] = useState(false);
  if (!record) return null;
  const close = () => {
    setConfirming(false);
    onClose();
  };
  const actions = confirming ? (
    <>
      <span className="mr-auto self-center text-sm text-danger">ลบรายการนี้ถาวร?</span>
      <Button variant="ghost" onClick={() => setConfirming(false)}>
        ยกเลิก
      </Button>
      <Button variant="danger" onClick={() => onDelete(record.id)}>
        ยืนยันการลบ
      </Button>
    </>
  ) : (
    <>
      <Button variant="ghost" onClick={() => setConfirming(true)}>
        <Trash2 size={15} /> ลบ
      </Button>
      <Button variant="primary" onClick={() => onEdit(record)}>
        <Pencil size={15} /> แก้ไข
      </Button>
    </>
  );

  return (
    <Dialog open title={record.companyName || 'ไม่มีชื่อ'} onClose={close} width="max-w-lg">
      <div className="text-sm">
        <div className="mb-6 flex flex-wrap items-center justify-end gap-2 border-b border-line pb-5">{actions}</div>
        <div className="mb-8 flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-2 pr-2 text-ink-muted"><span className={`size-1.5 rounded-full ${STATUS_DOT[record.status]}`} />{STATUS_LABEL[record.status]}</span>
          <Badge tone="neutral">{TYPE_LABEL[record.type]}</Badge>
          {record.isVerifiedDbd ? <Badge tone="success">ยืนยัน DBD แล้ว</Badge> : <Badge tone="warn">ยังไม่ยืนยัน DBD</Badge>}
        </div>

        <h3 className={`mb-3 ${HEADING_CLASS}`}>ข้อมูลกิจการ</h3>
        <dl className="grid grid-cols-2 gap-x-6 gap-y-4">
          <Item label="ลำดับ" value={record.sequenceNo} icon={<Hash size={15} />} />
          <Item label="ประเภท" value={TYPE_LABEL[record.type]} icon={<Building2 size={15} />} />
          <Item label="เลขผู้เสียภาษี" value={record.taxId} icon={<FileText size={15} />} mono />
          <Item label="วันที่ผู้สอบบัญชี" value={record.auditorDate} icon={<CalendarDays size={15} />} />
          <Item label="ยืนยันกับ DBD" value={record.isVerifiedDbd ? 'ยืนยันแล้ว' : 'ยังไม่ยืนยัน'} icon={<BadgeCheck size={15} />} />
          <Item label="หมายเหตุ" value={record.remark} icon={<StickyNote size={15} />} wide />
        </dl>

        <h3 className={`mb-3 mt-6 flex items-center gap-2 ${HEADING_CLASS}`}>
          ข้อมูลเข้าระบบ
          {!record.password || !record.eFilingCode || !record.ssoCode ? (
            <span className="flex items-center gap-1 normal-case tracking-normal text-warn">
              <TriangleAlert size={13} /> ขาดข้อมูลบางส่วน
            </span>
          ) : null}
        </h3>
        <div className="grid grid-cols-3 gap-3">
          <Secret label="รหัสผ่าน" value={record.password} />
          <Secret label="รหัส e-Filing" value={record.eFilingCode} />
          <Secret label="รหัส SSO" value={record.ssoCode} />
        </div>
      </div>
    </Dialog>
  );
}

function Item({ label, value, icon, mono, wide }: { label: string; value: string; icon: ReactNode; mono?: boolean; wide?: boolean }) {
  return (
    <div className={`flex items-start gap-3 ${wide ? 'col-span-2' : ''}`}>
      <span className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-lg bg-accent-soft text-accent">{icon}</span>
      <div className="min-w-0">
        <dt className="text-xs text-ink-muted">{label}</dt>
        <dd className={`mt-0.5 break-words ${mono ? 'font-mono' : ''} ${value ? '' : 'text-ink-muted'}`}>{value || 'ยังไม่มีข้อมูล'}</dd>
      </div>
    </div>
  );
}

const STATUS_BAR: Record<BusinessStatus, string> = {
  pending: 'bg-ink-muted',
  in_progress: 'bg-ink',
  completed: 'bg-ink/30',
};

function RecordForm({
  initial,
  records,
  nextSequence,
  onCancel,
  onSave,
}: {
  initial: BusinessRecord | null;
  records: BusinessRecord[];
  nextSequence: string;
  onCancel: () => void;
  onSave: (r: BusinessRecord) => void;
}) {
  const [form, setForm] = useState({
    sequenceNo: initial?.sequenceNo ?? nextSequence,
    companyName: initial?.companyName ?? '',
    taxId: initial?.taxId ?? '',
    type: (initial?.type ?? 'company') as BusinessType,
    status: (initial?.status ?? 'pending') as BusinessStatus,
    auditorDate: initial?.auditorDate ?? '',
    password: initial?.password ?? randomSecret(10),
    eFilingCode: initial?.eFilingCode ?? '',
    ssoCode: initial?.ssoCode ?? '',
    remark: initial?.remark ?? '',
    isVerifiedDbd: initial?.isVerifiedDbd ?? false,
  });
  const [error, setError] = useState('');

  const set = <K extends keyof typeof form>(key: K, value: (typeof form)[K]) => setForm((f) => ({ ...f, [key]: value }));

  const submit = () => {
    const taxId = onlyDigits(form.taxId);
    if (!form.companyName.trim()) return setError('กรุณากรอกชื่อกิจการ');
    if (taxId.length !== 13) return setError('เลขผู้เสียภาษีต้องมี 13 หลัก');
    if (!isValidTaxId(taxId)) return setError('เลขผู้เสียภาษีไม่ผ่านการตรวจสอบหลักสุดท้าย กรุณาตรวจสอบอีกครั้ง');
    const duplicate = records.find((r) => r.id !== initial?.id && onlyDigits(r.taxId) === taxId);
    if (duplicate) return setError(`เลขผู้เสียภาษีนี้ซ้ำกับ "${duplicate.companyName}"`);
    const now = new Date().toISOString();
    onSave({
      id: initial?.id ?? crypto.randomUUID(),
      sequenceNo: form.sequenceNo.trim(),
      companyName: form.companyName.trim(),
      taxId,
      type: form.type,
      status: form.status,
      auditorDate: form.auditorDate.trim(),
      password: form.password,
      remark: form.remark.trim(),
      eFilingCode: form.eFilingCode.trim(),
      ssoCode: form.ssoCode.trim(),
      isVerifiedDbd: form.isVerifiedDbd,
      topic: initial?.topic,
      sourceType: initial?.sourceType ?? 'manual',
      sourceFileName: initial?.sourceFileName,
      createdAt: initial?.createdAt ?? now,
      updatedAt: now,
    });
  };

  return (
    <Dialog
      open
      title={initial ? 'แก้ไขกิจการ' : 'เพิ่มกิจการ'}
      onClose={onCancel}
      width="max-w-2xl"
      footer={
        <>
          <Button variant="ghost" onClick={onCancel}>
            ยกเลิก
          </Button>
          <Button variant="primary" onClick={submit}>
            บันทึก
          </Button>
        </>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="sm:col-span-2">
          <Field label="ชื่อกิจการ">
            <Input value={form.companyName} onChange={(e) => set('companyName', e.target.value)} autoFocus />
          </Field>
        </div>
        <Field label="เลขผู้เสียภาษี 13 หลัก" hint="ใส่ขีดหรือไม่ใส่ก็ได้">
          <Input value={form.taxId} onChange={(e) => set('taxId', e.target.value)} inputMode="numeric" className="font-mono" />
        </Field>
        <Field label="ประเภท">
          <Select value={form.type} onChange={(e) => set('type', e.target.value as BusinessType)}>
            {(Object.keys(TYPE_LABEL) as BusinessType[]).map((t) => (
              <option key={t} value={t}>
                {TYPE_LABEL[t]}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="สถานะ">
          <Select value={form.status} onChange={(e) => set('status', e.target.value as BusinessStatus)}>
            {(Object.keys(STATUS_LABEL) as BusinessStatus[]).map((s) => (
              <option key={s} value={s}>
                {STATUS_LABEL[s]}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="ลำดับ">
          <Input value={form.sequenceNo} onChange={(e) => set('sequenceNo', e.target.value)} />
        </Field>
        <Field label="วันที่ผู้สอบบัญชี">
          <Input value={form.auditorDate} onChange={(e) => set('auditorDate', e.target.value)} placeholder="เช่น 15 ม.ค. 2569" />
        </Field>
        <Field label="รหัสผ่าน" hint="สร้างให้อัตโนมัติ แก้ไขได้">
          <Input value={form.password} onChange={(e) => set('password', e.target.value)} className="font-mono" />
        </Field>
        <Field label="รหัส e-Filing">
          <Input value={form.eFilingCode} onChange={(e) => set('eFilingCode', e.target.value)} className="font-mono" />
        </Field>
        <Field label="รหัส SSO">
          <Input value={form.ssoCode} onChange={(e) => set('ssoCode', e.target.value)} className="font-mono" />
        </Field>
        <label className="flex items-center gap-2 self-end pb-2 text-sm">
          <input type="checkbox" checked={form.isVerifiedDbd} onChange={(e) => set('isVerifiedDbd', e.target.checked)} className="size-4 accent-[var(--accent)]" />
          ยืนยันข้อมูลกับ DBD แล้ว
        </label>
        <div className="sm:col-span-2">
          <Field label="หมายเหตุ">
            <Textarea value={form.remark} onChange={(e) => set('remark', e.target.value)} />
          </Field>
        </div>
        {error && <p className="text-sm text-danger sm:col-span-2" role="alert">{error}</p>}
      </div>
    </Dialog>
  );
}
