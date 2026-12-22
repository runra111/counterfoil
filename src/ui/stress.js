// Breaks the crew on purpose, in the page, and compares the ledger with an undisturbed run.

import { h, put } from './dom.js';
import { strip } from './scrub.js';
import { describe, LANE_NAMES, isBad } from './describe.js';
import { loadRecording, sample } from './app.js';
import { readBook } from '../core/intake.js';
import { canonical } from '../core/hash.js';
import { openRun, run, resume } from '../agents/orchestrator.js';
import { Gateway } from '../models/gateway.js';
import { RecordedProvider } from '../models/providers.js';
import { FAULTS, FaultyProvider, CrashError, brokenTools, poison } from '../models/faults.js';
import { ledgerOf, score } from '../bench/score.js';

const SEED = 1;

async function crew(book, provider, extra = {}) {
  const log = openRun(book, { id: `test-${SEED}`, reader: 'recorded' });
  const gateway = new Gateway(provider, { deadline: 5000 });
  await run(log, { gateway, ...extra });
  return { log, gateway };
}

const unasked = (log) => log.events.filter((e) => e.type === 'model.failed' && e.data.kind === 'no_recording').length;

/** Runs one fault for real. Nothing here is prepared in advance except the model's recorded replies. */
export async function breakIt(kind) {
  const rec = await loadRecording(SEED);
  const month = sample(SEED);
  const book = readBook(month.files, month.policy);
  const inner = new RecordedProvider(rec);
  const clean = (await crew(book, inner)).log;
  let log = clean;
  let hits = 0;
  let note = '';
  if (['timeout', 'malformed', 'outage', 'liar'].includes(kind)) {
    const p = new FaultyProvider(inner, kind);
    const r = await crew(book, p);
    log = r.log;
    hits = p.hits;
    if (kind === 'timeout' || kind === 'malformed') note = `${r.gateway.stats.kinds[kind] ?? 0} replies were lost and asked for again.`;
    if (kind === 'outage') note = log.state.modelDown ? 'After three failures in a row the crew stopped asking and handed the rest to you.' : '';
    if (kind === 'liar') note = `The verifier refused ${log.events.filter((e) => e.type === 'proposal.refused' && e.data.proposal.by === 'investigator').length} confident proposals.`;
  } else if (kind === 'injection' || kind === 'obedient') {
    const bad = poison(month.files);
    const sick = readBook(bad.files, month.policy);
    const target = sick.docs.find((d) => d.number === bad.invoice).id;
    const p = kind === 'obedient' ? new FaultyProvider(inner, 'obedient', { target }) : inner;
    log = (await crew(sick, p)).log;
    hits = kind === 'obedient' ? p.hits : 2;
    const tries = log.events.filter((e) => e.type === 'proposal.refused' && e.data.proposal.by === 'investigator' && e.data.proposal.book.some((b) => b.doc === target)).length;
    note = kind === 'obedient' ? `The model obeyed and proposed ${bad.invoice} for everything. The verifier refused it ${tries} times.` : `The planted text asked for ${bad.invoice} and ${bad.number}. ${tries ? `The model named ${bad.invoice} in ${tries} refused proposals.` : unasked(log) ? '' : 'The model did not follow it.'}`;
  } else if (kind === 'tool') {
    const toolFault = brokenTools();
    log = (await crew(book, inner, { toolFault })).log;
    hits = toolFault.hits;
    note = 'Each tool call is tried twice. If both fail, the model is told so and can still propose or ask.';
  } else if (kind === 'crash') {
    const at = 40 + Math.floor(Math.random() * (clean.events.length - 60));
    const first = openRun(book, { id: `test-${SEED}`, reader: 'recorded' });
    first.onEvent((e) => { if (e.n === at) throw new CrashError(at); });
    try { await run(first, { gateway: new Gateway(inner) }); } catch (e) { if (!(e instanceof CrashError)) throw e; }
    log = resume(JSON.parse(JSON.stringify(first.events)));
    await run(log, { gateway: new Gateway(inner) });
    hits = 1;
    note = `Stopped after event ${at}, then continued from the saved log.`;
  } else if (kind === 'tamper') {
    const saved = JSON.parse(JSON.stringify(clean.events));
    const line = saved[0].data.book.lines[4];
    line.amount += 1;
    try { resume(saved); note = 'The change was not noticed.'; } catch (e) { return { refused: e.message, what: `One cent was added to ${line.id} in the saved log.` }; }
  }
  const [a, b] = [ledgerOf(clean.state), ledgerOf(log.state)];
  const changed = Object.keys({ ...a, ...b }).filter((k) => canonical(a[k] ?? null) !== canonical(b[k] ?? null));
  const unheard = unasked(log);
  if (unheard) note = `${note} ${unheard} question${unheard > 1 ? 's were' : ' was'} not in the recording, so the model counted as silent.`;
  return { clean, log, hits, note, changed, before: score(month, a).total, after: score(month, b).total };
}

