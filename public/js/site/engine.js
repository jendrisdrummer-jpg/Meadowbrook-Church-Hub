// The palette engine (website-designs plan 4.3, WD2): turns a theme's slot schemes and a five-role palette into checked colour
// tokens for every section scheme. Pure: no DOM, no clock, no church values. The server runs it to write the stylesheet and gate saves;
// the browser uses it to explain what moved, in plain words.
//
// A theme declares schemes as SLOTS, never raw colours. A slot names a palette role or a tint of two roles:
//   'primary'                  a role (primary secondary accent dark light, and the optional page tint strong)
//   'mix(light, primary, 0.12)' a tint (two roles, or white/black, and a number from 0 to 1)
// so a church palette and a theme palette go through one path. A layout's CSS then uses only the tokens this writes (--c-bg,
// --c-text, ...), which is what lets a layout from one theme be drawn in another theme's colours.
//
// Classic does not use this yet: it keeps R8's derive() in theme.js exactly, so it looks as it always has (engine: 'legacy').
import { contrast, hexToHsl, hslToHex, luminance } from '../contrast.js';

const HEX = /^#[0-9a-f]{6}$/i;
const isHex = (v) => typeof v === 'string' && HEX.test(v);
const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const toHex = (c) => `#${c.map((v) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, '0')).join('')}`;
const mixHex = (a, b, t) => { const x = rgb(a), y = rgb(b); return toHex(x.map((v, i) => v * (1 - t) + y[i] * t)); };

export const AA = 4.5;       // words
export const NONTEXT = 3;    // control edges, focus ring, icons that carry meaning
export const ROLES = ['primary', 'secondary', 'accent', 'dark', 'light'];
export const OPTIONAL_ROLES = ['page', 'tint', 'strong'];  // a light page for a dark theme's alternate palette (Marquee), a tint and a strong colour (Mosaic)
// Slots a scheme may fill. `hair` is a decorative divider (exempt from 3:1); `line` is a control edge (needs 3:1); `kicker` is small
// accent text on the scheme's background; `accent` is the focus ring; `overlay` is the scrim colour put under words on photos.
export const SLOTS = ['bg', 'surface', 'text', 'muted', 'heading', 'link', 'button', 'button-text', 'line', 'hair', 'deco', 'kicker', 'accent', 'overlay'];
// The tokens a scheme becomes. Layout CSS may use these and the type, space and shape tokens, nothing else.
export const COLOUR_TOKENS = ['--c-bg', '--c-surface', '--c-text', '--c-muted', '--c-heading', '--c-link', '--c-btn-bg', '--c-btn-fg', '--c-deco', '--c-kicker', '--c-hair', '--c-line', '--c-accent', '--c-on-accent', '--c-overlay', '--c-overlay-a', '--c-on-overlay'];
export const NEUTRAL_LIGHT_MIN = 0.90; // a light background that carries words is at least this light (0.90 keeps cream and sand coloured)
export const NEUTRAL_DARK_MAX = 0.20;
export const NEUTRAL_CHROMA_MAX = 0.16; // how much colour a neutral may carry (chroma, 0 to 1): cream and sand are about 0.06, so they keep their colour

// ---------------------------------------------------------------- slot expressions
const MIX = /^mix\(\s*([a-z]+)\s*,\s*([a-z]+)\s*,\s*(0|1|0?\.\d{1,3})\s*\)$/;
export function parseSlot(expr) {
  if (typeof expr !== 'string') return null;
  const e = expr.trim();
  const roles = [...ROLES, ...OPTIONAL_ROLES];
  if (roles.includes(e)) return { role: e };
  const m = MIX.exec(e);
  if (m && [m[1], m[2]].every((r) => roles.includes(r) || r === 'white' || r === 'black')) return { mix: [m[1], m[2], Number(m[3])] };
  return null;
}

