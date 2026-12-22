// The panel beside the ledger: open questions, or the proof of the line that is selected.

import { h, put } from './dom.js';
import { money } from '../core/money.js';
import { pair } from './slips.js';
import { isBad } from './describe.js';

const CHECKS = { exists: 'Open', policy: 'Policy', open: 'Balance', sum: 'Sum', source: 'Fee', dates: 'Dates', who: 'Payer', part: 'Part', only: 'Only', order: 'Order' };
const BY = { numbers: 'a matcher, from the number in the text', sums: 'a matcher, from the payer and the sum', amount: 'a matcher, from the amount alone', policy: 'a matcher, from the policy file', investigator: 'the investigator, a language model', person: 'you' };

export class Side {
  constructor(root, { onAnswer, onPick, onClose }) { Object.assign(this, { root, onAnswer, onPick, onClose }); }

  show(state, selected, { live }) {
    const top = this.shown === (selected ?? '') ? this.root.scrollTop : 0;
    this.shown = selected ?? '';
    put(this.root, selected ? this.detail(state, selected, live) : this.queue(state, live));
    this.root.scrollTop = top;
  }

  queue(s, live) {
    const all = Object.values(s.questions).sort((a, b) => a.n - b.n);
    const open = all.filter((q) => !q.settled);
    const done = all.length - open.length;
    if (!all.length) {
      return [h('h2', {}, 'Questions for you'), h('p', { class: 'quiet' }, s.closed ? 'Nothing is left to ask.' : 'None so far. What the crew cannot prove will be asked here, one question per line.')];
    }
    return [h('h2', {}, open.length ? `${open.length} question${open.length > 1 ? 's' : ''} for you` : 'All questions answered'),
      done ? h('p', { class: 'quiet' }, `${done} settled.`) : null,
      h('ul', { class: 'queue' }, open.map((q) => this.question(q, s, live)))];
  }

  question(q, s, live, solo = false) {
    return h('li', { class: 'question' },
      solo ? null : h('button', { type: 'button', class: 'link', onclick: () => this.onPick(q.about) }, `Show ${s.docs[q.about]?.number ?? q.about}`),
      h('p', {}, q.text),
      live ? h('div', { class: 'answers' }, q.options.map((o, i) => h('button', { type: 'button', onclick: () => this.onAnswer(q.about, i) }, o.label)))
        : h('p', { class: 'quiet' }, 'You can answer at the end of the run.'));
  }

  detail(s, id, live) {
    const back = h('button', { type: 'button', class: 'link back', onclick: this.onClose }, 'Back to questions');
    if (s.docs[id]) return [back, ...this.document(s, id, live)];
    const l = s.lines[id];
    const p = s.proofs[id];
    const q = s.questions[id];
    const head = [h('h2', {}, `${money(l.amount, l.ccy)}`), h('p', { class: 'sub' }, `${l.id}, ${l.date}. ${l.text}`)];
    const note = this.note ? h('p', { class: 'warn', role: 'alert' }, this.note) : null;
    if (p) return [back, ...head, note, ...this.proof(s, l, p.proposal, { ok: true, ...p.proof })];
    const last = s.refused[id]?.at(-1);
    return [back, ...head, note, q && !q.settled ? h('ul', { class: 'queue' }, this.question(q, s, live, true)) : null,
      q?.settled ? h('p', {}, `Your answer: ${q.answer}.`) : null,
      last ? h('h3', {}, 'Last attempt, refused') : h('p', { class: 'quiet' }, l.status === 'open' ? 'Nobody has made a proposal for this line yet.' : 'No proposal was made for this line.'),
      last ? this.proof(s, l, last.proposal, last.verdict) : null];
  }

  proof(s, l, p, v) {
    const sums = v.sums;
    const right = sums ? sums.book - sums.adjust : null;
    const rows = p.charge ? [h('tr', {}, h('td', {}, v.account ?? p.charge), h('td', {}, money(Math.abs(l.amount))))] : (sums?.terms ?? []).map((t) => h('tr', {},
      h('td', {}, h('button', { type: 'button', class: 'link', onclick: () => this.onPick(t.doc) }, t.number), ` ${s.docs[t.doc].partyName}`,
        t.rate ? h('small', {}, `${money(t.apply, t.ccy)} at ${t.rate}`) : null,
        t.apply < s.docs[t.doc].amount ? h('small', {}, `part of ${money(s.docs[t.doc].amount, t.ccy)}`) : null),
      h('td', {}, money(t.base))));
    for (const a of sums?.adjustments ?? []) rows.push(h('tr', {}, h('td', {}, { wire: 'Wire fee', processor: 'Card processor fee', stated: 'Fee written in the memo', discount: 'Early payment discount', confirmed: 'Fee you confirmed' }[a.type] ?? a.type), h('td', {}, money(-a.amount))));
    const quotes = (p.quotes ?? []).slice(0, 1);
    return [
      sums ? h('figure', { class: 'cutting' }, pair(sums.bank, right),
        h('figcaption', {}, h('span', {}, `Bank ${money(sums.bank)}`), h('span', {}, `Book ${money(right)}`))) : null,
      rows.length ? h('table', { class: 'terms' }, h('tbody', {}, rows, rows.length > 1 ? h('tr', { class: 'total' }, h('td', {}, 'Total'), h('td', {}, money(right))) : null)) : null,
      quotes.length ? h('p', { class: 'quotes' }, 'The model pointed at ', h('q', {}, quotes[0].line), ' in the bank text and ', h('q', {}, quotes[0].book), ' in the book.') : null,
      h('ol', { class: 'checks' }, v.checks.map((c) => h('li', { class: c.ok ? 'ok' : 'no' }, h('b', {}, CHECKS[c.name] ?? c.name), h('span', {}, c.detail), h('i', {}, c.ok ? 'holds' : 'fails')))),
      h('p', { class: 'quiet' }, `Proposed by ${BY[p.by] ?? p.by}. ${v.ok ? 'Recomputed by the verifier.' : 'Refused by the verifier.'}`),
    ];
  }

  document(s, id, live) {
    const d = s.docs[id];
    const q = s.questions[id];
    return [h('h2', {}, money(d.amount, d.ccy)),
      h('p', { class: 'sub' }, `${d.number}, ${d.partyName}, ${d.date}`),
      h('dl', { class: 'facts' }, [['For', d.desc], ['Contact', d.contact], ['Terms', d.terms], ['Order', d.po], ['Still open', d.held ? 'on hold' : money(d.open, d.ccy)]].filter(([, v]) => v).map(([k, v]) => [h('dt', {}, k), h('dd', {}, v)])),
      q && !q.settled ? h('ul', { class: 'queue' }, this.question(q, s, live, true)) : null,
      d.uses.length ? h('ul', { class: 'uses' }, d.uses.map((u) => h('li', {}, h('button', { type: 'button', class: 'link', onclick: () => this.onPick(u.line) }, `${money(u.apply, d.ccy)} from ${u.line}`), ` ${s.lines[u.line].text}`))) : h('p', { class: 'quiet' }, d.held ? '' : 'No bank line has been joined to this document.')];
  }
}

export { isBad };
