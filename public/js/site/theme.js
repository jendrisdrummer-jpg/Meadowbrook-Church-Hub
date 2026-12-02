// The website's theme (R8): the seven starter looks, the free fonts, the checks that keep every colour readable, and the
// stylesheet a theme becomes. Pure data and functions (no DOM, no clock, no church-specific values), shared by the server
// (which checks every save and writes the CSS) and the browser (which explains what it did, in plain words, as you choose).
//
// A "look" is what a church chooses: a starter theme plus its own changes. Colours for text and backgrounds belong to the
// starter theme (a church can't pick a free colour for words); the church brings one brand colour and, if it likes, a second
// colour for small decoration. Everything the church colour touches is moved to the nearest shade that passes (4.5 to 1 for
// words and buttons), so a published page can't fail on contrast. See docs/plans/website/design.md section 4.
import { contrast, hexToHsl, hslToHex, luminance } from '../contrast.js';

const HEX = /^#[0-9a-f]{6}$/i;
export const isHex = (v) => typeof v === 'string' && HEX.test(v);
const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const toHex = (c) => `#${c.map((v) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, '0')).join('')}`;
export const mix = (a, b, t) => { const x = rgb(a); const y = rgb(b); return toHex(x.map((v, i) => v * (1 - t) + y[i] * t)); };
const lower = (h) => h.toLowerCase();

// ---------------------------------------------------------------- fonts (SIL Open Font License, served from this site, latin subset)
const SANS = 'ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';
const SERIF = 'ui-serif, Georgia, "Times New Roman", serif';
// weight: what the file covers (for @font-face); hw: the weight headings are drawn in.
export const FONTS = {
  inter: { label: 'Inter', file: 'inter', weight: '400 700', hw: 700, stack: SANS, roles: ['head', 'body'], note: 'Clean and neutral' },
  fraunces: { label: 'Fraunces', file: 'fraunces', weight: '400 600', hw: 500, stack: SERIF, roles: ['head'], note: 'Soft, warm serif' },
  'plus-jakarta-sans': { label: 'Plus Jakarta Sans', file: 'plus-jakarta-sans', weight: '400 800', hw: 700, stack: SANS, roles: ['head', 'body'], note: 'Modern and friendly' },
  manrope: { label: 'Manrope', file: 'manrope', weight: '400 800', hw: 700, stack: SANS, roles: ['head', 'body'], note: 'Modern, even and calm' },
  'dm-sans': { label: 'DM Sans', file: 'dm-sans', weight: '400 700', hw: 700, stack: SANS, roles: ['body'], note: 'Round and easy to read' },
  'dm-serif-display': { label: 'DM Serif Display', file: 'dm-serif-display', weight: '400', hw: 400, stack: SERIF, roles: ['head'], note: 'A showy serif for big headings' },
  'source-sans-3': { label: 'Source Sans 3', file: 'source-sans-3', weight: '400 700', hw: 700, stack: SANS, roles: ['body'], note: 'A plain, humane sans' },
  'eb-garamond': { label: 'EB Garamond', file: 'eb-garamond', weight: '400 700', hw: 500, stack: SERIF, roles: ['head', 'body'], note: 'Classic and timeless' },
  lora: { label: 'Lora', file: 'lora', weight: '400 700', hw: 600, stack: SERIF, roles: ['head', 'body'], note: 'A warm book serif' },
  nunito: { label: 'Nunito', file: 'nunito', weight: '400 900', hw: 800, stack: SANS, roles: ['head'], note: 'Rounded and soft' },
  'nunito-sans': { label: 'Nunito Sans', file: 'nunito-sans', weight: '400 800', hw: 800, stack: SANS, roles: ['body'], note: 'Gentle and clear' },
  archivo: { label: 'Archivo', file: 'archivo', weight: '400 800', hw: 800, stack: SANS, roles: ['head'], note: 'Strong and bold' },
};
export const fontsFor = (role) => Object.entries(FONTS).filter(([, f]) => f.roles.includes(role)).map(([id, f]) => ({ id, ...f }));
// Pairs worth trying first (a starter theme's own pair, then a few more that work).
export const FONT_PAIRS = [
  ['plus-jakarta-sans', 'inter'], ['fraunces', 'inter'], ['eb-garamond', 'source-sans-3'], ['archivo', 'inter'], ['nunito', 'nunito-sans'],
  ['dm-serif-display', 'dm-sans'], ['lora', 'source-sans-3'], ['manrope', 'manrope'], ['lora', 'inter'], ['inter', 'inter'],
];

