// Page state and wiring. The page holds one log; everything on screen is a view of it.

import { h, $, put, calm, download } from './dom.js';
import { Board } from './board.js';
import { Side } from './side.js';
import { Scrubber } from './scrub.js';
import { readerDialog, filesDialog, logDialog } from './dialogs.js';
import { stressPage } from './stress.js';
import { resultsPage } from './results.js';
import { howPage } from './how.js';
import { fold } from '../core/log.js';
import { readBook } from '../core/intake.js';
import { money } from '../core/money.js';
import { openRun, run, answer, resume } from '../agents/orchestrator.js';
import { Gateway } from '../models/gateway.js';
import { RecordedProvider } from '../models/providers.js';
import { makeMonth } from '../data/generate.js';

export const RECORDED_MODEL = 'qwen3-vl-4b-instruct';
const SAVE = 'counterfoil.run';
const cache = new Map();

export async function loadRecording(seed) {
  if (!cache.has(seed)) {
    const r = await fetch(`data/recordings/test-${seed}.${RECORDED_MODEL}.json`).catch(() => { throw new Error(`Sample month ${seed} needs a connection for its recorded replies. The month on screen is unchanged. Without a connection you can still run your files or a sample without a model.`); });
    if (!r.ok) throw new Error(`The recording for month ${seed} could not be loaded (${r.status}).`);
    cache.set(seed, await r.json());
  }
  return cache.get(seed);
}
export const sample = (seed) => makeMonth(seed, { split: 'test' });

const app = { log: null, month: null, seed: 1, reader: { kind: 'recorded' }, busy: null };
const board = new Board($('#board'), { onPick: pick });
const side = new Side($('#side'), { onAnswer, onPick: pick, onClose: () => pick(null) });
const scrub = new Scrubber($('#scrub'), { onMove });
scrub.onEnd = () => { if (!app.touched) setTimeout(() => setSorted(true), 500); };

const atEnd = () => scrub.at === app.log.events.length;

function onMove(n, event) {
  const s = n === app.log.events.length ? app.log.state : fold(app.log.events, n);
  app.view = s;
  board.show(s, event);
  side.show(s, board.selected, { live: atEnd() && !app.busy && Boolean(app.log.state.closed) });
  headline(s);
}

function headline(s) {
  const lines = Object.values(s.lines);
  const joined = lines.filter((l) => l.status === 'joined').length;
  const ask = Object.values(s.questions).filter((q) => !q.settled).length;
  const done = s.closed && atEnd();
  put($('#headline'), joined === 0 && !done ? 'Agents propose. Only arithmetic can accept.'
    : `${joined} of ${lines.length} bank lines joined to the cent. ${ask ? `${ask} question${ask > 1 ? 's' : ''} left for you.` : done ? 'Nothing left to ask.' : ''}`);
}

function pick(id) {
  app.touched = true;
  side.note = null;
  board.pick(id);
  side.show(app.view, id, { live: atEnd() && !app.busy && Boolean(app.log.state.closed) });
  if (!id) return;
  board.reveal(id);
  if (matchMedia('(max-width: 900px)').matches) $('#side').scrollIntoView({ behavior: calm() ? 'auto' : 'smooth', block: 'start' });
}

function setSorted(on) {
  board.sorted = on;
  board.show(app.view, board.event);
  sortLabel();
}
const sortLabel = () => { const b = $('#sortbtn'); if (b) b.textContent = board.sorted ? 'Show file order' : 'Line up matches'; };

async function onAnswer(about, index) {
  const got = answer(app.log, about, index);
  if (!got.ok) { side.note = got.detail; side.show(app.view, about, { live: true }); return; }
  const env = { gateway: app.reader.kind === 'none' ? null : silent() };
  await run(app.log, env); // whatever follows from the answer is done by rules, no model is asked again
  save();
  scrub.load(app.log.events, app.log.state.run.book);
  scrub.go(app.log.events.length);
}

/** After an answer, open cases are finished without new questions to a model. */
const silent = () => ({ down: false, ask: async () => ({ ok: false, notes: [], error: { kind: 'closed' } }) });

function save() {
  try { localStorage.setItem(SAVE, JSON.stringify(app.log.events)); } catch { /* storage is full or blocked, the run still works */ }
}

const READER = {
  recorded: (r) => `Replies recorded on ${r.recorded} from ${r.model}, a real run. Everything else is computed here, now.`,
  none: () => 'No model in use. Rules and sums only.',
};

function sourceLine(text) {
  const m = app.month;
  put($('#source'), h('span', {}, m.synthetic ? `${m.period}, invented company and data. ` : 'Your files, read in this page only. '), h('span', { id: 'reading' }, text));
}

