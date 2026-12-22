// Tests for the program spreadsheet generator.
// Run: npm run test:sheets   (node --test tool/sheets)
//
// What is proved here, and how:
//  1. Every sheet is built from the program's own .badger file: the distinct
//     percentages and the progression amounts in the file all appear on the sheet.
//  2. The committed files are what the generator makes now (no drift).
//  3. The formulas calculate to the numbers the generator cached. This asks
//     LibreOffice to evaluate a copy with no cached results. Skipped, with a
//     message, on a machine without LibreOffice.
//  4. Known weights match the app's arithmetic, in kg and in lb, worked out by
//     hand from reference_weight.dart (nearest-plate rounding, the bar floor,
//     the "must add at least one step" rule) and rule_amount.dart (kg/lb pairs).

import test, { before } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { unzipSync, strFromU8 } from 'fflate';
import { PROGRAMS_DIR, SHEETS_DIR, programSlugs, sheetName, buildProgram } from './index.mjs';
import { SETTINGS_ROW } from './common.mjs';
import { Grid } from './grid.mjs';
import { writeCsv } from './csv.mjs';
import { sofficePath, recalc } from './lo-recalc.mjs';

const slugs = programSlugs();
const built = Object.fromEntries(slugs.map((s) => [s, buildProgram(s)]));
const payloadOf = (slug) => JSON.parse(readFileSync(join(PROGRAMS_DIR, `${slug}.badger`), 'utf8')).payload;

const cellsOf = (grid) => [...grid.cells.entries()].map(([k, c]) => ({ r: +k.split(',')[0], c: +k.split(',')[1], ...c }));

function findRow(grid, text, from = 0) {
  for (let r = from; r < grid.rowCount; r++) if (grid.get(r, 0)?.v === text) return r;
  throw new Error(`No row "${text}" after row ${from}`);
}

function clone(grid) {
  const g = new Grid(grid.name);
  Object.assign(g, { widths: grid.widths, validations: grid.validations, freezeRows: grid.freezeRows, title: grid.title });
  for (const [k, v] of grid.cells) g.cells.set(k, { ...v });
  return g;
}

const lbVariant = (grid) => {
  const g = clone(grid);
  g.get(SETTINGS_ROW.unit, 1).v = 'lb';
  return g;
};

// ── 1. Built from the app's files ───────────────────────────────────────────

test('every program in the gallery gets an xlsx and a csv', () => {
  assert.equal(slugs.length, 16);
  for (const slug of slugs) {
    assert.ok(built[slug].xlsx.length > 1000, slug);
    assert.ok(built[slug].csv.startsWith(`${payloadOf(slug).routine.name} spreadsheet`), slug);
  }
});

test('the xlsx is a zip with the parts a spreadsheet app needs', () => {
  for (const slug of slugs) {
    const files = unzipSync(built[slug].xlsx);
    for (const part of ['[Content_Types].xml', 'xl/workbook.xml', 'xl/worksheets/sheet1.xml', 'xl/styles.xml']) {
      assert.ok(files[part], `${slug} lacks ${part}`);
    }
    const sheet = strFromU8(files['xl/worksheets/sheet1.xml']);
    const ruled = payloadOf(slug).days.some((d) => d.exercises.some((e) => e.progression));
    assert.equal(/<f>/.test(sheet), ruled, `${slug}: formulas exactly when the program has rules`);
  }
});

