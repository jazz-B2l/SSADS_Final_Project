/**
 * Deterministic masking and sanitization utilities for sensitive financial and PII data.
 */

export function maskNationalId(value: string | null | undefined): string {
  if (!value) return '**********';
  const trimmed = value.trim();
  if (trimmed.length <= 4) {
    return '*'.repeat(Math.max(6, trimmed.length));
  }
  const suffix = trimmed.slice(-4);
  return `******${suffix}`;
}

export function maskAccountNumber(accountNumber: string | null | undefined): string {
  if (!accountNumber) return '•••• ••••';
  const compact = accountNumber.replace(/\s+/g, '');
  if (compact.length <= 4) {
    return `•••• ${compact}`;
  }
  const last4 = compact.slice(-4);
  if (compact.length >= 12 && /^[A-Z]{2}\d{2}/.test(compact)) {
    const prefix = compact.slice(0, 4);
    return `${prefix} •••• •••• ${last4}`;
  }
  return `•••• •••• ${last4}`;
}

export function maskEmail(email: string | null | undefined): string {
  if (!email) return '***@***';
  const atIdx = email.indexOf('@');
  if (atIdx <= 0) return '***@***';
  const local = email.slice(0, atIdx);
  const domain = email.slice(atIdx + 1);
  const firstChar = local[0] ?? '*';
  return `${firstChar}***@${domain}`;
}

export function maskPhone(phone: string | null | undefined): string {
  if (!phone) return '•••• ••••';
  const digits = phone.replace(/\D/g, '');
  if (digits.length <= 4) {
    return '•••• ••••';
  }
  const last4 = digits.slice(-4);
  return `•••• •••• ${last4}`;
}

export function shortHash(hash: string | null | undefined, length = 12, fallback = 'GENESIS'): string {
  if (!hash) return fallback;
  return hash.slice(0, length);
}

/**
 * Neutralize spreadsheet formula injection (=, +, -, @, tab, CR) and quote CSV fields safely.
 */
export function sanitizeCsvCell(value: string | number | boolean | null | undefined): string {
  if (value === null || value === undefined) return '';
  let str = String(value);
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}
