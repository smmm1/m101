import { useMemo, useState } from 'react';
import { FileSpreadsheet, Upload } from 'lucide-react';
import { Button, Field, HEADING_CLASS, PageHeader, Select, Spinner, Stat, StatRow } from '../ui';
import { IMPORT_FIELDS, buildRecords, parseSheet, readWorkbook, type WorkbookData, type ColumnMap, type ImportKey, type ParsedSheet } from '../excel';
import { STATUS_LABEL, TYPE_LABEL, type BusinessRecord } from '../types';

type ConflictMode = 'update' | 'skip';

interface Props {
  records: BusinessRecord[];
  year: string;
  onApply: (next: BusinessRecord[], summary: { created: number; updated: number; skipped: number; fileName: string }) => void;
}

export function Import({ records, year, onApply }: Props) {
  const [wb, setWb] = useState<WorkbookData | null>(null);
  const [fileName, setFileName] = useState('');
  const [sheetName, setSheetName] = useState('');
  const [sheet, setSheet] = useState<ParsedSheet | null>(null);
  const [map, setMap] = useState<ColumnMap>({});
  const [mode, setMode] = useState<ConflictMode>('update');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [reading, setReading] = useState(false);

  const loadSheet = (book: WorkbookData, name: string) => {
    const parsed = parseSheet(book, name);
    setSheetName(name);
    setSheet(parsed);
    setMap(parsed.map);
  };

  const onFile = async (file: File) => {
    setError('');
    setReading(true);
    try {
      const book = await readWorkbook(file);
      setWb(book);
      setFileName(file.name);
      loadSheet(book, book.sheetNames[0]);
    } catch {
      setError('อ่านไฟล์ไม่สำเร็จ รองรับเฉพาะ .xlsx และ .csv');
    } finally {
      setReading(false);
    }
  };

  // Re-run the record build with the user's column mapping.
  const preview = useMemo(() => {
    if (!sheet) return null;
    return buildRecords({ ...sheet, map: map as ColumnMap });
  }, [sheet, map]);

  const existingByTax = useMemo(() => new Map(records.map((r) => [r.taxId, r])), [records]);
  const conflicts = preview ? preview.records.filter((r) => existingByTax.has(r.taxId)) : [];
  const fresh = preview ? preview.records.filter((r) => !existingByTax.has(r.taxId)) : [];

  const apply = () => {
    if (!preview || !sheet) return;
    setBusy(true);
    const hasPasswordColumn = map.password !== undefined;
    const incomingByTax = new Map(preview.records.map((r) => [r.taxId, r]));
    let updated = 0;
    let skipped = 0;
    const next = records.map((existing) => {
      const incoming = incomingByTax.get(existing.taxId);
      if (!incoming) return existing;
      if (mode === 'skip') {
        skipped++;
        return existing;
      }
      updated++;
      return {
        ...existing,
        sequenceNo: incoming.sequenceNo || existing.sequenceNo,
        companyName: incoming.companyName,
        type: incoming.type,
        status: incoming.status,
        auditorDate: incoming.auditorDate || existing.auditorDate,
        password: hasPasswordColumn && incoming.password ? incoming.password : existing.password,
        eFilingCode: incoming.eFilingCode || existing.eFilingCode,
        ssoCode: incoming.ssoCode || existing.ssoCode,
        remark: incoming.remark || existing.remark,
        sourceType: 'excel' as const,
        sourceFileName: fileName,
        updatedAt: new Date().toISOString(),
      };
    });
    const created = fresh.length;
    onApply([...next, ...fresh.map((r) => ({ ...r, sourceFileName: fileName }))], { created, updated, skipped, fileName });
    setBusy(false);
    setWb(null);
    setSheet(null);
    setFileName('');
  };

  return (
    <>
      <PageHeader title="นำเข้าข้อมูล" description={`นำเข้าเข้าสู่รอบ พ.ศ. ${Number(year) + 2500} จาก Excel หรือ CSV`} />

      <Stepper current={!wb ? 1 : preview && preview.records.length ? 3 : 2} />

      <section className="mb-10">
        <label
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            const file = e.dataTransfer.files?.[0];
            if (file) onFile(file);
          }}
          className="group flex cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-line bg-surface px-6 py-12 text-center transition hover:border-ink/40"
        >
          <span className="mb-1 grid size-12 place-items-center rounded-2xl bg-surface-muted text-ink-muted transition group-hover:text-ink" aria-hidden>
            {fileName ? <FileSpreadsheet size={20} /> : <Upload size={20} />}
          </span>
          <span className="text-sm font-medium">{fileName ? fileName : 'ลากไฟล์มาวางที่นี่ หรือกดเพื่อเลือก'}</span>
          <span className="text-xs text-ink-muted">รองรับ .xlsx และ .csv</span>
          <input
            type="file"
            accept=".xlsx,.csv,text/csv"
            className="sr-only"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) onFile(file);
            }}
          />
        </label>
        {reading && <div className="mt-3"><Spinner label="กำลังอ่านไฟล์…" /></div>}
        {error && <p className="mt-3 text-sm text-danger" role="alert">{error}</p>}
      </section>

      {wb && sheet && (
        <>
          <section className="mb-10 border-t border-line pt-6">
            <h2 className={`mb-4 ${HEADING_CLASS}`}>ตรวจการจับคู่คอลัมน์</h2>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="ชีต">
                <Select value={sheetName} onChange={(e) => loadSheet(wb, e.target.value)}>
                  {wb.sheetNames.map((n) => (
                    <option key={n} value={n}>
                      {n}
                    </option>
                  ))}
                </Select>
              </Field>
              <div className="text-sm text-ink-muted sm:pt-7">
                หัวตารางอยู่แถวที่ {sheet.headerRow + 1}
                {' · '}จับคู่อัตโนมัติ {Object.keys(sheet.sources).length} ช่อง
                {' · '}คอลัมน์ที่ไม่รู้จักจะเก็บไว้ในหมายเหตุ
              </div>
              {IMPORT_FIELDS.map((f) => (
                <Field key={f.key} label={f.label + (f.key === 'companyName' || f.key === 'taxId' ? ' *' : '') + (sheet.sources[f.key as ImportKey] === 'content' ? ' · เดาจากข้อมูลในคอลัมน์' : '')}>
                  <Select
                    value={map[f.key as ImportKey] ?? ''}
                    onChange={(e) => {
                      const v = e.target.value;
                      setMap((m) => {
                        const next = { ...m };
                        if (v === '') delete next[f.key as ImportKey];
                        else next[f.key as ImportKey] = Number(v);
                        return next;
                      });
                    }}
                  >
                    <option value="">— ไม่ใช้ —</option>
                    {sheet.headers.map((h, i) => (
                      <option key={i} value={i}>
                        {h || `คอลัมน์ ${i + 1}`}
                      </option>
                    ))}
                  </Select>
                </Field>
              ))}
            </div>
          </section>

          {preview && (
            <section className="mb-10 border-t border-line pt-6">
              <h2 className={`mb-4 ${HEADING_CLASS}`}>ตรวจทานก่อนนำเข้า</h2>
              <div className="mb-6">
                <StatRow>
                  <Stat label="อ่านได้" value={preview.records.length.toLocaleString('th-TH')} />
                  <Stat label="ใหม่" value={fresh.length.toLocaleString('th-TH')} />
                  <Stat label="ซ้ำกับที่มี" value={conflicts.length.toLocaleString('th-TH')} />
                  <Stat label="ข้ามไป" value={preview.errors.length.toLocaleString('th-TH')} tone={preview.errors.length ? 'text-danger' : ''} />
                </StatRow>
              </div>

              {conflicts.length > 0 && (
                <Field label="เมื่อเลขผู้เสียภาษีซ้ำ">
                  <Select value={mode} onChange={(e) => setMode(e.target.value as ConflictMode)} className="sm:w-80">
                    <option value="update">อัปเดตรายการเดิมจากไฟล์</option>
                    <option value="skip">ข้ามรายการที่ซ้ำ</option>
                  </Select>
                </Field>
              )}

              <div className="mt-4 overflow-x-auto">
                <table className="w-full table-fixed text-sm"><colgroup><col /><col className="hidden w-48 md:table-column" /><col className="hidden w-32 md:table-column" /><col className="w-28 md:w-32" /></colgroup>
                  <thead className={`border-b border-line text-left ${HEADING_CLASS}`}>
                    <tr>
                      <th className="px-3 py-2 font-normal">ชื่อกิจการ</th>
                      <th className="hidden px-3 py-2 font-normal md:table-cell">เลขผู้เสียภาษี</th>
                      <th className="hidden px-3 py-2 font-normal md:table-cell">ประเภท</th>
                      <th className="px-3 py-2 font-normal">สถานะ</th>
                    </tr>
                  </thead>
                  <tbody>
                    {preview.records.slice(0, 10).map((r) => (
                      <tr key={r.id} className="border-b border-line/70 last:border-0">
                        <td className="truncate px-3 py-3 font-medium" title={r.companyName || undefined}>{r.companyName}</td>
                        <td className="hidden truncate px-3 py-3 font-mono text-xs text-ink-muted md:table-cell" title={r.taxId || undefined}>{r.taxId}</td>
                        <td className="hidden truncate px-3 py-3 md:table-cell" title={TYPE_LABEL[r.type]}>{TYPE_LABEL[r.type]}</td>
                        <td className="px-3 py-3 text-ink-muted">{STATUS_LABEL[r.status]}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {preview.records.length > 10 && <p className="mt-2 text-xs text-ink-muted">แสดง 10 จาก {preview.records.length} รายการ</p>}

              {preview.errors.length > 0 && (
                <details className="mt-3 text-sm">
                  <summary className="cursor-pointer text-danger">แถวที่ข้าม ({preview.errors.length})</summary>
                  <ul className="mt-2 list-disc pl-5 text-ink-muted">
                    {preview.errors.slice(0, 50).map((e) => (
                      <li key={e.line}>
                        แถวที่ {e.line}: {e.reason}
                      </li>
                    ))}
                  </ul>
                </details>
              )}

              <div className="mt-5 flex justify-end">
                <Button variant="primary" onClick={apply} disabled={busy || preview.records.length === 0}>
                  นำเข้า {preview.records.length} รายการ
                </Button>
              </div>
            </section>
          )}
        </>
      )}
    </>
  );
}

// Three quiet steps across the top so the user always knows where they are in the import.
function Stepper({ current }: { current: 1 | 2 | 3 }) {
  const steps = ['เลือกไฟล์', 'จับคู่คอลัมน์', 'ตรวจทานและนำเข้า'];
  return (
    <ol className="mb-10 flex flex-wrap gap-x-8 gap-y-2 text-sm">
      {steps.map((label, i) => {
        const n = (i + 1) as 1 | 2 | 3;
        const done = n < current;
        const active = n === current;
        return (
          <li key={label} className={`flex items-center gap-2 ${active ? 'text-ink' : done ? 'text-ink' : 'text-ink-muted'}`}>
            <span className={`tabular grid size-5 place-items-center rounded-full border text-[11px] ${active ? 'border-ink bg-ink text-white' : done ? 'border-ink text-ink' : 'border-line'}`}>{n}</span>
            <span className={active ? 'font-medium' : ''}>{label}</span>
          </li>
        );
      })}
    </ol>
  );
}