test('program-bearing sheets show every percentage and every rule amount from the file', () => {
  for (const slug of slugs) {
    const payload = payloadOf(slug);
    const ex = payload.days.flatMap((d) => d.exercises);
    const pcts = new Set(ex.flatMap((e) => e.predefined_sets.filter((s) => !s.is_warmup && s.percent_of_reference != null).map((s) => s.percent_of_reference)));
    const cells = cellsOf(built[slug].grid);
    const sheetPcts = new Set(cells.filter((c) => c.s === 'pct').map((c) => c.v));
    assert.deepEqual([...sheetPcts].sort((a, b) => a - b), [...pcts].sort((a, b) => a - b), `${slug} percentages`);

    // Every increment a rule adds on success, as a number in an input cell.
    const amounts = new Set(
      ex.flatMap((e) => e.progression?.clauses ?? [])
        .filter((c) => c.action === 'add_absolute' && ['all_sets_met', 'cycle_complete', 'driver_reps_between', 'driver_reps_at_least'].includes(c.trigger))
        .map((c) => c.amount),
    );
    const incCells = new Set(cells.filter((c) => c.f?.includes('"lb"') && typeof c.v === 'number').map((c) => c.v));
    for (const a of amounts) assert.ok(incCells.has(a) || cells.some((c) => c.f?.includes(`,${a},`) || c.f?.includes(`,${a})`)), `${slug}: ${a} kg increment missing`);

    // Every percentage step a rule adds on success (Madcow's weekly 2.5%), as a
    // number in a percentage input cell.
    const steps = new Set(
      ex.flatMap((e) => e.progression?.clauses ?? [])
        .filter((c) => c.action === 'add_percent' && c.percent > 0 && ['all_sets_met', 'cycle_complete', 'driver_reps_between', 'driver_reps_at_least'].includes(c.trigger))
        .map((c) => c.percent),
    );
    const stepCells = new Set(cells.filter((c) => c.s === 'inputPct').map((c) => c.v));
    for (const p of steps) assert.ok(stepCells.has(p), `${slug}: ${p}% step missing`);
  }
});

test('every exercise in the file is on its sheet', () => {
  for (const slug of slugs) {
    const names = new Set(payloadOf(slug).days.flatMap((d) => d.exercises.map((e) => e.exercise_name)));
    const text = writeCsv(built[slug].grid);
    for (const n of names) {
      // Accessories appear in a one-line list, the rest as their own rows.
      assert.ok(text.includes(n), `${slug} lacks ${n}`);
    }
  }
});

test('no formula or text carries a stray null or undefined', () => {
  for (const slug of slugs) {
    for (const c of cellsOf(built[slug].grid)) {
      assert.doesNotMatch(String(c.f ?? ''), /null|undefined|NaN/, `${slug} formula ${c.f}`);
      assert.doesNotMatch(String(c.v ?? ''), /null|undefined|NaN/, `${slug} cell ${c.v}`);
    }
  }
});

test('nSuns: every percentage lift gets a block with every set, and a lift with no rule reads its lender\'s training max', () => {
  const payload = payloadOf('nsuns-531lp');
  const grid = built['nsuns-531lp'].grid;
  const owner = (title) => findRow(grid, 'Training max', findRow(grid, title));
  for (const day of payload.days) {
    for (const e of day.exercises) {
      const sets = e.predefined_sets.filter((s) => !s.is_warmup);
      if (!sets.some((s) => s.percent_of_reference != null)) continue;
      const title = cellsOf(grid).find((c) => c.c === 0 && c.s === 'section' && String(c.v).startsWith(`${day.name}: ${e.exercise_name} (`));
      assert.ok(title, `${day.name} ${e.exercise_name} has no block`);
      sets.forEach((s, i) => {
        const r = findRow(grid, `Set ${i + 1}${s.is_progression_driver ? ' (the 1+ set)' : ''}`, title.r);
        assert.equal(grid.get(r, 1).v, `${s.reps}${s.is_amrap ? '+' : ''}`, `${day.name} ${e.exercise_name} set ${i + 1} reps`);
        assert.equal(grid.get(r, 2).v, s.percent_of_reference, `${day.name} ${e.exercise_name} set ${i + 1} percent`);
      });
    }
  }
  // Monday's volume bench has no rule: its training max is Thursday's bench max.
  // Close-grip bench, sumo deadlift and front squat read the lift the file names.
  const thursdayBench = owner('Bench / Close-Grip Bench: Flat Barbell Bench Press (tier 1)');
  const follows = [
    ['Bench / Press: Flat Barbell Bench Press (tier 1)', thursdayBench],
    ['Bench / Close-Grip Bench: Close-Grip Bench Press (tier 2)', thursdayBench],
    ['Squat / Sumo Deadlift: Sumo Deadlift (tier 2)', owner('Deadlift / Front Squat: Deadlift (tier 1)')],
    ['Deadlift / Front Squat: Barbell Front Squat (tier 2)', owner('Squat / Sumo Deadlift: Barbell Back Squat (tier 1)')],
  ];
  for (const [title, src] of follows) {
    const tm = owner(title);
    for (let c = 3; c < 11; c++) assert.equal(grid.get(tm, c).f, `${String.fromCharCode(65 + c)}${src + 1}`, `${title} week ${c - 2}`);
    // No input row of its own: the line under its training max says whose it is.
    assert.match(grid.get(tm + 1, 0).v, /^Follows the .* TM from the .* block (above|below)\. No rule of its own\.$/, title);
  }
  // The how-it-works text names the lifts that own a training max and the ones that borrow one.
  const csv = built['nsuns-531lp'].csv;
  assert.match(csv, /one TM each for Barbell Back Squat, Flat Barbell Bench Press, Deadlift and Overhead Barbell Press/);
  assert.match(csv, /Flat Barbell Bench Press on Bench \/ Press has no 1\+ set, so it never moves the TM/);
  assert.doesNotMatch(csv, /nine sets/);
});

