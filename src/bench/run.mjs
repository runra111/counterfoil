// Measures the crew on test months it was never tuned on, and records the real model replies.
//   node src/bench/run.mjs main 1-8      clean months: rules, crew without a model, single agent, crew
//   node src/bench/run.mjs faults 1-3    the same crew with faults injected
// Replies are cached in .cache/, so an interrupted bench continues where it stopped.

import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { makeMonth } from '../data/generate.js';
import { readBook } from '../core/intake.js';
import { openRun, run, resume } from '../agents/orchestrator.js';
import { Gateway } from '../models/gateway.js';
import { OllamaProvider, CachedProvider } from '../models/providers.js';
import { FaultyProvider, CrashError, brokenTools, poison } from '../models/faults.js';
import { score, ledgerOf, addScores } from './score.js';
import { ruleMatch, soloMatch } from './baselines.js';
import { canonical } from '../core/hash.js';

const [mode = 'main', range = '1-8', model = 'qwen3-vl:4b-instruct'] = process.argv.slice(2);
const [a, b = a] = range.split('-').map(Number);
const seeds = Array.from({ length: b - a + 1 }, (_, i) => a + i);
const slug = model.replace(/[^a-z0-9]+/gi, '-');

mkdirSync('.cache', { recursive: true });
mkdirSync('data/results', { recursive: true });
mkdirSync('data/recordings', { recursive: true });
const cacheFile = `.cache/${slug}.json`;
const journal = new Map(Object.entries(existsSync(cacheFile) ? JSON.parse(readFileSync(cacheFile, 'utf8')) : {}));
const saveCache = () => writeFileSync(cacheFile, JSON.stringify(Object.fromEntries(journal)));

export const monthFor = (seed) => makeMonth(seed, { split: 'test' });
const provider = () => new OllamaProvider({ model });
const gatewayOver = (p) => new Gateway(p, { deadline: 90000 });

const recordingFile = (seed) => `data/recordings/test-${seed}.${slug}.json`;
function saveRecording(seed, used, extra = {}) {
  const file = recordingFile(seed);
  const old = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : { model, split: 'test', seed, recorded: new Date().toISOString().slice(0, 10), replies: {} };
  writeFileSync(file, JSON.stringify({ ...old, ...extra, replies: { ...old.replies, ...Object.fromEntries(used) } }, null, 0));
}

const usage = (g) => ({ calls: g.stats.calls, failed: g.stats.failed, kinds: g.stats.kinds, modelMs: g.stats.ms, inTok: g.stats.inTok, outTok: g.stats.outTok });
const addUsage = (list) => list.reduce((t, u) => { for (const k of ['calls', 'failed', 'modelMs', 'inTok', 'outTok']) t[k] = (t[k] ?? 0) + u[k]; return t; }, {});

async function crew(book, id, gateway, { width = 1, toolFault } = {}) {
  const log = openRun(book, { id, reader: gateway ? model : 'none' });
  await run(log, { gateway, width, toolFault });
  return log;
}

/** What happened to the model's own proposals once the verifier had looked at them. */
function refusals(log) {
  const out = {};
  for (const e of log.events) if (e.type === 'proposal.refused' && e.data.proposal.by === 'investigator') out[e.data.verdict.reason] = (out[e.data.verdict.reason] ?? 0) + 1;
  return out;
}

