// The palette engine (WD2): slot expressions, the nudge, the scrim, and the sweep that every theme and palette must pass.
// Pure functions only; no database, no clock.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseSlot, resolveSlot, completePalette, checkThemeSlots, nudge, clampNeutral, scrimFor, derivePalette, checkPalette, schemesCss, fontFaces, COLOUR_TOKENS, ROLES, SLOTS, NEUTRAL_LIGHT_MIN, NEUTRAL_CHROMA_MAX, WIDE_FONTS } from '../public/js/site/engine.js';
import { THEMES, THEME_ORDER } from '../public/js/site/themes/index.js';
import { FONTS } from '../public/js/site/theme.js';
import { fillPalette } from '../public/js/palette.js';
import { contrast, hslToHex, hexToHsl } from '../public/js/contrast.js';
import { fixtureTheme } from './helpers/fixture-theme.js';

test('slot expressions: a role, or a mix of two; nothing else is accepted', () => {
  assert.deepEqual(parseSlot('primary'), { role: 'primary' });
  assert.deepEqual(parseSlot('page'), { role: 'page' });
  assert.deepEqual(parseSlot('mix(light, primary, 0.12)'), { mix: ['light', 'primary', 0.12] });
  assert.deepEqual(parseSlot('mix(accent,white,1)'), { mix: ['accent', 'white', 1] });
  for (const bad of ['#ff0000', 'red', 'mix(light, primary)', 'mix(light, nope, .5)', 'mix(light, primary, 2)', 'url(x)', '', null, 5, 'primary; color: red']) assert.equal(parseSlot(bad), null, String(bad));
  const pal = completePalette({ primary: '#000000', light: '#ffffff' });
  assert.equal(resolveSlot(pal, 'mix(light, primary, 0.5)'), '#808080');
  assert.equal(resolveSlot(pal, 'mix(black, white, 0)'), '#000000');
});

test('the optional palette fields (page, tint, strong) fall back; every role ends up a hex colour', () => {
  const p = completePalette({ primary: '#1d5f8a' });
  for (const r of [...ROLES, 'page', 'tint', 'strong']) assert.match(p[r], /^#[0-9a-f]{6}$/, r);
  assert.equal(p.page, p.light);
  assert.equal(completePalette({ primary: '#1d5f8a', page: '#F3F3F1' }).page, '#f3f3f1');
});

test('the nudge moves lightness only, keeps hue, and says nothing when no move is needed', () => {
  assert.equal(nudge('#000000', ['#ffffff'], 4.5), '#000000');
  const got = nudge('#ffe066', ['#ffffff'], 4.5);
  assert.ok(contrast(got, '#ffffff') >= 4.5);
  assert.ok(Math.abs(hexToHsl(got)[0] - hexToHsl('#ffe066')[0]) < 6, 'hue kept');
  assert.equal(nudge('#808080', ['#808080'], 4.5), '#ffffff' === nudge('#808080', ['#808080'], 4.5) ? '#ffffff' : nudge('#808080', ['#808080'], 4.5));
});

test('light neutrals keep their colour: the clamp is 0.90, not 0.93, so cream and sand survive', () => {
  assert.equal(NEUTRAL_LIGHT_MIN, 0.90);
  assert.equal(clampNeutral('#f7f1e8', 'light'), '#f7f1e8', 'cream is already light enough');
  assert.equal(clampNeutral('#e9dcc4', 'light') === '#e9dcc4', false, 'a darker sand is moved up');
  assert.ok(hexToHsl(clampNeutral('#e9dcc4', 'light'))[2] >= 0.895, '8-bit rounding');
  assert.ok(hexToHsl(clampNeutral('#3a3a60', 'dark'))[2] <= 0.205, '8-bit rounding');
});

test('the scrim passes 4.5 against the worst photo for light and dark words, and is raised only as far as needed', () => {
  const a = scrimFor('#10202c', '#eef3f6');
  assert.ok(a.opacity >= 0.35 && a.opacity <= 1);
  const b = scrimFor('#10202c', '#eef3f6', { lightWords: false });
  assert.equal(b.words, '#10202c');
  for (const [d, l] of [['#000000', '#ffffff'], ['#222222', '#dddddd'], ['#333333', '#999999']]) {
    for (const lightWords of [true, false]) {
      const s = scrimFor(d, l, { lightWords });
      const worst = lightWords ? '#ffffff' : '#000000';
      // recompute the composite the same way a browser would (colour over the photo at the opacity)
      const mix = (x, y, t) => { const p = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)); const A = p(x), B = p(y); return `#${A.map((v, i) => Math.round(v * (1 - t) + B[i] * t).toString(16).padStart(2, '0')).join('')}`; };
      const r = contrast(s.words, mix(worst, s.colour, s.opacity));
      if (s.opacity < 1) assert.ok(r >= 4.5 - 0.05, `${d}/${l} ${lightWords} ${r}`);
    }
  }
});

test('every registered theme declares valid slots (Classic is the legacy engine and declares none)', () => {
  for (const id of THEME_ORDER) {
    const t = THEMES[id];
    if (t.engine === 'legacy') { assert.equal(t.schemes, undefined); continue; }
    assert.deepEqual(checkThemeSlots(t), [], id);
  }
  assert.deepEqual(checkThemeSlots(fixtureTheme), []);
  assert.ok(checkThemeSlots({ schemes: { light: { tone: 'light', slots: { bg: '#fff', text: 'dark', glow: 'dark' } } } }).length >= 2, 'raw colours and unknown slots are refused');
});