// ---------------------------------------------------------------- the choices
export const SHAPES = { square: 'Square', soft: 'Soft', round: 'Round' };
export const BUTTONS = { solid: 'Solid', pill: 'Pill', outline: 'Outline', underline: 'Underline', block: 'Block' };
export const DENSITIES = { compact: 'Compact', normal: 'Normal', roomy: 'Roomy' };
export const SCALES = { calm: 'Calm', standard: 'Standard', bold: 'Bold' };
export const SIZES = { standard: 'Standard', large: 'Larger' };
export const HEADERS = { classic: 'Classic', centred: 'Centred', minimal: 'Minimal' };
export const FOOTERS = { columns: 'Columns', centred: 'Centred', big: 'Big sign-off', minimal: 'Minimal' };
export const FOOTER_TONES = { dark: 'Dark', brand: 'Brand colour', alt: 'Soft', light: 'Page colour' };
export const MOTIONS = { off: 'Off', calm: 'Calm', lively: 'Lively' };
const RATIO = { calm: 1.2, standard: 1.25, bold: 1.333 };
const DENS = { compact: 0.75, normal: 1, roomy: 1.35 };
const DUR = { off: '0ms', calm: '160ms', lively: '240ms' };
const ZOOM = { off: '1', calm: '1.02', lively: '1.05' };
export const LIMITS = { mine: 12, name: 40 };

