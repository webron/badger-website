// The plate calculator's result block as an HTML string. One function for both places it is
// drawn: at build time for the example the page ships with (so it reads the same without
// JavaScript), and in the browser on every input. Only numbers and fixed words go in, so there
// is nothing to escape.
import { expandPlates, formatWeight as f } from './plates.js';

const PLATE_MIN = 18; // px, the smallest plate in the drawing
const PLATE_SPAN = 74; // px added for the heaviest plate on the bar

/**
 * @param {object} r      the loadout from calculatePlates
 * @param {object} input  { target, bar, unit }
 */
export function resultHtml(r, { target, bar, unit }) {
  if (!(target > 0)) {
    return `<p class="pc-empty">Type a target weight to see the plates.</p>`;
  }
  if (target < bar) {
    return (
      `<p class="pc-note warn">${f(target)} ${unit} is less than the bar. The bar alone weighs ${f(bar)} ${unit}.</p>`
    );
  }
  if (r.isEmpty && r.isExact) {
    return (
      `<p class="pc-head"><span class="pc-k">Each side</span><strong>No plates</strong></p>` +
      `<p class="pc-sum">The bar alone is ${f(bar)} ${unit}.</p>`
    );
  }

  const plates = expandPlates(r.platesPerSide);
  // Each term stays on one line ("4 x 10" never splits) and the unit stays with the last term.
  const terms =
    plates.length <= 8
      ? plates.map((p) => f(p.weight))
      : r.platesPerSide.map((p) => (p.count > 1 ? `${p.count} x ${f(p.plate.weight)}` : f(p.plate.weight)));
  const nw = (t) => `<span class="pc-nw">${t}</span>`;
  const order =
    plates.length === 0
      ? 'No plates'
      : terms
          .map((t, i) => (i === terms.length - 1 ? nw(`${t} <span class="pc-u">${unit}</span>`) : nw(`${t} +`)))
          .join(' ');

  let html = `<p class="pc-head"><span class="pc-k">Each side</span><strong>${order}</strong></p>`;

  if (plates.length) {
    const max = Math.max(...plates.map((p) => p.weight));
    const plate = (p) =>
      `<span class="pc-plate" style="--h:${Math.round(PLATE_MIN + (PLATE_SPAN * p.weight) / max)}px;--c:${p.color || 'var(--text-muted)'}"></span>`;
    const side = plates.map(plate).join('');
    const sideRev = plates.slice().reverse().map(plate).join('');
    const label = `${f(bar)} ${unit} bar with ${plates.map((p) => f(p.weight)).join(', ')} ${unit} on each side`;
    html +=
      `<div class="pc-draw" role="img" aria-label="${label}">` +
      `<span class="pc-sleeve"></span>${sideRev}<span class="pc-shaft"></span>${side}<span class="pc-sleeve"></span></div>`;
  }

  html +=
    `<p class="pc-sum">${f(bar)} ${unit} bar + 2 x ${f(r.perSideAchieved)} ${unit} = <strong>${f(r.totalAchieved)} ${unit}</strong></p>`;

  if (r.platesPerSide.length) {
    html +=
      `<ul class="pc-list">` +
      r.platesPerSide
        .map(
          (p) =>
            `<li><span class="pc-sw" style="--c:${p.plate.color || 'var(--text-muted)'}"></span>${f(p.plate.weight)} ${unit}<span class="pc-x">x ${p.count}</span></li>`,
        )
        .join('') +
      `</ul>`;
  }

  if (!r.isExact) {
    html +=
      `<p class="pc-note warn">Your plates can't make ${f(target)} ${unit} exactly. ` +
      `This load is ${f(r.totalAchieved)} ${unit}, ${f(r.remainder)} ${unit} short on each side.</p>`;
  }
  return html;
}
