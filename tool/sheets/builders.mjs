// One builder per program family. Each reads the program's own payload (the
// .badger file the app exported) and returns a Grid. Nothing about a lift's sets,
// percentages or rules is typed in here: it all comes from the file, so a change
// to a seeded program shows up in the sheet the next time the generator runs.
//
// Families, picked by the progression scheme the file carries:
//   rep_wave       Rep Waves: the reps change each week, the weight moves once per cycle
//   wave_531       5/3/1 Boring But Big (4-week wave) and 5/3/1 for Beginners (3-week wave, FSL)
//   nsuns_t1/t2    nSuns 531LP: percentages of a training max that moves weekly
//   madcow_weekly  Madcow 5x5: percentages of a top set that moves weekly
//   gzclp_t1/t2/t3 GZCLP: stage ladders, adds weight when every set is met
//   linear         StrongLifts 5x5, Starting Strength: add weight each session
//   (none)         the other programs: a plan with a weight log

import { ref } from './grid.mjs';
import {
  snap, snapF, percentLoad, percentF, nextWorking, nextF, incF, unitF, WEEKDAY,
  startSheet, sectionBar, headerRow, textLines,
} from './common.mjs';
import { describeSets, ruleBlocks, successIncrementKg, num, pairText } from './rules.mjs';

// Example starting numbers, in kg and lb. They only fill the yellow cells so the
// sheet shows real figures on first open; the reader types over them.
const EXAMPLE = {
  'Barbell Back Squat': [100, 225],
  'Flat Barbell Bench Press': [70, 155],
  Deadlift: [120, 275],
  'Overhead Barbell Press': [45, 105],
  'Barbell Row': [60, 135],
  'Incline Barbell Bench Press': [50, 115],
  'Sumo Deadlift': [100, 225],
  'Lat Pulldown': [50, 110],
  'Dumbbell Row': [25, 55],
};
// Starting (not training-max) weights for the programs that begin light.
const START = {
  'Barbell Back Squat': [60, 135],
  'Flat Barbell Bench Press': [40, 95],
  Deadlift: [60, 135],
  'Overhead Barbell Press': [30, 65],
  'Barbell Row': [40, 95],
  'Lat Pulldown': [40, 90],
  'Dumbbell Row': [15, 35],
};
const lookup = (table, name) => table[name] ?? [40, 90];

/** An input cell holding an example that switches with the unit. */
function exampleInput(g, r, c, [kg, lb]) {
  g.set(r, c, kg, { f: unitF(kg, lb), s: 'input' });
}


/**
 * The closing "rules" section: one block per distinct rule, headed by the lifts
 * it covers, so each lift's own increment is the one printed.
 * `label(exercise)` names a lift in the heading.
 */
function writeRules(g, r, payload, cols, label = (e) => e.exercise_name) {
  sectionBar(g, r, 'The rules', cols);
  r += 1;
  const ruled = payload.days.flatMap((d) => d.exercises).filter((e) => e.progression);
  for (const { names, text } of ruleBlocks(ruled.map((e) => ({ name: label(e), progression: e.progression })))) {
    g.set(r++, 0, names.join(', '), { s: 'bold' });
    r = textLines(g, r, text);
  }
  return r;
}

const weeksFor = (sets) => {
  const byWeek = new Map();
  for (const s of sets.filter((x) => !x.is_warmup)) {
    const w = s.week_index ?? 0;
    if (!byWeek.has(w)) byWeek.set(w, []);
    byWeek.get(w).push(s);
  }
  return [...byWeek.entries()].sort((a, b) => a[0] - b[0]).map(([, v]) => v);
};

const repLabel = (s) => `${s.reps}${s.is_amrap ? '+' : ''}`;

function accessoriesLine(day, usedKeys) {
  const rest = day.exercises.filter(
    (e) => !e.progression && !(e.progression_group_key && usedKeys.has(e.progression_group_key)),
  );
  if (!rest.length) return null;
  return `Accessories: ${rest.map((e) => `${e.exercise_name} ${describeSets(e.predefined_sets)}`).join('; ')}.`;
}

// ── 5/3/1 Boring But Big ─────────────────────────────────────────────────────

const CYCLES = 3;

