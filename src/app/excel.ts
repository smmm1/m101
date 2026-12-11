import ExcelJS from 'exceljs';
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

/** Plain table data for every sheet, with each cell already turned into text. */
export interface WorkbookData {
  sheetNames: string[];
  rows: Record<string, string[][]>;
}

export type ImportKey = (typeof IMPORT_FIELDS)[number]['key'];
export type ColumnMap = Partial<Record<ImportKey, number>>; // field -> column index

export interface ParsedSheet {
  name: string;
  rows: unknown[][];
  headerRow: number;
  headers: string[];
  map: ColumnMap;
  /** How each mapped field was found: by its header text, or by looking at the column's values. */
  sources: Partial<Record<ImportKey, 'header' | 'content'>>;
}

const norm = (s: unknown) => String(s ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
// Header comparison ignores spacing and punctuation, so "Tax ID", "tax-id" and "tax_id" all match.
const clean = (s: unknown) => String(s ?? '').toLowerCase().replace(/[\s.\-_()#:/]+/g, '');

function editDistance(a: string, b: string) {
  const dp = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) dp[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
  }
  return dp[a.length][b.length];
}

/** How well a header cell matches an alias: 3 exact, 2 contains, 1 close spelling, 0 no match. */
function headerScore(cell: string, alias: string) {
  const c = clean(cell);
  const a = clean(alias);
  if (!c || !a) return 0;
  if (c === a) return 3;
  if (a.length >= 3 && c.includes(a)) return 2;
  if (a.length >= 4 && c.length >= 4 && editDistance(c, a) <= 1) return 1;
  return 0;
}

const DATE_RE = /^\d{1,2}[/\-.]\d{1,2}[/\-.]\d{2,4}$|^\d{4}-\d{2}-\d{2}/;
const TAX_RE = /^[\d\s-]+$/;
const COMPANY_RE = /บริษัท|จำกัด|หจก|บจก|บมจ|ห้างหุ้นส่วน|company|\bco\b|\bltd\b/i;

/** Looks at the values of an unclaimed column and returns how many of them fit a field (0 to 1). */
function contentRatio(values: string[], field: ImportKey) {
  if (!values.length) return 0;
  const hits = values.filter((v) => {
    switch (field) {
      case 'taxId': return TAX_RE.test(v) && [12, 13].includes(onlyDigits(v).length);
      case 'status': return norm(v) in STATUS_WORDS;
      case 'type': return norm(v) in TYPE_WORDS;
      case 'auditorDate': return DATE_RE.test(v);
      case 'companyName': return v.length >= 3 && COMPANY_RE.test(v);
      default: return false;
    }
  });
  return hits.length / values.length;
}

/** Minimal CSV reader: handles quoted fields, embedded commas and line breaks, and CRLF. */
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"') {
      quoted = true;
    } else if (ch === ',') {
      row.push(field); field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(field); rows.push(row); row = []; field = '';
    } else {
      field += ch;
    }
  }
  if (field || row.length) { row.push(field); rows.push(row); }
  return rows;
}

/** Reads .xlsx or .csv. CSV is decoded as UTF-8 so Thai headers are not misread. Legacy .xls is not supported. */
export async function readWorkbook(file: File): Promise<WorkbookData> {
  if (/\.csv$/i.test(file.name)) {
    const text = (await file.text()).replace(/^\uFEFF/, '');
    return { sheetNames: ['CSV'], rows: { CSV: parseCsv(text) } };
  }
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(await file.arrayBuffer());
  const sheetNames: string[] = [];
  const rows: Record<string, string[][]> = {};
  for (const ws of wb.worksheets) {
    sheetNames.push(ws.name);
    const table: string[][] = [];
    for (let r = 1; r <= ws.rowCount; r++) {
      const line: string[] = [];
      for (let c = 1; c <= ws.columnCount; c++) line.push(ws.getCell(r, c).text ?? '');
      table.push(line);
    }
    rows[ws.name] = table;
  }
  return { sheetNames, rows };
}

