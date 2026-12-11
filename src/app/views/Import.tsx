import { useMemo, useState } from 'react';
import type * as XLSX from 'xlsx';
import { Button, Card, Field, PageHeader, Select, Badge } from '../ui';
import { IMPORT_FIELDS, buildRecords, parseSheet, readWorkbook, type ColumnMap, type ImportKey, type ParsedSheet } from '../excel';
import { STATUS_LABEL, TYPE_LABEL, type BusinessRecord } from '../types';

type ConflictMode = 'update' | 'skip';

interface Props {
  records: BusinessRecord[];
  year: string;
  onApply: (next: BusinessRecord[], summary: { created: number; updated: number; skipped: number; fileName: string }) => void;
}

export function Import({ records, year, onApply }: Props) {
  const [wb, setWb] = useState<XLSX.WorkBook | null>(null);
  const [fileName, setFileName] = useState('');
  const [sheetName, setSheetName] = useState('');
  const [sheet, setSheet] = useState<ParsedSheet | null>(null);
  const [map, setMap] = useState<ColumnMap>({});
  const [mode, setMode] = useState<ConflictMode>('update');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const loadSheet = (book: XLSX.WorkBook, name: string) => {
    const parsed = parseSheet(book, name);
    setSheetName(name);
    setSheet(parsed);
    setMap(parsed.map);
  };

  const onFile = async (file: File) => {
    setError('');
    try {
      const book = await readWorkbook(file);
      setWb(book);
      setFileName(file.name);
      loadSheet(book, book.SheetNames[0]);
    } catch {
      setError('อ่านไฟล์ไม่สำเร็จ รองรับเฉพาะ .xlsx, .xls และ .csv');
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

      <Card className="mb-4 p-5">
        <h2 className="mb-3 text-sm font-semibold">1. เลือกไฟล์</h2>
        <input
          type="file"
          accept=".xlsx,.xls,.csv,text/csv"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) onFile(file);
          }}
          className="text-sm file:mr-3 file:rounded-md file:border file:border-line file:bg-surface file:px-3 file:py-1.5 file:text-sm"
        />
        {fileName && <p className="mt-2 text-xs text-ink-muted">ไฟล์: {fileName}</p>}
        {error && <p className="mt-2 text-sm text-danger" role="alert">{error}</p>}
      </Card>

      {wb && sheet && (
        <>
          <Card className="mb-4 p-5">
            <h2 className="mb-3 text-sm font-semibold">2. ตรวจสอบการจับคู่คอลัมน์</h2>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="ชีต">
                <Select value={sheetName} onChange={(e) => loadSheet(wb, e.target.value)}>
                  {wb.SheetNames.map((n) => (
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
          </Card>

          {preview && (
            <Card className="mb-4 p-5">
              <h2 className="mb-3 text-sm font-semibold">3. ตัวอย่างและการจัดการข้อมูลซ้ำ</h2>
              <div className="mb-4 flex flex-wrap gap-2">
                <Badge tone="accent">อ่านได้ {preview.records.length} รายการ</Badge>
                <Badge tone="success">ใหม่ {fresh.length}</Badge>
                <Badge tone="warn">ซ้ำกับที่มีอยู่ {conflicts.length}</Badge>
                {preview.errors.length > 0 && <Badge tone="danger">ข้ามไป {preview.errors.length} แถว</Badge>}
              </div>

              {conflicts.length > 0 && (
                <Field label="เมื่อเลขผู้เสียภาษีซ้ำ">
                  <Select value={mode} onChange={(e) => setMode(e.target.value as ConflictMode)} className="sm:w-80">
                    <option value="update">อัปเดตรายการเดิมจากไฟล์</option>
                    <option value="skip">ข้ามรายการที่ซ้ำ</option>
                  </Select>
                </Field>
              )}

              <div className="mt-4 overflow-x-auto rounded-lg border border-line">
                <table className="w-full min-w-[560px] text-sm">
                  <thead className="bg-surface-muted text-left text-ink-muted">
                    <tr>
                      <th className="px-3 py-2 font-medium">ชื่อกิจการ</th>
                      <th className="px-3 py-2 font-medium">เลขผู้เสียภาษี</th>
                      <th className="px-3 py-2 font-medium">ประเภท</th>
                      <th className="px-3 py-2 font-medium">สถานะ</th>
                    </tr>
                  </thead>
                  <tbody>
                    {preview.records.slice(0, 10).map((r) => (
                      <tr key={r.id} className="border-t border-line">
                        <td className="px-3 py-2">{r.companyName}</td>
                        <td className="px-3 py-2 font-mono text-xs">{r.taxId}</td>
                        <td className="px-3 py-2">{TYPE_LABEL[r.type]}</td>
                        <td className="px-3 py-2">{STATUS_LABEL[r.status]}</td>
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
            </Card>
          )}
        </>
      )}
    </>
  );
}
