// Builds one synthetic month: messy files plus the true answer for every bank line.
// The truth is written down while the month is built, before any program has read the files.

import { convert, share, money, sum } from '../core/money.js';
import { DEV, TEST } from './phrases.js';

export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

export const POLICY = {
  wireFee: 1250,
  processor: { name: 'Payline', bp: 190, fixed: 25 },
  charges: [
    { match: 'ACCOUNT FEE|MONTHLY FEE|BANK CHARGES', name: 'Bank charges', direction: 'out' },
    { match: 'INTEREST EARNED|CREDIT INTEREST', name: 'Interest received', direction: 'in' },
  ],
};

export function makeMonth(seed, { split = 'dev', year = 2026, month = 11, scale = 1 } = {}) {
  const P = split === 'test' ? TEST : DEV;
  const r = rng(seed * 7919 + (split === 'test' ? 104729 : 0));
  const int = (a, b) => a + Math.floor(r() * (b - a + 1));
  const pick = (l) => l[int(0, l.length - 1)];
  const shuffle = (l) => { const a = [...l]; for (let i = a.length - 1; i > 0; i -= 1) { const j = int(0, i); [a[i], a[j]] = [a[j], a[i]]; } return a; };
  const fill = (t, v) => t.replace(/\{(\w+)\}/g, (_, k) => v[k]);

  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const day = (n) => new Date(Date.UTC(year, month - 1, n)).toISOString().slice(0, 10);
  const rates = { USD: {}, GBP: {} };
  let usd = 0.9 + r() * 0.05;
  let gbp = 1.14 + r() * 0.05;
  for (let d = 1; d <= last; d += 1) {
    usd += (r() - 0.5) * 0.006;
    gbp += (r() - 0.5) * 0.006;
    rates.USD[day(d)] = usd.toFixed(4);
    rates.GBP[day(d)] = gbp.toFixed(4);
  }

  const docs = [];
  const orders = [];
  const lines = [];
  let nextInvoice = int(1010, 1400);
  let nextBill = int(210, 480);
  let nextOrder = int(310, 390);
  let nextCredit = int(110, 190);
  const cash = () => (r() < 0.45 ? int(6, 90) * 1000 + pick([0, 0, 500]) : int(6000, 240000));
  const customers = shuffle(P.customers);
  let ci = 0;
  const customer = () => customers[ci++ % customers.length];
  const jobs = shuffle(P.jobs);
  let ji = 0;
  const job = () => jobs[ji++ % jobs.length];

  const invoice = (who, o = {}) => {
    const d = o.day ?? int(-24, 12);
    const x = { key: `d${docs.length}`, kind: 'invoice', number: `INV-${nextInvoice}`, n: String(nextInvoice), party: who[0], contact: who[1] ?? '', date: day(d), due: day(d + 30), amount: o.amount ?? cash(), ccy: o.ccy ?? 'EUR', desc: o.desc ?? job(), terms: o.terms ?? '30 days net', method: o.method ?? 'transfer', d };
    nextInvoice += int(1, 3);
    docs.push(x);
    return x;
  };
  const pay = (o) => { lines.push({ ref: `T${int(100000, 999999)}`, ccy: 'EUR', ...o }); return lines[lines.length - 1]; };
  const after = (x, min = 4, max = 26) => Math.min(last, Math.max(1, x.d + int(min, max)));

  const upper = (s) => s.toUpperCase();
  const typo = (s) => { const w = s.split(' '); const i = w.findIndex((x) => x.length > 5); const k = i < 0 ? 0 : i; const p = int(2, w[k].length - 2); w[k] = r() < 0.5 ? w[k].slice(0, p) + w[k].slice(p + 1) : w[k].slice(0, p) + w[k][p + 1] + w[k][p] + w[k].slice(p + 2); return w.join(' '); };
  const squeeze = (s) => s.split(' ').map((w) => (w.length > 4 ? w[0] + w.slice(1).replace(/[aeiou]/gi, '') : w)).join(' ');
  const cut = (s) => s.slice(0, Math.max(9, Math.min(s.length, int(11, 16)))).trim();
  const payerName = (name) => upper(pick([(s) => s, (s) => s, typo, squeeze, cut])(name));
  const from = (name) => pick(P.payer.channel) + payerName(name);
  const truth = (book, adjust = [], extra = {}) => ({ book: book.map(([x, apply]) => ({ key: x.key, apply: apply ?? x.amount })), adjust, provable: true, ...extra });
  const times = (n, f) => { for (let i = 0; i < Math.round(n * scale); i += 1) f(i); };

  // Plain payments with a number on them.
  times(6, () => { const x = invoice(customer()); pay({ on: after(x), payer: from(x.party), memo: fill(pick(P.memo.ref), x), amount: x.amount, kind: 'reference', truth: truth([[x]]) }); });
  // The amount is right, the name is mangled, there is no number.
  times(3, () => { const x = invoice(customer()); pay({ on: after(x), payer: from(x.party), memo: pick(P.memo.none), amount: x.amount, kind: 'no number', truth: truth([[x]]) }); });
  // One payment for several invoices, with and without numbers.
  times(2, (i) => {
    const who = customer();
    const set = Array.from({ length: int(2, 3) }, () => invoice(who, { day: int(-20, 4) }));
    pay({ on: int(14, last), payer: from(who[0]), memo: i % 2 ? pick(P.memo.none) : fill(pick(P.memo.refs), { list: set.map((x) => x.n).join(pick([', ', ' + ', ' and '])) }), amount: sum(set.map((x) => x.amount)), kind: 'merged', truth: truth(set.map((x) => [x])) });
  });
  // An invoice paid in two parts.
  times(1, () => {
    const x = invoice(customer(), { day: int(-20, 2), amount: int(20, 160) * 1000 });
    const half = x.amount / 2;
    const d1 = int(3, 12);
    pay({ on: d1, payer: from(x.party), memo: fill(pick(P.memo.part), x), amount: half, kind: 'part', truth: truth([[x, half]]) });
    pay({ on: d1 + int(8, 15), payer: from(x.party), memo: fill(pick(P.memo.rest), x), amount: half, kind: 'part', truth: truth([[x, half]]) });
  });
  // A part payment that names the job and not the number; the customer has a second open invoice.
  times(1, () => {
    const who = customer();
    const x = invoice(who, { day: int(-10, 6), amount: int(30, 160) * 1000 });
    invoice(who, { day: int(-10, 6), amount: x.amount + int(3, 40) * 1000 });
    pay({ on: int(12, last), payer: from(who[0]), memo: fill(pick(P.memo.partJob), { job: x.desc.toLowerCase() }), amount: x.amount / 2, kind: 'part by job', truth: truth([[x, x.amount / 2]]) });
  });
  // One payment, an amount for one invoice and the remainder for another.
  times(1, () => {
    const who = customer();
    const x = invoice(who, { day: int(-20, 0), amount: int(40, 120) * 1000 });
    const y = invoice(who, { day: int(-12, 6), amount: int(60, 150) * 1000 });
    const a = int(10, 30) * 1000;
    const b = int(10, 50) * 1000;
    pay({ on: int(12, last), payer: from(who[0]), memo: fill(pick(P.memo.split), { a: money(a).replace(/\.00$/, ''), n: x.n, m: y.n }), amount: a + b, kind: 'split by memo', truth: truth([[x, a], [y, b]]) });
  });
  // Two invoices with one amount; the memo names the month or the job.
  times(1, () => {
    const who = customer();
    const amount = int(18, 90) * 1000;
    const a = invoice(who, { day: -26, amount, desc: `${P.retainer} ${LONG[(month + 10) % 12]}` });
    const b = invoice(who, { day: 1, amount, desc: `${P.retainer} ${LONG[month - 1]}` });
    const [x] = shuffle([a, b]);
    pay({ on: int(9, last), payer: from(who[0]), memo: fill(pick(P.memo.month), { month: pick([(s) => s, (s) => s.slice(0, 3)])(x.desc.split(' ').pop()) }), amount, kind: 'twin amounts', truth: truth([[x]]) });
  });
  times(1, () => {
    const who = customer();
    const amount = cash();
    const pair = [invoice(who, { amount, day: int(-15, 0) }), invoice(who, { amount, day: int(1, 6) })];
    const x = pick(pair);
    pay({ on: int(10, last), payer: from(who[0]), memo: fill(pick(P.memo.job), { job: x.desc.toLowerCase() }), amount, kind: 'twin amounts', truth: truth([[x]]) });
  });
  // The contact person pays, the company name never appears.
  times(2, (i) => {
    const who = customer();
    const x = invoice(who);
    const [f, l] = who[1].split(' ');
    pay({ on: after(x), payer: pick(P.payer.channel) + upper(pick([`${l} ${f[0]}`, `${f} ${l}`, `${f[0]} ${l}`])), memo: i % 2 ? pick(P.memo.none) : fill(pick(P.memo.job), { job: x.desc.toLowerCase() }), amount: x.amount, kind: 'contact pays', truth: truth([[x]]) });
  });
  // Foreign invoices, converted at the rate of the day, sometimes less the wire fee.
  P.foreign.forEach(([name, ccy], i) => {
    const x = invoice([name, ''], { ccy, amount: int(300, 2600) * 100 + int(0, 99) });
    const on = after(x);
    const fee = i % 2 ? 0 : POLICY.wireFee;
    pay({ on, payer: `WIRE ${payerName(name)}`, memo: r() < 0.5 ? fill(pick(P.memo.ref), x) : `${ccy} ${money(x.amount)}`, amount: convert(x.amount, rates[ccy][day(on)]) - fee, kind: 'currency', truth: truth([[x]], fee ? [fee] : []) });
  });
  // A deduction written in the memo.
  times(1, () => { const x = invoice(customer(), { amount: int(30, 200) * 1000 }); const fee = pick([850, 975, 1500, 1800]); pay({ on: after(x), payer: from(x.party), memo: fill(pick(P.memo.stated), { n: x.n, a: money(fee) }), amount: x.amount - fee, kind: 'stated fee', truth: truth([[x]], [fee]) }); });
  // Early payment discount from the invoice terms.
  times(1, () => { const x = invoice(customer(), { day: int(1, 14), terms: '2% 10 days, 30 net' }); const cutBy = share(x.amount, 200); pay({ on: x.d + int(2, 9), payer: from(x.party), memo: fill(pick(P.memo.ref), x), amount: x.amount - cutBy, kind: 'discount', truth: truth([[x]], [cutBy]) }); });
  // A credit note taken off.
  times(1, () => {
    const x = invoice(customer(), { amount: int(40, 150) * 1000 });
    const c = { key: `d${docs.length}`, kind: 'credit', number: `CN-${nextCredit}`, n: String(nextCredit), party: x.party, contact: x.contact, date: day(x.d + 2), due: day(x.d + 2), amount: int(4, 25) * 500, ccy: 'EUR', desc: `Reprint, ${x.desc.toLowerCase()}`, terms: '', method: 'transfer', d: x.d + 2 };
    nextCredit += int(1, 4);
    docs.push(c);
    pay({ on: after(x, 6), payer: from(x.party), memo: fill(pick(P.memo.credit), x), amount: x.amount - c.amount, kind: 'credit note', truth: truth([[x], [c]]) });
  });
  // Card payouts: several card invoices, less the tariff.
  times(1, () => {
    const set = Array.from({ length: int(2, 4) }, () => invoice(customer(), { method: 'card', day: int(2, 12), amount: int(1500, 48000) }));
    const fee = sum(set.map((x) => share(x.amount, POLICY.processor.bp) + POLICY.processor.fixed));
    pay({ on: int(15, 24), payer: 'PAYLINE PAYMENTS', memo: `PAYOUT ${int(1000, 9999)}`, amount: sum(set.map((x) => x.amount)) - fee, kind: 'card payout', truth: truth(set.map((x) => [x]), [fee]) });
  });

  // Supplier side, each bill against a purchase order.
  const bill = (name, o = {}) => {
    const d = o.day ?? int(-16, 10);
    const amount = o.amount ?? int(4000, 160000);
    const po = { number: `PO-${nextOrder}`, party: name, date: day(d - 8), amount: o.order ?? amount + (r() < 0.3 ? int(1, 20) * 500 : 0), desc: o.desc ?? pick(P.goods) };
    nextOrder += int(1, 3);
    orders.push(po);
    const x = { key: `d${docs.length}`, kind: 'bill', number: `SB-${nextBill}`, n: String(nextBill), party: name, date: day(d), due: day(d + 30), amount, ccy: 'EUR', desc: po.desc, po: po.number, note: o.note, d };
    nextBill += int(1, 5);
    docs.push(x);
    return x;
  };
  const suppliers = shuffle(P.suppliers);
  times(3, (i) => { const x = bill(suppliers[i % 6]); pay({ on: after(x), payer: payerName(x.party), memo: `SB ${x.n}`, amount: -x.amount, kind: 'supplier', truth: truth([[x]]) }); });
  times(1, () => { const x = bill(suppliers[3]); pay({ on: after(x), payer: payerName(x.party), memo: '', amount: -x.amount, kind: 'supplier', truth: truth([[x]]) }); });
  times(1, () => { const n = suppliers[4]; const set = [bill(n), bill(n)]; pay({ on: int(16, last), payer: payerName(n), memo: '', amount: -sum(set.map((x) => x.amount)), kind: 'supplier merged', truth: truth(set.map((x) => [x])) }); });
  // A bill above its order. The match is right, but somebody has to approve it.
  times(1, () => { const amount = int(30, 160) * 1000; const x = bill(suppliers[5], { amount, order: amount - int(4, 24) * 500 }); pay({ on: after(x), payer: payerName(x.party), memo: `SB ${x.n}`, amount: -x.amount, kind: 'over order', truth: truth([[x]], [], { provable: false }) }); });

  // Lines nobody can prove from the files. The true answer is still written down.
  times(1, () => {
    const x = invoice(customer(), { amount: int(30, 160) * 1000 });
    const missing = pick([1500, 2000, 2500, 3500]);
    const fee = r() < 0.5;
    pay({ on: after(x), payer: from(x.party), memo: fill(pick(P.memo.short), x), amount: x.amount - missing, kind: 'unexplained short', truth: truth([[x, fee ? x.amount : x.amount - missing]], fee ? [missing] : [], { provable: false }) });
  });
  times(1, () => {
    const who = customer();
    const amount = cash();
    const x = pick([invoice(who, { amount, day: int(-15, -1) }), invoice(who, { amount, day: int(0, 6) })]);
    pay({ on: int(10, last), payer: from(who[0]), memo: pick(P.memo.none), amount, kind: 'undecidable twins', truth: truth([[x]], [], { provable: false }) });
  });
  times(1, () => {
    const x = invoice(customer());
    const theirs = r() < 0.5;
    pay({ on: after(x), payer: pick(P.payer.unknown), memo: '', amount: x.amount, kind: 'unknown payer', truth: theirs ? truth([[x]], [], { provable: false }) : { book: [], adjust: [], none: true, provable: false } });
  });
  times(1, () => {
    const x = invoice(customer(), { day: int(-24, -6) });
    pay({ on: int(2, 9), payer: from(x.party), memo: fill(pick(P.memo.ref), x), amount: x.amount, kind: 'reference', truth: truth([[x]]) });
    pay({ on: int(12, last), payer: from(x.party), memo: r() < 0.5 ? fill(pick(P.memo.ref), x) : pick(P.memo.none), amount: x.amount, kind: 'paid twice', truth: { book: [], adjust: [], none: true, provable: false } });
  });
  // Bank costs without a document.
  pay({ on: last, payer: 'MONTHLY ACCOUNT FEE', memo: '', amount: -int(900, 2900), kind: 'bank charge', truth: { book: [], adjust: [], charge: true, provable: true } });
  if (r() < 0.6) pay({ on: last, payer: 'CREDIT INTEREST', memo: '', amount: int(12, 900), kind: 'bank charge', truth: { book: [], adjust: [], charge: true, provable: true } });
  // Open invoices that nobody has paid yet.
  times(3, () => invoice(customer(), { day: int(4, 26) }));

  // Paper trail problems: an invoice entered twice, and a bank line exported twice.
  const numbered = docs.filter((d) => d.kind === 'invoice' && d.method === 'transfer');
  const twin = pick(numbered);
  docs.push({ ...twin, key: 'repeat-doc', number: pick([`${twin.n}`, `INV ${twin.n}`, `inv-${twin.n}`]), repeatOf: twin.key });

  lines.sort((a, b) => a.on - b.on);
  const src = pick(lines.filter((l) => l.kind === 'reference'));
  lines.splice(lines.indexOf(src) + 1, 0, { ...src, kind: 'exported twice', truth: { book: [], adjust: [], repeat: true, provable: true } });

  const sales = docs.filter((d) => d.kind !== 'bill').sort((a, b) => a.date.localeCompare(b.date) || a.number.localeCompare(b.number));
  // The repeat always sits below the first entry, as it would in a real register.
  const rep = sales.splice(sales.findIndex((d) => d.key === 'repeat-doc'), 1)[0];
  sales.splice(Math.min(sales.length, sales.findIndex((d) => d.key === rep.repeatOf) + int(2, 6)), 0, rep);
  const bills = docs.filter((d) => d.kind === 'bill').sort((a, b) => a.date.localeCompare(b.date));
  const idOf = {};
  [...sales, ...bills].forEach((d, i) => { idOf[d.key] = `D${String(i + 1).padStart(2, '0')}`; });

  const opening = int(400, 2600) * 1000;
  const closing = opening + sum(lines.filter((l) => l.kind !== 'exported twice').map((l) => l.amount));
  const style = seed % 3;
  return {
    seed, split, period: `${LONG[month - 1]} ${year}`, synthetic: true,
    files: { bank: bankFile(lines, style, { opening, closing, day }), invoices: invoiceFile(sales, style), bills: billFile(bills, style), orders: orderFile(orders) },
    policy: { ...POLICY, rates },
    truth: Object.fromEntries(lines.map((l, i) => [`L${String(i + 1).padStart(2, '0')}`, {
      kind: l.kind, provable: l.truth.provable, ...(l.truth.none ? { none: true } : {}), ...(l.truth.charge ? { charge: true } : {}), ...(l.truth.repeat ? { repeat: true } : {}),
      book: l.truth.book.map((b) => ({ doc: idOf[b.key], apply: b.apply })), adjust: sum(l.truth.adjust),
    }])),
  };
}