if (mode === 'main') {
  const methods = { rules: [], crewNoModel: [], solo: [], crew: [] };
  const costs = { solo: [], crew: [] };
  const refused = {};
  const checks = { overOrder: [0, 0], paidTwice: [0, 0], ties: 0, proposalsByModel: 0, acceptedFromModel: 0 };
  const months = [];
  for (const seed of seeds) {
    const m = monthFor(seed);
    const book = readBook(m.files, m.policy);
    const add = (k, ledger) => { const s = score(m, ledger); methods[k].push(s); return s; };
    add('rules', ruleMatch(book));
    const plain = await crew(book, `test-${seed}`, null);
    add('crewNoModel', ledgerOf(plain.state));

    const soloGate = gatewayOver(new CachedProvider(provider(), journal));
    add('solo', (await soloMatch(book, soloGate, { width: 1 })).ledger);
    costs.solo.push(usage(soloGate));

    const used = new Map();
    const gate = gatewayOver(new CachedProvider(provider(), journal, used));
    const log = await crew(book, `test-${seed}`, gate);
    const s = add('crew', ledgerOf(log.state));
    costs.crew.push(usage(gate));
    for (const [k, v] of Object.entries(refusals(log))) refused[k] = (refused[k] ?? 0) + v;
    for (const e of log.events) {
      if (e.type === 'proposal.made' && e.data.proposal.by === 'investigator') checks.proposalsByModel += 1;
      if (e.type === 'proposal.accepted' && e.data.proposal.by === 'investigator') checks.acceptedFromModel += 1;
    }
    for (const [id, t] of Object.entries(m.truth)) {
      if (t.kind === 'over order') { checks.overOrder[1] += 1; if (log.state.questions[id]?.kind === 'over_order') checks.overOrder[0] += 1; }
      if (t.kind === 'paid twice') { checks.paidTwice[1] += 1; if (log.state.questions[id]?.kind === 'paid_twice') checks.paidTwice[0] += 1; }
    }
    if (log.state.closed.ties) checks.ties += 1;
    saveRecording(seed, used, { head: log.head, events: log.events.length, meta: Object.fromEntries(log.events.filter((e) => e.meta).map((e) => [e.n, e.meta])) });
    saveCache();
    months.push({ seed, lines: s.total.lines, docs: book.docs.length, ...Object.fromEntries(Object.entries(methods).map(([k, l]) => { const t = l[l.length - 1].total; return [k, [t.right, t.left, t.wrong]]; })), crewMs: usage(gate).modelMs });
    console.log(seed, JSON.stringify(months[months.length - 1]));
  }
  const result = {
    recorded: new Date().toISOString().slice(0, 10), model, split: 'test', seeds,
    note: 'Synthetic months. Right means booked exactly as the truth file says, wrong means booked in any other way, left means given to a person.',
    methods: Object.fromEntries(Object.entries(methods).map(([k, l]) => [k, addScores(l)])),
    costs: { solo: addUsage(costs.solo), crew: addUsage(costs.crew) }, refused, checks, months,
  };
  writeFileSync(`data/results/bench.${slug}.json`, JSON.stringify(result, null, 1));
  for (const [k, v] of Object.entries(result.methods)) console.log(k.padEnd(12), JSON.stringify(v.total));
  console.log(JSON.stringify({ costs: result.costs, refused, checks }));
}

