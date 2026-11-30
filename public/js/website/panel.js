// The editor's left list and right panel, drawn from the registry: a block's fields come from BLOCKS (what
// it holds) and FIELDS (what to call it), so a new block type needs no new panel code. Pure drawing: these
// return html`` and never touch the page; editor.js wires the clicks and typing.
import { html, icon, options, raw } from '../lib.js';
import { iconSvg, ICON_CHOICES } from '../site/icons.js';
import { BLOCKS, FIELDS, SECTION_FIELDS, SECTION_VARIANTS, LIMITS, has, sectionName, firstHeadingId } from '../site/registry.js';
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

export function sectionPanel(doc, id) {
  const at = locate(doc, id);
  const s = at.section;
  const n = at.si;
  const blocks = (list) => list.map((b) => html`<li><button type="button" class="se-row" data-act="select" data-id="${b.id}">${blockTitle(b)}</button></li>`);
  return html`<div class="stack">
    <h2 class="se-h">${sectionName(s, n)}</h2>
    <p class="muted small" style="margin:0">Section ${n + 1} of ${doc.sections.length}</p>
    <p class="muted small" style="margin:0">Layout, colours and spacing are on the section’s toolbar (Style), and its width and order on the right edge. Add, move or remove it from the toolbar too.</p>
    <fieldset class="se-group"><legend>In this section</legend>
      ${s.blocks.length ? html`<ul class="se-tree">${blocks(s.blocks)}</ul>` : html`<p class="muted small" style="margin:0">This section is empty. Add a block, or remove the section.</p>`}
      ${addBlockRow(s.id, null, s.blocks.length < LIMITS.blocksPerSection)}
    </fieldset>
  </div>`;
}

export function blockPanel(doc, id, pages) {
  const at = locate(doc, id);
  const b = at.block;
  const def = BLOCKS[b.type];
  const sname = sectionName(at.section, at.si);
  const where = at.parent ? `in a column, in “${sname}”` : `in “${sname}”`;
  const props = Object.entries(def.props).filter(([, k]) => k.k !== 'cols' && k.k !== 'asset');
  const styles = Object.entries(def.styles);
  const others = doc.sections.map((s, i) => ({ value: s.id, label: `${i + 1} · ${sectionName(s, i)}` }));
  return html`<div class="stack">
    <h2 class="se-h">${def.label}</h2>
    <p class="muted small" style="margin:0">${where}. ${def.hint}</p>
    ${actionBar('block', { up: at.index > 0, down: at.index < at.list.length - 1, section: false })}
    <div class="se-group">
      ${props.map(([name, kind]) => (b.type === 'icon' && name === 'name' ? iconPicker(b.props.name) : field({ kind, label: meta(b.type, name).label, hint: meta(b.type, name).hint, values: meta(b.type, name).values, value: b.props[name], f: `prop:${name}`, pages })))}
      ${b.type === 'image' ? html`<p class="muted small" style="margin:0">Choosing a picture comes in a later step. For now this shows a box where it will go.</p>` : ''}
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
