import * as XLSX from 'xlsx';
import { isValidTaxId, onlyDigits, randomSecret } from './format';
import { STATUS_LABEL, TYPE_LABEL, type BusinessRecord, type BusinessStatus, type BusinessType } from './types';

/** Logical fields the importer can fill, with the header names that map to them. */
export const IMPORT_FIELDS = [
  { key: 'sequenceNo', label: 'ลำดับ', aliases: ['ลำดับ', 'no', 'no.', 'seq', '#'] },
  { key: 'companyName', label: 'ชื่อกิจการ', aliases: ['ชื่อกิจการ', 'ชื่อบริษัท', 'ชื่อนิติบุคคล', 'ชื่อ', 'company', 'companyname', 'name'] },
  { key: 'taxId', label: 'เลขผู้เสียภาษี', aliases: ['เลขผู้เสียภาษี', 'เลขทะเบียน', 'taxid', 'tax id', 'tax'] },
  { key: 'type', label: 'ประเภท', aliases: ['ประเภท', 'type'] },
  { key: 'status', label: 'สถานะ', aliases: ['สถานะ', 'status'] },
  { key: 'auditorDate', label: 'วันที่ผู้สอบบัญชี', aliases: ['วันที่ผู้สอบบัญชี', 'วันที่', 'auditor date', 'auditordate', 'date'] },
  { key: 'password', label: 'รหัสผ่าน', aliases: ['รหัสผ่าน', 'password', 'pass'] },
  { key: 'eFilingCode', label: 'รหัส e-Filing', aliases: ['รหัส e-filing', 'รหัสefiling', 'efiling', 'e-filing', 'efilingcode'] },
  { key: 'ssoCode', label: 'รหัส SSO', aliases: ['รหัส sso', 'sso', 'ssocode'] },
  { key: 'remark', label: 'หมายเหตุ', aliases: ['หมายเหตุ', 'remark', 'note', 'notes'] },
] as const;

export type ImportKey = (typeof IMPORT_FIELDS)[number]['key'];
export type ColumnMap = Partial<Record<ImportKey, number>>; // field -> column index

export interface ParsedSheet {
  name: string;
  rows: unknown[][];
  headerRow: number;
  headers: string[];
  map: ColumnMap;
}

const norm = (s: unknown) => String(s ?? '').trim().toLowerCase().replace(/\s+/g, ' ');

export async function readWorkbook(file: File): Promise<XLSX.WorkBook> {
  // CSV is decoded as UTF-8 explicitly; otherwise Thai headers can be guessed as a legacy code page.
  if (/\.csv$/i.test(file.name)) {
    const text = await file.text();
    return XLSX.read(text, { type: 'string', cellDates: false });
  }
  const buffer = await file.arrayBuffer();
  return XLSX.read(buffer, { type: 'array', cellDates: false });
}

/** Find the header row (within the first 30 rows) and map each field to a column. */
export function parseSheet(wb: XLSX.WorkBook, name: string): ParsedSheet {
  const sheet = wb.Sheets[name];
  const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: '', raw: false });
  let best = { row: 0, score: -1, map: {} as ColumnMap };
  for (let r = 0; r < Math.min(rows.length, 30); r++) {
    const cells = (rows[r] as unknown[]).map(norm);
    const map: ColumnMap = {};
    for (const field of IMPORT_FIELDS) {
      const idx = cells.findIndex((c) => c && field.aliases.some((a) => c === a || (a.length >= 4 && c.includes(a))));
      if (idx >= 0) map[field.key] = idx;
    }
    const score = Object.keys(map).length;
    if (score > best.score) best = { row: r, score, map };
  }
  return {
    name,
    rows,
    headerRow: best.row,
    headers: ((rows[best.row] as unknown[]) || []).map((c) => String(c ?? '')),
    map: best.map,
  };
}

