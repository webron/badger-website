// Turns a .badger program file into what the Programs page prints: the sessions with their sets,
// what the program needs from a gym, and when the weight goes up. Everything is read from the
// file, so the page cannot describe a program it is not handing out.
//
// Two kinds of file use week_index (see /badger-format/#waves). In a wave (5/3/1) it is the week of
// the cycle. In a stage ladder (StrongLifts, GZCLP) it is the step a lift drops to after a stall.

/** What each exercise in the built-in programs needs. program-view.test.mjs fails on a gap. */
const KIT = {
  barbell: [
    'Barbell Back Squat', 'Barbell Curl', 'Barbell Front Squat', 'Barbell Hip Thrust', 'Barbell Lunge',
    'Barbell Row', 'Close-Grip Bench Press', 'Deadlift', 'Flat Barbell Bench Press',
    'Incline Barbell Bench Press', 'Overhead Barbell Press', 'Romanian Deadlift', 'Skull Crusher',
    'Sumo Deadlift',
  ],
  dumbbells: [
    'Bulgarian Split Squat', 'Dumbbell Curl', 'Dumbbell Flye', 'Dumbbell Lateral Raise', 'Dumbbell Lunge',
    'Dumbbell Romanian Deadlift', 'Dumbbell Row', 'Dumbbell Split Squat', 'Flat Dumbbell Bench Press',
    'Goblet Squat', 'Hammer Curl', 'Incline Dumbbell Bench Press', 'Incline Dumbbell Curl',
    'Overhead Tricep Extension', 'Seated Dumbbell Press', 'Single-Arm Dumbbell Row',
  ],
  machines: [
    'Cable Curl', 'Cable Overhead Tricep Extension', 'Calf Raise (Seated)', 'Calf Raise (Standing)',
    'Chest Press Machine', 'Face Pull', 'Lat Pulldown', 'Leg Curl (Lying)', 'Leg Curl (Seated)',
    'Leg Extension', 'Leg Press', 'Leg Press Calf Raise', 'Machine Lateral Raise', 'Machine Row',
    'Pec Deck / Chest Fly Machine', 'Seated Cable Row', 'Shoulder Press Machine', 'Smith Machine Squat',
    'Tricep Pushdown (Cable)',
  ],
  bars: ['Chin-Up', 'Dips', 'Hanging Leg Raise', 'Pull-Up'],
  nothing: [
    'Bodyweight Squat', 'Doorway Row', 'Pike Push-Up', 'Plank', 'Push-Up', 'Reverse Lunge', 'Side Plank',
    'Single-Leg Glute Bridge', 'Superman Hold',
  ],
};
const kitOf = new Map(Object.entries(KIT).flatMap(([kit, names]) => names.map((n) => [n, kit])));

/** The kinds of equipment a program uses, in KIT's order. Throws on an exercise it does not know. */
export function kitFor(payload) {
  const used = new Set();
  for (const day of payload.days) {
    for (const e of day.exercises) {
      const kit = kitOf.get(e.exercise_name);
      if (!kit) throw new Error(`program-view: say what "${e.exercise_name}" needs in KIT`);
      used.add(kit);
    }
  }
  return Object.keys(KIT).filter((k) => k !== 'nothing' && used.has(k));
}

/** The equipment in a few words. A barbell and machines together mean an ordinary gym. */
export function kitText(kit) {
  if (!kit.length) return 'No equipment';
  if (kit.includes('barbell') && kit.includes('machines')) return 'Full gym';
  const words = { barbell: 'barbell', dumbbells: 'dumbbells', machines: 'machines', bars: 'pull-up and dip bars' };
  const text = kit.map((k) => words[k]).join(', ');
  return text[0].toUpperCase() + text.slice(1);
}

/** What a reader can say they have, and the kinds of equipment that covers. */
export const HAVE = [
  { id: 'nothing', label: 'No equipment', covers: [] },
  { id: 'barbell', label: 'Barbell, rack and bench', covers: ['barbell'] },
  { id: 'dumbbells', label: 'Dumbbells and bench', covers: ['dumbbells'] },
  { id: 'home', label: 'Barbell, rack, bench, dumbbells, pull-up and dip bars', covers: ['barbell', 'dumbbells', 'bars'] },
  { id: 'no-barbell', label: 'Gym without a barbell', covers: ['dumbbells', 'machines', 'bars'] },
  { id: 'gym', label: 'Full gym', covers: ['barbell', 'dumbbells', 'machines', 'bars'] },
];
/** The HAVE ids that are enough for a program. */
export const enoughFor = (kit) => HAVE.filter((h) => kit.every((k) => h.covers.includes(k))).map((h) => h.id);

