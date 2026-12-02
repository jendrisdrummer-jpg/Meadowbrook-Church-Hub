// The church's choice of design, shape v2 (website-designs plan 3.1), and how R8's looks read into it.
//
//   { theme: 'classic', colours: 'church' | 'theme', palette: null, style: 'daybreak', fonts: null | { head, body },
//     size, motion, classic: { brand, accent2, scale, caps, shape, btn, density, header, sticky, footer, footer_tone } }
//
// R8 stored a flat "look" (preset, brand, accent2, fonts, shape, buttons...). A look is read as Classic with every knob kept (the
// knobs stay inside `classic`), so nothing is lost and nothing is written until the next save. The routes and screens still work
// on the flat look (that is what the Theme screen and tab know), so `lookFromChoice` and `choiceFromLook` are exact inverses:
// choiceFromLook(lookFromChoice(c)) and lookFromChoice(choiceFromLook(l)) both come back unchanged for anything already tidy.
// Pure: no DOM, no clock.
import { PRESETS, DEFAULT_PRESET, presetLook, cleanLook, tidyLook, isHex } from './theme.js';
import { isTheme, DEFAULT_THEME } from './themes/index.js';

export const CHOICE_VERSION = 2;
export const COLOUR_MODES = ['church', 'theme'];
const KNOBS = ['brand', 'accent2', 'scale', 'caps', 'shape', 'btn', 'density', 'header', 'sticky', 'footer', 'footer_tone'];
const obj = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : null);
const isV1Look = (v) => obj(v) && !('theme' in v) && !('style' in v) && ('preset' in v || 'shape' in v || 'btn' in v || 'brand' in v || 'head' in v);

export function choiceFromLook(input) {
  const look = tidyLook(input);
  const P = PRESETS[look.preset];
  return {
    theme: DEFAULT_THEME, colours: 'church', palette: null, style: look.preset,
    fonts: look.head === P.look.head && look.body === P.look.body ? null : { head: look.head, body: look.body },
    size: look.size, motion: look.motion,
    classic: Object.fromEntries(KNOBS.map((k) => [k, look[k]])),
  };
}

// Any stored value (a v1 look, a v2 choice, or junk) to the flat look the rest of the code uses. Bad fields fall back to the style's own.
export function lookFromChoice(raw) {
  if (!obj(raw)) return presetLook(DEFAULT_PRESET);
  if (isV1Look(raw)) return tidyLook(raw);
  const style = typeof raw.style === 'string' && Object.hasOwn(PRESETS, raw.style) ? raw.style : DEFAULT_PRESET;
  let look = presetLook(style);
  const take = (src) => { const { value, errors } = cleanLook(src, look); for (const k of Object.keys(errors)) value[k] = look[k]; look = value; };
  if (obj(raw.fonts)) take({ head: raw.fonts.head, body: raw.fonts.body });
  take({ size: raw.size, motion: raw.motion });
  if (obj(raw.classic)) take(Object.fromEntries(KNOBS.filter((k) => raw.classic[k] !== undefined).map((k) => [k, raw.classic[k]])));
  // "Theme colours" on Classic: the style's own sample colour, unless a colour of the church's own was set inside the choice.
  if (raw.colours === 'theme' && !isHex(look.brand)) look.brand = PRESETS[style].brand;
  return tidyLook(look);
}

// An unknown theme is Classic. (Only Classic exists today, so every choice is read as Classic.)
export const tidyChoice = (raw) => ({ ...choiceFromLook(lookFromChoice(raw)), theme: isTheme(obj(raw)?.theme) ? raw.theme : DEFAULT_THEME });