const TYPE_WORDS: Record<string, BusinessType> = {
  บริษัท: 'company', 'บจก.': 'company', 'บมจ.': 'company', company: 'company',
  ห้างหุ้นส่วน: 'partnership', หจก: 'partnership', 'หจก.': 'partnership', partnership: 'partnership',
  บุคคลธรรมดา: 'individual', individual: 'individual',
};

const STATUS_WORDS: Record<string, BusinessStatus> = {
  รอดำเนินการ: 'pending', pending: 'pending',
  กำลังดำเนินการ: 'in_progress', in_progress: 'in_progress',
  เสร็จสิ้น: 'completed', เสร็จ: 'completed', completed: 'completed',
};

export function inferType(raw: string, name: string): BusinessType {
  const v = norm(raw);
  if (TYPE_WORDS[v]) return TYPE_WORDS[v];
  const n = name.toLowerCase();
  if (n.startsWith('หจก') || n.includes('ห้างหุ้นส่วน')) return 'partnership';
  if (n.startsWith('บจก') || n.startsWith('บมจ') || n.includes('บริษัท') || n.includes('company')) return 'company';
  return 'company';
}

/** Turn parsed rows into records. Rows without a company name or a 13-digit tax id are reported as errors. */
export function buildRecords(sheet: ParsedSheet, now = new Date().toISOString()) {
  const get = (row: unknown[], key: ImportKey) => {
    const idx = sheet.map[key];
    return idx === undefined ? '' : String((row as unknown[])[idx] ?? '').trim();
  };
  const records: BusinessRecord[] = [];
  const errors: { line: number; reason: string }[] = [];
  sheet.rows.forEach((row, i) => {
    if (i <= sheet.headerRow) return;
    const cells = row as unknown[];
    if (cells.every((c) => String(c ?? '').trim() === '')) return;
    const companyName = get(cells, 'companyName');
    // Spreadsheets often store the tax id as a number, dropping a leading zero (12 digits instead of 13).
    const digits = onlyDigits(get(cells, 'taxId'));
    const taxId = digits.length === 12 ? '0' + digits : digits;
    const line = i + 1;
    if (!companyName) return errors.push({ line, reason: 'ไม่มีชื่อกิจการ' });
    if (taxId.length !== 13) return errors.push({ line, reason: `เลขผู้เสียภาษีไม่ครบ 13 หลัก (${taxId || 'ว่าง'})` });
    if (!isValidTaxId(taxId)) return errors.push({ line, reason: `เลขผู้เสียภาษีไม่ผ่านการตรวจสอบ (${taxId})` });
    const statusRaw = norm(get(cells, 'status'));
    records.push({
      id: crypto.randomUUID(),
      sequenceNo: get(cells, 'sequenceNo') || String(records.length + 1).padStart(3, '0'),
      companyName,
      taxId,
      type: inferType(get(cells, 'type'), companyName),
      status: STATUS_WORDS[statusRaw] ?? 'pending',
      auditorDate: get(cells, 'auditorDate'),
      password: get(cells, 'password') || randomSecret(10),
      eFilingCode: get(cells, 'eFilingCode'),
      ssoCode: get(cells, 'ssoCode'),
      remark: get(cells, 'remark'),
      isVerifiedDbd: false,
      sourceType: 'excel',
      createdAt: now,
      updatedAt: now,
    });
  });
  return { records, errors };
}

export function exportRecords(records: BusinessRecord[], year: string) {
  const rows = records.map((r) => ({
    ลำดับ: r.sequenceNo,
    ชื่อกิจการ: r.companyName,
    เลขผู้เสียภาษี: r.taxId,
    ประเภท: TYPE_LABEL[r.type],
    สถานะ: STATUS_LABEL[r.status],
    วันที่ผู้สอบบัญชี: r.auditorDate,
    รหัสผ่าน: r.password,
    'รหัส e-Filing': r.eFilingCode,
    'รหัส SSO': r.ssoCode,
    หมายเหตุ: r.remark,
  }));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows), 'ทะเบียน');
  XLSX.writeFile(wb, `ทะเบียนกิจการ-${year}.xlsx`);
}
