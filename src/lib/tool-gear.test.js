import test from 'node:test';
import assert from 'node:assert/strict';
import { gearFor } from './tool-gear.js';
import { DEFAULT_PLATES } from './plates.js';

const save = (state) =>
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: { getItem: (k) => (k === 'badger.plate-calculator.v1' ? JSON.stringify(state) : null) },
  });
const onWeights = (gear) => gear.plates.filter((p) => p.enabled !== false).map((p) => p.weight);

test('a saved list that is still the defaults counts as common plates, with the 55 off', () => {
  save({ unit: 'lb', bar: { lb: 35 }, plates: DEFAULT_PLATES });
  const gear = gearFor('lb');
  assert.equal(gear.own, false);
  assert.equal(gear.bar, 35);
  assert.deepEqual(onWeights(gear), [45, 35, 25, 10, 5, 2.5]);
});

test('a default list saved before the 55 went off still counts as common plates', () => {
  const old = [55, 45, 35, 25, 15, 10, 5, 2.5];
  const lb = DEFAULT_PLATES.lb.map(({ enabled, ...p }) => p);
  assert.deepEqual(lb.map((p) => p.weight).slice(0, old.length), old);
  save({ unit: 'kg', plates: { lb } });
  const gear = gearFor('lb');
  assert.equal(gear.own, false);
  assert.deepEqual(onWeights(gear), [45, 35, 25, 10, 5, 2.5]);
});

test('turning the 55 on is a change, and the calculators use it', () => {
  save({ plates: { lb: DEFAULT_PLATES.lb.map((p) => ({ ...p, enabled: true })) } });
  const gear = gearFor('lb');
  assert.equal(gear.own, true);
  assert.ok(onWeights(gear).includes(55));
});
