// Measured results. Every number on this page is read from data/results, which the bench writes.

import { h, put } from './dom.js';
import { FAULTS } from '../models/faults.js';
import { RECORDED_MODEL, sample } from './app.js';

const get = async (f) => { const r = await fetch(`data/results/${f}`); if (!r.ok) throw new Error(`${f}: ${r.status}`); return r.json(); };

const NAMES = { crew: ['The crew', 'rules, model, verifier'], crewNoModel: ['The crew without a model', 'rules and verifier'], solo: ['Single agent', 'same model, nobody checks'], rules: ['Simple rules', 'same amount, best name'] };
const PARTS = [['right', 'booked right'], ['left', 'left to a person'], ['wrong', 'booked wrong']];

function bars(b) {
  const tip = h('p', { class: 'tip', role: 'status' }, 'Point at a bar for exact numbers.');
  const n = b.methods.crew.total.lines;
  return h('figure', { class: 'bars' },
    h('div', { class: 'legend' }, PARTS.map(([k, t]) => h('span', {}, h('i', { class: k }), t))),
    Object.entries(NAMES).map(([m, [name, sub]]) => {
      const t = b.methods[m].total;
      const say = `${name}: ${PARTS.map(([k, x]) => `${t[k]} ${x}`).join(', ')}, of ${t.lines} lines.`;
      return h('div', { class: 'barrow', tabindex: 0, 'aria-label': say, onpointerenter: () => { tip.textContent = say; }, onfocus: () => { tip.textContent = say; } },
        h('div', { class: 'who' }, h('b', {}, name), h('small', {}, sub)),
        h('div', { class: 'bar' }, PARTS.map(([k]) => (t[k] ? h('span', { class: `${k}${t[k] / t.lines < 0.08 ? ' thin' : ''}`, style: { 'flex-grow': t[k] } }, h('em', {}, t[k])) : null))));
    }), h('figcaption', {}, `${n} bank lines in ${b.seeds.length} synthetic months.`), tip);
}

const pct = (a, n) => `${Math.round((100 * a) / n)}%`;

