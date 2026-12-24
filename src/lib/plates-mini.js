// The homepage plate card's result block as an HTML string (src/components/home/MiniPlates.astro),
// drawn at build time for the example and in the browser on every change. The full calculator has
// its own view in plates-view.js. Only numbers and fixed words go in, so there is nothing to escape.
import { expandPlates, formatWeight as f } from './plates.js';

/** Sizes of the app's default sets the card leaves out: most US racks have no 55s or 15s. */
export const MINI_LEFT_OUT = { kg: [], lb: [55, 15] };

// Percent of the drawing's height, from the app's own bar chart of plates: 6 + 50 x share of the
// heaviest plate, out of 56.
const height = (w, max) => Math.round(((6 + (50 * w) / max) / 56) * 100);

/**
 * @param {object | null} r  the loadout from calculatePlates, or null when the input is no number
 * @param {{target: number, bar: number, unit: string}} input
 */
export function miniHtml(r, { target, bar, unit }) {
  const lines = (k, side, sum, draw = '') =>
    `<div class="mp-draw" aria-hidden="true">${draw}</div>` +
    `<p class="mp-k">${k}</p><p class="mp-side">${side}</p><p class="mp-sum">${sum}</p>`;
  const shaft = '<span class="mp-shaft"></span>';

  if (!r) return lines('Target weight', 'Type a number', `Like 100 or 62.5 ${unit}`, shaft);
  if (target < bar) return lines('Each side', 'No plates', `The bar alone is ${f(bar)} ${unit}`, shaft);

  const plates = expandPlates(r.platesPerSide);
  if (!plates.length) {
    const sum = r.isExact ? `The bar alone is ${f(bar)} ${unit}` : `${f(bar)} ${unit} is the closest under ${f(target)}`;
    return lines('Each side', 'No plates', sum, shaft);
  }

  const max = Math.max(...plates.map((p) => p.weight));
  const side = plates.map((p) => `<span class="mp-plate" style="--h:${height(p.weight, max)};--c:${p.color}"></span>`);
  const draw = [...side].reverse().join('') + shaft + side.join('');
  const terms =
    plates.length <= 4
      ? plates.map((p) => f(p.weight))
      : r.platesPerSide.map((p) => (p.count > 1 ? `${p.count}×${f(p.plate.weight)}` : f(p.plate.weight)));
  const sum = r.isExact
    ? `${f(bar)} ${unit} bar, ${f(r.totalAchieved)} ${unit} in all`
    : `${f(r.totalAchieved)} ${unit} is the closest under ${f(target)}`;
  return lines('Each side', terms.join(' + '), sum, draw);
}
