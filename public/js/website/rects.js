// Where things are on the canvas (R4). The page lives in a sandboxed frame, so the floating toolbars (drawn in the
// editor, where they are ordinary buttons) learn where to sit from rectangles the frame reports. Everything from the
// frame is untrusted: cleanRects() accepts numbers only, finite, clamped, and only for ids that exist on the page, and
// never anything else (no strings to draw, no HTML). placeBar() and placeGutter() are plain arithmetic, so a
// toolbar can't leave the canvas whatever the numbers say. No DOM here, so all of it is tested without a browser.

const MAX_ITEMS = 4;        // the default cap: the toolbars only need the selected item
export const MAX_ALL = 500; // R5: the frame reports every section, block and column, for the "+" points and drop lines
const MAX_VIEW = 20000;     // the frame's own width and height
const MAX_COORD = 100000;   // page coordinates, either side of the frame's top
const ID = /^[a-z0-9]{6,12}$/;
const num = (n, lo, hi) => (typeof n === 'number' && Number.isFinite(n) ? Math.round(Math.min(hi, Math.max(lo, n))) : null);

// message → { view: { w, h }, items: [{ id, x, y, w, h }] } or null. `exists(id)` says whether the page has that item.
export function cleanRects(m, exists, max = MAX_ITEMS) {
  if (!m || typeof m !== 'object' || Array.isArray(m)) return null;
  const v = m.view && typeof m.view === 'object' ? m.view : null;
  const vw = v ? num(v.w, 0, MAX_VIEW) : null;
  const vh = v ? num(v.h, 0, MAX_VIEW) : null;
  if (vw == null || vh == null || !Array.isArray(m.items)) return null;
  const items = [];
  const seen = new Set();
  for (const it of m.items.slice(0, max)) {
    if (!it || typeof it !== 'object' || typeof it.id !== 'string' || !ID.test(it.id) || !exists(it.id)) continue;
    // A column is its columns block's id and the column's number (0 to 3); nothing else may carry one.
    const hasCol = Object.hasOwn(it, 'col');
    if (hasCol && !(Number.isInteger(it.col) && it.col >= 0 && it.col <= 3)) continue;
    const key = hasCol ? `${it.id}#${it.col}` : it.id;
    if (seen.has(key)) continue;
    const x = num(it.x, -MAX_COORD, MAX_COORD);
    const y = num(it.y, -MAX_COORD, MAX_COORD);
    const w = num(it.w, 0, MAX_COORD);
    const h = num(it.h, 0, MAX_COORD);
    if (x == null || y == null || w == null || h == null) continue;
    seen.add(key);
    items.push(hasCol ? { id: it.id, col: it.col, x, y, w, h } : { id: it.id, x, y, w, h });
  }
  return { view: { w: vw, h: vh }, items };
}

const EDGE = 8; // air between a toolbar and the edge of the canvas
const clamp = (n, lo, hi) => Math.max(lo, Math.min(n, Math.max(lo, hi)));

// bounds: { l, t, r, b } the part of the canvas that can be seen (the page's frame, less any open drawer).
// rect: { x, y, w, h } the item, in the same coordinates as bounds. size: { w, h } of the toolbar.
// The item is not on screen at all: nothing to draw.
// Less than 40% of the item's width can be seen (a drawer is over it): its toolbar would point at nothing.
export const mostlyHidden = (rect, bounds) => rect.w > 0 && Math.max(0, Math.min(rect.x + rect.w, bounds.r) - Math.max(rect.x, bounds.l)) / rect.w < 0.4;
export const offscreen = (rect, bounds) => rect.y + rect.h <= bounds.t || rect.y >= bounds.b || rect.x + rect.w <= bounds.l || rect.x >= bounds.r;

// The toolbar of a section sits ON its top edge, centred. With no room above (the first section, or a section
// scrolled partly out of sight) it sits just inside the top. A block's sits above it, or below when there is no room.
// Either way it is pulled back inside the bounds on every side. → { left, top, side: 'on' | 'inside' | 'above' | 'below' } or null.
export function placeBar(rect, size, bounds, kind) {
  if (offscreen(rect, bounds) || (kind !== 'section' && mostlyHidden(rect, bounds))) return null;
  const minTop = bounds.t + EDGE;
  const maxTop = bounds.b - size.h - EDGE;
  let top;
  let side;
  if (kind === 'section') {
    const on = rect.y - size.h / 2;
    if (on >= minTop) { top = on; side = 'on'; } else {
      // Inside the section's top, following it while it scrolls, but never past its bottom.
      top = clamp(Math.max(rect.y + EDGE, minTop), minTop, Math.min(rect.y + rect.h - size.h - EDGE, maxTop));
      side = 'inside';
    }
  } else {
    // The formatting bar for typing in place goes in the empty space beside the words when there is room (so it covers nothing),
    // and below them (or above, near the bottom of the page) when there isn't.
    const beside = rect.x + rect.w + 8;
    if (kind === 'format' && beside + size.w <= bounds.r - EDGE) {
      return { left: Math.round(beside), top: Math.round(clamp(rect.y, minTop, maxTop)), side: 'beside' };
    }
    const above = rect.y - size.h - 6;
    const below = rect.y + rect.h + 6;
    // A block's own bar prefers above; the formatting bar prefers below (the words being typed are what the person is looking at,
    // and a bar above them is what the eye crosses first). Neither ever covers the words unless there is no room at all.
    const first = kind === 'format' ? 'below' : 'above';
    const fits = { above: above >= minTop, below: below <= maxTop };
    if (fits[first]) { top = first === 'above' ? above : below; side = first; } else if (fits[first === 'above' ? 'below' : 'above']) {
      top = first === 'above' ? below : above;
      side = first === 'above' ? 'below' : 'above';
    } else {
      top = clamp(rect.y + 6, minTop, maxTop);
      side = 'inside';
    }
  }
  // A block's bar lines up with the block's right edge, so it doesn't sit over the words of the block above.
  // The formatting bar for typing in place lines up with the left of the words when it has to go above or below them.
  const left = kind === 'section' ? rect.x + rect.w / 2 - size.w / 2 : kind === 'format' ? rect.x : rect.x + rect.w - size.w;
  return {
    left: Math.round(clamp(left, bounds.l + EDGE, bounds.r - size.w - EDGE)),
    top: Math.round(clamp(top, minTop, maxTop)),
    side,
  };
}

// The gutter pill sits inside the section's right edge, 8 px in, in the middle of what can be seen of it.
// With room beside the page (a Tablet or Phone screen sits in the middle of the canvas) it goes just outside the right edge.
// `outerRight` is the canvas's own right edge.
export function placeGutter(rect, size, bounds, outerRight = null) {
  if (offscreen(rect, bounds)) return null;
  const top0 = Math.max(rect.y, bounds.t);
  const bottom0 = Math.min(rect.y + rect.h, bounds.b);
  const mid = (top0 + bottom0) / 2 - size.h / 2;
  const inside = clamp(mid, top0 + EDGE, bottom0 - size.h - EDGE); // inside the visible part of the section...
  const outside = rect.x + rect.w + EDGE;
  const roomOutside = outerRight != null && outside + size.w <= outerRight - EDGE && outside >= bounds.l;
  return {
    left: Math.round(roomOutside ? outside : clamp(rect.x + rect.w - size.w - EDGE, bounds.l + EDGE, bounds.r - size.w - EDGE)),
    top: Math.round(clamp(inside, bounds.t + EDGE, bounds.b - size.h - EDGE)), // ...and always inside the canvas
  };
}
