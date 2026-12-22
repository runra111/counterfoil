// Scores a finished ledger against the truth that was written down with the month.

import { sum } from '../core/money.js';

/** right: booked exactly as the truth. wrong: booked in any other way. left: given to a person. */
export function scoreLine(truth, got) {
  if (!got) return 'left';
  if (got.repeat) return truth.repeat ? 'right' : 'wrong';
  if (got.charge) return truth.charge ? 'right' : 'wrong';
  if (truth.none || truth.charge || truth.repeat) return 'wrong';
  const key = (list) => list.map((b) => `${b.doc}:${b.apply}`).sort().join();
  return key(truth.book) === key(got.book) && truth.adjust === got.adjust ? 'right' : 'wrong';
}

/** What the crew has booked by itself, before any person answers. */
export function ledgerOf(state) {
  const out = {};
  for (const id of state.lineOrder) {
    const p = state.proofs[id]?.proposal;
    if (state.lines[id].status === 'held') out[id] = { repeat: true };
    else if (p) out[id] = p.charge ? { charge: true } : { book: p.book, adjust: sum((p.adjust ?? []).map((a) => a.amount)) };
  }
  return out;
}

export function score(month, ledger) {
  const total = { lines: 0, right: 0, wrong: 0, left: 0, provable: 0, provableRight: 0, leftProvable: 0 };
  const kinds = {};
  const detail = {};
  for (const [id, t] of Object.entries(month.truth)) {
    const s = scoreLine(t, ledger[id]);
    detail[id] = s;
    total.lines += 1;
    total[s] += 1;
    if (t.provable) { total.provable += 1; if (s === 'right') total.provableRight += 1; if (s === 'left') total.leftProvable += 1; }
    const k = (kinds[t.kind] ??= { lines: 0, right: 0, wrong: 0, left: 0 });
    k.lines += 1;
    k[s] += 1;
  }
  return { total, kinds, detail };
}

export const addScores = (list) => {
  const total = {};
  const kinds = {};
  for (const s of list) {
    for (const [k, v] of Object.entries(s.total)) total[k] = (total[k] ?? 0) + v;
    for (const [k, v] of Object.entries(s.kinds)) { const t = (kinds[k] ??= { lines: 0, right: 0, wrong: 0, left: 0 }); for (const x of Object.keys(t)) t[x] += v[x]; }
  }
  return { total, kinds };
};
