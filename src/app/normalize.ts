import { onlyDigits } from './format';
import { STATUS_LABEL, TYPE_LABEL, type BusinessRecord, type BusinessStatus, type BusinessType, type DirectoryData } from './types';

/**
 * Fill in fields that older saved records may not have, so the UI never reads
 * undefined. Without this, a single legacy record can crash rendering.
 */
export function normalizeRecord(raw: Partial<BusinessRecord> & Record<string, unknown>): BusinessRecord {
  const now = new Date().toISOString();
  const createdAt = typeof raw.createdAt === 'string' && raw.createdAt ? raw.createdAt : now;
  const updatedAt = typeof raw.updatedAt === 'string' && raw.updatedAt ? raw.updatedAt : createdAt;
  const type = (raw.type && raw.type in TYPE_LABEL ? raw.type : 'company') as BusinessType;
  const status = (raw.status && raw.status in STATUS_LABEL ? raw.status : 'pending') as BusinessStatus;
  return {
    id: raw.id ? String(raw.id) : crypto.randomUUID(),
    sequenceNo: String(raw.sequenceNo ?? ''),
    taxId: onlyDigits(String(raw.taxId ?? '')),
    companyName: String(raw.companyName ?? ''),
    type,
    auditorDate: String(raw.auditorDate ?? ''),
    password: String(raw.password ?? ''),
    remark: String(raw.remark ?? ''),
    eFilingCode: String(raw.eFilingCode ?? ''),
    ssoCode: String(raw.ssoCode ?? ''),
    status,
    isVerifiedDbd: Boolean(raw.isVerifiedDbd),
    topic: raw.topic ? String(raw.topic) : undefined,
    sourceType: raw.sourceType,
    sourceFileName: raw.sourceFileName ? String(raw.sourceFileName) : undefined,
    createdAt,
    updatedAt,
  };
}

export function normalizeDirectory(data: DirectoryData): DirectoryData {
  const recordsByYear: DirectoryData['recordsByYear'] = {};
  for (const [year, list] of Object.entries(data.recordsByYear || {})) {
    recordsByYear[year] = Array.isArray(list) ? list.filter((r) => r && typeof r === 'object').map((r) => normalizeRecord(r as never)) : [];
  }
  const availableYears = Array.from(new Set([...(data.availableYears || []), ...Object.keys(recordsByYear)]));
  return { ...data, recordsByYear, availableYears };
}