function build531(ctx) {
  const { payload } = ctx;
  const widths = [26, 18, 16, 14, 14, 14];
  const { g, row: top } = startSheet({ ...ctx, widths });
  let r = top;
  r = textLines(g, r, [
    'Each day has one main lift. Its training max (TM) runs a four-week wave, then you do Boring But Big sets of the same lift.',
    'Fill in the four training maxes. Later cycles assume you reached the minimum reps on every plus set.',
  ], 'note') + 1;

  for (const day of payload.days) {
    const main = day.exercises.find((e) => e.progression?.scheme === 'wave_531');
    if (!main) continue;
    const key = main.progression_group_key;
    const bbb = day.exercises.find((e) => !e.progression && e.progression_group_key === key);
    const bump = successIncrementKg(main.progression);

    sectionBar(g, r, `${day.name}: ${main.exercise_name}`, widths.length);
    r += 1;
    headerRow(g, r, ['', '', '', 'Cycle 1', 'Cycle 2', 'Cycle 3']);
    r += 1;
    const tmRow = r;
    const bumpRow = r + 1;
    g.set(tmRow, 0, 'Training max', { s: 'bold' });
    exampleInput(g, tmRow, 3, lookup(EXAMPLE, main.exercise_name));
    g.set(bumpRow, 0, 'Training max goes up by (each cycle)', { s: 'bold' });
    g.set(bumpRow, 3, bump, { f: incF(bump), s: 'input' });
    const [tmKg] = lookup(EXAMPLE, main.exercise_name);
    for (let k = 1; k < CYCLES; k++) {
      g.set(tmRow, 3 + k, tmKg + bump * k, {
        f: `${ref(tmRow, 2 + k)}+${ref(bumpRow, 3, 'rc')}`,
        s: 'calc',
      });
    }
    r += 2;
    headerRow(g, r, ['Week', 'Reps', '% of training max', '', '', '']);
    r += 1;

    weeksFor(main.predefined_sets).forEach((sets, wi) => {
      sets.forEach((s, si) => {
        g.set(r, 0, si === 0 ? `Week ${wi + 1}` : '', { s: 'bold' });
        g.set(r, 1, repLabel(s), { s: 'muted' });
        g.set(r, 2, s.percent_of_reference, { s: 'pct' });
        for (let k = 0; k < CYCLES; k++) {
          const tm = tmKg + bump * k;
          g.set(r, 3 + k, percentLoad((tm * s.percent_of_reference) / 100), {
            f: percentF(`${ref(tmRow, 3 + k, 'r')}*${ref(r, 2, 'c')}/100`),
            s: 'calc',
          });
        }
        r += 1;
      });
    });

    if (bbb) {
      const sets = bbb.predefined_sets.filter((s) => !s.is_warmup);
      const p = sets[0].percent_of_reference;
      g.set(r, 0, 'Boring But Big', { s: 'bold' });
      g.set(r, 1, describeSets(sets), { s: 'muted' });
      g.set(r, 2, p, { s: 'pct' });
      for (let k = 0; k < CYCLES; k++) {
        const tm = tmKg + bump * k;
        g.set(r, 3 + k, percentLoad((tm * p) / 100), {
          f: percentF(`${ref(tmRow, 3 + k, 'r')}*${ref(r, 2, 'c')}/100`),
          s: 'calc',
        });
      }
      r += 1;
    }
    const acc = accessoriesLine(day, new Set([key]));
    if (acc) g.set(r++, 0, acc, { s: 'note' });
    r += 1;
  }

  writeRules(g, r, payload, widths.length);
  return g;
}

// ── nSuns 531LP ──────────────────────────────────────────────────────────────
// Every lift that carries percentages gets a block with all its sets. A lift
// with an nSuns rule owns a training max and moves it (tier 1 by the reps on its
// 1+ set, tier 2 when every set is done). A percentage lift without a rule uses
// another lift's training max, found the way the app finds it
// (`_borrowedReference` in badger-fit progression_providers.dart): the named
// lender (`percent_reference`), then the progression group, then the same
// exercise elsewhere in the routine. Its block's training max row follows the
// owner's, so typing reps in one place moves every block that reads that max.

const NSUNS_WEEKS = 8;
const FIRST_WEEK_COL = 3;
const NSUNS_SCHEMES = new Set(['nsuns_t1', 'nsuns_t2']);

function bandsOf(progression) {
  return progression.clauses
    .filter((c) => c.trigger === 'driver_reps_between' || c.trigger === 'driver_reps_at_least')
    .map((c) => ({ min: c.reps_min, kg: c.action === 'add_absolute' ? c.amount : 0 }))
    .sort((a, b) => b.min - a.min);
}

const hasPercent = (e) => e.predefined_sets.some((s) => !s.is_warmup && s.percent_of_reference != null);

