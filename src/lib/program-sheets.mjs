// The two-week sheet at the top of each program guide.
//
// Every weight on a sheet is computed here from the program's rules and from the
// example starting weights below. Nothing in a table is typed by hand. The rules
// come from the app (badger-fit lib/core/database/seeds/seed_programs.dart and
// lib/features/routines/domain/progression_presets.dart) and are the same ones the
// shipped .badger files in public/programs carry.
//
// Assumption on every sheet: every set is made. A miss changes what the app does
// next (hold, deload, a new stage), which is a different sheet.

const STEP = 2.5; // kg. The app snaps to the plates in your gym; 1.25 kg plates load in 2.5 kg steps.
const BAR = 20; // kg. A load under the bar clamps up to it (reference_weight.dart, resolvePercentLoad).

/**
 * The app's "nearest" snap (workout/domain/equipment_snapper.dart, _plateSnap):
 * compare the next load down against the next load up, and on an exact tie keep
 * the lower one, `(target - down) <= (up - target) ? down : up`.
 */
export function snap(target) {
  const down = Math.floor(target / STEP + 1e-9) * STEP;
  const up = down + STEP;
  return Math.max(BAR, target - down <= up - target + 1e-9 ? down : up);
}

const fmt = (n) => (Number.isInteger(n) ? String(n) : String(Number(n.toFixed(2))));

/**
 * Programs that add a fixed step each time a lift appears (StrongLifts, Starting
 * Strength). `workouts` lists the lifts of A and B, `sequence` the order trained.
 */
function linearWeeks({ workouts, sequence, lifts, start }) {
  const w = { ...start };
  const seen = {};
  const rows = sequence.map((day, i) => {
    const items = workouts[day].map((key) => {
      const l = lifts[key];
      const item = { name: l.name, sets: l.sets, kg: fmt(w[key]), up: seen[key] ? l.step : 0 };
      seen[key] = true;
      w[key] += l.step;
      return item;
    });
    return { n: i + 1, day: `Workout ${day}`, items };
  });
  return [
    { label: 'Week 1', rows: rows.slice(0, 3) },
    { label: 'Week 2', rows: rows.slice(3, 6) },
  ];
}

// ---- StrongLifts 5x5 -----------------------------------------------------------------------
// Rule (public/programs/stronglifts-5x5.badger, linear / session): all_sets_met adds 2.5 kg,
// deadlift 5 kg. Workout A = squat, bench, row, each 5x5. Workout B = squat, overhead press
// 5x5, deadlift 1x5 (seed_programs.dart:100-125). A and B alternate.
export function strongliftsSheet() {
  const start = { squat: 20, bench: 20, row: 30, press: 20, dead: 40 };
  const lifts = {
    squat: { name: 'Squat', sets: '5×5', step: 2.5 },
    bench: { name: 'Bench', sets: '5×5', step: 2.5 },
    row: { name: 'Row', sets: '5×5', step: 2.5 },
    press: { name: 'Press', sets: '5×5', step: 2.5 },
    dead: { name: 'Deadlift', sets: '1×5', step: 5 },
  };
  return {
    weeks: linearWeeks({
      workouts: { A: ['squat', 'bench', 'row'], B: ['squat', 'press', 'dead'] },
      sequence: ['A', 'B', 'A', 'B', 'A', 'B'],
      lifts,
      start,
    }),
    lead: `The first two weeks of StrongLifts 5x5, in kg. Starting weights: squat ${start.squat}, bench ${start.bench}, row ${start.row}, press ${start.press}, deadlift ${start.dead}.`,
    rule: 'Make every set and each lift goes up 2.5 kg the next time it appears. Deadlift goes up 5 kg.',
  };
}

