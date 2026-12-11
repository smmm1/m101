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

// Thai tax ID (13 digits): the last digit is a check digit computed from the first 12.
export function isValidTaxId(value: string) {
  if (!/^\d{13}$/.test(value)) return false;
  let sum = 0;
  for (let i = 0; i < 12; i++) sum += Number(value[i]) * (13 - i);
  return (11 - (sum % 11)) % 10 === Number(value[12]);
}
