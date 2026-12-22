// Exact money. Amounts are integers in minor units (cents); every product goes through BigInt.
// No floating point value is ever compared, added or rounded here.

export const cents = (n) => {
  if (!Number.isSafeInteger(n)) throw new RangeError(`not an exact amount: ${n}`);
  return BigInt(n);
};

/** Divide with round-half-to-even, the rule banks use for conversions. */
export function divHalfEven(num, den) {
  if (den <= 0n) throw new RangeError('denominator must be positive');
  const neg = num < 0n;
  const a = neg ? -num : num;
  let q = a / den;
  const twice = (a % den) * 2n;
  if (twice > den || (twice === den && q % 2n === 1n)) q += 1n;
  return neg ? -q : q;
}

/** "1.0842" becomes 10842 / 10^4, with no float in between. */
export function parseRate(text) {
  const m = /^(\d+)(?:\.(\d+))?$/.exec(String(text).trim());
  if (!m) throw new RangeError(`not a rate: ${text}`);
  const frac = m[2] ?? '';
  return { num: BigInt(m[1] + frac), den: 10n ** BigInt(frac.length) };
}

export const convert = (amount, rate) => {
  const { num, den } = parseRate(rate);
  return Number(divHalfEven(cents(amount) * num, den));
};

/** A share in basis points: 290 is 2.9 percent. */
export const share = (amount, bp) => Number(divHalfEven(cents(amount) * BigInt(bp), 10000n));

export const sum = (list) => Number(list.reduce((t, n) => t + cents(n), 0n));

/**
 * Read one amount as written: "1.284,50", "1,284.50", "(75.00)", "- 12", "EUR 1 200.00".
 * `decimal` fixes the decimal mark when the file has shown which one it uses.
 * Returns null when the text is not an amount or could mean two different amounts.
 */
export function parseAmount(raw, decimal = null) {
  let s = String(raw ?? '').replace(/[\u00a0\u202f]/g, ' ').trim();
  if (!s) return null;
  let sign = 1;
  if (/^\(.*\)$/.test(s)) { sign = -1; s = s.slice(1, -1); }
  s = s.replace(/(EUR|USD|GBP|CHF|€|\$|£)/gi, '').trim();
  if (/^[-\u2212]/.test(s) || /[-\u2212]$/.test(s)) { sign = -sign; s = s.replace(/[-\u2212]/g, ''); }
  s = s.replace(/^\+/, '').replace(/[ ']/g, '');
  if (!/^\d[\d.,]*$/.test(s)) return null;
  let mark = decimal;
  if (!mark) {
    const dot = s.lastIndexOf('.');
    const comma = s.lastIndexOf(',');
    if (dot >= 0 && comma >= 0) mark = dot > comma ? '.' : ',';
    else if (dot >= 0 || comma >= 0) {
      const at = Math.max(dot, comma);
      const tail = s.length - at - 1;
      const ch = s[at];
      if (s.indexOf(ch) !== at) mark = ch === '.' ? ',' : '.';
      else if (tail === 3) return null; // "1,200" could be 1200 or 1.2
      else mark = ch;
    } else mark = '.';
  }
  const other = mark === '.' ? ',' : '.';
  const [whole, frac = '', extra] = s.split(other).join('').split(mark);
  if (extra !== undefined || frac.length > 2 || !/^\d+$/.test(whole) || !/^\d*$/.test(frac)) return null;
  const n = Number(whole + frac.padEnd(2, '0'));
  return Number.isSafeInteger(n) ? sign * n : null;
}

/** Which decimal mark does a whole column use? Null when it never shows. */
export function decimalMark(values) {
  for (const v of values) {
    const m = /[.,](\d{2})\)?\s*(?:[A-Z]{3}|€)?\s*-?$/.exec(String(v).trim());
    if (m) return String(v).trim()[m.index];
  }
  return null;
}

export function money(n, ccy = '') {
  const a = Math.abs(n);
  const whole = String(Math.floor(a / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const body = `${whole}.${String(a % 100).padStart(2, '0')}`;
  return `${n < 0 ? '\u2212' : ''}${body}${ccy ? ` ${ccy}` : ''}`;
}