// ---- Starting Strength ---------------------------------------------------------------------
// Rule (public/programs/starting-strength.badger, linear / session): all_sets_met adds 5 kg on
// squat and deadlift, 2.5 kg on bench, press and row. A = squat 3x5, bench 3x5, deadlift 1x5.
// B = squat 3x5, overhead press 3x5, barbell row 3x5 (seed_programs.dart:140-166).
export function startingStrengthSheet() {
  const start = { squat: 30, bench: 20, dead: 40, press: 20, row: 30 };
  const lifts = {
    squat: { name: 'Squat', sets: '3×5', step: 5 },
    bench: { name: 'Bench', sets: '3×5', step: 2.5 },
    dead: { name: 'Deadlift', sets: '1×5', step: 5 },
    press: { name: 'Press', sets: '3×5', step: 2.5 },
    row: { name: 'Row', sets: '3×5', step: 2.5 },
  };
  return {
    weeks: linearWeeks({
      workouts: { A: ['squat', 'bench', 'dead'], B: ['squat', 'press', 'row'] },
      sequence: ['A', 'B', 'A', 'B', 'A', 'B'],
      lifts,
      start,
    }),
    lead: `The first two weeks of Starting Strength, in kg. Starting weights: squat ${start.squat}, bench ${start.bench}, deadlift ${start.dead}, press ${start.press}, row ${start.row}.`,
    rule: 'Make every set and the lift goes up the next time it appears: 5 kg for squat and deadlift, 2.5 kg for bench, press and row.',
  };
}

// ---- GZCLP ---------------------------------------------------------------------------------
// Rules (public/programs/gzclp.badger; progression_presets gzclpT1/T2/T3): T1 5x3 with the last
// set AMRAP; T2 3x10; all_sets_met adds 5 kg on squat and deadlift, 2.5 kg on bench and press,
// in both tiers. T3 3x15 with the last set AMRAP adds 2.5 kg only once that set reaches 25 reps
// (kGzclpT3DriverReps = 25), so T3 weights are held on this sheet. A T1 miss at 10x1 now leads to a
// 5RM test session, then 5x3 at 85% of the tested weight (app v123, not -10%); the first two
// weeks here never reach it.
// Days (scheduled 1,2,4,5): Day 1 squat T1, bench T2, lat pulldown T3. Day 2 press T1, deadlift
// T2, dumbbell row T3. Day 3 bench T1, squat T2, lat pulldown T3. Day 4 deadlift T1, press T2,
// dumbbell row T3. Each tier of a lift is its own slot with its own weight.
export function gzclpSheet() {
  const step = { squat: 5, dead: 5, bench: 2.5, press: 2.5 };
  const names = { squat: 'Squat', dead: 'Deadlift', bench: 'Bench', press: 'Press' };
  const t1Start = { squat: 60, press: 30, bench: 40, dead: 80 };
  const t2Start = { bench: 30, dead: 60, squat: 45, press: 20 };
  const t3Start = { pull: 40, row: 20 };
  const days = [
    { day: 'Day 1', t1: 'squat', t2: 'bench', t3: 'pull' },
    { day: 'Day 2', t1: 'press', t2: 'dead', t3: 'row' },
    { day: 'Day 3', t1: 'bench', t2: 'squat', t3: 'pull' },
    { day: 'Day 4', t1: 'dead', t2: 'press', t3: 'row' },
  ];
  const t1 = { ...t1Start };
  const t2 = { ...t2Start };
  const seen = new Set();
  const take = (tier, store, key) => {
    const id = `${tier}${key}`;
    const item = { kg: fmt(store[key]), up: seen.has(id) ? step[key] : 0 };
    seen.add(id);
    store[key] += step[key];
    return item;
  };
  const rows = [];
  for (let wk = 0; wk < 2; wk++) {
    days.forEach((d, i) => {
      rows.push({
        n: wk * 4 + i + 1,
        day: d.day,
        items: [
          { name: `${names[d.t1]} T1`, sets: '5×3+', ...take('1', t1, d.t1) },
          { name: `${names[d.t2]} T2`, sets: '3×10', ...take('2', t2, d.t2) },
          { name: d.t3 === 'pull' ? 'Lat pulldown T3' : 'Dumbbell row T3', sets: '3×15+', kg: fmt(t3Start[d.t3]), up: 0 },
        ],
      });
    });
  }
  return {
    weeks: [
      { label: 'Week 1', rows: rows.slice(0, 4) },
      { label: 'Week 2', rows: rows.slice(4, 8) },
    ],
    lead:
      'The first two weeks of GZCLP, in kg, at the first stage of each tier. Starting weights: ' +
      `T1 squat ${t1Start.squat}, press ${t1Start.press}, bench ${t1Start.bench}, deadlift ${t1Start.dead}; ` +
      `T2 bench ${t2Start.bench}, deadlift ${t2Start.dead}, squat ${t2Start.squat}, press ${t2Start.press}; ` +
      `T3 lat pulldown ${t3Start.pull}, dumbbell row ${t3Start.row}.`,
    rule: 'Make every set and a T1 or T2 lift goes up the next time it appears: 5 kg for squat and deadlift, 2.5 kg for bench and press. T3 stays put until its last set reaches 25 reps. A plus set is taken for as many reps as you can.',
  };
}

