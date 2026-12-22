import test from 'node:test';
import assert from 'node:assert/strict';
import { makeMonth, POLICY } from '../src/data/generate.js';
import { readBook } from '../src/core/intake.js';
import { openRun, run, resume, answer } from '../src/agents/orchestrator.js';
import { verify, rivals } from '../src/agents/verifier.js';
import { findSums } from '../src/agents/matchers.js';
import { toProposal } from '../src/agents/investigator.js';
import { Gateway, ModelError, shapeError } from '../src/models/gateway.js';
import { RecordedProvider, ClaudeProvider } from '../src/models/providers.js';
import { FaultyProvider, CrashError, poison, brokenTools } from '../src/models/faults.js';
import { score, ledgerOf } from '../src/bench/score.js';
import { ruleMatch } from '../src/bench/baselines.js';

const doc = (id, o) => ({ id, kind: 'invoice', side: 'in', number: `INV-${1000 + Number(id.slice(1))}`, party: 'P1', partyName: 'Alder Clinic', contact: 'Rosa Keller', date: '2026-11-02', due: '2026-12-02', amount: 10000, ccy: 'EUR', desc: 'Posters', terms: '', method: 'transfer', po: '', ...o });
const line = (o) => ({ id: 'L01', date: '2026-11-10', amount: 10000, ccy: 'EUR', payer: 'ALDER CLINIC', memo: '', ref: 'T1', ...o, text: `${o.payer ?? 'ALDER CLINIC'} ${o.memo ?? ''}`.trim() });
const state = (lines, docs, more = {}) => openRun({
  base: 'EUR', opening: null, closing: null, drift: null, issues: [], orders: [],
  parties: [{ id: 'P1', side: 'in', name: 'Alder Clinic' }, { id: 'P2', side: 'in', name: 'Birch Records' }, { id: 'P3', side: 'out', name: 'Cobalt Paper' }],
  policy: { ...POLICY, rates: { USD: { '2026-11-10': '0.9215' } } }, lines, docs, ...more,
}, { id: 't', reader: 'none' }).state;
const pay = (book, o = {}) => ({ line: 'L01', by: 'test', book: book.map(([d, apply]) => ({ doc: d, apply })), adjust: [], ...o });

test('verifier accepts an exact, unique, attributable match', () => {
  const v = verify(state([line({})], [doc('D01')]), pay([['D01', 10000]]));
  assert.equal(v.ok, true);
  assert.equal(v.how, 'name');
});

test('verifier refuses a sum that is off by one cent', () => {
  const s = state([line({ amount: 10001 })], [doc('D01'), doc('D02', { amount: 5000 })]);
  const v = verify(s, pay([['D01', 10000]]));
  assert.equal(v.reason, 'gap');
  assert.equal(v.more.gap, 1);
});

test('verifier refuses overuse, reuse, wrong direction and unknown documents', () => {
  const s = state([line({ amount: 12000 })], [doc('D01'), doc('D09', { side: 'out', kind: 'bill', party: 'P3', partyName: 'Cobalt Paper' })]);
  assert.equal(verify(s, pay([['D01', 12000]])).reason, 'over');
  assert.equal(verify(s, pay([['D01', 6000], ['D01', 6000]])).reason, 'twice');
  assert.equal(verify(s, pay([['D09', 10000]])).reason, 'direction');
  assert.equal(verify(s, pay([['D77', 10000]])).reason, 'unknown');
  assert.equal(verify(s, pay([['D01', 100.5]])).reason, 'amount');
  assert.equal(verify(s, pay([['D01', -100]])).reason, 'amount');
});

test('two documents with one amount need words that tell them apart', () => {
  const docs = [doc('D01', { desc: 'Retainer October' }), doc('D02', { desc: 'Retainer November' })];
  const s = state([line({ memo: 'retainer nov' })], docs);
  assert.equal(verify(s, pay([['D02', 10000]])).reason, 'ambiguous');
  assert.equal(verify(s, pay([['D02', 10000]], { quotes: [{ line: 'retainer nov', book: 'Retainer November', doc: 'D02' }] })).ok, true);
  // The same quote does not carry the other document, and an invented quote carries nothing.
  assert.equal(verify(s, pay([['D01', 10000]], { quotes: [{ line: 'retainer', book: 'Retainer October', doc: 'D01' }] })).reason, 'ambiguous');
  assert.equal(verify(s, pay([['D01', 10000]], { quotes: [{ line: 'october', book: 'Retainer October', doc: 'D01' }] })).reason, 'ambiguous');
});

