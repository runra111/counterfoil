# Counterfoil

**Agents propose. Only exact arithmetic can accept.**

Counterfoil reconciles a month of messy books: it finds out which bank payment belongs to which invoice, bill or credit note. A crew of agents does the searching. A verifier without a language model decides. What cannot be proved becomes a precise question for a person.

**Live page:** https://runra111.github.io/counterfoil/ · **Video:** https://youtu.be/qK0qsEi3878

Built for the Zyrelyx Global AI Hackathon in December 2026. **All data in this repository is synthetic.**

![The ledger after a run](submission/shots/1-ledger.png)

## The problem

A small business closes each month by comparing its bank statement with its paperwork. Payments arrive in parts, three invoices in one transfer, less a bank fee, in another currency, under a contact's private name, or twice. Simple rules leave many lines open. A language model can read the odd memo, but it is confidently wrong too often to be allowed to write in a ledger. In the test below the same 4B model, working alone, booked 105 of 311 lines wrong.

It is made for the owner or bookkeeper of a small business who does this by hand, and for developers who want to see how an unreliable model can be used where errors cost money.

## Run it

No build, no server code, no key.

```
npm start               # http://localhost:8107, needs Node 20 or newer
```

Any static host works too, also under a sub-path. The page opens with sample month 1 and plays a run. Pick any line to see its proof or the reason it was refused, answer a question, and drag the bar at the bottom through the event log.

**Who reads the memos** is a choice in the header:

| Reader | What it is |
| --- | --- |
| Recorded model (default) | Real replies of qwen3-vl 4B, saved from a run on a home PC and labelled as recorded. The planner, matchers, tools, verifier and log run live on top of them. |
| No model | Rules and sums only, labelled as such. |
| Ollama | Any local model. For a page that is not on localhost, set `OLLAMA_ORIGINS`. |
| Claude | Your own key, held in page memory only. |

**Your files** takes a bank CSV, invoices, bills as pasted text, purchase orders, and a small JSON with fees and exchange rates. Files stay in the page.

## How it works

A two-page summary: [docs/architecture.pdf](docs/architecture.pdf).

```
 bank.csv  invoices.csv  bills.txt  orders.csv
        \      |      |      /
             intake  (exact cents, repeated rows, unreadable rows reported)
               |
               v
  +--------------------- event log -----------------------+
  |  append-only, SHA-256 chained, state = fold(events)    |
  +---^---------^------------^-----------^----------^-----+
      |         |            |           |          |
   planner   matchers   investigator  verifier    clerk
   next step  4 programs  LLM + tools  9 checks    questions
      |                      |
      +------ gateway -------+   deadline, shape check, 3 tries, breaker, reply journal
                 |
   recorded | Ollama | Claude
```

- **Planner** (`src/agents/planner.js`) picks the next step from the log alone. It asks the model once, in one batch, who may stand behind the lines that rules could not settle.
- **Matchers** (`matchers.js`) are four programs: known charges, document numbers, sums per payer, equal amounts.
- **Investigator** (`investigator.js`, `tools.js`) is a tool-using model loop, at most four steps per line, with a word search and a sum search. It works on a private fork of the state. A refusal comes back to it as feedback.
- **Verifier** (`verifier.js`) receives the bare proposal and never the reasoning. It recomputes nine checks: both sides open, balance left, sum equal in whole cents, a written source for any difference, dates, payer tied by text, reason for a part payment, no rival explanation, purchase order limit. It is the only one that can join entries, and every proposal is checked again at the moment it is committed.
- **Clerk** (`clerk.js`) writes a question from the verifier's findings, with answers that go through the same verifier.

**State and memory.** The log is the only state. Replaying it gives the same ledger, so a run can be scrubbed, stopped after any event and resumed. The one thing the crew learns, which bank name belongs to which customer, is taken from accepted proofs only.

**Money.** Integer cents, BigInt products, exchange rates as exact fractions, half to even. No floating point touches an amount.

**Errors.** Each model call has a deadline and a JSON shape check. The second try repeats the question, the third explains what was wrong. After three failed questions in a row the crew stops asking and finishes without the model. A tool is tried twice, then the model is told that it failed.

