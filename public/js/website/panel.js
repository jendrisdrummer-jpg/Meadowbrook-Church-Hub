// The editor's left list and right panel, drawn from the registry: a block's fields come from BLOCKS (what
// it holds) and FIELDS (what to call it), so a new block type needs no new panel code. Pure drawing: these
// return html`` and never touch the page; editor.js wires the clicks and typing.
import { html, icon, options, raw } from '../lib.js';
import { iconSvg, ICON_CHOICES } from '../site/icons.js';
import { BLOCKS, FIELDS, SECTION_FIELDS, SECTION_VARIANTS, LIMITS, has, sectionName, firstHeadingId } from '../site/registry.js';
import { photoUrl, descriptionState, DESCRIPTION_WORDS, sizeNote } from './photos.js';
import { richToText } from '../site/richtext.js';
import { locate, describe } from '../site/ops.js';

const GROUPS = [['basic', 'Basics'], ['layout', 'Layout']];
const meta = (type, name) => (has(FIELDS, type) && has(FIELDS[type], name) ? FIELDS[type][name] : { label: name });

const choices = (values) => Object.entries(values).map(([value, label]) => ({ value, label }));

// A section's line in the list: its first heading (calm, no kind), or "Section N".
export const sectionHeading = (s, n) => {
  const id = firstHeadingId(s);
  const find = (bl) => { for (const b of bl) { if (b.id === id) return b; if (b.type === 'columns') for (const c of b.props.cols) { const h = find(c); if (h) return h; } } return null; };
  const h = id ? find(s.blocks) : null;
  return h ? String(h.props.text).replace(/\s+/g, ' ').slice(0, 60) : `Section ${n + 1}`;
};

// A block's line in the lists: its kind, with the words that tell two of the same kind apart. A section's first
// heading is already in the section's own name, so it shows as just “Heading”.
export function blockTitle(b, hideWords = false) {
  const words = b.type === 'heading' ? b.props.text : b.type === 'button' ? b.props.label : '';
  return words && !hideWords ? `${BLOCKS[b.type].label}: ${String(words).slice(0, 36)}` : BLOCKS[b.type].label;
}

// ---------------------------------------------------------------- fields

// Long help for the Words box: the first sentence stays visible, the rest sits under "Bold, lists and links".
export function richHelp(hint) {
  if (!hint) return '';
  const cut = hint.indexOf('. ');
  if (cut < 0) return html`<span class="muted small">${hint}</span>`;
  return html`<span class="muted small">${hint.slice(0, cut + 1)}</span><details class="se-more small muted"><summary>Bold, lists and links</summary>${hint.slice(cut + 2)}</details>`;
}

// One sentence for a refused address, in the panel's link fields and the link box on the page.
export const LINK_ERR = 'That link won’t work. Use a page on this site, like /kids, or a full web address starting with https://. Email and phone links work too.';

function field({ kind, label, hint, values, value, f, pages }) {
  const help = hint ? (kind.k === 'rich' ? richHelp(hint) : html`<span class="muted small">${hint}</span>`) : '';
  if (kind.k === 'text') return html`<label class="field">${label}<input type="text" data-f="${f}" maxlength="${kind.max}" value="${value ?? ''}" autocomplete="off">${help}</label>`;
  if (kind.k === 'rich') return html`<label class="field">${label}<textarea data-f="${f}" rows="9" spellcheck="true">${richToText(value)}</textarea>${help}</label>`;
  if (kind.k === 'link') {
    return html`<label class="field">${label}<input type="text" data-f="${f}" data-link list="se-pages" value="${value ?? ''}" autocomplete="off" autocapitalize="none" spellcheck="false" inputmode="url">
      <span class="se-err small" data-err hidden>${LINK_ERR}</span>${help}</label>`;
  }
  if (kind.k === 'enum') return html`<label class="field">${label}<select data-f="${f}">${options(choices(values || Object.fromEntries(kind.values.map((v) => [v, v]))), value)}</select>${help}</label>`;
  if (kind.k === 'bool') return html`<label class="check"><input type="checkbox" data-f="${f}" ${value ? raw('checked') : ''}> <span>${label}</span></label>`;
  return '';
}

export const pageOptions = (pages) => html`<datalist id="se-pages">${pages.filter((p) => !p.deleted).map((p) => html`<option value="${p.slug === '' ? '/' : `/${p.slug}`}">${p.title}</option>`)}</datalist>`;

