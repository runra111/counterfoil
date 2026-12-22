// Three dialogs: who reads the memos, which files, and the event log itself.

import { h, $, put, download } from './dom.js';
import { OllamaProvider, ClaudeProvider, BrowserProvider } from '../models/providers.js';
import { EventLog } from '../core/log.js';
import { POLICY } from '../data/generate.js';

const box = () => $('#dialog');
const close = () => box().close();
function openWith(title, ...body) {
  const d = box();
  put(d, h('form', { method: 'dialog', class: 'head' }, h('h2', { id: 'dtitle' }, title), h('button', { value: 'x' }, 'Close')), ...body);
  d.setAttribute('aria-labelledby', 'dtitle');
  if (!d.open) d.showModal();
}

let claude = null; // the provider with the key lives here until the page is closed
let inPage = null;
const loadSdk = () => import('../../vendor/anthropic.js');
const loadWebLlm = () => import('../../vendor/web-llm.js');

export function readerDialog({ app, onRun }) {
  const month = app.month;
  const again = (reader) => { close(); onRun({ month, seed: app.seed, reader }); };
  const say = h('p', { class: 'warn', role: 'status' });
  const model = h('input', { type: 'text', value: 'qwen3-vl:4b-instruct', list: 'ollama-models', 'aria-label': 'Ollama model' });
  const models = h('datalist', { id: 'ollama-models' });
  const key = h('input', { type: 'password', autocomplete: 'off', spellcheck: 'false', 'aria-label': 'Anthropic API key', placeholder: claude ? 'Key is in memory' : 'API key' });
  const which = h('select', { 'aria-label': 'Claude model' }, [['claude-opus-5-6', 'Claude Opus 5.6'], ['claude-sonnet-5-6', 'Claude Sonnet 5.6'], ['claude-haiku-5-5', 'Claude Haiku 5.5']].map(([v, t]) => h('option', { value: v }, t)));
  const bar = h('progress', { max: 1, value: 0, hidden: true, 'aria-label': 'Model download' });

  const ollama = async () => {
    const p = new OllamaProvider({ model: model.value.trim() });
    say.textContent = 'Looking for Ollama on this computer.';
    try {
      const names = await p.list();
      put(models, names.map((n) => h('option', { value: n })));
      if (!names.includes(p.model)) { say.textContent = `Ollama has no model called ${p.model}. It has: ${names.join(', ') || 'none'}.`; return; }
      again({ kind: 'live', provider: p, name: p.name });
    } catch { say.textContent = 'No answer from localhost:11434. Start Ollama. If this page is not served from localhost, also set OLLAMA_ORIGINS to its address and allow local network access.'; }
  };
  const cloud = () => {
    if (key.value) claude = key.value.trim();
    if (!claude) { say.textContent = 'Paste a key first.'; key.focus(); return; }
    const p = new ClaudeProvider({ key: claude, model: which.value, load: loadSdk });
    key.value = '';
    again({ kind: 'live', provider: p, name: p.name, width: 4 });
  };
  const local = async () => {
    bar.hidden = false;
    say.textContent = 'Downloading the model from Hugging Face, about 1 GB the first time.';
    inPage ??= new BrowserProvider({ load: loadWebLlm, onProgress: (x) => { bar.value = x.progress; say.textContent = x.text; } });
    try { await inPage.ready(); again({ kind: 'live', provider: inPage, name: inPage.name }); } catch (e) { inPage = null; bar.hidden = true; say.textContent = `The model could not start: ${e.message}`; }
  };

  openWith('Who reads the memos?',
    h('p', {}, 'Rules and sums settle most lines. A language model only reads what is left, and whatever it proposes goes through the same verifier.'), say, bar,
    h('ul', { class: 'choices' },
      app.seed ? h('li', {}, h('div', {}, h('h3', {}, 'Recorded replies'), h('p', {}, 'Real answers of qwen3-vl 4B, saved from a run on a home PC. The crew and the verifier run live on top of them.')), h('button', { type: 'button', onclick: () => again({ kind: 'recorded' }) }, 'Use recorded replies')) : null,
      h('li', {}, h('div', {}, h('h3', {}, 'No model'), h('p', {}, 'Rules and sums only. More questions will reach you.')), h('button', { type: 'button', onclick: () => again({ kind: 'none' }) }, 'Run without a model')),
      h('li', {}, h('div', {}, h('h3', {}, 'Ollama on this computer'), h('p', {}, 'Free and private. Nothing leaves your machine.'), model, models), h('button', { type: 'button', onclick: ollama }, 'Run with Ollama')),
      h('li', {}, h('div', {}, h('h3', {}, 'A small model in this page'), h('p', {}, 'Qwen2.5 1.5B through WebGPU, about 1 GB on first use. Weak, so expect more questions.')), h('button', { type: 'button', onclick: local }, 'Download and run')),
      h('li', {}, h('div', {}, h('h3', {}, 'Claude with your key'), h('p', {}, 'The key stays in the memory of this page. It is not saved, and the page may only talk to api.anthropic.com with it. Bank text of the open cases is sent there.'), key, which), h('button', { type: 'button', onclick: cloud }, 'Run with Claude'))));
}

