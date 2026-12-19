// Tests for src/lib/plates.js. The first groups are the app's own cases, from badger-fit
// test/features/tools/plate_calculator_test.dart at v1.1.19, with the same inputs and
// expectations. Run with `node --test src/lib/`.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  calculatePlates, expandPlates, formatWeight, parseWeight, DEFAULT_PLATES, DEFAULT_BAR,
} from './plates.js';

// The Dart test's _standardPlates (the kg defaults, two colours aside).
const standard = DEFAULT_PLATES.kg.map((p) => ({ ...p, enabled: true }));
const plateMap = (r) => Object.fromEntries(r.platesPerSide.map((p) => [p.plate.weight, p.count]));
const dual = (targetWeight, barWeight, plates = standard) =>
  calculatePlates({ targetWeight, mode: 'dual', weightPerSide: false, barWeight, plates });
const close = (a, b) => assert.ok(Math.abs(a - b) < 0.001, `${a} is not close to ${b}`);

describe('Dual-Loaded with bar weight', () => {
  test('100 kg barbell: 40 kg per side, 1x25 + 1x15', () => {
    const r = dual(100, 20);
    assert.equal(r.isExact, true);
    assert.deepEqual(plateMap(r), { 25: 1, 15: 1 });
    assert.equal(r.totalAchieved, 100);
  });
  test('60 kg barbell: 20 kg per side, 1x20', () => {
    const r = dual(60, 20);
    assert.equal(r.isExact, true);
    assert.deepEqual(plateMap(r), { 20: 1 });
    assert.equal(r.totalAchieved, 60);
  });
  test('135 kg barbell: 57.5 kg per side, 2x25 + 1x5 + 1x2.5', () => {
    const r = dual(135, 20);
    assert.equal(r.isExact, true);
    assert.deepEqual(plateMap(r), { 25: 2, 5: 1, 2.5: 1 });
    assert.equal(r.totalAchieved, 135);
  });
  test('20 kg (bar only): no plates needed', () => {
    const r = dual(20, 20);
    assert.equal(r.isEmpty, true);
    assert.equal(r.isExact, true);
    assert.equal(r.totalAchieved, 20);
  });
  test('target below bar weight: empty, with the bar as achieved', () => {
    const r = dual(15, 20);
    assert.equal(r.isEmpty, true);
    assert.equal(r.totalAchieved, 20);
  });
  test('21.25 kg barbell: 0.625 per side, a remainder (no 0.625 plate)', () => {
    const r = dual(21.25, 20);
    assert.equal(r.isExact, false);
    close(r.remainder, 0.625);
  });
});

describe('Dual-Loaded without bar (machine, bar = 0)', () => {
  test('100 kg machine: 50 per side, 2x25', () => {
    const r = dual(100, 0);
    assert.equal(r.isExact, true);
    assert.deepEqual(plateMap(r), { 25: 2 });
    assert.equal(r.totalAchieved, 100);
  });
  test('45 kg machine: 22.5 per side, 1x20 + 1x2.5', () => {
    const r = dual(45, 0);
    assert.equal(r.isExact, true);
    assert.deepEqual(plateMap(r), { 20: 1, 2.5: 1 });
  });
});

describe('Dual-Loaded with weightPerSide', () => {
  test('50 per side (plates only, bar excluded) with a 20 kg bar', () => {
    const r = calculatePlates({ targetWeight: 50, mode: 'dual', weightPerSide: true, barWeight: 20, plates: standard });
    assert.equal(r.isExact, true);
    assert.deepEqual(plateMap(r), { 25: 2 });
    assert.equal(r.perSideAchieved, 50);
    assert.equal(r.totalAchieved, 120);
  });
  test('perSideAchieved floors in the per-side scale', () => {
    const r = calculatePlates({ targetWeight: 24, mode: 'dual', weightPerSide: true, barWeight: 20, plates: standard });
    assert.ok(r.perSideAchieved <= 24);
    assert.ok(r.perSideAchieved > 0);
  });
});

describe('Single-Loaded', () => {
  const single = (targetWeight, barWeight) =>
    calculatePlates({ targetWeight, mode: 'single', weightPerSide: false, barWeight, plates: standard });
  test('50 kg single-loaded: all on one side, 2x25', () => {
    const r = single(50, 0);
    assert.equal(r.isExact, true);
    assert.equal(r.isSingleLoaded, true);
    assert.deepEqual(plateMap(r), { 25: 2 });
    assert.equal(r.totalAchieved, 50);
  });
  test('37.5 kg single-loaded: 1x25 + 1x10 + 1x2.5', () => {
    const r = single(37.5, 0);
    assert.equal(r.isExact, true);
    assert.deepEqual(plateMap(r), { 25: 1, 10: 1, 2.5: 1 });
  });
  test('bar weight is ignored in single-loaded mode', () => {
    const r = single(25, 20);
    assert.equal(r.isExact, true);
    assert.deepEqual(plateMap(r), { 25: 1 });
    assert.equal(r.totalAchieved, 25);
  });
});

