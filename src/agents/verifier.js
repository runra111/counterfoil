// The verifier. It never sees what an agent thinks, only what it proposes, and recomputes everything
// from the book: the sum, the open balances, who paid, and whether another explanation fits as well.
// It shares number and word helpers with the crew, but none of the crew's search code.

import { cents, convert, share, parseAmount } from '../core/money.js';
import { nameScore, findDocs, sharedWords, sameWord, words, payerKey, fold, isGeneric, numberKey } from '../core/names.js';

const NAME_OK = 0.6;
const NAME_GAP = 0.15;
const PART_WORDS = /\b(PART|PARTIAL|PARTLY|DEPOSIT|HALF|INSTAL?LMENTS?|1ST|2ND|3RD|FIRST|SECOND|THIRD|1\/2|2\/2|1\/3|2\/3|3\/3|1 OF \d|2 OF \d|3 OF \d|\d{2} ?%|PCT|ADVANCE|TOWARDS?|ON ACCOUNT|REST (?:ON|TO|FOR|AGAINST)|ACOMPTE|ANZAHLUNG|TEILZAHLUNG|RATE)\b/;

const DAY = 86400000;
const days = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / DAY);
const signed = (doc, n) => (doc.kind === 'credit' ? -n : n);

export const rateFor = (state, ccy, date) => {
  if (ccy === state.run.book.base) return '1';
  const table = state.run.book.policy.rates[ccy];
  return table?.[date] ?? null;
};

/** Every amount that is literally written in a text. */
export function amountsIn(text) {
  return (String(text).match(/(?<![\w.,])\d{1,3}(?:[ .,]\d{3})*(?:[.,]\d{2})?(?![\w]|[.,]\d)|(?<![\w.,])\d+[.,]\d{2}(?!\d)/g) ?? [])
    .map((s) => parseAmount(s)).filter((n) => n !== null && n > 0);
}

/** "2% 10 days" on the invoice gives the exact discount allowed on that date, else 0. */
export function termsDiscount(doc, date) {
  const m = /(\d+(?:\.\d)?)\s*%\D+(\d+)\s*(?:DAYS?|D)/.exec(fold(doc.terms));
  if (!m || days(doc.date, date) > +m[2] || days(doc.date, date) < 0) return 0;
  return share(doc.amount, Math.round(+m[1] * 100));
}

export const processorFee = (state, doc) => {
  const p = state.run.book.policy.processor;
  return p ? share(doc.amount, p.bp) + p.fixed : 0;
};

const isPayout = (state, line) => {
  const p = state.run.book.policy.processor;
  return Boolean(p) && words(line.text).some((w) => sameWord(w, fold(p.name)));
};

const direction = (line) => (line.amount > 0 ? 'in' : 'out');
const sideDocs = (state, line) => state.docOrder.map((id) => state.docs[id]).filter((d) => d.side === direction(line) && !d.held);

/** What ties a bank line to one party. Every answer is recomputed from the texts. */
export function linkParty(state, line, partyId, quotes = [], docs = []) {
  const party = state.parties[partyId];
  const scores = Object.values(state.parties).filter((p) => p.side === direction(line))
    .map((p) => ({ id: p.id, name: p.name, score: nameScore(line.payer, p.name) })).sort((a, b) => b.score - a.score);
  const mine = scores.find((s) => s.id === partyId)?.score ?? 0;
  const best = scores.find((s) => s.id !== partyId);
  if (best && best.score >= 0.75 && mine < 0.45) return { ok: false, clash: best.id, detail: `The payer reads as ${best.name}, not ${party.name}.` };
  if (mine >= NAME_OK && mine - (best?.score ?? 0) >= NAME_GAP) return { ok: true, how: 'name', detail: `"${line.payer}" accounts for ${Math.round(mine * 100)}% of the letters in "${party.name}".` };
  const named = findDocs(line.text, docs.filter((d) => d.party === partyId)).strong;
  if (named.length) return { ok: true, how: 'number', detail: `The bank text names ${named.map((d) => d.number).join(', ')}.` };
  const seen = words(line.payer);
  const alias = state.aliases.find((a) => a.party === partyId && a.key.split(' ').every((w) => seen.some((s) => sameWord(s, w))));
  if (alias) return { ok: true, how: 'alias', detail: `"${alias.key}" was tied to ${party.name} by the proof on ${alias.line}.` };
  for (const q of quotes) {
    const doc = state.docs[q.doc];
    if (doc?.party !== partyId || !quoteHolds(line, doc, q)) continue;
    const others = sideDocs(state, line).filter((d) => d.party !== partyId);
    const only = sharedWords(q.line, q.book).filter((w) => !others.some((d) => words(docText(state, d)).some((x) => sameWord(x, w))));
    if (only.length) return { ok: true, how: 'quote', detail: `"${only[0]}" stands in the bank text and, on the book side, only on ${party.name}'s documents.` };
  }
  return { ok: false, detail: `Nothing in "${line.payer}" can be tied to ${party.name}.` };
}

