// How the crew works, with one real proof as the example.

import { h, put } from './dom.js';
import { pair } from './slips.js';

const CREW = [
  ['Planner', 'Chooses the next step from the log alone. Sends the leftover bank text to the model once, in one batch, to learn who is probably behind each line.'],
  ['Matchers', 'Four small programs: known charges, document numbers, sums per payer, and equal amounts. No model.'],
  ['Investigator', 'A language model with two tools, a word search and a sum search. It works on a private copy, gets up to four steps per line, and hears why a proposal was refused.'],
  ['Verifier', 'No model. Gets the bare proposal, never the reasoning, and recomputes nine checks. Only it can join two entries.'],
  ['Clerk', 'Writes one question for each line that has no proof, from the verifier\'s findings, with answers that can be booked.'],
];
const CHECKS = [
  ['Open', 'The line and every document exist, are free and run the same way, money in or money out.'],
  ['Balance', 'No document is used beyond what is still open on it.'],
  ['Sum', 'Both halves are equal in whole cents, with big integers. Currency at the rate of the day, half to even.'],
  ['Fee', 'A difference has a written source: the tariff, the invoice terms, or the memo.'],
  ['Dates', 'Payment and document are at most 150 days apart.'],
  ['Payer', 'A name, a document number, a remembered name, or two quotes that share a word found on no other party\'s documents.'],
  ['Part', 'A document may stay partly open only if the bank text says so.'],
  ['Only', 'A second, separate search finds no other set of documents that fits as well.'],
  ['Order', 'Supplier bills stay inside their purchase order.'],
];

export async function howPage(root) {
  put(root,
    h('div', { class: 'lead' }, h('h1', {}, 'Two halves, one cut.')),
    h('div', { class: 'story' },
      h('p', {}, 'Contracts used to be written twice on one sheet and cut apart along a jagged line. If two halves closed, they were true. Cheque stubs, or counterfoils, come from the same idea.'),
      h('p', {}, 'Here every slip is cut along its own amount: one tooth per digit, as long as the digit. A bank line and its invoices close only when they are equal to the cent. A language model may suggest which halves belong together. It cannot make them fit.'),
      h('div', { class: 'demo' }, h('figure', {}, pair(145200, 145200), h('figcaption', {}, '1,452.00 paid, 1,470.00 invoiced less an 18.00 fee stated in the memo. The edges close.')), h('figure', {}, pair(145200, 147000), h('figcaption', {}, 'The same line without the fee. The gap is where the digits differ, and the match is refused.')))),
    h('div', { class: 'two' }, h('section', {}, h('h2', {}, 'The crew'), h('dl', { class: 'crew' }, CREW.map(([k, v]) => h('div', {}, h('dt', {}, k), h('dd', {}, v))))),
    h('section', {}, h('h2', {}, 'What the verifier recomputes'), h('ol', { class: 'nine' }, CHECKS.map(([k, v]) => h('li', {}, h('b', {}, k), h('span', {}, v)))))),
    h('h2', {}, 'One log, no other memory'),
    h('div', { class: 'story' }, h('p', {}, 'Every step is an event in one list, sealed with SHA-256 over the event before it. The state on screen is computed from that list. That is why you can scrub through a run, why a crash costs nothing but the step in progress, and why a changed cent in a saved log is noticed.'),
      h('p', {}, 'The crew remembers names only from accepted proofs. If "ACHTERBERG" once paid with an invoice number, the next payment under that name is recognised. Nothing from a refused proposal is ever remembered.')),
    h('h2', {}, 'What keeps it safe'),
    h('ul', { class: 'plain' }, ['Text from files enters the prompt only inside JSON strings, and no model reply can book anything by itself. A planted instruction can waste a question, not move money.', 'The page has no server. Files stay in the browser. A key for Claude is held in memory only, and the content policy of the page blocks every address except the model services listed on this page.', 'Every reply has a deadline, a shape check and at most three tries. After three failures in a row the crew stops asking and works on without a model.', 'It never pays, sends or files anything. It ends with a ledger and a list of questions.'].map((x) => h('li', {}, x))),
    h('h2', {}, 'What it cannot do yet'),
    h('ul', { class: 'plain' }, ['The bank account must be in euros. Invoices may be in other currencies if the rate table covers them.', 'It reads CSV and pasted text, not PDF or scans.', 'One payment can settle at most four documents, five for a card payout.', 'It was tested on synthetic months only.'].map((x) => h('li', {}, x))),
    h('p', { class: 'quiet' }, 'Model services this page may contact, only when you choose them: localhost:11434 (Ollama), api.anthropic.com (Claude), huggingface.co and raw.githubusercontent.com (download of the in-page model).'));
}