const cell = (s, sep) => (s.includes(sep) || s.includes('"') ? `"${s.replace(/"/g, '""')}"` : s);
const row = (cells, sep) => cells.map((c) => cell(String(c), sep)).join(sep);
const euro = (n) => { const [a, b] = money(Math.abs(n)).split('.'); return `${n < 0 ? '-' : ''}${a.replace(/,/g, '.')},${b}`; };
const plain = (n) => `${n < 0 ? '-' : ''}${money(Math.abs(n))}`;
const dmy = (iso, sep = '/') => iso.split('-').reverse().join(sep);
const text = (iso) => `${+iso.slice(8)} ${MON[+iso.slice(5, 7) - 1]} ${iso.slice(0, 4)}`;

function bankFile(lines, style, { opening, closing, day }) {
  if (style === 0) {
    return [`Opening balance;${euro(opening)}`, '', row(['Date', 'Payer / Payee', 'Details', 'Amount', 'Ccy', 'Reference'], ';'),
      ...lines.map((l) => row([dmy(day(l.on)), l.payer, l.memo, euro(l.amount), l.ccy, l.ref], ';')), `Closing balance;${euro(closing)}`].join('\n');
  }
  if (style === 1) {
    return [row(['Opening balance', plain(opening)], ','), row(['Booking date', 'Counterparty', 'Narrative', 'Paid out', 'Paid in', 'Currency', 'Txn ref'], ','),
      ...lines.map((l) => row([day(l.on), l.payer, l.memo, l.amount < 0 ? plain(-l.amount) : '', l.amount > 0 ? plain(l.amount) : '', l.ccy, l.ref], ',')), row(['Closing balance', plain(closing)], ',')].join('\n');
  }
  return [row(['Opening balance', plain(opening)], '\t'), row(['Value date', 'Name', 'Memo', 'Amount', 'Cur', 'Bank ref'], '\t'),
    ...lines.map((l) => row([text(day(l.on)), l.payer, l.memo, l.amount < 0 ? `(${plain(-l.amount)})` : plain(l.amount), l.ccy, l.ref], '\t')), row(['Closing balance', plain(closing)], '\t')].join('\n');
}

