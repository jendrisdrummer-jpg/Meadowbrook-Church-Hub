// Every change the editor can make to a page document, as small pure functions: document in, new document
// out (the old one is never touched, so undo is just keeping the old one). No DOM, no clock, no randomness:
// new ids are the next free ones, so tests and the browser agree. The server still runs cleanDoc on every
// save; these keep the editor's own copy tidy and say plainly why something can't be done (OpError).
import { has, LIMITS, BLOCKS, SECTION_TEMPLATES, SECTION_VARIANTS, SCHEMES, SPACES, WIDTHS, COLUMN_RATIOS, OVERLAY_TONES, ASSET_NAME, cleanText, newBlock, freshId, countBlocks } from './registry.js';

export class OpError extends Error {}

const clone = (v) => structuredClone(v);

// ---------------------------------------------------------------- finding things

export function collectIds(doc) {
  const ids = new Set();
  const walk = (blocks) => blocks.forEach((b) => { ids.add(b.id); if (b.type === 'columns') b.props.cols.forEach(walk); });
  for (const s of doc.sections) { ids.add(s.id); walk(s.blocks); }
  return ids;
}

// Where a section or block lives: { kind, section, si, list, index, block, parent, col }.
// `list` is the array holding it (a section's blocks, one column's blocks, or the page's sections).
export function locate(doc, id) {
  for (let si = 0; si < doc.sections.length; si++) {
    const section = doc.sections[si];
    if (section.id === id) return { kind: 'section', section, si, list: doc.sections, index: si };
    const find = (list, parent, col) => {
      for (let i = 0; i < list.length; i++) {
        const b = list[i];
        if (b.id === id) return { kind: 'block', section, si, list, index: i, block: b, parent, col };
        if (b.type === 'columns') for (let c = 0; c < b.props.cols.length; c++) { const hit = find(b.props.cols[c], b, c); if (hit) return hit; }
      }
      return null;
    };
    const hit = find(section.blocks, null, null);
    if (hit) return hit;
  }
  return null;
}

// Everything that can be selected, in reading order: for Tab and Shift+Tab.
export function order(doc) {
  const out = [];
  const walk = (blocks) => blocks.forEach((b) => { out.push(b.id); if (b.type === 'columns') b.props.cols.forEach(walk); });
  for (const s of doc.sections) { out.push(s.id); walk(s.blocks); }
  return out;
}

// What Esc selects: a block's container (the columns block, or its section), a section's nothing.
export function parentId(doc, id) {
  const at = locate(doc, id);
  if (!at || at.kind === 'section') return null;
  return at.parent ? at.parent.id : at.section.id;
}

const blockWord = (b) => BLOCKS[b.type]?.label || 'Block';
// A short name for announcements and lists: “Heading “Welcome”” or “Section 2”.
export function describe(doc, id) {
  const at = locate(doc, id);
  if (!at) return '';
  if (at.kind === 'section') return `Section ${at.si + 1}`;
  const b = at.block;
  const words = b.type === 'heading' ? b.props.text : b.type === 'button' ? b.props.label : '';
  return words ? `${blockWord(b)} “${String(words).slice(0, 30)}”` : blockWord(b);
}

// ---------------------------------------------------------------- ids

function stamp(node, used, isSection) {
  const give = () => { const id = freshId(used); used.add(id); return id; };
  const walk = (b) => { b.id = give(); if (b.type === 'columns') b.props.cols.forEach((c) => c.forEach(walk)); };
  if (isSection) { node.id = give(); node.blocks.forEach(walk); } else walk(node);
  return node;
}

const limitsCheck = (doc, extraBlocks = 0, extraSections = 0) => {
  if (doc.sections.length + extraSections > LIMITS.sections) throw new OpError(`A page can hold ${LIMITS.sections} sections. Remove one first.`);
  const total = doc.sections.reduce((n, s) => n + countBlocks(s.blocks), 0);
  if (total + extraBlocks > LIMITS.blocksPerPage) throw new OpError(`A page can hold ${LIMITS.blocksPerPage} blocks. Remove some first.`);
};

// ---------------------------------------------------------------- sections

