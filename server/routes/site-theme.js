// The website's Theme (R8): the look in use (a starter theme plus the church's changes), the church's own saved themes, and the
// stylesheet that look becomes. Every route is for accounts with the "Edit the website" switch (and admins); every write
// carries the version it started from, so two people can't overwrite each other. The browser's values are only ever checked
// choices (cleanLook): a name from a fixed list, a number or a #rrggbb colour, never free CSS.
import { Router } from 'express';
import { requireSiteEditor } from '../auth.js';
import { bad, notFound, audit } from '../http.js';
import { cleanText } from '../../public/js/site/registry.js';
import { PRESETS, PRESET_ORDER, LIMITS, LOOK_KEYS, presetLook, cleanLook, derive, checkSchemes } from '../../public/js/site/theme.js';
import { readTheme, writeTheme, churchBrand, newMineId, isMineId } from '../site/theme.js';
import { signFile } from '../site/file-token.js';
import { THEMES, THEME_ORDER } from '../../public/js/site/themes/index.js';

export const cssUrl = (db, rev) => `/site/theme.css?v=${rev}&t=${signFile(db, 'css:theme')}`;

export default function siteThemeRoutes(db) {
  const r = Router();
  const shape = (t = readTheme(db)) => {
    const brand = churchBrand(db);
    const d = derive(t.active, brand);
    return {
      rev: t.rev, theme: t.theme, themes: THEME_ORDER.map((id) => ({ id, name: THEMES[id].name, tagline: THEMES[id].tagline, suits: THEMES[id].suits })), active: t.active, mine_id: t.mine_id, mine: t.mine, church_brand: brand,
      notes: d.notes, // plain words about any colour that was moved to a readable shade
      starters: PRESET_ORDER.map((id) => ({ id, name: PRESETS[id].name, tagline: PRESETS[id].tagline })),
      limits: LIMITS, css: cssUrl(db, t.rev),
    };
  };
  // The version the person started from must be the current one, or nothing is changed.
  const current = (req, res) => {
    const rev = req.body?.rev;
    if (!Number.isInteger(rev)) throw bad('Please send the version you started from.');
    const t = readTheme(db);
    if (rev !== t.rev) { res.status(409).json({ error: 'Someone else changed the theme. We’ve loaded their version; please make your change again.', ...shape(t) }); return null; }
    return t;
  };
  const save = (t) => { t.rev += 1; writeTheme(db, t); return t; };
  const name = (v) => {
    if (typeof v !== 'string') throw bad('Please give your theme a name.');
    const n = cleanText(v, LIMITS.name);
    if (!n) throw bad('Please give your theme a name.');
    if (typeof v === 'string' && v.trim().length > LIMITS.name) throw bad(`A theme name can be up to ${LIMITS.name} characters.`);
    return n;
  };
  const room = (t) => { if (t.mine.length >= LIMITS.mine) throw bad(`You can keep ${LIMITS.mine} of your own themes. Delete one you don’t use to make room.`); };

  r.get('/site/theme', requireSiteEditor, (_req, res) => res.json(shape()));

  // Change the look in use (only the fields sent). If it came from one of the church's saved themes, that theme changes too.
  r.put('/site/theme', requireSiteEditor, (req, res) => {
    const t = current(req, res);
    if (!t) return;
    const input = req.body?.look;
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw bad('There is nothing to save.');
    const { value, errors } = cleanLook(input, t.active);
    if (Object.keys(errors).length) return res.status(400).json({ error: Object.values(errors)[0], errors });
    // Colours must read well whatever was chosen (they are moved to a safe shade, so this only guards the code itself).
    if (checkSchemes(derive(value, churchBrand(db))).length) throw bad('Those choices can’t be made readable. Please try different ones.');
    const changed = {};
    for (const k of LOOK_KEYS) if (t.active[k] !== value[k]) changed[k] = { from: t.active[k], to: value[k] };
    t.active = value;
    if (t.mine_id) { const m = t.mine.find((x) => x.id === t.mine_id); if (m) m.look = structuredClone(value); }
    save(t);
    if (Object.keys(changed).length) audit(db, req, 'site.theme', { action: 'change', rev: t.rev, mine: t.mine_id, changed });
    res.json(shape(t));
  });

  // "Use this theme": a starter theme (the church's own colour is kept) or one of the church's saved themes.
  r.post('/site/theme/use', requireSiteEditor, (req, res) => {
    const t = current(req, res);
    if (!t) return;
    const { preset, mine } = req.body;
    let look; let label; let mineId = null;
    if (typeof preset === 'string' && Object.hasOwn(PRESETS, preset)) { look = presetLook(preset, t.active.brand); label = PRESETS[preset].name; }
    else if (isMineId(mine) && t.mine.some((m) => m.id === mine)) { const m = t.mine.find((x) => x.id === mine); look = structuredClone(m.look); label = m.name; mineId = m.id; }
    else throw bad('Please choose one of the themes.');
    t.active = look; t.mine_id = mineId;
    save(t);
    audit(db, req, 'site.theme', { action: 'use', rev: t.rev, theme: label, mine: mineId });
    res.json(shape(t));
  });

  // "Make my own": a named copy of the look in use, which then becomes the one being edited.
  r.post('/site/theme/mine', requireSiteEditor, (req, res) => {
    const t = current(req, res);
    if (!t) return;
    const label = name(req.body.name);
    room(t);
    let id = newMineId();
    while (t.mine.some((m) => m.id === id)) id = newMineId();
    t.mine.push({ id, name: label, look: structuredClone(t.active) });
    t.mine_id = id;
    save(t);
    audit(db, req, 'site.theme', { action: 'make', rev: t.rev, theme: label, from: PRESETS[t.active.preset].name });
    res.json(shape(t));
  });

  r.patch('/site/theme/mine/:id', requireSiteEditor, (req, res) => {
    const t = current(req, res);
    if (!t) return;
    const m = t.mine.find((x) => x.id === req.params.id);
    if (!m) throw notFound('That theme');
    const was = m.name;
    m.name = name(req.body.name);
    save(t);
    audit(db, req, 'site.theme', { action: 'rename', rev: t.rev, from: was, to: m.name });
    res.json(shape(t));
  });

  r.post('/site/theme/mine/:id/duplicate', requireSiteEditor, (req, res) => {
    const t = current(req, res);
    if (!t) return;
    const m = t.mine.find((x) => x.id === req.params.id);
    if (!m) throw notFound('That theme');
    room(t);
    let cid = newMineId();
    while (t.mine.some((x) => x.id === cid)) cid = newMineId();
    const copy = { id: cid, name: cleanText(`${m.name} copy`, LIMITS.name), look: structuredClone(m.look) };
    t.mine.push(copy);
    save(t);
    audit(db, req, 'site.theme', { action: 'duplicate', rev: t.rev, from: m.name, to: copy.name });
    res.json(shape(t));
  });

  // The theme in use can't be deleted (the site would lose its look); switch first.
  r.delete('/site/theme/mine/:id', requireSiteEditor, (req, res) => {
    const t = current(req, res);
    if (!t) return;
    const m = t.mine.find((x) => x.id === req.params.id);
    if (!m) throw notFound('That theme');
    if (t.mine_id === m.id) throw bad('That theme is in use. Choose another theme first, then you can delete this one.');
    t.mine = t.mine.filter((x) => x.id !== m.id);
    save(t);
    audit(db, req, 'site.theme', { action: 'delete', rev: t.rev, theme: m.name });
    res.json(shape(t));
  });
  return r;
}