const FILES = [['bank', 'Bank statement', 'CSV with date, payer or details, amount'], ['invoices', 'Invoices you sent', 'CSV with number, customer, date, total'], ['bills', 'Bills you received', 'Pasted text, bills separated by a line of dashes'], ['orders', 'Purchase orders', 'CSV with number, supplier, total']];

export function filesDialog({ app, onRun }) {
  const say = h('p', { class: 'warn', role: 'status' });
  const areas = {};
  const fields = FILES.map(([k, name, hint]) => {
    const area = h('textarea', { rows: 5, spellcheck: 'false', wrap: 'off', id: `f-${k}` });
    area.value = app.month.files?.[k] ?? '';
    areas[k] = area;
    const file = h('input', { type: 'file', class: 'unseen', accept: '.csv,.txt,.tsv,text/*', 'aria-label': `Choose a file: ${name}`, onchange: async () => { const f = file.files[0]; if (!f) return; if (f.size > 2e6) { say.textContent = `${f.name} is larger than 2 MB.`; return; } area.value = await f.text(); } });
    return h('div', { class: 'file' }, h('label', { for: `f-${k}` }, name), h('small', {}, hint), area, h('label', { class: 'pickfile' }, 'Choose a file', file));
  });
  const policy = h('textarea', { rows: 9, spellcheck: 'false', id: 'f-policy' });
  policy.value = JSON.stringify(app.month.policy ?? { ...POLICY, rates: {} }, null, 1);
  openWith('Files of the month',
    h('p', {}, 'The files stay in this page. The bank currency is EUR in this version. The fields show the month that is open now, so you can edit a sample and break it.'),
    say, h('div', { class: 'files' }, fields, h('div', { class: 'file' }, h('label', { for: 'f-policy' }, 'Fees, account rules and exchange rates'), h('small', {}, 'JSON. Fees in cents, share in basis points.'), policy)),
    h('div', { class: 'row' }, h('button', { type: 'button', class: 'strong', onclick: () => {
      let rules;
      try { rules = JSON.parse(policy.value); if (!Array.isArray(rules.charges) || !rules.rates) throw new Error('it needs "charges" and "rates"'); for (const c of rules.charges) RegExp(c.match); } catch (e) { say.textContent = `The rules could not be read: ${e.message}`; return; }
      const files = Object.fromEntries(Object.entries(areas).map(([k, a]) => [k, a.value]));
      if (!files.bank.trim()) { say.textContent = 'A bank statement is needed.'; return; }
      close();
      onRun({ month: { files, policy: rules, synthetic: false, period: 'Your files' }, seed: null, reader: app.reader.provider ? app.reader : { kind: 'none' } });
    } }, app.reader.provider ? `Run with ${app.reader.provider.name}` : 'Run without a model'),
    h('button', { type: 'button', onclick: () => { for (const [k] of FILES) areas[k].value = ''; policy.value = JSON.stringify({ ...POLICY, rates: {} }, null, 1); } }, 'Clear all')));
}

export function logDialog({ app, onOpen, exportCsv }) {
  const ev = app.log.events;
  const say = h('p', { role: 'status' });
  const bad = EventLog.check(ev);
  const file = h('input', { type: 'file', class: 'unseen', accept: '.json', 'aria-label': 'Open a saved log', onchange: async () => {
    try { const list = JSON.parse(await file.files[0].text()); await onOpen(list); close(); } catch (e) { say.className = 'warn'; say.textContent = `Not opened: ${e.message}`; }
  } });
  const saved = () => { try { return JSON.parse(localStorage.getItem('counterfoil.run')); } catch { return null; } };
  const last = saved();
  openWith('Event log',
    h('p', {}, `${ev.length} events. Each one is sealed with SHA-256 over its content and the seal before it. ${bad === null ? 'All seals hold.' : `The chain breaks at event ${bad}.`}`),
    h('p', { class: 'seal' }, `Last seal ${ev[ev.length - 1].hash.slice(0, 32)}`), say,
    h('div', { class: 'row' },
      h('button', { type: 'button', onclick: () => download('counterfoil-log.json', JSON.stringify(ev, null, 1), 'application/json') }, 'Save the log'),
      h('button', { type: 'button', onclick: exportCsv }, 'Save the ledger as CSV'),
      last?.length ? h('button', { type: 'button', onclick: async () => { try { await onOpen(last); close(); } catch (e) { say.className = 'warn'; say.textContent = `Not opened: ${e.message}`; } } }, `Reopen the last saved run (${last.length} events)`) : null),
    h('label', { class: 'pickfile' }, 'Open a saved log', file));
}
