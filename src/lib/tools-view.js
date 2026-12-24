// The calculators' results as HTML strings. Each is drawn at build time for the example the page
// ships with (so it reads the same without JavaScript) and in the browser on every change. Only
// numbers and fixed words go in, so there is nothing to escape.
import { formatWeight as exact } from './plates.js';
import {
  estimatedOneRm, weightForReps, percentRows, sideText, nearestLoad, floorLoad, generateWarmups, topSet,
} from './strength.js';

/** One decimal at most: an estimate has no quarter kilos in it. */
export const round1 = (w) => String(Math.round(w * 10) / 10);

const side = (load, gear) => sideText(load, gear, exact) || '<span class="tool-dim">bar alone</span>';
const table = (label, head, rows) =>
  `<table class="tool-table"><caption class="sr-only">${label}</caption><thead><tr>${head.map((h) => `<th scope="col">${h}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table>`;

// ---- One-rep max -------------------------------------------------------------------------------
export function oneRmHtml(weight, reps, unit) {
  const max = estimatedOneRm(weight, reps);
  const note =
    reps === 1
      ? 'One rep is the max itself, so there is nothing to estimate.'
      : `From ${exact(weight)} ${unit} for ${reps} reps, by the Epley formula.${reps > 10 ? ' Sets over 10 reps give a rough estimate.' : ''}`;
  return (
    `<p class="tool-answer"><strong>${round1(max)} <span class="tool-u">${unit}</span></strong>` +
    `<span class="tool-k">${reps === 1 ? 'One-rep max' : 'Estimated one-rep max'}</span></p><p class="tool-note">${note}</p>`
  );
}

export const REP_ROWS = 12;

export function repsHtml(max, unit) {
  const rows = Array.from({ length: REP_ROWS }, (_, i) => {
    const w = weightForReps(max, i + 1);
    return `<tr><th scope="row">${i + 1}</th><td><strong>${round1(w)} ${unit}</strong></td><td class="tool-dim">${Math.round((w / max) * 100)}%</td></tr>`;
  });
  return table('Estimated best weight for 1 to 12 reps', ['Reps', 'Weight', 'Of your max'], rows);
}

export function percentHtml(max, gear, unit) {
  const rows = percentRows(max, gear).map(
    (r) =>
      `<tr><th scope="row">${r.percent}%</th><td><strong>${exact(r.load)} ${unit}</strong></td><td>${side(r.load, gear)}</td></tr>`,
  );
  return table('Weights from 100% to 50% of the max, rounded to the plates', ['Percent', 'On the bar', 'Each side'], rows);
}

// ---- Warm-up -----------------------------------------------------------------------------------
export function warmupHtml({ weight, scheme, count, gear, unit }) {
  const sets = generateWarmups({ workingWeight: weight, scheme, setCount: count, snapDown: (t) => floorLoad(t, gear) });
  if (!sets.length) {
    return `<p class="tool-note">${exact(weight)} ${unit} is about the weight of the bar, so there is no lighter set to do first.</p>`;
  }
  const rows = sets.map(
    (s, i) =>
      `<tr><th scope="row">${i + 1}</th><td><strong>${exact(s.weight)} ${unit}</strong></td><td>${s.reps}</td><td>${side(s.weight, gear)}</td></tr>`,
  );
  const load = floorLoad(weight, gear);
  const exactly = Math.abs(load - weight) < 0.001;
  rows.push(
    `<tr class="tool-work"><th scope="row">Work</th><td><strong>${exact(weight)} ${unit}</strong></td><td>yours</td><td>${exactly ? side(load, gear) : `closest is ${exact(nearestLoad(weight, gear))}`}</td></tr>`,
  );
  const fewer =
    sets.length < count
      ? `<p class="tool-note">${sets.length} ${sets.length === 1 ? 'set' : 'sets'} instead of ${count}: some landed on the same weight, or on your working weight, and were left out.</p>`
      : '';
  return table('Warm-up sets, then the working weight', ['Set', 'Weight', 'Reps', 'Each side'], rows) + fewer;
}

// ---- Madcow ------------------------------------------------------------------------------------
export const MADCOW_WEEKS = 12;
export const MADCOW_NAMES = { 'mc-200': 'Squat', 'mc-1': 'Bench press', 'mc-45': 'Barbell row', 'mc-96': 'Overhead press', 'mc-40': 'Deadlift' };
const DAY_NAMES = { Medium: 'medium', Light: 'light', Heavy: 'heavy' };

/** @param tops {key: number} as entered; a lift left empty is skipped. */
export function madcowWeekHtml({ program, tops, week, matchWeek, gear, unit }) {
  return program.days
    .map((day) => {
      const [weekday, kind] = day.name.split(' - ');
      const lifts = day.lifts
        .filter((l) => tops[l.key] > 0)
        .map((l) => {
          const top = topSet(tops[l.key], week, program.step, matchWeek);
          const cells = l.sets.map((s) => {
            const main = s.percent >= 100;
            return `<li${main ? ' class="mc-top"' : ''}><strong>${exact(nearestLoad((top * s.percent) / 100, gear))}</strong><span>x ${s.reps}</span></li>`;
          });
          return `<div class="mc-lift"><h4>${MADCOW_NAMES[l.key]}</h4><ol>${cells.join('')}</ol></div>`;
        });
      if (!lifts.length) return '';
      return `<section class="mc-day"><h3>${weekday} <span>${DAY_NAMES[kind] ?? ''}, ${unit}</span></h3>${lifts.join('')}</section>`;
    })
    .join('');
}

export function madcowTopsHtml({ program, tops, matchWeek, gear }) {
  const lifts = program.lifts.filter((l) => tops[l.key] > 0);
  const short = { 'mc-200': 'Squat', 'mc-1': 'Bench', 'mc-45': 'Row', 'mc-96': 'Press', 'mc-40': 'Dead' };
  const rows = Array.from({ length: MADCOW_WEEKS }, (_, i) => {
    const cells = lifts.map((l) => `<td>${exact(nearestLoad(topSet(tops[l.key], i + 1, program.step, matchWeek), gear))}</td>`);
    return `<tr${i + 1 === matchWeek && matchWeek > 1 ? ' class="tool-work"' : ''}><th scope="row">${i + 1}</th>${cells.join('')}</tr>`;
  });
  return table('Top set of each lift for twelve weeks', ['Week', ...lifts.map((l) => short[l.key])], rows);
}
