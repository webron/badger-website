import { test } from 'node:test';
import assert from 'node:assert/strict';
import { calculatePlates, DEFAULT_BAR, DEFAULT_PLATES } from './plates.js';
import { miniHtml, MINI_LEFT_OUT } from './plates-mini.js';

const card = (target, unit) => {
  const bar = DEFAULT_BAR[unit];
  const plates = DEFAULT_PLATES[unit].filter((p) => !MINI_LEFT_OUT[unit].includes(p.weight));
  return miniHtml(calculatePlates({ targetWeight: target, barWeight: bar, plates }), { target, bar, unit });
};
const side = (html) => /class="mp-side">([^<]*)</.exec(html)[1];

test('the homepage example is two 45s a side', () => {
  assert.equal(side(card(225, 'lb')), '45 + 45');
  assert.match(card(225, 'lb'), /45 lb bar, 225 lb in all/);
});

test('kilograms use the app default set', () => {
  assert.equal(side(card(100, 'kg')), '25 + 15');
});

test('a load the plates cannot make says what it is instead', () => {
  assert.match(card(101, 'kg'), /100 kg is the closest under 101/);
});

test('the bar alone, less than the bar, and no number', () => {
  assert.equal(side(card(45, 'lb')), 'No plates');
  assert.match(card(30, 'lb'), /The bar alone is 45 lb/);
  assert.match(miniHtml(null, { target: NaN, bar: 45, unit: 'lb' }), /Type a number/);
});

test('long stacks are counted, not listed', () => {
  assert.equal(side(card(495, 'lb')), '4×45 + 35 + 10');
});