const actionBar = (what, { up, down, section }) => html`<div class="se-actions" role="toolbar" aria-label="Actions for the selected ${what}">
    <button type="button" class="btn small" data-act="up" ${up ? '' : 'disabled'}>${icon('up')} Move up</button>
    <button type="button" class="btn small" data-act="down" ${down ? '' : 'disabled'}>${icon('down')} Move down</button>
    <button type="button" class="btn small" data-act="dup">${icon('copy')} Duplicate</button>
    <button type="button" class="btn small danger" data-act="del">${icon('trash')} Remove</button>
    ${section ? html`<button type="button" class="btn small span2" data-act="add-section">${icon('plus')} Add a section below</button>` : ''}
  </div>`;

function addBlockRow(containerId, col, canAdd) {
  const id = `se-add-${containerId}-${col ?? 's'}`;
  return html`<div class="se-addrow"><label class="field" for="${id}">Add a block</label>
    <div class="se-addsel"><select id="${id}" data-add-type>${GROUPS.map(([g, name]) => html`<optgroup label="${name}">${Object.entries(BLOCKS).filter(([, b]) => b.group === g).map(([t, b]) => html`<option value="${t}">${b.label}</option>`)}</optgroup>`)}</select>
    <button type="button" class="btn small" data-act="add-block" data-container="${containerId}" ${col != null ? raw(`data-col="${col}"`) : ''} ${canAdd ? '' : 'disabled'}>${icon('plus')} Add</button></div></div>`;
}

// ---------------------------------------------------------------- the small Style pop-up (from the floating toolbar)
// Only the look: a section's layout, colours, spacing and jump-to name (its width is in the gutter), or a block's own
// style choices. Words and links stay in the panel. The same fields and names as the panel, so there is one vocabulary.
export function stylePop(doc, id) {
  const at = locate(doc, id);
  if (!at) return html``;
  if (at.kind === 'section') {
    const s = at.section;
    return html`<div class="se-pop-in se-style" role="group" aria-label="Style this section"><p class="se-h">Style this section</p>
      ${['variant', 'scheme', 'space'].map((k) => field({ kind: { k: 'enum', values: Object.keys(SECTION_FIELDS[k].values) }, label: SECTION_FIELDS[k].label, values: SECTION_FIELDS[k].values, value: s[k], f: `sec:${k}` }))}
      ${field({ kind: { k: 'text', max: 40 }, label: SECTION_FIELDS.anchor.label, hint: SECTION_FIELDS.anchor.hint, value: s.anchor, f: 'sec:anchor' })}</div>`;
  }
  const b = at.block;
  const styles = Object.entries(BLOCKS[b.type].styles);
  return html`<div class="se-pop-in se-style" role="group" aria-label="Style this block"><p class="se-h">Style this ${BLOCKS[b.type].label.toLowerCase()}</p>
    ${styles.map(([name, kind]) => field({ kind: { k: 'enum', values: kind.values }, label: meta(b.type, name).label, values: meta(b.type, name).values, value: b.style[name] ?? kind.values[0], f: `style:${name}` }))}</div>`;
}

// ---------------------------------------------------------------- the panel on the right

export function pagePanel(page, doc) {
  return html`<div class="stack">
    <h2 class="se-h">Editing ${page.title}</h2>
    <p class="muted small" style="margin:0">${page.slug === '' ? 'Front page' : `/${page.slug}`} · ${doc.sections.length} ${doc.sections.length === 1 ? 'section' : 'sections'}</p>
    <p style="margin:0">Click a section or a block on the page to change it. Everything saves by itself.</p>
    <div><button type="button" class="btn primary" data-act="add-section">${icon('plus')} Add a section</button></div>
    <div><button type="button" class="btn ghost small" data-act="shortcuts">Keyboard shortcuts</button></div>
  </div>`;
}

// The Icon block's symbols: a grid of 44 px buttons (not a list of words), the chosen one pressed.
export const iconPicker = (current) => html`<fieldset class="field se-iconpick"><legend>${meta('icon', 'name').label}</legend>
  <div class="se-icons">${Object.entries(ICON_CHOICES).map(([n, label]) => html`<button type="button" class="se-ico" data-act="pick-icon" data-value="${n}" data-f="pick:${n}" aria-pressed="${String(current === n)}" aria-label="${label}" title="${label}">${raw(iconSvg(n))}</button>`)}</div></fieldset>`;

