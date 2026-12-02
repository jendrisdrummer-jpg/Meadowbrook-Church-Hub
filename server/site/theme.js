// Reading and writing the site's theme (R8) from the church's `settings` table (key `site_theme`): the look in use, the church's own
// saved themes ("My themes") and a version number so two people can't overwrite each other. Per-church values live there, never in
// code. Anything stored is re-checked on the way out, so an older or hand-edited value can't break a page.
import crypto from 'node:crypto';
import { getSetting, setSetting } from '../db.js';
import { PRESETS, presetLook, themeCss, FALLBACK_BRAND, isHex, DEFAULT_PRESET, LIMITS } from '../../public/js/site/theme.js';
import { tidyChoice, choiceFromLook, lookFromChoice, CHOICE_VERSION } from '../../public/js/site/choice.js';
import { DEFAULT_THEME } from '../../public/js/site/themes/index.js';

export const THEME_KEY = 'site_theme';
const MINE_ID = /^m[a-z0-9]{7}$/;
export const isMineId = (id) => typeof id === 'string' && MINE_ID.test(id);
export const newMineId = () => `m${crypto.randomBytes(5).toString('hex').slice(0, 7)}`;

// The church's brand colour from Settings, Church (used wherever the look says "follow my church colour").
export function churchBrand(db) {
  const b = getSetting(db, 'brand_color', FALLBACK_BRAND);
  return isHex(b) ? b : FALLBACK_BRAND;
}

export function readTheme(db) {
  const stored = getSetting(db, THEME_KEY, null);
  const s = stored && typeof stored === 'object' ? stored : {};
  const seen = new Set();
  const mine = (Array.isArray(s.mine) ? s.mine : []).filter((m) => m && isMineId(m.id) && typeof m.name === 'string' && m.name.trim() && !seen.has(m.id) && seen.add(m.id))
    .slice(0, LIMITS.mine).map((m) => ({ id: m.id, name: m.name.trim().slice(0, LIMITS.name), look: lookFromChoice(m.look) }));
  // v1 (R8) stored a flat look; v2 stores a choice of design. Either is read through tidyChoice (a v1 look is Classic with every
  // knob kept); the rest of the code works on the flat look. Nothing is rewritten until the next save.
  const choice = tidyChoice(s.active);
  return {
    rev: Number.isInteger(s.rev) ? s.rev : 0,
    theme: choice.theme,
    active: lookFromChoice(choice),
    mine_id: mine.some((m) => m.id === s.mine_id) ? s.mine_id : null,
    mine,
  };
}
export function writeTheme(db, t) {
  setSetting(db, THEME_KEY, { v: CHOICE_VERSION, rev: t.rev, active: choiceFromLook(t.active), mine_id: t.mine_id, mine: t.mine.map((m) => ({ id: m.id, name: m.name, look: choiceFromLook(m.look) })) });
}

// Which look a request means: the one in use (nothing named), one of the starter themes (keeping the church's own colour, as
// "Use this theme" would), or one of the church's saved themes. Anything else is null. Only these named choices are ever
// accepted from a web address, never a colour or a font.
export function lookFor(db, use, t = readTheme(db)) {
  if (use === undefined || use === null || use === '') return { look: t.active, name: t.mine_id ? t.mine.find((m) => m.id === t.mine_id)?.name : PRESETS[t.active.preset].name };
  if (typeof use !== 'string') return null;
  if (Object.hasOwn(PRESETS, use)) return { look: presetLook(use, t.active.brand), name: PRESETS[use].name };
  const m = t.mine.find((x) => x.id === use);
  return m ? { look: m.look, name: m.name } : null;
}

// The theme's stylesheet text for a request (see lookFor), or null for a name that doesn't exist.
export function themeStylesheet(db, use) {
  const l = lookFor(db, use);
  return l ? themeCss(l.look, churchBrand(db)) : null;
}
export { DEFAULT_PRESET, DEFAULT_THEME };
