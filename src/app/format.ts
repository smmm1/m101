/** Display a fiscal year stored as "69" or "2569" as พ.ศ. (e.g. "2569"). */
export function fiscalYearLabel(year: string): string {
  const n = Number(year);
  if (!Number.isFinite(n)) return year;
  return String(n < 100 ? 2500 + n : n);
}

export function formatDate(iso: string): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleDateString('th-TH-u-ca-buddhist', { day: 'numeric', month: 'short', year: 'numeric' });
}

export function onlyDigits(value: string): string {
  return value.replace(/\D/g, '');
}

export function randomSecret(length = 10): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
  const bytes = new Uint32Array(length);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join('');
}
