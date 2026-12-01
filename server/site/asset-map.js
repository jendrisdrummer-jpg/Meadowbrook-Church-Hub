// What the renderer needs to know about the photos a page uses (size, whether there is a small copy, description, focal point,
// crop and version), looked up by the names the page holds and nothing else. Never the uploader, never a file path.
const names = (doc) => {
  const out = new Set();
  const walk = (blocks) => {
    for (const b of Array.isArray(blocks) ? blocks : []) {
      if (b?.type === 'image' && typeof b.props?.asset === 'string') out.add(b.props.asset);
      else if (b?.type === 'gallery') { for (const p of Array.isArray(b.props?.photos) ? b.props.photos : []) if (typeof p?.asset === 'string') out.add(p.asset); }
      else if (b?.type === 'columns') for (const c of Array.isArray(b.props?.cols) ? b.props.cols : []) walk(c);
    }
  };
  for (const s of Array.isArray(doc?.sections) ? doc.sections : []) { if (typeof s?.bg?.asset === 'string') out.add(s.bg.asset); walk(s?.blocks); }
  return [...out].filter((n) => /^[a-z0-9-]{1,80}$/.test(n)).slice(0, 400);
};

import { signFile } from './file-token.js';

// `sign` adds each photo's short-lived signed address (token). Only the editor and the preview, which an editor is looking at,
// pass true. The public site (R12) must call this with { sign: false }: a signed address handed to a visitor would open an
// unpublished photo for hours, and it would make every public page differ by visit.
export function assetMap(db, docs, extra = [], { sign = true } = {}) {
  const all = new Set(extra.filter((n) => typeof n === 'string' && /^[a-z0-9-]{1,80}$/.test(n)));
  for (const d of Array.isArray(docs) ? docs : [docs]) for (const n of names(d)) all.add(n);
  const list = [...all].slice(0, 400);
  const out = {};
  if (!list.length) return out;
  const rows = db.prepare(`SELECT name, width, height, small_ext, alt, decorative, focal_x, focal_y, crop, rev FROM site_assets WHERE name IN (${list.map(() => '?').join(',')})`).all(...list);
  for (const a of rows) out[a.name] = { width: a.width, height: a.height, small: Boolean(a.small_ext), description: a.alt || '', decorative: Boolean(a.decorative), focal: [a.focal_x, a.focal_y], crop: a.crop || '', rev: a.rev, token: sign ? signFile(db, a.name) : '' };
  return out;
}