describe('Quantity limits', () => {
  test('plates limited by quantity: uses the next smaller plate', () => {
    const plates = [
      { weight: 25, quantity: 1, enabled: true },
      { weight: 20, quantity: 4, enabled: true },
      { weight: 5, quantity: 4, enabled: true },
    ];
    const r = dual(100, 20, plates);
    assert.equal(r.isExact, true);
    assert.deepEqual(plateMap(r), { 25: 1, 5: 3 });
  });
  test('quantity exhausted forces a remainder', () => {
    const r = dual(60, 20, [{ weight: 10, quantity: 1, enabled: true }]);
    assert.equal(r.isExact, false);
    assert.equal(r.perSideAchieved, 10);
    close(r.remainder, 10);
  });
});

describe('Empty and disabled plates', () => {
  test('empty plate list: no plates, full remainder', () => {
    const r = dual(60, 20, []);
    assert.equal(r.isEmpty, true);
    assert.equal(r.isExact, false);
    close(r.remainder, 20);
  });
  test('all plates disabled: treated as empty', () => {
    const r = dual(60, 20, [
      { weight: 25, quantity: 4, enabled: false },
      { weight: 10, quantity: 4, enabled: false },
    ]);
    assert.equal(r.isEmpty, true);
    assert.equal(r.isExact, false);
  });
  test('zero-quantity plates are skipped', () => {
    const r = dual(60, 20, [
      { weight: 25, quantity: 0, enabled: true },
      { weight: 10, quantity: 4, enabled: true },
    ]);
    assert.equal(r.isExact, true);
    assert.deepEqual(plateMap(r), { 10: 2 });
  });
});

test('expandPlates: one entry per plate, heaviest first', () => {
  const e = expandPlates([
    { plate: standard[0], count: 2 },
    { plate: standard[4], count: 1 },
  ]);
  assert.deepEqual(e.map((p) => p.weight), [25, 25, 5]);
});

// ── Cases the page relies on ────────────────────────────────────────────────

test('the animation example: 147.5 kg on a 20 kg bar is 25, 25, 10, 2.5, 1.25 a side', () => {
  const r = dual(147.5, DEFAULT_BAR.kg, DEFAULT_PLATES.kg);
  assert.equal(r.isExact, true);
  assert.deepEqual(expandPlates(r.platesPerSide).map((p) => p.weight), [25, 25, 10, 2.5, 1.25]);
});

// The 55s are on the list but start off, as in the app from 1.1.23.
const with55s = DEFAULT_PLATES.lb.map((p) => ({ ...p, enabled: true }));

test('pounds defaults: 225 lb on a 45 lb bar is 2x45 a side', () => {
  const r = dual(225, DEFAULT_BAR.lb, DEFAULT_PLATES.lb);
  assert.equal(r.isExact, true);
  assert.deepEqual(plateMap(r), { 45: 2 });
});

test('pounds with the 55s turned on: 225 lb is 55 + 35 a side', () => {
  assert.deepEqual(plateMap(dual(225, DEFAULT_BAR.lb, with55s)), { 55: 1, 35: 1 });
});

test('pounds defaults: 315 lb is 3x45 a side, and 2x55 + 25 with the 55s on', () => {
  assert.deepEqual(plateMap(dual(315, DEFAULT_BAR.lb, DEFAULT_PLATES.lb)), { 45: 3 });
  assert.deepEqual(plateMap(dual(315, DEFAULT_BAR.lb, with55s)), { 55: 2, 25: 1 });
});

test('greedy is kept even where another mix would be exact (the app does the same)', () => {
  // 20 a side from one 15 and two 10s: heaviest first takes the 15, then no 10 fits the 5 left.
  const r = dual(60, 20, [{ weight: 15, quantity: 1 }, { weight: 10, quantity: 2 }]);
  assert.deepEqual(plateMap(r), { 15: 1 });
  close(r.remainder, 5);
});

