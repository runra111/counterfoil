// Runs the crew over one shared event log. Each turn asks the planner what is next, given the state.
// Because no step relies on anything outside the log, a run can stop at any event and continue later.

import { EventLog, Fork } from '../core/log.js';
import { findRepeats } from '../core/intake.js';
import { sum } from '../core/money.js';
import { MATCHERS } from './matchers.js';
import { verify } from './verifier.js';
import { investigate, accept, slim } from './investigator.js';
import { next, plan, unsolved, answers } from './planner.js';
import { questionFor, questionForRepeat } from './clerk.js';

export function openRun(book, { id, reader }) {
  const log = new EventLog();
  log.append('run.opened', 'planner', { id, reader, book });
  return log;
}

function sweep(log) {
  const s = log.state;
  for (;;) {
    const start = s.version;
    for (const { id } of unsolved(s)) {
      const line = s.lines[id];
      for (const matcher of MATCHERS) {
        const proposal = matcher(s, line);
        if (!proposal) continue;
        const v = verify(s, proposal);
        const same = JSON.stringify(proposal);
        const known = (s.refused[id] ?? []).some((r) => r.verdict.reason === v.reason && JSON.stringify(r.proposal) === same);
        if (!v.ok && known) continue;
        log.append('proposal.made', 'matcher', { proposal });
        if (v.ok) { accept(log, proposal, v); break; }
        log.append('proposal.refused', 'verifier', { proposal, verdict: slim(v) });
      }
    }
    if (s.version === start) { log.append('sweep.done', 'matcher', { version: start }); return; }
  }
}

/** Investigates several cases at once on private copies, then books them in a fixed order. */
async function runWave(env, log, ids) {
  const forks = ids.map(() => new Fork(log.state));
  await Promise.all(ids.map((id, i) => investigate(env, forks[i], id)));
  forks.forEach((fork) => {
    for (const e of fork.buffer) {
      if (e.type === 'proposal.accepted') {
        const v = verify(log.state, e.data.proposal); // the shared state may have moved on meanwhile
        if (!v.ok) { log.append('proposal.refused', 'verifier', { proposal: e.data.proposal, verdict: slim(v) }); return; }
      }
      log.append(e.type, e.by, e.data, e.meta);
    }
  });
}

/**
 * @param env.gateway  a Gateway, or null for the mode without a model
 * @param env.width    how many cases may run side by side
 * @param env.pause    optional async hook between steps, used by the page to stay responsive
 */
export async function run(log, env) {
  const s = log.state;
  const repeats = findRepeats(s.run.book);
  const hasModel = Boolean(env.gateway);
  for (;;) {
    env.signal?.throwIfAborted();
    await env.pause?.();
    const job = next(s, { hasModel, repeats, width: env.width ?? 1 });
    if (job.do === 'rest') return log;
    if (job.do === 'hold') {
      log.append('item.held', 'clerk', job.repeat);
      log.append('question.asked', 'clerk', questionForRepeat(s, job.repeat));
    } else if (job.do === 'sweep') sweep(log);
    else if (job.do === 'plan') await plan(env, log, job.lines);
    else if (job.do === 'cases') await runWave(env, log, job.lines);
    else if (job.do === 'ask') log.append('question.asked', 'clerk', questionFor(s, job.line));
    else if (job.do === 'close') log.append('run.closed', 'planner', closing(s));
    if (hasModel && !s.modelDown && env.gateway.down) log.append('model.down', 'planner', { after: env.gateway.failures });
  }
}

/** Control totals: every cent on the statement is either joined, held or in a question. */
export function closing(s) {
  const by = (st) => s.lineOrder.map((id) => s.lines[id]).filter((l) => st.includes(l.status));
  const total = (list) => sum(list.map((l) => l.amount));
  const joined = by(['joined']);
  const held = by(['held']);
  const asked = by(['asked', 'open']);
  const all = s.lineOrder.map((id) => s.lines[id]);
  const receivable = s.docOrder.map((id) => s.docs[id]).filter((d) => d.side === 'in' && !d.held && d.ccy === s.run.book.base);
  return {
    version: s.version, answers: answers(s),
    lines: all.length, joined: joined.length, held: held.length, asked: asked.length,
    sums: { statement: total(all), joined: total(joined), held: total(held), asked: total(asked) },
    ties: total(all) === total(joined) + total(held) + total(asked),
    openReceivable: sum(receivable.map((d) => (d.kind === 'credit' ? -d.open : d.open))),
  };
}

/** Books a person's answer. It passes through the same verifier as everything else. */
export function answer(log, about, index) {
  const s = log.state;
  const q = s.questions[about];
  const option = q?.options[index];
  if (!option || q.settled) return { ok: false, detail: 'This question is already settled.' };
  if (option.leave) { log.append('question.answered', 'person', { about, option: option.label, settles: true }); return { ok: true }; }
  if (option.release) {
    log.append('question.answered', 'person', { about, option: option.label, settles: true });
    log.append('item.released', 'person', { item: about });
    return { ok: true };
  }
  const v = verify(s, option.proposal);
  if (!v.ok) return { ok: false, detail: v.detail };
  log.append('question.answered', 'person', { about, option: option.label, settles: true });
  log.append('proposal.made', 'person', { proposal: option.proposal });
  accept(log, option.proposal, v);
  return { ok: true };
}

/** Continue from saved events. The seal of every event is checked first. */
export function resume(events) {
  const log = new EventLog(events);
  log.append('run.resumed', 'planner', { after: events.length });
  return log;
}