// ---------------------------------------------------------------- the seven starter themes
// Neutrals are fixed per theme and were checked with contrast.js (design.md 4.9 and 9.4): text on page 14 to 20, quiet words
// 6 or better, borders 3 or better. `brand` is only a sample (a church's own colour replaces it). `header` "over the photo"
// and "split" come with the hero treatments (R9); the closest header that exists today is used. `band` is how the brand-colour
// sections are filled: the full colour (fill; fill-light has off-white buttons), a deep shade of it (deep) or a stronger tint (soft), so the
// seven themes don't all show the same bright block.
export const PRESETS = {
  daybreak: {
    name: 'Daybreak', tagline: 'Bright and modern. Clean white space and confident type.',
    bg: '#ffffff', alt: '#f3f5f8', text: '#111418', muted: '#535b67', line: '#7d8592', inv: { bg: '#0f1720', text: '#f5f7fa', muted: '#b3bcc9' }, brand: '#1f5fd6',
    band: 'fill',
    look: { head: 'plus-jakarta-sans', body: 'inter', caps: false, scale: 'bold', shape: 'round', btn: 'pill', density: 'roomy', header: 'classic', sticky: true, footer: 'columns', footer_tone: 'dark', motion: 'calm', accent2: '' },
  },
  hearth: {
    name: 'Hearth', tagline: 'Warm and editorial. Ivory pages and a soft serif.',
    bg: '#f7f1e8', alt: '#efe5d6', text: '#241d16', muted: '#5c5145', line: '#8d7f6c', inv: { bg: '#2a221b', text: '#f6efe4', muted: '#cbbfae' }, brand: '#9a4426',
    band: 'deep',
    look: { head: 'fraunces', body: 'inter', caps: false, scale: 'standard', shape: 'soft', btn: 'solid', density: 'normal', header: 'classic', sticky: false, footer: 'big', footer_tone: 'dark', motion: 'calm', accent2: '' },
  },
  chapel: {
    name: 'Chapel', tagline: 'Classic and timeless. A traditional serif, navy and stone.',
    bg: '#fbfaf7', alt: '#edf0f4', text: '#1b2230', muted: '#4e5767', line: '#7f8796', inv: { bg: '#15213a', text: '#f3f1ea', muted: '#b8c0d0' }, brand: '#1d3a6e',
    band: 'deep',
    look: { head: 'eb-garamond', body: 'source-sans-3', caps: false, scale: 'standard', shape: 'square', btn: 'outline', density: 'normal', header: 'centred', sticky: false, footer: 'centred', footer_tone: 'dark', motion: 'calm', accent2: '#a8842c' },
  },
  signal: {
    name: 'Signal', tagline: 'Bold and dark. Big capital headings and a vivid colour.',
    bg: '#0e0f11', alt: '#1b1d21', text: '#f4f4f2', muted: '#a7abb2', line: '#6c717a', inv: { bg: '#f4f4f2', text: '#0e0f11', muted: '#4d5058' }, brand: '#ff6a3d',
    band: 'fill',
    look: { head: 'archivo', body: 'inter', caps: true, scale: 'bold', shape: 'square', btn: 'block', density: 'compact', header: 'classic', sticky: false, footer: 'minimal', footer_tone: 'alt', motion: 'calm', accent2: '' },
  },
  meadow: {
    name: 'Meadow', tagline: 'Soft and friendly. Rounded type and pale green tints.',
    bg: '#fbfdf9', alt: '#e8f2e4', text: '#1c2a20', muted: '#4a5a4e', line: '#7a8a7d', inv: { bg: '#1f3d2b', text: '#f2f8ef', muted: '#bcd3c1' }, brand: '#2b7a4b',
    band: 'soft',
    look: { head: 'nunito', body: 'nunito-sans', caps: false, scale: 'calm', shape: 'round', btn: 'pill', density: 'roomy', header: 'classic', sticky: true, footer: 'columns', footer_tone: 'dark', motion: 'calm', accent2: '' },
  },
  studio: {
    name: 'Studio', tagline: 'Minimal and photo-led. Black, white and one colour.',
    bg: '#ffffff', alt: '#f1f0ed', text: '#0a0a0a', muted: '#555452', line: '#8a8986', inv: { bg: '#0a0a0a', text: '#fafafa', muted: '#b0afab' }, brand: '#b23a12',
    band: 'deep',
    look: { head: 'dm-serif-display', body: 'dm-sans', caps: false, scale: 'bold', shape: 'square', btn: 'underline', density: 'roomy', header: 'classic', sticky: false, footer: 'minimal', footer_tone: 'dark', motion: 'calm', accent2: '' },
  },
  signature: {
    name: 'Signature', tagline: 'Bold, dark and lively. Made for movement and big photos.',
    bg: '#0b0b0c', alt: '#161618', text: '#f5f3ef', muted: '#a9a6a0', line: '#6f6c67', inv: { bg: '#f5f3ef', text: '#0b0b0c', muted: '#55524d' }, brand: '#d7f25a',
    band: 'fill-light',
    look: { head: 'archivo', body: 'inter', caps: true, scale: 'bold', shape: 'soft', btn: 'pill', density: 'roomy', header: 'classic', sticky: true, footer: 'big', footer_tone: 'alt', motion: 'lively', accent2: '' },
  },
};
export const PRESET_ORDER = ['daybreak', 'hearth', 'chapel', 'signal', 'meadow', 'studio', 'signature'];
export const DEFAULT_PRESET = 'daybreak';
export const FALLBACK_BRAND = '#135fd1';

// A starter theme's own look. `brand` '' means "use the church's colour from Settings, Church".
export const presetLook = (id, brand = '') => ({ preset: Object.hasOwn(PRESETS, id) ? id : DEFAULT_PRESET, brand: isHex(brand) ? lower(brand) : '', size: 'standard', ...structuredClone(PRESETS[Object.hasOwn(PRESETS, id) ? id : DEFAULT_PRESET].look) });
export const LOOK_KEYS = ['preset', 'brand', 'accent2', 'head', 'body', 'size', 'scale', 'caps', 'shape', 'btn', 'density', 'header', 'sticky', 'footer', 'footer_tone', 'motion'];