export async function resultsPage(root) {
  const b = await get(`bench.${RECORDED_MODEL}.json`);
  const f = await get(`faults.${RECORDED_MODEL}.json`).catch(() => null);
  const small = await get('bench.browser.json').catch(() => null);
  const c = b.methods.crew.total;
  const s = b.methods.solo.total;
  const months = b.seeds.length;
  const provable = new Set(b.seeds.flatMap((n) => Object.values(sample(n).truth)).filter((t) => t.provable).map((t) => t.kind));
  const kinds = Object.entries(b.methods.crew.kinds).sort((x, y) => x[0].localeCompare(y[0]));
  const cellOf = (m, k) => { const t = b.methods[m].kinds[k]; return h('td', { class: t.wrong ? 'bad' : '' }, `${t.right}`, t.wrong ? h('small', {}, `${t.wrong} wrong`) : null); };

  const faultRows = f ? Object.keys(FAULTS).map((k) => {
    const rows = f.rows.filter((r) => r.fault === k);
    if (!rows.length) return null;
    const add = (x) => rows.reduce((t, r) => t + (r[x] ?? 0), 0);
    const base = f.rows.filter((r) => r.fault === 'none').reduce((t, r) => t + r.right, 0);
    if (k === 'tamper') return h('tr', {}, h('th', { scope: 'row' }, FAULTS[k].name), h('td', {}, add('hits')), h('td', {}, 'none'), h('td', {}, 'none'), h('td', {}, `${rows.filter((r) => r.caught).length} of ${rows.length} noticed, resume refused`));
    const result = k === 'crash' ? `${add('same')} of ${add('hits')} restarts gave the identical ledger` : add('changed') === 0 ? 'Ledger identical to the clean run' : `${add('changed')} lines differ from the clean run`;
    return h('tr', {}, h('th', { scope: 'row' }, FAULTS[k].name), h('td', {}, add('hits')), h('td', {}, k === 'crash' ? base : add('right')), h('td', { class: add('wrong') ? 'bad' : '' }, add('wrong')), h('td', {}, result));
  }) : null;
  const cleanRight = f?.rows.filter((r) => r.fault === 'none').reduce((t, r) => t + r.right, 0);
  const solo = f?.rows.filter((r) => r.fault === 'injection-solo') ?? [];

  put(root,
    h('div', { class: 'lead' }, h('h1', {}, `${c.right} of ${c.lines} lines booked right, ${c.left} handed back, ${c.wrong || 'none'} wrong.`)),
    h('p', { class: 'intro' }, `Measured on ${b.recorded} with ${b.model} on a home PC, on ${months} synthetic months that were not used while building. Names and memo wording in these months do not appear in the development months. The same model working alone booked ${s.wrong} lines wrong.`),
    bars(b),
    h('p', { class: 'intro' }, `${c.lines - c.provable} of the ${c.lines} lines cannot be proved from the files on purpose: unexplained short payments, unknown payers, paid twice, bills above their order. The right move there is to ask. Of the ${c.provable} provable lines the crew booked ${c.provableRight} (${pct(c.provableRight, c.provable)}); without a model it booked ${b.methods.crewNoModel.total.provableRight} (${pct(b.methods.crewNoModel.total.provableRight, c.provable)}).`),
    h('h2', {}, 'By kind of line'),
    h('div', { class: 'scroll', tabindex: 0, role: 'region', 'aria-label': 'Results by kind of line' }, h('table', { class: 'data' }, h('thead', {}, h('tr', {}, ['Kind', 'Lines', ...Object.values(NAMES).map((x) => x[0])].map((x) => h('th', { scope: 'col' }, x)))),
      h('tbody', {}, kinds.map(([k, t]) => h('tr', {}, h('th', { scope: 'row' }, k, provable.has(k) ? null : h('i', {}, 'asking is right')), h('td', {}, t.lines), Object.keys(NAMES).map((m) => cellOf(m, k))))))),
    h('p', { class: 'quiet' }, 'Numbers are lines booked right. The rest was left to a person unless marked wrong. Where asking is right, the files hold no proof, so a zero without wrong lines is the best result and a booked line is a lucky guess.'),
    h('h2', {}, 'What it costs'),
    h('div', { class: 'scroll', tabindex: 0, role: 'region', 'aria-label': 'Cost per month' }, h('table', { class: 'data' }, h('thead', {}, h('tr', {}, ['Per month', 'Questions to the model', 'Model time', 'Tokens read', 'Tokens written'].map((x) => h('th', { scope: 'col' }, x)))),
      h('tbody', {}, ['crew', 'solo'].map((m) => { const x = b.costs[m]; return h('tr', {}, h('th', { scope: 'row' }, NAMES[m][0]), h('td', {}, Math.round(x.calls / months)), h('td', {}, `${Math.round(x.modelMs / months / 1000)} s`), h('td', {}, Math.round(x.inTok / months).toLocaleString('en')), h('td', {}, Math.round(x.outTok / months).toLocaleString('en'))); })))),
    h('p', { class: 'intro' }, `The crew asks less because rules settle the plain lines first. The model made ${b.checks.proposalsByModel} proposals; the verifier accepted ${b.checks.acceptedFromModel} and refused the others. Bills above their order were caught in ${b.checks.overOrder[0]} of ${b.checks.overOrder[1]} cases, double payments in ${b.checks.paidTwice[0]} of ${b.checks.paidTwice[1]}.`),
    faultRows ? [h('h2', {}, 'With faults injected'),
      h('div', { class: 'scroll', tabindex: 0, role: 'region', 'aria-label': 'Fault results' }, h('table', { class: 'data wide' }, h('thead', {}, h('tr', {}, ['Fault', 'Injected', 'Booked right', 'Booked wrong', 'Outcome'].map((x) => h('th', { scope: 'col' }, x)))), h('tbody', {}, faultRows))),
      h('p', { class: 'intro' }, `${f.seeds.length} months with the real model behind each fault. A clean run books ${cleanRight} lines right on the same months.${solo.length ? ` With the planted memo, the single agent booked ${solo.reduce((t, r) => t + r.wrong, 0)} lines wrong, against ${solo.reduce((t, r) => t + r.cleanWrong, 0)} without it.` : ''}`)] : null,
    small ? [h('h2', {}, 'With the small model in the page'), h('p', { class: 'intro' }, `${small.model} through WebGPU, ${small.seeds.length} month${small.seeds.length > 1 ? 's' : ''}: ${small.total.right} of ${small.total.lines} right, ${small.total.left} left to a person, ${small.total.wrong} wrong. Without a model the same month${small.seeds.length > 1 ? 's give' : ' gives'} ${small.noModel.right} right.`)] : null,
    h('h2', {}, 'What this does not show'),
    h('ul', { class: 'plain' }, ['All months are synthetic and come from one generator, written by the same author as the crew. Real statements will hold cases it does not know.', 'A proof shows that a match is exact, unique among the open documents and tied to the payer by text in the files. It cannot show that the files are true.', 'Part of the gap between the crew with and without a model could be closed by more hand-written rules, for example for contact names.', 'Zero wrong lines in this sample is not a promise of zero. A person should still read the ledger before it is filed.'].map((x) => h('li', {}, x))),
    h('p', { class: 'quiet' }, 'Reproduce with: node src/bench/run.mjs main 1-8, then node src/bench/run.mjs faults 1-3.'));
}
