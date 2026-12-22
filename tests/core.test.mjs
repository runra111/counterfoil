import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { parseAmount, convert, share, money, divHalfEven, decimalMark } from '../src/core/money.js';
import { sha256, canonical } from '../src/core/hash.js';
import { nameScore, findNumbers, findDocs, sharedWords, editDistance } from '../src/core/names.js';
import { readTable, parseDate, dateOrder, readBook, findRepeats, readBank } from '../src/core/intake.js';
import { EventLog } from '../src/core/log.js';
import { makeMonth } from '../src/data/generate.js';

test('amounts are read exactly in every notation the files use', () => {
  const cases = { '1.284,50': 128450, '1,284.50': 128450, '(75.00)': -7500, '-12,30': -1230, 'EUR 1 200.00': 120000, '12': 1200, '0.05': 5, '1.234.567,89': 123456789 };
  for (const [text, want] of Object.entries(cases)) assert.equal(parseAmount(text), want, text);
});

test('an amount that could mean two things is not guessed', () => {
  assert.equal(parseAmount('1,200'), null);
  assert.equal(parseAmount('1,200', '.'), 120000);
  assert.equal(parseAmount('12.345,678'), null);
  assert.equal(parseAmount('about 50'), null);
});

test('the decimal mark is taken from the column', () => {
  assert.equal(decimalMark(['1.200', '3.450,00']), ',');
  assert.equal(decimalMark(['1,200', '3,450.00']), '.');
});

test('conversion rounds half to even and never uses floats', () => {
  assert.equal(divHalfEven(5n, 2n), 2n);
  assert.equal(divHalfEven(7n, 2n), 4n);
  assert.equal(divHalfEven(-5n, 2n), -2n);
  assert.equal(convert(100005, '1.0842'), 108425);
  assert.equal(convert(9007199254740, '1.0001'), 9008099974665);
  assert.equal(share(12345, 190), 235);
  assert.throws(() => convert(0.1, '1'));
});

test('money prints with separators', () => {
  assert.equal(money(-123456789, 'EUR'), '\u22121,234,567.89 EUR');
  assert.equal(money(5), '0.05');
});

test('SHA-256 equals the platform implementation', () => {
  for (const s of ['', 'abc', 'x'.repeat(55), 'x'.repeat(56), 'x'.repeat(64), 'ledger é € 漢'.repeat(40)]) {
    assert.equal(sha256(s), createHash('sha256').update(s).digest('hex'));
  }
});

test('canonical JSON ignores key order', () => {
  assert.equal(canonical({ b: 1, a: [{ d: 1, c: undefined }] }), canonical({ a: [{ d: 1 }], b: 1 }));
});

test('shortened and misspelt payers still score against the right name', () => {
  assert.ok(nameScore('TRF SFFRN LANE BKRY', 'Saffron Lane Bakery') > 0.6);
  assert.ok(nameScore('SEPA CREDIT THITLEDOWN FLORISTS', 'Thistledown Florists') > 0.6);
  assert.ok(nameScore('KESTREL HOLDINGS 4', 'Saffron Lane Bakery') < 0.3);
  assert.equal(editDistance('OSTELREY', 'OSTERLEY'), 1);
});

test('document numbers need an announcement, terminal numbers do not count as strong', () => {
  assert.deepEqual(findNumbers('INV 1042, 1043 and 1044').map((n) => n.strong), [true, true, true]);
  assert.deepEqual(findNumbers('STORE 1047'), [{ digits: '1047', strong: false }]);
  assert.equal(findNumbers('inv 1O42')[0].digits, '1042');
  assert.deepEqual(findNumbers('1,042.50'), []);
  const docs = [{ number: 'INV-1042' }, { number: 'INV-1047' }];
  assert.deepEqual(findDocs('#1042 terminal 1047', docs), { strong: [docs[0]], weak: [docs[1]], numbers: findNumbers('#1042 terminal 1047') });
});

test('shared words ignore filler and know months', () => {
  assert.deepEqual(sharedWords('payment for nov retainer', 'Print retainer November'), ['NOV', 'RETAINER']);
  assert.deepEqual(sharedWords('thank you please', 'thank you please'), []);
});

test('tables: quotes, delimiters, line breaks', () => {
  assert.deepEqual(readTable('a;b;c;d\n1;"x;y";"say ""hi""";2'), [['a', 'b', 'c', 'd'], ['1', 'x;y', 'say "hi"', '2']]);
});

test('dates: order comes from the column, impossible dates are refused', () => {
  assert.equal(parseDate('03/11/2026'), '2026-11-03');
  assert.equal(dateOrder(['03/11/2026', '11/28/2026']), 'mdy');
  assert.equal(parseDate('31.02.2026'), null);
  assert.equal(parseDate('4 Nov 2026'), '2026-11-04');
  assert.equal(parseDate('Nov 4, 2026'), '2026-11-04');
});

test('unreadable rows are reported, not dropped', () => {
  const issues = [];
  const bank = readBank('Date;Details;Amount\n01/11/2026;A;10,00\nsoon;B;12,00\n02/11/2026;C;twelve', issues);
  assert.equal(bank.lines.length, 1);
  assert.deepEqual(issues.map((i) => i.row), [3, 4]);
});

test('every synthetic month is read back in full, in all three file styles', () => {
  for (const split of ['dev', 'test']) for (let seed = 1; seed <= 9; seed += 1) {
    const m = makeMonth(seed, { split });
    const book = readBook(m.files, m.policy);
    assert.deepEqual(book.issues, []);
    assert.equal(book.lines.length, Object.keys(m.truth).length);
    const rep = findRepeats(book);
    assert.equal(rep.length, 2, `seed ${seed}`);
    // The statement is off by exactly the line that was exported twice.
    assert.equal(book.drift, book.lines.find((l) => l.id === rep[0].item).amount);
  }
});

test('the event log notices any change', () => {
  const m = makeMonth(1);
  const log = new EventLog();
  log.append('run.opened', 'planner', { id: 'a', reader: 'none', book: readBook(m.files, m.policy) });
  log.append('sweep.done', 'matcher', { version: 0 });
  log.append('sweep.done', 'matcher', { version: 1 }, { ms: 5 });
  const copy = structuredClone(log.events);
  assert.equal(EventLog.check(copy), null);
  copy[2].meta.ms = 9; // timings are outside the seal
  assert.equal(EventLog.check(copy), null);
  copy[0].data.book.lines[0].amount += 1;
  assert.equal(EventLog.check(copy), 1);
  const gone = structuredClone(log.events);
  gone.splice(1, 1);
  assert.equal(EventLog.check(gone), 2);
  assert.throws(() => new EventLog(copy), /was changed/);
});