// ---------------------------------------------------------------- photos (R6)
// A chosen photo: a thumbnail, its name and whether it has a description, and the buttons to change or take it away.
// `a` is the photo as the library describes it, or null when it isn't known (it was deleted, or the library hasn't loaded).
const photoRow = (a, name, { choose, remove, what }) => html`<div class="se-photo">
  ${name ? (a ? html`<img class="se-thumb" src="${photoUrl(a, 800)}" alt="" width="64" height="64">` : html`<span class="se-thumb se-thumb-none" aria-hidden="true">${icon('image')}</span>`) : html`<span class="se-thumb se-thumb-none" aria-hidden="true">${icon('image')}</span>`}
  <div class="se-photo-t"><b>${name ? (a ? a.title : 'A photo') : 'No photo yet'}</b>
    <span class="small muted">${name && a ? DESCRIPTION_WORDS[descriptionState(a)] : name ? 'Not found in your library' : `Choose ${what}`}</span></div>
  <div class="se-photo-b"><button type="button" class="btn small" data-act="${choose}">${name ? 'Change' : 'Choose a photo'}</button>${name ? html`<button type="button" class="btn small" data-act="${remove}">Remove</button>` : ''}</div></div>`;

// The Gallery block's photos: each with a small thumbnail, its own words (blank uses the photo's description) and move/remove buttons.
const galleryList = (photos, assets) => html`<fieldset class="se-group se-gal"><legend>Photos (${photos.length} of ${LIMITS.galleryPhotos})</legend>
  ${photos.length ? html`<ol class="se-gallist">${photos.map((p, i) => {
    const a = assets[p.asset];
    return html`<li class="se-galrow"><img class="se-thumb" src="${a ? photoUrl(a, 800) : ''}" alt="" width="48" height="48">
      <label class="field">Describe photo ${i + 1}<input type="text" data-f="gal:alt" data-i="${i}" maxlength="200" value="${p.alt}" placeholder="${a?.description || 'A short description'}" autocomplete="off"></label>
      <div class="se-galb"><button type="button" class="btn small" data-act="gal-up" data-i="${i}" aria-label="Move photo ${i + 1} up" ${i === 0 ? 'disabled' : ''}>${icon('up')}</button><button type="button" class="btn small" data-act="gal-down" data-i="${i}" aria-label="Move photo ${i + 1} down" ${i === photos.length - 1 ? 'disabled' : ''}>${icon('down')}</button><button type="button" class="btn small" data-act="gal-remove" data-i="${i}" aria-label="Remove photo ${i + 1}">${icon('trash')}</button></div></li>`;
  })}</ol>` : html`<p class="muted small" style="margin:0">No photos yet. A gallery looks best with ${LIMITS.galleryMin} or more.</p>`}
  <div><button type="button" class="btn small" data-act="gal-add" ${photos.length >= LIMITS.galleryPhotos ? 'disabled' : ''}>${icon('plus')} Add photos</button></div></fieldset>`;

// A section's background photo: the photo, a cover over it (so words stay readable) and where to keep in view.
const COVER_TONES = { scheme: 'The section’s own colour', black: 'Dark', white: 'Light' };
// No "None" or "Light": words on a busy photo are hard to read. Strong is the starting point.
const COVER_STRENGTH = { 40: 'Medium', 60: 'Strong', 80: 'Very strong' };
const sectionBackground = (s, assets) => {
  const bg = s.bg || null;
  const a = bg ? assets[bg.asset] : null;
  return html`<fieldset class="se-group"><legend>Background photo</legend>
    ${photoRow(a, bg?.asset, { choose: 'bg-pick', remove: 'bg-remove', what: 'a photo for behind the words' })}
    ${bg ? html`<label class="field">Cover over the photo<select data-f="bg:tone">${Object.entries(COVER_TONES).map(([v, l]) => html`<option value="${v}" ${bg.overlay.tone === v ? 'selected' : ''}>${l}</option>`)}</select>
        <span class="muted small">A cover keeps the words easy to read. A dark cover turns the words light.</span></label>
      <label class="field">Cover strength<select data-f="bg:opacity" aria-describedby="bg-cover-help">${Object.entries(COVER_STRENGTH).map(([v, l]) => html`<option value="${v}" ${Math.min(80, Math.max(40, Math.round(bg.overlay.opacity / 20) * 20)) === Number(v) ? 'selected' : ''}>${l}</option>`)}</select><span class="muted small" id="bg-cover-help">Words can be hard to read on a busy photo. Pick Strong if unsure.</span></label>
      <fieldset class="field im-focus"><legend>Keep in view</legend>
        <label class="im-range">Left to right <input type="range" data-f="bg:fx" min="0" max="100" step="5" value="${bg.focal[0]}"></label>
        <label class="im-range">Top to bottom <input type="range" data-f="bg:fy" min="0" max="100" step="5" value="${bg.focal[1]}"></label></fieldset>` : ''}</fieldset>`;
};

