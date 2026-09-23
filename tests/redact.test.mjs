// Finding text to redact: matching, and the boxes each match produces.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  REDACT_PATTERNS, buildMatcher, joinItems, sliceRect, matchesOnPage, marksForMatches,
} from '../src/core/redact.js';

/** A pdf.js-shaped text item: 10pt text starting at (x, y). */
const item = (str, x, y, { width = str.length * 5, size = 10, eol = false } = {}) => ({
  str, width, height: size, hasEOL: eol, transform: [size, 0, 0, size, x, y],
});

test('literal search escapes regex metacharacters', () => {
  const re = buildMatcher({ mode: 'text', query: 'a.b(c)' });
  assert.ok(re.test('a.b(c)'));
  assert.ok(!re.test('axbYcZ'), 'the dot is a literal dot, not any character');
});

test('literal search is case-insensitive unless asked otherwise', () => {
  assert.ok(buildMatcher({ mode: 'text', query: 'smith' }).test('SMITH'));
  assert.ok(!buildMatcher({ mode: 'text', query: 'smith', caseSensitive: true }).test('SMITH'));
});

test('whole-word search does not match inside a longer word', () => {
  const re = buildMatcher({ mode: 'text', query: 'cat', wholeWord: true });
  assert.ok(re.test('the cat sat'));
  re.lastIndex = 0;
  assert.ok(!re.test('concatenate'));
});

test('a bad regex is reported, not thrown raw at the user', () => {
  assert.throws(() => buildMatcher({ mode: 'regex', query: '([unclosed' }), /not a valid regular expression/i);
  assert.throws(() => buildMatcher({ mode: 'text', query: '' }), /Enter some text/i);
  assert.throws(() => buildMatcher({ mode: 'pattern', patternId: 'nope' }), /Unknown pattern/i);
});

test('every built-in pattern compiles and finds its own example', () => {
  const examples = {
    email: 'write to ada@example.com today',
    ssn: 'SSN 123-45-6789 on file',
    phone: 'call 555-123-4567 now',
    card: 'card 4111 1111 1111 1111 expires',
    iban: 'IBAN GB33BUKB20201555555555 ok',
    ip: 'host 192.168.1.10 responded',
    date: 'signed 12/03/2024 by hand',
  };
  for (const [id] of REDACT_PATTERNS) {
    const re = buildMatcher({ mode: 'pattern', patternId: id });
    assert.ok(examples[id], `no example for ${id}`);
    assert.ok(re.test(examples[id]), `${id} did not match its example`);
  }
});

test('page text is joined with item start offsets', () => {
  const items = [item('Hello ', 0, 700), item('world', 30, 700)];
  const { text, starts } = joinItems(items);
  assert.equal(text, 'Hello world');
  assert.deepEqual(starts, [0, 6]);
});

test('a slice covers the matched characters and never less', () => {
  const it = item('ABCDEFGHIJ', 100, 700, { width: 100 }); // 10pt per character
  const middle = sliceRect(it, 2, 5);
  assert.ok(middle[0] <= 120, `box starts at ${middle[0]}, at or before character 2 (120)`);
  assert.ok(middle[2] >= 150, `box ends at ${middle[2]}, at or after character 5 (150)`);
  assert.ok(middle[1] < 700 && middle[3] > 710, 'and covers the full line height');
});

test('a slice does not black out far beyond its own run', () => {
  const it = item('ABCDEFGHIJ', 100, 700, { width: 100 });
  const whole = sliceRect(it, 0, 10);
  assert.ok(whole[0] >= 90, 'clamped to one character before the run');
  assert.ok(whole[2] <= 210, 'and one character after it');
});

test('a match after a narrow-letter prefix is still fully covered', () => {
  // "Email: john@x.com" — the prefix is narrower than the average character,
  // so a naive offset x average would start the box past the leading "j".
  const str = 'Email: john@x.com';
  const it = item(str, 60, 700, { width: 95 });
  const from = str.indexOf('john@x.com');
  const box = sliceRect(it, from, str.length);
  const perChar = 95 / str.length;
  const naiveStart = 60 + from * perChar;
  assert.ok(box[0] < naiveStart, 'the box reaches back past the naive estimate');
  assert.ok(naiveStart - box[0] >= perChar * 0.9, 'by at least about one character of slop');
});