// A new section from a ready-made one, at `index` (0 to the number of sections).
// opts.sample: the gallery's picture (the template's own sample words, with {church} filled in), never what is added to a page.
export function addSection(doc, index, templateId, opts = {}) {
  if (!has(SECTION_TEMPLATES, templateId)) throw new OpError('Please choose one of the sections.');
  const t = SECTION_TEMPLATES[templateId];
  const next = clone(doc);
  const fill = (v) => (typeof v === 'string' ? v.replace(/\{church\}/g, () => opts.church || 'our church') : Array.isArray(v) ? v.map(fill) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, fill(x)])) : v);
  const section = opts.sample && t.sample ? fill(clone(t.sample)) : clone(t.section);
  section.blocks = section.blocks.map((b) => hydrate(b));
  limitsCheck(next, countBlocks(section.blocks), 1);
  Object.assign(section, { space: section.space || 'm', width: section.width || 'normal', anchor: section.anchor || '' });
  stamp(section, collectIds(next), true);
  const at = Math.max(0, Math.min(next.sections.length, index));
  next.sections.splice(at, 0, section);
  return { doc: next, id: section.id };
}

// Template blocks may leave out props the block type has defaults for.
function hydrate(b) {
  const full = newBlock(b.type);
  const out = { type: b.type, props: { ...full.props, ...b.props }, style: { ...b.style } };
  if (b.type === 'columns') out.props.cols = (b.props.cols || []).map((c) => c.map(hydrate));
  return out;
}

export function removeSection(doc, id) {
  const at = locate(doc, id);
  if (!at || at.kind !== 'section') throw new OpError('That section isn’t on the page any more.');
  const next = clone(doc);
  next.sections.splice(at.si, 1);
  return { doc: next };
}

export function duplicateSection(doc, id) {
  const at = locate(doc, id);
  if (!at || at.kind !== 'section') throw new OpError('That section isn’t on the page any more.');
  limitsCheck(doc, countBlocks(at.section.blocks), 1);
  const next = clone(doc);
  const copy = clone(at.section);
  stamp(copy, collectIds(next), true);
  if (copy.anchor) copy.anchor = '';
  next.sections.splice(at.si + 1, 0, copy);
  return { doc: next, id: copy.id };
}

export function moveSection(doc, id, delta) {
  const at = locate(doc, id);
  if (!at || at.kind !== 'section') throw new OpError('That section isn’t on the page any more.');
  const to = at.si + delta;
  if (to < 0 || to >= doc.sections.length) return null;
  const next = clone(doc);
  const [s] = next.sections.splice(at.si, 1);
  next.sections.splice(to, 0, s);
  return { doc: next };
}

const SECTION_CHOICES = { variant: Object.keys(SECTION_VARIANTS), scheme: Object.keys(SCHEMES), space: SPACES, width: WIDTHS };
export function setSection(doc, id, name, value) {
  const at = locate(doc, id);
  if (!at || at.kind !== 'section') throw new OpError('That section isn’t on the page any more.');
  if (name === 'anchor') value = String(value).toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 40);
  else if (!has(SECTION_CHOICES, name) || !SECTION_CHOICES[name].includes(value)) throw new OpError('That choice isn’t available.');
  const next = clone(doc);
  next.sections[at.si][name] = value;
  return { doc: next };
}

// A section's background photo: { asset, focal: [x, y], overlay: { tone, opacity } }, or null to take it away. The focal point
// and the cover strength move in steps of 5, the same steps the page's stylesheet has classes for.
export function setBackground(doc, id, bg) {
  const at = locate(doc, id);
  if (!at || at.kind !== 'section') throw new OpError('That section isn’t on the page any more.');
  if (!SECTION_VARIANTS[at.section.variant]?.bg) throw new OpError('This kind of section can’t have a background photo.');
  const next = clone(doc);
  const sec = next.sections[at.si];
  if (bg === null) { delete sec.bg; return { doc: next }; }
  const f = Array.isArray(bg?.focal) ? bg.focal : [];
  const pct = (n) => (Number.isInteger(n) && n >= 0 && n <= 100 ? n : 50);
  const o = bg?.overlay && typeof bg.overlay === 'object' ? bg.overlay : {};
  if (typeof bg?.asset !== 'string' || !ASSET_NAME.test(bg.asset)) throw new OpError('That photo can’t be used.');
  sec.bg = { asset: bg.asset, focal: [pct(f[0]), pct(f[1])], overlay: { tone: OVERLAY_TONES.includes(o.tone) ? o.tone : 'scheme', opacity: Number.isInteger(o.opacity) && o.opacity >= 0 && o.opacity <= 80 ? o.opacity : 40 } };
  return { doc: next };
}