const docText = (state, d) => [d.number, d.partyName, d.contact, d.desc].filter(Boolean).join(' | ');
const inside = (hay, needle) => needle && fold(hay).replace(/\s+/g, ' ').includes(fold(needle).replace(/\s+/g, ' ').trim());
export const quoteHolds = (line, doc, q) => Boolean(inside(line.text, q.line) && [doc.number, doc.partyName, doc.contact, doc.desc].some((f) => inside(f, q.book)));

/** Parties that could be behind this line, including weak candidates, for the search for rivals. */
function possibleParties(state, line, docs, quotes) {
  const set = new Set(docs.map((d) => d.party));
  for (const p of Object.values(state.parties)) {
    if (p.side !== direction(line) || set.has(p.id)) continue;
    if (nameScore(line.payer, p.name) >= NAME_OK) set.add(p.id);
    else {
      const own = sideDocs(state, line).filter((d) => d.party === p.id);
      if (linkParty(state, line, p.id, quotes.filter((q) => state.docs[q.doc]?.party === p.id), own).ok) set.add(p.id);
    }
  }
  return set;
}

/** Brute force over small sets of documents paid in full. Deliberately simple, so it can be trusted. */
export function rivals(state, line, pool, { payout = false, limit = 4 } = {}) {
  const target = cents(Math.abs(line.amount));
  const policy = state.run.book.policy;
  const items = pool.map((d) => {
    const rate = rateFor(state, d.ccy, line.date);
    if (rate === null || d.open <= 0) return null;
    const full = cents(convert(d.open, rate)) * (d.kind === 'credit' ? -1n : 1n);
    const cut = payout ? cents(processorFee(state, d)) : d.open === d.amount && d.kind !== 'credit' && d.ccy === state.run.book.base ? cents(termsDiscount(d, line.date)) : 0n;
    return { d, full, cut };
  }).filter(Boolean);
  const flats = [0n];
  if (!payout) {
    if (policy.wireFee) flats.push(cents(policy.wireFee));
    for (const a of amountsIn(line.text)) flats.push(cents(a));
  }
  const found = [];
  const walk = (from, picked, total, cut) => {
    if (picked.length) {
      const options = payout ? [total - cut] : cut > 0n ? [total, total - cut] : [total];
      for (const o of options) for (const f of flats) {
        if (o - f !== target) continue;
        if (f === cents(policy.wireFee ?? 0) && f > 0n && !wireAllowed(state, line, picked.map((x) => x.d))) continue;
        found.push(picked.map((x) => x.d.id));
      }
    }
    if (picked.length === limit) return;
    for (let i = from; i < items.length; i += 1) walk(i + 1, [...picked, items[i]], total + items[i].full, cut + items[i].cut);
  };
  walk(0, [], 0n, 0n);
  const seen = new Set();
  return found.map((ids) => ids.sort()).filter((ids) => !seen.has(ids.join()) && seen.add(ids.join()));
}

const percent = (text, amount) => new RegExp(`\\b${amount / 100} ?%`).test(text);

const wireAllowed = (state, line, docs) => docs.some((d) => d.ccy !== state.run.book.base) || /\b(FEE|CHARGES?|CHGS?|SHA|COST|LESS|MINUS|DEDUCT\w*|NET OF)\b/.test(fold(line.text));

