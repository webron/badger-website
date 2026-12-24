// Tests for src/lib/strength.js. The warm-up, percent-of-max and Epley cases are the app's own at
// v1.1.22 (warmup_generator_test.dart, percent_of_max_test.dart), same inputs and expectations.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  estimatedOneRm, weightForReps, floorLoad, nearestLoad, sideText, percentRows, warmupRepRamp, generateWarmups,
  extractMadcow, topSet,
} from './strength.js';
import { DEFAULT_PLATES, formatWeight } from './plates.js';
import { madcowSheet } from './program-sheets.mjs';

const kg = { bar: 20, plates: DEFAULT_PLATES.kg };
const lb = { bar: 45, plates: DEFAULT_PLATES.lb };
const identity = (t) => t;
const grid = (step) => (t) => Math.floor((t + 1e-9) / step) * step;
const onPlates = (gear) => (t) => floorLoad(t, gear);
const ramp = (workingWeight, scheme, setCount, snapDown) => generateWarmups({ workingWeight, scheme, setCount, snapDown });
const weights = (sets) => sets.map((s) => s.weight);
const reps = (sets) => sets.map((s) => s.reps);

describe('Epley', () => {
  test('a set of five, and its inverse', () => {
    assert.ok(Math.abs(estimatedOneRm(100, 5) - 116.6667) < 0.001);
    assert.ok(Math.abs(weightForReps(estimatedOneRm(100, 5), 5) - 100) < 1e-9);
  });
  test('a single is the weight itself, both ways', () => {
    assert.equal(estimatedOneRm(140, 1), 140);
    assert.equal(weightForReps(140, 1), 140);
  });
});

describe('percent of max', () => {
  const load = (rows, p) => rows.find((r) => r.percent === p).load;
  test('exact percentages stay exact', () => {
    for (const r of percentRows(100, kg)) assert.equal(r.load, r.raw);
    assert.equal(sideText(55, kg, formatWeight), '15 + 2.5');
    assert.equal(sideText(100, kg, formatWeight), '25 + 15');
    assert.equal(sideText(20, kg, formatWeight), '');
  });
  test('rounds to the nearest 2.5 kg total', () => {
    const rows = percentRows(102, kg);
    assert.deepEqual([50, 55, 60, 65, 100].map((p) => load(rows, p)), [50, 55, 60, 67.5, 102.5]);
  });
  test('a tie goes to the lighter load', () => assert.equal(load(percentRows(102.5, kg), 50), 50));
  test('rounds to the nearest 5 lb total', () => {
    const rows = percentRows(237, lb);
    assert.deepEqual([50, 55, 100].map((p) => load(rows, p)), [120, 130, 235]);
  });
  test('a plate that runs out stops at the heaviest load', () => {
    const one45 = { bar: 45, plates: [{ weight: 45, quantity: 1 }] };
    assert.equal(nearestLoad(400, one45), 135);
  });
  test('under the bar is the bar, and flagged', () => {
    const rows = percentRows(30, kg);
    assert.deepEqual([load(rows, 50), load(rows, 70), load(rows, 100)], [20, 20, 30]);
    assert.equal(rows.find((r) => r.percent === 50).belowBar, true);
    assert.equal(rows.find((r) => r.percent === 70).belowBar, false);
  });
  test('no max, no rows', () => {
    for (const m of [0, -50, NaN]) assert.deepEqual(percentRows(m, kg), []);
  });
});

