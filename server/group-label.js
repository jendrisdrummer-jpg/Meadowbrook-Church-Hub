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

// For the middle of a sentence: "Life groups" becomes "life groups", but "Connect Groups" is left alone.
export const lower = (s) => (/^[A-Z][a-z\s]*$/.test(s) ? s.toLowerCase() : s);