/** @returns {{ok:boolean, checks:Array, reason?:string, detail?:string, more?:object, sums:object}} */
export function verify(state, p) {
  const checks = [];
  const pass = (name, detail) => { checks.push({ name, ok: true, detail }); return true; };
  const line = state.lines[p.line];
  const base = state.run?.book.base;
  let sums = null;
  const no = (name, reason, detail, more = {}) => { checks.push({ name, ok: false, detail }); return { ok: false, checks, reason, detail, more, sums }; };

  // 1. Everything named exists and is free.
  if (!line) return no('exists', 'unknown', `There is no bank line ${p.line}.`);
  if (line.status === 'joined' || line.status === 'held') return no('exists', 'taken', `${line.id} is already ${line.status}.`);
  if (p.charge) {
    const rule = state.run.book.policy.charges.find((c) => new RegExp(`\\b(${c.match})\\b`).test(fold(line.text)));
    if (!rule || p.book?.length) return no('policy', 'no_rule', 'No rule in the policy file covers this charge.');
    if (line.amount > 0 && rule.direction !== 'in') return no('policy', 'no_rule', `"${rule.name}" is a cost, but this line is money in.`);
    pass('policy', `The policy file books "${rule.match.split('|')[0].toLowerCase()}" lines to ${rule.name}.`);
    pass('sum', `${line.id} is used in full.`);
    return { ok: true, checks, sums: { bank: Math.abs(line.amount), book: Math.abs(line.amount), adjust: 0, terms: [] }, how: 'policy', account: rule.name };
  }
  const book = Array.isArray(p.book) ? p.book : [];
  const docs = book.map((b) => state.docs[b.doc]);
  if (!docs.length || docs.some((d) => !d)) return no('exists', 'unknown', 'The proposal names a document that is not in the book.');
  if (new Set(book.map((b) => b.doc)).size !== book.length) return no('exists', 'twice', 'The same document is used twice.');
  const held = docs.find((d) => d.held);
  if (held) return no('exists', 'held', `${held.number} is on hold as a repeat.`);
  const wrong = docs.find((d) => d.side !== direction(line));
  if (wrong) return no('exists', 'direction', `${line.id} is money ${direction(line)}, but ${wrong.number} runs the other way.`);
  pass('exists', `${line.id} and ${docs.map((d) => d.number).join(', ')} are open.`);

  // 2. No document is used beyond what is still open on it.
  for (const [i, b] of book.entries()) {
    if (!Number.isSafeInteger(b.apply) || b.apply <= 0) return no('open', 'amount', `The amount for ${docs[i].number} is not a positive number of cents.`);
    if (b.apply > docs[i].open) return no('open', 'over', `Only part of that is still open on ${docs[i].number}.`, { doc: docs[i].id, open: docs[i].open, apply: b.apply });
  }
  pass('open', 'No document is used beyond its open balance.');

  // 3. The two halves add up to the cent.
  let total = 0n;
  const terms = [];
  for (const [i, b] of book.entries()) {
    const rate = rateFor(state, docs[i].ccy, line.date);
    if (rate === null) return no('sum', 'no_rate', `The rate table has no ${docs[i].ccy} rate for ${line.date}.`);
    const inBase = convert(b.apply, rate);
    total += cents(signed(docs[i], inBase));
    terms.push({ doc: docs[i].id, number: docs[i].number, apply: b.apply, ccy: docs[i].ccy, rate: rate === '1' ? undefined : rate, base: signed(docs[i], inBase) });
  }
  let less = 0n;
  const adjust = Array.isArray(p.adjust) ? p.adjust : [];
  for (const a of adjust) {
    if (!Number.isSafeInteger(a.amount) || a.amount <= 0) return no('sum', 'amount', 'A fee or discount must be a positive number of cents.');
    less += cents(a.amount);
  }
  const bank = cents(Math.abs(line.amount));
  const gap = bank - (total - less);
  sums = { bank: Number(bank), book: Number(total), adjust: Number(less), terms, adjustments: adjust, gap: Number(gap), base };
  if (gap !== 0n) return no('sum', 'gap', `The halves differ by ${Number(gap) / 100} ${base}.`, { gap: Number(gap) });
  pass('sum', 'Both halves are equal to the cent.');

  // 4. A fee or a discount must have a written source.
  const payout = adjust.some((a) => a.type === 'processor');
  for (const a of adjust) {
    if (p.person) { pass('source', 'A person confirmed this difference.'); break; }
    if (a.type === 'processor') {
      const want = docs.reduce((t, d) => t + processorFee(state, d), 0);
      if (!isPayout(state, line) || docs.some((d) => d.method !== 'card') || want !== a.amount || direction(line) !== 'in') return no('source', 'fee', 'The processor fee does not follow the tariff in the policy file.');
      pass('source', `Processor fee recomputed per invoice from the tariff.`);
    } else if (a.type === 'wire') {
      if (a.amount !== state.run.book.policy.wireFee || !wireAllowed(state, line, docs)) return no('source', 'fee', 'That is not the wire fee in the policy file, or this is not a wire.');
      pass('source', 'The wire fee equals the tariff in the policy file.');
    } else if (a.type === 'stated') {
      if (!amountsIn(line.text).includes(a.amount) || !/\b(FEE|CHARGES?|CHGS?|LESS|MINUS|DEDUCT\w*|NET OF|COST)\b/.test(fold(line.text))) return no('source', 'fee', 'The bank text does not state this deduction.');
      pass('source', 'The deduction is written in the bank text.');
    } else if (a.type === 'discount') {
      const allowed = docs.reduce((t, d, i) => t + (book[i].apply === d.amount ? termsDiscount(d, line.date) : 0), 0);
      if (allowed !== a.amount || allowed === 0) return no('source', 'discount', 'The invoice terms do not give this discount on this date.');
      pass('source', 'The discount follows the invoice terms on the payment date.');
    } else return no('source', 'fee', `Unknown adjustment "${a.type}".`);
  }

  // 5. Dates make sense.
  const odd = docs.find((d) => days(d.date, line.date) < -10 || days(d.date, line.date) > 150);
  if (odd) return no('dates', 'dates', `${odd.number} is dated ${odd.date}, too far from ${line.date}.`);
  pass('dates', 'Payment and document dates are close enough.');

  // 6. Somebody paid whom?
  const quotes = (Array.isArray(p.quotes) ? p.quotes : []).filter((q) => state.docs[q.doc] && quoteHolds(line, state.docs[q.doc], q));
  const seen = findDocs(line.text, sideDocs(state, line));
  // A bare number counts too once it matches a document of the party in question.
  const refs = [...seen.strong, ...seen.weak.filter((d) => docs.some((x) => x.party === d.party))];
  let how = 'person';
  if (p.person) pass('who', 'A person confirmed who is behind this line.');
  else if (payout) { how = 'processor'; pass('who', `The payer is the card processor, and every invoice is marked as paid by card.`); } else {
    const partiesHere = [...new Set(docs.map((d) => d.party))];
    if (partiesHere.length > 1) return no('who', 'mixed', 'One payment is spread over different parties.');
    const link = linkParty(state, line, partiesHere[0], quotes, docs);
    if (!link.ok) return no('who', link.clash ? 'clash' : 'who', link.detail, { party: partiesHere[0], clash: link.clash });
    how = link.how;
    pass('who', link.detail);
  }

  // 7. A part payment needs words that say so.
  const partial = book.map((b, i) => ({ b, d: docs[i] })).filter(({ b, d }) => b.apply < d.open);
  if (partial.length && !p.person) {
    const written = amountsIn(line.text);
    const said = PART_WORDS.test(fold(line.text));
    const loose = partial.find(({ b, d }) => !written.includes(b.apply) && !(said && (refs.includes(d) || partial.length === 1)));
    const spare = said || refs.length ? written.find((a) => a >= 1000 && a !== Number(bank) && !book.some((b) => b.apply === a) && !adjust.some((x) => x.amount === a) && !percent(line.text, a)) : undefined;
    if (spare) return no('part', 'unused_amount', `The bank text also states ${spare / 100}, which this proposal does not use.`, { amount: spare });
    if (loose) return no('part', 'short', `${loose.d.number} stays open and the bank text does not say why.`, { doc: loose.d.id, short: loose.d.open - loose.b.apply });
    pass('part', 'The bank text says this is a part payment.');
  }

  // 8. No other explanation fits as well.
  if (p.person) pass('only', 'Chosen by a person.');
  else {
    const mine = new Set(book.map((b) => b.doc));
    const named = !payout && refs.length > 0 && refs.every((d) => mine.has(d.id)) && book.every((b) => refs.some((d) => d.id === b.doc));
    const unused = refs.filter((d) => !mine.has(d.id) && d.open > 0);
    if (!payout && unused.length) return no('only', 'unused', `The bank text also names ${unused.map((d) => d.number).join(', ')}.`, { docs: unused.map((d) => d.id) });
    if (named) pass('only', 'The bank text names exactly these documents.');
    else {
      const pool = sideDocs(state, line).filter((d) => d.open > 0 && days(d.date, line.date) >= -10 && days(d.date, line.date) <= 150);
      const names = payout ? null : possibleParties(state, line, docs, quotes);
      const near = payout ? pool.filter((d) => d.method === 'card') : pool.filter((d) => names.has(d.party));
      const others = rivals(state, line, near.slice(0, 22), { payout, limit: payout ? 5 : 4 });
      if (partial.length) {
        for (const d of near) {
          const rate = rateFor(state, d.ccy, line.date);
          if (rate !== null && d.kind !== 'credit' && convert(d.open, rate) > Math.abs(line.amount)) others.push([d.id]);
        }
      }
      const key = [...mine].sort().join();
      const live = others.filter((ids) => ids.join() !== key && !ruledOut(state, line, mine, ids, quotes));
      if (live.length) return no('only', 'ambiguous', `${live.length === 1 ? 'Another explanation fits' : `${live.length} other explanations fit`} to the cent.`, { rivals: live.slice(0, 5), mine: [...mine] });
      pass('only', others.length > 1 ? 'Other sums fit, but the quoted words rule them out.' : `No other set of ${near.length} open documents gives this sum.`);
    }
  }

  // 9. Supplier bills must stay inside their purchase order.
  for (const d of docs.filter((x) => x.kind === 'bill')) {
    if (p.person?.approve) { pass('order', 'A person approved the bill against its order.'); continue; }
    if (!d.po) return no('order', 'no_po', `${d.number} names no purchase order.`, { doc: d.id });
    const po = state.run.book.orders.find((o) => findDocs(`# ${d.po.replace(/^\D+/, '')}`, [o]).strong.length);
    if (!po) return no('order', 'no_po', `${d.number} names ${d.po}, which is not on file.`, { doc: d.id });
    if (nameScore(po.partyName, d.partyName) < NAME_OK) return no('order', 'po_party', `${po.number} was placed with ${po.partyName}, not ${d.partyName}.`, { doc: d.id });
    const billed = state.docOrder.map((id) => state.docs[id]).filter((x) => x.kind === 'bill' && !x.held && numberKey(x.po) === numberKey(d.po) && x.date <= d.date).reduce((t, x) => t + cents(x.amount), 0n);
    const over = billed - cents(po.amount);
    if (over > 0n) return no('order', 'over_po', `Bills on ${po.number} exceed the order.`, { doc: d.id, over: Number(over), po: po.number });
    pass('order', `${d.number} is within ${po.number}.`);
  }
  return { ok: true, checks, sums, how };
}

/** A quoted word rules a rival out when it stands on our document but on none of the rival's own. */
function ruledOut(state, line, mine, ids, quotes) {
  const theirs = ids.filter((id) => !mine.has(id));
  if (!theirs.length) return false;
  return quotes.some((q) => mine.has(q.doc) && !ids.includes(q.doc)
    && sharedWords(q.line, q.book).some((w) => !theirs.some((id) => words(docText(state, state.docs[id])).some((x) => !isGeneric(x) && sameWord(x, w)))));
}

/** What an accepted proof lets the crew remember. Nothing is ever learned from a refused proposal. */
export function lesson(state, p, how) {
  if (!['number', 'quote', 'person'].includes(how) || p.charge || !p.book?.length) return null;
  const line = state.lines[p.line];
  const party = state.docs[p.book[0].doc].party;
  const key = payerKey(line.payer);
  if (!key || nameScore(line.payer, state.parties[party].name) >= NAME_OK) return null;
  if (state.aliases.some((a) => a.key === key && a.party === party)) return null;
  return { key, party, line: line.id };
}