test('past the default kg set: 25s run out at four a side', () => {
  // 300 kg: 140 a side. 4x25 = 100, 2x20 = 40.
  const r = dual(300, 20, DEFAULT_PLATES.kg);
  assert.deepEqual(plateMap(r), { 25: 4, 20: 2 });
  assert.equal(r.isExact, true);
});

test('remainder rounding matches the doubles the app computes', () => {
  // 100.1 kg: 40.05 a side; 25 + 15 leaves 0.05 (as a double, not exactly 0.05).
  const r = dual(100.1, 20, DEFAULT_PLATES.kg);
  assert.equal(r.isExact, false);
  assert.ok(r.remainder !== 0.05, 'the remainder is a double near 0.05, not 0.05 itself');
  assert.equal(formatWeight(r.remainder), '0.05');
});

test('formatWeight', () => {
  assert.equal(formatWeight(20), '20');
  assert.equal(formatWeight(1.25), '1.25');
  assert.equal(formatWeight(0.625), '0.625');
  assert.equal(formatWeight(61.25), '61.25');
  assert.equal(formatWeight(0.1 + 0.2), '0.3');
  assert.equal(formatWeight(-0), '0');
});

test('parseWeight', () => {
  assert.equal(parseWeight('100'), 100);
  assert.equal(parseWeight('62,5'), 62.5);
  assert.equal(parseWeight(' 62.5 '), 62.5);
  assert.equal(parseWeight('.5'), 0.5);
  assert.ok(Number.isNaN(parseWeight('')));
  assert.ok(Number.isNaN(parseWeight('abc')));
  assert.ok(Number.isNaN(parseWeight('-5')));
});

// ── Defaults against the app's source (only when badger-fit is checked out next to this repo) ──

// BADGER_FIT, or a badger-fit folder next to this repo or next to any folder above it (a git
// worktree sits a few levels inside the main checkout).
function findAppRepo() {
  if (process.env.BADGER_FIT) return process.env.BADGER_FIT;
  let dir = fileURLToPath(new URL('../../', import.meta.url));
  for (let i = 0; i < 6; i++) {
    const candidate = join(dir, '..', 'badger-fit');
    if (existsSync(join(candidate, '.git'))) return candidate;
    dir = join(dir, '..');
  }
  return null;
}
const appRepo = findAppRepo();
const appTag = 'v1.1.19';
function appFile(path) {
  try {
    return execFileSync('git', ['-C', appRepo, 'show', `${appTag}:${path}`], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  } catch {
    return null;
  }
}
const models = appRepo ? appFile('lib/features/tools/domain/plate_calculator_models.dart') : null;

test('default plates and bars match the app source', { skip: models ? false : 'badger-fit not checked out next to this repo' }, () => {
  const block = (name) => models.slice(models.indexOf(`const ${name} = [`), models.indexOf('];', models.indexOf(`const ${name} = [`)));
  const parse = (src) =>
    [...src.matchAll(/weight:\s*([\d.]+),\s*color:\s*Color\(0xFF([0-9A-F]{6})\),[^q]*quantity:\s*(\d+)/g)].map((m) => ({
      weight: Number(m[1]),
      color: `#${m[2]}`,
      quantity: Number(m[3]),
    }));
  // appTag predates 1.1.23, which turned the lb 55 off, so the on/off state is left out here.
  const sizes = (list) => list.map(({ weight, color, quantity }) => ({ weight, color, quantity }));
  assert.deepEqual(parse(block('_defaultKgPlates')), sizes(DEFAULT_PLATES.kg));
  assert.deepEqual(parse(block('_defaultLbsPlates')), sizes(DEFAULT_PLATES.lb));
  assert.match(models, /get defaults => PlateCalculatorConfig\(\s*defaultBarWeightKg: 20,/);
  assert.match(models, /get defaultsLbs => PlateCalculatorConfig\(\s*defaultBarWeightKg: 45,/);
});

test('the ported logic file is the one this port was made from', { skip: models ? false : 'badger-fit not checked out next to this repo' }, () => {
  const logic = appFile('lib/features/tools/domain/plate_calculator_logic.dart');
  // The lines the port depends on. If one changes in a later release, re-port and update appTag.
  for (const line of [
    'if (remaining < 0.001) break;',
    'final maxUsable = (remaining / plate.weight).floor();',
    'final count = maxUsable.clamp(0, plate.quantity);',
    'perSideTarget = platesTotal / 2;',
    '..sort((a, b) => b.weight.compareTo(a.weight)); // heaviest first',
  ]) {
    assert.ok(logic.includes(line), `missing in the app: ${line}`);
  }
});
