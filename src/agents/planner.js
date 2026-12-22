// The planner decides what happens next. The schedule itself is code and follows from the state alone,
// which is what makes a crashed run resumable. A model is used for one thing: a single batched reading of
// the leftover bank text, so that every later question to a model can stay small.

import { planRequest } from './prompts.js';

export const BATCH = 12;

export const unsolved = (s) => s.lineOrder.map((id) => s.lines[id]).filter((l) => l.status === 'open' || l.status === 'asked');
const openLines = (s) => s.lineOrder.map((id) => s.lines[id]).filter((l) => l.status === 'open');
export const answers = (s) => Object.values(s.questions).filter((q) => q.answer).length;

/** The match is known and only a control stands in the way, so there is nothing for a model to find. */
const needsApproval = (s, id) => (s.refused[id] ?? []).some((r) => ['over_po', 'no_po', 'po_party'].includes(r.verdict.reason));

/** The next piece of work, from the state and nothing else. */
export function next(s, { hasModel, repeats, width }) {
  const hold = repeats.find((r) => !s.questions[r.item]);
  if (hold) return { do: 'hold', repeat: hold };
  if (s.swept < s.version) return { do: 'sweep' };
  const open = openLines(s);
  const model = hasModel && !s.modelDown;
  if (model && !s.planned && open.length) return { do: 'plan', lines: open };
  if (model) {
    const todo = open.filter((l) => !s.cases[l.id] && !needsApproval(s, l.id));
    if (todo.length) return { do: 'cases', lines: wave(s, todo, width) };
  }
  const ask = open[0];
  if (ask) return { do: 'ask', line: ask };
  if (!s.closed || s.closed.version !== s.version || s.closed.answers !== answers(s)) return { do: 'close' };
  return { do: 'rest' };
}

const ORDER = { one: 0, part: 1, several: 2, unknown: 3 };

/** Cases that can run side by side: different parties, so they do not compete for the same documents. */
export function wave(s, todo, width) {
  const ranked = [...todo].sort((a, b) => (ORDER[s.hints[a.id]?.kind] ?? 3) - (ORDER[s.hints[b.id]?.kind] ?? 3) || a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  const out = [];
  const taken = new Set();
  for (const l of ranked) {
    const party = s.hints[l.id]?.party ?? '?';
    if (out.length === width) break;
    if (taken.has(party) || (party === '?' && out.length)) continue;
    taken.add(party);
    out.push(l.id);
    if (party === '?') break;
  }
  return out;
}

/** One batched reading of the leftovers. Any answer that names an unknown line or party is dropped. */
export async function plan(env, log, lines) {
  const s = log.state;
  const contacts = {};
  for (const id of s.docOrder) { const d = s.docs[id]; if (d.contact) (contacts[d.party] ??= new Set()).add(d.contact); }
  const hints = {};
  const events = [];
  let dropped = 0;
  for (const side of ['in', 'out']) {
    const mine = lines.filter((l) => (l.amount > 0 ? 'in' : 'out') === side);
    const parties = Object.values(s.parties).filter((p) => p.side === side).map((p) => ({ id: p.id, name: p.name, contacts: contacts[p.id] ? [...contacts[p.id]] : undefined }));
    for (let i = 0; i < mine.length; i += BATCH) {
      const part = mine.slice(i, i + BATCH);
      env.progress?.({ role: 'planner', lines: part.map((l) => l.id) });
      const got = await env.gateway.ask(planRequest(s, part, parties));
      for (const n of got.notes) events.push(['model.failed', n]);
      if (!got.ok) continue;
      events.push(['model.replied', { step: 1, key: got.key, reply: got.value }, got.meta]);
      for (const h of got.value.lines) {
        const known = part.some((l) => l.id === h.line);
        if (!known) { dropped += 1; continue; }
        const party = parties.some((p) => p.id === h.party) ? h.party : undefined;
        if (!party && h.party !== 'none') dropped += 1;
        hints[h.line] = { party, kind: h.kind };
      }
    }
  }
  for (const [type, data, meta] of events) log.append(type, 'planner', data, meta);
  log.append('plan.made', 'planner', { hints, dropped, lines: lines.map((l) => l.id) });
}