// ---------------------------------------------------------------- blocks

// Adds a block of `type` to a section (at the end, or at `index`), or to one column of a columns block.
export function addBlock(doc, containerId, type, { col = null, index = null } = {}) {
  if (!has(BLOCKS, type)) throw new OpError('Please choose one of the blocks.');
  const at = locate(doc, containerId);
  if (!at) throw new OpError('That place isn’t on the page any more.');
  const isColumns = at.kind === 'block';
  if (isColumns && at.block.type !== 'columns') throw new OpError('Blocks can only be added to a section or a column.');
  if (type === 'columns' && isColumns) throw new OpError('Columns can’t go inside columns.');
  limitsCheck(doc, 1);
  const next = clone(doc);
  const target = locate(next, containerId);
  const list = isColumns ? target.block.props.cols[col ?? 0] : target.section.blocks;
  if (!list) throw new OpError('That column isn’t there.');
  if (!isColumns && list.length >= LIMITS.blocksPerSection) throw new OpError(`A section can hold ${LIMITS.blocksPerSection} blocks.`);
  const block = newBlock(type);
  if (type === 'columns') block.props.cols = Array.from({ length: COLUMN_RATIOS[block.props.ratio] }, () => []);
  stamp(block, collectIds(next), false);
  list.splice(index == null ? list.length : Math.max(0, Math.min(list.length, index)), 0, block);
  return { doc: next, id: block.id };
}

export function removeBlock(doc, id) {
  const at = locate(doc, id);
  if (!at || at.kind !== 'block') throw new OpError('That block isn’t on the page any more.');
  const next = clone(doc);
  const t = locate(next, id);
  t.list.splice(t.index, 1);
  return { doc: next, parent: parentId(doc, id) };
}

export function duplicateBlock(doc, id) {
  const at = locate(doc, id);
  if (!at || at.kind !== 'block') throw new OpError('That block isn’t on the page any more.');
  limitsCheck(doc, countBlocks([at.block]));
  if (at.list.length >= LIMITS.blocksPerSection && !at.parent) throw new OpError(`A section can hold ${LIMITS.blocksPerSection} blocks.`);
  const next = clone(doc);
  const t = locate(next, id);
  const copy = clone(t.block);
  stamp(copy, collectIds(next), false);
  t.list.splice(t.index + 1, 0, copy);
  return { doc: next, id: copy.id };
}

// Up or down one place among its neighbours (inside the same section or column).
export function moveBlock(doc, id, delta) {
  const at = locate(doc, id);
  if (!at || at.kind !== 'block') throw new OpError('That block isn’t on the page any more.');
  const to = at.index + delta;
  if (to < 0 || to >= at.list.length) return null;
  const next = clone(doc);
  const t = locate(next, id);
  const [b] = t.list.splice(t.index, 1);
  t.list.splice(to, 0, b);
  return { doc: next };
}

// To the end of another section ("Move to section…"), or into a column of a columns block.
export function moveBlockTo(doc, id, containerId, col = null) {
  const at = locate(doc, id);
  const dest = locate(doc, containerId);
  if (!at || at.kind !== 'block' || !dest) throw new OpError('That place isn’t on the page any more.');
  const intoColumns = dest.kind === 'block';
  if (intoColumns && (dest.block.type !== 'columns' || at.block.type === 'columns' || containerId === id)) throw new OpError('That block can’t go there.');
  const next = clone(doc);
  const from = locate(next, id);
  const [b] = from.list.splice(from.index, 1);
  const to = locate(next, containerId);
  const list = intoColumns ? to.block.props.cols[col ?? 0] : to.section.blocks;
  if (!list) throw new OpError('That column isn’t there.');
  if (!intoColumns && list.length >= LIMITS.blocksPerSection) throw new OpError(`A section can hold ${LIMITS.blocksPerSection} blocks.`);
  list.push(b);
  return { doc: next };
}

