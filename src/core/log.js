// The event log is the only shared memory of the crew. State is a fold over it, nothing else is kept.

import { sha256, canonical } from './hash.js';

export const EVENT_TYPES = [
  'run.opened', 'run.resumed', 'run.closed',
  'item.held', 'item.released', 'sweep.done', 'plan.made', 'case.opened', 'case.closed',
  'model.replied', 'model.failed', 'model.down', 'tool.used', 'tool.failed',
  'proposal.made', 'proposal.accepted', 'proposal.refused',
  'alias.learned', 'question.asked', 'question.answered',
];

const GENESIS = '0'.repeat(64);
const seal = (prev, e) => sha256(prev + canonical({ n: e.n, type: e.type, by: e.by, data: e.data }));

export function emptyState() {
  return {
    run: null, lines: {}, docs: {}, parties: {}, lineOrder: [], docOrder: [],
    aliases: [], hints: {}, planned: false, cases: {}, refused: {}, proofs: {}, questions: {},
    version: 0, swept: -1, modelDown: false, closed: null, n: 0,
  };
}

/** Pure in effect: the only place where state changes, and it only reads the event. */
export function apply(s, e) {
  const d = e.data;
  s.n = e.n;
  switch (e.type) {
    case 'run.opened':
      s.run = { id: d.id, book: d.book, reader: d.reader };
      for (const l of d.book.lines) { s.lines[l.id] = { ...l, status: 'open' }; s.lineOrder.push(l.id); }
      for (const x of d.book.docs) { s.docs[x.id] = { ...x, open: x.amount, held: false, uses: [] }; s.docOrder.push(x.id); }
      for (const p of d.book.parties) s.parties[p.id] = { ...p };
      break;
    case 'item.held':
      if (s.lines[d.item]) s.lines[d.item].status = 'held';
      if (s.docs[d.item]) s.docs[d.item].held = true;
      break;
    case 'item.released':
      if (s.lines[d.item]) s.lines[d.item].status = 'open';
      if (s.docs[d.item]) s.docs[d.item].held = false;
      s.version += 1;
      break;
    case 'sweep.done': s.swept = d.version; break;
    case 'plan.made': s.planned = true; s.hints = d.hints; break;
    case 'case.closed': s.cases[d.line] = d.outcome; break;
    case 'model.down': s.modelDown = true; break;
    case 'proposal.refused':
      (s.refused[d.proposal.line] ??= []).push({ proposal: d.proposal, verdict: d.verdict });
      break;
    case 'proposal.accepted': {
      const p = d.proposal;
      s.lines[p.line].status = 'joined';
      s.proofs[p.line] = { proposal: p, proof: d.proof, n: e.n };
      for (const b of p.book) { s.docs[b.doc].open -= b.apply; s.docs[b.doc].uses.push({ line: p.line, apply: b.apply }); }
      if (s.questions[p.line]) s.questions[p.line].settled = true;
      s.version += 1;
      break;
    }
    case 'alias.learned': s.aliases.push({ key: d.key, party: d.party, line: d.line }); s.version += 1; break;
    case 'question.asked':
      s.questions[d.about] = { ...d, n: e.n, settled: false };
      if (s.lines[d.about] && s.lines[d.about].status === 'open') s.lines[d.about].status = 'asked';
      break;
    case 'question.answered':
      s.questions[d.about].answer = d.option;
      if (d.settles) s.questions[d.about].settled = true;
      break;
    case 'run.closed': s.closed = d; break;
    default: break;
  }
  return s;
}

export const fold = (events, upto = Infinity) => {
  const s = emptyState();
  for (const e of events) { if (e.n > upto) break; apply(s, e); }
  return s;
};

export class EventLog {
  constructor(events = []) {
    const bad = EventLog.check(events);
    if (bad !== null) throw new Error(`event ${bad} does not match its seal, the log was changed`);
    this.events = [...events];
    this.state = fold(this.events);
    this.listeners = new Set();
  }

  /** Index of the first event that breaks the chain, or null when the chain holds. */
  static check(events) {
    let prev = GENESIS;
    for (let i = 0; i < events.length; i += 1) {
      const e = events[i];
      if (e.n !== i + 1 || !EVENT_TYPES.includes(e.type) || e.hash !== seal(prev, e)) return i + 1;
      prev = e.hash;
    }
    return null;
  }

  get head() { return this.events.length ? this.events[this.events.length - 1].hash : GENESIS; }

  /** `meta` holds timings. It stays outside the seal so that a replay gives the same seals. */
  append(type, by, data, meta = undefined) {
    if (!EVENT_TYPES.includes(type)) throw new Error(`unknown event ${type}`);
    const e = { n: this.events.length + 1, type, by, data: JSON.parse(JSON.stringify(data)) };
    e.hash = seal(this.head, e);
    if (meta) e.meta = meta;
    this.events.push(e);
    apply(this.state, e);
    for (const f of this.listeners) f(e, this.state);
    return e;
  }

  onEvent(f) { this.listeners.add(f); return () => this.listeners.delete(f); }
}

/** A private copy of the state for one case, with its own buffered events. */
export class Fork {
  constructor(state) { this.state = structuredClone(state); this.buffer = []; }

  append(type, by, data, meta) {
    const e = { n: this.state.n + 1, type, by, data: JSON.parse(JSON.stringify(data)), meta };
    this.buffer.push(e);
    apply(this.state, e);
    return e;
  }
}
