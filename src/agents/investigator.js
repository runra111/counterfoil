// The investigator reads what simple matching could not. It works on a private copy of the state,
// may use tools, and hears back from the verifier when a proposal is refused.

import { shortlist } from './matchers.js';
import { verify, termsDiscount, processorFee, lesson, rateFor } from './verifier.js';
import { INVESTIGATOR_SYSTEM, STEP_SCHEMA, caseMessage } from './prompts.js';
import { convert, parseAmount, money, sum } from '../core/money.js';
import { fold, numberKey } from '../core/names.js';
import { useTool } from './tools.js';

export const MAX_STEPS = 4;

/** Turns a reply into a proposal. The model names documents, all amounts are worked out here. */
export function toProposal(state, line, reply, by = 'investigator') {
  const side = line.amount > 0 ? 'in' : 'out';
  const docs = [];
  for (const x of reply.docs) {
    const id = fold(x.doc).trim();
    const d = state.docs[id] ?? Object.values(state.docs).find((y) => y.side === side && numberKey(y.number) && numberKey(y.number) === numberKey(id));
    if (!d) return { error: `There is no document "${String(x.doc).slice(0, 20)}".` };
    if (!docs.some((y) => y.d === d)) docs.push({ d, pay: String(x.pay).trim().toLowerCase() });
  }
  if (!docs.length) return { error: 'A proposal needs at least one document.' };
  const less = fold(reply.less ?? 'none').trim();
  const policy = state.run.book.policy;
  const adjust = [];
  if (/WIRE/.test(less)) adjust.push({ type: 'wire', amount: policy.wireFee });
  else if (/PROCESSOR/.test(less)) adjust.push({ type: 'processor', amount: sum(docs.map((x) => processorFee(state, x.d))) });
  else if (/DISCOUNT/.test(less)) adjust.push({ type: 'discount', amount: sum(docs.map((x) => termsDiscount(x.d, line.date))) });
  else { const n = parseAmount(less); if (n) adjust.push({ type: 'stated', amount: Math.abs(n) }); }
  const target = Math.abs(line.amount) + sum(adjust.map((a) => a.amount));
  const book = docs.map(({ d, pay }) => ({ doc: d.id, d, apply: /^(all|full)/.test(pay) ? d.open : /^rest/.test(pay) ? null : Math.abs(parseAmount(pay) ?? NaN) }));
  if (book.some((b) => Number.isNaN(b.apply))) return { error: 'Write pay as "all", "rest" or an amount such as "300.00".' };
  const rest = book.filter((b) => b.apply === null);
  if (rest.length > 1) return { error: 'Only one document can take the rest.' };
  if (rest.length) {
    if (rest[0].d.ccy !== state.run.book.base) return { error: '"rest" only works for documents in the bank currency.' };
    const used = sum(book.filter((b) => b.apply !== null).map((b) => convert(b.apply, rateFor(state, b.d.ccy, line.date) ?? '1') * (b.d.kind === 'credit' ? -1 : 1)));
    rest[0].apply = target - used;
    if (rest[0].apply > rest[0].d.open) rest[0].apply = rest[0].d.open;
  }
  const quotes = reply.bank_quote && reply.book_quote
    ? docs.filter(({ d }) => [d.partyName, d.contact, d.desc, d.number].some((f) => fold(f).includes(fold(reply.book_quote).trim())))
      .map(({ d }) => ({ line: reply.bank_quote, book: reply.book_quote, doc: d.id }))
    : [];
  return { proposal: { line: line.id, by, book: book.map(({ doc, apply }) => ({ doc, apply })), adjust, ...(quotes.length ? { quotes } : {}) } };
}

const advice = (v, state) => {
  if (v.reason === 'gap') {
    const g = v.more.gap;
    return g < 0 ? `The documents are ${money(-g)} more than the line. Is there a fee, a discount or a part payment?` : `The line is ${money(g)} more than the documents. Another document may be missing.`;
  }
  if (v.reason === 'ambiguous') return `${v.detail} Rivals: ${v.more.rivals.map((r) => r.join(' + ')).join('; ')}. Quote words that stand only on your document, or ask.`;
  if (v.reason === 'over') return `${v.detail} Open: ${money(v.more.open)}. You used ${money(v.more.apply)}.`;
  if (v.reason === 'unused') return `${v.detail} Those are ${v.more.docs.map((id) => state.docs[id].id).join(', ')}.`;
  return v.detail;
};

export async function investigate(env, fork, lineId) {
  const s = fork.state;
  const line = s.lines[lineId];
  const hint = s.hints[lineId];
  const docs = shortlist(s, line, hint);
  fork.append('case.opened', 'planner', { line: lineId, hint: hint ?? null, shown: docs.map((d) => d.id) });
  const sums = useTool(env, fork, line, 'sums', { docs: docs.map((d) => d.id) });
  const messages = [{ role: 'user', content: caseMessage(line, docs, sums.text, hint, s.parties[hint?.party]?.name) }];
  const tried = new Set();
  let outcome = 'unproven';
  for (let step = 1; step <= MAX_STEPS; step += 1) {
    env.progress?.({ role: 'investigator', line: lineId, step });
    const got = await env.gateway.ask({ role: 'investigator', system: INVESTIGATOR_SYSTEM, messages: [...messages], schema: STEP_SCHEMA, maxTokens: 420 });
    for (const n of got.notes) fork.append('model.failed', 'investigator', { line: lineId, ...n });
    if (!got.ok) { outcome = 'no model'; break; }
    const reply = got.value;
    fork.append('model.replied', 'investigator', { line: lineId, step, key: got.key, reply }, got.meta);
    if (reply.action === 'ask') { outcome = 'asked'; break; }
    let answer;
    if (reply.action === 'propose') {
      const { proposal, error } = toProposal(s, line, reply);
      if (error) answer = error;
      else {
        const same = JSON.stringify(proposal);
        fork.append('proposal.made', 'investigator', { proposal });
        const v = verify(s, proposal);
        if (v.ok) { accept(fork, proposal, v); outcome = 'joined'; break; }
        fork.append('proposal.refused', 'verifier', { proposal, verdict: slim(v) });
        if (tried.has(same)) { outcome = 'unproven'; break; }
        tried.add(same);
        answer = `The verifier refused this. ${advice(v, s)}`;
      }
    } else {
      const out = useTool(env, fork, line, reply.action, { query: reply.query });
      answer = `${reply.action}: ${out.text}`;
    }
    messages.push({ role: 'assistant', content: JSON.stringify(reply) }, { role: 'user', content: `${answer}\nSteps left: ${MAX_STEPS - step}. If nothing can be proved, use "ask".` });
  }
  fork.append('case.closed', 'investigator', { line: lineId, outcome });
  return outcome;
}

export const slim = (v) => ({ ok: v.ok, reason: v.reason, detail: v.detail, more: v.more, checks: v.checks, sums: v.sums });

/** Books a proposal that the verifier has passed, and keeps what the proof taught us. */
export function accept(log, proposal, v) {
  const learned = lesson(log.state, proposal, v.how);
  log.append('proposal.accepted', 'verifier', { proposal, proof: { how: v.how, account: v.account, checks: v.checks, sums: v.sums } });
  if (learned) log.append('alias.learned', 'verifier', learned);
}