// cleanLook(input, base) → { value, errors }. A missing key keeps `base`'s value. Errors are plain sentences, one per field; a
// look with any error must not be saved.
export function cleanLook(input, base = presetLook(DEFAULT_PRESET)) {
  const src = input && typeof input === 'object' && !Array.isArray(input) ? input : {};
  const out = { ...base };
  const errors = {};
  const has = (k) => Object.hasOwn(src, k) && src[k] !== undefined;
  const pick = (k, list, say) => { if (has(k)) { if (typeof src[k] === 'string' && Object.hasOwn(list, src[k])) out[k] = src[k]; else errors[k] = say; } };
  pick('preset', PRESETS, 'That isn’t one of the starter themes.');
  for (const [k, v] of [['brand', 'brand colour'], ['accent2', 'second colour']]) {
    if (!has(k)) continue;
    const s = typeof src[k] === 'string' ? src[k].trim() : null;
    if (s === '') out[k] = '';
    else if (s !== null && isHex(s)) out[k] = lower(s);
    else errors[k] = `The ${v} should look like #135fd1.`;
  }
  for (const [k, role] of [['head', 'head'], ['body', 'body']]) {
    if (!has(k)) continue;
    if (typeof src[k] === 'string' && Object.hasOwn(FONTS, src[k]) && FONTS[src[k]].roles.includes(role)) out[k] = src[k];
    else errors[k] = `That font can’t be used for the ${role === 'head' ? 'headings' : 'body text'}.`;
  }
  pick('size', SIZES, 'Choose Standard or Larger text.');
  pick('scale', SCALES, 'Choose Calm, Standard or Bold headings.');
  pick('shape', SHAPES, 'Choose Square, Soft or Round corners.');
  pick('btn', BUTTONS, 'That isn’t one of the button styles.');
  pick('density', DENSITIES, 'Choose Compact, Normal or Roomy.');
  pick('header', HEADERS, 'That isn’t one of the header styles.');
  pick('footer', FOOTERS, 'That isn’t one of the footer styles.');
  pick('footer_tone', FOOTER_TONES, 'That isn’t one of the footer colours.');
  pick('motion', MOTIONS, 'Choose Off, Calm or Lively.');
  for (const k of ['caps', 'sticky']) if (has(k)) { if (typeof src[k] === 'boolean') out[k] = src[k]; else errors[k] = 'Choose on or off.'; }
  return { value: out, errors };
}
// Anything stored is read through this: bad fields fall back to the starter theme's own value (so an old or hand-edited
// value can't break a page).
export function tidyLook(stored) {
  const preset = stored && typeof stored === 'object' && Object.hasOwn(PRESETS, stored.preset) ? stored.preset : DEFAULT_PRESET;
  const base = presetLook(preset);
  const { value, errors } = cleanLook(stored, base);
  for (const k of Object.keys(errors)) value[k] = base[k];
  return value;
}
// The look with the church's colour filled in where it follows Settings.
export const resolveLook = (look, church = FALLBACK_BRAND) => ({ ...look, brand: isHex(look?.brand) ? lower(look.brand) : isHex(church) ? lower(church) : FALLBACK_BRAND });

// ---------------------------------------------------------------- colours that always read well
const AA = 4.5;
const NONTEXT = 3;
const passesAll = (c, surfaces, min) => surfaces.every((s) => contrast(c, s) >= min);
// The shade of `hex` (same hue and saturation) nearest in lightness that reaches `min` against every surface, or null.
function shade(hex, surfaces, min) {
  if (passesAll(hex, surfaces, min)) return hex;
  const [h, s, l] = hexToHsl(hex);
  for (let step = 0.005; step <= 1.0001; step += 0.005) {
    for (const dir of [-1, 1]) {
      const nl = l + dir * step;
      if (nl < 0 || nl > 1) continue;
      const c = hslToHex(h, s, nl);
      if (passesAll(c, surfaces, min)) return c;
    }
  }
  return null;
}
const best = (c, list) => list.map((x) => [x, contrast(x, c)]).sort((a, b) => b[1] - a[1])[0];
const darkest = (list) => list.slice().sort((a, b) => luminance(a) - luminance(b))[0];

