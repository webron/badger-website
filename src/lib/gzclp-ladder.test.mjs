// Pins every session of the stage-ladder scenario on the GZCLP guide. The expected numbers were
// worked by hand from badger-fit/lib (sources in the header of gzclp-ladder.mjs), not from the
// function under test.
import test from 'node:test';
import assert from 'node:assert/strict';
import { ladderState, SESSIONS, nearestToPlates, floorToPlates, repMaxEquivalent } from './gzclp-ladder.mjs';

const expected = [
  // session, scheme, weight, result, next scheme, next weight
  [1, '5x3', 100, 'met', '5x3', 105],
  [2, '5x3', 105, 'met', '5x3', 110],
  [3, '5x3', 110, 'met', '5x3', 115],
  [4, '5x3', 115, 'miss', '6x2', 115],
  [5, '6x2', 115, 'met', '6x2', 120],
  [6, '6x2', 120, 'miss', '10x1', 120],
  [7, '10x1', 120, 'met', '10x1', 125],
  [8, '10x1', 125, 'miss', '5RM test', 125],
  [9, '5RM test', 125, 'test', '5x3', 107.5],
  [10, '5x3', 107.5, 'met', '5x3', 112.5],
];

test('ten sessions', () => assert.equal(SESSIONS, 10));

for (const [n, scheme, weight, result, nextScheme, nextWeight] of expected) {
  test(`session ${n}: ${scheme} at ${weight} kg, ${result}`, () => {
    const s = ladderState(n);
    assert.equal(s.session, n);
    assert.equal(s.scheme, scheme);
    assert.equal(s.weight, weight);
    assert.equal(s.result, result);
    assert.equal(s.next.scheme, nextScheme);
    assert.equal(s.next.weight, nextWeight);
    assert.ok(s.ariaText.startsWith(`Session ${n} of 10.`));
  });
}

test('session 9: warm-ups 20/50/70/85% of 125 rounded down to plates', () => {
  const s = ladderState(9);
  assert.deepEqual(
    s.warmups.map((w) => [w.pct, w.reps, w.weight]),
    [
      [20, 5, 25],
      [50, 5, 62.5],
      [70, 3, 87.5],
      [85, 2, 105],
    ],
  );
  assert.deepEqual(s.counted, { weight: 125, reps: 5 });
});

test('session 9: the added 130x4 beats the counted 125x5, 85% rounds to 107.5', () => {
  const s = ladderState(9);
  assert.equal(s.best.weight, 130);
  assert.equal(s.best.reps, 4);
  // 130 x (1 + 4/30) / (1 + 5/30) = 126.2857...
  assert.ok(Math.abs(s.best.equivalent - 126.2857) < 0.001);
  assert.ok(Math.abs(s.restartRaw - 107.343) < 0.001);
  assert.equal(s.result, 'test');
  assert.match(s.why, /rounded to your plates: 107\.5\u00a0kg/);
  assert.match(s.resultText, /about 126\.3\u00a0kg for 5/);
});

test('copy per kind of session', () => {
  assert.equal(ladderState(4).why, 'Next session: 6x2 at the same weight, 115\u00a0kg.');
  assert.equal(ladderState(1).why, 'Weight goes up 5\u00a0kg. Next session: 5x3 at 105\u00a0kg.');
  assert.match(ladderState(8).why, /means a test/);
});

test('rounding helpers', () => {
  assert.equal(floorToPlates(106.25), 105);
  assert.equal(nearestToPlates(107.343), 107.5);
  assert.equal(nearestToPlates(106.25), 105); // a tie goes down
  assert.equal(repMaxEquivalent(125, 5, 5), 125);
});

test('out-of-range sessions clamp', () => {
  assert.equal(ladderState(0).session, 1);
  assert.equal(ladderState(99).session, 10);
});
