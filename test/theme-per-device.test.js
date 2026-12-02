// Light/dark is chosen per device (localStorage), never synced through the account. Source checks plus
// a run of the early script against a fake browser. No dates involved.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const read = (f) => fs.readFileSync(new URL(`../public/${f}`, import.meta.url), 'utf8');

function runThemeJs(store, { broken = false } = {}) {
  const root = { dataset: {}, style: { setProperty() {} } };
  const localStorage = broken
    ? { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); }, removeItem() { throw new Error('blocked'); } }
    : { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); }, removeItem: (k) => { delete store[k]; } };
  const win = {};
  vm.runInNewContext(read('js/theme.js'), { document: { documentElement: root }, localStorage, window: win });
  return { root, win };
}

test('no stored choice means "device", never the account value', () => {
  assert.equal(runThemeJs({}).root.dataset.theme, 'device');
  assert.equal(runThemeJs({ 'mb.themeChoice': 'bogus' }).root.dataset.theme, 'device');
});

test('a stored choice is used, and set() saves it on this device only', () => {
  const store = { 'mb.themeChoice': 'dark' };
  const { root, win } = runThemeJs(store);
  assert.equal(root.dataset.theme, 'dark');
  win.mbTheme.set('light');
  assert.equal(store['mb.themeChoice'], 'light');
  assert.equal(root.dataset.theme, 'light');
  assert.equal(win.mbTheme.get(), 'light');
});

test('an old mb.theme is carried over once, then removed', () => {
  const store = { 'mb.theme': 'dark' };
  assert.equal(runThemeJs(store).root.dataset.theme, 'dark');
  assert.equal(store['mb.themeChoice'], 'dark');
  assert.equal('mb.theme' in store, false);
  assert.equal(runThemeJs({ 'mb.theme': 'weird' }).root.dataset.theme, 'device');
});

test('blocked storage falls back to "device" and set() still applies to the page', () => {
  const { root, win } = runThemeJs({}, { broken: true });
  assert.equal(root.dataset.theme, 'device');
  win.mbTheme.set('dark');
  assert.equal(root.dataset.theme, 'dark');
});

test('no picker sends the theme to the account, and the account value is never applied', () => {
  for (const f of ['js/app.js', 'js/member/main.js', 'js/pages/settings.js']) {
    const src = read(f);
    assert.doesNotMatch(src, /patch\(\s*['"`]\/me['"`]\s*,\s*\{\s*theme/, `${f} must not PATCH /me theme`);
    assert.doesNotMatch(src, /\.me\.theme|user\??\.theme|mb\.theme['"]/, `${f} must not use the account theme`);
  }
  assert.match(read('js/app.js'), /On this device/);
  assert.match(read('js/member/main.js'), /On this device/);
  assert.doesNotMatch(read('login.html') + read('app/index.html'), /mb\.theme/);
});
