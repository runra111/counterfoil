// Turning messy files into lines and documents. Nothing is guessed: what cannot be read is reported.

import { parseAmount, decimalMark, sum } from './money.js';
import { fold, nameScore, numberKey } from './names.js';

/** RFC 4180 style reader with a detected delimiter. */
export function readTable(text, delimiter = null) {
  const src = text.replace(/^\ufeff/, '').replace(/\r\n?/g, '\n');
  const rows = (sep) => {
    const out = [];
    let row = [];
    let cell = '';
    let quoted = false;
    for (let i = 0; i < src.length; i += 1) {
      const c = src[i];
      if (quoted) {
        if (c === '"' && src[i + 1] === '"') { cell += '"'; i += 1; } else if (c === '"') quoted = false; else cell += c;
      } else if (c === '"' && cell.trim() === '') { quoted = true; cell = ''; } else if (c === sep) { row.push(cell); cell = ''; } else if (c === '\n') { row.push(cell); out.push(row); row = []; cell = ''; } else cell += c;
    }
    if (cell || row.length) { row.push(cell); out.push(row); }
    return out.map((r) => r.map((x) => x.trim()));
  };
  if (delimiter) return rows(delimiter);
  const best = [';', '\t', ',', '|'].map((sep) => {
    const r = rows(sep);
    const wide = r.filter((x) => x.length >= 4).length;
    return { r, wide };
  }).sort((a, b) => b.wide - a.wide)[0];
  return best.r;
}

const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
const iso = (y, m, d) => {
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCMonth() === m - 1 && t.getUTCDate() === d ? t.toISOString().slice(0, 10) : null;
};

/** Reads one date. `order` is 'dmy' or 'mdy' and only matters for 03/11/2026. */
export function parseDate(raw, order = 'dmy') {
  const s = fold(raw).trim();
  let m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(s);
  if (m) return iso(+m[1], +m[2], +m[3]);
  m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4}|\d{2})$/.exec(s);
  if (m) {
    const y = m[3].length === 2 ? 2000 + +m[3] : +m[3];
    return order === 'mdy' ? iso(y, +m[1], +m[2]) : iso(y, +m[2], +m[1]);
  }
  m = /^(\d{1,2})\s+([A-Z]{3,9})\.?,?\s+(\d{4})$/.exec(s);
  if (m) return iso(+m[3], MONTHS.indexOf(m[2].slice(0, 3)) + 1, +m[1]);
  m = /^([A-Z]{3,9})\.?\s+(\d{1,2}),?\s+(\d{4})$/.exec(s);
  if (m) return iso(+m[3], MONTHS.indexOf(m[1].slice(0, 3)) + 1, +m[2]);
  return null;
}

/** A column of 03/11/2026 is day first unless some value proves otherwise. */
export function dateOrder(values) {
  let dmy = false;
  let mdy = false;
  for (const v of values) {
    const m = /^(\d{1,2})[-/.](\d{1,2})[-/.]\d{2,4}$/.exec(String(v).trim());
    if (!m) continue;
    if (+m[1] > 12) dmy = true;
    if (+m[2] > 12) mdy = true;
  }
  return mdy && !dmy ? 'mdy' : 'dmy';
}

const COLUMNS = {
  date: /^(BOOKING |VALUE |POSTING |TRANSACTION )?DATE$|^ISSUED$|^INVOICE DATE$/,
  payer: /^(PAYER|PAYEE|COUNTERPARTY|NAME|PAYER ?\/ ?PAYEE|WHO)$/,
  memo: /^(MEMO|DETAILS?|DESCRIPTION|NARRATIVE|REMITTANCE.*|MESSAGE)$/,
  amount: /^(AMOUNT|TOTAL|VALUE|TOTAL DUE|GROSS|SUM)$/,
  paidOut: /^(DEBIT|PAID OUT|MONEY OUT|WITHDRAWAL)$/,
  paidIn: /^(CREDIT|PAID IN|MONEY IN|DEPOSIT)$/,
  ccy: /^(CCY|CUR|CURRENCY)$/,
  ref: /^(REFERENCE|TXN REF|TRANSACTION ID|BANK REF|ID)$/,
  number: /^(INVOICE( NO\.?| NUMBER)?|NUMBER|NO\.?|DOC(UMENT)? NO\.?|PO( NO\.?| NUMBER)?)$/,
  party: /^(CUSTOMER|SUPPLIER|CLIENT|BILL TO|VENDOR|SUPPLIER NAME)$/,
  contact: /^(CONTACT|ATTN|ATTENTION|C\/O)$/,
  due: /^(DUE|DUE DATE|PAY BY)$/,
  desc: /^(FOR|WORK|ITEMS?|DESCRIPTION|DETAILS)$/,
  terms: /^(TERMS|PAYMENT TERMS)$/,
  method: /^(PAID BY|METHOD|PAY METHOD|HOW)$/,
  kind: /^(TYPE|KIND)$/,
  po: /^(PO REF|OUR PO|ORDER)$/,
};

function columns(row, wanted) {
  const map = {};
  row.forEach((cell, i) => {
    const h = fold(cell).trim();
    for (const k of wanted) if (map[k] === undefined && COLUMNS[k].test(h)) { map[k] = i; break; }
  });
  return map;
}