/** Assigns each field to one column: the best header match first, then the column values for the rest. */
function assignColumns(cells: string[], sample: (col: number) => string[]) {
  const pairs: { field: ImportKey; col: number; score: number }[] = [];
  for (const field of IMPORT_FIELDS) {
    cells.forEach((cell, col) => {
      const score = Math.max(0, ...field.aliases.map((a) => headerScore(cell, a)));
      if (score > 0) pairs.push({ field: field.key, col, score });
    });
  }
  pairs.sort((x, y) => y.score - x.score || x.col - y.col);
  const map: ColumnMap = {};
  const sources: ParsedSheet['sources'] = {};
  const usedCols = new Set<number>();
  for (const p of pairs) {
    if (map[p.field] !== undefined || usedCols.has(p.col)) continue;
    map[p.field] = p.col;
    sources[p.field] = 'header';
    usedCols.add(p.col);
  }
  // Fields without a matching header: look at which unclaimed column's values fit best.
  for (const field of ['taxId', 'companyName', 'status', 'type', 'auditorDate'] as ImportKey[]) {
    if (map[field] !== undefined) continue;
    let best = { col: -1, ratio: 0 };
    cells.forEach((_, col) => {
      if (usedCols.has(col)) return;
      const ratio = contentRatio(sample(col), field);
      if (ratio > best.ratio) best = { col, ratio };
    });
    if (best.col >= 0 && best.ratio >= 0.6) {
      map[field] = best.col;
      sources[field] = 'content';
      usedCols.add(best.col);
    }
  }
  return { map, sources };
}

/** Find the header row (within the first 30 rows) and map each field to a column. */
export function parseSheet(wb: WorkbookData, name: string): ParsedSheet {
  const rows: unknown[][] = wb.rows[name] ?? [];
  const candidates = Math.min(rows.length, 30);
  let best: ReturnType<typeof assignColumns> & { row: number; score: number } = { row: 0, score: -1, map: {}, sources: {} };
  for (let r = 0; r < candidates; r++) {
    const cells = (rows[r] as unknown[]).map((c) => String(c ?? ''));
    const sample = (col: number) => rows.slice(r + 1, r + 51).map((row) => String((row as unknown[])[col] ?? '').trim()).filter(Boolean);
    const result = assignColumns(cells, sample);
    const headerHits = Object.values(result.sources).filter((v) => v === 'header').length;
    if (headerHits > best.score) best = { ...result, row: r, score: headerHits };
  }
  return {
    name,
    rows,
    headerRow: best.row,
    headers: ((rows[best.row] as unknown[]) || []).map((c) => String(c ?? '')),
    map: best.map,
    sources: best.sources,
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
  // Columns the user did not map keep their header and value inside the remark, so nothing is lost.
  const mappedCols = new Set(Object.values(sheet.map));
  const unmapped = sheet.headers.map((_, col) => col).filter((col) => !mappedCols.has(col));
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
      remark: [get(cells, 'remark'), ...unmapped.map((col) => {
        const value = String((cells as unknown[])[col] ?? '').trim();
        const header = sheet.headers[col]?.trim();
        return value && header ? `${header}: ${value}` : '';
      })].filter(Boolean).join(' | '),
      isVerifiedDbd: false,
      sourceType: 'excel',
      createdAt: now,
      updatedAt: now,
    });
  });
  return { records, errors };
}

export async function exportRecords(records: BusinessRecord[], year: string) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('ทะเบียน');
  const headers = ['ลำดับ', 'ชื่อกิจการ', 'เลขผู้เสียภาษี', 'ประเภท', 'สถานะ', 'วันที่ผู้สอบบัญชี', 'รหัสผ่าน', 'รหัส e-Filing', 'รหัส SSO', 'หมายเหตุ'];
  ws.addRow(headers).font = { bold: true };
  for (const r of records) {
    ws.addRow([r.sequenceNo, r.companyName, r.taxId, TYPE_LABEL[r.type], STATUS_LABEL[r.status], r.auditorDate, r.password, r.eFilingCode, r.ssoCode, r.remark]);
  }
  ws.columns.forEach((col) => { col.width = 18; });
  // Text format keeps tax IDs and codes with leading zeros intact.
  ws.getColumn(3).numFmt = '@';
  const buffer = await wb.xlsx.writeBuffer();
  const url = URL.createObjectURL(new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = `ทะเบียนกิจการ-${year}.xlsx`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