// A palette with every role filled: the optional ones fall back to something sensible.
export function completePalette(p) {
  const q = { ...p };
  for (const r of ROLES) if (!isHex(q[r])) q[r] = r === 'dark' ? '#111111' : r === 'light' ? '#ffffff' : '#135fd1';
  if (!isHex(q.page)) q.page = q.light;
  if (!isHex(q.strong)) q.strong = q.dark;
  if (!isHex(q.tint)) q.tint = mixHex(q.light, q.primary, 0.14);
  return Object.fromEntries(Object.entries(q).map(([k, v]) => [k, typeof v === 'string' ? v.toLowerCase() : v]));
}
const colourOf = (pal, name) => (name === 'white' ? '#ffffff' : name === 'black' ? '#000000' : pal[name]);
export function resolveSlot(pal, expr) {
  const s = parseSlot(expr);
  if (!s) return null;
  return s.role ? pal[s.role] : mixHex(colourOf(pal, s.mix[0]), colourOf(pal, s.mix[1]), s.mix[2]);
}

// What is wrong with a theme's declaration (the tests run this on every theme in the registry).
export function checkThemeSlots(theme) {
  const problems = [];
  const schemes = theme?.schemes && typeof theme.schemes === 'object' ? theme.schemes : {};
  if (!Object.keys(schemes).length) problems.push('no schemes');
  for (const [name, sch] of Object.entries(schemes)) {
    if (!['light', 'dark', 'colour'].includes(sch.tone)) problems.push(`${name}: tone must be light, dark or colour`);
    for (const k of ['bg', 'text']) if (!sch.slots?.[k]) problems.push(`${name}: needs a ${k} slot`);
    for (const [slot, expr] of Object.entries(sch.slots || {})) {
      if (!SLOTS.includes(slot)) problems.push(`${name}: unknown slot ${slot}`);
      if (!parseSlot(expr)) problems.push(`${name}: ${slot} is not a role or a mix of two (${String(expr)})`);
    }
  }
  return problems;
}

// ---------------------------------------------------------------- the nudge
const passes = (c, surfaces, min) => surfaces.every((s) => contrast(c, s) >= min);
// Moves lightness only (hue and saturation kept) to the nearest value that passes on every surface; null if none does.
export function nudge(hex, surfaces, min) {
  if (passes(hex, surfaces, min)) return hex;
  const [h, s, l] = hexToHsl(hex);
  for (let step = 0.005; step <= 1.0001; step += 0.005) {
    for (const dir of [-1, 1]) {
      const nl = l + dir * step;
      if (nl < 0 || nl > 1) continue;
      const c = hslToHex(h, s, nl);
      if (passes(c, surfaces, min)) return c;
    }
  }
  return null;
}
const better = (c, list) => list.map((x) => [x, contrast(x, c)]).sort((a, b) => b[1] - a[1])[0];
// A light or dark neutral that carries words is moved into range, keeping hue.
export function clampNeutral(hex, tone) {
  const [h, s, l] = hexToHsl(hex);
  const nl = tone === 'light' ? Math.max(l, NEUTRAL_LIGHT_MIN) : Math.min(l, NEUTRAL_DARK_MAX);
  const room = 1 - Math.abs(2 * nl - 1); // HSL saturation reads high near white and black, so limit chroma instead
  const ns = room > 0 ? Math.min(s, NEUTRAL_CHROMA_MAX / room) : 0;
  return nl === l && ns === s ? hex : hslToHex(h, ns, nl);
}
const rgba = (hex, a) => `rgba(${rgb(hex).join(', ')}, ${a})`;

// The scrim that goes under words on a photo. No pixel analysis: it is computed against the WORST photo (a white one under light
// words, a black one under dark words), so the words pass 4.5 whatever the photo is. Returns the colour, the lowest opacity that passes
// and the words' colour. `floor` is the least opacity a theme wants for looks.
export function scrimFor(dark, light, { floor = 0.35, lightWords = true } = {}) {
  const colour = lightWords ? dark : light, words = lightWords ? light : dark, worst = lightWords ? '#ffffff' : '#000000';
  const find = (c, w) => { for (let a = floor; a <= 1.0001; a += 0.01) if (contrast(w, mixHex(worst, c, a)) >= AA) return Math.round(a * 100) / 100; return null; };
  const a = find(colour, words);
  if (a !== null) return { colour, opacity: a, words };
  // The palette's own neutrals can't do it (for example dark and light are the same colour): plain black or white always can.
  const [c2, w2] = lightWords ? ['#000000', '#ffffff'] : ['#ffffff', '#000000'];
  return { colour: c2, opacity: find(c2, w2) ?? 1, words: w2 };
}

