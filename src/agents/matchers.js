// Matchers are fast and need no model. Each looks at one bank line and proposes at most one explanation.
// They are allowed to be wrong: a proposal has no effect until the verifier has recomputed it.

import { convert, money } from '../core/money.js';
import { findDocs, fold, words, sameWord, sharedWords, nameScore } from '../core/names.js';
import { rateFor, amountsIn, termsDiscount, processorFee, linkParty } from './verifier.js';

const side = (line) => (line.amount > 0 ? 'in' : 'out');
export const openDocs = (state, line) => state.docOrder.map((id) => state.docs[id])
  .filter((d) => d.side === side(line) && !d.held && d.open > 0);
const paidNumbers = (state, line) => state.docOrder.map((id) => state.docs[id]).filter((d) => d.side === side(line) && d.open === 0);

const baseOf = (state, line, d, amount = d.open) => {
  const rate = rateFor(state, d.ccy, line.date);
  return rate === null ? null : convert(amount, rate) * (d.kind === 'credit' ? -1 : 1);
};

const FEE_WORDS = /\b(FEE|CHARGES?|CHGS?|LESS|MINUS|DEDUCT\w*|NET OF|COST)\b/;

/** Known reasons why a payment can be smaller than the documents it settles. */
export function reductions(state, line, docs) {
  const policy = state.run.book.policy;
  const out = [];
  const wire = docs.some((d) => d.ccy !== state.run.book.base) || FEE_WORDS.test(fold(line.text));
  if (line.amount > 0 && policy.wireFee && wire) out.push({ type: 'wire', amount: policy.wireFee });
  if (FEE_WORDS.test(fold(line.text))) for (const a of amountsIn(line.text)) out.push({ type: 'stated', amount: a });
  const discount = docs.reduce((t, d) => t + (d.open === d.amount ? termsDiscount(d, line.date) : 0), 0);
  if (discount) out.push({ type: 'discount', amount: discount });
  return out;
}

const whole = (docs) => docs.map((d) => ({ doc: d.id, apply: d.open }));

/** Sets of whole documents that give the bank amount exactly. Sorted search with pruning. */
export function findSums(state, line, pool, { payout = false, max = payout ? 5 : 4 } = {}) {
  const target = Math.abs(line.amount);
  const items = pool.map((d) => {
    const v = baseOf(state, line, d);
    return v === null ? null : { d, v: payout ? v - processorFee(state, d) : v };
  }).filter(Boolean).sort((a, b) => b.v - a.v);
  const minus = items.filter((x) => x.v < 0).reduce((t, x) => t + x.v, 0);
  const slack = payout ? 0 : Math.max(state.run.book.policy.wireFee ?? 0, ...amountsIn(line.text).filter((a) => a < target), ...items.map((x) => termsDiscount(x.d, line.date)), 0) * 3;
  const found = [];
  const walk = (i, picked, total) => {
    if (picked.length) {
      const docs = picked.map((x) => x.d);
      if (total === target) found.push({ docs, adjust: payout ? [{ type: 'processor', amount: docs.reduce((t, d) => t + processorFee(state, d), 0) }] : [] });
      else if (!payout) for (const r of reductions(state, line, docs)) if (total - r.amount === target) found.push({ docs, adjust: [r] });
    }
    if (picked.length === max || found.length > 12) return;
    for (let k = i; k < items.length; k += 1) {
      if (total + items[k].v + minus > target + slack) continue;
      walk(k + 1, [...picked, items[k]], total + items[k].v);
    }
  };
  walk(0, [], 0);
  return found.sort((a, b) => a.docs.length - b.docs.length || a.adjust.length - b.adjust.length);
}

export const isPayoutLine = (state, line) => {
  const p = state.run.book.policy.processor;
  return Boolean(p) && line.amount > 0 && words(line.text).some((w) => sameWord(w, fold(p.name)));
};

const make = (line, by, book, adjust = [], extra = {}) => ({ line: line.id, by, book, adjust, ...extra });

/** Bank costs that never have a document. */
export function chargeMatcher(state, line) {
  const rule = state.run.book.policy.charges.find((c) => new RegExp(`\\b(${c.match})\\b`).test(fold(line.text)));
  return rule ? make(line, 'policy', [], [], { charge: rule.name }) : null;
}

/** Follows document numbers written in the bank text. */
export function numberMatcher(state, line) {
  const docs = findDocs(line.text, openDocs(state, line)).strong;
  if (!docs.length) return null;
  const values = docs.map((d) => baseOf(state, line, d));
  if (values.includes(null)) return null;
  const gap = values.reduce((a, b) => a + b, 0) - Math.abs(line.amount);
  if (gap === 0) return make(line, 'numbers', whole(docs));
  if (gap < 0) return null;
  const cut = reductions(state, line, docs).find((r) => r.amount === gap);
  if (cut) return make(line, 'numbers', whole(docs), [cut]);
  if (docs.length === 1 && docs[0].ccy === state.run.book.base) return make(line, 'numbers', [{ doc: docs[0].id, apply: Math.abs(line.amount) }]);
  return null;
}

/** Finds the payer by name, then looks for a set of that payer's documents with the right sum. */
export function sumMatcher(state, line) {
  const open = openDocs(state, line);
  if (isPayoutLine(state, line)) {
    const hit = findSums(state, line, open.filter((d) => d.method === 'card'), { payout: true })[0];
    return hit ? make(line, 'sums', whole(hit.docs), hit.adjust) : null;
  }
  for (const p of Object.values(state.parties)) {
    if (p.side !== side(line) || !linkParty(state, line, p.id).ok) continue;
    const hit = findSums(state, line, open.filter((d) => d.party === p.id))[0];
    if (hit) return make(line, 'sums', whole(hit.docs), hit.adjust);
  }
  return null;
}

/** Last resort: one document with the same amount. Usually refused, but it makes a precise question. */
export function amountMatcher(state, line) {
  if (isPayoutLine(state, line)) return null;
  const same = openDocs(state, line).filter((d) => d.kind !== 'credit' && baseOf(state, line, d) === Math.abs(line.amount));
  return same.length === 1 ? make(line, 'amount', whole(same)) : null;
}

export const MATCHERS = [chargeMatcher, numberMatcher, sumMatcher, amountMatcher];

/** The documents worth showing to the investigator, best first. */
export function shortlist(state, line, hint, max = 10) {
  const target = Math.abs(line.amount);
  const named = findDocs(line.text, openDocs(state, line));
  return openDocs(state, line).map((d) => {
    const v = Math.abs(baseOf(state, line, d) ?? 0);
    const s = (named.strong.includes(d) ? 9 : named.weak.includes(d) ? 2 : 0)
      + (hint?.party === d.party ? 6 : 0)
      + 6 * nameScore(line.text, d.partyName)
      + 3 * Math.min(2, sharedWords(line.text, `${d.contact} ${d.desc}`).length)
      + (v === target ? 3 : 0) + (v > target ? 0.5 : 0);
    return { d, s };
  }).sort((a, b) => b.s - a.s || a.d.date.localeCompare(b.d.date)).slice(0, max).map((x) => x.d);
}

export const describeDoc = (d) => `${d.id} ${d.number} ${money(d.open, d.ccy)}`;
export { paidNumbers };
