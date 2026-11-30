// Drag and drop and "+" points for the page editor (R5), as plain arithmetic: no DOM, no clock. The frame reports where every
// section, block and column is (rects.js checks the numbers); these functions decide, from those rectangles and a pointer
// position, where a dragged item would land, why it can't, where a "+" belongs, and what to say out loud afterwards.
// All coordinates are the frame's own pixels. Tested without a browser.
import { locate, describe } from '../site/ops.js';
import { LIMITS, sectionName } from '../site/registry.js';

const mid = (r) => r.y + r.h / 2;
const bottom = (r) => r.y + r.h;
const inside = (r, p) => p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h;

// id → rect, and "id#n" → rect for columns.
export function rectIndex(items) {
  const byId = new Map();
  for (const it of items || []) byId.set(Object.hasOwn(it, 'col') ? `${it.id}#${it.col}` : it.id, it);
  return byId;
}

// A name for announcements: a section by its heading ("Kids"), a block as “Heading “Welcome””.
export function nameOf(doc, id) {
  const at = locate(doc, id);
  if (!at) return '';
  return at.kind === 'section' ? sectionName(at.section, at.si) : describe(doc, id);
}
const where = (doc, at) => {
  if (at.kind === 'section') return '';
  return at.parent ? ` in column ${at.col + 1} of the columns in section ${at.si + 1}` : ` in section ${at.si + 1}`;
};

// What to say after something moved: "Moved Kids above Plan your visit." (or below, when it is last).
export function movedWords(doc, id) {
  const at = locate(doc, id);
  if (!at) return '';
  const name = nameOf(doc, id);
  const next = at.list[at.index + 1];
  const prev = at.list[at.index - 1];
  const around = next ? ` above ${nameOf(doc, next.id)}` : prev ? ` below ${nameOf(doc, prev.id)}` : '';
  const said = `Moved ${name}${around}${at.kind === 'block' ? where(doc, at) : ''}`;
  return /[.!?]$/.test(said) ? said : `${said}.`; // a heading that ends in “?” doesn't get “?.”
}

// Where a new block would go, in words: "between Heading “Welcome” and Text", "at the start of section 2".
export function placeWords(doc, containerId, col, index) {
  const c = locate(doc, containerId);
  if (!c) return '';
  const list = c.kind === 'section' ? c.section.blocks : c.block.props.cols[col ?? 0] || [];
  const before = list[index - 1];
  const after = list[index];
  const home = c.kind === 'section' ? `section ${c.si + 1}` : `column ${(col ?? 0) + 1} of the columns in section ${c.si + 1}`;
  if (before && after) return `between ${nameOf(doc, before.id)} and ${nameOf(doc, after.id)}`;
  if (before) return `after ${nameOf(doc, before.id)}`;
  if (after) return `at the start of ${home}`;
  return `in ${home}`;
}