/** "a, b and c" */
const listText = (items) => (items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`);

function buildNsuns(ctx) {
  const { payload } = ctx;
  const widths = [34, 14, 14, ...Array(NSUNS_WEEKS).fill(11)];
  const { g, row: top } = startSheet({ ...ctx, widths });
  let r = top;

  const slots = payload.days.flatMap((day) => day.exercises.map((e) => ({ day, e })));
  // Tier 1 owners first (bench, squat, deadlift), then the tier 2 ones, each in day order.
  const owners = [
    ...slots.filter(({ e }) => e.progression?.scheme === 'nsuns_t1'),
    ...slots.filter(({ e }) => e.progression?.scheme === 'nsuns_t2'),
  ];
  const ownerOf = ({ e }) => {
    if (NSUNS_SCHEMES.has(e.progression?.scheme)) return owners.find((o) => o.e === e);
    const lender = e.percent_reference?.exercise_name;
    if (lender) return owners.find((o) => o.e.exercise_name === lender);
    if (e.progression_group_key) {
      const grouped = owners.find((o) => o.e.progression_group_key === e.progression_group_key);
      if (grouped) return grouped;
    }
    return owners.find((o) => o.e.exercise_name === e.exercise_name);
  };
  const blocks = slots.filter(({ e }) => hasPercent(e)).map((slot) => {
    const owner = ownerOf(slot);
    if (!owner) throw new Error(`nSuns: no training max for ${slot.day.name} ${slot.e.exercise_name}`);
    const pctLifts = slot.day.exercises.filter(hasPercent);
    const tier1 = slot.e.progression
      ? slot.e.progression.scheme === 'nsuns_t1'
      : pctLifts.indexOf(slot.e) === 0;
    return { ...slot, owner, tier1, own: owner.e === slot.e };
  });
  const tierText = (b) => (b.tier1 ? 'tier 1' : 'tier 2');
  const blockTitle = (b) => `${b.day.name}: ${b.e.exercise_name} (${tierText(b)})`;
  const ownerBlock = (o) => blocks.find((b) => b.e === o.e);

  const t1Owners = blocks.filter((b) => b.own && b.tier1).map((b) => b.e.exercise_name);
  const t2Owners = blocks.filter((b) => b.own && !b.tier1).map((b) => b.e.exercise_name);
  const borrowers = blocks.filter((b) => !b.own);
  const sameLift = borrowers.filter((b) => b.e.exercise_name === b.owner.e.exercise_name);
  const otherLift = borrowers.filter((b) => b.e.exercise_name !== b.owner.e.exercise_name);
  const lines = [
    `Every set is a percentage of a training max (TM). There is one TM each for ${listText(owners.map((o) => o.e.exercise_name))}, and each moves once a week.`,
  ];
  if (t1Owners.length) lines.push(`${listText(t1Owners)}: type the reps you got on the 1+ set, and the next week's TM updates.`);
  if (t2Owners.length) lines.push(`${listText(t2Owners)}: type Y or N for all sets done, and the next week's TM updates.`);
  for (const b of sameLift) {
    lines.push(`${b.e.exercise_name} on ${b.day.name} has no 1+ set, so it never moves the TM. It uses the TM that ${b.owner.day.name} moves.`);
  }
  if (otherLift.length) {
    lines.push(`These lifts have no rule of their own and use the related main lift's TM: ${listText(otherLift.map((b) => `${b.e.exercise_name} the ${b.owner.e.exercise_name} TM`))}.`);
  }
  r = textLines(g, r, lines, 'note') + 1;

  const tmRowOf = new Map(); // owner exercise -> its block's training max row
  const pending = []; // borrowed training max rows, filled once every owner has a row
  for (const day of payload.days) {
    for (const b of blocks.filter((x) => x.day === day)) {
      const { e } = b;
      sectionBar(g, r, blockTitle(b), widths.length);
      r += 1;
      headerRow(g, r, ['', '', '', ...Array.from({ length: NSUNS_WEEKS }, (_, i) => `Week ${i + 1}`)]);
      r += 1;
      const tmRow = r;
      const [tmKg] = lookup(EXAMPLE, b.owner.e.exercise_name);
      g.set(tmRow, 0, 'Training max', { s: 'bold' });
      if (b.own) {
        tmRowOf.set(e, tmRow);
        const inRow = r + 1;
        const bumpRow = r + 2;
        g.set(inRow, 0, b.tier1 ? 'Reps you got on the 1+ set' : 'All sets done? (Y or N)', { s: 'bold' });
        g.set(bumpRow, 0, 'Training max goes up by', { s: 'bold' });
        const bands = bandsOf(e.progression);
        const flat = e.progression.clauses.find((c) => c.trigger === 'all_sets_met' && c.action === 'add_absolute');
        for (let w = 0; w < NSUNS_WEEKS; w++) {
          const col = FIRST_WEEK_COL + w;
          g.set(inRow, col, '', { s: 'input' });
          if (w === 0) exampleInput(g, tmRow, col, lookup(EXAMPLE, e.exercise_name));
          else {
            g.set(tmRow, col, tmKg, {
              f: `${ref(tmRow, col - 1)}+${ref(bumpRow, col - 1)}`,
              s: 'calc',
            });
          }
          const input = ref(inRow, col);
          let f;
          if (b.tier1) {
            f = bands.reduceRight(
              (inner, band) => `IF(${input}>=${band.min},${band.kg ? incF(band.kg) : 0},${inner})`,
              '0',
            );
            f = `IF(${input}="",0,${f})`;
          } else {
            f = `IF(UPPER(${input})="Y",${incF(flat.amount)},0)`;
          }
          g.set(bumpRow, col, 0, { f, s: 'calc' });
        }
        if (!b.tier1) g.validations.push({ ref: `${ref(inRow, FIRST_WEEK_COL)}:${ref(inRow, FIRST_WEEK_COL + NSUNS_WEEKS - 1)}`, list: ['Y', 'N'] });
        r += 3;
      } else {
        pending.push({ row: tmRow, owner: b.owner.e, tmKg });
        const where = blocks.indexOf(ownerBlock(b.owner)) < blocks.indexOf(b) ? 'above' : 'below';
        g.set(r + 1, 0, `Follows the ${b.owner.e.exercise_name} TM from the ${b.owner.day.name} block ${where}. No rule of its own.`, { s: 'note' });
        r += 2;
      }
      headerRow(g, r, ['Set', 'Reps', '% of TM', ...Array(NSUNS_WEEKS).fill('')]);
      r += 1;
      e.predefined_sets.filter((s) => !s.is_warmup).forEach((s, i) => {
        g.set(r, 0, `Set ${i + 1}${s.is_progression_driver ? ' (the 1+ set)' : ''}`, { s: 'bold' });
        g.set(r, 1, repLabel(s), { s: 'muted' });
        g.set(r, 2, s.percent_of_reference, { s: 'pct' });
        for (let w = 0; w < NSUNS_WEEKS; w++) {
          const col = FIRST_WEEK_COL + w;
          g.set(r, col, percentLoad((tmKg * s.percent_of_reference) / 100), {
            f: percentF(`${ref(tmRow, col, 'r')}*${ref(r, 2, 'c')}/100`),
            s: 'calc',
          });
        }
        r += 1;
      });
      r += 1;
    }
    const rest = day.exercises.filter((e) => !hasPercent(e) && !e.progression);
    if (rest.length) {
      g.set(r - 1, 0, `Accessories: ${rest.map((e) => `${e.exercise_name} ${describeSets(e.predefined_sets)}`).join('; ')}.`, { s: 'note' });
      r += 1;
    }
  }
  for (const { row, owner, tmKg } of pending) {
    const src = tmRowOf.get(owner);
    for (let w = 0; w < NSUNS_WEEKS; w++) {
      const col = FIRST_WEEK_COL + w;
      g.set(row, col, tmKg, { f: ref(src, col), s: 'calc' });
    }
  }

  writeRules(g, r, payload, widths.length, (e) => `${e.exercise_name} (${e.progression.scheme === 'nsuns_t1' ? 'tier 1' : 'tier 2'})`);
  return g;
}

