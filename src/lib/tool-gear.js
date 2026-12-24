// The unit, bar and plates the calculators share: whatever the plate calculator has saved,
// else the defaults. Read only: the privacy page names the plate calculator as the one tool that
// saves anything, so no other calculator writes here.
import { DEFAULT_PLATES, DEFAULT_BAR } from './plates.js';
import { MINI_LEFT_OUT } from './plates-mini.js';

const STORE = 'badger.plate-calculator.v1';

const read = () => {
  try {
    return JSON.parse(localStorage.getItem(STORE) || '{}') || {};
  } catch {
    return {};
  }
};

/** Badger's default plates without the lb sizes most US racks lack, as on the homepage. */
export const commonPlates = (unit) => DEFAULT_PLATES[unit].filter((p) => !MINI_LEFT_OUT[unit].includes(p.weight));

const usable = (list) =>
  Array.isArray(list) && list.some((p) => p?.weight > 0 && p.quantity > 0 && p.enabled !== false) &&
  list.every((p) => p?.weight > 0 && Number.isInteger(p.quantity));

/** The plate calculator saves its whole list on any change, so a list may still be the defaults.
    The lb 55 is off by default, so on and off are compared too. Lists saved before that have no
    `enabled` until a plate is switched, so a missing one is not a change. */
const same = (p, d) =>
  p.weight === d.weight && p.quantity === d.quantity &&
  (p.enabled === undefined || p.enabled === (d.enabled !== false));
const untouched = (list, unit) =>
  list.length === DEFAULT_PLATES[unit].length && list.every((p, i) => same(p, DEFAULT_PLATES[unit][i]));

/** The unit to open in: the last one chosen here, else lb in the US and kg elsewhere. */
export const startUnit = () => {
  const { unit } = read();
  if (unit === 'kg' || unit === 'lb') return unit;
  return /^en-US$/i.test(navigator.language || '') ? 'lb' : 'kg';
};

/** { bar, plates, own } for a unit; `own` when the plates were changed on the plate calculator. */
export function gearFor(unit) {
  const saved = read();
  const list = saved.plates?.[unit];
  const own = usable(list) && !untouched(list, unit);
  const bar = saved.bar?.[unit];
  return { bar: Number.isFinite(bar) && bar >= 0 ? bar : DEFAULT_BAR[unit], plates: own ? list : commonPlates(unit), own };
}
