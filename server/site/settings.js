// Reading the site's own settings (R7) from the church's `settings` table (key `site_settings`). Per-church values live there,
// never in code. Anything stored is re-checked on the way out (an older or hand-edited value can't break a page).
import { getSetting } from '../db.js';
import { DEFAULTS, cleanSiteSettings } from '../../public/js/site/site-settings.js';

export const SETTINGS_KEY = 'site_settings';

export function readSiteSettings(db) {
  const stored = getSetting(db, SETTINGS_KEY, null);
  const base = structuredClone(DEFAULTS);
  const exists = (name) => { const a = db.prepare('SELECT width, height FROM site_assets WHERE name = ?').get(name); return a ? { width: a.width, height: a.height } : null; };
  // Squareness was checked when saved; here only that the photo still exists.
  const { value } = cleanSiteSettings(stored && typeof stored === 'object' ? { general: stored.general, seo: stored.seo } : {}, base, (n) => { const a = exists(n); return a ? { width: 1, height: 1 } : null; });
  return { rev: Number.isInteger(stored?.rev) ? stored.rev : 0, ...value };
}

// Which photo names the settings hold, labelled for "Used on ..." (so a photo in use here can't be deleted).
export function settingsPhotoUse(db) {
  const s = readSiteSettings(db);
  return { 'the site logo': s.general.logo, 'the favicon': s.general.favicon, 'the share picture': s.seo.share_image };
}
export const siteName = (db, s = readSiteSettings(db)) => s.general.name || String(getSetting(db, 'church_name', '') || '');