describe('warm-ups', () => {
  test('percent, three sets: 40/60/80 for 8/5/3', () => {
    const r = ramp(100, 'percent', 3, identity);
    assert.deepEqual(weights(r), [40, 60, 80]);
    assert.deepEqual(reps(r), [8, 5, 3]);
  });
  test('percent snaps down to the grid', () => assert.deepEqual(weights(ramp(102.5, 'percent', 3, grid(2.5))), [40, 60, 80]));
  test('percent, four sets', () => {
    const r = ramp(100, 'percent', 4, identity);
    assert.ok(Math.abs(r[1].weight - 53.33) < 0.1 && Math.abs(r[2].weight - 66.67) < 0.1);
    assert.deepEqual(reps(r), [8, 6, 4, 3]);
  });
  test('plates, five, three and one set', () => {
    assert.deepEqual(weights(ramp(100, 'plates', 5, onPlates(kg))), [45, 55, 65, 75, 85]);
    assert.deepEqual(weights(ramp(100, 'plates', 3, onPlates(kg))), [45, 65, 85]);
    assert.deepEqual(ramp(100, 'plates', 1, onPlates(kg)), [{ weight: 65, reps: 5 }]);
  });
  test('sets on the same load merge', () => {
    const r = ramp(100, 'plates', 5, grid(20));
    assert.deepEqual(weights(r), [40, 60, 80]);
    assert.deepEqual(reps(r), [8, 5, 3]);
  });
  test('a light set on a 45 lb bar starts at the bar', () => assert.deepEqual(weights(ramp(95, 'percent', 3, onPlates(lb))), [45, 55, 75]));
  test('135 lb', () => assert.deepEqual(weights(ramp(135, 'percent', 3, onPlates(lb))), [50, 80, 105]));
  test('nothing at the bar, for no weight, or for no sets', () => {
    assert.deepEqual(ramp(45, 'percent', 3, onPlates(lb)), []);
    assert.deepEqual(ramp(0, 'plates', 3, identity), []);
    assert.deepEqual(ramp(100, 'percent', 0, identity), []);
  });
  test('rep ramp', () => {
    assert.deepEqual([1, 2, 3, 4, 5].map(warmupRepRamp), [[5], [8, 3], [8, 5, 3], [8, 6, 4, 3], [8, 6, 5, 4, 3]]);
  });
});

describe('Madcow', () => {
  const file = JSON.parse(readFileSync(new URL('../../public/programs/madcow-5x5.badger', import.meta.url), 'utf8'));
  const m = extractMadcow(file);
  test('five lifts, three days, 2.5% a week', () => {
    assert.deepEqual([m.lifts.length, m.days.length, m.step], [5, 3, 2.5]);
  });
  test("Friday's triple is next Monday's top set", () => {
    const pct = (day, lift, set) => m.days[day].lifts[lift].sets[set].percent;
    for (const lift of [0, 1, 2]) {
      assert.equal(pct(0, lift, 4), 100);
      assert.ok(Math.abs((topSet(100, 1, m.step) * pct(2, lift, 4)) / 100 - topSet(100, 2, m.step)) < 1e-9);
    }
  });
  test('a five-rep max entered for week 4 lands on week 4', () => {
    assert.equal(topSet(140, 4, m.step, 4), 140);
    assert.ok(Math.abs(topSet(140, 1, m.step, 4) - 130.0) < 0.05);
  });
  test('agrees with the two-week sheet on the Madcow guide', () => {
    const start = { 'Barbell Back Squat': 60, 'Flat Barbell Bench Press': 50, 'Barbell Row': 50, 'Overhead Barbell Press': 35, Deadlift: 70 };
    const name = Object.fromEntries(m.lifts.map((l) => [l.key, l.name]));
    madcowSheet().weeks.forEach((week, w) =>
      week.rows.forEach((row, d) =>
        row.items.forEach((item, i) => {
          const lift = m.days[d].lifts[i];
          const loads = lift.sets.map((s) => nearestLoad((topSet(start[name[lift.key]], w + 1, m.step) * s.percent) / 100, kg));
          assert.ok(item.kg.startsWith(`${formatWeight(loads[0])} to `), `${item.name} week ${w + 1}: ${loads} vs ${item.kg}`);
          if (d === 2) assert.ok(item.kg.endsWith(`3 at ${formatWeight(loads[4])}, 8 at ${formatWeight(loads[5])}`), item.kg);
        }),
      ),
    );
  });
});