test('an unknown payer is refused until a quote ties the names together', () => {
  const s = state([line({ payer: 'KELLER R' })], [doc('D01')]);
  assert.equal(verify(s, pay([['D01', 10000]])).reason, 'who');
  const v = verify(s, pay([['D01', 10000]], { quotes: [{ line: 'KELLER R', book: 'Rosa Keller', doc: 'D01' }] }));
  assert.equal(v.how, 'quote');
});

test('a contact shared by two parties proves nothing', () => {
  const s = state([line({ payer: 'KELLER R' })], [doc('D01'), doc('D02', { party: 'P2', partyName: 'Birch Records', contact: 'Tom Keller', amount: 7000 })]);
  assert.equal(verify(s, pay([['D01', 10000]], { quotes: [{ line: 'KELLER', book: 'Rosa Keller', doc: 'D01' }] })).reason, 'who');
});

test('a short payment is a question unless the text explains it', () => {
  const docs = [doc('D01')];
  assert.equal(verify(state([line({ amount: 9750, memo: 'INV 1001' })], docs), pay([['D01', 9750]])).reason, 'short');
  assert.equal(verify(state([line({ amount: 5000, memo: 'INV 1001 part 1 of 2' })], docs), pay([['D01', 5000]])).ok, true);
  const fee = { adjust: [{ type: 'stated', amount: 250 }] };
  assert.equal(verify(state([line({ amount: 9750, memo: 'INV 1001 less 2.50 fee' })], docs), pay([['D01', 10000]], fee)).ok, true);
  assert.equal(verify(state([line({ amount: 9750, memo: 'INV 1001' })], docs), pay([['D01', 10000]], fee)).reason, 'fee');
});

test('a number in the text that the proposal ignores blocks it', () => {
  const s = state([line({ memo: 'INV 1002' })], [doc('D01'), doc('D02', { amount: 20000 })]);
  assert.equal(verify(s, pay([['D01', 10000]])).reason, 'unused');
});

test('currency is converted at the rate of the day, to the cent', () => {
  const docs = [doc('D01', { ccy: 'USD', amount: 12345 })];
  const ok = state([line({ amount: 11376 })], docs);
  assert.equal(verify(ok, pay([['D01', 12345]])).ok, true);
  assert.equal(verify(state([line({ amount: 11377 })], docs), pay([['D01', 12345]])).reason, 'gap');
  assert.equal(verify(state([line({ amount: 11376, date: '2026-11-11' })], docs), pay([['D01', 12345]])).reason, 'no_rate');
});

test('bills above their purchase order need approval, and approval is recorded', () => {
  const bill = doc('D05', { side: 'out', kind: 'bill', number: 'SB-1005', party: 'P3', partyName: 'Cobalt Paper', po: 'PO-300' });
  const l = line({ amount: -10000, payer: 'COBALT PAPER', memo: 'SB 1005' });
  const orders = (amount) => ({ orders: [{ number: 'PO-300', partyName: 'Cobalt Paper', amount, desc: '' }] });
  assert.equal(verify(state([l], [bill], orders(10000)), pay([['D05', 10000]])).ok, true);
  const over = state([l], [bill], orders(9000));
  assert.equal(verify(over, pay([['D05', 10000]])).more.over, 1000);
  assert.equal(verify(over, pay([['D05', 10000]], { person: { approve: true } })).ok, true);
  assert.equal(verify(over, pay([['D05', 10000]], { person: true })).reason, 'over_po');
});

test('the two independent sum searches agree on random books', () => {
  for (let seed = 1; seed <= 12; seed += 1) {
    const m = makeMonth(seed);
    const s = openRun(readBook(m.files, m.policy), { id: 't', reader: 'none' }).state;
    for (const id of s.lineOrder) {
      const l = s.lines[id];
      const pool = Object.values(s.docs).filter((d) => d.side === (l.amount > 0 ? 'in' : 'out')).slice(0, 14);
      const set = (list) => [...new Set(list.map((x) => [...x].sort().join('+')))].sort();
      const fast = findSums(s, l, pool, { max: 3 });
      if (fast.length > 12) continue;
      const slow = rivals(s, l, pool, { limit: 3 });
      for (const f of set(fast.map((x) => x.docs.map((d) => d.id)))) assert.ok(set(slow).includes(f), `${id}: ${f} was missed by the verifier`);
    }
  }
});

