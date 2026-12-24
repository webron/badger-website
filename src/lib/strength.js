// Math for the one-rep max, warm-up and Madcow calculators (src/pages/tools/).
//
// Ports of the app's own functions, checked against the live release tag v1.1.22:
//   lib/features/progress/domain/one_rm.dart             estimatedOneRm, weightForReps (Epley)
//   lib/features/tools/domain/percent_of_max.dart        percentRows (50 to 100% in 5% steps)
//   lib/features/workout/domain/equipment_snapper.dart   floorLoad, nearestLoad (_plateSnap)
//   lib/features/workout/domain/warmup_generator.dart    generateWarmups, warmupRepRamp
// The cases in strength.test.js are the app's own, from the test files of the same names.
//
// A "gear" is the bar and the plates: { bar, plates }, plates as in plates.js.
import { calculatePlates } from './plates.js';

const EPS = 0.0001;

/** The estimated one-rep max for `weight` lifted for `reps`, by Epley. A single is itself. */
export function estimatedOneRm(weight, reps) {
  return reps <= 1 ? weight : weight * (1 + reps / 30);
}

/** The inverse: the weight Epley predicts for `reps`. */
export function weightForReps(oneRm, reps) {
  return reps <= 1 ? oneRm : oneRm / (1 + reps / 30);
}

const loadout = (target, { bar, plates }) => calculatePlates({ targetWeight: target, barWeight: bar, plates });

/** The heaviest load at or under the target. Under the bar, the bar. */
export const floorLoad = (target, gear) => loadout(target, gear).totalAchieved;

/** The nearest load the bar and plates make. A tie goes to the lighter one. */
export function nearestLoad(target, gear) {
  const down = floorLoad(target, gear);
  if (Math.abs(down - target) < EPS) return down;
  const usable = gear.plates.filter((p) => p.enabled !== false && p.quantity > 0 && p.weight > 0).map((p) => p.weight);
  if (!usable.length) return down;
  const up = floorLoad(target + 2 * Math.min(...usable), gear);
  if (up <= down + EPS) return down;
  return target - down <= up - target ? down : up;
}

/** The plates on one side for a load, heaviest first, as "2 x 20 + 5", or '' for the bar alone. */
export function sideText(load, gear, format) {
  return loadout(load, gear)
    .platesPerSide.map((p) => (p.count === 1 ? format(p.plate.weight) : `${p.count} x ${format(p.plate.weight)}`))
    .join(' + ');
}

export const PERCENT_STEPS = [100, 95, 90, 85, 80, 75, 70, 65, 60, 55, 50];

/** One row per 5%: the exact weight and the nearest load. */
export function percentRows(max, gear) {
  if (!(max > 0)) return [];
  return PERCENT_STEPS.map((percent) => {
    const raw = (max * percent) / 100;
    return { percent, raw, load: nearestLoad(raw, gear), belowBar: raw < gear.bar - EPS };
  });
}

const lerp = (a, b, t) => a + (b - a) * t;

/** Reps from 8 down to 3 across the sets. One set is 5. */
export function warmupRepRamp(count) {
  if (count <= 0) return [];
  if (count === 1) return [5];
  return Array.from({ length: count }, (_, i) => Math.floor(lerp(8, 3, i / (count - 1))));
}

/** The app's two styles: the ramp's ends, and where a lone set sits. */
export const WARMUP_SCHEMES = {
  percent: { from: 0.4, to: 0.8, single: 0.6 },
  plates: { from: 0.45, to: 0.85, single: 0.65 },
};

/**
 * Warm-up sets up to `workingWeight`, lightest first. Each target is floored by `snapDown`; a set
 * that lands on the one before it, or on the working weight, is dropped, so there can be fewer
 * than `setCount`.
 */
export function generateWarmups({ workingWeight, scheme, setCount, snapDown }) {
  if (!(setCount > 0) || !(workingWeight > 0)) return [];
  const { from, to, single } = WARMUP_SCHEMES[scheme];
  const shares = setCount === 1 ? [single] : Array.from({ length: setCount }, (_, i) => lerp(from, to, i / (setCount - 1)));
  const weights = [];
  for (const share of shares) {
    const w = Math.round(snapDown(workingWeight * share) * 10000) / 10000;
    if (w <= 0 || w >= workingWeight - EPS) continue;
    if (weights.length && w <= weights.at(-1) + EPS) continue;
    weights.push(w);
  }
  const reps = warmupRepRamp(weights.length);
  return weights.map((weight, i) => ({ weight, reps: reps[i] }));
}

/**
 * What the Madcow page needs from public/programs/madcow-5x5.badger: the days, each lift's sets as
 * a percentage of its top set, and the weekly step. Throws if the file stops having that shape.
 */
export function extractMadcow(file) {
  const lifts = new Map();
  const steps = new Set();
  const days = file.payload.days.map((day) => ({
    name: day.name,
    lifts: day.exercises.map((e) => {
      const key = e.progression_group_key;
      if (!key) throw new Error(`madcow: ${e.exercise_name} has no top set`);
      lifts.set(key, e.exercise_name);
      const step = e.progression?.clauses.find((c) => c.action === 'add_percent' && c.percent > 0)?.percent;
      if (step) steps.add(step);
      return { key, sets: e.predefined_sets.filter((s) => !s.is_warmup).map((s) => ({ reps: s.reps, percent: s.percent_of_reference })) };
    }),
  }));
  if (steps.size !== 1) throw new Error(`madcow: expected one weekly step, got ${[...steps]}`);
  return { days, lifts: [...lifts].map(([key, name]) => ({ key, name })), step: [...steps][0] };
}

/**
 * The top set in `week`. It grows by the step every week and stays unrounded, as in the app; only
 * a set's load is rounded. `matchWeek` is the week that `entered` belongs to: 1 for a first top
 * set, 4 to reach a current five-rep max in week 4.
 */
export const topSet = (entered, week, step, matchWeek = 1) => entered * (1 + step / 100) ** (week - matchWeek);
