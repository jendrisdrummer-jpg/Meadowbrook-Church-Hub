// "The site looks exactly as today under Classic" (WD2), checked by code: fingerprints of the stylesheet, the derived colours, every
// starter page and the header and footer, written from the code BEFORE the theme engine (test/fixtures/classic-golden.json) and
// recomputed here. Also: v1 looks read into Classic with every knob kept, and the registry and CSS rules for mixable layouts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { computeGolden, looks } from './helpers/classic-golden.js';
import { tidyLook, PRESETS, PRESET_ORDER } from '../public/js/site/theme.js';
import { choiceFromLook, lookFromChoice, tidyChoice, CHOICE_VERSION } from '../public/js/site/choice.js';
import { THEMES, THEME_ORDER, themeFor, themeCssHref, layoutCssHref, themeClass, stylesheetLinks } from '../public/js/site/themes/index.js';

const read = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('Classic draws exactly what R8 drew: every fingerprint matches the pre-engine golden file', () => {
  const golden = JSON.parse(read('test/fixtures/classic-golden.json'));
  const now = computeGolden();
  for (const part of Object.keys(golden)) assert.deepEqual(now[part], golden[part], `${part} changed`);
  assert.ok(Object.keys(golden.css).length > 500 && Object.keys(golden.pages).length === 10, 'the grid is not trivially small');
});

test('v1 looks read into Classic with every R8 knob kept, and read back exactly', () => {
  for (const [name, look] of Object.entries(looks())) {
    const c = choiceFromLook(look);
    assert.equal(c.theme, 'classic'); assert.equal(c.style, tidyLook(look).preset);
    assert.deepEqual(lookFromChoice(c), tidyLook(look), name);
    assert.deepEqual(lookFromChoice(look), tidyLook(look), `${name}: a v1 look read directly`);
    assert.deepEqual(tidyChoice(c), c, `${name}: a tidy choice is a fixed point`);
  }
});

test('junk and unknown themes fall back to Classic and the style’s own values', () => {
  for (const bad of [null, 5, 'x', [], {}, { theme: 'harbor', style: 'nope' }, { theme: 'classic', style: 'hearth', classic: { shape: 'wavy', btn: 'pill' }, size: 'huge', fonts: { head: 'nope', body: 5 } }]) {
    const c = tidyChoice(bad);
    assert.equal(c.theme, 'classic');
    assert.ok(PRESET_ORDER.includes(c.style));
  }
  const odd = tidyChoice({ theme: 'classic', style: 'hearth', classic: { shape: 'wavy', btn: 'pill' }, size: 'huge' });
  assert.equal(odd.classic.shape, PRESETS.hearth.look.shape, 'a bad field takes the style’s own');
  assert.equal(odd.classic.btn, 'pill', 'a good one is kept');
  assert.equal(odd.size, 'standard');
  assert.equal(tidyChoice({ theme: 'atlas' }).theme, 'classic', 'a theme that is not registered is Classic');
  assert.equal(lookFromChoice({ style: 'meadow', colours: 'theme' }).brand, PRESETS.meadow.brand, 'theme colours use the style’s own colour');
  assert.equal(CHOICE_VERSION, 2);
});

test('the registry: Classic has seven styles and a palette for each; unknown ids are Classic', () => {
  assert.deepEqual(THEME_ORDER, ['classic']);
  const c = THEMES.classic;
  assert.equal(Object.keys(c.styles).length, 7);
  assert.deepEqual(Object.keys(c.palettes), Object.keys(c.styles));
  for (const p of Object.values(c.palettes)) for (const r of ['primary', 'dark', 'light']) assert.match(p[r], /^#[0-9a-f]{6}$/i);
  assert.equal(themeFor('nope').id, 'classic'); assert.equal(themeFor(undefined).id, 'classic');
  assert.equal(themeCssHref('classic'), '/site/themes/classic.css'); assert.equal(themeClass('zzz'), 'th-classic');
  assert.equal(layoutCssHref('classic/plain'), '/site/layouts/classic-plain.css');
  for (const bad of ['harbor/hero', 'classic/../x', 'classic', 'classic/A', '../classic/plain', null, 5]) assert.equal(layoutCssHref(bad), null, String(bad));
  assert.deepEqual(stylesheetLinks('classic', ['classic/plain', 'bad']), ['/site/themes/classic.css', '/site/layouts/classic-plain.css']);
});

test('CSS budgets and the mixable-layout rule: theme and layout files use only shared tokens', () => {
  const size = (p) => fs.statSync(new URL(`../${p}`, import.meta.url)).size;
  assert.ok(size('public/site/site.css') <= 26 * 1024, 'base stylesheet 26 KB');
  for (const id of THEME_ORDER) {
    const p = `public/site/themes/${id}.css`;
    assert.ok(fs.existsSync(new URL(`../${p}`, import.meta.url)), `${p} exists (the page links it)`);
    assert.ok(size(p) <= 20 * 1024, `${p} 20 KB`);
    const css = read(p).replace(/\/\*[\s\S]*?\*\//g, '');
    assert.ok(!/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(|font-family\s*:/i.test(css), `${p} must not carry colours or fonts of its own, only var(--…) tokens`);
  }
  const dir = new URL('../public/site/layouts/', import.meta.url);
  if (fs.existsSync(dir)) for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.css'))) {
    const css = fs.readFileSync(new URL(f, dir), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    assert.ok(fs.statSync(new URL(f, dir)).size <= 3 * 1024, `${f} about 1.5 KB, 3 KB at most`);
    assert.ok(!/#[0-9a-f]{3,8}\b|rgba?\(|font-family\s*:/i.test(css) && !/\.th-[a-z]+/.test(css), `${f}: layouts are styled from tokens only and not nested under a theme`);
  }
});