/** Starts a run and shows it: recorded and rule-only runs are played, live runs are followed. */
export async function start({ month, seed, reader }) {
  if (reader.kind === 'recorded') await loadRecording(seed); // before anything on screen changes
  app.busy?.abort();
  scrub.stop();
  const ctl = new AbortController();
  Object.assign(app, { month, seed, reader, touched: false });
  board.sorted = false;
  board.selected = null;
  side.note = null;
  const book = readBook(month.files, month.policy);
  if (!book.lines.length) throw new Error(book.issues[0] ? `The bank file could not be read. ${book.issues[0].why}` : 'The bank file has no lines.');
  const log = openRun(book, { id: seed ? `test-${seed}` : 'own-files', reader: reader.name ?? reader.kind });
  app.log = log;
  board.load(book);
  let gateway = null;
  let replay = false;
  if (reader.kind === 'recorded') {
    const rec = await loadRecording(seed);
    gateway = new Gateway(new RecordedProvider(rec));
    sourceLine(READER.recorded(rec));
    replay = true;
    app.recording = rec;
  } else if (reader.kind === 'none') { sourceLine(READER.none()); replay = true; } else {
    gateway = new Gateway(reader.provider, { deadline: 90000, signal: ctl.signal });
    sourceLine(`Live: ${reader.provider.name}.`);
  }
  toolbar();
  sortLabel();
  fitSide();
  if (replay) {
    await run(log, { gateway });
    if (reader.kind === 'recorded') for (const e of log.events) if (app.recording.meta?.[e.n]) e.meta = app.recording.meta[e.n];
    save();
    scrub.load(log.events, book);
    if (location.hash.includes('still')) { scrub.go(log.events.length); setSorted(true); } else scrub.start(1);
    issues(book);
    return;
  }
  await follow(log, gateway, ctl);
}

/** Runs with a real model. The page shows each step as it lands in the log, and saves it. */
async function follow(log, gateway, ctl) {
  const book = log.state.run.book;
  app.busy = ctl;
  let lastSave = 0;
  scrub.load(log.events, book);
  scrub.go(log.events.length);
  const off = log.onEvent(() => {
    if (performance.now() - lastSave > 400) { save(); lastSave = performance.now(); }
  });
  const refresh = async () => { scrub.load(log.events, book); scrub.go(log.events.length); await new Promise((r) => { setTimeout(r, 16); }); };
  toolbar();
  const status = (p) => {
    if (!app.touched && p.line && p.line !== board.selected) { board.selected = p.line; scrub.go(scrub.at); } // the panel follows the model
    const r = $('#reading'); if (r) r.textContent = p.role === 'planner' ? `Live: ${app.reader.provider.name} is reading ${p.lines.length} leftover lines.` : `Live: ${app.reader.provider.name} is on ${p.line}, step ${p.step}.`;
  };
  try {
    await run(log, { gateway, width: app.reader.width ?? 1, signal: ctl.signal, pause: refresh, progress: status });
    const st = gateway.stats;
    sourceLine(`Live run with ${app.reader.provider.name}: ${st.calls} questions, ${Math.round(st.ms / 1000)} s of model time, ${st.failed} failed.`);
  } catch (e) {
    if (!ctl.signal.aborted) sourceLine(`The run stopped: ${e.message}`);
    else sourceLine(`Stopped after event ${log.events.length}. The log is saved, you can resume.`);
  } finally {
    off();
    app.busy = null;
    if (!app.touched) board.selected = null;
    save();
    await refresh();
    issues(book);
    toolbar();
    setSorted(Boolean(log.state.closed));
  }
}

function issues(book) {
  if (book.issues.length) $('#source').append(h('span', { class: 'warn' }, ` ${book.issues.length} rows could not be read: ${book.issues.slice(0, 3).map((i) => `${i.file} row ${i.row ?? '?'}`).join(', ')}. Fix them in the file and load it again.`));
}

const fail = (e) => { put($('#source'), h('span', { class: 'warn', role: 'alert' }, e.message)); toolbar(); };
const go = (o) => start(o).catch(fail);

function toolbar() {
  const months = h('select', { 'aria-label': 'Month', onchange: (e) => go({ seed: Number(e.target.value), month: sample(Number(e.target.value)), reader: app.reader.provider ? { kind: 'recorded' } : app.reader }) },
    app.seed ? null : h('option', { value: '', selected: true }, 'Your files'),
    [1, 2, 3, 4, 5, 6, 7, 8].map((n) => h('option', { value: n, selected: n === app.seed }, `Sample month ${n}`)));
  put($('#tools'), months,
    h('button', { type: 'button', onclick: () => readerDialog({ app, onRun: go }) }, { recorded: 'Recorded model', none: 'No model' }[app.reader.kind] ?? 'Live model'),
    h('button', { type: 'button', onclick: () => filesDialog({ app, onRun: go }) }, 'Your files'),
    h('button', { type: 'button', onclick: () => logDialog({ app, onOpen: open, exportCsv }) }, 'Log'),
    app.busy ? h('button', { type: 'button', class: 'strong', onclick: () => app.busy.abort() }, 'Stop') : null,
    !app.busy && app.log && !app.log.state.closed && app.reader.provider ? h('button', { type: 'button', class: 'strong', onclick: again }, 'Resume') : null);
  if (!$('#sortbtn')) $('.lead').append(h('button', { type: 'button', id: 'sortbtn', class: 'quietbtn', onclick: () => { app.touched = true; setSorted(!board.sorted); } }, 'Line up matches'));
}

