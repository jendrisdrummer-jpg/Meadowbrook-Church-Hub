// The church's brand palette (website-designs plan, WD1). Pure functions, no DOM and no clock: the server checks what is saved,
// the browser draws the Settings preview, and the website's theme engine (WD2) reads the same fill rules.
//
// Primary is `settings.brand_color` (the Hub and the member app read only that). `settings.brand_palette` holds four optional
// colours; an empty one is worked out from the primary here, so a church that sets nothing gets a sensible set and nothing changes
// for anyone who already exists.
import { hexToHsl, hslToHex, contrast } from './contrast.js';

export const PALETTE_ROLES = ['secondary', 'accent', 'dark', 'light'];
export const DEFAULT_PRIMARY = '#135fd1'; // the product's neutral starting colour, not a church's own
export const EMPTY_PALETTE = Object.freeze({ v: 1, secondary: '', accent: '', dark: '', light: '' });
export const PALETTE_ROLE_NAMES = { secondary: 'Secondary', accent: 'Accent', dark: 'Dark', light: 'Light' };

const HEX = /^#[0-9a-f]{6}$/i;
export const isHex = (v) => typeof v === 'string' && HEX.test(v);
const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));

// A primary with almost no colour in it (black, white, grey) stays neutral: turning a grey church teal would be a surprise.
const NEUTRAL_BELOW = 0.08;

// The fill rules. Tuned here, pinned by test/brand-palette.test.js.
const FILL = {
  secondary: (p) => { const [h, s, l] = hexToHsl(p); return hslToHex((h + 30) % 360, s, clamp(l, 0.30, 0.55)); },   // analogous
  accent: (p) => {                                                                                                    // opposite, lively
    const [h, s] = hexToHsl(p);
    return s < NEUTRAL_BELOW ? hslToHex(h, s, 0.5) : hslToHex((h + 180) % 360, Math.max(s, 0.6), 0.55);
  },
  dark: (p) => { const [h, s] = hexToHsl(p); return hslToHex(h, Math.min(s, 0.25), 0.12); },
  light: (p) => { const [h, s] = hexToHsl(p); return hslToHex(h, Math.min(s, 0.30), 0.97); },
};

// Reads a stored value without ever throwing: anything that is not a valid colour becomes '' (worked out from the primary).
export function normalisePalette(raw) {
  const out = { ...EMPTY_PALETTE };
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    for (const r of PALETTE_ROLES) if (isHex(raw[r])) out[r] = raw[r].toLowerCase();
  }
  return out;
}

// Checks what an admin sends. Returns { value } to save or { error } in plain words. Whole object each time: a role left out is cleared.
export function validatePalette(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return { error: 'Send the colours as a list of roles, for example { "accent": "#e07a1f" }.' };
  const allowed = new Set(['v', ...PALETTE_ROLES]);
  for (const k of Object.keys(input)) if (!allowed.has(k)) return { error: `“${k}” isn’t one of the palette colours (secondary, accent, dark, light).` };
  if ('v' in input && input.v !== 1) return { error: 'This palette version isn’t known.' };
  const value = { ...EMPTY_PALETTE };
  for (const r of PALETTE_ROLES) {
    const c = input[r];
    if (c === undefined || c === null || c === '') continue;
    if (!isHex(c)) return { error: `The ${PALETTE_ROLE_NAMES[r].toLowerCase()} colour should look like #e07a1f, or be empty to work it out from your primary.` };
    value[r] = c.toLowerCase();
  }
  return { value };
}

// All five colours, with `derived` saying which were worked out. Missing or invalid input never throws.
export function fillPalette(primary, stored) {
  const p = isHex(primary) ? primary.toLowerCase() : DEFAULT_PRIMARY;
  const set = normalisePalette(stored);
  const derived = {};
  const out = { primary: p };
  out.secondary = set.secondary || (derived.secondary = true, FILL.secondary(p));
  out.accent = set.accent || (derived.accent = true, set.secondary || FILL.accent(p)); // "the secondary if given"
  out.dark = set.dark || (derived.dark = true, FILL.dark(p));
  out.light = set.light || (derived.light = true, FILL.light(p));
  return { ...out, derived };
}

// Words on a swatch: white or near-black, whichever reads better (so a preview label is always legible).
export const readableOn = (bg) => (contrast('#ffffff', bg) >= contrast('#111111', bg) ? '#ffffff' : '#111111');
