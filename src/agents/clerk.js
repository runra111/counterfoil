// The clerk turns what could not be proved into one precise question per line, with answers that can be booked.
// Questions are written by code from the verifier's findings, so every number in them is right.

import { money } from '../core/money.js';
import { findDocs, nameScore } from '../core/names.js';
import { rateFor } from './verifier.js';
import { convert } from '../core/money.js';

const RANK = ['over_po', 'no_po', 'po_party', 'short', 'ambiguous', 'clash', 'who', 'unused', 'no_rate', 'dates', 'mixed', 'unused_amount', 'fee', 'discount', 'gap'];
const leave = (label = 'Leave it open') => ({ label, leave: true });

export function questionFor(state, line) {
  const base = state.run.book.base;
  const amount = money(Math.abs(line.amount), line.ccy);
  const num = (id) => state.docs[id].number;
  const list = (ids) => ids.map(num).join(' + ');
  const who = (id) => state.docs[id].partyName;
  const q = (kind, text, options) => ({ about: line.id, kind, text, options });

  // Paid twice: the text or the payer points at a document that is already settled by another line.
  const settled = state.docOrder.map((id) => state.docs[id]).filter((d) => d.side === (line.amount > 0 ? 'in' : 'out') && d.open === 0 && d.uses.length);
  const again = [...findDocs(line.text, settled).strong, ...settled.filter((d) => d.amount === Math.abs(line.amount) && nameScore(line.payer, d.partyName) >= 0.6)][0];

  const refused = (state.refused[line.id] ?? []).filter((r) => RANK.includes(r.verdict.reason))
    .sort((a, b) => RANK.indexOf(a.verdict.reason) - RANK.indexOf(b.verdict.reason));
  const r = refused[0];
  if (again && (!r || !['short', 'over_po'].includes(r.verdict.reason))) {
    return q('paid_twice', `${again.number} was already settled by ${again.uses.map((u) => u.line).join(', ')}. Did ${again.partyName} pay ${amount} twice?`,
      [leave('Yes, keep it as a credit to return'), leave('No, I will look for the document')]);
  }
  if (!r) return q('no_document', `No open document explains ${amount} ${line.amount > 0 ? 'from' : 'to'} "${line.payer}". What is it for?`, [leave('Park it until the document arrives'), leave('It is not business money')]);

  const { proposal: p, verdict: v } = r;
  const ids = (p.book ?? []).map((b) => b.doc);
  const yes = (label, extra = {}) => ({ label, proposal: { line: line.id, by: 'person', book: p.book, adjust: p.adjust ?? [], person: true, ...extra } });
  switch (v.reason) {
    case 'over_po': return q('over_order', `Bills on ${v.more.po} are ${money(v.more.over, base)} above the order. ${num(v.more.doc)} from ${who(v.more.doc)} takes it over. Do you approve?`, [yes('Approve the bill', { person: { approve: true } }), leave('Hold it and ask the supplier')]);
    case 'no_po':
    case 'po_party': return q('no_order', `${v.detail} Approve ${amount} to ${who(v.more.doc)} without it?`, [yes('Approve without an order', { person: { approve: true } }), leave('Hold it')]);
    case 'short': {
      const d = state.docs[v.more.doc];
      const rest = p.book.filter((b) => b.doc !== d.id);
      return q('short', `${d.partyName} paid ${amount}, which leaves ${money(v.more.short, d.ccy)} open on ${d.number}. Is that a fee, or do they still owe it?`, [
        yes(`Fee: close ${d.number} and book ${money(v.more.short, d.ccy)} as a cost`, { book: [...rest, { doc: d.id, apply: d.open }], adjust: [...(p.adjust ?? []), { type: 'confirmed', amount: v.more.short }] }),
        yes(`Still owed: keep ${money(v.more.short, d.ccy)} open`),
      ]);
    }
    case 'ambiguous': {
      const all = [v.more.mine, ...v.more.rivals].slice(0, 4);
      const single = p.book.length === 1 && p.book[0].apply < state.docs[p.book[0].doc].open;
      const usable = all.map((set) => ({ set, value: set.reduce((t, id) => { const d = state.docs[id]; const rate = rateFor(state, d.ccy, line.date) ?? '1'; return t + convert(d.open, rate) * (d.kind === 'credit' ? -1 : 1); }, 0) }));
      const options = usable.map(({ set, value }, i) => {
        if (i === 0) return yes(`${list(set)}, ${state.docs[set[0]].desc || state.docs[set[0]].date}`);
        if (value === Math.abs(line.amount)) return yes(`${list(set)}, ${state.docs[set[0]].desc || state.docs[set[0]].date}`, { book: set.map((id) => ({ doc: id, apply: state.docs[id].open })), adjust: [] });
        if (set.length === 1 && single && value > Math.abs(line.amount) && state.docs[set[0]].ccy === base) return yes(`${list(set)}, as a part payment`, { book: [{ doc: set[0], apply: Math.abs(line.amount) }], adjust: [] });
        return null;
      }).filter(Boolean);
      return q('ambiguous', `${amount} from ${who(p.book[0].doc)} fits ${all.map(list).join(' or ')} equally well. Which one did they mean?`.replace(line.amount < 0 ? ' from ' : '\u0000', ' to '), [...options, leave('Ask them first')]);
    }
    case 'clash':
    case 'who': return q('who', `${amount} is exactly ${list(ids)} for ${who(ids[0])}, but the bank shows "${line.payer}". Is that the same party?`, [yes(`Yes, "${line.payer}" pays for ${who(ids[0])}`), leave('No, or not sure')]);
    case 'unused': return q('mentions', `The sum fits ${list(ids)}, but the bank text names ${list(v.more.docs)}. Which is right?`, [yes(`${list(ids)}, by amount`), leave('Ask them first')]);
    default: return q('unproven', `${amount} ${line.amount > 0 ? 'from' : 'to'} "${line.payer}" could not be proved. Best attempt: ${list(ids)}. ${v.detail}`, [leave('I will look at it')]);
  }
}

export function questionForRepeat(state, r) {
  const line = state.lines[r.item];
  const doc = state.docs[r.item];
  const first = state.docs[r.same];
  const text = line
    ? `${r.item} repeats ${r.same}: ${r.why}. ${state.run.book.drift ? `The statement is off its closing balance by ${money(state.run.book.drift, state.run.book.base)}, which is what a double export would do. ` : ''}Is it one payment exported twice?`
    : `${doc.number} for ${doc.partyName} is entered twice with the same total, ${money(doc.amount, doc.ccy)} (rows ${first.row} and ${doc.row}). Keep one?`;
  return { about: r.item, kind: 'repeat', text, options: [leave('Yes, ignore the second one'), { label: 'No, both are real', release: true }] };
}
