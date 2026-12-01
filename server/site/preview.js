// "/site-preview/<address>": a page's DRAFT drawn as a real web page, for the people who build the site.
// It lives on the Hub's own host, needs a signed-in account with the Edit the website switch (admins
// included), is never indexed, and loads no scripts. The same renderer will draw the public site.
import { Router } from 'express';
import { canEditSite } from '../auth.js';
import { getSetting } from '../db.js';
import { html, raw } from '../../public/js/escape.js';
import { renderPage, renderAnnouncement } from '../../public/js/site/render.js';
import { pageTitle } from '../../public/js/site/site-settings.js';
import { readSiteSettings, siteName } from './settings.js';
import { signFile } from './file-token.js';
import { isSlug } from '../../public/js/site/registry.js';
import { assetMap } from './asset-map.js';

// Stylesheet only from this site, pictures from this site, nothing else; and only the Hub may frame it.
const BASE = "style-src 'self'; img-src 'self'; font-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'";
const CSP = `default-src 'none'; ${BASE}; sandbox allow-popups allow-popups-to-escape-sandbox`;
// The editor's canvas (?edit=1) also runs this site's own editor script (no inline script), in a sandbox that
// allows scripts but not same-origin: it can only talk to the editor through postMessage.
const CSP_EDIT = `default-src 'none'; script-src 'self'; ${BASE}; sandbox allow-scripts`;

// `site` (R7): { bar, icon, noindex } the announcement bar above the page, the favicon's address, and whether the whole site asks to be left out of search.
function document(title, body, ribbon, edit = false, embed = false, site = {}) {
  const icon = site.icon ? html`<link rel="icon" href="${site.icon}">` : '';
  const bar = raw(site.bar || '');
  if (edit) {
    return html`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow"><title>${title}</title>${icon}<link rel="stylesheet" href="/site/site.css"><link rel="stylesheet" href="/site/edit.css"></head>
<body class="editing">${bar}<main id="main">${raw(body)}</main><script src="/js/site/edit-rich.js"></script><script src="/js/site/edit.js"></script></body></html>`.toString();
  }
  // ?embed=1: the Website Overview's small pictures of the page. Same page, no ribbon or skip link, never clickable there.
  if (embed) {
    return html`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow"><title>${title}</title>${icon}<link rel="stylesheet" href="/site/site.css"></head>
<body>${bar}<main id="main">${raw(body)}</main></body></html>`.toString();
  }
  return html`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow"><title>${title}</title>${icon}<link rel="stylesheet" href="/site/site.css"></head>
<body><a class="skip" href="#main">Skip to the page</a><div class="preview-ribbon" role="note">Preview, not public <span>${ribbon}</span></div>${bar}
<main id="main">${raw(body)}</main></body></html>`.toString();
}

export default function previewRoutes(db) {
  const r = Router();
  const send = (res, status, page, edit = false) => {
    res.status(status).set({ 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': edit ? CSP_EDIT : CSP, 'X-Robots-Tag': 'noindex, nofollow', 'Cache-Control': 'no-store' }).send(page);
  };
  const note = (title, line) => `<section class="sec scheme-light sp-l"><div class="sec-in"><h1>${title}</h1><p>${line}</p></div></section>`;

  r.get(/^\/site-preview(?:\/(.*))?$/, (req, res) => {
    // Plain words, no page content, for anyone who isn't allowed.
    if (!req.user) return send(res, 401, document('Please sign in', note('Please sign in', 'Sign in to the Hub, then open this page again.'), ''));
    if (!canEditSite(req.user)) return send(res, 403, document('No access', note('This page is for the website team', 'Ask an admin for the Edit the website switch.'), ''));
    let slug;
    try { slug = decodeURIComponent(req.params[0] ?? '').replace(/\/+$/, '').toLowerCase(); } catch { slug = null; }
    const row = slug != null && (slug === '' || isSlug(slug)) ? db.prepare('SELECT * FROM site_pages WHERE slug = ? AND deleted_at IS NULL').get(slug) : null;
    const church = String(getSetting(db, 'church_name', '') || 'Church');
    if (!row) return send(res, 404, document('Page not found', note('That page isn’t here', 'There is no page at this address yet. Add it from the Website page in the Hub.'), church));
    let doc;
    try { doc = JSON.parse(row.draft); } catch { doc = { v: 1, sections: [] }; }
    // ?edit=1 is the editor's canvas: the same page with handles, drawn again by the editor as it changes.
    const edit = req.query.edit === '1';
    // The site's own settings (R7): its name, the title pattern, the favicon and the announcement bar.
    const cfg = readSiteSettings(db);
    const name = siteName(db, cfg) || church;
    const fav = cfg.general.favicon ? db.prepare('SELECT name, rev FROM site_assets WHERE name = ?').get(cfg.general.favicon) : null;
    const site = { bar: renderAnnouncement(cfg.general, { base: '/site-preview' }), icon: fav ? `/uploads/site/${fav.name}-800?v=${fav.rev}&t=${signFile(db, fav.name)}` : '' };
    const { html: body } = renderPage(doc, { name }, { assets: assetMap(db, doc) }, { base: '/site-preview', edit });
    send(res, 200, document(pageTitle(cfg.seo.title_pattern, { page: row.title, church: name, home: row.slug === '' }), body, `Draft of “${row.title}”`, edit, !edit && req.query.embed === '1', site), edit);
  });
  return r;
}
