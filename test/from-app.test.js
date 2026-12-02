// The Hub remembers it was opened from the member app (so it can offer a way back). Pure logic, stubbed browser globals.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { takeAppMarker, cameFromApp, forgetApp, withAppMarker } from '../public/js/from-app.js';

let store;
beforeEach(() => {
  store = new Map();
  globalThis.sessionStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
});
const at = (hash) => {
  globalThis.location = { pathname: '/', search: '', hash };
  globalThis.history = { replaceState: (_s, _t, url) => { globalThis.location.hash = url.slice(1); } };
};

test('app links carry the marker', () => {
  assert.equal(withAppMarker('#/take-attendance'), '#/take-attendance?from=app');
  assert.equal(withAppMarker(''), '#/?from=app');
  assert.equal(withAppMarker('#/people?x=1'), '#/people?x=1&from=app');
});

test('the marker is remembered and taken off the address', () => {
  at('#/take-attendance?from=app');
  assert.equal(takeAppMarker(), true);
  assert.equal(location.hash, '#/take-attendance');
  assert.equal(cameFromApp(), true);
});

test('other query parts survive; no marker means a normal Hub', () => {
  at('#/people?q=a&from=app');
  assert.equal(takeAppMarker(), true);
  assert.equal(location.hash, '#/people?q=a');
  forgetApp();
  assert.equal(cameFromApp(), false);
  at('#/people?q=a');
  assert.equal(takeAppMarker(), false);
});

test('storage that throws just means no bar', () => {
  globalThis.sessionStorage = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); }, removeItem() { throw new Error('blocked'); } };
  at('#/people?from=app');
  assert.equal(takeAppMarker(), false);
});