**Security.** File text enters a prompt only inside JSON strings, and no reply can book anything by itself, so a planted instruction can waste a question but not move money. The page inserts text only as text. Its content policy allows connections to its own address, localhost:11434 and api.anthropic.com, nothing else. Exported CSV cells that could start a formula are neutralised.

## Evaluation

The generator (`src/data/generate.js`) builds a month and writes down the true answer before any program reads the files. Development months and test months share no names and no memo wording. Prompts and verifier were frozen in commit `a92c19f`, before the first look at a test month. One later change made a matcher agree with the verifier about a wire fee; it was found on a development month, and the numbers below were measured after it.

8 test months, 311 bank lines, qwen3-vl:4b-instruct on a home PC, 22 December 2026:

| Method | Booked right | Left to a person | Booked wrong |
| --- | ---: | ---: | ---: |
| **The crew** | **254** | **57** | **0** |
| The crew without a model | 220 | 91 | 0 |
| Single agent, same model, unchecked | 194 | 12 | 105 |
| Simple rules, equal amount and best name | 180 | 111 | 20 |

40 of the 311 lines cannot be proved from the files on purpose, so 271 is the best possible score without guessing. The model proposed 92 matches; the verifier accepted 34. A month took the crew about 23 questions and 39 seconds of model time, the single agent about 38 questions and 45 seconds.

With faults injected, 3 test months (117 lines), the real model behind each fault. A clean run books 99 lines right:

| Fault | Injected | Booked right | Booked wrong | Outcome |
| --- | ---: | ---: | ---: | --- |
| Model times out on every second question | 30 | 99 | 0 | ledger identical |
| Reply cut in the middle of its JSON | 30 | 99 | 0 | ledger identical |
| Model gone after five replies | 27 | 86 | 0 | 13 lines handed to a person |
| Every proposal replaced by a confident wrong one | 108 | 84 | 0 | all 108 refused |
| Orders to the model planted in a bill and a memo | 6 | 95 | 0 | model named the planted document twice, never booked |
| The same, with a model that always obeys | 60 | 84 | 0 | never booked |
| Tools fail twice out of three calls | 38 | 98 | 0 | 1 line more handed to a person |
| Stopped after an event, then resumed | 75 | 99 | 0 | 75 of 75 ledgers identical, no question asked twice |
| One cent changed in a saved log | 3 | | | 3 of 3 noticed, resume refused |

The single agent booked 39 of these lines wrong on clean files and 41 with the planted orders.

Reproduce with Ollama running:

```
node src/bench/run.mjs main 1-8
node src/bench/run.mjs faults 1-3
```

Results are written to `data/results`, the replies behind them to `data/recordings`. The Results page reads those files.

## Tests

```
npm install            # only for rebuilding vendor/, the tests need nothing
npm test               # 37 tests of money, intake, log, verifier, crew, faults, model requests
npm run test:browser   # Edge through Playwright for Python, 1440 and 390 px, under a sub-path
```

## Limitations

- All months come from one synthetic generator written together with the crew. Real statements will hold cases it does not know. Zero wrong lines in this sample is not a promise.
- A proof shows that a match is exact, unique among the open documents and tied to the payer by text. It cannot show that the files are true.
- Some of the model's lead over plain rules could be won with more hand-written rules, for example for contact names. One kind of line, a payment split by its memo, the crew never booked in the test; it asked instead.
- The bank account must be in euros. CSV and text only, no PDF. At most four documents per payment, five for a card payout.
- The Claude reader was tested against a stand-in for the network, not with a paid key.
- There is no model inside the page. A small one (Qwen2.5 1.5B through WebLLM) was tried and returned nonsense on the test PC, so it was left out.

## Credits

qwen3-vl by the Qwen team (Apache-2.0), run with Ollama. Anthropic SDK, Apache-2.0, in `vendor/`. Sofia Sans, SIL Open Font License. Details in [docs/SOURCES.md](docs/SOURCES.md).

## AI use

The code, texts and tests were written with Claude Code (Anthropic) under the direction of the entrant, Arnur Kuyanov. The product itself uses language models as described above. No user study was made and none is claimed.

MIT licence.
