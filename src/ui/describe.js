// One plain sentence per event, for the scrubber and for screen readers.

import { money } from '../core/money.js';

export const LANES = ['planner', 'matcher', 'investigator', 'verifier', 'clerk', 'person'];
export const LANE_NAMES = { planner: 'Planner', matcher: 'Matchers', investigator: 'Investigator', verifier: 'Verifier', clerk: 'Clerk', person: 'You' };
export const isBad = (e) => ['proposal.refused', 'model.failed', 'tool.failed', 'model.down', 'item.held'].includes(e.type);

const nums = (book, p) => (p.charge ? p.charge : (p.book ?? []).map((b) => book.docs.find((d) => d.id === b.doc)?.number ?? b.doc).join(' + '));

export function describe(e, book) {
  const d = e.data;
  const name = (id) => book.parties.find((p) => p.id === id)?.name ?? id;
  switch (e.type) {
    case 'run.opened': return `Opened the month: ${book.lines.length} bank lines, ${book.docs.length} documents.`;
    case 'run.resumed': return `Resumed after event ${d.after}. Every seal was checked.`;
    case 'run.closed': return `Closed: ${d.joined} joined, ${d.asked} open, ${d.held} held. ${d.ties ? 'The totals tie to the statement.' : 'The totals do not tie.'}`;
    case 'item.held': return `Held ${d.item}, it repeats ${d.same}: ${d.why}.`;
    case 'item.released': return `Released ${d.item}.`;
    case 'sweep.done': return 'Went through every open line once more. Nothing else follows from numbers and names.';
    case 'plan.made': return `Read ${d.lines.length} leftover lines in one go and suggested a party for ${Object.values(d.hints).filter((x) => x.party).length}.`;
    case 'case.opened': return `Opened a case for ${d.line} with ${d.shown.length} candidate documents.`;
    case 'case.closed': return `Closed the case for ${d.line}: ${d.outcome}.`;
    case 'model.replied': return d.line ? `${d.line}: "${d.reply.reading}"` : `Sorted ${d.reply.lines.length} lines by party.`;
    case 'model.failed': return `${d.line ? `${d.line}: ` : ''}no usable reply, ${d.why} (try ${d.attempt}).`;
    case 'model.down': return 'The model failed three questions in a row. The rest goes to you.';
    case 'tool.used': return `${d.line}: used ${d.tool === 'sums' ? 'the sum search' : `the search for "${d.args.query}"`}, ${d.found.length ? `found ${d.found.length}` : 'found nothing'}.`;
    case 'tool.failed': return `${d.line}: the ${d.tool} tool failed (try ${d.attempt}).`;
    case 'proposal.made': return `${d.proposal.line}: proposes ${nums(book, d.proposal)}.`;
    case 'proposal.refused': return `${d.proposal.line}: refused ${nums(book, d.proposal)}. ${d.verdict.detail}`;
    case 'proposal.accepted': return `${d.proposal.line}: joined to ${nums(book, d.proposal)}, ${money(d.proof.sums.bank)} on both sides.`;
    case 'alias.learned': return `Will remember "${d.key}" as ${name(d.party)}, from the proof on ${d.line}.`;
    case 'question.asked': return `${d.about}: ${d.text}`;
    case 'question.answered': return `${d.about}: ${d.option}.`;
    default: return e.type;
  }
}