// ---- 5/3/1 Boring But Big ------------------------------------------------------------------
// Rules (public/programs/531-bbb.badger, wave_531 / cycle): a four-week wave of percentages of the
// training max. Week 1 is 5, 5, 5+ at 65, 75, 85%; week 2 is 3, 3, 3+ at 70, 80, 90%. The training
// max moves once, after week 4 (cycle_complete: +2.5 kg press and bench, +5 kg squat and deadlift),
// so weeks 1 and 2 use the same number. BBB: 5x10 of the day's own lift at 60% of the training max
// (seed_programs.dart:1415-1426). Days (scheduled 1,3,4,6): press, deadlift, bench, squat.
export function fiveThreeOneSheet() {
  const tm = { press: 40, dead: 100, bench: 60, squat: 80 };
  const days = [
    { day: 'Press day', key: 'press', name: 'Press' },
    { day: 'Deadlift day', key: 'dead', name: 'Deadlift' },
    { day: 'Bench day', key: 'bench', name: 'Bench' },
    { day: 'Squat day', key: 'squat', name: 'Squat' },
  ];
  const waves = [
    [[5, 65], [5, 75], [5, 85, true]],
    [[3, 70], [3, 80], [3, 90, true]],
  ];
  const rows = [];
  waves.forEach((wave, wk) => {
    days.forEach((d, i) => {
      rows.push({
        n: wk * 4 + i + 1,
        day: d.day,
        items: [
          { name: d.name, ramp: wave.map(([reps, pct, plus]) => `${reps}${plus ? '+' : ''} at ${fmt(snap((tm[d.key] * pct) / 100))}`) },
          { name: `${d.name} BBB`, sets: '5×10', kg: fmt(snap(tm[d.key] * 0.6)), up: 0 },
        ],
      });
    });
  });
  return {
    weeks: [
      { label: 'Week 1: fives', rows: rows.slice(0, 4) },
      { label: 'Week 2: threes', rows: rows.slice(4, 8) },
    ],
    lead: `The first two weeks of 5/3/1 Boring But Big, in kg. Training maxes: press ${tm.press}, deadlift ${tm.dead}, bench ${tm.bench}, squat ${tm.squat}.`,
    rule: 'Week 1 is 65, 75 and 85% of the training max and week 2 is 70, 80 and 90%, then five sets of ten at 60%. The training max only moves after week 4, so it is the same in both weeks. The accessory lifts are left out.',
  };
}