// Drag and drop: a section to a gap between sections. `index` is the gap number in the page as it is now (0 before the
// first section, N after the last). null when it would land where it already is, so a drop there changes nothing.
export function moveSectionAt(doc, id, index) {
  const at = locate(doc, id);
  if (!at || at.kind !== 'section') throw new OpError('That section isn’t on the page any more.');
  if (!Number.isInteger(index) || index < 0 || index > doc.sections.length) throw new OpError('That place isn’t on the page any more.');
  if (index === at.si || index === at.si + 1) return null;
  const next = clone(doc);
  const [s] = next.sections.splice(at.si, 1);
  next.sections.splice(index > at.si ? index - 1 : index, 0, s);
  return { doc: next };
}

// A block to a gap in a section's blocks (container is the section's id) or in one column (container is the columns block's
// id, `col` its column). `index` is the gap number in that list as it is now. The nesting rules are the same as everywhere
// else: columns never go inside columns, and a section or column holds at most LIMITS.blocksPerSection. null for "stays put".
export function moveBlockAt(doc, id, containerId, col, index) {
  const at = locate(doc, id);
  const dest = locate(doc, containerId);
  if (!at || at.kind !== 'block' || !dest) throw new OpError('That place isn’t on the page any more.');
  const intoColumns = dest.kind === 'block';
  if (intoColumns && dest.block.type !== 'columns') throw new OpError('Blocks can only go in a section or a column.');
  if (intoColumns && (at.block.type === 'columns' || containerId === id)) throw new OpError('Columns can’t go inside columns.');
  const list = intoColumns ? dest.block.props.cols[col ?? 0] : dest.section.blocks;
  if (!list) throw new OpError('That column isn’t there.');
  if (!Number.isInteger(index) || index < 0 || index > list.length) throw new OpError('That place isn’t on the page any more.');
  const same = list === at.list;
  if (same && (index === at.index || index === at.index + 1)) return null;
  if (!same && list.length >= LIMITS.blocksPerSection) throw new OpError(`${intoColumns ? 'A column' : 'A section'} can hold ${LIMITS.blocksPerSection} blocks.`);
  const next = clone(doc);
  const from = locate(next, id);
  const [b] = from.list.splice(from.index, 1);
  const to = locate(next, containerId);
  const dst = intoColumns ? to.block.props.cols[col ?? 0] : to.section.blocks;
  dst.splice(same && index > at.index ? index - 1 : index, 0, b);
  return { doc: next };
}

export function setProp(doc, id, name, value) {
  const at = locate(doc, id);
  if (!at || at.kind !== 'block') throw new OpError('That block isn’t on the page any more.');
  const defs = BLOCKS[at.block.type].props;
  const kind = has(defs, name) ? defs[name] : null;
  if (!kind || kind.k === 'cols') throw new OpError('That can’t be changed here.');
  if (kind.k === 'asset') value = typeof value === 'string' && ASSET_NAME.test(value) ? value : '';
  if (kind.k === 'photos') {
    if (!Array.isArray(value)) throw new OpError('That can’t be changed here.');
    if (value.length > LIMITS.galleryPhotos) throw new OpError(`A gallery can hold ${LIMITS.galleryPhotos} photos.`);
    value = value.filter((p) => p && typeof p.asset === 'string' && ASSET_NAME.test(p.asset)).map((p) => ({ asset: p.asset, alt: cleanText(p.alt, 200) }));
  }
  const next = clone(doc);
  const b = locate(next, id).block;
  b.props[name] = value;
  if (b.type === 'columns' && name === 'ratio' && COLUMN_RATIOS[value]) {
    // Fewer columns: what was in the extra ones joins the last, so nothing is lost. More: empty ones are added.
    const want = COLUMN_RATIOS[value];
    const cols = b.props.cols;
    while (cols.length > want) cols[cols.length - 2].push(...cols.pop());
    while (cols.length < want) cols.push([]);
  }
  return { doc: next };
}

export function setStyle(doc, id, name, value) {
  const at = locate(doc, id);
  if (!at || at.kind !== 'block') throw new OpError('That block isn’t on the page any more.');
  const defs = BLOCKS[at.block.type].styles;
  const kind = has(defs, name) ? defs[name] : null;
  if (!kind || !kind.values.includes(value)) throw new OpError('That choice isn’t available.');
  const next = clone(doc);
  locate(next, id).block.style[name] = value;
  return { doc: next };
}