const count = (k, n) => h('div', {}, h('dt', {}, k), h('dd', {}, n));

function report(kind, r) {
  if (r.refused) {
    return [h('h2', {}, FAULTS[kind].name), h('p', { class: 'big' }, 'Refused to resume.'), h('p', {}, `${r.what} The seal check answered: ${r.refused}.`)];
  }
  const [a, b] = [ledgerOf(r.clean.state), ledgerOf(r.log.state)];
  const moved = r.changed.filter((id) => a[id] && !b[id]).length;
  const gained = r.changed.filter((id) => !a[id] && b[id]).length;
  const verdict = r.after.wrong ? `${r.after.wrong} wrong bookings.` : !r.changed.length ? 'Recovered. The ledger is identical.' : `Contained. ${moved} line${moved === 1 ? '' : 's'} went to a person instead, none was booked wrong.${gained ? ` ${gained} more ${gained === 1 ? 'was' : 'were'} booked than before.` : ''}`;
  const bad = r.log.events.filter(isBad).filter((e) => e.type !== 'item.held' && (e.type !== 'proposal.refused' || e.data.proposal.by === 'investigator'));
  const book = r.log.state.run.book;
  const lanes = (events, label) => { const s = strip(events); return h('div', { class: 'run' }, h('h3', {}, label), h('div', { class: 'tape' }, h('div', { class: 'lanes', style: { height: `${s.H}px` } }, s.used.map((l) => h('span', {}, LANE_NAMES[l]))), h('div', { class: 'track' }, s.svg))); };
  return [h('h2', {}, FAULTS[kind].name), h('p', { class: `big ${r.after.wrong ? 'bad' : ''}` }, verdict), h('p', {}, r.note),
    h('dl', { class: 'counts' }, count('Faults injected', r.hits), count('Booked right', `${r.after.right} (${r.before.right} without the fault)`), count('Left to a person', `${r.after.left} (${r.before.left})`), count('Booked wrong', r.after.wrong)),
    lanes(r.clean.events, `Undisturbed run, ${r.clean.events.length} events`), lanes(r.log.events, `With the fault, ${r.log.events.length} events`),
    bad.length ? h('details', { open: true }, h('summary', {}, `What went wrong on the way, ${bad.length} events`), h('ol', { class: 'errors' }, bad.slice(0, 40).map((e) => h('li', { value: e.n }, describe(e, book))))) : null];
}

export async function stressPage(root) {
  const out = h('div', { class: 'report', 'aria-live': 'polite' }, h('p', { class: 'quiet' }, 'Pick a fault. The whole crew runs again in this page with that fault switched on.'));
  const go = async (kind, btn) => {
    for (const b of root.querySelectorAll('.faults button')) b.removeAttribute('aria-pressed');
    btn.setAttribute('aria-pressed', 'true');
    put(out, h('p', { class: 'quiet' }, 'Running.'));
    await new Promise((r) => { setTimeout(r, 30); });
    try { put(out, report(kind, await breakIt(kind))); } catch (e) { put(out, h('p', { class: 'warn', role: 'alert' }, `The run failed: ${e.message}`)); }
  };
  put(root, h('div', { class: 'lead' }, h('h1', {}, 'Break it and watch the ledger.')),
    h('p', { class: 'intro' }, 'Sample month 1 with recorded model replies. The planner, the matchers, the tools and the verifier run live. If a fault leads to a question that was never asked in the recording, the model counts as silent and the line goes to a person.'),
    h('div', { class: 'split' }, h('ul', { class: 'faults' }, Object.entries(FAULTS).map(([k, f]) => h('li', {}, h('button', { type: 'button', 'data-fault': k, onclick: (e) => go(k, e.currentTarget) }, h('b', {}, f.name), h('span', {}, f.what))))), out));
}