test('a rule block names the lifts it covers, so each lift prints its own increment', () => {
  const csv = built['531-bbb'].csv;
  assert.match(csv, /Overhead Barbell Press, Flat Barbell Bench Press"[\s\S]{0,200}?add 2\.5 kg \/ 5 lb/);
  assert.match(csv, /"Deadlift, Barbell Back Squat"[\s\S]{0,200}?add 5 kg \/ 10 lb/);
  assert.match(built.gzclp.csv, /After failing at the last stage, go back to stage 1/);
});

test('no dashes or curly quotes in anything a sheet says (docs/writing_style.md)', () => {
  for (const slug of slugs) {
    const text = writeCsv(built[slug].grid);
    assert.doesNotMatch(text, /[–—‘’“”]/, slug);
  }
});

test('a sheet links to the app, its page and the progression help', () => {
  for (const slug of slugs) {
    const csv = built[slug].csv;
    assert.match(csv, /https:\/\/badger\.fit\/#download/, slug);
    assert.match(csv, /https:\/\/badger\.fit\/help\/progression\//, slug);
    assert.match(csv, /Run this program in Badger: https:\/\/badger\.fit\/(guides|programs)\//, slug);
  }
});

// ── 2. No drift ─────────────────────────────────────────────────────────────

// An xlsx is a zip, and the compressed bytes depend on the zlib build (the
// committed files differ byte for byte on ubuntu-latest). Compare the parts
// inside instead: same names, same XML. A csv is plain text, so compare bytes.
function sameContent(ext, committed, made) {
  if (ext !== 'xlsx') return Buffer.from(committed).equals(Buffer.from(made));
  const a = unzipSync(new Uint8Array(committed));
  const b = unzipSync(new Uint8Array(made));
  const names = Object.keys(a).sort();
  if (JSON.stringify(names) !== JSON.stringify(Object.keys(b).sort())) return false;
  return names.every((n) => Buffer.from(a[n]).equals(Buffer.from(b[n])));
}

test('the committed sheets are what the generator makes now', () => {
  for (const slug of slugs) {
    for (const [ext, data] of [['xlsx', built[slug].xlsx], ['csv', Buffer.from(built[slug].csv)]]) {
      const path = join(SHEETS_DIR, sheetName(slug, ext));
      assert.ok(existsSync(path), `${path} is missing, run npm run sheets`);
      assert.ok(sameContent(ext, readFileSync(path), data), `${path} is stale, run npm run sheets`);
    }
  }
});

test('building twice gives identical bytes', () => {
  const again = buildProgram('gzclp');
  assert.ok(Buffer.from(again.xlsx).equals(Buffer.from(built.gzclp.xlsx)));
});

// ── 3 and 4. Formulas and the app's arithmetic, through LibreOffice ─────────

const soffice = sofficePath();
const skip = soffice ? false : 'LibreOffice not installed';
let calc = {};

// nSuns with reps typed in: Thursday's bench T1 (the bench block with the 1+ set)
// got 5 reps on week 1's 1+ set, 1 rep on week 2's, 6 on week 3's; press T2 all
// sets done in week 1 ("y"), not in week 2.
const NSUNS_BENCH = 'Bench / Close-Grip Bench: Flat Barbell Bench Press (tier 1)';
function nsunsWithInputs() {
  const g = clone(built['nsuns-531lp'].grid);
  const t1 = findRow(g, NSUNS_BENCH);
  const inRow = findRow(g, 'Reps you got on the 1+ set', t1);
  g.set(inRow, 3, 5, { s: 'input' });
  g.set(inRow, 4, 1, { s: 'input' });
  g.set(inRow, 5, 6, { s: 'input' });
  const t2 = findRow(g, 'Bench / Press: Overhead Barbell Press (tier 2)');
  const yn = findRow(g, 'All sets done? (Y or N)', t2);
  g.set(yn, 3, 'y', { s: 'input' });
  g.set(yn, 4, 'N', { s: 'input' });
  return g;
}

before(() => {
  if (!soffice) return;
  const inputs = {};
  for (const slug of slugs) inputs[`kg-${slug}`] = built[slug].grid;
  for (const slug of ['531-bbb', 'madcow-5x5', 'nsuns-531lp', 'gzclp', 'stronglifts-5x5', 'starting-strength', 'rep-waves-3-day']) {
    inputs[`lb-${slug}`] = lbVariant(built[slug].grid);
  }
  inputs['nsuns-inputs'] = nsunsWithInputs();
  calc = recalc(soffice, inputs);
});

const num = (rows, r, c) => Number(rows[r][c]);

test('LibreOffice calculates every formula to the number the generator cached', { skip }, () => {
  let checked = 0;
  for (const slug of slugs) {
    const rows = calc[`kg-${slug}`];
    for (const cell of cellsOf(built[slug].grid)) {
      if (!cell.f || typeof cell.v !== 'number') continue;
      const got = num(rows, cell.r, cell.c);
      assert.ok(Math.abs(got - cell.v) < 1e-9, `${slug} ${cell.r},${cell.c}: sheet ${got}, cached ${cell.v}, formula ${cell.f}`);
      checked += 1;
    }
  }
  assert.ok(checked > 500, `only ${checked} formulas checked`);
});

function weekRow(rows, grid, block, label, nth = 0) {
  let r = findRow(grid, block);
  for (let i = 0; i <= nth; i++) r = findRow(grid, label, r + (i ? 1 : 0));
  return r;
}

test('5/3/1: weights round to the nearest plate and never fall below the bar', { skip }, () => {
  const grid = built['531-bbb'].grid;
  const press = findRow(grid, 'Press Day: Overhead Barbell Press');
  const wk1 = findRow(grid, 'Week 1', press);
  const wk4 = findRow(grid, 'Week 4', press);
  const kg = calc['kg-531-bbb'];
  // TM 45 kg. 65% = 29.25 -> 30. 75% = 33.75 is exactly half way between 32.5
  // and 35, and the app's plate snap sends a tie DOWN (equipment_snapper.dart,
  // _plateSnap): 32.5. 85% = 38.25 -> 37.5.
  assert.deepEqual([0, 1, 2].map((i) => num(kg, wk1 + i, 3)), [30, 32.5, 37.5]);
  // Cycle 2 TM is 47.5: 65% = 30.875 -> 30.
  assert.equal(num(kg, wk1, 4), 30);
  // Week 4, 40% of 45 = 18 -> 17.5, which is under the 20 kg bar: the bar.
  assert.equal(num(kg, wk4, 3), 20);
  // In pounds: TM 105, +5 lb per cycle (the 2.5 kg / 5 lb pair), 5 lb plates, 45 lb bar.
  const lb = calc['lb-531-bbb'];
  assert.deepEqual([0, 1, 2].map((i) => num(lb, wk1 + i, 3)), [70, 80, 90]);
  assert.equal(num(lb, wk4, 3), 45);
  const tmRow = findRow(grid, 'Training max', press);
  assert.deepEqual([3, 4, 5].map((c) => num(lb, tmRow, c)), [105, 110, 115]);
});

test('Madcow: the top set compounds 2.5% a week unrounded, and each set is rounded from it', { skip }, () => {
  const grid = built['madcow-5x5'].grid;
  const bench = findRow(grid, 'Flat Barbell Bench Press');
  const kg = calc['kg-madcow-5x5'];
  // The app multiplies the stored top set by 1.025 and keeps it unrounded
  // (progression_engine.dart, add_percent; a percent slot is not reconciled to a load).
  const close = (got, want) => [3, 4, 5, 6].forEach((c, i) => assert.ok(Math.abs(num(got, bench, c) - want[i]) < 1e-9, `week ${i + 1}: ${num(got, bench, c)} vs ${want[i]}`));
  close(kg, [40, 41, 42.025, 43.075625]);
  // The loads come from it through the plate snap: Monday's 100% set is 40, 40
  // (41 rounds down), 42.5, 42.5. A small step does not show every week.
  const monBench = findRow(grid, 'Flat Barbell Bench Press', findRow(grid, 'Monday - Medium'));
  const top = findRow(grid, 'Set 5 (top set)', monBench);
  assert.deepEqual([3, 4, 5, 6].map((c) => num(kg, top, c)), [40, 40, 42.5, 42.5]);
  // Friday's triple is 102.5% of the same top set: 102.5% of 40 is 41, which loads as 40.
  const friBench = findRow(grid, 'Flat Barbell Bench Press', findRow(grid, 'Friday - Heavy'));
  const triple = findRow(grid, 'Set 5', friBench);
  assert.equal(grid.get(triple, 2).v, 102.5);
  assert.equal(num(kg, triple, 3), 40);
  // A percentage step is unit-free: in pounds the same 2.5% on 95 lb, loads on a 5 lb grid.
  const lb = calc['lb-madcow-5x5'];
  close(lb, [95, 97.375, 99.809375, 102.304609375]);
  assert.deepEqual([3, 4, 5, 6].map((c) => num(lb, top, c)), [95, 95, 100, 100]);
  // Squat from 60: 60, 61.5, 63.0375.
  const squat = findRow(grid, 'Barbell Back Squat');
  assert.deepEqual([3, 4, 5].map((c) => Math.round(num(kg, squat, c) * 1e6) / 1e6), [60, 61.5, 63.0375]);
});

test('nSuns: the training max moves by the app\'s bands from the reps you type', { skip }, () => {
  const grid = built['nsuns-531lp'].grid;
  const g2 = nsunsWithInputs();
  const rows = calc['nsuns-inputs'];
  const t1 = findRow(g2, NSUNS_BENCH);
  const tm = findRow(g2, 'Training max', t1);
  // 70 kg start. 5 reps -> +5 (4 to 5 band) = 75. 1 rep -> +0 = 75. 6 reps -> +7.5 = 82.5.
  assert.deepEqual([3, 4, 5, 6].map((c) => num(rows, tm, c)), [70, 75, 75, 82.5]);
  // 95% set of 75 = 71.25 is half way between 70 and 72.5: a tie goes down, 70.
  const set3 = findRow(g2, 'Set 3 (the 1+ set)', t1);
  assert.equal(num(rows, set3, 3), 67.5);
  assert.equal(num(rows, set3, 4), 70);
  // Monday's volume bench has no 1+ set and reads the same training max, so the
  // reps typed on Thursday move it too. Its 85% sets on 75 = 63.75, a tie: 62.5.
  const mon = findRow(g2, 'Bench / Press: Flat Barbell Bench Press (tier 1)');
  const monTm = findRow(g2, 'Training max', mon);
  assert.deepEqual([3, 4, 5, 6].map((c) => num(rows, monTm, c)), [70, 75, 75, 82.5]);
  assert.equal(num(rows, findRow(g2, 'Set 3', mon), 4), 62.5);
  // Close-grip bench reads the bench max too: 40% of 82.5 = 33 -> 32.5.
  const cg = findRow(g2, 'Bench / Close-Grip Bench: Close-Grip Bench Press (tier 2)');
  assert.equal(num(rows, findRow(g2, 'Set 1', cg), 6), 32.5);
  // Tier 2 press: y (lower case) counts, N does not. 45 -> 47.5 -> 47.5.
  const t2 = findRow(g2, 'Bench / Press: Overhead Barbell Press (tier 2)');
  const tm2 = findRow(g2, 'Training max', t2);
  assert.deepEqual([3, 4, 5].map((c) => num(rows, tm2, c)), [45, 47.5, 47.5]);
  // Nothing typed: the training max holds.
  const blank = calc['kg-nsuns-531lp'];
  assert.deepEqual([3, 4, 5].map((c) => num(blank, findRow(grid, 'Training max', t1), c)), [70, 70, 70]);
  // In pounds, 50% of a 105 lb training max is 52.5, half way between 50 and 55: 50.
  const lbT2 = findRow(grid, 'Bench / Press: Overhead Barbell Press (tier 2)');
  const lbSet1 = findRow(grid, 'Set 1', lbT2);
  assert.equal(num(calc['lb-nsuns-531lp'], lbSet1, 3), 50);
  // The pound sheet steps +5 lb for the 2.5 kg pair only when reps are typed, so it also holds.
  assert.equal(num(calc['lb-nsuns-531lp'], findRow(grid, 'Training max', t1), 3), 155);
});

test('StrongLifts and GZCLP add the app\'s paired increments in pounds', { skip }, () => {
  const sl = built['stronglifts-5x5'].grid;
  const row = findRow(sl, 'Session 1');
  const squatCol = 2;
  const kg = calc['kg-stronglifts-5x5'];
  const lb = calc['lb-stronglifts-5x5'];
  // Session 1 and 3 and 5 train the squat on a 3-session rotation of A, B, A, B.
  assert.deepEqual([0, 1, 2].map((i) => num(kg, row + i, squatCol)), [60, 62.5, 65]);
  assert.deepEqual([0, 1, 2].map((i) => num(lb, row + i, squatCol)), [135, 140, 145]);
  // Deadlift is 1x5 on workout B only and adds 5 kg / 10 lb.
  const dlCol = 6;
  assert.deepEqual([1, 3].map((i) => num(kg, row + i, dlCol)), [60, 65]);
  assert.deepEqual([1, 3].map((i) => num(lb, row + i, dlCol)), [135, 145]);

  const gz = built.gzclp.grid;
  const wk = findRow(gz, 'Week 1', findRow(gz, 'Weight each week, if every set is made'));
  // Column 1 is Barbell Back Squat (T1): +5 kg a week from 60, +10 lb from 135.
  assert.deepEqual([0, 1, 2].map((i) => num(calc['kg-gzclp'], wk + i, 1)), [60, 65, 70]);
  assert.deepEqual([0, 1, 2].map((i) => num(calc['lb-gzclp'], wk + i, 1)), [135, 145, 155]);
});

test('Rep Waves: three weeks of reps, 105% and 110% of the working weight, drop sets and the 15-rep step', () => {
  const csv = built['rep-waves-3-day'].csv;
  for (const reps of ['3 × 10-12', '3 × 8-10', '3 × 6-8']) assert.ok(csv.includes(reps), reps);
  const pcts = new Set(cellsOf(built['rep-waves-3-day'].grid).filter((c) => c.s === 'pct').map((c) => c.v));
  assert.deepEqual([...pcts].sort(), [105, 110]);
  assert.match(csv, /Last set is a drop set: 2 drops of 20%/);
  assert.match(csv, /"Leg Press, Smith Machine Squat"[\s\S]{0,200}?add 5 kg \/ 10 lb[\s\S]{0,200}?add 7\.5 kg \/ 15 lb/);
  assert.match(csv, /After 3 misses in a row, take 10% off the weight/);
  assert.doesNotMatch(csv, /Bar weight/);
});

test('Rep Waves: weeks 2 and 3 round to the plate from the working weight, and each cycle adds the app\'s pair', { skip }, () => {
  const grid = built['rep-waves-3-day'].grid;
  const press = findRow(grid, 'Day A (Monday): Leg Press');
  const work = findRow(grid, 'Working weight', press);
  const wk1 = findRow(grid, 'Week 1', press);
  const kg = calc['kg-rep-waves-3-day'];
  const lb = calc['lb-rep-waves-3-day'];
  // 100 kg: 105% is 105 and 110% is 110. Cycle 2 is 105 (+5 kg on the leg press):
  // 110.25 rounds to 110 and 115.5 to 115 on the 2.5 kg step.
  assert.deepEqual([0, 1, 2].map((i) => num(kg, wk1 + i, 3)), [100, 105, 110]);
  assert.deepEqual([3, 4, 5].map((c) => num(kg, work, c)), [100, 105, 110]);
  assert.deepEqual([0, 1, 2].map((i) => num(kg, wk1 + i, 4)), [105, 110, 115]);
  // 225 lb: 236.25 is 235, and 247.5 is exactly half way, so the app's tie goes
  // down to 245. Cycle 2 adds the 5 kg pair, 10 lb.
  assert.deepEqual([0, 1, 2].map((i) => num(lb, wk1 + i, 3)), [225, 235, 245]);
  assert.deepEqual([3, 4, 5].map((c) => num(lb, work, c)), [225, 235, 245]);
});

void weekRow;
