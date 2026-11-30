// What this church calls small groups ("Life groups", "Connect groups"…). Stored in settings so no
// church's word lives in code; the default is plain "Small group(s)".
import { getSetting } from './db.js';

export const GROUP_LABEL = 'Small group';
export const GROUP_LABEL_PLURAL = 'Small groups';

export function groupLabels(db) {
  return {
    one: String(getSetting(db, 'group_label', GROUP_LABEL) || GROUP_LABEL),
    many: String(getSetting(db, 'group_label_plural', GROUP_LABEL_PLURAL) || GROUP_LABEL_PLURAL),
  };
}

// Group types (the church's own list; empty hides the type choice) and the intro shown on the groups page.
// No church's words live in code: the type list starts empty and the intro is a plain generic sentence.
export const GROUP_INTRO = 'Groups are where people connect, grow and do life together.';
export const MAX_GROUP_TYPES = 8;
export const MAX_GROUP_TYPE_LENGTH = 30;
export const MAX_GROUP_INTRO = 600;

export const groupTypes = (db) => {
  const v = getSetting(db, 'group_types', []);
  return Array.isArray(v) ? v.filter((t) => typeof t === 'string' && t) : [];
};

// Checks a list of type names from Settings and returns it cleaned (trimmed, control characters out), or null if it isn't acceptable.
export function cleanGroupTypes(list) {
  if (!Array.isArray(list) || list.length > MAX_GROUP_TYPES) return null;
  const out = [];
  for (const t of list) {
    if (typeof t !== 'string') return null;
    const name = t.replace(/[\u0000-\u001f\u007f<>]/g, '').trim();
    if (!name || name.length > MAX_GROUP_TYPE_LENGTH || out.some((x) => x.toLowerCase() === name.toLowerCase())) return null;
    out.push(name);
  }
  return out;
}

// The intro keeps its line breaks; other control characters go. Blank puts the default back.
export const cleanGroupIntro = (v) => String(v).replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, '').trim();

// For the middle of a sentence: "Life groups" becomes "life groups", but "Connect Groups" is left alone.
export const lower = (s) => (/^[A-Z][a-z\s]*$/.test(s) ? s.toLowerCase() : s);