// derive(look, church) → everything the stylesheet and the Theme screen need: the checked brand shades, a full set of tokens for
// each of the five colour schemes (page, soft, contrast band, brand, tint), and plain-words notes about what was adjusted.
export function derive(look, church = FALLBACK_BRAND) {
  const L = resolveLook(look, church);
  const P = PRESETS[Object.hasOwn(PRESETS, L.preset) ? L.preset : DEFAULT_PRESET];
  const dark = isHex(P.bg) && luminance(P.bg) < 0.18;
  const ink = darkest([P.text, P.bg, P.inv.bg]);
  const brand = L.brand;
  const notes = [];

  // Buttons: the brand shade a button is filled with, and the words on it (white or the theme's darkest colour).
  let fill = brand;
  let inkOn = best(fill, ['#ffffff', ink]);
  if (inkOn[1] < AA) {
    const [h, s, l] = hexToHsl(brand);
    for (let step = 0.005; step <= 1.0001 && inkOn[1] < AA; step += 0.005) {
      for (const dir of [-1, 1]) {
        const c = hslToHex(h, s, Math.min(1, Math.max(0, l + dir * step)));
        const b = best(c, ['#ffffff', ink]);
        if (b[1] >= AA) { fill = c; inkOn = b; break; }
      }
    }
  }
  const brandFill = fill;
  const brandInk = inkOn[0];

  // The tint, and links on the page, the soft colour and the tint.
  const soft = mix(P.bg, brand, dark ? 0.18 : 0.08);
  const band = P.band || 'fill';
  const soft2 = mix(P.bg, brand, dark ? 0.26 : 0.16); // the stronger tint some themes fill their brand-colour sections with
  const textSurfaces = band === 'soft' ? [P.bg, P.alt, soft, soft2] : [P.bg, P.alt, soft];
  const brandText = shade(brand, textSurfaces, AA) || (dark ? '#ffffff' : '#000000');
  // Plain words for what was moved. When buttons and links went opposite ways (deeper for one, lighter for the other) it is said once.
  const way = (c) => (luminance(c) < luminance(brand) ? 'deeper' : 'lighter');
  const bMoved = brandFill !== brand;
  const lMoved = brandText !== brand;
  if (bMoved && lMoved && way(brandFill) !== way(brandText)) notes.push({ key: 'both', text: `So that everything stays easy to read, buttons use a ${way(brandFill)} shade of your colour (${brandFill}) and links use a ${way(brandText)} one (${brandText}).` });
  else {
    if (bMoved) notes.push({ key: 'buttons', text: `Buttons use a ${way(brandFill)} shade of your colour (${brandFill}) so the words on them are easy to read.` });
    if (lMoved) notes.push({ key: 'links', text: `Links and coloured words use a ${way(brandText)} shade of your colour (${brandText}) so they are easy to read.` });
  }
  const invBrandText = shade(brand, [P.inv.bg], AA) || (luminance(P.inv.bg) < 0.18 ? '#ffffff' : '#000000');

  // A button on the contrast band keeps the brand fill only if it stands out from the band; otherwise it is the band's own text colour.
  const onBand = contrast(brandFill, P.inv.bg) >= NONTEXT ? { bg: brandFill, fg: brandInk } : { bg: P.inv.text, fg: P.inv.bg };
  const firstOk = (list, on, min) => list.find((c) => contrast(c, on) >= min) || list[list.length - 1];

  const schemes = {
    // page
    light: { bg: P.bg, surface: P.alt, text: P.text, muted: P.muted, link: brandText, primary: brandFill, onPrimary: brandInk, line: P.line, accent: brandText },
    // soft
    alt: { bg: P.alt, surface: P.bg, text: P.text, muted: P.muted, link: brandText, primary: brandFill, onPrimary: brandInk, line: P.line, accent: brandText },
    // contrast band
    dark: { bg: P.inv.bg, surface: mix(P.inv.bg, P.inv.text, 0.1), text: P.inv.text, muted: P.inv.muted, link: invBrandText, primary: onBand.bg, onPrimary: onBand.fg, line: firstOk([P.inv.muted, P.inv.text], P.inv.bg, NONTEXT), accent: invBrandText },
    // brand colour sections
    brand: (() => {
      if (band === 'soft') return { bg: soft2, surface: P.bg, text: P.text, muted: firstOk([P.muted, P.text], soft2, AA), link: brandText, primary: brandFill, onPrimary: brandInk, line: firstOk([P.line, P.muted, P.text], soft2, NONTEXT), accent: brandText };
      let bg = brandFill; let ink2 = brandInk;
      if (band === 'deep') { const [h, sat] = hexToHsl(brand); bg = hslToHex(h, sat * 0.8, 0.24); ink2 = best(bg, ['#ffffff', ink])[0]; }
      const soften = mix(ink2, bg, 0.1);
      const light = band === 'fill-light';
      return { bg, surface: mix(bg, ink2 === '#ffffff' ? '#000000' : '#ffffff', 0.12), text: ink2, muted: contrast(soften, bg) >= AA ? soften : ink2, link: ink2, primary: light ? P.inv.bg : ink2, onPrimary: light ? P.inv.text : bg, line: ink2, accent: ink2 };
    })(),
    // tint
    accent: { bg: soft, surface: P.bg, text: P.text, muted: firstOk([P.muted, P.text], soft, AA), link: brandText, primary: brandFill, onPrimary: brandInk, line: firstOk([P.line, P.muted, P.text], soft, NONTEXT), accent: brandText },
  };
  // The second colour is for small decoration only (icons, rules): it is used exactly as chosen and never for words.
  // On a section where it would be faint (under 3 to 1) the details use that section's own accent instead.
  for (const s of Object.values(schemes)) s.deco = L.accent2 && isHex(L.accent2) && contrast(lower(L.accent2), s.bg) >= NONTEXT ? lower(L.accent2) : s.accent;

  // Buttons follow the chosen style. `outline` draws the main button as an outline in the link colour, which already passes.
  for (const s of Object.values(schemes)) {
    if (L.btn === 'outline') { s.btnBg = 'transparent'; s.btnFg = s.link; s.btnBd = s.link; } else { s.btnBg = s.primary; s.btnFg = s.onPrimary; s.btnBd = 'transparent'; }
  }
  return { look: L, preset: P, dark, brandFill, brandInk, brandText, invBrandText, soft, notes, schemes };
}

