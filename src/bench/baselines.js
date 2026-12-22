// What the crew is compared with. Both baselines book their answers directly, nobody checks them.

import { convert, parseAmount } from '../core/money.js';
import { findDocs, fold, nameScore } from '../core/names.js';
import { findRepeats } from '../core/intake.js';
import { soloRequest } from '../agents/prompts.js';
import { toProposal } from '../agents/investigator.js';
import { emptyState, apply } from '../core/log.js';

const start = (book) => {
  const s = apply(emptyState(), { n: 1, type: 'run.opened', data: structuredClone({ id: 'baseline', reader: 'baseline', book }) });
  return s;
};

const book1 = (s, line, out, book, adjust = 0) => {
  for (const b of book) s.docs[b.doc].open -= b.apply;
  s.lines[line.id].status = 'joined';
  out[line.id] = { book, adjust };
};

/**
 * Simple rule matching, as found in many bookkeeping tools: skip repeats, book known charges,
 * match by number and equal amount, then by equal amount with the best name, then the oldest.
 */
export function ruleMatch(book) {
  const s = start(book);
  const out = {};
  for (const r of findRepeats(book)) { if (s.lines[r.item]) { s.lines[r.item].status = 'held'; out[r.item] = { repeat: true }; } else s.docs[r.item].held = true; }
  for (const id of s.lineOrder) {
    const line = s.lines[id];
    if (line.status !== 'open') continue;
    if (book.policy.charges.some((c) => new RegExp(c.match).test(fold(line.text)))) { out[id] = { charge: true }; continue; }
    const side = line.amount > 0 ? 'in' : 'out';
    const open = Object.values(s.docs).filter((d) => d.side === side && !d.held && d.open > 0 && d.kind !== 'credit' && d.date <= line.date);
    const value = (d) => (d.ccy === book.base ? d.open : book.policy.rates[d.ccy]?.[line.date] ? convert(d.open, book.policy.rates[d.ccy][line.date]) : null);
    const same = open.filter((d) => value(d) === Math.abs(line.amount));
    const named = findDocs(line.text, same).strong;
    const hit = named[0] ?? [...same].sort((a, b) => nameScore(line.payer, b.partyName) - nameScore(line.payer, a.partyName) || a.date.localeCompare(b.date))[0];
    if (hit) book1(s, line, out, [{ doc: hit.id, apply: hit.open }]);
  }
  return out;
}

/** One agent, one question per line, all open documents in view. Its answer is booked as given. */
export async function soloMatch(book, gateway, { width = 1 } = {}) {
  const s = start(book);
  const out = {};
  const p = book.policy;
  const policyText = `Known costs: incoming wire fee ${p.wireFee / 100}, card processor ${p.processor.name} keeps ${p.processor.bp / 100}% plus ${p.processor.fixed / 100} per invoice, early payment discounts are in "terms". Exchange rates are applied for you.`;
  const failed = [];
  for (const r of findRepeats(book)) { if (s.lines[r.item]) { s.lines[r.item].status = 'held'; out[r.item] = { repeat: true }; } else s.docs[r.item].held = true; }
  const todo = s.lineOrder.filter((id) => s.lines[id].status === 'open');
  for (let i = 0; i < todo.length; i += width) {
    const batch = todo.slice(i, i + width).map((id) => s.lines[id]);
    const got = await Promise.all(batch.map((line) => {
      const side = line.amount > 0 ? 'in' : 'out';
      const open = Object.values(s.docs).filter((d) => d.side === side && !d.held && d.open > 0);
      const rate = (d) => (d.ccy === book.base ? d : { ...d, open: convert(d.open, p.rates[d.ccy][line.date]), ccy: 'EUR' });
      return gateway.ask(soloRequest(line, open.map(rate), policyText));
    }));
    got.forEach((g, k) => {
      const line = batch[k];
      if (!g.ok) { failed.push(line.id); return; }
      if (g.value.answer === 'leave') return;
      if (g.value.answer === 'bank_charge') { out[line.id] = { charge: true }; return; }
      const fee = parseAmount(g.value.fee) ?? 0;
      const { proposal } = toProposal(s, line, { docs: g.value.docs, less: 'none' }, 'solo');
      if (!proposal) return;
      const usable = proposal.book.filter((b) => b.apply > 0).map((b) => ({ ...b, apply: Math.min(b.apply, s.docs[b.doc].open) })).filter((b) => b.apply > 0);
      if (usable.length) book1(s, line, out, usable, Math.abs(fee));
    });
  }
  return { ledger: out, failed };
}