function findHeader(rows, wanted, need) {
  for (let i = 0; i < Math.min(rows.length, 15); i += 1) {
    const map = columns(rows[i], wanted);
    if (need(map)) return { at: i, map };
  }
  return null;
}

export function readBank(text, issues = []) {
  const rows = readTable(text);
  const head = findHeader(rows, ['date', 'payer', 'memo', 'amount', 'paidOut', 'paidIn', 'ccy', 'ref'],
    (m) => m.date !== undefined && (m.amount !== undefined || m.paidIn !== undefined));
  if (!head) { issues.push({ file: 'bank', why: 'No header row with a date and an amount was found.' }); return { lines: [], opening: null, closing: null }; }
  const { at, map } = head;
  const body = rows.slice(at + 1);
  const amountCells = body.flatMap((r) => [r[map.amount], r[map.paidIn], r[map.paidOut]]).filter(Boolean);
  const mark = decimalMark(amountCells);
  const order = dateOrder(body.map((r) => r[map.date] ?? ''));
  let opening = null;
  let closing = null;
  for (const r of rows) {
    const label = fold(r[0]);
    const value = parseAmount(r.slice(1).find((c) => c) ?? '', mark);
    if (/^OPENING BALANCE/.test(label)) opening = value;
    if (/^CLOSING BALANCE/.test(label)) closing = value;
  }
  const lines = [];
  body.forEach((r, i) => {
    if (r.every((c) => !c) || /^(OPENING|CLOSING) BALANCE/.test(fold(r[0]))) return;
    const date = parseDate(r[map.date] ?? '', order);
    let amount = map.amount !== undefined ? parseAmount(r[map.amount] ?? '', mark) : null;
    if (map.amount === undefined) {
      const inn = parseAmount(r[map.paidIn] ?? '', mark);
      const out = parseAmount(r[map.paidOut] ?? '', mark);
      amount = inn ? Math.abs(inn) : out ? -Math.abs(out) : null;
    }
    if (!date || amount === null || amount === 0) {
      issues.push({ file: 'bank', row: at + 2 + i, why: !date ? 'The date could not be read.' : 'The amount could not be read.', raw: r.join(' | ') });
      return;
    }
    const payer = map.payer === undefined ? '' : r[map.payer] ?? '';
    const memo = map.memo === undefined ? '' : r[map.memo] ?? '';
    lines.push({
      id: `L${String(lines.length + 1).padStart(2, '0')}`, date, amount,
      ccy: (map.ccy === undefined ? '' : fold(r[map.ccy])) || 'EUR',
      payer: payer || memo, memo: payer ? memo : '', text: payer ? `${payer} ${memo}`.trim() : memo,
      ref: map.ref === undefined ? '' : r[map.ref] ?? '', row: at + 2 + i,
    });
  });
  return { lines, opening, closing };
}

export function readInvoices(text, issues = []) {
  const rows = readTable(text);
  const head = findHeader(rows, ['number', 'party', 'contact', 'date', 'due', 'amount', 'ccy', 'desc', 'terms', 'method', 'kind'],
    (m) => m.number !== undefined && m.amount !== undefined);
  if (!head) { issues.push({ file: 'invoices', why: 'No header row with a number and a total was found.' }); return []; }
  const { at, map } = head;
  const body = rows.slice(at + 1).filter((r) => r.some((c) => c));
  const mark = decimalMark(body.map((r) => r[map.amount] ?? ''));
  const order = dateOrder(body.map((r) => r[map.date] ?? ''));
  const get = (r, k) => (map[k] === undefined ? '' : r[map[k]] ?? '');
  const out = [];
  body.forEach((r, i) => {
    const amount = parseAmount(get(r, 'amount'), mark);
    const date = parseDate(get(r, 'date'), order);
    if (amount === null || !date) {
      issues.push({ file: 'invoices', row: at + 2 + i, why: amount === null ? 'The total could not be read.' : 'The date could not be read.', raw: r.join(' | ') });
      return;
    }
    const credit = /CREDIT/.test(fold(get(r, 'kind'))) || /^CN/.test(fold(get(r, 'number'))) || amount < 0;
    out.push({
      kind: credit ? 'credit' : 'invoice', side: 'in', number: get(r, 'number'), partyName: get(r, 'party'), contact: get(r, 'contact'),
      date, due: parseDate(get(r, 'due'), order) ?? date, amount: Math.abs(amount), ccy: fold(get(r, 'ccy')) || 'EUR',
      desc: get(r, 'desc'), terms: get(r, 'terms'), method: fold(get(r, 'method')).toLowerCase(), po: '', row: at + 2 + i,
    });
  });
  return out;
}