// ── Madcow 5x5 ───────────────────────────────────────────────────────────────
// Every set is a percentage of its lift's top set (the 100% set). One top set
// per progression group, moved once a week by the group's one ruled slot. The
// app adds a percentage step to the stored top set and keeps it unrounded (a
// percent slot is never reconciled to a load: routine_log_preview_screen.dart
// reconciles only non-percent sets); each set's load is then rounded to the
// plates.

const MADCOW_WEEKS = 12;
const MC_WEEK_COL = 3;

/** The weekly percentage step a rule adds on success, or null. */
function successPercent(progression) {
  const c = progression.clauses.find(
    (x) => x.action === 'add_percent' && x.percent > 0 && ['all_sets_met', 'cycle_complete', 'driver_reps_at_least'].includes(x.trigger),
  );
  return c ? c.percent : null;
}

function buildMadcow(ctx) {
  const { payload } = ctx;
  const widths = [34, 12, 14, ...Array(MADCOW_WEEKS).fill(9)];
  const { g, row: top } = startSheet({ ...ctx, widths });
  let r = top;

  // One top set per progression group, with the step taken from the one slot
  // in the group that carries the rule.
  const groups = new Map();
  for (const day of payload.days) {
    for (const e of day.exercises) {
      const k = e.progression_group_key;
      if (!k) continue;
      if (!groups.has(k)) groups.set(k, { name: e.exercise_name, pct: null, kg: null, day: null });
      if (e.progression) {
        const grp = groups.get(k);
        grp.pct = successPercent(e.progression);
        grp.kg = grp.pct == null ? successIncrementKg(e.progression) : null;
        grp.day = day;
        if (grp.pct == null && grp.kg == null) throw new Error(`Madcow: no weekly step for ${e.exercise_name}`);
      }
    }
  }
  const byDay = new Map();
  for (const grp of groups.values()) {
    const wd = WEEKDAY[grp.day.scheduled_days?.[0]] ?? grp.day.name;
    if (!byDay.has(wd)) byDay.set(wd, []);
    byDay.get(wd).push(grp.name);
  }
  const steps = new Set([...groups.values()].map((grp) => (grp.pct != null ? `${num(grp.pct)}%` : pairText(grp.kg))));
  r = textLines(g, r, [
    'Every set is a percentage of that lift\'s top set (the 100% set). The top set goes up once a week.',
    `This sheet assumes you made every set, so each top set goes up ${listText([...steps])} a week. ${[...byDay].map(([wd, names]) => `${wd} moves ${listText(names)}`).join('; ')}.`,
    'The top set is kept unrounded, the way the app keeps it. Each set\'s load is rounded to your plates, so a small step may not show on the bar every week.',
  ], 'note') + 1;

  sectionBar(g, r, 'Top sets', widths.length);
  r += 1;
  headerRow(g, r, ['Lift', 'Start', 'Add each week', ...Array.from({ length: MADCOW_WEEKS }, (_, i) => `Week ${i + 1}`)]);
  r += 1;
  const rowOf = new Map();
  for (const [key, grp] of groups) {
    rowOf.set(key, r);
    const [startKg] = lookup(START, grp.name);
    g.set(r, 0, grp.name, { s: 'bold' });
    exampleInput(g, r, 1, lookup(START, grp.name));
    if (grp.pct != null) g.set(r, 2, grp.pct, { s: 'inputPct' });
    else g.set(r, 2, grp.kg, { f: incF(grp.kg), s: 'input' });
    grp.weeks = [startKg];
    for (let w = 0; w < MADCOW_WEEKS; w++) {
      const col = MC_WEEK_COL + w;
      if (w === 0) g.set(r, col, startKg, { f: ref(r, 1), s: 'calc' });
      else if (grp.pct != null) {
        grp.weeks.push(grp.weeks[w - 1] * (1 + grp.pct / 100));
        g.set(r, col, grp.weeks[w], { f: `${ref(r, col - 1)}*(1+${ref(r, 2, 'c')}/100)`, s: 'calc' });
      } else {
        grp.weeks.push(nextWorking(grp.weeks[w - 1], grp.kg));
        g.set(r, col, grp.weeks[w], { f: nextF(ref(r, col - 1), ref(r, 2, 'c')), s: 'calc' });
      }
    }
    r += 1;
  }
  r += 1;

  for (const day of payload.days) {
    sectionBar(g, r, day.name, widths.length);
    r += 1;
    headerRow(g, r, ['', 'Reps', '% of top set', ...Array.from({ length: MADCOW_WEEKS }, (_, i) => `Week ${i + 1}`)]);
    r += 1;
    for (const e of day.exercises) {
      const wr = rowOf.get(e.progression_group_key);
      const grp = groups.get(e.progression_group_key);
      g.set(r++, 0, e.exercise_name, { s: 'bold' });
      e.predefined_sets.filter((s) => !s.is_warmup).forEach((s, i) => {
        g.set(r, 0, `Set ${i + 1}${s.percent_of_reference === 100 ? ' (top set)' : ''}`, { s: 'normal' });
        g.set(r, 1, repLabel(s), { s: 'muted' });
        g.set(r, 2, s.percent_of_reference, { s: 'pct' });
        for (let w = 0; w < MADCOW_WEEKS; w++) {
          const col = MC_WEEK_COL + w;
          g.set(r, col, percentLoad((grp.weeks[w] * s.percent_of_reference) / 100), {
            f: percentF(`${ref(wr, col, 'r')}*${ref(r, 2, 'c')}/100`),
            s: 'calc',
          });
        }
        r += 1;
      });
    }
    r += 1;
  }

  writeRules(g, r, payload, widths.length);
  return g;
}