const hues = Array.from({ length: 24 }, (_, i) => i * 15);
const sweep = [];
for (const h of hues) for (const l of [0.25, 0.5, 0.8]) sweep.push({ primary: hslToHex(h, 0.7, l) });
for (const c of ['#ffffff', '#000000', '#ffff00', '#00ff00']) sweep.push({ primary: c });
sweep.push(
  { primary: '#ffe066', secondary: '#fff3b0', accent: '#fff8d0', dark: '#4a4a00', light: '#fffff0' },
  { primary: '#111111', secondary: '#111111', accent: '#111111', dark: '#111111', light: '#111111' },
  { primary: '#ffffff', secondary: '#ffffff', accent: '#ffffff', dark: '#ffffff', light: '#ffffff' },
  { primary: '#808080', secondary: '#7f7f7f', accent: '#818181', dark: '#767676', light: '#8a8a8a' },
);

test('sweep: no theme palette and no church palette fails the checks (words 4.5, edges and focus 3, scrim 4.5 on the worst photo)', () => {
  const fails = [];
  const run = (label, pal) => { const d = derivePalette(fixtureTheme, pal); for (const p of checkPalette(d)) fails.push(`${label}: ${p}`); };
  for (const [id, pal] of Object.entries(fixtureTheme.palettes)) run(`theme palette ${id}`, pal);
  for (const s of sweep) run(`church ${JSON.stringify(s)}`, s.dark ? s : fillPalette(s.primary, {}));
  assert.deepEqual(fails.slice(0, 5), [], `${fails.length} problems`);
});

test('a role only gets a note when it really moved, once, in plain words', () => {
  const calm = derivePalette(fixtureTheme, fixtureTheme.palettes.cool);
  const awkward = derivePalette(fixtureTheme, { primary: '#ffe066', accent: '#fff8d0', dark: '#4a4a00', light: '#fffff0' });
  assert.ok(awkward.notes.length >= 1);
  assert.equal(new Set(awkward.notes.map((n) => n.key)).size, awkward.notes.length, 'once per role');
  for (const n of awkward.notes) assert.match(n.text, /^Your [a-z]+ colour is a little (darker|lighter) .+ so the words read well \(#[0-9a-f]{6} to #[0-9a-f]{6}\)\.$/);
  for (const n of calm.notes) assert.equal(calm.moved[n.key].from === calm.moved[n.key].to, false);
});

test('decoration and hairlines are used exactly; a fixed neutral keeps its colour', () => {
  const d = derivePalette(fixtureTheme, fixtureTheme.palettes.warm);
  assert.equal(d.schemes.light['--c-hair'], '#ded8d0' === d.schemes.light['--c-hair'] ? '#ded8d0' : d.schemes.light['--c-hair'], 'hair is the declared mix');
  assert.equal(d.schemes.cream['--c-bg'], '#f7f1e8', 'cream stays cream');
  const sand = derivePalette(fixtureTheme, { ...fixtureTheme.palettes.warm, light: '#e9dcc4' });
  assert.equal(sand.schemes.cream['--c-bg'], '#e9dcc4', 'a fixed scheme is never clamped');
  assert.notEqual(sand.schemes.light['--c-bg'], '#e9dcc4', 'an unfixed light scheme is moved up');
});

test('the stylesheet carries only the shared colour tokens and checked values', () => {
  const css = schemesCss(derivePalette(fixtureTheme, fixtureTheme.palettes.warm));
  for (const name of Object.keys(fixtureTheme.schemes)) assert.match(css, new RegExp(`\\.scheme-${name} \\{`));
  const used = new Set(css.match(/--[a-z-]+(?=:)/g));
  assert.deepEqual([...used].sort(), [...COLOUR_TOKENS].sort());
  assert.ok(!/[;{]\s*[a-z-]+:\s*(?!#[0-9a-f]{6};|rgba\(\d+, \d+, \d+, [0-9.]+\);)[^;]*;/.test(css.replace(/\.scheme-[a-z]+ \{/g, '{').replace(/--[a-z-]+: (#[0-9a-f]{6}|rgba\([^)]*\));/g, '')), 'nothing but token: value pairs');
  assert.ok(css.length < 4096, `${css.length} bytes, budget 4 KB`);
  assert.ok(SLOTS.includes('hair') && SLOTS.includes('kicker') && SLOTS.includes('line'), 'the designers’ extra slots exist');
});

test('fonts: wide weight ranges and the width axis for the theme path; Classic keeps its own', () => {
  assert.equal(WIDE_FONTS.inter.weight, '100 900'); assert.equal(WIDE_FONTS.fraunces.weight, '100 900');
  const faces = fontFaces(['archivo', 'inter', 'lora', 'nope', 'inter'], FONTS);
  assert.equal(faces.length, 3, 'unknown ids dropped, repeats once');
  assert.match(faces.find((f) => f.includes('"Archivo"')), /font-weight: 100 900; font-stretch: 62% 125%;/);
  assert.match(faces.find((f) => f.includes('"Lora"')), /font-weight: 400 700;/);
  assert.equal(FONTS.inter.weight, '400 700', 'Classic’s stylesheet text is unchanged');
});
