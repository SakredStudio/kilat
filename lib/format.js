// Pure ES module for Indonesian Rupiah (IDR) formatting, parsing, avatars, and dates (no DOM)

export const AVATAR_PALETTE = [
  '#0D9488',
  '#D97706',
  '#DC2626',
  '#2563EB',
  '#7C3AED',
  '#059669',
  '#DB2777'
];

const ID_MONTHS_SHORT = [
  'Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun',
  'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'
];

/**
 * Format an integer Rupiah amount using Indonesian dot thousands separator (`1.250.000`).
 * Never uses floating-point decimals for IDR.
 * @param {number} amountIdr - integer amount in Rupiah (e.g. 1250000)
 * @param {{ spaced?: boolean, withPrefix?: boolean }} [options]
 * @returns {string} e.g. 'Rp1.250.000' or 'Rp 1.250.000'
 */
export function rp(amountIdr, options = {}) {
  if (typeof amountIdr !== 'number' || !Number.isFinite(amountIdr)) {
    throw new TypeError('Amount in IDR must be a finite number');
  }
  const intAmount = Math.round(amountIdr);
  const sign = intAmount < 0 ? '-' : '';
  const absStr = String(Math.abs(intAmount));
  const formattedDigits = absStr.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  if (options.withPrefix === false) {
    return `${sign}${formattedDigits}`;
  }
  const prefix = options.spaced ? 'Rp ' : 'Rp';
  return `${sign}${prefix}${formattedDigits}`;
}

export const formatIdr = rp;

/**
 * Parse a Rupiah string or number (e.g. 'Rp 1.250.000', '350.000', 350000) into an integer IDR amount.
 * @param {string|number} raw
 * @returns {number}
 */
export function parseIdr(raw) {
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw) || raw < 0) {
      throw new RangeError('IDR amount must be a non-negative finite number');
    }
    return Math.trunc(raw);
  }
  const str = String(raw ?? '').trim();
  if (!str) {
    throw new RangeError('IDR amount cannot be empty');
  }
  const num = parseIdrText(str);
  if (num === null) {
    throw new RangeError(`Invalid IDR amount: "${raw}"`);
  }
  if (!Number.isSafeInteger(num) || num < 0) {
    throw new RangeError(`IDR amount out of safe integer range: "${raw}"`);
  }
  return num;
}

/**
 * Read a typed Rupiah amount the way people in Indonesia write it. Returns whole rupiah, or null when the
 * text cannot be read with certainty (the caller then asks again; a guess here could be 100 times off).
 *   "50000", "50.000", "Rp 1.250.000", "Rp10.000,-"  -> dots group thousands
 *   "10.000,50", "5000.00", "5000,00"                 -> sen are dropped (truncated)
 *   "50rb", "50 ribu", "50k", "29,5rb", "1,5jt", "2 juta" -> thousands / millions, a decimal is allowed
 *   "29,5", "29.5", "1.5", "abc", "50rb5"              -> null
 */
function parseIdrText(text) {
  let s = String(text).trim().toLowerCase().replace(/^rp\.?\s*/, '').replace(/\s+/g, '').replace(/,-$/, '');
  if (!s) return null;
  let mult = 1;
  const unit = s.match(/(rb|ribu|k|jt|juta)$/);
  if (unit) {
    mult = unit[1] === 'jt' || unit[1] === 'juta' ? 1000000 : 1000;
    s = s.slice(0, -unit[1].length);
    // with a unit, one separator is a decimal mark with 1-2 digits: "29,5rb", "1.5jt".
    // "1.500rb" is not read: it could mean 1.500.000 or 1.500, and a guess would be 1000 times off.
    if (!/^\d+([.,]\d{1,2})?$/.test(s)) return null;
    return Math.round(Number(s.replace(',', '.')) * mult);
  }
  if (/^\d+$/.test(s)) return Number(s);
  // Sen are dropped, never rounded up (Math.trunc): "10.000,99" is Rp10.000, not Rp10.001. Only the
  // whole-rupiah part is read, so no floating point is involved.
  // dots as thousands, optional ",sen": 1.250.000 or 10.000,50
  let m = s.match(/^(\d{1,3}(?:\.\d{3})+)(?:,(\d{1,2}))?$/);
  if (m) return Math.trunc(Number(m[1].replace(/\./g, '')));
  // commas as thousands (calculator / English keyboards), optional ".sen": 1,250,000 or 10,000.50
  m = s.match(/^(\d{1,3}(?:,\d{3})+)(?:\.(\d{1,2}))?$/);
  if (m) return Math.trunc(Number(m[1].replace(/,/g, '')));
  // plain digits with sen: 5000.00 or 5000,50. Only for 1000 and up; "29,5" is not an amount of rupiah.
  m = s.match(/^(\d{4,})[.,](\d{1,2})$/);
  if (m) return Math.trunc(Number(m[1]));
  return null;
}

/**
 * Deterministically pick an avatar color by hashing the name.
 * @param {string} name
 * @returns {string}
 */
export function avatarColor(name) {
  const str = String(name || '').trim();
  if (!str) return AVATAR_PALETTE[0];
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    hash = (hash * 31 + str.charCodeAt(i)) >>> 0;
  }
  return AVATAR_PALETTE[hash % AVATAR_PALETTE.length];
}

/**
 * Extract 1-2 uppercase initials for avatar circle (e.g. "Pak Budi Santoso" -> "PB").
 * @param {string} name
 * @returns {string}
 */
export function avatarInitials(name) {
  const str = String(name || '').trim();
  if (!str) return '?';
  const parts = str.split(/\s+/).filter(Boolean);
  if (parts.length === 1) {
    return Array.from(parts[0])[0].toUpperCase();
  }
  return (Array.from(parts[0])[0] + Array.from(parts[1])[0]).toUpperCase();
}

/**
 * Format an ISO date string ('YYYY-MM-DD' or full ISO) in Indonesian short format ('24 Okt 2026').
 * @param {string} dateStr
 * @returns {string}
 */
const EN_MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
// UI date language. app.js sets it on every render; texts sent to customers pass 'id' explicitly.
let dateLang = 'id';
export function setDateLang(lang) {
  dateLang = lang === 'en' ? 'en' : 'id';
}

export function formatDateId(dateStr, lang = dateLang) {
  const s = String(dateStr || '').trim();
  if (!s) return '';
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) {
    const year = Number(m[1]);
    const monthIdx = Number(m[2]) - 1;
    const day = Number(m[3]);
    if (monthIdx >= 0 && monthIdx < 12) {
      return `${day} ${(lang === 'en' ? EN_MONTHS_SHORT : ID_MONTHS_SHORT)[monthIdx]} ${year}`;
    }
  }
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return s;
  return `${d.getUTCDate()} ${ID_MONTHS_SHORT[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}