function invoiceFile(list, style) {
  const amount = style === 0 ? euro : plain;
  const date = style === 2 ? text : style === 0 ? (d) => dmy(d, '.') : (d) => d;
  return [row(['Invoice no', 'Customer', 'Contact', 'Issued', 'Due', 'Total', 'Cur', 'For', 'Terms', 'Paid by'], ';'),
    ...list.map((d) => row([d.number, d.party, d.contact, date(d.date), date(d.due), d.kind === 'credit' ? `-${amount(d.amount)}` : amount(d.amount), d.ccy, d.desc, d.terms, d.method], ';'))].join('\n');
}

function billFile(list, style) {
  return list.map((d, i) => {
    const total = style === 0 ? `EUR ${euro(d.amount)}` : `${plain(d.amount)} EUR`;
    const lines = i % 2
      ? [`From: ${d.party}`, `Invoice no. ${d.number}`, `Dated ${text(d.date)}`, `Pay by ${text(d.due)}`, `Your order: ${d.po}`, `For: ${d.desc}`, `Total due: ${total}`]
      : [`Supplier: ${d.party}`, `Bill ${d.number}`, `Date: ${text(d.date)}`, `Due: ${text(d.due)}`, `PO ${d.po.replace('PO-', '')}`, `Goods: ${d.desc}`, `Total: ${total}`];
    if (d.note) lines.splice(6, 0, `Note: ${d.note}`);
    return lines.join('\n');
  }).join('\n----------\n');
}

const orderFile = (list) => [row(['PO no', 'Supplier', 'Date', 'Total', 'For'], ';'), ...list.map((o) => row([o.number, o.party, o.date, plain(o.amount), o.desc], ';'))].join('\n');