test('slop grows with how far into the run the match starts', () => {
  const str = 'x'.repeat(60);
  const it = item(str, 0, 700, { width: 300 });
  const early = sliceRect(it, 2, 6);
  const late = sliceRect(it, 50, 54);
  const perChar = 5;
  const earlySlop = (0 + 2 * perChar) - early[0];
  const lateSlop = (0 + 50 * perChar) - late[0];
  assert.ok(lateSlop > earlySlop, 'drift accumulates, so a later match is padded more');
});

test('a match inside one run produces one tight box, not the whole run', () => {
  const items = [item('Name: John Smith, DOB', 50, 700, { width: 210 })];
  const [m] = matchesOnPage(items, buildMatcher({ mode: 'text', query: 'John Smith' }));
  assert.equal(m.text, 'John Smith');
  assert.equal(m.rects.length, 1);
  const [x1, , x2] = m.rects[0];
  assert.ok(x1 > 50, 'the box starts after "Name: "');
  assert.ok(x2 < 260, 'and ends before the end of the run');
});

test('a match spanning two runs produces a box on each', () => {
  // "John" and "Smith" are separate pdf.js items, as commonly happens
  const items = [item('John ', 50, 700, { width: 25 }), item('Smith', 75, 700, { width: 25 })];
  const [m] = matchesOnPage(items, buildMatcher({ mode: 'text', query: 'John Smith' }));
  assert.equal(m.rects.length, 2, 'both runs are covered — a single box would leave the tail readable');
  assert.ok(m.rects[0][0] <= 50.5 && m.rects[1][2] >= 99.5);
});

test('matches are found across line breaks in the page text', () => {
  const items = [item('Account', 50, 700, { eol: true }), item('123-45-6789', 50, 680)];
  const found = matchesOnPage(items, buildMatcher({ mode: 'pattern', patternId: 'ssn' }));
  assert.equal(found.length, 1);
  assert.equal(found[0].text, '123-45-6789');
});

test('every occurrence is found, not just the first', () => {
  const items = [item('a@b.com and c@d.com and e@f.com', 50, 700, { width: 310 })];
  const found = matchesOnPage(items, buildMatcher({ mode: 'pattern', patternId: 'email' }));
  assert.deepEqual(found.map((f) => f.text), ['a@b.com', 'c@d.com', 'e@f.com']);
});

test('a match carries readable context for the review list', () => {
  const items = [item('The claimant John Smith of 12 High Street filed', 50, 700, { width: 460 })];
  const [m] = matchesOnPage(items, buildMatcher({ mode: 'text', query: 'John Smith' }));
  assert.ok(m.snippet.includes('claimant'), 'context before the match');
  assert.ok(m.snippet.includes('High Street'), 'and after it');
});

test('an empty run cannot produce a zero-width box', () => {
  assert.equal(sliceRect(item('', 50, 700, { width: 0 }), 0, 0), null);
  const items = [item('', 50, 700, { width: 0 }), item('secret', 50, 700, { width: 30 })];
  const [m] = matchesOnPage(items, buildMatcher({ mode: 'text', query: 'secret' }));
  assert.equal(m.rects.length, 1);
});

test('matches become one redaction mark per box, tagged with what was found', () => {
  const items = [item('John ', 50, 700, { width: 25 }), item('Smith', 75, 700, { width: 25 })];
  const marks = marksForMatches(matchesOnPage(items, buildMatcher({ mode: 'text', query: 'John Smith' }), { page: 3 }));
  assert.equal(marks.length, 2);
  for (const mark of marks) {
    assert.equal(mark.type, 'redact');
    assert.equal(mark.page, 3);
    assert.equal(mark.color, '#000000');
    assert.equal(mark.contents, 'John Smith');
  }
});

test('a zero-length regex match cannot spin forever', () => {
  const items = [item('abc', 50, 700, { width: 30 })];
  const found = matchesOnPage(items, buildMatcher({ mode: 'regex', query: 'x*' }));
  assert.ok(Array.isArray(found), 'returned rather than hanging');
});

test('literal matching prefers the longest string and tolerates whitespace differences', async () => {
  const { buildMatcher } = await import('../src/core/redact.js');
  const re = buildMatcher({ mode: 'literals', literals: ['Jane', 'Jane Q. Doe', 'Jane Q. Doe'] });
  assert.deepEqual('Signed: Jane  Q. Doe, and Jane.'.match(re), ['Jane  Q. Doe', 'Jane']);
  assert.throws(() => buildMatcher({ mode: 'literals', literals: [' '] }), /Nothing to look for/);
});