// ── GZCLP ────────────────────────────────────────────────────────────────────

const GZ_WEEKS = 12;

function buildGzclp(ctx) {
  const { payload } = ctx;
  const all = payload.days.flatMap((d) => d.exercises.map((e) => ({ day: d, e })));
  const t12 = [];
  const seen = new Set();
  for (const { e } of all) {
    const tier = e.progression?.scheme;
    if ((tier === 'gzclp_t1' || tier === 'gzclp_t2') && !seen.has(e.progression_group_key)) {
      seen.add(e.progression_group_key);
      t12.push(e);
    }
  }
  const t3 = [];
  for (const { e } of all) {
    if (e.progression?.scheme === 'gzclp_t3' && !t3.some((x) => x.progression_group_key === e.progression_group_key)) t3.push(e);
  }
  const widths = [34, 14, 14, ...Array(t12.length).fill(14)];
  const { g, row: top } = startSheet({ ...ctx, widths: widths.length > 3 ? widths : [34, 14, 14] });
  let r = top;
  r = textLines(g, r, [
    'Each day has a heavy lift (tier 1), a medium lift (tier 2) and a light lift (tier 3). The weight goes up when every set is made, and on tier 3 when the last set reaches its rep target.',
    'Miss a set and the lift moves to its next stage at the same weight. The table below assumes you made every set.',
  ], 'note') + 1;

  sectionBar(g, r, 'The week', widths.length);
  r += 1;
  headerRow(g, r, ['Day', 'Tier 1', 'Tier 2', 'Tier 3']);
  r += 1;
  for (const day of payload.days) {
    const by = (s) => day.exercises.find((e) => e.progression?.scheme === s)?.exercise_name ?? '';
    const wd = day.scheduled_days?.[0] ? ` (${WEEKDAY[day.scheduled_days[0]]})` : '';
    g.set(r, 0, `${day.name}${wd}`, { s: 'bold' });
    g.set(r, 1, by('gzclp_t1'), { s: 'muted' });
    g.set(r, 2, by('gzclp_t2'), { s: 'muted' });
    g.set(r, 3, by('gzclp_t3'), { s: 'muted' });
    r += 1;
  }
  g.widths = [34, 24, 24, 24, ...Array(Math.max(0, t12.length - 3)).fill(14)];
  r += 1;

  sectionBar(g, r, 'Stages', widths.length);
  r += 1;
  headerRow(g, r, ['Tier', 'Stage 1', 'Stage 2', 'Stage 3']);
  r += 1;
  for (const [label, scheme] of [['Tier 1', 'gzclp_t1'], ['Tier 2', 'gzclp_t2'], ['Tier 3', 'gzclp_t3']]) {
    const e = all.find((x) => x.e.progression?.scheme === scheme).e;
    g.set(r, 0, label, { s: 'bold' });
    weeksFor(e.predefined_sets).forEach((sets, i) => g.set(r, 1 + i, describeSets(sets), { s: 'muted' }));
    r += 1;
  }
  r += 1;

  sectionBar(g, r, 'Starting weights', widths.length);
  r += 1;
  headerRow(g, r, ['Lift', 'Start', 'Add on success']);
  r += 1;
  const startRow = new Map();
  for (const e of [...t12, ...t3]) {
    const tier = e.progression.scheme.slice(-2).toUpperCase();
    startRow.set(e.progression_group_key, r);
    g.set(r, 0, `${e.exercise_name} (${tier})`, { s: 'bold' });
    exampleInput(g, r, 1, lookup(START, e.exercise_name));
    const inc = successIncrementKg(e.progression);
    g.set(r, 2, inc, { f: incF(inc), s: 'input' });
    r += 1;
  }
  r += 1;

  sectionBar(g, r, 'Weight each week, if every set is made', widths.length);
  r += 1;
  headerRow(g, r, ['Week', ...t12.map((e) => `${e.exercise_name} (${e.progression.scheme.slice(-2).toUpperCase()})`)]);
  r += 1;
  const gzPrev = new Map();
  for (let w = 0; w < GZ_WEEKS; w++) {
    g.set(r, 0, `Week ${w + 1}`, { s: 'bold' });
    t12.forEach((e, i) => {
      const sr = startRow.get(e.progression_group_key);
      const inc = successIncrementKg(e.progression);
      if (w === 0) {
        const [startKg] = lookup(START, e.exercise_name);
        gzPrev.set(e, startKg);
        g.set(r, 1 + i, startKg, { f: ref(sr, 1, 'rc'), s: 'calc' });
      } else {
        const next = nextWorking(gzPrev.get(e), inc);
        gzPrev.set(e, next);
        g.set(r, 1 + i, next, { f: nextF(ref(r - 1, 1 + i), ref(sr, 2, 'rc')), s: 'calc' });
      }
    });
    r += 1;
  }
  r += 1;

  writeRules(g, r, payload, widths.length, (e) => `${e.exercise_name} (${e.progression.scheme.slice(-2).toUpperCase()})`);
  return g;
}

