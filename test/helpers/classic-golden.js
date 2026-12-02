// What the website looks like under R8's Classic (the seven starter looks), reduced to fingerprints. The fixture
// test/fixtures/classic-golden.json was written from the code BEFORE the theme engine (WD2); the test recomputes the same grid with
// the engine in place and every fingerprint must match, so "the site looks exactly as today under Classic" is checked by code, not
// by eye. Only public functions with the same signatures before and after are used. No clock: the footer year is passed in.
import crypto from 'node:crypto';
import { PRESET_ORDER, PRESETS, presetLook, themeCss, derive, checkSchemes, BUTTONS, SHAPES, DENSITIES, SCALES, HEADERS, FOOTERS, FOOTER_TONES, MOTIONS, SIZES } from '../../public/js/site/theme.js';
import { STARTER_SET, buildTemplate } from '../../public/js/site/registry.js';
import { renderPage } from '../../public/js/site/render.js';
import { renderHeader, renderFooter } from '../../public/js/site/chrome.js';

const h = (s) => crypto.createHash('sha256').update(String(s)).digest('hex').slice(0, 16);
export const BRANDS = ['#135fd1', '#ffe066', '#2b7a4b', '#000000', '#ffffff', '#c0392b', '#ff6a3d'];

// Looks: every starter at its own settings, then each knob moved through every choice on a light and a dark starter.
export function looks() {
  const out = {};
  for (const id of PRESET_ORDER) out[id] = presetLook(id);
  const knobs = { btn: BUTTONS, shape: SHAPES, density: DENSITIES, scale: SCALES, header: HEADERS, footer: FOOTERS, footer_tone: FOOTER_TONES, motion: MOTIONS, size: SIZES };
  for (const base of ['daybreak', 'signal']) {
    for (const [k, list] of Object.entries(knobs)) for (const v of Object.keys(list)) out[`${base}:${k}=${v}`] = { ...presetLook(base), [k]: v };
    out[`${base}:caps`] = { ...presetLook(base), caps: !presetLook(base).caps };
    out[`${base}:sticky`] = { ...presetLook(base), sticky: !presetLook(base).sticky };
    out[`${base}:accent2`] = { ...presetLook(base), accent2: '#a8842c' };
    out[`${base}:own-brand`] = { ...presetLook(base), brand: '#7a1fa2' };
    out[`${base}:fonts`] = { ...presetLook(base), head: 'lora', body: 'source-sans-3' };
  }
  return out;
}

const GENERAL = { name: 'Test Church', logo: '', announce: { on: false }, contact: { phone: '(555) 010-2030', email: 'office@example.org', hours: 'Office: Tuesday to Friday' }, social: { facebook: 'https://facebook.com/x' }, apps: {}, powered_by: true };
const MENU = { home: { href: '/', label: 'Home' }, items: [{ href: '/plan-your-visit', label: 'Plan your visit' }, { label: 'About', children: [{ href: '/about', label: 'About us' }, { href: '/kids', label: 'Kids' }] }] };

export function computeGolden() {
  const g = { css: {}, derive: {}, check: {}, pages: {}, chrome: {} };
  for (const [name, look] of Object.entries(looks())) {
    for (const brand of BRANDS) {
      const key = `${name}|${brand}`;
      g.css[key] = h(themeCss(look, brand));
      g.derive[key] = h(JSON.stringify(derive(look, brand)));
      g.check[key] = checkSchemes(derive(look, brand)).length;
    }
  }
  for (const id of STARTER_SET) g.pages[id] = h(renderPage(buildTemplate(id, { church: 'Test Church', campus: 'North' }), { name: 'Test Church' }, { assets: {} }, { base: '/site-preview' }).html);
  for (const [name, look] of Object.entries(looks())) g.chrome[name] = h(renderHeader({ general: GENERAL, look, menu: MENU, name: 'Test Church' }, { base: '/site-preview', year: 2026, current: '' }) + renderFooter({ general: GENERAL, look, menu: MENU, name: 'Test Church' }, { base: '/site-preview', year: 2026 }));
  void PRESETS;
  return g;
}