/** Continues a stopped live run from its saved events. */
async function again() {
  try {
    app.log = resume(app.log.events);
    const ctl = new AbortController();
    await follow(app.log, new Gateway(app.reader.provider, { deadline: 90000, signal: ctl.signal }), ctl);
  } catch (e) { fail(e); }
}

/** Opens a saved log. Its seals are checked before anything is shown. */
export function open(events) {
  const log = resume(events);
  app.busy?.abort();
  scrub.stop();
  const book = log.state.run.book;
  Object.assign(app, { log, month: { synthetic: /^test-/.test(log.state.run.id), period: 'Opened log', files: null, policy: book.policy }, seed: null, reader: { kind: 'none' }, touched: true });
  board.selected = null;
  board.sorted = true;
  board.load(book);
  sourceLine(`Opened from a file. All ${events.length} seals hold.`);
  return run(log, { gateway: null }).then(() => { toolbar(); scrub.load(log.events, book); scrub.go(log.events.length); });
}

function exportCsv() {
  const s = app.log.state;
  const q = (v) => (/[",\n]/.test(v) || /^[=+\-@]/.test(v) ? `"${(/^[=+@]/.test(v) ? `'${v}` : v).replace(/"/g, '""')}"` : v);
  const rows = [['line', 'date', 'bank text', 'amount', 'status', 'document', 'party', 'applied', 'currency', 'fee or discount', 'proof event', 'question or answer']];
  for (const id of s.lineOrder) {
    const l = s.lines[id];
    const p = s.proofs[id];
    const ask = s.questions[id];
    const base = [id, l.date, l.text, money(l.amount).replace('\u2212', '-').replace(/,/g, ''), l.status];
    const tail = [p ? String(p.n) : '', ask ? ask.answer ?? ask.text : ''];
    if (!p?.proposal.book?.length) rows.push([...base, p?.proposal.charge ?? '', '', '', '', '', ...tail]);
    else p.proposal.book.forEach((b, i) => rows.push([...base, s.docs[b.doc].number, s.docs[b.doc].partyName, money(b.apply).replace(/,/g, ''), s.docs[b.doc].ccy, i ? '' : money(p.proof.sums.adjust).replace(/,/g, ''), ...tail]));
  }
  download('counterfoil-ledger.csv', rows.map((r) => r.map(q).join(',')).join('\n'), 'text/csv');
}

const PAGES = { ledger: null, stress: stressPage, results: resultsPage, how: howPage };
function route() {
  const name = location.hash.slice(1).split('/')[0];
  const page = name in PAGES ? name : 'ledger';
  for (const p of Object.keys(PAGES)) $(`#page-${p}`).hidden = p !== page;
  for (const a of document.querySelectorAll('.top nav a')) { if (a.hash === `#${page}`) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); }
  document.body.dataset.page = page;
  if (page !== 'ledger') scrub.stop();
  const el = $(`#page-${page}`);
  if (PAGES[page] && !el.childElementCount) PAGES[page](el).catch((e) => put(el, h('p', { class: 'warn', role: 'alert' }, `This page could not be loaded. ${e.message}`)));
  if (page === 'ledger' && app.view) board.thread();
  scrollTo(0, 0);
}
/** The panel ends above the scrubber, wherever the page is scrolled to. */
function fitSide() {
  const el = $('#side');
  const wide = matchMedia('(min-width: 901px)').matches;
  el.style.maxHeight = wide ? `${innerHeight - Math.max(0, el.getBoundingClientRect().top) - $('#scrub').offsetHeight}px` : '';
}
for (const t of ['scroll', 'resize']) addEventListener(t, fitSide, { passive: true });
addEventListener('hashchange', route);
addEventListener('keydown', (e) => { if (e.key === 'Escape' && board.selected && !$('#dialog').open) pick(null); });
document.fonts.ready.then(() => board.thread());

route();
const wanted = Number(new URLSearchParams(location.search).get('month'));
const first = wanted >= 1 && wanted <= 8 ? wanted : 1;
go({ seed: first, month: sample(first), reader: { kind: 'recorded' } });