const LABELS = {
  number: /^(?:BILL|INVOICE|TAX INVOICE|OUR INVOICE)(?: NO\.?| NUMBER)?[ :#]+([A-Z0-9][A-Z0-9/-]*\d)/im,
  party: /^(?:FROM|SUPPLIER|SOLD BY)[ :]+(.+)$/im,
  date: /^(?:DATE|DATED|ISSUED)[ :]+(.+)$/im,
  due: /^(?:DUE|PAY BY|PAYABLE BY)[ :]+(.+)$/im,
  po: /^(?:PO|YOUR ORDER|ORDER REF|YOUR PO)[ :#]+(.+)$/im,
  desc: /^(?:FOR|GOODS|RE)[ :]+(.+)$/im,
  note: /^(?:NOTE|MEMO)[ :]+(.+)$/im,
  total: /^(?:TOTAL DUE|TOTAL|AMOUNT DUE|TO PAY)[ :]+(.+)$/im,
};

/** Supplier bills arrive as pasted text, one block per bill, separated by a rule of dashes. */
export function readBills(text, issues = []) {
  const blocks = text.replace(/\r\n?/g, '\n').split(/^\s*-{4,}\s*$/m).map((b) => b.trim()).filter(Boolean);
  const got = blocks.map((b) => Object.fromEntries(Object.entries(LABELS).map(([k, re]) => [k, re.exec(b)?.[1]?.trim() ?? ''])));
  const mark = decimalMark(got.map((g) => g.total.replace(/[A-Z€$£ ]/gi, '')));
  const order = dateOrder(got.map((g) => g.date));
  const out = [];
  got.forEach((g, i) => {
    const amount = parseAmount(g.total, mark);
    const date = parseDate(g.date, order);
    if (!g.number || amount === null || !date) {
      issues.push({ file: 'bills', row: i + 1, why: `The ${!g.number ? 'number' : amount === null ? 'total' : 'date'} could not be read.`, raw: blocks[i].slice(0, 160) });
      return;
    }
    out.push({
      kind: 'bill', side: 'out', number: g.number, partyName: g.party, contact: '', date, due: parseDate(g.due, order) ?? date,
      amount, ccy: /([A-Z]{3})/.exec(fold(g.total))?.[1] ?? 'EUR', desc: [g.desc, g.note].filter(Boolean).join('. '), terms: '', method: '', po: g.po, row: i + 1,
    });
  });
  return out;
}

export function readOrders(text, issues = []) {
  const rows = readTable(text);
  const head = findHeader(rows, ['number', 'party', 'date', 'amount', 'desc'], (m) => m.number !== undefined && m.amount !== undefined);
  if (!head) { issues.push({ file: 'orders', why: 'No header row with an order number and a total was found.' }); return []; }
  const { at, map } = head;
  const body = rows.slice(at + 1).filter((r) => r.some((c) => c));
  const mark = decimalMark(body.map((r) => r[map.amount] ?? ''));
  return body.flatMap((r, i) => {
    const amount = parseAmount(r[map.amount] ?? '', mark);
    if (amount === null) { issues.push({ file: 'orders', row: at + 2 + i, why: 'The total could not be read.', raw: r.join(' | ') }); return []; }
    return [{ number: r[map.number], partyName: r[map.party] ?? '', amount, desc: map.desc === undefined ? '' : r[map.desc] ?? '' }];
  });
}

/** Two spellings of one party collapse into one record. */
function parties(docs) {
  const list = [];
  for (const d of docs) {
    const side = d.side;
    let p = list.find((x) => x.side === side && x.name === d.partyName)
      ?? list.find((x) => x.side === side && nameScore(x.name, d.partyName) >= 0.9 && nameScore(d.partyName, x.name) >= 0.9);
    if (!p) { p = { id: `P${list.length + 1}`, side, name: d.partyName }; list.push(p); }
    d.party = p.id;
  }
  return list;
}

/** All files of one month become one book. */
export function readBook(files, policy) {
  const issues = [];
  const bank = readBank(files.bank, issues);
  const docs = [...readInvoices(files.invoices ?? '', files.invoices ? issues : []), ...(files.bills ? readBills(files.bills, issues) : [])];
  const orders = files.orders ? readOrders(files.orders, issues) : [];
  const list = parties(docs);
  docs.forEach((d, i) => { d.id = `D${String(i + 1).padStart(2, '0')}`; });
  const moved = sum(bank.lines.map((l) => l.amount));
  return {
    base: 'EUR', opening: bank.opening, closing: bank.closing,
    lines: bank.lines, docs, parties: list, orders, issues, policy,
    drift: bank.opening === null || bank.closing === null ? null : bank.opening + moved - bank.closing,
  };
}

/** The same thing entered twice. Returns items to hold, each with the entry it repeats. */
export function findRepeats(book) {
  const out = [];
  book.lines.forEach((l, i) => {
    const first = book.lines.slice(0, i).find((k) => l.ref && k.ref === l.ref && k.amount === l.amount && k.date === l.date);
    if (first) out.push({ item: l.id, same: first.id, why: 'same bank reference, date and amount' });
  });
  book.docs.forEach((d, i) => {
    const first = book.docs.slice(0, i).find((k) => k.party === d.party && k.side === d.side && k.kind === d.kind
      && k.amount === d.amount && k.ccy === d.ccy && numberKey(k.number) === numberKey(d.number));
    if (first) out.push({ item: d.id, same: first.id, why: 'same number, party and total' });
  });
  return out;
}