// ── StrongLifts 5x5 and Starting Strength ────────────────────────────────────

const SESSIONS = 36;

function buildLinear(ctx) {
  const { payload } = ctx;
  const lifts = [];
  for (const day of payload.days) {
    for (const e of day.exercises) {
      if (!lifts.some((l) => l.key === e.progression_group_key)) {
        lifts.push({ key: e.progression_group_key, e });
      }
    }
  }
  const useWidths = [34, 18, ...lifts.map(() => 16)];
  const { g, row: top } = startSheet({ ...ctx, widths: useWidths });
  let r = top;
  r = textLines(g, r, [
    `You train three days a week and alternate ${payload.days.map((d) => d.name).join(' and ')}.`,
    'Weight goes up every time you train a lift. The table below assumes you made every rep.',
  ], 'note') + 1;

  sectionBar(g, r, 'Your lifts', useWidths.length);
  r += 1;
  headerRow(g, r, ['Lift', 'Sets × reps', 'Start', 'Add each session']);
  r += 1;
  const setupRow = new Map();
  for (const { key, e } of lifts) {
    setupRow.set(key, r);
    g.set(r, 0, e.exercise_name, { s: 'bold' });
    const stages = weeksFor(e.predefined_sets);
    g.set(r, 1, describeSets(stages[0]), { s: 'muted' });
    exampleInput(g, r, 2, lookup(START, e.exercise_name));
    const inc = successIncrementKg(e.progression);
    g.set(r, 3, inc, { f: incF(inc), s: 'input' });
    r += 1;
  }
  g.widths = [34, 18, ...lifts.map(() => 16)];
  while (g.widths.length < 4) g.widths.push(16);
  r += 1;

  sectionBar(g, r, 'Weight each session, if every rep is made', useWidths.length);
  r += 1;
  headerRow(g, r, ['Session', 'Workout', ...lifts.map((l) => l.e.exercise_name)]);
  r += 1;
  const last = new Map(); // lift key -> { cell ref, value } of its latest session
  for (let s = 0; s < SESSIONS; s++) {
    const day = payload.days[s % payload.days.length];
    g.set(r, 0, `Session ${s + 1}`, { s: 'bold' });
    g.set(r, 1, day.name, { s: 'muted' });
    lifts.forEach((l, i) => {
      if (!day.exercises.some((e) => e.progression_group_key === l.key)) return;
      const sr = setupRow.get(l.key);
      const prev = last.get(l.key);
      let value;
      let f;
      if (!prev) {
        value = lookup(START, l.e.exercise_name)[0];
        f = ref(sr, 2, 'rc');
      } else {
        value = nextWorking(prev.value, successIncrementKg(l.e.progression));
        f = nextF(prev.cell, ref(sr, 3, 'rc'));
      }
      last.set(l.key, { cell: ref(r, 2 + i), value });
      g.set(r, 2 + i, value, { f, s: 'calc' });
    });
    r += 1;
  }
  r += 1;

  r = writeRules(g, r, payload, useWidths.length);
  const stages = weeksFor(lifts[0].e.predefined_sets);
  if (stages.length > 1) {
    g.set(r++, 0, `Stages: ${stages.map((s) => describeSets(s)).join(', then ')}.`, { s: 'note' });
  }
  return g;
}

// ── Programs with no rule ────────────────────────────────────────────────────

const LOG_WEEKS = 12;

function buildGeneric(ctx) {
  const { payload } = ctx;
  const widths = [36, 18, ...Array(LOG_WEEKS).fill(9)];
  const { g, row: top } = startSheet({ ...ctx, widths, settings: false });
  let r = top;
  // This program carries no weight rule, so unit and rounding are not used.
  // The no-equipment program logs reps and holds, and its exercise notes carry
  // how to stay safe in a doorway, so they are printed with each day.
  const noGear = ctx.slug === 'bodyweight-full-body-3-day';
  r = textLines(g, r, [
    payload.routine.notes,
    noGear
      ? 'Write the reps or seconds you did for each exercise in the week columns.'
      : 'Write the weight you used for each exercise in the week columns. Use the same unit all the way down.',
  ], 'note') + 1;
  for (const day of payload.days) {
    const wd = day.scheduled_days?.[0] ? ` (${WEEKDAY[day.scheduled_days[0]]})` : '';
    sectionBar(g, r, `${day.name}${wd}`, widths.length);
    r += 1;
    headerRow(g, r, ['Exercise', 'Sets × reps', ...Array.from({ length: LOG_WEEKS }, (_, i) => `Week ${i + 1}`)]);
    r += 1;
    for (const e of day.exercises) {
      g.set(r, 0, e.exercise_name, { s: 'bold' });
      g.set(r, 1, describeSets(e.predefined_sets), { s: 'muted' });
      for (let w = 0; w < LOG_WEEKS; w++) g.set(r, 2 + w, '', { s: 'input' });
      r += 1;
    }
    if (noGear) {
      for (const e of day.exercises.filter((x) => x.notes_override)) {
        g.set(r++, 0, `${e.exercise_name}: ${e.notes_override}`, { s: 'note' });
      }
    }
    r += 1;
  }
  return g;
}

// ── 5/3/1 for Beginners ──────────────────────────────────────────────────────
// Two main lifts a day on a three-week wave, then five sets of five at the first
// set's weight (First Set Last). A lift's main and FSL sets share one training max
// across the days it appears on, so the sheet has one block per lift.