const cadencesOf = (payload) =>
  new Set(payload.days.flatMap((d) => d.exercises.map((e) => e.progression?.cadence).filter(Boolean)));

/** When the program itself adds weight, from the rules in the file. */
export function increaseText(payload) {
  const cadences = cadencesOf(payload);
  if (!cadences.size) return 'You decide';
  // Rep Waves: the main lifts go up after a cycle, the smaller ones in any session that tops the reps.
  if (cadences.size === 2 && cadences.has('cycle') && cadences.has('session')) return 'Every cycle or sooner';
  if (cadences.size > 1) throw new Error('program-view: a program with two cadences needs its own wording');
  return `Every ${[...cadences][0]}`;
}

const repsOf = (s) => {
  const reps =
    s.reps == null && s.duration_seconds != null
      ? `${s.duration_seconds} sec`
      : s.reps_max && s.reps_max !== s.reps
        ? `${s.reps}-${s.reps_max}`
        : `${s.reps}`;
  return s.is_amrap ? `${reps}+` : reps;
};

/** One week of a wave: "5/3/1+" for single reps, "3 x 8-10" for a range. */
const weekText = (sets) =>
  sets.some((s) => s.reps_max && s.reps_max !== s.reps) ? setsText(sets) : sets.map(repsOf).join('/');

/** One group of sets: "3 x 8-12", "5 x 3, last set 3+", or every set's reps when they differ. */
export function setsText(sets) {
  const reps = sets.map(repsOf);
  const [first] = reps;
  const last = reps[reps.length - 1];
  if (reps.every((r) => r === first)) {
    const drop = sets[sets.length - 1].set_style === 'drop' && !sets.slice(0, -1).some((s) => s.set_style === 'drop');
    return `${reps.length} x ${first}${drop ? ', last set a drop set' : ''}`;
  }
  if (last === `${first}+` && reps.slice(0, -1).every((r) => r === first)) {
    return `${reps.length} x ${first}, last set ${last}`;
  }
  return reps.join(', ');
}

/** An exercise's work sets split by week_index, in order. One entry when it has none. */
function variants(exercise) {
  const by = new Map();
  for (const s of exercise.predefined_sets) {
    if (s.is_warmup) continue;
    const i = s.week_index ?? 0;
    if (!by.has(i)) by.set(i, []);
    by.get(i).push(s);
  }
  return [...by.keys()].sort((a, b) => a - b).map((i) => by.get(i));
}

/** A later step of a stage ladder. A step with warm-up sets of its own is GZCLP's retest. */
function stageText(sets, all) {
  if (all.some((s) => s.is_warmup)) return `a test set of ${sets[0].reps}`;
  // Reps in full, last one with its plus: "last set 2+" inside a list of stages reads badly.
  const last = sets[sets.length - 1];
  const plain = setsText(sets.map((s) => ({ ...s, is_amrap: false })));
  return last.is_amrap && !plain.includes(',') ? `${plain} (last set ${repsOf(last)})` : setsText(sets);
}

const list = (items) =>
  items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;

/** An exercise's sets, whichever way the file varies them. A line each for weeks and for a stall. */
export function exerciseText(exercise, isWave) {
  const steps = variants(exercise);
  const texts = steps.map(setsText);
  if (new Set(texts).size === 1) return texts[0];
  if (isWave) return steps.map((sets, i) => `Week ${i + 1}: ${weekText(sets)}`).join('\n');
  const later = steps.slice(1).map((sets, i) =>
    stageText(sets, exercise.predefined_sets.filter((s) => (s.week_index ?? 0) === i + 1)),
  );
  return `${texts[0]}\nIf it stalls, ${list(later)}`;
}

/** Everything the page prints about one file. */
export function programView(payload) {
  const isWave = cadencesOf(payload).has('cycle');
  const sessions = payload.days.map((d) => ({
    name: d.name,
    sets: d.exercises.reduce((n, e) => n + variants(e)[0].length, 0),
    exercises: d.exercises.map((e) => ({ name: e.exercise_name, sets: exerciseText(e, isWave) })),
  }));
  const counts = sessions.map((s) => s.sets);
  const lo = Math.min(...counts);
  const hi = Math.max(...counts);
  const kit = kitFor(payload);
  return {
    sessions,
    setsEach: lo === hi ? `${lo}` : `${lo} to ${hi}`,
    kit: kitText(kit),
    enough: enoughFor(kit),
    increase: increaseText(payload),
  };
}