// ---------------------------------------------------------------- derivePalette
// derivePalette(theme, palette) → { schemes: { <name>: { '--c-bg': '#…', … , tone } }, notes, moved }.
// `notes` are plain sentences, one per palette role that had to move, so a church can see why a colour looks a little different.
export function derivePalette(theme, palette) {
  const pal = completePalette(palette);
  const schemes = {}, notes = [], moved = {};
  const sources = {}; // slot value -> role it came from, so a move can be said in words
  const note = (role, from, to, where) => {
    if (!role || moved[role] || from === to) return;
    moved[role] = { from, to };
    const dir = luminance(to) < luminance(from) ? 'darker' : 'lighter';
    notes.push({ key: role, text: `Your ${role} colour is a little ${dir} ${where} so the words read well (${from} to ${to}).` });
  };
  for (const [name, sch] of Object.entries(theme.schemes)) {
    const S = {};
    for (const [slot, expr] of Object.entries(sch.slots)) { S[slot] = resolveSlot(pal, expr); sources[`${name}.${slot}`] = parseSlot(expr)?.role || null; }
    const roleOf = (slot) => sources[`${name}.${slot}`];
    const fixed = sch.fixed === true;
    // Neutrals that carry words are moved into range (unless the theme fixes them: Marquee's black page, Paper's cream).
    if (sch.tone !== 'colour' && !fixed) { S.bg = clampNeutral(S.bg, sch.tone); if (S.surface) S.surface = clampNeutral(S.surface, sch.tone); }
    S.surface = S.surface || S.bg;
    // Words must pass on the background and the surface. If the two sit on opposite sides of what any one colour can read on, the
    // surface is pulled toward the background until one colour can.
    const reads = (c) => contrast(c, S.bg) >= AA && contrast(c, S.surface) >= AA;
    if (!['#ffffff', '#000000', pal.dark, pal.light].some(reads)) for (let i = 0; i < 6 && !['#ffffff', '#000000', pal.dark, pal.light].some(reads); i++) S.surface = mixHex(S.surface, S.bg, 0.3);
    const onBg = [S.bg, S.surface];
    const lightEnd = sch.tone === 'dark' ? pal.light : pal.dark; // the scheme's own plain colour for words, then black or white
    const words = (slot, min, where) => {
      const want = S[slot] || S.text;
      let got = nudge(want, onBg, min) || nudge(lightEnd, onBg, min) || ['#ffffff', '#000000'].find((c) => passes(c, onBg, min)) || better(S.bg, ['#ffffff', '#000000'])[0];
      if (got !== want) note(roleOf(slot), want, got, where);
      return got;
    };
    const text = words('text', AA, 'in body text');
    const muted = S.muted ? words('muted', AA, 'in quiet text') : text;
    const heading = S.heading ? words('heading', AA, 'in headings') : text;
    const link = S.link ? words('link', AA, 'in links') : text;
    const kicker = S.kicker ? words('kicker', AA, 'in small labels') : link;
    const accent = (() => { const want = S.accent || link; return nudge(want, [S.bg], NONTEXT) || link; })(); // the focus ring
    const line = (() => { const want = S.line || muted; const got = nudge(want, [S.bg], NONTEXT) || muted; if (got !== want) note(roleOf('line'), want, got, 'on borders'); return got; })();
    const hair = S.hair || line; // decorative dividers are used exactly
    // Buttons: the fill is nudged until white or the dark neutral reads on it at 4.5; the better of the two is the button's words.
    let fill = S.button || accent;
    let on = better(fill, ['#ffffff', pal.dark]);
    if (on[1] < AA) {
      const [h, s, l] = hexToHsl(fill);
      outer: for (let step = 0.005; step <= 1.0001; step += 0.005) {
        for (const dir of [-1, 1]) {
          const c = hslToHex(h, s, Math.min(1, Math.max(0, l + dir * step)));
          const b = better(c, ['#ffffff', pal.dark]);
          if (b[1] >= AA) { note(roleOf('button'), fill, c, 'on buttons'); fill = c; on = b; break outer; }
        }
      }
    }
    // Decoration is used exactly unless it would be under 3:1 against its background; then it falls back to the focus colour.
    const deco = S.deco && contrast(S.deco, S.bg) >= NONTEXT ? S.deco : accent;
    // The scrim under words on photos: light words over a dark scrim in a dark scheme, otherwise dark words over a light one.
    const scr = scrimFor(isHex(S.overlay) ? S.overlay : pal.dark, pal.light, { lightWords: sch.tone !== 'light' });
    const [br, onAccent] = [on[0], better(accent, ['#ffffff', pal.dark, '#000000'])[0]];
    schemes[name] = {
      tone: sch.tone,
      '--c-bg': S.bg, '--c-surface': S.surface, '--c-text': text, '--c-muted': muted, '--c-heading': heading, '--c-link': link,
      '--c-btn-bg': fill, '--c-btn-fg': br, '--c-deco': deco, '--c-kicker': kicker, '--c-hair': hair, '--c-line': line,
      '--c-accent': accent, '--c-on-accent': onAccent,
      '--c-overlay': scr.colour, '--c-overlay-a': rgba(scr.colour, scr.opacity), '--c-on-overlay': scr.words,
    };
  }
  return { schemes, notes, moved, palette: pal };
}

