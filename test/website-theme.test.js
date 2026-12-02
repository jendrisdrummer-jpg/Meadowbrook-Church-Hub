// Website rework R8: the theme. The pure parts (the seven starter themes, readable colours for any brand colour, the checks, the
// stylesheet), the site's header and footer (escaping, links, with and without settings), the API (guards, versions, saved themes,
// the audit trail), the stylesheet and font routes, and the preview page that wears the theme. Own database, fixed names; nothing
// depends on today's date.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { openDb } from '../server/db.js';
import { createApp } from '../server/index.js';
import { startSession } from '../server/auth.js';
import { signFile } from '../server/site/file-token.js';
import { assetMap } from '../server/site/asset-map.js';
import { headerMenu } from '../server/site/menu.js';
import { contrast } from '../public/js/contrast.js';
import {
  PRESETS, PRESET_ORDER, FONTS, FONT_PAIRS, LIMITS, LOOK_KEYS, presetLook, cleanLook, tidyLook, derive, checkSchemes, themeCss, fontsUsed, fontsFor, resolveLook, isHex,
} from '../public/js/site/theme.js';
import { renderHeader, renderFooter } from '../public/js/site/chrome.js';
import { DEFAULTS, EMAIL } from '../public/js/site/site-settings.js';

const luminanceOf = (hex) => { const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
const read = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
// No tag carries an event handler or an inline style (words that look like one, inside escaped text, are harmless).
const clean = (html) => [...html.matchAll(/<[a-z][^>]*>/gi)].every((t) => !/\son\w+\s*=|\sstyle\s*=|^<script/i.test(t));
const BRANDS = ['', '#f2c230', '#e63946', '#ffffff', '#000000', '#00ff00', '#ff00ff', '#135fd1', '#7a7a7a', '#fffde7', '#0a0a2a', '#d7f25a', '#ff6a3d', '#5b21b6'];

// ---------------------------------------------------------------- the starter themes

test('themes: there are seven, each with its own look, and none holds a church-specific value', () => {
  assert.deepEqual(PRESET_ORDER, ['daybreak', 'hearth', 'chapel', 'signal', 'meadow', 'studio', 'signature']);
  assert.deepEqual(Object.keys(PRESETS).sort(), [...PRESET_ORDER].sort());
  const looks = PRESET_ORDER.map((id) => JSON.stringify(presetLook(id)));
  assert.equal(new Set(looks).size, 7, 'no two starter themes are the same');
  for (const id of PRESET_ORDER) {
    const p = PRESETS[id];
    assert.ok(p.name && p.tagline && !/<|>/.test(p.name + p.tagline));
    assert.deepEqual(cleanLook(presetLook(id)).errors, {}, `${id} is a valid look`);
    assert.deepEqual(Object.keys(presetLook(id)).sort(), [...LOOK_KEYS].sort());
  }
  for (const f of ['public/js/site/theme.js', 'public/js/site/chrome.js', 'server/site/theme.js', 'server/site/menu.js', 'server/routes/site-theme.js', 'public/js/website/theme.js', 'public/js/website/theme-tab.js']) {
    assert.ok(!/meadowbrook|howard|luxemburg/i.test(read(f)), `${f} has no church-specific value`);
  }
});

test('themes: every starter theme’s neutrals meet the design’s numbers with its own sample brand colour', () => {
  for (const id of PRESET_ORDER) {
    const p = PRESETS[id];
    assert.ok(contrast(p.text, p.bg) >= 11, `${id} text on page`);
    assert.ok(contrast(p.muted, p.bg) >= 6 && contrast(p.muted, p.alt) >= 6, `${id} quiet text`);
    assert.ok(contrast(p.line, p.bg) >= 3 && contrast(p.line, p.alt) >= 3, `${id} borders`);
    assert.ok(contrast(p.inv.text, p.inv.bg) >= 11 && contrast(p.inv.muted, p.inv.bg) >= 4.5, `${id} contrast band`);
    assert.deepEqual(checkSchemes(derive(presetLook(id, p.brand))), [], `${id} with its own brand colour`);
  }
});

test('colours: any brand colour on any theme, with solid or outline buttons, reads well everywhere (4.5 to 1 for words and buttons, 3 to 1 for borders)', () => {
  for (const id of PRESET_ORDER) for (const brand of BRANDS) for (const btn of ['solid', 'outline', 'pill', 'block', 'underline']) {
    const problems = checkSchemes(derive({ ...presetLook(id, brand), btn }));
    assert.deepEqual(problems, [], `${id} ${brand || '(church colour)'} ${btn}`);
  }
});

test('the brand-colour sections differ between themes (a full, a deep or a soft band), and all still read well', () => {
  const band = (id) => derive(presetLook(id, '#1f5fd6'));
  assert.equal(band('daybreak').schemes.brand.bg, '#1f5fd6'); assert.equal(band('signal').schemes.brand.bg, '#1f5fd6');
  for (const id of ['hearth', 'chapel', 'studio']) { const d = band(id); assert.notEqual(d.schemes.brand.bg, d.brandFill, `${id} uses a deep shade`); assert.ok(luminanceOf(d.schemes.brand.bg) < 0.1, `${id}: deep`); }
  assert.ok(luminanceOf(band('meadow').schemes.brand.bg) > 0.5, 'meadow: a soft tint');
  const sig = derive(presetLook('signature', '#d7f25a')).schemes.brand;
  assert.equal(sig.bg, '#d7f25a'); assert.equal(sig.primary, PRESETS.signature.inv.bg, 'signature: off-white buttons on the band');
  assert.ok(new Set(PRESET_ORDER.map((id) => derive(presetLook(id, '#1f5fd6')).schemes.brand.bg)).size >= 3, 'a full, a deep and a soft band across the seven themes');
});

test('colours: a colour that is fine is used exactly; one that is not is moved to the nearest shade and explained in plain words', () => {
  const fine = derive(presetLook('daybreak', '#1f5fd6'));
  assert.equal(fine.brandFill, '#1f5fd6'); assert.equal(fine.brandInk, '#ffffff'); assert.deepEqual(fine.notes, []);
  const yellow = derive(presetLook('daybreak', '#f2c230'));
  assert.equal(yellow.brandFill, '#f2c230', 'bright yellow keeps its fill and gets dark words on it');
  assert.notEqual(yellow.brandInk, '#ffffff'); assert.ok(contrast(yellow.brandInk, yellow.brandFill) >= 4.5);
  assert.notEqual(yellow.brandText, '#f2c230'); assert.ok(contrast(yellow.brandText, '#ffffff') >= 4.5);
  assert.ok(yellow.notes.some((n) => /^Links and coloured words use a deeper shade of your colour/.test(n.text) && n.text.includes(yellow.brandText)));
  const red = derive(presetLook('daybreak', '#e63946'));
  assert.ok(contrast(red.brandInk, red.brandFill) >= 4.5);
  assert.ok(red.notes.length && red.notes.every((n) => /^(Buttons use|Links and coloured words use|So that everything stays easy to read, buttons use) /.test(n.text) && !/a little/.test(n.text)), 'notes are plain, firm sentences');
  assert.equal(red.notes.length, 1, 'buttons and links that went opposite ways are explained once, not as two contradicting notes');
  const dark = derive(presetLook('signal', '#135fd1'));
  assert.ok(contrast(dark.brandText, PRESETS.signal.bg) >= 4.5 && contrast(dark.brandText, PRESETS.signal.alt) >= 4.5, 'on a dark page links are lightened');
  // The second colour is decoration only: exactly as chosen, never in a word colour.
  const two = derive({ ...presetLook('daybreak', '#1f5fd6'), accent2: '#ffee00' });
  for (const [name, s] of Object.entries(two.schemes)) {
    assert.equal(s.deco, contrast('#ffee00', s.bg) >= 3 ? '#ffee00' : s.accent, `${name}: exactly as chosen, unless it would be faint there`);
    assert.notEqual(s.link, '#ffee00'); assert.notEqual(s.text, '#ffee00');
    assert.ok(contrast(s.deco, s.bg) >= 3, `${name}: the details are never fainter than 3 to 1`);
  }
  // The church's own colour is used when the look follows it.
  assert.equal(resolveLook({ brand: '' }, '#123456').brand, '#123456');
  assert.equal(resolveLook({ brand: '' }, 'nonsense').brand, '#135fd1');
  assert.equal(resolveLook({ brand: '#ABCDEF' }, '#123456').brand, '#abcdef');
});

// ---------------------------------------------------------------- the checks on what a church chooses

test('cleanLook: choices must be from the lists; errors are one plain sentence per field; a missing key keeps what there is', () => {
  const base = presetLook('hearth');
  const keep = cleanLook({}, base); assert.deepEqual(keep.value, base); assert.deepEqual(keep.errors, {});
  const ok = cleanLook({ shape: 'round', btn: 'pill', brand: '#ABCDEF', accent2: ' #123456 ', caps: true, sticky: true, head: 'lora', body: 'lora' }, base);
  assert.deepEqual(ok.errors, {}); assert.deepEqual([ok.value.shape, ok.value.btn, ok.value.brand, ok.value.accent2, ok.value.caps, ok.value.head], ['round', 'pill', '#abcdef', '#123456', true, 'lora']);
  assert.equal(ok.value.preset, 'hearth');
  const bad = cleanLook({ preset: 'nope', shape: 'wavy', btn: 5, density: null, scale: 'huge', size: 'x', header: 'over-photo', footer: '', footer_tone: 'red', motion: 'wild', brand: 'red', accent2: '#12', caps: 'yes', sticky: 1, head: 'comic-sans', body: 'dm-serif-display' }, base);
  for (const k of ['preset', 'shape', 'btn', 'density', 'scale', 'size', 'header', 'footer', 'footer_tone', 'motion', 'brand', 'accent2', 'caps', 'sticky', 'head', 'body']) assert.match(bad.errors[k], /\w/, k);
  assert.match(bad.errors.brand, /#135fd1/); assert.match(bad.errors.body, /body text/); assert.deepEqual(bad.value, base, 'a refused look changes nothing');
  assert.equal(cleanLook({ head: 'dm-sans' }, base).errors.head?.includes('headings'), true, 'a body-only font can’t be a heading font');
  // Hostile and odd inputs: prototype keys, wrong shapes, injected CSS.
  for (const junk of [null, 'x', 5, [], { __proto__: { shape: 'round' } }, JSON.parse('{"__proto__":{"shape":"round"},"constructor":{"x":1}}')]) assert.deepEqual(cleanLook(junk, base).value, base);
  for (const hostile of ['#fff;}body{display:none', '#12345678', 'url(javascript:alert(1))', '#ggg', '</style><script>alert(1)</script>', 'var(--x)', '#123456; x: y']) assert.match(cleanLook({ brand: hostile }, base).errors.brand, /\w/, hostile);
  assert.equal(cleanLook({ shape: '__proto__' }, base).errors.shape?.length > 0, true);
  assert.equal(cleanLook({ shape: 'constructor' }, base).errors.shape?.length > 0, true);
});

test('tidyLook: anything stored is read safely, with bad fields falling back to the starter theme’s own value', () => {
  assert.deepEqual(tidyLook(null), presetLook('daybreak'));
  assert.deepEqual(tidyLook('x'), presetLook('daybreak'));
  const t = tidyLook({ preset: 'chapel', shape: 'weird', brand: 'javascript:1', head: 'inter', unknown: 1 });
  assert.equal(t.preset, 'chapel'); assert.equal(t.shape, 'square'); assert.equal(t.brand, ''); assert.equal(t.head, 'inter'); assert.equal(t.unknown, undefined);
  assert.equal(tidyLook({ preset: 'nope' }).preset, 'daybreak');
});

test('fonts: a short, free list; each family is a real file with its licence beside it, served from this site', () => {
  assert.ok(Object.keys(FONTS).length >= 10 && Object.keys(FONTS).length <= 12, 'ten to twelve families');
  for (const [id, f] of Object.entries(FONTS)) {
    assert.match(f.file, /^[a-z0-9-]+$/);
    const bytes = fs.readFileSync(new URL(`../public/site/fonts/${f.file}.woff2`, import.meta.url));
    assert.equal(bytes.subarray(0, 4).toString(), 'wOF2', `${id} is a woff2 file`);
    assert.ok(bytes.length < 80 * 1024, `${id} is small`);
    assert.match(fs.readFileSync(new URL(`../public/site/fonts/OFL-${f.file}.txt`, import.meta.url), 'utf8'), /SIL OPEN FONT LICENSE Version 1\.1/i, `${id} licence`);
    assert.ok(f.roles.length && f.roles.every((r) => r === 'head' || r === 'body'));
  }
  assert.ok(!fontsFor('body').some((f) => f.id === 'dm-serif-display'), 'a display-only font is never offered for body text');
  for (const [h, b] of FONT_PAIRS) assert.ok(FONTS[h].roles.includes('head') && FONTS[b].roles.includes('body'), `${h} + ${b}`);
  for (const id of PRESET_ORDER) { const p = presetLook(id); assert.ok(FONTS[p.head].roles.includes('head') && FONTS[p.body].roles.includes('body'), id); }
  assert.ok(!/fonts\.googleapis|gstatic|@import/.test(read('public/js/site/theme.js') + read('public/site/site.css')), 'no request to anyone else’s font server');
});

test('the stylesheet: only checked values, only this site’s own fonts, only the fonts in use, and nothing that could carry code', () => {
  for (const id of PRESET_ORDER) for (const brand of ['', '#f2c230', '#0a0a2a']) {
    const css = themeCss(presetLook(id, brand), '#135fd1');
    assert.ok(!/[<>]|@import|expression\(|javascript:|\\|\/\*.*\*\/.*\/\*/.test(css.replace(/^\/\*.*\*\/\n/, '')), `${id}: no markup or imports`);
    assert.deepEqual([...css.matchAll(/url\(([^)]*)\)/g)].map((m) => m[1]).filter((u) => !/^\/site\/fonts\/[a-z0-9-]+\.woff2$/.test(u)), [], `${id}: url() only for the site's fonts`);
    assert.equal((css.match(/@font-face/g) || []).length, fontsUsed(presetLook(id)).length);
    for (const s of ['light', 'alt', 'dark', 'brand', 'accent']) assert.match(css, new RegExp(`\\.scheme-${s} \\{ --c-bg: #[0-9a-f]{6};`));
    assert.match(css, /--f-head: "/); assert.match(css, /--radius: /); assert.match(css, /--dens: /);
  }
  assert.equal(fontsUsed({ head: 'inter', body: 'inter' }).length, 1, 'a font used twice is loaded once');
  // Even a look that skipped the checks can't put anything into the sheet: unknown names and colours fall back.
  const hostile = themeCss({ preset: '</style>', brand: 'red;}body{display:none', accent2: '#12;x', head: '"};alert(1)', body: 'x', shape: 'y', btn: 'z', density: '1', scale: '2', size: 3, header: 4, footer: 5, motion: '6', caps: 'x' }, 'also bad');
  assert.ok(!/alert|display:none|<|style>|red;/.test(hostile));
  assert.match(hostile, /--c-bg: #[0-9a-f]{6}/);
});

test('the stylesheet follows the choices: shape, buttons, spacing, headings, text size, motion and the church’s own colour', () => {
  const css = (o, church) => themeCss({ ...presetLook('hearth'), ...o }, church);
  assert.match(css({ shape: 'square' }), /--radius: 0;/); assert.match(css({ shape: 'round' }), /--radius: 28px;/);
  assert.match(css({ btn: 'pill' }), /--btn-radius: 999px;/); assert.match(css({ btn: 'block' }), /--btn-radius: 0;[^}]*--btn-case: uppercase;/);
  assert.match(css({ btn: 'underline' }), /--btn-sec-ul: underline;[^}]*--btn-sec-padx: 0;/); assert.match(css({ btn: 'block' }), /--btn-sec-padx: 32px;/); assert.ok(!/--btn-sec-padx/.test(css({ btn: 'pill' })));
  assert.match(css({ accent2: '#a8842c' }), /--h-rule: 2px;[^}]*--h-gap: 0\.6rem;/); assert.ok(!/--h-rule/.test(css({ accent2: '' })), 'the rule under headings is only drawn with a second colour'); assert.ok(!/--btn-sec-ul/.test(css({ btn: 'solid' })));
  assert.match(css({ btn: 'outline' }), /--c-btn-bg: transparent;/); assert.ok(!/--c-btn-bg: transparent/.test(css({ btn: 'solid' })));
  assert.match(css({ density: 'compact' }), /--dens: 0\.75;/); assert.match(css({ density: 'roomy' }), /--dens: 1\.35;/);
  assert.match(css({ caps: true }), /--f-head-case: uppercase;/); assert.match(css({ caps: false }), /--f-head-case: none;/);
  assert.match(css({ size: 'large' }), /--f-base: 1\.125rem;/); assert.match(css({ size: 'standard' }), /--f-base: 1\.0625rem;/);
  assert.match(css({ motion: 'off' }), /--dur: 0ms;/); assert.match(css({ motion: 'lively' }), /--hover-zoom: 1\.05;/);
  assert.match(css({ head: 'archivo' }), /--f-head: "Archivo", /);
  const calm = css({ scale: 'calm' }); const bold = css({ scale: 'bold' });
  assert.notEqual(calm.match(/--h-xl: [^;]*/)[0], bold.match(/--h-xl: [^;]*/)[0]);
  // The look follows the church colour when it has none of its own, and its own when it does.
  assert.equal(css({ brand: '' }, '#123456'), css({ brand: '#123456' }, '#abcdef'));
  assert.notEqual(css({ brand: '' }, '#123456'), css({ brand: '' }, '#654321'));
  const site = read('public/site/site.css');
  for (const token of ['--c-btn-bg', '--c-deco', '--btn-pad', '--btn-sec-bd', '--h-xl', '--f-head-case', '--dens', '--hover-zoom', '--page-bg']) assert.ok(site.includes(token), `site.css reads ${token}`);
  assert.ok(!/\bstyle\s*=|!important/.test(site.replace(/prefers-reduced-motion[^\n]*/, '')), 'no inline styles and no !important in the site stylesheet');
});

// ---------------------------------------------------------------- the header and footer

const GEN = (over = {}) => ({ ...structuredClone(DEFAULTS.general), ...over });
const MENU = { home: { label: 'Home', href: '/' }, items: [{ label: 'Plan your visit', href: '/plan-your-visit' }, { label: 'About us', children: [{ label: 'Our story', href: '/about' }, { label: 'Leaders', href: '/about/leaders' }] }] };

test('header: the name or logo, the menu and the folders; escaped, links checked, no script and no inline styles', () => {
  for (const look of ['classic', 'centred', 'minimal']) {
    const out = renderHeader({ general: GEN(), look: { header: look, sticky: look === 'classic' }, menu: MENU, name: 'Grace Church' }, { base: '/site-preview' });
    assert.match(out, new RegExp(`class="site-hd scheme-light hd-${look}`));
    assert.match(out, /<span class="hd-name">Grace Church<\/span>/);
    assert.match(out, /<a href="\/site-preview\/plan-your-visit">Plan your visit<\/a>/);
    assert.match(out, /<li class="hd-folder"><details><summary>About us<\/summary><ul>/);
    assert.match(out, /aria-label="Main menu"/);
    assert.match(out, /<details class="hd-more"><summary>Menu<\/summary><nav class="hd-nav" aria-label="Main menu">/, 'a phone always has the Menu button');
    assert.equal(look !== 'minimal', /<nav class="hd-nav hd-inline"/.test(out), 'only the classic and centred headers also draw the menu inline (the minimal one keeps the button on every screen)');
    assert.equal(look === 'classic', out.includes('hd-sticky'));
    assert.ok(clean(out) && !/<script|javascript:/.test(out));
  }
  const cur = renderHeader({ general: GEN(), look: {}, menu: MENU, name: 'G' }, { base: '/site-preview', current: 'plan-your-visit' });
  assert.match(cur, /<a href="\/site-preview\/plan-your-visit" aria-current="page">/); assert.equal((cur.match(/aria-current/g) || []).length, 2, 'once in each copy of the menu (only one copy is ever shown)');
  assert.match(renderHeader({ general: GEN(), look: {}, menu: MENU, name: 'G' }, { current: '' }), /<a href="\/" aria-current="page">Home/);
  assert.match(renderHeader({ general: GEN(), look: {}, menu: MENU, name: 'G' }, { inert: true }), /<header[^>]* inert>/);
  assert.ok(!/ inert/.test(renderHeader({ general: GEN(), look: {}, menu: MENU, name: 'G' })));
});

test('header: hostile names and menu entries are escaped; bad links and unknown choices draw nothing unsafe', () => {
  const evil = '<img src=x onerror=alert(1)>"\'&';
  const out = renderHeader({ general: GEN(), look: { header: '"><script>', sticky: 'x' }, menu: { home: { label: evil, href: 'javascript:alert(1)' }, items: [
    { label: evil, href: '/x" onmouseover="alert(1)' }, { label: evil, href: 'https://evil.example/' }, { label: evil, href: '//evil.example' }, { label: '', href: '/a' },
    { label: 'Folder', children: [{ label: 'ok', href: 'data:text/html,x' }, { label: evil, href: '/fine' }] }, { label: 'Empty folder', children: [] }, null, 'x',
  ] }, name: evil }, { base: '/site-preview"><x', current: evil });
  assert.ok(!/<img|<script|javascript:|data:text|evil\.example|<x|" onmouseover/.test(out) && clean(out), out);
  assert.match(out, /&lt;img src=x onerror=alert\(1\)&gt;&quot;&#39;&amp;/);
  assert.match(out, /class="site-hd scheme-light hd-classic"/, 'an unknown header style falls back');
  assert.ok(!out.includes('Empty folder') && !out.includes('hd-sticky'));
  assert.match(out, /href="\/fine">/);
  // Nothing at all to draw: just the name.
  const none = renderHeader({}, {}); assert.match(none, /<header class="site-hd scheme-light hd-classic"><div class="hd-in"><a class="hd-brand" href="\/"><span class="hd-name"><\/span><\/a><\/div><\/header>/);
});

test('header: the logo names the link; an unknown or odd photo name is words instead; the public site passes no signed token', () => {
  const assets = { logo1: { width: 400, height: 100, small: true, rev: 3, token: '' }, signed: { width: 10, height: 10, small: false, rev: 1, token: '1796192093-7c87c854e216fa4976f71dcdd1a41cd6' } };
  const out = renderHeader({ general: GEN({ logo: 'logo1' }), look: {}, menu: null, name: 'Grace "Church"', assets }, {});
  assert.match(out, /<img class="hd-logo" src="\/uploads\/site\/logo1-800\?v=3" width="400" height="100" alt="Grace &quot;Church&quot;">/);
  assert.ok(!/[?&]t=/.test(out), 'no signed address when none is given');
  assert.match(renderHeader({ general: GEN({ logo: 'signed' }), look: {}, name: 'G', assets }, {}), /t=1796192093-/, 'the preview’s own signed address is kept');
  for (const bad of ['missing', '"><x', '../x', 'a b']) assert.match(renderHeader({ general: GEN({ logo: bad }), look: {}, name: 'G', assets }, {}), /<span class="hd-name">G<\/span>/, bad);
});

test('footer: contact, social, app links and small print, every value checked again, none of it drawn when empty', () => {
  const full = GEN({
    contact: { phone: '(555) 010-2030 x4', email: 'office@church.org', hours: 'Tue to Fri, 9 to 4' },
    social: { facebook: 'https://facebook.com/grace', instagram: 'https://instagram.com/grace', youtube: '', x: 'http://x.com/insecure', tiktok: 'javascript:alert(1)' },
    apps: { ios: 'https://apps.apple.com/app/1', android: '' }, powered_by: true,
  });
  for (const variant of ['columns', 'centred', 'big', 'minimal']) {
    const out = renderFooter({ general: full, look: { footer: variant, footer_tone: 'dark' }, menu: MENU, name: 'Grace Church' }, { base: '/site-preview', year: 2031 });
    assert.match(out, new RegExp(`class="site-ft scheme-dark ft-${variant}"`));
    assert.match(out, /href="tel:5550102030"/); assert.match(out, /href="mailto:office@church\.org"/); assert.match(out, /Tue to Fri, 9 to 4/);
    assert.match(out, /<a href="https:\/\/facebook\.com\/grace" target="_blank" rel="noopener">Facebook<span class="sr-only"> \(opens in a new tab\)<\/span><\/a>/);
    assert.match(out, /Instagram/); assert.ok(!/YouTube|http:\/\/x\.com|insecure|TikTok|javascript:/.test(out), 'empty, http and script links are dropped');
    assert.match(out, /Apple App Store/); assert.ok(!/Google Play/.test(out));
    assert.match(out, /© 2031 Grace Church/); assert.match(out, /Powered by Steeple/);
    assert.match(out, /href="\/site-preview\/about\/leaders"/, 'folder pages are listed in the footer');
    assert.equal(variant === 'big', out.includes('ft-sign'));
    assert.equal(variant === 'big' || variant === 'minimal', !out.includes('ft-about'), 'the big sign-off already says the name, so it has no logo column');
    assert.ok(clean(out) && !/<script/.test(out));
  }
  const off = renderFooter({ general: GEN({ powered_by: false }), look: {}, menu: null, name: 'G' }, {});
  assert.ok(!/Powered by|Contact us|Follow us|Get our app|<h2 class="ft-h">Pages/.test(off), 'nothing filled in: just the name and the small print');
  assert.match(off, /<p class="ft-small">© G<\/p>/);
  assert.match(renderFooter({ general: GEN(), look: { footer: 'columns' }, name: 'G' }, { year: 1 }), /<p class="ft-small">© G<\/p>/, 'a silly year is left out');
  assert.match(renderFooter({ general: GEN(), look: {}, name: 'G' }, { year: 2031 }), /© 2031 G/);
  assert.match(renderFooter({ general: GEN(), look: {}, name: 'G' }, { inert: true }), /<footer[^>]* inert>/);
  assert.match(renderFooter({ general: GEN(), look: { footer: 'x', footer_tone: 'y' }, name: 'G' }, {}), /class="site-ft scheme-dark ft-columns"/, 'unknown footer choices fall back');
});

test('footer: an email that would add a recipient, a subject or a body is not made a link', () => {
  for (const e of ['a?bcc=x@example.com', 'a#b@example.com', 'a&cc=b@example.com', 'a=b@example.com', 'a%40b@example.com', 'a/b@example.com']) {
    assert.equal(EMAIL.test(e), false, e);
    assert.ok(!/mailto:/.test(renderFooter({ general: GEN({ contact: { email: e } }), look: {}, name: 'G' }, {})), e);
  }
  assert.match(renderFooter({ general: GEN({ contact: { email: 'office+news@church.org' } }), look: {}, name: 'G' }, {}), /mailto:office\+news@church\.org/);
});

test('footer: hostile contact and social values are escaped or refused (the settings checks are repeated on the way out)', () => {
  const evil = '<script>alert(1)</script>';
  const out = renderFooter({ general: GEN({
    contact: { phone: `555${evil}`, email: `a@b.org${evil}`, hours: `${evil} & "x"` },
    social: { facebook: `https://x.org/"><script>alert(1)</script>`, instagram: 'https://user:pw@x.org/', youtube: 'https://ok.example/a b', vimeo: 'https://ok.example/ok?a=1&b=2' },
    apps: { ios: 'http://apps.apple.com/x', android: '//play.google.com/x' },
  }), look: {}, menu: { home: null, items: [{ label: evil, href: '/p' }] }, name: evil }, {});
  assert.ok(!out.includes('<script'), out);
  assert.ok(!/tel:|mailto:/.test(out), 'a phone or email that doesn’t pass the checks is not made a link');
  assert.match(out, /&lt;script&gt;alert\(1\)&lt;\/script&gt; &amp; &quot;x&quot;/, 'office hours are shown as words');
  assert.ok(!/user:pw|a b|http:\/\/apps|\/\/play\./.test(out));
  assert.match(out, /href="https:\/\/ok\.example\/ok\?a=1&amp;b=2"/);
  assert.equal((out.match(/target="_blank"/g) || []).length, 1 + 0, 'only the one good link');
});

test('header and footer: every class they draw has a rule in the site stylesheet', () => {
  const css = read('public/site/site.css');
  const classes = new Set();
  const g = GEN({ logo: 'l1', contact: { phone: '555 0100', email: 'a@b.org', hours: 'x' }, social: { facebook: 'https://f.org/x' }, apps: { ios: 'https://a.org/x' } });
  const assets = { l1: { width: 2, height: 1, small: false, rev: 1, token: '' } };
  for (const header of ['classic', 'centred', 'minimal']) for (const sticky of [true, false]) for (const c of renderHeader({ general: g, look: { header, sticky }, menu: MENU, name: 'N', assets }).matchAll(/class="([^"]+)"/g)) c[1].split(' ').forEach((x) => classes.add(x));
  for (const footer of ['columns', 'centred', 'big', 'minimal']) for (const c of renderFooter({ general: g, look: { footer }, menu: MENU, name: 'N', assets }, { year: 2031 }).matchAll(/class="([^"]+)"/g)) c[1].split(' ').forEach((x) => classes.add(x));
  // These name a variant or a place and have nothing of their own to style (the variants' differences are in the rules for the others).
  const NO_RULE = new Set(['hd-classic', 'hd-minimal', 'ft-columns', 'ft-big', 'ft-about']);
  const missing = [...classes].filter((c) => !c.startsWith('scheme-') && !NO_RULE.has(c) && !css.includes(`.${c}`) && c !== 'sr-only');
  assert.deepEqual(missing, []);
  assert.ok(css.includes('.sr-only'));
});

// ---------------------------------------------------------------- the API and the routes

let server, base, db, upDir;
const cookies = {};
before(async () => {
  db = openDb(':memory:');
  upDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mb-sitetheme-'));
  server = createApp({ db, uploadDir: upDir }).listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  db.exec(`INSERT INTO campuses (id, name, short_name, timezone, sort) VALUES (1, 'North Campus', 'North', 'America/Chicago', 1);
    INSERT INTO settings (key, value) VALUES ('church_name', '"Grace <b>Church</b>"'), ('brand_color', '"#2b7a4b"');`);
  db.exec("INSERT INTO site_assets (name, width, height, bytes, ext, title, uploaded_by) VALUES ('logo1', 400, 100, 9, 'png', 'Logo', NULL)");
  for (const [key, role, campuses, flag] of [['admin', 'admin', null, 0], ['north', 'admin', '[1]', 0], ['staff', 'staff', null, 0], ['vol', 'volunteer', null, 0], ['volFlag', 'volunteer', null, 1]]) {
    const id = Number(db.prepare('INSERT INTO users (email, role, campus_ids, site_editor) VALUES (?, ?, ?, ?)').run(`${key}@mb.org`, role, campuses, flag).lastInsertRowid);
    startSession(db, { secure: false }, { setHeader: (_k, v) => { cookies[key] = v.split(';')[0]; } }, id);
  }
});
after(() => { server.close(); fs.rmSync(upDir, { recursive: true, force: true }); });
async function api(who, method, url, body, headers = {}) {
  const res = await fetch(base + '/api' + url, { method, headers: { 'content-type': 'application/json', 'x-mb': '1', ...(cookies[who] ? { cookie: cookies[who] } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, data: res.headers.get('content-type')?.includes('json') ? await res.json() : await res.text() };
}
const raw = (who, url, headers = {}) => fetch(base + url, { headers: { ...(cookies[who] ? { cookie: cookies[who] } : {}), ...headers }, redirect: 'manual' });
const audits = () => db.prepare("SELECT user_id, detail FROM audit_log WHERE action = 'site.theme' ORDER BY id").all().map((a) => ({ ...a, d: JSON.parse(a.detail) }));
const stored = () => db.prepare("SELECT value FROM settings WHERE key = 'site_theme'").get();
const theme = async () => (await api('admin', 'GET', '/site/theme')).data;

test('theme API: guards (401, 403, admins and the switch allowed, x-mb needed on every write)', async () => {
  const calls = [['GET', '/site/theme'], ['PUT', '/site/theme', { rev: 0, look: { shape: 'round' } }], ['POST', '/site/theme/use', { rev: 0, preset: 'signal' }], ['POST', '/site/theme/mine', { rev: 0, name: 'X' }],
    ['PATCH', '/site/theme/mine/mabcdefg', { rev: 0, name: 'X' }], ['POST', '/site/theme/mine/mabcdefg/duplicate', { rev: 0 }], ['DELETE', '/site/theme/mine/mabcdefg', { rev: 0 }]];
  for (const [m, u, b] of calls) {
    assert.equal((await api(null, m, u, b)).status, 401, `${m} ${u} signed out`);
    for (const who of ['staff', 'vol', 'north']) assert.equal((await api(who, m, u, b)).status, 403, `${m} ${u} as ${who}`);
    if (m !== 'GET') {
      const res = await fetch(`${base}/api${u}`, { method: m, headers: { 'content-type': 'application/json', cookie: cookies.admin }, body: JSON.stringify(b) });
      assert.equal(res.status, 403, `${m} ${u} without x-mb`);
    }
  }
  assert.equal((await api('admin', 'GET', '/site/theme')).status, 200);
  assert.equal((await api('volFlag', 'GET', '/site/theme')).status, 200);
  assert.equal(stored(), undefined, 'nothing was written by refused calls');
});

test('theme API: starts as the first starter theme following the church colour; the stylesheet address is signed', async () => {
  const t = await theme();
  assert.equal(t.rev, 0); assert.deepEqual(t.active, presetLook('daybreak')); assert.equal(t.active.brand, ''); assert.equal(t.church_brand, '#2b7a4b');
  assert.deepEqual(t.mine, []); assert.equal(t.mine_id, null); assert.deepEqual(t.starters.map((s) => s.id), PRESET_ORDER);
  assert.match(t.css, /^\/site\/theme\.css\?v=0&t=\d{9,12}-[0-9a-f]{32}$/);
  assert.deepEqual(t.limits, LIMITS);
  assert.ok(Array.isArray(t.notes));
});

test('theme API: a change saves only what was sent, bumps the version, audits the fields, and a stale version is refused with the newer one', async () => {
  const r = await api('admin', 'PUT', '/site/theme', { rev: 0, look: { shape: 'soft', btn: 'underline', brand: '#7A3E9D', head: 'lora', body: 'inter' } });
  assert.equal(r.status, 200); assert.equal(r.data.rev, 1);
  assert.deepEqual([r.data.active.shape, r.data.active.btn, r.data.active.brand, r.data.active.head, r.data.active.density], ['soft', 'underline', '#7a3e9d', 'lora', 'roomy']);
  assert.match(r.data.css, /v=1&/);
  const a = audits().at(-1); assert.equal(a.d.action, 'change'); assert.equal(a.d.changed.shape.to, 'soft'); assert.equal(a.d.changed.brand.to, '#7a3e9d'); assert.equal(a.d.changed.density, undefined);
  assert.ok(a.user_id);
  // No change, no audit entry.
  const n = audits().length;
  assert.equal((await api('admin', 'PUT', '/site/theme', { rev: 1, look: { shape: 'soft' } })).status, 200);
  assert.equal(audits().length, n); assert.equal((await theme()).rev, 2, 'the version still moves so nobody saves from a stale copy');
  // Stale.
  const stale = await api('admin', 'PUT', '/site/theme', { rev: 0, look: { shape: 'square' } });
  assert.equal(stale.status, 409); assert.match(stale.data.error, /Someone else changed the theme/); assert.equal(stale.data.rev, 2); assert.equal(stale.data.active.shape, 'soft');
  assert.equal((await theme()).active.shape, 'soft', 'the stale change was not applied');
  // The church can follow its own colour again.
  assert.equal((await api('admin', 'PUT', '/site/theme', { rev: 2, look: { brand: '' } })).data.active.brand, '');
});

test('theme API: refused values say why and change nothing; junk shapes change nothing', async () => {
  const snap = async () => { const { css, ...rest } = await theme(); return JSON.stringify(rest); }; // (the stylesheet address carries a clock-based signature)
  const before = await snap();
  const cases = [
    [{ brand: 'red' }, /#135fd1/], [{ brand: '#fff;}</style>' }, /#135fd1/], [{ shape: 'wavy' }, /Square, Soft or Round/], [{ btn: 'neon' }, /button styles/], [{ head: 'comic-sans' }, /headings/],
    [{ body: 'dm-serif-display' }, /body text/], [{ preset: 'nope' }, /starter themes/], [{ sticky: 'yes' }, /on or off/], [{ motion: 'wild' }, /Off, Calm or Lively/], [{ footer_tone: 'red' }, /footer colours/],
  ];
  for (const [look, say] of cases) {
    const r = await api('admin', 'PUT', '/site/theme', { rev: (await theme()).rev, look });
    assert.equal(r.status, 400, JSON.stringify(look)); assert.match(r.data.error, say); assert.ok(r.data.errors && Object.keys(r.data.errors).length === 1);
  }
  for (const body of [{}, { rev: 'x', look: {} }, { rev: (await theme()).rev }, { rev: (await theme()).rev, look: 'x' }, { rev: (await theme()).rev, look: [] }, { rev: (await theme()).rev, look: null }]) {
    assert.equal((await api('admin', 'PUT', '/site/theme', body)).status, 400, JSON.stringify(body));
  }
  assert.equal(await snap(), before, 'nothing changed');
  // Unknown keys are ignored, never stored.
  const r = await api('admin', 'PUT', '/site/theme', { rev: (await theme()).rev, look: { evil: '<script>', css: 'body{display:none}', __proto__: { shape: 'x' } } });
  assert.equal(r.status, 200); assert.ok(!JSON.stringify(stored()).includes('script') && !JSON.stringify(stored()).includes('display'));
});

test('theme API: “Use this theme” switches the starter theme, keeps the church’s own colour, and refuses anything else', async () => {
  let t = await theme();
  t = (await api('admin', 'PUT', '/site/theme', { rev: t.rev, look: { brand: '#112233', shape: 'round' } })).data;
  const used = await api('admin', 'POST', '/site/theme/use', { rev: t.rev, preset: 'signal' });
  assert.equal(used.status, 200); assert.equal(used.data.active.preset, 'signal'); assert.equal(used.data.active.brand, '#112233', 'the church colour stays');
  assert.deepEqual({ ...used.data.active, brand: '' }, presetLook('signal'), 'everything else is the starter theme’s own look');
  assert.equal(used.data.mine_id, null);
  assert.deepEqual(audits().at(-1).d, { action: 'use', rev: used.data.rev, theme: 'Signal', mine: null });
  for (const body of [{ preset: 'nope' }, { preset: '__proto__' }, { preset: 'constructor' }, { mine: 'mabcdefg' }, { mine: '../x' }, {}, { preset: 5 }]) assert.equal((await api('admin', 'POST', '/site/theme/use', { rev: used.data.rev, ...body })).status, 400, JSON.stringify(body));
  assert.equal((await api('admin', 'POST', '/site/theme/use', { rev: used.data.rev - 1, preset: 'hearth' })).status, 409);
  assert.equal((await theme()).active.preset, 'signal');
});

test('theme API: “Make my own” saves a named copy that is then edited; rename, duplicate, delete and the limit', async () => {
  let t = await theme();
  for (const bad of ['', '   ', 'x'.repeat(LIMITS.name + 1), 5, null]) assert.equal((await api('admin', 'POST', '/site/theme/mine', { rev: t.rev, name: bad })).status, 400, String(bad));
  const made = await api('admin', 'POST', '/site/theme/mine', { rev: t.rev, name: '  Easter <b>look</b>  ' });
  assert.equal(made.status, 200); t = made.data;
  assert.equal(t.mine.length, 1); assert.equal(t.mine[0].name, 'Easter <b>look</b>', 'stored as typed (it is escaped wherever it is drawn)'); assert.equal(t.mine_id, t.mine[0].id); assert.match(t.mine[0].id, /^m[a-z0-9]{7}$/);
  assert.deepEqual(t.mine[0].look, t.active); assert.deepEqual(audits().at(-1).d.action, 'make');
  const id = t.mine[0].id;
  // Editing the look in use edits the saved theme it came from.
  t = (await api('admin', 'PUT', '/site/theme', { rev: t.rev, look: { shape: 'square', accent2: '#ff0000' } })).data;
  assert.equal(t.mine[0].look.shape, 'square'); assert.equal(t.mine[0].look.accent2, '#ff0000');
  // Using a starter theme leaves the saved one alone; later changes don't touch it.
  t = (await api('admin', 'POST', '/site/theme/use', { rev: t.rev, preset: 'chapel' })).data;
  assert.equal(t.mine_id, null);
  t = (await api('admin', 'PUT', '/site/theme', { rev: t.rev, look: { shape: 'round' } })).data;
  assert.equal(t.mine[0].look.shape, 'square', 'the saved theme did not change');
  // Use the saved one.
  t = (await api('admin', 'POST', '/site/theme/use', { rev: t.rev, mine: id })).data;
  assert.equal(t.mine_id, id); assert.equal(t.active.shape, 'square'); assert.equal(t.active.accent2, '#ff0000');
  // Rename.
  assert.equal((await api('admin', 'PATCH', `/site/theme/mine/${id}`, { rev: t.rev, name: '' })).status, 400);
  t = (await api('admin', 'PATCH', `/site/theme/mine/${id}`, { rev: t.rev, name: 'Spring' })).data; assert.equal(t.mine[0].name, 'Spring');
  assert.deepEqual([audits().at(-1).d.action, audits().at(-1).d.from, audits().at(-1).d.to], ['rename', 'Easter <b>look</b>', 'Spring']);
  assert.equal((await api('admin', 'PATCH', '/site/theme/mine/mzzzzzzz', { rev: t.rev, name: 'X' })).status, 404);
  // The one in use can't be deleted.
  const refuse = await api('admin', 'DELETE', `/site/theme/mine/${id}`, { rev: t.rev });
  assert.equal(refuse.status, 400); assert.match(refuse.data.error, /in use/); assert.equal((await theme()).mine.length, 1);
  // Duplicate, then delete the copy.
  t = (await api('admin', 'POST', `/site/theme/mine/${id}/duplicate`, { rev: t.rev })).data;
  assert.equal(t.mine.length, 2); assert.equal(t.mine[1].name, 'Spring copy'); assert.equal(t.mine_id, id, 'the one in use does not change'); assert.notEqual(t.mine[1].id, id);
  t = (await api('admin', 'DELETE', `/site/theme/mine/${t.mine[1].id}`, { rev: t.rev })).data;
  assert.equal(t.mine.length, 1); assert.equal(audits().at(-1).d.action, 'delete');
  assert.equal((await api('admin', 'DELETE', '/site/theme/mine/mzzzzzzz', { rev: t.rev })).status, 404);
  // The limit.
  while (t.mine.length < LIMITS.mine) t = (await api('admin', 'POST', `/site/theme/mine/${id}/duplicate`, { rev: t.rev })).data;
  const full = await api('admin', 'POST', '/site/theme/mine', { rev: t.rev, name: 'One too many' });
  assert.equal(full.status, 400); assert.match(full.data.error, new RegExp(`${LIMITS.mine} of your own themes`));
  assert.equal((await api('admin', 'POST', `/site/theme/mine/${id}/duplicate`, { rev: t.rev })).status, 400);
  // Tidy up for the tests that follow: switch away and clear the saved themes.
  t = (await api('admin', 'POST', '/site/theme/use', { rev: t.rev, preset: 'hearth' })).data;
  for (const m of t.mine) t = (await api('admin', 'DELETE', `/site/theme/mine/${m.id}`, { rev: t.rev })).data;
  assert.equal(t.mine.length, 0);
});

test('theme API: a hand-edited stored value can’t break the site (read back through the checks)', async () => {
  db.prepare("INSERT INTO settings (key, value) VALUES ('site_theme', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(JSON.stringify({
    v: 1, rev: 40, active: { preset: 'studio', shape: '<x>', brand: 'url(x)', head: 'nope' }, mine_id: 'mfake000', mine: [{ id: 'mgood123', name: ' Fine ', look: { preset: 'meadow', btn: '??' } }, { id: 'bad id', name: 'x', look: {} }, { id: 'mgood123', name: 'dupe', look: {} }, 'junk'],
  }));
  const t = await theme();
  assert.equal(t.rev, 40); assert.equal(t.active.preset, 'studio'); assert.equal(t.active.shape, 'square'); assert.equal(t.active.brand, ''); assert.equal(t.active.head, 'dm-serif-display');
  assert.equal(t.mine_id, null, 'a saved theme that doesn’t exist is not in use'); assert.deepEqual(t.mine.map((m) => [m.id, m.name, m.look.btn]), [['mgood123', 'Fine', 'pill']]);
  const css = await raw('admin', '/site/theme.css');
  assert.equal(css.status, 200); assert.ok(!/<|url\(x\)/.test(await css.text()));
  db.prepare("DELETE FROM settings WHERE key = 'site_theme'").run();
});

test('the stylesheet route: a signed-in website editor or this stylesheet’s own signed address; nothing else; named themes only', async () => {
  const t = await theme();
  const ok = await raw('admin', '/site/theme.css');
  assert.equal(ok.status, 200); assert.match(ok.headers.get('content-type'), /^text\/css/); assert.equal(ok.headers.get('x-content-type-options'), 'nosniff'); assert.match(ok.headers.get('cache-control'), /no-store/);
  const text = await ok.text();
  assert.match(text, /\.scheme-light \{ --c-bg: #ffffff;/); assert.match(text, new RegExp(`--c-primary: ${derive(presetLook('daybreak'), '#2b7a4b').brandFill}`), 'the church colour from Settings is used');
  assert.equal((await raw('volFlag', '/site/theme.css')).status, 200);
  assert.equal((await raw(null, '/site/theme.css')).status, 401);
  assert.equal((await raw('staff', '/site/theme.css')).status, 403);
  assert.equal((await raw('north', '/site/theme.css')).status, 403);
  // A signed address works without a cookie (the preview and the editor’s canvas have none).
  assert.equal((await raw(null, t.css)).status, 200);
  // …but only this stylesheet's, and only while it lasts.
  assert.equal((await raw(null, `/site/theme.css?t=${signFile(db, 'logo1')}`)).status, 401, 'a photo’s signature opens no stylesheet');
  // A photo that is named like the old stylesheet signature: a photo name can’t contain a colon, the stylesheet’s purpose does.
  db.exec("INSERT INTO site_assets (name, width, height, bytes, ext, title, uploaded_by) VALUES ('theme-css', 10, 10, 9, 'png', 'Named like it', NULL)");
  assert.equal((await raw(null, `/site/theme.css?t=${signFile(db, 'theme-css')}`)).status, 401, 'a photo-purpose signature for “theme-css” gets nothing');
  assert.ok(!/theme-css/.test(read('server/site/preview.js') + read('server/routes/site-theme.js')));
  assert.equal((await raw(null, `/site/theme.css?t=${signFile(db, 'css:theme', Date.now() - 7 * 3600 * 1000)}`)).status, 401, 'an old signature is refused');
  assert.equal((await raw(null, `/site/theme.css?t=${t.css.split('t=')[1].replace(/.$/, (c) => (c === '0' ? '1' : '0'))}`)).status, 401, 'a changed signature is refused');
  assert.equal((await raw('staff', t.css)).status, 200, 'the signature is the proof, whoever holds it');
  // A named theme is tried on; anything else is not a theme.
  const sig = await (await raw('admin', '/site/theme.css?use=signal')).text();
  assert.match(sig, /font-family: "Archivo"/); assert.match(sig, /\.scheme-light \{ --c-bg: #0e0f11;/);
  for (const bad of ['nope', '__proto__', 'constructor', 'mabcdefg', '<script>', '%00', 'signal%20']) assert.equal((await raw('admin', `/site/theme.css?use=${bad}`)).status, 404, bad);
  assert.equal((await raw('admin', '/site/theme.css?use=signal&use=hearth')).status, 200, 'repeated names are ignored, not mixed');
  assert.ok(!/Archivo/.test(await (await raw('admin', '/site/theme.css?use[x]=signal')).text()), 'only a plain name is read');
  // A trial needs the same proof.
  assert.equal((await raw(null, '/site/theme.css?use=signal')).status, 401);
});

test('the font route: open fonts, readable by a page with no origin, only that folder', async () => {
  const f = await raw(null, '/site/fonts/inter.woff2');
  assert.equal(f.status, 200); assert.equal(f.headers.get('access-control-allow-origin'), '*'); assert.match(f.headers.get('content-type'), /font\/woff2/); assert.match(f.headers.get('cache-control'), /max-age=/);
  assert.equal((await raw(null, '/site/fonts/archivo.woff2')).status, 200);
  assert.equal((await raw(null, '/site/fonts/OFL-archivo.txt')).status, 200, 'the licence travels with the font');
  assert.equal((await raw(null, '/site/fonts/missing.woff2')).status, 404);
  assert.ok([403, 404].includes((await raw(null, '/site/fonts/..%2Fsite.css')).status));
  assert.equal((await raw(null, '/site/fonts/')).status === 200, false, 'no directory listing');
});

// ---------------------------------------------------------------- the preview wears the theme

test('menu: Home first, then the pages and folders the church set; deleted pages and empty folders are left out', async () => {
  assert.ok([200, 201].includes((await api('admin', 'POST', '/site/starter')).status));
  const pages = (await api('admin', 'GET', '/site/pages')).data;
  const by = (slug) => pages.find((p) => p.slug === slug);
  const m0 = await api('admin', 'GET', '/site/menu');
  const items = [{ type: 'page', id: by('plan-your-visit').id }, { type: 'folder', label: 'About <us>', children: [by('about').id, by('contact').id] }, { type: 'folder', label: 'Soon empty', children: [by('give').id] }];
  assert.equal((await api('admin', 'PUT', '/site/menu', { rev: m0.data.rev, items })).status, 200);
  await api('admin', 'PATCH', `/site/pages/${by('contact').id}`, { nav: { label: 'Reach <us>' }, from: { title: by('contact').title, slug: 'contact', nav_label: '' } });
  let hm = headerMenu(db);
  assert.deepEqual(hm.home, { label: 'Home', href: '/' });
  assert.deepEqual(hm.items.map((i) => i.label), ['Plan your visit', 'About <us>', 'Soon empty']);
  assert.deepEqual(hm.items[1].children.map((c) => [c.label, c.href]), [['About', '/about'], ['Reach <us>', '/contact']], 'a menu name wins over the title');
  await api('admin', 'DELETE', `/site/pages/${by('give').id}`);
  hm = headerMenu(db);
  assert.deepEqual(hm.items.map((i) => i.label), ['Plan your visit', 'About <us>'], 'a folder with no pages left is not drawn');
});

test('the preview: wears the theme, draws the header and footer around the page, keeps its strict policy, and escapes everything', async () => {
  await api('admin', 'PUT', '/site/settings', { rev: 0, general: { name: 'Grace <i>Church</i>', logo: 'logo1', contact: { phone: '555 0100', email: 'hi@grace.org', hours: 'Sundays <b>10</b>' }, social: { facebook: 'https://facebook.com/grace' }, apps: { ios: 'https://apps.apple.com/app/1' } } });
  const t = await theme();
  const res = await raw('admin', '/site-preview/about');
  const page = await res.text();
  assert.equal(res.status, 200);
  const csp = res.headers.get('content-security-policy');
  assert.match(csp, /style-src 'self'/); assert.ok(!/unsafe-inline|script-src/.test(csp), 'still no inline styles and no scripts on the plain preview');
  assert.ok(page.indexOf('/site/site.css') < page.indexOf('/site/theme.css'), 'the theme is linked after the base stylesheet so it wins');
  assert.match(page, new RegExp(`<link rel="stylesheet" href="/site/theme\\.css\\?v=${t.rev}&amp;t=\\d{9,12}-[0-9a-f]{32}">`));
  assert.ok(page.indexOf('<header class="site-hd') < page.indexOf('<main id="main">') && page.indexOf('</main>') < page.indexOf('<footer class="site-ft'));
  assert.match(page, /<img class="hd-logo" src="\/uploads\/site\/logo1-1920\?v=\d+&amp;t=\d{9,12}-[0-9a-f]{32}"[^>]* alt="Grace &lt;i&gt;Church&lt;\/i&gt;">/, 'the editor’s own signed logo address');
  assert.ok(!page.includes('<i>Church</i>'));
  assert.match(page, /<a href="\/site-preview\/about" aria-current="page">About<\/a>/);
  assert.match(page, /href="tel:5550100"/); assert.match(page, /mailto:hi@grace\.org/); assert.match(page, /Sundays &lt;b&gt;10&lt;\/b&gt;/); assert.match(page, /Facebook/); assert.ok(!/insecure\.example/.test(page));
  assert.match(page, /Apple App Store/); assert.match(page, /Powered by Steeple/);
  assert.ok(!/<style|<script/.test(page) && clean(page), 'no inline style, no script, no handler');
  // Hostile page and menu names are escaped in the header, the footer and the title.
  const hid = (await api('admin', 'POST', '/site/pages', { title: '<img src=x onerror=alert(1)>', slug: 'evil', template: 'blank' }));
  assert.ok([200, 201].includes(hid.status), JSON.stringify(hid.data));
  const m = await api('admin', 'GET', '/site/menu');
  await api('admin', 'PUT', '/site/menu', { rev: m.data.rev, items: [...m.data.items, { type: 'page', id: hid.data.id }] });
  const evil = await (await raw('admin', '/site-preview/evil')).text();
  assert.ok(!/<img src=x/.test(evil) && /&lt;img src=x onerror=alert\(1\)&gt;/.test(evil));
});

test('the preview: the editor’s canvas gets an inert header and footer; a theme can be tried on by name; the plain notes carry none', async () => {
  const edit = await (await raw('admin', '/site-preview/about?edit=1')).text();
  assert.match(edit, /<header class="site-hd[^"]*" inert>/); assert.match(edit, /<footer class="site-ft[^"]*" inert>/);
  assert.match(edit, /<script src="\/js\/site\/edit\.js">/);
  const embed = await (await raw('admin', '/site-preview/about?embed=1')).text();
  assert.match(embed, /<header[^>]* inert>/, 'the small pictures are inert too');
  const plain = await (await raw('admin', '/site-preview/about')).text();
  assert.ok(!/<header[^>]* inert>/.test(plain), 'the real preview’s links work');
  // Trying one on: the stylesheet address and the header choices follow the named theme.
  const tried = await (await raw('admin', '/site-preview/?embed=1&theme=signal')).text();
  assert.match(tried, /theme\.css\?v=\d+&amp;use=signal&amp;t=/); assert.match(tried, /ft-minimal/); assert.ok(!/ft-columns/.test(tried));
  const usual = await (await raw('admin', '/site-preview/?embed=1')).text();
  assert.ok(!/use=/.test(usual) && !/ft-minimal/.test(usual));
  for (const bad of ['nope', '%3Cscript%3E', '__proto__', 'mabcdefg']) { const p = await (await raw('admin', `/site-preview/?embed=1&theme=${bad}`)).text(); assert.ok(!/use=/.test(p) && !/<script/.test(p), bad); }
  // No page, no access: plain words and no site furniture.
  assert.ok(!/site-hd|site-ft/.test(await (await raw('admin', '/site-preview/nothing-here')).text()));
  for (const who of [null, 'staff']) { const r = await raw(who, '/site-preview/about'); const body = await r.text(); assert.ok(r.status === 401 || r.status === 403); assert.ok(!/site-hd|site-ft|theme\.css|Grace/.test(body)); }
});

test('the preview follows the theme in use: the header and footer choices and the colour change when the theme does', async () => {
  let t = await theme();
  t = (await api('admin', 'POST', '/site/theme/use', { rev: t.rev, preset: 'chapel' })).data;
  let page = await (await raw('admin', '/site-preview/about')).text();
  assert.match(page, /hd-centred/); assert.match(page, /ft-centred/);
  t = (await api('admin', 'PUT', '/site/theme', { rev: t.rev, look: { header: 'minimal', sticky: true, footer: 'big', footer_tone: 'brand' } })).data;
  page = await (await raw('admin', '/site-preview/about')).text();
  assert.match(page, /hd-minimal hd-sticky/); assert.match(page, /scheme-brand ft-big/); assert.match(page, new RegExp(`theme\\.css\\?v=${t.rev}&amp;`));
});

test('the public rule: nothing the theme draws needs a signed photo address (the header takes the same asset map with no tokens)', () => {
  const unsigned = assetMap(db, [], ['logo1'], { sign: false });
  assert.equal(unsigned.logo1.token, '');
  const out = renderHeader({ general: GEN({ logo: 'logo1' }), look: {}, menu: null, name: 'G', assets: unsigned }, {}) + renderFooter({ general: GEN({ logo: 'logo1' }), look: {}, name: 'G', assets: unsigned }, {});
  assert.ok(!/[?&]t=/.test(out));
  assert.match(assetMap(db, [], ['logo1'])['logo1'].token, /^\d{9,12}-[0-9a-f]{32}$/, 'the editor’s map is signed');
});

test('the editor frame protocol is untouched: the canvas script and its message types did not change for the theme', () => {
  const edit = read('public/js/site/edit.js');
  assert.ok(!/theme|stylesheet/i.test(edit), 'edit.js knows nothing about themes');
  const ed = read('public/js/website/editor.js');
  const types = [...ed.matchAll(/m\.type === '([a-z-]+)'/g)].map((m) => m[1]);
  assert.deepEqual([...new Set(types)].sort(), ['edit', 'key', 'ptr', 'ready', 'rects', 'select', 'text'], 'the frame-to-editor messages are exactly the ones R5 shipped');
  assert.ok(!types.includes('theme'), 'no theme message from the frame');
  assert.ok(!/send\(\{ type: 'theme/.test(ed), 'no theme message to the frame: the page is loaded again instead');
});

test('the Theme tab: five drawers named in the rail, a drawer each, and one undo step per choice', async () => {
  const { RAIL } = await import('../public/js/website/shell.js');
  const { THEME_DRAWERS, createThemeTab } = await import('../public/js/website/theme-tab.js');
  assert.deepEqual(RAIL.theme.map((b) => b.drawer), Object.keys(THEME_DRAWERS));
  assert.equal(typeof createThemeTab, 'function');
  const src = read('public/js/website/theme-tab.js');
  assert.ok(!/innerHTML|insertAdjacentHTML/.test(src), 'drawn only through the html template');
  assert.match(src, /past\.push\(was\)/); assert.match(src, /future = \[\]/);
  const screen = read('public/js/website/theme.js');
  assert.match(screen, /sandbox=""/); assert.ok(!/allow-same-origin|allow-scripts/.test(screen), 'the pictures can run nothing');
  assert.ok(!/innerHTML/.test(screen));
});
