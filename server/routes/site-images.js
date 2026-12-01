// The website's photo library (R6): upload, list, describe, replace and delete, plus the guarded route that serves the files.
// Every route is for accounts with the "Edit the website" switch (and admins). A church has one website, so photos belong
// to the site, not to a campus (like pages, there is no campus scoping to apply). Nothing from the browser is trusted: the
// type is decided from the file's own bytes, the file is rebuilt without its metadata (server/site/images.js), the stored
// name is random (never the file name sent), and only resized copies are kept, never the original.
import { Router } from 'express';
import express from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { requireSiteEditor, canEditSite } from '../auth.js';
import { HttpError, bad, notFound, int, audit } from '../http.js';
import { publicDemoOn } from '../demo-profile.js';
import { createLimiter } from '../ratelimit.js';
import { inspectImage, ImageProblem, IMAGE_LIMITS, IMAGE_TYPES } from '../site/images.js';
import { cleanText } from '../../public/js/site/registry.js';
import { signFile, verifyFile } from '../site/file-token.js';

export const MAX_PHOTOS = 500;
export const CROPS = ['', 'square', '4-3', '16-9', '3-4'];
const NAME = /^[a-z0-9]{8,40}$/;
const WHERE_LIMIT = 40;
const FILE_RE = /^([a-z0-9]{8,40})-(800|1920)$/;
const parse = (s, fallback) => { try { return JSON.parse(s); } catch { return fallback; } };

// What the browser is told about a photo (never who uploaded it, never a file path).
export const shapeAsset = (a, used = [], token = '') => ({
  id: a.id, name: a.name, title: a.title || 'Photo', width: a.width, height: a.height, bytes: (a.bytes || 0) + (a.small_bytes || 0),
  small: Boolean(a.small_ext), description: a.alt || '', decorative: Boolean(a.decorative), focal: [a.focal_x, a.focal_y], crop: a.crop || '',
  rev: a.rev, created_at: a.created_at, needs_description: !a.decorative && !String(a.alt || '').trim(),
  used_on: used, token,
});

// Where each photo is used: the pages' drafts (picture blocks, galleries, section backgrounds), the published copy of a page
// (a photo a visitor can see must not be deleted just because the draft moved on), the drafts of deleted pages (they can be
// brought back), and, from R7, the site settings (logo, favicon, share picture). Returns Map(name -> [{ id, title, note? }])
// (pages; note is 'published' or 'deleted' when that is the only place it is) and Map(name -> [labels]) (settings).
// Rollback snapshots (site_publishes) are not counted yet; R12 decides how they hold photos.
export function assetUsage(db, settingsUse = {}) {
  const pages = new Map();
  const add = (name, p, note) => {
    if (typeof name !== 'string' || !name) return;
    if (!pages.has(name)) pages.set(name, []);
    const list = pages.get(name);
    const was = list.find((x) => x.id === p.id);
    if (was) { if (was.note && (!note || was.note === 'deleted')) delete was.note; return; } // a draft use beats a note
    if (list.length < WHERE_LIMIT) list.push(note ? { id: p.id, title: p.title, note } : { id: p.id, title: p.title });
  };
  const scan = (raw, p, note) => {
    const doc = parse(raw, { sections: [] });
    const walk = (blocks) => {
      for (const b of Array.isArray(blocks) ? blocks : []) {
        if (b?.type === 'image') add(b.props?.asset, p, note);
        else if (b?.type === 'gallery') for (const ph of Array.isArray(b.props?.photos) ? b.props.photos : []) add(ph?.asset, p, note);
        else if (b?.type === 'columns') for (const c of Array.isArray(b.props?.cols) ? b.props.cols : []) walk(c);
      }
    };
    for (const s of Array.isArray(doc?.sections) ? doc.sections : []) { add(s?.bg?.asset, p, note); walk(s?.blocks); }
  };
  for (const p of db.prepare('SELECT id, title, draft, published, deleted_at FROM site_pages LIMIT 400').all()) {
    if (p.deleted_at == null) { scan(p.draft, p); if (p.published) scan(p.published, p, 'published'); } else scan(p.draft, p, 'deleted');
  }
  for (const list of pages.values()) list.sort((a, b) => a.title.localeCompare(b.title) || a.id - b.id);
  const site = new Map();
  for (const [label, name] of Object.entries(settingsUse)) if (name) { if (!site.has(name)) site.set(name, []); site.get(name).push(label); }
  return { pages, site };
}