// ---------------------------------------------------------------- where a dragged item would land
// → { ok, kind, index, container?, col?, same, line: { x1, x2, y }, why? } or null when there are no rectangles to go by.
// `same` means it would land where it already is (dropping changes nothing). When ok is false, `why` says so in plain words
// and `line` still shows where the pointer is aiming.
export function dropTarget(doc, dragId, items, pt) {
  const at = locate(doc, dragId);
  if (!at || !pt) return null;
  const R = rectIndex(items);
  const secs = doc.sections.map((s) => ({ s, r: R.get(s.id) })).filter((x) => x.r);
  if (!secs.length) return null;

  if (at.kind === 'section') {
    let gap = 0;
    secs.forEach(({ s, r }) => { if (mid(r) < pt.y) gap = doc.sections.indexOf(s) + 1; });
    const prev = gap > 0 ? R.get(doc.sections[gap - 1].id) : null;
    const next = gap < doc.sections.length ? R.get(doc.sections[gap].id) : null;
    const near = [prev, next].filter(Boolean);
    if (!near.length) near.push(secs[0].r); // a neighbour the frame didn't report: aim at the first section
    const y = prev && next ? (bottom(prev) + next.y) / 2 : prev ? bottom(prev) : next ? next.y : secs[0].r.y;
    return {
      ok: true, kind: 'section', index: gap, same: gap === at.si || gap === at.si + 1,
      line: { x1: Math.min(...near.map((r) => r.x)), x2: Math.max(...near.map((r) => r.x + r.w)), y },
    };
  }

  // A block: the section the pointer is in (or the nearest), then a column of a columns block if it is in one.
  const dist = (r) => (pt.y < r.y ? r.y - pt.y : pt.y > bottom(r) ? pt.y - bottom(r) : 0);
  const home = secs.reduce((best, x) => (dist(x.r) < dist(best.r) ? x : best), secs[0]);
  let col = null;
  for (const b of home.s.blocks) {
    if (b.type !== 'columns' || b.id === dragId) continue; // a columns block is never dropped “into” its own columns
    b.props.cols.forEach((_, c) => {
      const r = R.get(`${b.id}#${c}`);
      if (r && inside(r, pt) && (!col || r.w * r.h < col.r.w * col.r.h)) col = { b, c, r };
    });
  }
  if (col && at.block.type === 'columns') {
    return { ok: false, kind: 'block', why: 'Columns can’t go inside columns.', same: false, line: { x1: col.r.x + 12, x2: col.r.x + col.r.w - 12, y: col.r.y + 2 }, index: 0 };
  }
  const list = col ? col.b.props.cols[col.c] : home.s.blocks;
  const box = col ? col.r : home.r;
  let gap = 0;
  list.forEach((b, i) => { const r = R.get(b.id); if (r && mid(r) < pt.y) gap = i + 1; });
  const prev = gap > 0 ? R.get(list[gap - 1].id) : null;
  const next = gap < list.length ? R.get(list[gap].id) : null;
  let line;
  if (prev && next) line = { x1: Math.min(prev.x, next.x), x2: Math.max(prev.x + prev.w, next.x + next.w), y: (bottom(prev) + next.y) / 2 };
  else if (prev) line = { x1: prev.x, x2: prev.x + prev.w, y: bottom(prev) + 4 };
  else if (next) line = { x1: next.x, x2: next.x + next.w, y: next.y - 4 };
  else line = { x1: box.x + 16, x2: box.x + box.w - 16, y: box.y + Math.min(box.h / 2, 80) };
  const same = at.list === list;
  const out = {
    ok: true, kind: 'block', container: col ? col.b.id : home.s.id, col: col ? col.c : null, index: gap,
    same: same && (gap === at.index || gap === at.index + 1), line,
  };
  if (!same && list.length >= LIMITS.blocksPerSection) return { ...out, ok: false, same: false, why: `This ${col ? 'column' : 'section'} is full (${LIMITS.blocksPerSection} blocks).` };
  return out;
}

// How far to scroll the page each frame while an item is dragged near the top or bottom edge: 0 in the middle, up to `max`
// pixels at the very edge.
export function autoScroll(y, height, zone = 72, max = 24) {
  if (!(height > zone * 2)) return 0;
  if (y < zone) return -Math.max(2, Math.round(max * (1 - Math.max(0, y) / zone)));
  if (y > height - zone) return Math.max(2, Math.round(max * (1 - Math.max(0, height - y) / zone)));
  return 0;
}

// ---------------------------------------------------------------- the "+" points
// Every gap where something could be added: between sections (and before the first and after the last), and between two
// blocks of one section or column. y is the middle of the gap; x1 to x2 is how far the line reaches.
export function plusPoints(doc, items) {
  const R = rectIndex(items);
  const out = [];
  const secs = doc.sections.map((s) => R.get(s.id));
  for (let i = 0; i <= doc.sections.length; i++) {
    const prev = i > 0 ? secs[i - 1] : null;
    const next = i < doc.sections.length ? secs[i] : null;
    const near = [prev, next].filter(Boolean);
    if (!near.length) continue;
    const y = prev && next ? (bottom(prev) + next.y) / 2 : prev ? bottom(prev) : next.y;
    out.push({ kind: 'section', index: i, y, x1: Math.min(...near.map((r) => r.x)), x2: Math.max(...near.map((r) => r.x + r.w)) });
  }
  const lists = (blocks, container, col) => {
    for (let k = 1; k < blocks.length; k++) {
      const a = R.get(blocks[k - 1].id);
      const b = R.get(blocks[k].id);
      if (!a || !b) continue;
      out.push({ kind: 'block', container, col, index: k, y: (bottom(a) + b.y) / 2, x1: Math.min(a.x, b.x), x2: Math.max(a.x + a.w, b.x + b.w) });
    }
  };
  for (const s of doc.sections) {
    lists(s.blocks, s.id, null);
    for (const b of s.blocks) if (b.type === 'columns') b.props.cols.forEach((c, n) => lists(c, b.id, n));
  }
  return out;
}

// The one "+" to show for a pointer position: the nearest gap within reach (a little more room at a section's edge), or null.
export function nearestPlus(points, pt, reach = { section: 22, block: 16 }) {
  if (!pt) return null;
  let best = null;
  let bestD = Infinity;
  for (const p of points) {
    const d = Math.abs(pt.y - p.y);
    if (d > reach[p.kind] || pt.x < p.x1 - 8 || pt.x > p.x2 + 8) continue;
    if (d < bestD || (d === bestD && p.kind === 'block')) { best = p; bestD = d; }
  }
  return best;
}