function build531Beginners(ctx) {
  const { payload } = ctx;
  const widths = [26, 18, 16, 14, 14, 14];
  const { g, row: top } = startSheet({ ...ctx, widths });
  let r = top;
  r = textLines(g, r, [
    'Three days a week, two main lifts a day. Each lift has one training max (TM), shared by every day it appears on. It runs a three-week wave, then five sets of five at the first set\'s weight (First Set Last).',
    'Fill in the four training maxes. Later cycles assume you reached the minimum reps on every plus set.',
  ], 'note') + 1;

  const all = payload.days.flatMap((d) => d.exercises);
  const mains = all.filter((e) => e.progression?.scheme === 'wave_531');
  for (const main of mains) {
    const key = main.progression_group_key;
    const days = payload.days.filter((d) => d.exercises.some((e) => e.progression_group_key === key)).map((d) => d.name);
    const fsl = all.find((e) => !e.progression && e.progression_group_key === key && e.predefined_sets.length !== main.predefined_sets.length);
    const bump = successIncrementKg(main.progression);

    sectionBar(g, r, `${main.exercise_name}: ${days.join(' and ')}`, widths.length);
    r += 1;
    headerRow(g, r, ['', '', '', 'Cycle 1', 'Cycle 2', 'Cycle 3']);
    r += 1;
    const tmRow = r;
    const bumpRow = r + 1;
    g.set(tmRow, 0, 'Training max', { s: 'bold' });
    exampleInput(g, tmRow, 3, lookup(EXAMPLE, main.exercise_name));
    g.set(bumpRow, 0, 'Training max goes up by (each cycle)', { s: 'bold' });
    g.set(bumpRow, 3, bump, { f: incF(bump), s: 'input' });
    const [tmKg] = lookup(EXAMPLE, main.exercise_name);
    for (let k = 1; k < CYCLES; k++) {
      g.set(tmRow, 3 + k, tmKg + bump * k, {
        f: `${ref(tmRow, 2 + k)}+${ref(bumpRow, 3, 'rc')}`,
        s: 'calc',
      });
    }
    r += 2;
    headerRow(g, r, ['Week', 'Reps', '% of training max', '', '', '']);
    r += 1;

    const put = (label, reps, pct) => {
      g.set(r, 0, label, { s: 'bold' });
      g.set(r, 1, reps, { s: 'muted' });
      g.set(r, 2, pct, { s: 'pct' });
      for (let k = 0; k < CYCLES; k++) {
        const tm = tmKg + bump * k;
        g.set(r, 3 + k, percentLoad((tm * pct) / 100), {
          f: percentF(`${ref(tmRow, 3 + k, 'r')}*${ref(r, 2, 'c')}/100`),
          s: 'calc',
        });
      }
      r += 1;
    };

    const fslWeeks = fsl ? weeksFor(fsl.predefined_sets) : [];
    weeksFor(main.predefined_sets).forEach((sets, wi) => {
      sets.forEach((s, si) => put(si === 0 ? `Week ${wi + 1}` : '', repLabel(s), s.percent_of_reference));
      const f = fslWeeks[wi];
      if (f) put('First Set Last', describeSets(f), f[0].percent_of_reference);
    });
    r += 1;
  }

  r = textLines(g, r, payload.days.map((d) => {
    const lifts = d.exercises.filter((e) => e.progression_group_key && e.predefined_sets.length === 9).map((e) => e.exercise_name);
    const acc = accessoriesLine(d, new Set(d.exercises.map((e) => e.progression_group_key).filter(Boolean)));
    return `${d.name}: ${lifts.join(', ')}. ${acc ?? ''}`.trim();
  }), 'note') + 1;

  writeRules(g, r, payload, widths.length);
  return g;
}

// ── Rep Waves ────────────────────────────────────────────────────────────────
// Seven main lifts run a three-week wave on one WORKING weight (week 1 is that
// weight, the later weeks are a percentage of it), and the working weight moves
// once per cycle. The smaller lifts run double progression, one row each. Machines
// have no bar, so the sheet has no bar row and a load is never floored at one.

// Example working weights for the machine lifts, kg and lb.
const REP_WAVE_START = {
  'Leg Press': [100, 225],
  'Chest Press Machine': [40, 90],
  'Seated Cable Row': [40, 90],
  'Lat Pulldown': [50, 110],
  'Shoulder Press Machine': [30, 65],
  'Smith Machine Squat': [60, 135],
  'Machine Row': [40, 90],
};
const SMALL_START = {
  'Leg Curl (Seated)': [30, 65],
  'Leg Press Calf Raise': [60, 135],
  'Cable Overhead Tricep Extension': [20, 45],
  'Dumbbell Romanian Deadlift': [20, 45],
  'Leg Extension': [30, 65],
  'Pec Deck / Chest Fly Machine': [30, 65],
  'Cable Curl': [20, 45],
  'Calf Raise (Seated)': [30, 65],
  'Incline Dumbbell Bench Press': [20, 45],
  'Machine Lateral Raise': [10, 25],
};

/** The amount a rule adds when the key set reaches its rep target (the 15-rep bonus). */
const repBonusKg = (progression) =>
  progression.clauses.find((c) => c.action === 'add_absolute' && c.trigger === 'driver_reps_at_least')?.amount ?? null;

const dropText = (sets) => {
  const d = sets.find((s) => s.set_style === 'drop');
  return d ? `Last set is a drop set: ${d.planned_steps ?? 1} drops of ${d.drop_percent ?? 20}%` : '';
};