// ---- nSuns 531LP ---------------------------------------------------------------------------
// Rules (app PR 371, seeded_program_fidelity_v121.dart _kNsunsDays, checked 2026-12-04): the
// 4-day version, days scheduled 1,2,4,5. Each day is a T1 lift (nine sets) and a T2 lift (eight
// sets), every set a percentage of a training max.
//   Monday: bench volume wave (65x8, 75x6, 85x4 three times, 80x5, 75x6, 70x7, 65x8+; no driver,
//   no rule) then overhead press T2 on its own max.
//   Tuesday: squat (75x5, 85x3, 95x1+ driver, 90x3, 85x3, 80x3, 75x5, 70x5, 65x5+) then sumo
//   deadlift (50x5, 60x5, 70 at 3/5/7/4/6/8) reading the DEADLIFT max.
//   Thursday: bench (75x5, 85x3, 95x1+ driver, 90x3, 85x5, 80x3, 75x5, 70x3, 65x5+) then
//   close-grip bench (40x6, 50x5, 60 at 3/5/7/4/6/8) reading the BENCH max.
//   Friday: deadlift (75x5, 85x3, 95x1+ driver, 90x3, 85x3, 80x3, 75x3, 70x3, 65x3+) then front
//   squat (35x5, 45x5, 55 at 3/5/7/4/6/8) reading the SQUAT max.
// Four training maxes: bench, squat, deadlift, press. Week 1 only: the T1 training max moves by
// the reps on the 95% 1+ set (0-1 holds, 2-3 adds 2.5 kg, 4-5 adds 5 kg, 6+ adds 7.5 kg), so
// week 2 depends on a number the sheet cannot honestly assume.
export function nsunsSheet() {
  const max = { bench: 70, squat: 90, press: 50, dead: 110 };
  const t1Volume = [[8, 65], [6, 75], [4, 85], [4, 85], [4, 85], [5, 80], [6, 75], [7, 70], ['8+', 65]];
  const t1Squat = [[5, 75], [3, 85], ['1+', 95], [3, 90], [3, 85], [3, 80], [5, 75], [5, 70], ['5+', 65]];
  const t1Bench = [[5, 75], [3, 85], ['1+', 95], [3, 90], [5, 85], [3, 80], [5, 75], [3, 70], ['5+', 65]];
  const t1Dead = [[5, 75], [3, 85], ['1+', 95], [3, 90], [3, 85], [3, 80], [3, 75], [3, 70], ['3+', 65]];
  const t2Wave = (first, second, top) => [[first, top - 20], [second, top - 10], [3, top], [5, top], [7, top], [4, top], [6, top], [8, top]];
  const days = [
    { day: 'Monday', t1: ['Bench volume', 'bench', t1Volume], t2: ['Press T2', 'press', t2Wave(6, 5, 70)] },
    { day: 'Tuesday', t1: ['Squat T1', 'squat', t1Squat], t2: ['Sumo deadlift T2', 'dead', t2Wave(5, 5, 70)] },
    { day: 'Thursday', t1: ['Bench T1', 'bench', t1Bench], t2: ['Close-grip bench T2', 'bench', t2Wave(6, 5, 60)] },
    { day: 'Friday', t1: ['Deadlift T1', 'dead', t1Dead], t2: ['Front squat T2', 'squat', t2Wave(5, 5, 55)] },
  ];
  const ramp = (wave, m) => wave.map(([reps, pct]) => `${reps} at ${fmt(snap((m * pct) / 100))}`);
  return {
    weeks: [
      {
        label: 'Week 1',
        rows: days.map((d, i) => ({
          n: i + 1,
          day: d.day,
          items: [
            { name: d.t1[0], ramp: ramp(d.t1[2], max[d.t1[1]]) },
            { name: d.t2[0], ramp: ramp(d.t2[2], max[d.t2[1]]) },
          ],
        })),
      },
    ],
    lead: `Week 1 of nSuns 531LP, in kg, as reps at a weight. Training maxes: bench ${max.bench}, squat ${max.squat}, deadlift ${max.dead}, press ${max.press}. The second lift of the day reads the related main lift's max: sumo deadlift the deadlift, close-grip bench the bench, front squat the squat.`,
    rule: 'Only week 1 is shown. Week 2 depends on the reps you log on the 1+ set, because that decides how far the training max moves. The accessory lifts are left out.',
  };
}

