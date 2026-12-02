// The site's menu (R2), read for the header: Home first, then pages and folders in the order the church set. Moved here so the
// page editor's routes and the header draw the same menu. Pages that were deleted are left out. The public site (R12) will also
// leave out pages that aren't published; this draws drafts, for the preview.
import { getSetting } from '../db.js';

export const MENU = { top: 6, folder: 6, label: 40, key: 12 };
export const MENU_KEY = 'site_menu';
export const MAX_ROWS = 200;
const parse = (s, fallback) => { try { return JSON.parse(s); } catch { return fallback; } };

export const livePages = (db) => db.prepare(`SELECT id, slug, nav FROM site_pages WHERE deleted_at IS NULL ORDER BY COALESCE(json_extract(nav, '$.sort'), 9999), slug LIMIT ${MAX_ROWS}`).all();

// The menu as stored, with pages that were deleted (or never existed) quietly left out and nothing listed twice.
// With nothing stored yet: the pages marked "in the menu" in the old nav field, or else the first few main pages.
export function readMenu(db) {
  const live = livePages(db);
  const home = live.find((p) => p.slug === '');
  const known = new Set(live.filter((p) => p.slug !== '').map((p) => p.id));
  const stored = getSetting(db, MENU_KEY, null);
  if (!stored || !Array.isArray(stored.items)) {
    let ids = live.filter((p) => p.slug !== '' && parse(p.nav, {}).show).map((p) => p.id);
    if (!ids.length) ids = live.filter((p) => p.slug !== '' && !p.slug.startsWith('locations/')).map((p) => p.id);
    return { stored: false, rev: 0, items: ids.slice(0, MENU.top).map((id) => ({ type: 'page', id })), homeId: home?.id ?? null };
  }
  const seen = new Set();
  const take = (id) => (known.has(id) && !seen.has(id) ? (seen.add(id), true) : false);
  const items = [];
  for (const it of stored.items) {
    if (it.type === 'folder') items.push({ type: 'folder', key: it.key, label: it.label, children: (it.children || []).filter(take).map((id) => id) });
    else if (take(it.id)) items.push({ type: 'page', id: it.id });
  }
  return { stored: true, rev: Number.isInteger(stored.rev) ? stored.rev : 1, items, homeId: home?.id ?? null };
}

// What the header draws: plain words and site paths, nothing else. A folder with no pages in it is dropped.
export function headerMenu(db) {
  const m = readMenu(db);
  const rows = db.prepare('SELECT id, slug, title, nav FROM site_pages WHERE deleted_at IS NULL LIMIT 400').all();
  const by = new Map(rows.map((p) => [p.id, p]));
  const entry = (id) => {
    const p = by.get(id);
    return p ? { label: String(parse(p.nav, {}).label || '').trim() || p.title, href: `/${p.slug}` } : null;
  };
  const items = [];
  for (const it of m.items) {
    if (it.type === 'folder') {
      const kids = it.children.map(entry).filter(Boolean);
      if (kids.length) items.push({ label: it.label, children: kids });
    } else { const e = entry(it.id); if (e) items.push(e); }
  }
  const home = m.homeId != null ? by.get(m.homeId) : null;
  return { home: home ? { label: 'Home', href: '/' } : null, items };
}