function buildRepWaves(ctx) {
  const { payload } = ctx;
  const widths = [34, 18, 18, 16, 16, 16];
  const { g, row: top } = startSheet({ ...ctx, widths, bar: false });
  let r = top;
  r = textLines(g, r, [
    'Three days a week on machines and dumbbells. The seven main lifts run a three-week wave: the reps change every week, and the weight goes up after the third week.',
    'Type the working weight for each main lift. That is the weight for week 1. Weeks 2 and 3 are worked out from it. Later cycles assume you reached the minimum reps on the last set every week.',
  ], 'note') + 1;

  const wd = (day) => (day.scheduled_days?.[0] ? ` (${WEEKDAY[day.scheduled_days[0]]})` : '');
  const mains = payload.days.flatMap((day) => day.exercises.filter((e) => e.progression?.scheme === 'rep_wave').map((e) => ({ day, e })));
  for (const { day, e } of mains) {
    const bump = successIncrementKg(e.progression);
    const bonus = repBonusKg(e.progression);
    sectionBar(g, r, `${day.name}${wd(day)}: ${e.exercise_name}`, widths.length);
    r += 1;
    headerRow(g, r, ['', '', '', 'Cycle 1', 'Cycle 2', 'Cycle 3']);
    r += 1;
    const wRow = r;
    const bumpRow = r + 1;
    const [startKg, startLb] = REP_WAVE_START[e.exercise_name] ?? [40, 90];
    g.set(wRow, 0, 'Working weight', { s: 'bold' });
    exampleInput(g, wRow, 3, [startKg, startLb]);
    g.set(bumpRow, 0, 'Goes up by (each cycle)', { s: 'bold' });
    g.set(bumpRow, 3, bump, { f: incF(bump), s: 'input' });
    let prev = startKg;
    const working = [startKg];
    for (let k = 1; k < CYCLES; k++) {
      prev = nextWorking(prev, bump);
      working.push(prev);
      g.set(wRow, 3 + k, prev, { f: nextF(ref(wRow, 2 + k), ref(bumpRow, 3, 'rc')), s: 'calc' });
    }
    r += 2;
    if (bonus != null) {
      g.set(r, 0, 'Goes up by, if the last set reaches 15 reps', { s: 'bold' });
      g.set(r, 3, bonus, { f: incF(bonus), s: 'calc' });
      r += 1;
    }
    headerRow(g, r, ['Week', 'Reps', '% of working weight', '', '', '']);
    r += 1;
    weeksFor(e.predefined_sets).forEach((sets, wi) => {
      const pct = sets[0].percent_of_reference;
      g.set(r, 0, `Week ${wi + 1}`, { s: 'bold' });
      g.set(r, 1, describeSets(sets), { s: 'muted' });
      if (pct != null) g.set(r, 2, pct, { s: 'pct' });
      for (let k = 0; k < CYCLES; k++) {
        const w = ref(wRow, 3 + k, 'r');
        if (pct == null) g.set(r, 3 + k, working[k], { f: ref(wRow, 3 + k), s: 'calc' });
        else g.set(r, 3 + k, snap((working[k] * pct) / 100), { f: snapF(`${w}*${ref(r, 2, 'c')}/100`), s: 'calc' });
      }
      r += 1;
    });
    r += 1;
  }

  // The smaller lifts: one row per lift, with a lift on two days sharing a row.
  const smalls = new Map();
  for (const day of payload.days) {
    for (const e of day.exercises.filter((x) => x.progression?.scheme !== 'rep_wave')) {
      const key = e.progression_group_key ?? `${day.name}/${e.exercise_name}`;
      if (!smalls.has(key)) smalls.set(key, { e, days: [] });
      smalls.get(key).days.push(day.name);
    }
  }
  sectionBar(g, r, 'The smaller lifts', widths.length);
  r += 1;
  r = textLines(g, r, [
    'These stay at the same reps every week. Add the amount when every set reaches the top of its reps.',
  ], 'note');
  headerRow(g, r, ['Lift', 'Sets × reps', 'Start', 'Adds', 'Last set']);
  r += 1;
  for (const { e, days } of smalls.values()) {
    g.set(r, 0, `${e.exercise_name} (${days.join(', ')})`, { s: 'bold' });
    g.set(r, 1, describeSets(e.predefined_sets), { s: 'muted' });
    exampleInput(g, r, 2, SMALL_START[e.exercise_name] ?? [20, 45]);
    const inc = e.progression ? successIncrementKg(e.progression) : null;
    const amount = inc ?? e.progression?.clauses.find((c) => c.action === 'add_absolute')?.amount;
    if (amount != null) g.set(r, 3, amount, { f: incF(amount), s: 'input' });
    const drop = dropText(e.predefined_sets);
    if (drop) g.set(r, 4, drop, { s: 'note' });
    r += 1;
  }
  r += 1;

  writeRules(g, r, payload, widths.length);
  return g;
}

export function builderFor(payload) {
  const schemes = new Set(
    payload.days.flatMap((d) => d.exercises.map((e) => e.progression?.scheme).filter(Boolean)),
  );
  if (schemes.has('rep_wave')) return buildRepWaves;
  if (schemes.has('wave_531')) {
    const beginners = payload.days.some((d) => d.exercises.filter((e) => e.progression?.scheme === 'wave_531').length > 1);
    return beginners ? build531Beginners : build531;
  }
  if (schemes.has('nsuns_t1')) return buildNsuns;
  if (schemes.has('madcow_weekly')) return buildMadcow;
  if (schemes.has('gzclp_t1')) return buildGzclp;
  if (schemes.has('linear')) return buildLinear;
  if (schemes.size === 0) return buildGeneric;
  throw new Error(`No sheet builder for schemes: ${[...schemes].join(', ')}`);
}

