// The cut edge. Old deeds were written twice on one sheet and cut apart along a jagged line, so that
// only true halves would fit. Here the line is the amount: one tooth per digit, as long as the digit.
// The book side gets the complement, so the two edges close without a gap only when the amounts are equal.

import { h } from './dom.js';
import { money } from '../core/money.js';

export const digitsOf = (amount, n) => String(Math.abs(amount)).padStart(n, '0').slice(-n).split('').map(Number);
export const width = (amounts) => Math.max(5, ...amounts.map((a) => String(Math.abs(a)).length));

/** Path of the cut from top to bottom. `side` 'bank' grows right with the digit, 'book' shares the same line. */
export function cut(amount, n, { x = 0, top = 0, height, unit }) {
  const tooth = height / n;
  return digitsOf(amount, n).map((d, i) => `${i ? 'L' : 'M'}${(x + d * unit).toFixed(2)} ${(top + i * tooth).toFixed(2)}V${(top + (i + 1) * tooth).toFixed(2)}`).join('');
}

/** Small edge at the inner end of a row. */
export function rowEdge(amount, n, side) {
  const H = 18;
  const unit = 2;
  const W = 9 * unit + 2;
  const line = cut(amount, n, { height: H, unit, x: side === 'bank' ? 0 : 2 });
  const body = side === 'bank' ? `${line}H0V0Z` : `${line}H${W}V0Z`;
  return h('svg', { class: 'edge', width: W, height: H, viewBox: `0 0 ${W} ${H}`, 'aria-hidden': 'true' }, h('path', { d: body }));
}

/**
 * The large pair in the proof panel. Equal amounts close; for unequal amounts the space between
 * the two lines is exactly the difference, digit by digit, and it is filled in.
 */
export function pair(bank, book, { closed = true, w = 380, ht = 168 } = {}) {
  const n = Math.max(6, String(Math.max(bank, book)).length);
  const unit = 7.5;
  const mid = w / 2 - 4.5 * unit;
  const a = cut(bank, n, { x: mid, height: ht, unit });
  const b = cut(book, n, { x: mid, height: ht, unit });
  const same = bank === book;
  const tooth = ht / n;
  const da = digitsOf(bank, n);
  const db = digitsOf(book, n);
  const gaps = same ? [] : da.map((d, i) => (d === db[i] ? null : h('rect', { class: 'gap', x: mid + Math.min(d, db[i]) * unit, y: i * tooth, width: Math.abs(d - db[i]) * unit, height: tooth })));
  const label = same ? `Both edges are cut from ${money(bank)} and close.` : `The edges are cut from ${money(bank)} and ${money(book)} and do not close.`;
  return h('svg', { class: `pair ${same ? 'fits' : 'open'} ${closed ? 'closed' : ''}`, viewBox: `-14 0 ${w + 28} ${ht}`, role: 'img', 'aria-label': label },
    h('g', { class: 'half bank' }, h('path', { d: `${a}H0V0Z` }), da.map((d, i) => h('text', { x: mid - 9, y: (i + 0.5) * tooth + 5, 'text-anchor': 'end' }, d))),
    h('g', { class: 'half book' }, h('path', { d: `${b}H${w}V0Z` }), db.map((d, i) => h('text', { x: mid + 9 * unit + 9, y: (i + 0.5) * tooth + 5 }, d))), gaps);
}
