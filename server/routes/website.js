// The website builder's editor API: the page list, starter pages, rename, soft delete and restore, and the
// draft of each page (W2). Every route is for accounts with the "Edit the website" switch (and admins).
// Pages are JSON documents checked against the block registry on every save; the client's JSON is never
// trusted. Publishing, pictures and the public site arrive in later steps.
import { Router } from 'express';
import { requireSiteEditor } from '../auth.js';
import { getSetting } from '../db.js';
import { HttpError, bad, notFound, int, str, audit } from '../http.js';
import {
  LIMITS, PAGE_TEMPLATES, byteLength, STARTER_SET, cleanDoc, cleanText, buildTemplate, templateTitle, slugProblem, slugify, publishWarnings,
} from '../../public/js/site/registry.js';

const MAX_ROWS = 200; // live and deleted pages together, so the list is always complete
const tooBig = () => new HttpError(413, `That page is too big (the limit is ${LIMITS.docBytes / 1024} KB). Try moving some of it to another page.`);

export default function websiteRoutes(db) {
  const r = Router();

  const ctx = () => ({ assets: db.prepare('SELECT name FROM site_assets LIMIT 5000').all().map((a) => a.name), campuses: db.prepare('SELECT id FROM campuses').all().map((c) => c.id) });
  const church = () => String(getSetting(db, 'church_name', '') || '');
  const liveCount = () => db.prepare('SELECT COUNT(*) n FROM site_pages WHERE deleted_at IS NULL').get().n;
  const parse = (s, fallback) => { try { return JSON.parse(s); } catch { return fallback; } };
  const pageId = (req) => {
    const id = int(req.params.id, 'Page');
    const row = id == null ? null : db.prepare('SELECT * FROM site_pages WHERE id = ?').get(id);
    if (!row) throw notFound('That page');
    return row;
  };
  const shape = (p) => ({
    id: p.id, slug: p.slug, title: p.title, campus_id: p.campus_id, nav: parse(p.nav, {}), seo: parse(p.seo, {}),
    draft_rev: p.draft_rev, draft_at: p.draft_at, published: p.published != null, published_at: p.published_at, deleted: p.deleted_at != null,
  });
  const campusOrNull = (v) => {
    const id = int(v, 'Campus');
    if (id == null) return null;
    const c = db.prepare('SELECT id, name, short_name FROM campuses WHERE id = ? AND active = 1').get(id);
    if (!c) throw bad('That campus wasn’t found.');
    return c;
  };
  const cleanSlug = (v) => str(v, LIMITS.slug + 10).toLowerCase().replace(/^\/+|\/+$/g, '');
  const checkSlug = (slug, selfId = null) => {
    const problem = slugProblem(slug);
    if (problem) throw bad(problem);
    const other = db.prepare('SELECT id, deleted_at FROM site_pages WHERE slug = ?').get(slug);
    if (other && other.id !== selfId) throw new HttpError(409, other.deleted_at ? 'A deleted page uses that address. Restore that page, or choose another address.' : 'Another page already uses that address. Please choose another.');
  };
  const cleanNav = (v, was = {}) => {
    const n = v && typeof v === 'object' ? v : {};
    const sort = int(n.sort ?? was.sort ?? 0, 'Menu order');
    return { show: n.show === undefined ? Boolean(was.show) : n.show === true, label: cleanText(n.label ?? was.label ?? '', 40), sort: Math.min(999, Math.max(0, sort ?? 0)) };
  };
  const cleanSeo = (v, was = {}) => {
    const s = v && typeof v === 'object' ? v : {};
    return { title: cleanText(s.title ?? was.title ?? '', 160), description: cleanText(s.description ?? was.description ?? '', 300), noindex: s.noindex === undefined ? Boolean(was.noindex) : s.noindex === true };
  };
  const draftJson = (doc) => {
    const out = JSON.stringify(doc);
    if (byteLength(out) > LIMITS.docBytes) throw tooBig();
    return out;
  };

  function insertPage({ title, slug, campus, template, user, sort = 900 }) {
    const campusName = campus ? campus.short_name || campus.name : '';
    const doc = buildTemplate(template, { church: church(), campus: campusName });
    const id = Number(db.prepare('INSERT INTO site_pages (slug, title, campus_id, draft, draft_at, draft_by, nav) VALUES (?, ?, ?, ?, datetime(\'now\'), ?, ?)')
      .run(slug, title, campus ? campus.id : null, draftJson(doc), user ?? null, JSON.stringify({ show: false, label: '', sort })).lastInsertRowid);
    return id;
  }

  // What the Website page asks first: whether any pages exist yet.
  r.get('/site/status', requireSiteEditor, (_req, res) => {
    res.json({ built: liveCount() > 0 });
  });

  // The Website Overview (R1): what the status card needs in one request, never the page documents. The warnings
  // are the same "before you publish" lines the editor uses; the fold check is for the Home page only.
  r.get('/site/overview', requireSiteEditor, (_req, res) => {
    const rows = db.prepare(`SELECT id, slug, title, draft, draft_at, draft_by, published IS NOT NULL AS live, published_at FROM site_pages WHERE deleted_at IS NULL
      ORDER BY slug != '', COALESCE(json_extract(nav, '$.sort'), 9999), slug LIMIT ${MAX_ROWS}`).all();
    const warnings = [];
    let planButtonInView = null;
    for (const p of rows) {
      const doc = parse(p.draft, { v: 1, sections: [] });
      for (const text of publishWarnings(doc)) if (warnings.length < 60) warnings.push({ id: p.id, title: p.title, text });
      if (p.slug === '') {
        // Is a "Plan your visit" button in the first section, so it shows on a phone without scrolling?
        const hasPlan = (blocks) => (blocks || []).some((b) => (b.type === 'button' && b.props?.link === '/plan-your-visit') || (b.type === 'columns' && (b.props?.cols || []).some(hasPlan)));
        planButtonInView = hasPlan(doc.sections?.[0]?.blocks);
      }
    }
    const last = rows.filter((p) => p.draft_at).sort((a, b) => (a.draft_at < b.draft_at ? 1 : -1))[0];
    // A name from People, never an email.
    const who = last?.draft_by ? db.prepare("SELECT TRIM(COALESCE(pe.first_name, '') || ' ' || COALESCE(pe.last_name, '')) name FROM users u LEFT JOIN people pe ON pe.id = u.person_id WHERE u.id = ?").get(last.draft_by) : null;
    res.json({
      church: church(),
      pages: rows.map((p) => ({ id: p.id, slug: p.slug, title: p.title, draft_at: p.draft_at, published: Boolean(p.live), published_at: p.published_at })),
      published_count: rows.filter((p) => p.live).length,
      last_saved: last ? { at: last.draft_at, by: who?.name || '' } : null,
      warnings,
      plan_button_in_view: planButtonInView,
    });
  });

  // The starter pages the editor can start from (names only; the content is built when a page is made).
  r.get('/site/templates', requireSiteEditor, (_req, res) => {
    res.json(Object.entries(PAGE_TEMPLATES).map(([id, t]) => ({ id, title: templateTitle(id), blurb: t.blurb, campus: Boolean(t.campus), slug: t.slug })));
  });

  r.get('/site/pages', requireSiteEditor, (_req, res) => {
    const rows = db.prepare(`SELECT p.*, c.short_name campus_short, c.name campus_name FROM site_pages p LEFT JOIN campuses c ON c.id = p.campus_id
      ORDER BY p.deleted_at IS NOT NULL, p.slug != '', COALESCE(json_extract(p.nav, '$.sort'), 9999), p.slug LIMIT ${MAX_ROWS}`).all();
    res.json(rows.map((p) => ({ ...shape(p), campus: p.campus_id ? p.campus_short || p.campus_name : null })));
  });

  r.post('/site/pages', requireSiteEditor, (req, res) => {
    const b = req.body || {};
    const template = str(b.template, 40) || 'blank';
    if (!Object.hasOwn(PAGE_TEMPLATES, template)) throw bad('Please choose one of the starter pages.');
    const t = PAGE_TEMPLATES[template];
    const campus = campusOrNull(b.campus_id);
    if (t.campus && !campus) throw bad('Please choose which campus this page is for.');
    const title = cleanText(b.title, LIMITS.title) || templateTitle(template, { church: church(), campus: campus ? campus.short_name || campus.name : '' });
    const slug = b.slug !== undefined ? cleanSlug(b.slug) : t.slug ?? (t.campus ? `locations/${slugify(campus.short_name || campus.name)}` : slugify(title));
    if (b.slug === undefined && !t.campus && t.slug == null && !slug) throw bad('Please give the page a title or an address.');
    checkSlug(slug);
    if (liveCount() >= LIMITS.pages) throw bad(`A site can have ${LIMITS.pages} pages. Delete one you don’t need first.`);
    if (db.prepare('SELECT COUNT(*) n FROM site_pages').get().n >= MAX_ROWS) throw bad('There are too many deleted pages kept. Please ask an admin to tidy them.');
    const id = insertPage({ title, slug, campus, template, user: req.user.id });
    audit(db, req, 'site.page', { action: 'create', id, slug, template });
    res.status(201).json({ id, slug });
  });

  // "Create my starter pages": every starter page the site doesn't have yet (and one page per campus when
  // there are two or more). Pages that already exist, deleted ones included, are left alone.
  r.post('/site/starter', requireSiteEditor, (req, res) => {
    const campuses = db.prepare('SELECT id, name, short_name FROM campuses WHERE active = 1 ORDER BY sort, id LIMIT 12').all();
    // Menu order: the main pages in sequence, with each campus’s page right after Times and locations.
    const plan = STARTER_SET.map((tid, i) => ({ template: tid, campus: null, sort: (i + 1) * 10 }));
    if (campuses.length >= 2) campuses.forEach((c, i) => plan.push({ template: 'campus', campus: c, sort: (STARTER_SET.indexOf('times-and-locations') + 1) * 10 + 1 + i }));
    const created = [];
    let skipped = 0;
    db.exec('BEGIN');
    try {
      for (const item of plan) {
        const t = PAGE_TEMPLATES[item.template];
        const name = item.campus ? item.campus.short_name || item.campus.name : '';
        const slug = t.campus ? `locations/${slugify(name)}` : t.slug;
        if (slugProblem(slug) || db.prepare('SELECT 1 FROM site_pages WHERE slug = ?').get(slug)) { skipped++; continue; }
        if (liveCount() >= LIMITS.pages || db.prepare('SELECT COUNT(*) n FROM site_pages').get().n >= MAX_ROWS) { skipped++; continue; }
        const title = templateTitle(item.template, { church: church(), campus: name });
        created.push({ id: insertPage({ title, slug, campus: item.campus, template: item.template, user: req.user.id, sort: item.sort }), slug, title });
      }
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; }
    if (created.length) audit(db, req, 'site.page', { action: 'starter', created: created.map((c) => c.slug) });
    res.status(created.length ? 201 : 200).json({ created, skipped });
  });

  r.get('/site/pages/:id', requireSiteEditor, (req, res) => {
    const p = pageId(req);
    // Who saved the draft last (a name from People, never an email), so the editor can say so when it asks about restoring.
    const who = p.draft_by ? db.prepare("SELECT TRIM(COALESCE(pe.first_name, '') || ' ' || COALESCE(pe.last_name, '')) name FROM users u LEFT JOIN people pe ON pe.id = u.person_id WHERE u.id = ?").get(p.draft_by) : null;
    res.json({ ...shape(p), draft: parse(p.draft, { v: 1, sections: [] }), draft_by_name: who?.name || '' });
  });

  r.patch('/site/pages/:id', requireSiteEditor, (req, res) => {
    const p = pageId(req);
    const b = req.body || {};
    const next = { title: p.title, slug: p.slug, campus_id: p.campus_id, nav: parse(p.nav, {}), seo: parse(p.seo, {}) };
    if (b.title !== undefined) {
      next.title = cleanText(b.title, LIMITS.title);
      if (!next.title) throw bad('A page needs a title.');
    }
    if (b.slug !== undefined) {
      next.slug = cleanSlug(b.slug);
      if (p.slug === '' && next.slug !== '') throw bad('The home page always lives at the front address, so its address can’t change.');
      if (p.slug !== '' && next.slug === '') throw bad('Only the home page can use the front address.');
      if (next.slug !== p.slug) checkSlug(next.slug, p.id);
    }
    if (b.campus_id !== undefined) next.campus_id = campusOrNull(b.campus_id)?.id ?? null;
    if (b.nav !== undefined) next.nav = cleanNav(b.nav, next.nav);
    if (b.seo !== undefined) next.seo = cleanSeo(b.seo, next.seo);
    db.prepare('UPDATE site_pages SET title = ?, slug = ?, campus_id = ?, nav = ?, seo = ? WHERE id = ?')
      .run(next.title, next.slug, next.campus_id, JSON.stringify(next.nav), JSON.stringify(next.seo), p.id);
    // One line for the whole change: what each changed field was and became.
    const was = { title: p.title, slug: p.slug, campus_id: p.campus_id, nav: parse(p.nav, {}), seo: parse(p.seo, {}) };
    const changed = {};
    for (const k of Object.keys(was)) if (JSON.stringify(was[k]) !== JSON.stringify(next[k])) changed[k] = { from: was[k], to: next[k] };
    if (Object.keys(changed).length) audit(db, req, 'site.page', { action: 'update', id: p.id, changed });
    res.json(shape(db.prepare('SELECT * FROM site_pages WHERE id = ?').get(p.id)));
  });

  r.delete('/site/pages/:id', requireSiteEditor, (req, res) => {
    const p = pageId(req);
    if (p.slug === '') throw bad('The home page can’t be deleted. You can rename it or change what’s on it.');
    if (!p.deleted_at) {
      db.prepare("UPDATE site_pages SET deleted_at = datetime('now') WHERE id = ?").run(p.id);
      audit(db, req, 'site.page', { action: 'delete', id: p.id, slug: p.slug });
    }
    res.json({ ok: true });
  });

  r.post('/site/pages/:id/restore', requireSiteEditor, (req, res) => {
    const p = pageId(req);
    if (p.deleted_at) {
      if (liveCount() >= LIMITS.pages) throw bad(`A site can have ${LIMITS.pages} pages. Delete one you don’t need first.`);
      db.prepare('UPDATE site_pages SET deleted_at = NULL WHERE id = ?').run(p.id);
      audit(db, req, 'site.page', { action: 'restore', id: p.id, slug: p.slug });
    }
    res.json(shape(db.prepare('SELECT * FROM site_pages WHERE id = ?').get(p.id)));
  });

  // Saves the draft. The document is rebuilt by cleanDoc (what comes back is what was kept); `rev` is the
  // version the editor started from, and a save from an older one is refused so nobody overwrites a colleague.
  r.put('/site/pages/:id/draft', requireSiteEditor, (req, res) => {
    const p = pageId(req);
    if (p.deleted_at) throw bad('That page was deleted. Restore it to edit it.');
    const b = req.body || {};
    const rev = int(b.rev, 'Version');
    if (rev == null) throw bad('Please send the version you started from.');
    if (!b.doc || typeof b.doc !== 'object' || Array.isArray(b.doc)) throw bad('There is nothing to save.');
    if (byteLength(JSON.stringify(b.doc)) > LIMITS.docBytes) throw tooBig();
    const { doc, problems } = cleanDoc(b.doc, ctx());
    const json = draftJson(doc);
    const out = db.prepare("UPDATE site_pages SET draft = ?, draft_rev = draft_rev + 1, draft_at = datetime('now'), draft_by = ? WHERE id = ? AND draft_rev = ?").run(json, req.user.id, p.id, rev);
    if (!out.changes) {
      const cur = db.prepare('SELECT draft_rev FROM site_pages WHERE id = ?').get(p.id).draft_rev;
      return res.status(409).json({ error: 'Someone else changed this page. Reload to see their changes; yours are kept on this computer.', rev: cur });
    }
    res.json({ rev: rev + 1, doc, problems });
  });

  return r;
}
