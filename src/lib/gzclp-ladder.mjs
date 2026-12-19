// The GZCLP T1 stage ladder on the guide page (src/components/StageLadder.astro): one squat
// followed over ten sessions. `ladderState(session)` is pure, so the same function can drive a
// reel renderer later (`render(t)` picks a session from the time).
//
// Every rule and number is the app's, read from badger-fit/lib on 2026-12-16:
//   squat step 5 kg                core/database/seeds/seed_programs.dart:852 (`lower`), :972
//   rule clauses, in order         features/routines/domain/progression_presets.dart:357-379 (gzclpT1)
//                                  with clauses 0 and 1 replaced by rep_max_test.dart:41-55 (v123)
//     on last stage: stage 1 again, weight from the test at 85%   rep_max_test.dart:34
//     any set missed: next stage, same weight                     progression_engine.dart:609
//     all sets met: + step                                        presets :377
//   ladder: 5x3, 6x2, 10x1         seed_programs.dart:915-932 (last set AMRAP)
//   test rung                      core/database/migrations/gzclp_rep_max_test_v123.dart:67-75
//     warm-ups 20/50/70/85% for 5/5/3/2, rounded down to plates (equipment_snapper.dart:41)
//     one counted set of 5 at the working weight, not AMRAP (v123 migration :293)
//   best set: any completed set of 1 to 10 reps, by Epley       rep_max_test.dart:31,58,67
//                                                                progress/domain/one_rm.dart:21,30
//   restart weight rounded to the NEAREST loadable weight      equipment_snapper.dart:48,287
//     (the engine proposes the raw 85%; the preview rounds a moved weight,
//      routines/presentation/providers/progression_providers.dart:528)
//   default kg plates and 20 kg bar: src/lib/plates.js (a port of the app's plate calculator).

import { calculatePlates, DEFAULT_PLATES, DEFAULT_BAR, formatWeight } from './plates.js';

export const STEP_KG = 5;
export const START_KG = 100;
export const RESTART_PERCENT = 85;
export const TEST_REPS = 5;
export const MAX_COUNTED_REPS = 10;
/** Warm-ups of the test rung: [percent of the working weight, reps]. */
export const TEST_WARMUPS = [
  [20, 5],
  [50, 5],
  [70, 3],
  [85, 2],
];

/** The four rungs, bottom to top. Rung 3 is the test. */
export const RUNGS = [
  { scheme: '5x3', sets: 5, reps: 3 },
  { scheme: '6x2', sets: 6, reps: 2 },
  { scheme: '10x1', sets: 10, reps: 1 },
  { scheme: '5RM test', sets: 1, reps: TEST_REPS },
];

/**
 * What the lifter did each session. 'met' and 'miss' for ladder sessions; the test session lists
 * the sets beyond the warm-ups: the counted set of 5, then one set the lifter chose to add.
 */
export const SCENARIO = [
  'met',
  'met',
  'met',
  'miss',
  'met',
  'miss',
  'met',
  'miss',
  { counted: { reps: 5 }, added: [{ weight: 130, reps: 4 }] },
  'met',
];

export const SESSIONS = SCENARIO.length;

const PLATES = DEFAULT_PLATES.kg;
const BAR = DEFAULT_BAR.kg;
const SMALLEST_PAIR = 2 * Math.min(...PLATES.map((p) => p.weight));

/** The heaviest loadable weight at or below `t` (the bar when `t` is below it). */
export function floorToPlates(t) {
  return calculatePlates({ targetWeight: t, barWeight: BAR, plates: PLATES }).totalAchieved;
}

/** The closest loadable weight to `t`; a tie goes down, as in the app's snapper. */
export function nearestToPlates(t) {
  const down = floorToPlates(t);
  if (Math.abs(down - t) < 0.0001) return down;
  const up = floorToPlates(t + SMALLEST_PAIR);
  if (up <= down + 0.0001) return down;
  return t - down <= up - t ? down : up;
}

const epleyOneRm = (w, r) => (r <= 1 ? w : w * (1 + r / 30));
const weightForReps = (oneRm, r) => (r <= 1 ? oneRm : oneRm / (1 + r / 30));

/** `weight` for `reps`, as a weight for `target` reps. */
export function repMaxEquivalent(weight, reps, target) {
  return reps === target ? weight : weightForReps(epleyOneRm(weight, reps), target);
}

