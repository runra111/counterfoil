// The ledger: bank lines on the left, documents on the right, and a thread for every proof between them.

import { h, put, calm } from './dom.js';
import { money } from '../core/money.js';
import { rowEdge, width } from './slips.js';

const CHANNEL = /^(SEPA CREDIT|TRF|FPS|BGC|ONLINE TRANSFER|WIRE)\s+(?=\S)/; // how the money travelled, only shown in the detail
const NS = 'http://www.w3.org/2000/svg';

export class Board {
  constructor(root, { onPick }) {
    this.onPick = onPick;
    this.bank = h('ol', { class: 'col bank', 'aria-label': 'Bank lines' });
    this.docs = h('ol', { class: 'col book', 'aria-label': 'Invoices and bills' });
    this.loom = h('svg', { class: 'loom', 'aria-hidden': 'true' });
    this.root = root;
    this.sorted = false;
    this.selected = null;
    put(root, this.bank, this.loom, this.docs);
    new ResizeObserver(() => this.thread()).observe(root);
  }

  load(book) {
    this.book = book;
    const n = width([...book.lines.map((l) => l.amount), ...book.docs.map((d) => d.amount)]);
    this.rows = {};
    put(this.bank, book.lines.map((l) => {
      const b = h('button', { type: 'button', class: 'slip', 'data-id': l.id, title: l.text, onclick: () => this.onPick(l.id) },
        h('span', { class: 'when' }, l.date.slice(8)), h('span', { class: 'what' }, l.text.replace(CHANNEL, '')),
        h('span', { class: `sum ${l.amount < 0 ? 'out' : ''}` }, money(l.amount)));
      this.rows[l.id] = h('li', {}, b, rowEdge(l.amount, n, 'bank'));
      return this.rows[l.id];
    }));
    put(this.docs, book.docs.map((d) => {
      const b = h('button', { type: 'button', class: 'slip', 'data-id': d.id, onclick: () => this.onPick(d.id) },
        h('span', { class: 'sum' }, money(d.kind === 'credit' || d.side === 'out' ? -d.amount : d.amount)), h('span', { class: 'ccy' }, d.ccy === book.base ? '' : d.ccy),
        h('span', { class: 'what' }, d.partyName), h('span', { class: 'no' }, d.number));
      this.rows[d.id] = h('li', {}, rowEdge(d.amount, n, 'book'), b);
      return this.rows[d.id];
    }));
    this.order = null;
    this.moving = null; // an animation of the previous month stops here
    this.shift = 0;
  }

  /** Draws the state as it was after one event. `event` is that event, shown as work in progress. */
  show(state, event) {
    this.state = state;
    this.event = event;
    for (const id of state.lineOrder) {
      const l = state.lines[id];
      const q = state.questions[id];
      this.paint(id, l.status === 'joined' ? 'joined' : l.status === 'held' ? 'held' : l.status === 'asked' ? (q?.settled ? 'parked' : 'asked') : 'open');
    }
    for (const id of state.docOrder) {
      const d = state.docs[id];
      this.paint(id, d.held ? 'held' : d.open === 0 ? 'joined' : d.open < d.amount ? 'partly' : 'open');
    }
    this.sort();
    this.thread();
  }

  paint(id, cls) {
    const li = this.rows[id];
    if (li.className !== cls) li.className = cls;
    li.firstElementChild.toggleAttribute?.('aria-current', false);
    li.classList.toggle('picked', this.selected === id || this.related().has(id));
  }

  related() {
    const s = this.state;
    const id = this.selected;
    if (!s || !id) return new Set();
    if (s.lines[id]) return new Set([id, ...(s.proofs[id]?.proposal.book ?? []).map((b) => b.doc)]);
    return new Set([id, ...(s.docs[id]?.uses ?? []).map((u) => u.line)]);
  }

