import test from 'node:test';
import assert from 'node:assert/strict';
import { phoneStore } from './store-events.js';

test('each phone gets its own store, and a computer gets the choice', () => {
  assert.equal(phoneStore('Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15'), 'ios');
  assert.equal(phoneStore('Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 Chrome/131.0 Mobile'), 'android');
  assert.equal(phoneStore('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15'), null);
  assert.equal(phoneStore('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'), null);
});