// What fails, if anything. Words need 4.5 on their background and surface, control edges and the focus ring 3, the words on the
// scrim 4.5 against the worst photo. `hair` is decoration and is not checked. Used by the server as the gate and by the tests.
export function checkPalette(derived) {
  const problems = [];
  for (const [name, t] of Object.entries(derived.schemes)) {
    const need = (a, b, min, what) => { const r = contrast(t[a], t[b]); if (r < min) problems.push(`${name}: ${what} ${r.toFixed(2)}`); };
    for (const [fg, what] of [['--c-text', 'text'], ['--c-muted', 'quiet text'], ['--c-heading', 'headings'], ['--c-link', 'links'], ['--c-kicker', 'small labels']]) { need(fg, '--c-bg', AA, `${what} on background`); need(fg, '--c-surface', AA, `${what} on surface`); }
    need('--c-btn-fg', '--c-btn-bg', AA, 'button words');
    need('--c-line', '--c-bg', NONTEXT, 'control edge'); need('--c-accent', '--c-bg', NONTEXT, 'focus ring'); need('--c-deco', '--c-bg', NONTEXT, 'decoration');
    need('--c-on-accent', '--c-accent', AA, 'words on accent');
    // The scrim: its colour at its opacity, over the worst photo, under the scheme's overlay words.
    const a = Number(/,\s*([0-9.]+)\)$/.exec(t['--c-overlay-a'])?.[1]);
    const lightWords = t.tone !== 'light';
    const worst = mixHex(lightWords ? '#ffffff' : '#000000', t['--c-overlay'], a);
    const r = contrast(t['--c-on-overlay'], worst);
    if (!(r >= AA)) problems.push(`${name}: words on the scrim over the worst photo ${r.toFixed(2)}`);
  }
  return problems;
}

// The stylesheet text for a derived palette: one `.scheme-<name>` block per scheme. Only values from derivePalette (checked hex and
// rgba built from a hex and a number) reach it; the font and space tokens come from the theme's own token block.
export function schemesCss(derived) {
  return Object.entries(derived.schemes).map(([name, t]) => `.scheme-${name} { ${COLOUR_TOKENS.map((k) => `${k}: ${t[k]};`).join(' ')} }`).join('\n');
}

// Fonts for a generic theme: weights are the file's full range (the repo's files are variable) so a light heading is real, not
// synthesised; `stretch` is for Archivo's width axis. `label` is an optional third voice. The caller passes the FONTS table.
export const WIDE_FONTS = { inter: { weight: '100 900' }, fraunces: { weight: '100 900' }, archivo: { weight: '100 900', stretch: '62% 125%' } };
export function fontFaces(ids, FONTS) {
  return [...new Set(ids)].filter((id) => Object.hasOwn(FONTS, id)).map((id) => {
    const f = FONTS[id], w = WIDE_FONTS[id] || { weight: f.weight };
    return `@font-face { font-family: "${f.label}"; font-style: normal; font-weight: ${w.weight}; ${w.stretch ? `font-stretch: ${w.stretch}; ` : ''}font-display: swap; src: url(/site/fonts/${f.file}.woff2) format("woff2"); }`;
  });
}