// What fails, if anything (words and buttons need 4.5 to 1, borders and symbols 3 to 1). Used by the tests and by the screen.
export function checkSchemes(d) {
  const problems = [];
  for (const [name, s] of Object.entries(d.schemes)) {
    const need = (a, b, min, what) => { const r = contrast(a, b); if (r < min) problems.push(`${name}: ${what} ${r.toFixed(2)}`); };
    need(s.text, s.bg, AA, 'text on background'); need(s.muted, s.bg, AA, 'quiet text on background'); need(s.link, s.bg, AA, 'links on background');
    need(s.text, s.surface, AA, 'text on surface'); need(s.muted, s.surface, AA, 'quiet text on surface');
    need(s.onPrimary, s.primary, AA, 'button words'); need(s.line, s.bg, NONTEXT, 'border'); need(s.accent, s.bg, NONTEXT, 'focus ring');
    if (d.look.btn === 'outline') need(s.btnFg, s.bg, AA, 'outline button words');
  }
  return problems;
}

// ---------------------------------------------------------------- the stylesheet
const rem = (n) => `${Math.round(n * 1000) / 1000}rem`;
const sizes = (scale) => {
  const r = RATIO[Object.hasOwn(RATIO, scale) ? scale : 'standard'];
  return { s: rem(r ** 0.5), m: rem(r ** 1.4), l: `clamp(1.6rem, 4.5vw, ${rem(r ** 3.3)})`, xl: `clamp(2.1rem, 7vw, ${rem(r ** 5.7)})` };
};
const RADIUS = { square: '0', soft: '16px', round: '28px' };
const BTN_RADIUS = { square: '0', soft: '10px', round: '16px' };