  /** Orders the documents next to the lines that use them, or leaves them as they stand in the file. */
  sort() {
    const s = this.state;
    const at = Object.fromEntries(s.lineOrder.map((id, i) => [id, i]));
    const want = this.sorted
      ? [...s.docOrder].sort((a, b) => (at[s.docs[a].uses[0]?.line] ?? 999) - (at[s.docs[b].uses[0]?.line] ?? 999) || s.docOrder.indexOf(a) - s.docOrder.indexOf(b))
      : s.docOrder;
    const key = want.join();
    if (key === this.order) return;
    const first = this.order === null || calm();
    const before = first ? null : new Map(want.map((id) => [id, this.rows[id].offsetTop]));
    this.order = key;
    this.docs.append(...want.map((id) => this.rows[id]));
    if (first) return;
    const moving = new Map();
    this.moving = moving;
    const start = performance.now();
    for (const id of want) { const d = before.get(id) - this.rows[id].offsetTop; if (d) this.moving.set(id, d); }
    const step = (t) => {
      if (this.moving !== moving) return;
      const k = Math.min(1, (t - start) / 900);
      const left = (1 - k) ** 4;
      for (const [id, d] of this.moving) this.rows[id].style.transform = k < 1 ? `translateY(${d * left}px)` : '';
      this.shift = k < 1 ? left : 0;
      if (k === 1) this.moving = null; else requestAnimationFrame(step);
      this.thread();
    };
    requestAnimationFrame(step);
  }

  y(id) {
    const li = this.rows[id];
    return li.offsetTop + li.offsetHeight / 2 + (this.moving?.get(id) ?? 0) * (this.shift ?? 0);
  }

  thread() {
    const s = this.state;
    if (!s) return;
    const W = this.loom.clientWidth;
    const H = Math.max(this.bank.offsetHeight, this.docs.offsetHeight);
    this.loom.style.height = `${H}px`;
    const list = [];
    const add = (cls, line, docs) => {
      const y1 = this.y(line);
      const ends = docs.map((d) => this.y(d));
      const mid = ends.reduce((t, y) => t + y, 0) / ends.length;
      const many = docs.length > 1;
      const knot = many ? { x: W * 0.66, y: y1 + (mid - y1) * 0.8 } : null;
      const bend = (x0, a, x1, b) => `M${x0} ${a.toFixed(1)}C${x0 + (x1 - x0) * 0.5} ${a.toFixed(1)} ${x0 + (x1 - x0) * 0.5} ${b.toFixed(1)} ${x1} ${b.toFixed(1)}`;
      const d = many ? bend(0, y1, knot.x, knot.y) + ends.map((e) => bend(knot.x, knot.y, W, e)).join('') : bend(0, y1, W, ends[0]);
      list.push({ cls, d, knot });
    };
    const rel = this.selected ? this.related() : null;
    for (const [line, p] of Object.entries(s.proofs)) {
      const docs = (p.proposal.book ?? []).map((b) => b.doc);
      if (!docs.length) continue;
      const mine = rel && (rel.has(line) && (this.selected === line || docs.includes(this.selected)));
      add(`thread ${rel ? (mine ? 'on' : 'off') : ''} ${this.event?.data.proposal?.line === line && this.event.type === 'proposal.accepted' ? 'new' : ''}`, line, docs);
    }
    const e = this.event;
    if (e && ['proposal.made', 'proposal.refused'].includes(e.type) && e.data.proposal.book?.length && !s.proofs[e.data.proposal.line]) {
      add(e.type === 'proposal.made' ? 'thread draft' : 'thread cut', e.data.proposal.line, e.data.proposal.book.map((b) => b.doc).filter((id) => s.docs[id]));
    }
    const sel = this.selected && s.lines[this.selected] && !s.proofs[this.selected] ? s.refused[this.selected]?.at(-1) : null;
    if (sel?.proposal.book?.length) add('thread cut on', this.selected, sel.proposal.book.map((b) => b.doc));
    const nodes = [];
    for (const t of list) {
      const path = document.createElementNS(NS, 'path');
      path.setAttribute('d', t.d);
      path.setAttribute('class', t.cls);
      path.setAttribute('pathLength', '100');
      nodes.push(path);
      if (t.knot) { const c = document.createElementNS(NS, 'circle'); c.setAttribute('cx', t.knot.x); c.setAttribute('cy', t.knot.y); c.setAttribute('r', 2.6); c.setAttribute('class', `knot ${t.cls}`); nodes.push(c); }
    }
    this.loom.replaceChildren(...nodes);
  }

  pick(id) { this.selected = id; if (this.state) this.show(this.state, this.event); }

  reveal(id) { this.rows[id]?.scrollIntoView({ block: 'nearest', behavior: calm() ? 'auto' : 'smooth' }); }
}
