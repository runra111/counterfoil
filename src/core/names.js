// Reading names and document numbers out of bank text.

const LEGAL = new Set('LTD LIMITED LLC LLP INC CO COMPANY GMBH AG BV NV SA SARL SRL SPA OY AB AS PLC UG KG THE AND OF'.split(' '));
const GENERIC = new Set(('SEPA CREDIT DEBIT TRANSFER TRF PAYMENT PAYMENTS PAID PAY FROM TO REF INVOICE INVOICES INV BILL BILLS NO NR '
  + 'WIRE CARD ONLINE BANKING BGC FPS ACH THANKS THANK YOU PLEASE FOR WITH LESS PART FULL BALANCE REST ACCOUNT '
  + 'ORDER GROUP SERVICES EUR USD GBP TOTAL AMOUNT DATE').split(' '));

export const fold = (s) => String(s ?? '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toUpperCase();
export const words = (s) => fold(s).replace(/['’]/g, '').split(/[^A-Z0-9]+/).filter(Boolean);
export const nameWords = (s) => words(s).filter((w) => !LEGAL.has(w) && !/^\d+$/.test(w));
export const isGeneric = (w) => GENERIC.has(w) || LEGAL.has(w);

export function editDistance(a, b, cap = 3) {
  if (Math.abs(a.length - b.length) > cap) return cap + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  let before = null;
  for (let i = 1; i <= a.length; i += 1) {
    const row = [i];
    for (let j = 1; j <= b.length; j += 1) {
      const c = a[i - 1] === b[j - 1] ? 0 : 1;
      row[j] = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + c);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) row[j] = Math.min(row[j], before[j - 2] + 1);
    }
    before = prev;
    prev = row;
  }
  return prev[b.length];
}

const skeleton = (w) => w[0] + w.slice(1).replace(/[AEIOUY]/g, '').replace(/(.)\1+/g, '$1');

/** How well one written word can stand for a word of a name: 0 to 1. */
export function wordMatch(seen, name) {
  if (seen === name) return 1;
  const short = Math.min(seen.length, name.length);
  if (short < 3) return 0;
  const d = editDistance(seen, name, 2);
  if (short >= 5 && d === 1) return 0.92;
  if (short >= 8 && d === 2) return 0.85;
  if (seen.length >= 4 && name.startsWith(seen)) return 0.85;
  if (seen.length >= 3 && name.length >= 4 && skeleton(seen) === skeleton(name)) return 0.85;
  return 0;
}

/** Share of a name's letters that the text accounts for, 0 to 1. */
export function nameScore(text, name) {
  const seen = words(text);
  const want = nameWords(name);
  if (!want.length) return 0;
  let got = 0;
  let all = 0;
  want.forEach((w, i) => {
    const weight = Math.min(w.length, 9) * (i === 0 ? 1.5 : 1); // the first word carries most of the identity
    all += weight;
    got += weight * Math.max(0, ...seen.map((s) => wordMatch(s, w)));
  });
  return got / all;
}

const digits = (s) => {
  const runs = fold(s).match(/\d{3,}/g);
  return runs ? runs[runs.length - 1] : null;
};

/**
 * Document numbers written in a text. `strong` means a prefix such as INV or # announces it;
 * a bare run of digits is only weak because terminal and batch numbers look the same.
 */
export function findNumbers(text) {
  const t = fold(text).replace(/\b(\d*)O(\d+)\b/g, '$10$2').replace(/\b(\d+)O(\d*)\b/g, '$10$2');
  const out = [];
  const re = /(?:(?<![A-Z])(INVOICES?|INV|RECHNUNG|RE|FACTURE|FACT|BILLS?|SB|CREDIT NOTE|CN|NO|NR)|(#))?[\s.:/#-]*(?<![\d.,])(\d{3,6})(?![\d]|[.,]\d)/g;
  let m;
  let announced = false;
  let end = -1;
  while ((m = re.exec(t))) {
    const glue = end >= 0 ? t.slice(end, m.index + m[0].length - m[3].length) : '';
    const listed = announced && /^[\s,+&/]*(AND|UND|ET)?[\s,+&/#-]*(INV|SB)?[\s-]*$/.test(glue);
    const strong = Boolean(m[1] || m[2]) || listed;
    out.push({ digits: m[3], strong });
    announced = strong;
    end = m.index + m[0].length;
  }
  return out;
}

export const numberKey = digits;

/** Documents whose number is written in the text. */
export function findDocs(text, docs) {
  const seen = findNumbers(text);
  const hit = (strong) => docs.filter((d) => seen.some((s) => s.strong === strong && s.digits === digits(d.number)));
  const strong = hit(true);
  return { strong, weak: hit(false).filter((d) => !strong.includes(d)), numbers: seen };
}

const MONTHS = 'JANUARY FEBRUARY MARCH APRIL MAY JUNE JULY AUGUST SEPTEMBER OCTOBER NOVEMBER DECEMBER'.split(' ');
const month = (w) => MONTHS.findIndex((m) => w.length >= 3 && m.startsWith(w));

/** Two words that say the same thing, close enough to be checked by a machine. */
export function sameWord(a, b) {
  if (a === b) return true;
  const ma = month(a);
  if (ma >= 0 && ma === month(b)) return true;
  if (/\d/.test(a + b)) return false;
  return wordMatch(a, b) >= 0.85 || wordMatch(b, a) >= 0.85;
}

/** Words in both quotes that carry meaning. */
export function sharedWords(a, b) {
  const use = (w) => !isGeneric(w) && (w.length >= 4 || month(w) >= 0 || /^\d{3,}$/.test(w));
  const right = words(b).filter(use);
  return words(a).filter(use).filter((w) => right.some((r) => sameWord(w, r)));
}

/** The part of a payer field that can serve as a remembered name. */
export function payerKey(payer) {
  const key = words(payer).filter((w) => w.length >= 4 && !isGeneric(w) && !/\d/.test(w));
  return key.length ? key.slice(0, 3).join(' ') : null;
}
