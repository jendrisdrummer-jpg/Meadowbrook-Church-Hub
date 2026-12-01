// The website's Settings (R7): General (name, logo, favicon, announcement bar, contact, social, app links) and SEO (title pattern,
// default description, share picture, hide from search). One document in the church's `settings` table with a version number, so
// two people can't overwrite each other. Every route is for accounts with the "Edit the website" switch (and admins).
import { Router } from 'express';
import { requireSiteEditor } from '../auth.js';
import { getSetting, setSetting } from '../db.js';
import { bad, int, audit } from '../http.js';
import { cleanSiteSettings, SITE_LIMITS, SOCIALS, APPS, DEFAULT_PATTERN } from '../../public/js/site/site-settings.js';
import { readSiteSettings, SETTINGS_KEY } from '../site/settings.js';
import { shapeAsset } from './site-images.js';

export default function siteSettingsRoutes(db) {
  const r = Router();
  const photo = (name) => (name ? db.prepare('SELECT * FROM site_assets WHERE name = ?').get(name) : null);
  const shape = () => {
    const s = readSiteSettings(db);
    const one = (n) => { const a = photo(n); return a ? shapeAsset(a) : null; };
    return {
      ...s,
      church: String(getSetting(db, 'church_name', '') || ''),
      photos: { logo: one(s.general.logo), favicon: one(s.general.favicon), share_image: one(s.seo.share_image) },
      limits: SITE_LIMITS, socials: SOCIALS, apps: APPS, default_pattern: DEFAULT_PATTERN,
    };
  };

  r.get('/site/settings', requireSiteEditor, (_req, res) => res.json(shape()));

  // Send `general` and/or `seo` (only the parts you send are changed) and the `rev` you started from.
  r.put('/site/settings', requireSiteEditor, (req, res) => {
    const b = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {};
    const rev = int(b.rev, 'Version');
    if (rev == null) throw bad('Please send the version you started from.');
    if (b.general === undefined && b.seo === undefined) throw bad('There is nothing to save.');
    const cur = readSiteSettings(db);
    if (rev !== cur.rev) return res.status(409).json({ error: 'Someone else changed these settings. We’ve loaded their version; please make your change again.', ...shape() });
    const { value, errors } = cleanSiteSettings({ general: b.general, seo: b.seo }, { general: cur.general, seo: cur.seo }, (n) => { const a = photo(n); return a ? { width: a.width, height: a.height } : null; });
    if (Object.keys(errors).length) return res.status(400).json({ error: Object.values(errors)[0], errors });
    const next = cur.rev + 1;
    setSetting(db, SETTINGS_KEY, { v: 1, rev: next, general: value.general, seo: value.seo });
    // What changed, field by field (these are all public facts, so the values are safe to record; not the whole document).
    const changed = {};
    const walk = (a, z, path) => {
      for (const k of Object.keys(z)) {
        if (z[k] && typeof z[k] === 'object') walk(a[k] || {}, z[k], `${path}${k}.`);
        else if (a[k] !== z[k]) changed[`${path}${k}`] = { from: a[k], to: z[k] };
      }
    };
    walk(cur.general, value.general, 'general.');
    walk(cur.seo, value.seo, 'seo.');
    if (Object.keys(changed).length) audit(db, req, 'site.settings', { rev: next, changed });
    res.json(shape());
  });
  return r;
}