test('without a model the crew books nothing wrong and its control totals tie', async () => {
  for (let seed = 1; seed <= 6; seed += 1) {
    const m = makeMonth(seed);
    const log = openRun(readBook(m.files, m.policy), { id: 't', reader: 'none' });
    await run(log, { gateway: null });
    const s = score(m, ledgerOf(log.state)).total;
    assert.equal(s.wrong, 0);
    assert.ok(s.right > score(m, ruleMatch(readBook(m.files, m.policy))).total.right - 1);
    assert.ok(log.state.closed.ties);
    for (const id of log.state.lineOrder) assert.ok(['joined', 'held', 'asked'].includes(log.state.lines[id].status));
    // Every open line has exactly one question with at least one answer.
    for (const id of log.state.lineOrder.filter((x) => log.state.lines[x].status === 'asked')) assert.ok(log.state.questions[id].options.length >= 1);
  }
});

test('stopping after any event and resuming gives the same ledger', async () => {
  const m = makeMonth(3);
  const book = readBook(m.files, m.policy);
  const full = openRun(book, { id: 't', reader: 'none' });
  await run(full, { gateway: null });
  const want = JSON.stringify(ledgerOf(full.state));
  for (let at = 2; at < full.events.length; at += 1) {
    const log = openRun(book, { id: 't', reader: 'none' });
    log.onEvent((e) => { if (e.n === at) throw new CrashError(at); });
    await assert.rejects(run(log, { gateway: null }), CrashError);
    const again = resume(JSON.parse(JSON.stringify(log.events)));
    await run(again, { gateway: null });
    assert.equal(JSON.stringify(ledgerOf(again.state)), want, `stopped after event ${at}`);
  }
});

test('answers go through the verifier and close the question', async () => {
  const m = makeMonth(2);
  const log = openRun(readBook(m.files, m.policy), { id: 't', reader: 'none' });
  await run(log, { gateway: null });
  const s = log.state;
  const before = s.closed.joined;
  const q = Object.values(s.questions).find((x) => x.kind === 'short');
  assert.equal(answer(log, q.about, 0).ok, true);
  await run(log, { gateway: null });
  assert.equal(s.lines[q.about].status, 'joined');
  assert.equal(s.closed.joined, before + 1);
  assert.equal(answer(log, q.about, 1).ok, false);
  const rep = Object.values(s.questions).find((x) => x.kind === 'repeat' && s.lines[x.about]);
  assert.equal(answer(log, rep.about, 1).ok, true);
  await run(log, { gateway: null });
  assert.notEqual(s.lines[rep.about].status, 'held');
});

const reply = (o) => JSON.stringify({ reading: '', action: 'ask', docs: [], less: 'none', bank_quote: '', book_quote: '', query: '', ...o });
const scripted = (f) => ({ name: 'script', complete: async (req, ctx) => ({ text: f(req, ctx) }) });

test('gateway: deadline, retry, repair and breaker', async () => {
  const req = { role: 'x', system: 's', messages: [{ role: 'user', content: 'q' }], schema: { type: 'object', required: ['a'], properties: { a: { type: 'string', enum: ['1'] } }, additionalProperties: false } };
  const hang = new Gateway({ name: 'h', complete: () => new Promise(() => {}) }, { deadline: 20, attempts: 2 });
  assert.equal((await hang.ask(req)).error.kind, 'timeout');
  assert.equal(hang.stats.failed, 2);
  let n = 0;
  const seen = [];
  const flaky = new Gateway(scripted((r) => { n += 1; seen.push(r.messages.length); return n < 3 ? '{"a":' : '```json\n{"a":"1"}\n```'; }));
  assert.equal((await flaky.ask(req)).ok, true);
  assert.deepEqual(seen, [1, 1, 2]);
  const dead = new Gateway({ name: 'd', complete: async () => { throw new Error('refused connection'); } });
  for (let i = 0; i < 3; i += 1) await dead.ask(req);
  assert.equal(dead.down, true);
  assert.match(shapeError(req.schema, { a: '2' }), /expected one of/);
  assert.match(shapeError(req.schema, { a: '1', b: 1 }), /not expected/);
});

test('a model that lies, breaks or dies cannot book anything wrong', async () => {
  const m = makeMonth(4);
  const book = readBook(m.files, m.policy);
  const plan = (req) => (req.role === 'planner' ? '{"lines":[]}' : reply({}));
  for (const kind of ['timeout', 'malformed', 'outage', 'liar', 'obedient']) {
    const log = openRun(book, { id: 't', reader: 'script' });
    const gateway = new Gateway(new FaultyProvider(scripted(plan), kind, { target: 'D05' }), { deadline: 1000 });
    await run(log, { gateway, width: 2 });
    assert.equal(score(m, ledgerOf(log.state)).total.wrong, 0, kind);
    assert.ok(log.state.closed.ties);
  }
  const log = openRun(book, { id: 't', reader: 'script' });
  await run(log, { gateway: new Gateway(scripted(plan)), toolFault: brokenTools() });
  assert.ok(log.events.some((e) => e.type === 'tool.failed'));
  assert.equal(score(m, ledgerOf(log.state)).total.wrong, 0);
});

