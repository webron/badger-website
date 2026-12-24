import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { programView, setsText, exerciseText, kitText, enoughFor } from './program-view.mjs';

const dir = new URL('../../public/programs/', import.meta.url);
const slugs = readdirSync(dir)
  .filter((f) => f.endsWith('.badger') && f !== 'example-routine.badger')
  .map((f) => f.replace('.badger', ''));
const view = (slug) => programView(JSON.parse(readFileSync(new URL(`${slug}.badger`, dir), 'utf8')).payload);
const sets = (n, reps, extra = {}) => Array.from({ length: n }, () => ({ reps, ...extra }));

test('every published program can be described', () => {
  assert.equal(slugs.length, 16);
  for (const slug of slugs) {
    const v = view(slug);
    assert.ok(v.sessions.length > 0, slug);
    assert.ok(v.enough.includes('gym'), `${slug} runs in a full gym`);
    for (const s of v.sessions) for (const e of s.exercises) assert.doesNotMatch(e.sets, /undefined|null|NaN/, slug);
  }
});

test('sets read the way a lifter writes them', () => {
  assert.equal(setsText(sets(5, 5)), '5 x 5');
  assert.equal(setsText(sets(3, 8, { reps_max: 12 })), '3 x 8-12');
  assert.equal(setsText([...sets(4, 3), { reps: 3, is_amrap: true }]), '5 x 3, last set 3+');
  assert.equal(setsText([{ reps: 5 }, { reps: 3 }, { reps: 1, is_amrap: true }]), '5, 3, 1+');
  assert.equal(setsText([{ duration_seconds: 30 }, { duration_seconds: 30 }]), '2 x 30 sec');
});

test('a wave is told week by week, and a stage ladder by what comes after a stall', () => {
  const press = view('531-bbb').sessions[0].exercises;
  assert.equal(press[0].sets, 'Week 1: 5/5/5+\nWeek 2: 3/3/3+\nWeek 3: 5/3/1+\nWeek 4: 5/5/5');
  assert.equal(press[1].sets, '5 x 10');
  assert.equal(view('stronglifts-5x5').sessions[0].exercises[0].sets, '5 x 5\nIf it stalls, 3 x 5 and 1 x 5');
  assert.equal(
    view('gzclp').sessions[0].exercises[0].sets,
    '5 x 3, last set 3+\nIf it stalls, 6 x 2 (last set 2+), 10 x 1 (last set 1+) and a test set of 5',
  );
});

test('sets are counted for one session, not for every week or stage in the file', () => {
  assert.equal(view('stronglifts-5x5').setsEach, '11 to 15');
  assert.equal(view('531-bbb').setsEach, '14');
});

test('warm-up sets are left out', () => {
  assert.equal(exerciseText({ predefined_sets: [{ reps: 5, is_warmup: true }, ...sets(3, 5)] }, false), '3 x 5');
});

test('equipment and increases', () => {
  assert.equal(view('starting-strength').kit, 'Barbell');
  assert.deepEqual(view('starting-strength').enough, ['barbell', 'home', 'gym']);
  assert.equal(view('dumbbell-full-body-3-day').kit, 'Dumbbells');
  assert.equal(kitText(['barbell', 'dumbbells', 'machines']), 'Full gym');
  assert.deepEqual(enoughFor(['dumbbells', 'machines']), ['no-barbell', 'gym']);
  assert.equal(view('gzclp').increase, 'Every session');
  assert.equal(view('nsuns-531lp').increase, 'Every week');
  assert.equal(view('531-beginners').increase, 'Every cycle');
  assert.equal(view('phul').increase, 'You decide');
});

test('Bodyweight Full Body needs nothing, so every choice of equipment finds it', () => {
  const v = view('bodyweight-full-body-3-day');
  assert.equal(v.kit, 'No equipment');
  assert.deepEqual(v.enough, ['nothing', 'barbell', 'dumbbells', 'home', 'no-barbell', 'gym']);
  assert.equal(v.increase, 'You decide');
  assert.equal(v.sessions[0].exercises[0].sets, '3 x 12-20');
  assert.equal(v.sessions[1].exercises[5].sets, '2 x 30 sec');
  assert.deepEqual(slugs.filter((s) => view(s).enough.includes('nothing')), ['bodyweight-full-body-3-day']);
});

test('Rep Waves shows a rep range per week, and its drop sets', () => {
  const v = view('rep-waves-3-day');
  const day = v.sessions[0].exercises;
  assert.equal(day[0].sets, 'Week 1: 3 x 10-12\nWeek 2: 3 x 8-10\nWeek 3: 3 x 6-8');
  assert.equal(day[3].sets, '3 x 10-15');
  assert.equal(day[5].sets, '3 x 10-15, last set a drop set');
  assert.equal(v.setsEach, '18');
  assert.equal(v.kit, 'Dumbbells, machines');
  assert.deepEqual(v.enough, ['no-barbell', 'gym']);
  assert.equal(v.increase, 'Every cycle or sooner');
});