// The fonts a look uses (each loaded only when it is used).
export const fontsUsed = (look) => [...new Set([look.head, look.body])].filter((id) => Object.hasOwn(FONTS, id));

export function themeCss(look, church = FALLBACK_BRAND) {
  const d = derive(look, church);
  const L = d.look;
  const head = FONTS[Object.hasOwn(FONTS, L.head) ? L.head : 'inter'];
  const body = FONTS[Object.hasOwn(FONTS, L.body) ? L.body : 'inter'];
  const z = sizes(L.scale);
  const btnRadius = L.btn === 'pill' ? '999px' : L.btn === 'block' ? '0' : BTN_RADIUS[L.shape];
  const out = [`/* The church's theme (${d.preset.name}). Written by themeCss(): every value is a checked colour, a number or a name from a fixed list. */`];
  for (const id of fontsUsed(L)) {
    const f = FONTS[id];
    out.push(`@font-face { font-family: "${f.label}"; font-style: normal; font-weight: ${f.weight}; font-display: swap; src: url(/site/fonts/${f.file}.woff2) format("woff2"); }`);
  }
  const vars = {
    '--f-head': `"${head.label}", ${head.stack}`, '--f-body': `"${body.label}", ${body.stack}`,
    '--f-base': L.size === 'large' ? '1.125rem' : '1.0625rem', '--f-head-weight': String(head.hw), '--f-head-case': L.caps ? 'uppercase' : 'none',
    '--f-head-track': L.caps ? '0.01em' : L.head === 'plus-jakarta-sans' ? '-0.02em' : '-0.01em', '--f-head-lead': L.caps ? '1' : '1.15',
    '--h-s': z.s, '--h-m': z.m, '--h-l': z.l, '--h-xl': z.xl,
    '--radius': RADIUS[L.shape], '--btn-radius': btnRadius, '--btn-case': L.btn === 'block' ? 'uppercase' : 'none', '--btn-weight': L.btn === 'block' ? '800' : '700',
    '--btn-pad': L.btn === 'block' ? '14px 32px' : '10px 24px', '--dens': String(DENS[L.density]), '--dur': DUR[L.motion], '--hover-zoom': ZOOM[L.motion],
    '--page-bg': d.preset.bg, '--page-text': d.preset.text,
  };
  if (L.btn === 'underline') { vars['--btn-sec-bd'] = 'transparent'; vars['--btn-sec-ul'] = 'underline'; vars['--btn-sec-padx'] = '0'; }
  if (L.btn === 'block') vars['--btn-sec-padx'] = '32px';
  if (isHex(L.accent2)) { vars['--h-rule'] = '2px'; vars['--h-gap'] = '0.6rem'; } // a thin rule in the second colour under section headings
  out.push(`:root { ${Object.entries(vars).map(([k, v]) => `${k}: ${v};`).join(' ')} }`);
  const tokens = (s) => `--c-bg: ${s.bg}; --c-surface: ${s.surface}; --c-text: ${s.text}; --c-muted: ${s.muted}; --c-link: ${s.link}; --c-primary: ${s.primary}; --c-on-primary: ${s.onPrimary}; --c-line: ${s.line}; --c-accent: ${s.accent}; --c-deco: ${s.deco}; --c-btn-bg: ${s.btnBg}; --c-btn-fg: ${s.btnFg}; --c-btn-bd: ${s.btnBd};`;
  for (const [name, s] of Object.entries(d.schemes)) out.push(`.scheme-${name} { ${tokens(s)} }`);
  return out.join('\n');
}

// A short sentence about each font pair, for the cards.
export const pairName = (head, body) => (head === body ? FONTS[head]?.label || '' : `${FONTS[head]?.label || ''} and ${FONTS[body]?.label || ''}`);