export const NOTES = { published: ' (the published page)', deleted: ' (a deleted page)' };
// "Used on Kids and Home." for the refusal to delete.
export function usedSentence(pages, site = []) {
  const names = [...pages.map((p) => `“${p.title}”${NOTES[p.note] || ''}`), ...site];
  const shown = names.slice(0, 3);
  const more = names.length - shown.length;
  const list = shown.length === 1 ? shown[0] : `${shown.slice(0, -1).join(', ')} and ${shown.at(-1)}`;
  return `Used on ${list}${more > 0 ? ` and ${more} more` : ''}. Remove it there first.`;
}

export default function siteImageRoutes(db, { uploadDir, settingsUse = () => ({}) } = {}) {
  const r = Router();
  const dir = path.join(uploadDir || 'data/uploads', 'site');
  // A cap per account, so a runaway script can't fill the disk. A bulk upload is two requests per photo.
  const limits = createLimiter();
  const get = (id) => db.prepare('SELECT * FROM site_assets WHERE id = ?').get(id);
  const count = () => db.prepare('SELECT COUNT(*) n FROM site_assets').get().n;
  const fileOf = (name, size, ext) => path.join(dir, `${name}-${size}.${ext}`);
  const rm = (name, size, ext) => { if (ext) fs.rmSync(fileOf(name, size, ext), { force: true }); };
  const assetId = (req) => {
    const id = int(req.params.id, 'Photo');
    const row = id == null ? null : get(id);
    if (!row) throw notFound('That photo');
    return row;
  };
  // A file is written beside its place and moved into it, so a half-written picture is never served.
  const write = (file, buf) => {
    fs.mkdirSync(dir, { recursive: true });
    const tmp = `${file}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    try { fs.writeFileSync(tmp, buf); fs.renameSync(tmp, file); } catch (e) { fs.rmSync(tmp, { force: true }); throw e; }
  };
  const withUse = (rows) => {
    const { pages, site } = assetUsage(db, settingsUse());
    return rows.map((a) => shapeAsset(a, [...(pages.get(a.name) || []), ...(site.get(a.name) || []).map((label) => ({ id: null, title: label }))], signFile(db, a.name)));
  };

  // The library: newest first, with the counts the screen's filter chips and meter need.
  r.get('/site/images', requireSiteEditor, (_req, res) => {
    const rows = db.prepare(`SELECT * FROM site_assets ORDER BY id DESC LIMIT ${MAX_PHOTOS}`).all();
    const items = withUse(rows);
    res.json({
      items, count: items.length, limit: MAX_PHOTOS,
      needs_description: items.filter((i) => i.needs_description).length,
      unused: items.filter((i) => !i.used_on.length).length,
    });
  });

  r.get('/site/images/:id', requireSiteEditor, (req, res) => {
    const row = assetId(req);
    res.json(withUse([row])[0]);
  });

  // One picture size per request, raw bytes (like /app/images). First the big one (?size=1920, which makes the photo, or with
  // ?replace=<id> swaps an existing photo's file), then the small one (?size=800&asset=<id>). The browser makes both sizes.
  r.post('/site/images', requireSiteEditor, express.raw({ type: () => true, limit: IMAGE_LIMITS.uploadBytes }), (req, res) => {
    if (publicDemoOn()) return res.status(403).json({ error: 'Photo uploads are turned off in the demo, so nobody can fill it with pictures. On your own Hub you can add photos here.' });
    const size = req.query.size === '800' ? 800 : req.query.size === '1920' ? 1920 : null;
    if (!size) throw bad('Please say which size this is (800 or 1920).');
    if (!Buffer.isBuffer(req.body) || !req.body.length) throw bad('Choose a JPEG, PNG or WebP photo to upload.');
    if (!limits.hit(`siteimg:${req.user.id}`, 400, 3600e3)) throw new HttpError(429, 'That’s a lot of photos in an hour. Please try again a little later.');
    let info;
    try { info = inspectImage(req.body); } catch (e) { if (e instanceof ImageProblem) throw bad(e.message); throw e; }
    const cap = size === 800 ? IMAGE_LIMITS.smallBytes : IMAGE_LIMITS.largeBytes;
    if (info.clean.length > cap) throw bad(`That photo is still too heavy after shrinking (the limit is ${cap / 1048576} MB). Please try a smaller photo.`);

    if (size === 800) {
      const row = get(int(req.query.asset, 'Photo'));
      if (!row) throw notFound('That photo');
      if (Math.max(info.width, info.height) > IMAGE_LIMITS.smallMaxEdge) throw bad('The small copy is too big.');
      // The small copy must be the same picture: the same shape as the big one, to within a pixel or two of rounding.
      if (Math.abs(info.width / info.height - row.width / row.height) > 0.04 * (row.width / row.height)) throw bad('The small copy doesn’t match the photo. Please upload the photo again.');
      write(fileOf(row.name, 800, info.ext), info.clean);
      if (row.small_ext && row.small_ext !== info.ext) rm(row.name, 800, row.small_ext);
      db.prepare('UPDATE site_assets SET small_ext = ?, small_bytes = ? WHERE id = ?').run(info.ext, info.clean.length, row.id);
      audit(db, req, 'site.image', { action: 'small', id: row.id, name: row.name, bytes: info.clean.length });
      return res.json(withUse([get(row.id)])[0]);
    }

    // The name shown is only the file's own name (never a path), tidied; it is never used to build a file name.
    const title = cleanText(String(req.query.name || '').split(/[\\/]/).pop().replace(/\.[A-Za-z0-9]{1,5}$/, '').replace(/[_-]+/g, ' '), 80) || 'Photo';
    const replaceId = req.query.replace == null ? null : int(req.query.replace, 'Photo');
    if (replaceId != null) {
      const row = get(replaceId);
      if (!row) throw notFound('That photo');
      // Swapping the file keeps the description, so it has to be a picture of the same shape (a landscape stays a landscape).
      const was = row.width / row.height;
      const now = info.width / info.height;
      if (Math.abs(now - was) > 0.25 * was) throw bad('That picture is a very different shape from the one it would replace, so the pages using it could look wrong. Add it as a new photo instead.');
      write(fileOf(row.name, 1920, info.ext), info.clean);
      if (row.ext !== info.ext) rm(row.name, 1920, row.ext);
      rm(row.name, 800, row.small_ext); // the old small copy is of the old picture; the new one is uploaded next
      db.prepare("UPDATE site_assets SET width = ?, height = ?, bytes = ?, ext = ?, small_ext = '', small_bytes = 0, rev = rev + 1 WHERE id = ?").run(info.width, info.height, info.clean.length, info.ext, row.id);
      audit(db, req, 'site.image', { action: 'replace', id: row.id, name: row.name, bytes: info.clean.length });
      return res.json(withUse([get(row.id)])[0]);
    }

    // The count and the insert happen in one go (nothing else runs in between), so the limit can't be passed by two at once.
    if (count() >= MAX_PHOTOS) throw bad(`Your photo library is full (${MAX_PHOTOS} of ${MAX_PHOTOS}). Delete photos you aren’t using, then add this one.`);
    const name = crypto.randomBytes(9).toString('hex');
    write(fileOf(name, 1920, info.ext), info.clean);
    let id;
    try {
      id = Number(db.prepare('INSERT INTO site_assets (name, width, height, bytes, ext, title, uploaded_by) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run(name, info.width, info.height, info.clean.length, info.ext, title, req.user.id).lastInsertRowid);
    } catch (e) { rm(name, 1920, info.ext); throw e; }
    audit(db, req, 'site.image', { action: 'add', id, name, bytes: info.clean.length, width: info.width, height: info.height });
    res.status(201).json(withUse([get(id)])[0]);
  });

  // A photo's description, "decoration only", focal point, default crop and name.
  r.patch('/site/images/:id', requireSiteEditor, (req, res) => {
    const row = assetId(req);
    const b = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {};
    const next = { alt: row.alt, decorative: row.decorative, focal_x: row.focal_x, focal_y: row.focal_y, crop: row.crop, title: row.title };
    if (b.description !== undefined) {
      if (typeof b.description !== 'string') throw bad('The description must be words.');
      if (b.description.trim().length > 200) throw bad('Please keep the description to 200 characters or fewer.');
      next.alt = cleanText(b.description, 200);
    }
    if (b.decorative !== undefined) {
      if (typeof b.decorative !== 'boolean') throw bad('Decoration only must be on or off.');
      next.decorative = b.decorative ? 1 : 0;
    }
    if (b.focal !== undefined) {
      const f = b.focal;
      if (!Array.isArray(f) || f.length !== 2 || !f.every((n) => Number.isInteger(n) && n >= 0 && n <= 100)) throw bad('The focus point must be two whole numbers from 0 to 100.');
      [next.focal_x, next.focal_y] = f;
    }
    if (b.crop !== undefined) {
      if (!CROPS.includes(b.crop)) throw bad('Please choose one of the crop shapes.');
      next.crop = b.crop;
    }
    if (b.title !== undefined) {
      if (typeof b.title !== 'string') throw bad('The name must be words.');
      next.title = cleanText(b.title, 80);
      if (!next.title) throw bad('A photo needs a name.');
    }
    db.prepare('UPDATE site_assets SET alt = ?, decorative = ?, focal_x = ?, focal_y = ?, crop = ?, title = ? WHERE id = ?')
      .run(next.alt, next.decorative, next.focal_x, next.focal_y, next.crop, next.title, row.id);
    const changed = Object.keys(next).filter((k) => String(next[k]) !== String(row[k]));
    if (changed.length) audit(db, req, 'site.image', { action: 'update', id: row.id, name: row.name, changed });
    res.json(withUse([get(row.id)])[0]);
  });

  // Delete: refused while any page, gallery, background or site setting uses it, and the reply says where.
  r.delete('/site/images/:id', requireSiteEditor, (req, res) => {
    const row = assetId(req);
    const { pages, site } = assetUsage(db, settingsUse());
    const onPages = pages.get(row.name) || [];
    const onSite = site.get(row.name) || [];
    if (onPages.length || onSite.length) return res.status(409).json({ error: usedSentence(onPages, onSite), used_on: onPages });
    db.prepare('DELETE FROM site_assets WHERE id = ?').run(row.id);
    rm(row.name, 1920, row.ext);
    rm(row.name, 800, row.small_ext);
    audit(db, req, 'site.image', { action: 'delete', id: row.id, name: row.name });
    res.json({ ok: true });
  });

  // An upload bigger than the body limit: a kind sentence instead of the generic one.
  r.use((err, _req, res, next) => {
    if (err?.type === 'entity.too.large') return res.status(413).json({ error: `That file is bigger than ${IMAGE_LIMITS.uploadBytes / 1048576} MB. Please choose a smaller photo.` });
    return next(err);
  });
  return r;
}

// "/uploads/site/<name>-800" and "-1920": the picture files, for the website team only (the public site gets its own
// route when pages are published, R12). A signed-in website editor may fetch any; a sandboxed page (the preview, the editor's
// canvas) can't carry a cookie, so it uses the signed address an editor was handed (`?t=`, server/site/file-token.js), good for
// one photo for a few hours. Anyone else is refused. The stored extension comes from the database, never from the address, so the
// address can't name any other file; the type is sent as fixed, and the picture can't run anything.
export function siteFileRoutes(db, { uploadDir }) {
  const r = Router();
  const dir = path.join(uploadDir || 'data/uploads', 'site');
  r.get('/:file', (req, res) => {
    const m = FILE_RE.exec(String(req.params.file));
    if (!m || !NAME.test(m[1])) return res.status(404).type('text/plain').send('Not found.');
    if (!(canEditSite(req.user) || verifyFile(db, m[1], req.query.t))) return res.status(req.user ? 403 : 401).type('text/plain').send(req.user ? 'This is for the website team.' : 'Please sign in.');
    const row = db.prepare('SELECT * FROM site_assets WHERE name = ?').get(m[1]);
    if (!row) return res.status(404).type('text/plain').send('Not found.');
    // A photo with no small copy yet answers the small address with the big file.
    const small = m[2] === '800' && row.small_ext;
    const ext = small ? row.small_ext : row.ext;
    const file = path.join(dir, `${row.name}-${small ? 800 : 1920}.${ext}`);
    let buf;
    try { buf = fs.readFileSync(file); } catch { return res.status(404).type('text/plain').send('Not found.'); }
    res.set({
      'Content-Type': IMAGE_TYPES[ext] || 'application/octet-stream',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; sandbox",
      // The address carries ?v=<version>, which changes when the file is replaced, so a version can be kept for good.
      'X-Robots-Tag': 'noindex, nofollow',
      // A signed address changes every few hours; a plain one (a signed-in editor) is kept a minute unless it carries a version.
      'Cache-Control': req.query.t ? 'private, max-age=3600' : req.query.v ? 'private, max-age=31536000, immutable' : 'private, max-age=60',
      'Content-Length': String(buf.length),
    });
    res.end(buf);
  });
  return r;
}
