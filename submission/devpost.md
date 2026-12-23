# Devpost entry: Zyrelyx Global AI Hackathon

**Title:** Counterfoil

**Tagline:** A crew of agents closes your books. Only exact arithmetic can accept a match.

**Track:** pick the agent or multi-agent track if the form asks for one.

**Links:** live page https://runra111.github.io/counterfoil/, repository https://github.com/runra111/counterfoil, video https://youtu.be/qK0qsEi3878

## Inspiration

Contracts used to be written twice on one sheet and cut apart along a jagged line. If the two edges closed, both halves were real. Cheque stubs, or counterfoils, come from the same idea.

Month-end reconciliation is a question of the same kind: does this payment belong to this invoice? Rules are too stiff for real memos. A language model reads the memos well and then books the wrong thing with full confidence. Counterfoil asks whether an unreliable model can do useful work in a ledger if it is never allowed to write in it.

## What it does

Counterfoil takes a bank statement, invoices, supplier bills and purchase orders, and joins each payment to its documents. It handles part payments, several invoices in one transfer, credit notes, card payouts, fees, early payment discounts, foreign currency, typos, repeated export rows and double payments.

Every match carries a proof you can open: the sum in cents, the source of any fee, the words that tie the payer to the customer, and the search that found no other explanation. What cannot be proved becomes a question with answers that can be booked in one click.

On screen each slip is cut along its own amount, one tooth per digit. Two halves close only when they are equal to the cent. A bar at the bottom scrubs through every step the crew took.

## How we built it

- **Planner:** picks the next step from the event log alone and asks the model once who may stand behind the unclear lines.
- **Matchers:** four small programs for charges, document numbers, sums and equal amounts.
- **Investigator:** a tool-using model loop with a word search and a sum search, at most four steps per line. Refusals come back to it as feedback.
- **Verifier:** no model. It gets the bare proposal, never the reasoning, and recomputes nine checks with integer cents and exact fractions. Only it can join two entries.
- **Clerk:** turns the verifier's findings into a question.

All state lives in one append-only log sealed with SHA-256. The ledger is computed from the log, so a run can be replayed, stopped after any event and resumed. The crew learns payer names only from accepted proofs.

The model is pluggable: Ollama on your own computer, or Claude with your own key kept in page memory. The public page has no server and no key, so by default it uses replies recorded from a real qwen3-vl 4B run, and says so. The crew, the tools and the verifier run live on top of them.

It is plain JavaScript modules without a framework or a build step. The same files run in the browser, in the tests and in the bench.

## Challenges we ran into

- The 4B model repeated the same document until its JSON broke off. A limit in the schema, four worked examples and clearer refusals fixed it.
- During development the verifier let one wrong match through: a memo said "280 toward invoice 1279, remainder to 1281" and the crew booked everything to one invoice. The verifier now reads every amount and bare number in the memo and refuses if one is left unexplained.
- Two parts of the program disagreed about what counts as a wire fee. The verifier keeps its own search on purpose, so such a disagreement ends in a question and not in a wrong booking.

## Accomplishments that we're proud of

Measured on 8 synthetic test months with 311 bank lines, kept apart from development, with qwen3-vl 4B on a home PC:

| Method | Right | Left to a person | Wrong |
| --- | ---: | ---: | ---: |
| The crew | 254 | 57 | 0 |
| The crew without a model | 220 | 91 | 0 |
| Single agent, same model, unchecked | 194 | 12 | 105 |
| Simple rules | 180 | 111 | 20 |

40 of these lines cannot be proved from the files on purpose.

We also broke it on purpose on 3 months. 108 confident wrong proposals were refused, all of them. 75 of 75 stopped runs resumed to the identical ledger. Timeouts, broken JSON, a vanished model, failing tools and orders to the model hidden in an invoice led to more questions or to the same ledger, never to a wrong booking. You can switch on every fault yourself on the Stress test page.

## What we learned

Checking the model changed the result more than any change to its prompt. The same model went from 105 wrong lines to none once it could only propose. The price is visible as well: 57 lines still need a person, and 17 of those could have been proved.

## What's next for Counterfoil

- Try it on real, anonymised statements. All results so far are synthetic, from one generator, and zero wrong lines in this sample is not a promise.
- Bank accounts in other currencies, and PDF bills.
- Learn from the answers a person gives, with the same proof rule.

## Built with

JavaScript, ES modules, SVG, Node.js, Ollama, Qwen3-VL, Anthropic SDK, Playwright

## Disclosures

- All data is synthetic, made by `src/data/generate.js`. No real company, person or bank statement appears.
- The default mode of the live page uses recorded replies of a real model run and is labelled as recorded. The mode without a model is labelled too.
- Open-source and pre-trained parts: qwen3-vl 4B (Apache-2.0), Ollama (MIT), Anthropic SDK (Apache-2.0), Sofia Sans (OFL). Listed with sources in `docs/SOURCES.md`.
- The code and texts were written with Claude Code (Anthropic) under the direction of the entrant.
- Narration: the voice in the video was generated with ElevenLabs (elevenlabs.io).
- The Claude reader was tested against a stand-in for the network, not with a paid key.
- Everything was built in December 2026, inside the event period.

## Testing instructions

Open the live page. The run starts by itself. Click any line on the left for its proof, answer a question on the right, then open Stress test and switch on a fault. Locally: `npm start`, then http://localhost:8107. Tests: `npm test`. With Ollama and `qwen3-vl:4b-instruct` installed, press "Recorded model" and "Run with Ollama" to see a live run.
