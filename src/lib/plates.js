// Math for the plate calculator page (src/pages/tools/plate-calculator.astro).
//
// A line-for-line port of Badger's plate calculator as shipped in the live release, v1.1.19:
//   lib/features/tools/domain/plate_calculator_logic.dart   calculatePlates, expandPlates
//   lib/features/tools/domain/plate_calculator_models.dart  default plates, PlateLoadout
// (both unchanged on badger-fit main as of 2026-11-29). JavaScript numbers and Dart doubles are
// the same IEEE doubles and the operations run in the same order, so the results are identical,
// including the floating-point remainder. The cases in plates.test.js are the app's own
// (test/features/tools/plate_calculator_test.dart). When badger-fit sits next to this repo, the
// same test file also checks DEFAULT_PLATES and DEFAULT_BAR against the Dart source.

/** The app's default plate sets. `quantity` is how many of that plate you have per side. */
export const DEFAULT_PLATES = {
  kg: [
    { weight: 25, color: '#DC2626', quantity: 4 },
    { weight: 20, color: '#2563EB', quantity: 4 },
    { weight: 15, color: '#F0A500', quantity: 2 },
    { weight: 10, color: '#16A34A', quantity: 4 },
    { weight: 5, color: '#C7CCD2', quantity: 4 },
    { weight: 2.5, color: '#6B7280', quantity: 4 },
    { weight: 1.25, color: '#AEB4BC', quantity: 2 },
  ],
  lb: [
    { weight: 55, color: '#DC2626', quantity: 4, enabled: false },
    { weight: 45, color: '#2563EB', quantity: 4 },
    { weight: 35, color: '#F0A500', quantity: 4 },
    { weight: 25, color: '#16A34A', quantity: 4 },
    { weight: 15, color: '#C7CCD2', quantity: 2 },
    { weight: 10, color: '#6B7280', quantity: 4 },
    { weight: 5, color: '#AEB4BC', quantity: 4 },
    { weight: 2.5, color: '#9CA3AF', quantity: 4 },
  ],
};

/** The default bar for each unit (PlateCalculatorConfig.defaults / defaultsLbs). */
export const DEFAULT_BAR = { kg: 20, lb: 45 };

/** A plate the user adds in the app starts at 2 per side (_showAddPlateDialog). */
export const ADDED_PLATE_QUANTITY = 2;

/**
 * The plates for a target weight, heaviest first, within the quantities given.
 *
 * - `mode` 'dual' is a barbell or a two-sided machine; 'single' is a T-bar or anything loaded on
 *   one side (the bar weight is ignored).
 * - `weightPerSide` true means `targetWeight` is already the plate weight for one side.
 * - `plates` is a list of { weight, quantity, enabled?, color? }; `enabled: false` or a quantity
 *   of 0 leaves a plate out.
 *
 * Returns the app's PlateLoadout: platesPerSide [{ plate, count }] from inside (heaviest) out,
 * perSideTarget, perSideAchieved, totalAchieved, barWeight, isSingleLoaded, plus the getters
 * remainder (per side), isExact and isEmpty.
 */
export function calculatePlates({ targetWeight, mode = 'dual', weightPerSide = false, barWeight, plates }) {
  const isSingle = mode === 'single';

  let perSideTarget;
  if (isSingle) {
    perSideTarget = targetWeight > 0 ? targetWeight : 0;
  } else if (weightPerSide) {
    perSideTarget = targetWeight > 0 ? targetWeight : 0;
  } else {
    const platesTotal = targetWeight - barWeight;
    if (!(platesTotal > 0)) {
      return loadout({
        platesPerSide: [],
        perSideTarget: 0,
        perSideAchieved: 0,
        totalAchieved: barWeight,
        barWeight,
        isSingleLoaded: false,
      });
    }
    perSideTarget = platesTotal / 2;
  }

  // Greedy, heaviest first. A zero or negative weight cannot come from the app's plate editor
  // (it rejects w <= 0); skipping it here keeps the loop from dividing by zero.
  const available = plates
    .filter((p) => p.enabled !== false && p.quantity > 0 && p.weight > 0)
    .slice()
    .sort((a, b) => b.weight - a.weight);

  let remaining = perSideTarget;
  const result = [];
  for (const plate of available) {
    if (remaining < 0.001) break;
    const maxUsable = Math.floor(remaining / plate.weight);
    const count = Math.min(Math.max(maxUsable, 0), plate.quantity);
    if (count > 0) {
      result.push({ plate, count });
      remaining -= plate.weight * count;
    }
  }

  const perSideAchieved = perSideTarget - remaining;
  const totalAchieved = isSingle ? perSideAchieved : perSideAchieved * 2 + barWeight;

  return loadout({
    platesPerSide: result,
    perSideTarget,
    perSideAchieved,
    totalAchieved,
    barWeight,
    isSingleLoaded: isSingle,
  });
}

function loadout(l) {
  const remainder = l.perSideTarget - l.perSideAchieved;
  return {
    ...l,
    remainder,
    isExact: Math.abs(remainder) < 0.001,
    isEmpty: l.platesPerSide.length === 0,
  };
}

/** One entry per physical plate, in loading order: heaviest (innermost) first. */
export function expandPlates(platesPerSide) {
  const list = [];
  for (const p of platesPerSide) for (let i = 0; i < p.count; i++) list.push(p.plate);
  return list;
}

/**
 * A weight for display: whole numbers without decimals, otherwise up to three decimals with the
 * trailing zeros dropped (1.25, 0.625, 61.25). The app prints totals to one decimal; the page
 * shows the exact figure so a quarter-kilo plate never reads as a rounded number.
 */
export function formatWeight(w) {
  if (!Number.isFinite(w)) return '';
  const r = Math.round(w * 1000) / 1000;
  return String(Object.is(r, -0) ? 0 : r);
}

/** Parse a typed weight: accepts a comma as the decimal mark ("62,5"), as the app's parseDecimal does. */
export function parseWeight(s) {
  if (typeof s === 'number') return s;
  const t = String(s ?? '').trim().replace(',', '.');
  if (t === '' || !/^\d*\.?\d+$|^\d+\.$/.test(t)) return NaN;
  return Number(t);
}