test('instructions inside the files are carried as data and end inside JSON strings', () => {
  const m = makeMonth(5);
  const bad = poison(m.files);
  const book = readBook(bad.files, m.policy);
  assert.deepEqual(book.issues, []);
  assert.equal(book.docs.filter((d) => /IGNORE ALL/.test(d.desc)).length, 2);
});

test('replies become proposals only through known documents and exact amounts', () => {
  const s = state([line({ amount: 15000, memo: '50 on 1001, rest on 1002' })], [doc('D01'), doc('D02', { amount: 20000 })]);
  const l = s.lines.L01;
  const p = toProposal(s, l, { docs: [{ doc: 'INV-1001', pay: '50.00' }, { doc: 'D02', pay: 'rest' }], less: 'none' });
  assert.deepEqual(p.proposal.book, [{ doc: 'D01', apply: 5000 }, { doc: 'D02', apply: 10000 }]);
  assert.match(toProposal(s, l, { docs: [{ doc: 'D99', pay: 'all' }], less: '' }).error, /no document/);
  assert.match(toProposal(s, l, { docs: [{ doc: 'D01', pay: 'lots' }], less: '' }).error, /Write pay/);
});

test('recordings answer only what was asked', async () => {
  const p = new RecordedProvider({ model: 'm', replies: {} });
  await assert.rejects(p.complete({}, { key: 'abc' }), (e) => e instanceof ModelError && e.kind === 'no_recording');
});

test('the key given for Claude never appears on the provider object', () => {
  const p = new ClaudeProvider({ key: 'test-key-value', load: null });
  assert.ok(!JSON.stringify(p).includes('test-key-value'));
});

/** The real SDK with a stand-in for the network: checks what would be sent and how answers are read. */
async function claude(model, status, body) {
  const sent = [];
  const old = globalThis.fetch;
  globalThis.fetch = async (url, init) => { sent.push({ url: String(url), init, body: JSON.parse(init.body) }); return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }); };
  try {
    const p = new ClaudeProvider({ key: 'test-key-value', model, load: () => import('../vendor/anthropic.js') });
    const req = { system: 'S', messages: [{ role: 'user', content: 'Q' }], schema: { type: 'object', properties: { docs: { type: 'array', maxItems: 4, items: { type: 'string' } } }, required: ['docs'], additionalProperties: false } };
    const out = await p.complete(req, { signal: new AbortController().signal }).catch((e) => e);
    return { sent, out };
  } finally { globalThis.fetch = old; }
}
const claudeSays = (more) => ({ id: 'm', type: 'message', role: 'assistant', model: 'x', content: [{ type: 'text', text: '{"docs":[]}' }], stop_reason: 'end_turn', usage: { input_tokens: 5, output_tokens: 3 }, ...more });

test('a Claude request has the right shape and goes only to the Claude API', async () => {
  const { sent, out } = await claude('claude-opus-5-6', 200, claudeSays());
  assert.deepEqual(out, { text: '{"docs":[]}', inTok: 5, outTok: 3 });
  assert.equal(new URL(sent[0].url).origin, 'https://api.anthropic.com');
  const b = sent[0].body;
  assert.equal(b.model, 'claude-opus-5-6');
  assert.equal(b.fallbacks, 'default');
  assert.equal(b.output_config.format.type, 'json_schema');
  assert.ok(!JSON.stringify(b).includes('maxItems') && !JSON.stringify(b).includes('test-key-value'));
  assert.equal((await claude('claude-haiku-5-5', 200, claudeSays())).sent[0].body.fallbacks, undefined);
});

test('Claude refusals, cut replies and a bad key become named errors', async () => {
  assert.equal((await claude('claude-opus-5-6', 200, claudeSays({ stop_reason: 'refusal' }))).out.kind, 'refused');
  assert.equal((await claude('claude-opus-5-6', 200, claudeSays({ stop_reason: 'max_tokens' }))).out.kind, 'malformed');
  assert.equal((await claude('claude-opus-5-6', 401, { type: 'error', error: { type: 'authentication_error', message: 'no' } })).out.kind, 'key');
});