/** The best set of 1 to 10 reps, worth the most at `target` reps. */
export function bestSet(sets, target) {
  let best = null;
  for (const s of sets) {
    if (s.reps < 1 || s.reps > MAX_COUNTED_REPS || !(s.weight > 0)) continue;
    const eq = repMaxEquivalent(s.weight, s.reps, target);
    if (!best || eq > best.equivalent) best = { ...s, equivalent: eq };
  }
  return best;
}

// A no-break space keeps the unit on the number's line.
const kg = (w) => `${formatWeight(w)}\u00a0kg`;
const oneDecimal = (w) => `${formatWeight(Math.round(w * 10) / 10)}\u00a0kg`;

/** Walks the rules from session 1 and returns every session's state. */
function walk() {
  const out = [];
  let stage = 0;
  let weight = START_KG;
  for (let i = 0; i < SESSIONS; i++) {
    const did = SCENARIO[i];
    const rung = RUNGS[stage];
    const s = { session: i + 1, stage, scheme: rung.scheme, weight };
    let nextStage = stage;
    let nextWeight = weight;
    if (stage === RUNGS.length - 1) {
      // The test rung: the last-stage branch always fires here.
      s.result = 'test';
      s.warmups = TEST_WARMUPS.map(([pct, reps]) => ({ pct, reps, weight: floorToPlates((weight * pct) / 100) }));
      s.counted = { weight, reps: did.counted.reps };
      s.added = did.added;
      s.best = bestSet([s.counted, ...s.added], TEST_REPS);
      s.restartRaw = (s.best.equivalent * RESTART_PERCENT) / 100;
      nextStage = 0;
      nextWeight = nearestToPlates(s.restartRaw);
    } else if (did === 'miss') {
      s.result = 'miss';
      nextStage = stage + 1;
    } else {
      s.result = 'met';
      nextWeight = weight + STEP_KG;
    }
    s.next = { stage: nextStage, scheme: RUNGS[nextStage].scheme, weight: nextWeight };
    Object.assign(s, words(s));
    out.push(s);
    stage = nextStage;
    weight = nextWeight;
  }
  return out;
}

/** The readout lines, shared by the server render, the browser and the slider's valuetext. */
function words(s) {
  const now = s.result === 'test' ? `5-rep max test, counted set ${kg(s.weight)}` : `${s.scheme} at ${kg(s.weight)}`;
  let result;
  let detail = '';
  let why;
  if (s.result === 'met') {
    result = 'All sets met';
    why = `Weight goes up ${kg(STEP_KG)}. Next session: ${s.next.scheme} at ${kg(s.next.weight)}.`;
  } else if (s.result === 'miss' && s.next.stage === RUNGS.length - 1) {
    result = 'Missed a set';
    why = `A miss at ${s.scheme} means a test. Next session: a 5-rep max test at ${kg(s.next.weight)}.`;
  } else if (s.result === 'miss') {
    result = 'Missed a set';
    why = `Next session: ${s.next.scheme} at the same weight, ${kg(s.next.weight)}.`;
  } else {
    const b = s.best;
    const warm = s.warmups.map((w) => `${formatWeight(w.weight)}x${w.reps}`).join(', ');
    const added = s.added.map((a) => `${formatWeight(a.weight)}x${a.reps}`).join(', ');
    detail = `Warm-ups ${warm}. Counted set ${formatWeight(s.counted.weight)}x${s.counted.reps}. You added ${added}.`;
    result = `Best set ${kg(b.weight)} x ${b.reps}, about ${oneDecimal(b.equivalent)} for 5`;
    why = `5x3 starts again at ${RESTART_PERCENT}% of it, rounded to your plates: ${kg(s.next.weight)}.`;
  }
  const ariaText = `Session ${s.session} of ${SESSIONS}. ${now}. ${detail ? detail + ' ' : ''}${result}. ${why}`;
  return { now, resultText: result, detail, why, ariaText };
}

const STATES = walk();

/** The state of session `n` (1 to SESSIONS); out-of-range values are clamped. */
export function ladderState(n) {
  const i = Math.min(SESSIONS, Math.max(1, Math.round(Number(n) || 1))) - 1;
  return STATES[i];
}