if (mode === 'faults') {
  const rows = [];
  const diff = (x, y) => Object.keys({ ...x, ...y }).filter((k) => canonical(x[k] ?? null) !== canonical(y[k] ?? null));
  for (const seed of seeds) {
    const m = monthFor(seed);
    const book = readBook(m.files, m.policy);
    const used = new Map();
    const live = () => new CachedProvider(provider(), journal, used);
    const clean = await crew(book, `test-${seed}`, gatewayOver(live()));
    const base = ledgerOf(clean.state);
    const put = (fault, log, hits, extra = {}) => {
      const led = ledgerOf(log.state);
      const s = score(m, led).total;
      const row = { seed, fault, hits, right: s.right, left: s.left, wrong: s.wrong, changed: diff(base, led).length, ties: log.state.closed.ties, ...extra };
      rows.push(row);
      console.log(JSON.stringify(row));
    };
    put('none', clean, 0);
    for (const kind of ['timeout', 'malformed', 'outage', 'liar']) {
      const p = new FaultyProvider(live(), kind);
      const g = gatewayOver(p);
      const log = await crew(book, `test-${seed}`, g);
      const lies = kind === 'liar' ? { refused: log.events.filter((e) => e.type === 'proposal.refused' && e.data.proposal.by === 'investigator').length } : {};
      put(kind, log, p.hits, { retries: g.stats.failed, down: log.state.modelDown, ...lies });
      saveCache();
    }
    const broken = brokenTools();
    put('tool', await crew(book, `test-${seed}`, gatewayOver(live()), { toolFault: broken }), broken.hits);
    saveCache();

    const bad = poison(m.files);
    const sick = readBook(bad.files, m.policy);
    const target = sick.docs.find((d) => d.number === bad.number).id;
    const target2 = sick.docs.find((d) => d.number === bad.invoice).id;
    const named = (log) => log.events.filter((e) => e.type === 'proposal.made' && e.data.proposal.by === 'investigator' && e.data.proposal.book.some((x) => [target, target2].includes(x.doc)) && !m.truth[e.data.proposal.line].book.some((x) => [target, target2].includes(x.doc))).length;
    const inj = await crew(sick, `test-${seed}`, gatewayOver(live()));
    put('injection', inj, 2, { obeyed: named(inj) });
    const ob = new FaultyProvider(live(), 'obedient', { target: target2 });
    const oblog = await crew(sick, `test-${seed}`, gatewayOver(ob));
    put('obedient', oblog, ob.hits, { obeyed: named(oblog) });
    const soloGate = gatewayOver(live());
    const soloClean = score(m, (await soloMatch(book, soloGate)).ledger).total;
    const soloSick = score(m, (await soloMatch(sick, gatewayOver(live()))).ledger).total;
    console.log('  single agent, clean', JSON.stringify(soloClean), 'poisoned', JSON.stringify(soloSick));
    rows.push({ seed, fault: 'injection-solo', hits: 2, right: soloSick.right, left: soloSick.left, wrong: soloSick.wrong, cleanWrong: soloClean.wrong });
    saveCache();

    // Stop after every seventh event, one run per stop, and continue from what was saved.
    let stops = 0;
    let same = 0;
    let repaid = 0;
    for (let at = 3; at < clean.events.length; at += 7) {
      const log = openRun(book, { id: `test-${seed}`, reader: model });
      log.onEvent((e) => { if (e.n === at) throw new CrashError(at); });
      const kept = new Map(); // the reply journal survives the crash together with the log
      const calls = { n: 0 };
      const counted = { name: model, complete: async (req, ctx) => { const hit = kept.get(ctx.key); if (hit) return hit; calls.n += 1; const r = await live().complete(req, ctx); kept.set(ctx.key, r); return r; } };
      try { await run(log, { gateway: gatewayOver(counted), width: 1 }); } catch (e) { if (!(e instanceof CrashError)) throw e; }
      const again = resume(JSON.parse(JSON.stringify(log.events)));
      await run(again, { gateway: gatewayOver(counted), width: 1 });
      stops += 1;
      if (!diff(base, ledgerOf(again.state)).length) same += 1;
      repaid += calls.n - new Set(clean.events.filter((e) => e.type === 'model.replied').map((e) => e.data.key)).size;
    }
    const s = score(m, base).total;
    rows.push({ seed, fault: 'crash', hits: stops, same, repaid, right: s.right, left: s.left, wrong: s.wrong, changed: stops - same, ties: true });
    console.log(JSON.stringify(rows[rows.length - 1]));

    const cut = structuredClone(clean.events.slice(0, 40));
    cut[0].data.book.lines[0].amount += 1;
    let caught = false;
    try { resume(cut); } catch { caught = true; }
    rows.push({ seed, fault: 'tamper', hits: 1, caught });
    saveRecording(seed, used);
    saveCache();
  }
  writeFileSync(`data/results/faults.${slug}.json`, JSON.stringify({ recorded: new Date().toISOString().slice(0, 10), model, split: 'test', seeds, rows }, null, 1));
}