// ---- Madcow 5x5 ----------------------------------------------------------------------------
// Rules (app PR 371, seeded_program_fidelity_v121.dart _convertMadcowV121, checked 2026-12-04):
// every set is a percentage of the lift's top set, one top set per lift shared by all its days.
// Monday: squat, bench, row, 5x5 at 50/62.5/75/87.5/100%. Wednesday: squat 4x5 at 50/62.5/75/75%;
// press and deadlift 4x5 at 62.5/75/87.5/100%. Friday: squat, bench, row, 5 at 50/62.5/75/87.5%,
// then 3 at 102.5% (the driver, 2.5% over Monday's top set) and 8 at 75%. The top set moves once a
// week when every set is met (madcow_weekly): +2.5% of the top set on all five ruled slots. Friday
// moves squat, bench and row, Wednesday moves press and deadlift. Two missed weeks in a row drop
// the top set 10%. Week 2 reads the week 1 top set plus 2.5%, then goes through the snap like
// every other load.
export function madcowSheet() {
  const top1 = { squat: 60, bench: 50, row: 50, press: 35, dead: 70 };
  const STEP_PCT = 2.5;
  const names = { squat: 'Squat', bench: 'Bench', row: 'Row', press: 'Press', dead: 'Deadlift' };
  const at = (top, pct) => snap((top * pct) / 100);
  const range = (top, from, to) => `${fmt(at(top, from))} to ${fmt(at(top, to))}`;
  const rows = [];
  for (let wk = 0; wk < 2; wk++) {
    const top = Object.fromEntries(Object.keys(top1).map((k) => [k, top1[k] * (1 + (wk * STEP_PCT) / 100)]));
    rows.push(
      {
        n: wk * 3 + 1,
        day: 'Monday',
        items: ['squat', 'bench', 'row'].map((k) => ({ name: names[k], sets: '5×5 ramp', kg: range(top[k], 50, 100) })),
      },
      {
        n: wk * 3 + 2,
        day: 'Wednesday',
        items: [
          { name: names.squat, sets: '4×5 ramp', kg: range(top.squat, 50, 75) },
          { name: names.press, sets: '4×5 ramp', kg: range(top.press, 62.5, 100) },
          { name: names.dead, sets: '4×5 ramp', kg: range(top.dead, 62.5, 100) },
        ],
      },
      {
        n: wk * 3 + 3,
        day: 'Friday',
        items: ['squat', 'bench', 'row'].map((k) => ({
          name: names[k],
          sets: '4×5 ramp, 1×3, 1×8',
          kg: `${range(top[k], 50, 87.5)}, 3 at ${fmt(at(top[k], 102.5))}, 8 at ${fmt(at(top[k], 75))}`,
        })),
      },
    );
  }
  return {
    weeks: [
      { label: 'Week 1', rows: rows.slice(0, 3) },
      { label: 'Week 2', rows: rows.slice(3, 6) },
    ],
    lead: `The first two weeks of Madcow 5x5, in kg, as the lightest and heaviest set of each ramp. Top sets: squat ${top1.squat}, bench ${top1.bench}, row ${top1.row}, press ${top1.press}, deadlift ${top1.dead}.`,
    rule: 'Make every set and the top set goes up 2.5% each week. Friday\'s triple is 2.5% over Monday\'s top set, so next Monday lands on it. Loads are rounded to 2.5 kg, so a small step may not show on the bar for a week or two.',
  };
}

export const programSheets = {
  'stronglifts-5x5-tracker': strongliftsSheet,
  'starting-strength-app': startingStrengthSheet,
  'gzclp-app': gzclpSheet,
  '531-app': fiveThreeOneSheet,
  'nsuns-app': nsunsSheet,
  'madcow-app': madcowSheet,
};