export function sectionPanel(doc, id, assets = {}) {
  const at = locate(doc, id);
  const s = at.section;
  const n = at.si;
  const blocks = (list) => list.map((b) => html`<li><button type="button" class="se-row" data-act="select" data-id="${b.id}">${blockTitle(b)}</button></li>`);
  return html`<div class="stack">
    <h2 class="se-h">${sectionName(s, n)}</h2>
    <p class="muted small" style="margin:0">Section ${n + 1} of ${doc.sections.length}</p>
    <p class="muted small" style="margin:0">Layout, colours and spacing are on the section’s toolbar (Style), and its width and order on the right edge. Add, move or remove it from the toolbar too.</p>
    ${SECTION_VARIANTS[s.variant]?.bg ? sectionBackground(s, assets) : ''}
    <fieldset class="se-group"><legend>In this section</legend>
      ${s.blocks.length ? html`<ul class="se-tree">${blocks(s.blocks)}</ul>` : html`<p class="muted small" style="margin:0">This section is empty. Add a block, or remove the section.</p>`}
      ${addBlockRow(s.id, null, s.blocks.length < LIMITS.blocksPerSection)}
    </fieldset>
  </div>`;
}

export function blockPanel(doc, id, pages, assets = {}) {
  const at = locate(doc, id);
  const b = at.block;
  const def = BLOCKS[b.type];
  const sname = sectionName(at.section, at.si);
  const where = at.parent ? `in a column, in “${sname}”` : `in “${sname}”`;
  const props = Object.entries(def.props).filter(([, k]) => k.k !== 'cols' && k.k !== 'asset' && k.k !== 'photos');
  const styles = Object.entries(def.styles);
  const others = doc.sections.map((s, i) => ({ value: s.id, label: `${i + 1} · ${sectionName(s, i)}` }));
  return html`<div class="stack">
    <h2 class="se-h">${def.label}</h2>
    <p class="muted small" style="margin:0">${where}. ${def.hint}</p>
    ${actionBar('block', { up: at.index > 0, down: at.index < at.list.length - 1, section: false })}
    ${b.type === 'image' ? html`<div class="se-group">${photoRow(assets[b.props.asset], b.props.asset, { choose: 'pick-photo', remove: 'remove-photo', what: 'a photo from your library' })}
      ${assets[b.props.asset] && sizeNote(assets[b.props.asset]) ? html`<p class="muted small" style="margin:0">${sizeNote(assets[b.props.asset])}</p>` : ''}
      ${b.props.asset && !b.props.alt && !b.props.decorative && assets[b.props.asset] ? html`<p class="muted small" style="margin:0">${descriptionState(assets[b.props.asset]) === 'needs' ? 'This photo has no description yet. Add one below, or in its settings on the Images screen.' : 'With nothing typed below, the photo’s own description is used.'}</p>` : ''}</div>` : ''}
    ${b.type === 'gallery' ? galleryList(b.props.photos, assets) : ''}
    <div class="se-group">
      ${props.map(([name, kind]) => (b.type === 'icon' && name === 'name' ? iconPicker(b.props.name) : field({ kind, label: meta(b.type, name).label, hint: meta(b.type, name).hint, values: meta(b.type, name).values, value: b.props[name], f: `prop:${name}`, pages })))}
      ${styles.map(([name, kind]) => field({ kind: { k: 'enum', values: kind.values }, label: meta(b.type, name).label, values: meta(b.type, name).values, value: b.style[name] ?? kind.values[0], f: `style:${name}` }))}
    </div>
    ${b.type === 'columns' ? b.props.cols.map((c, i) => html`<fieldset class="se-group"><legend>Column ${i + 1}</legend>
        ${c.length ? html`<ul class="se-tree">${c.map((x) => html`<li><button type="button" class="se-row" data-act="select" data-id="${x.id}">${blockTitle(x)}</button></li>`)}</ul>` : html`<p class="muted small" style="margin:0">Empty.</p>`}
        ${addBlockRow(b.id, i, true)}
      </fieldset>`) : ''}
    <label class="field">Move to another section<select data-move>${options(others.filter((o) => o.value !== at.section.id), '', { blank: 'Choose a section…' })}</select></label>
    <p class="sr-only" data-name>${describe(doc, id)}</p>
  </div>`;
}
