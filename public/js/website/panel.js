// The editor's left list and right panel, drawn from the registry: a block's fields come from BLOCKS (what
// it holds) and FIELDS (what to call it), so a new block type needs no new panel code. Pure drawing: these
// return html`` and never touch the page; editor.js wires the clicks and typing.
import { html, icon, options, raw } from '../lib.js';
import { BLOCKS, FIELDS, SECTION_FIELDS, SECTION_VARIANTS, SECTION_TEMPLATES, SECTION_CATEGORIES, LIMITS, has, sectionName, firstHeadingId } from '../site/registry.js';
import { richToText } from '../site/richtext.js';
import { locate, describe } from '../site/ops.js';

const GROUPS = [['basic', 'Basics'], ['layout', 'Layout']];
const meta = (type, name) => (has(FIELDS, type) && has(FIELDS[type], name) ? FIELDS[type][name] : { label: name });

const choices = (values) => Object.entries(values).map(([value, label]) => ({ value, label }));

// A section's line in the list: its first heading (calm, no kind), or "Section N".
const sectionHeading = (s, n) => {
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

// ---------------------------------------------------------------- the list on the left

export function outline(doc, selected) {
  if (!doc.sections.length) return html`<p class="muted small se-note">This page is empty. Add a section to begin.</p>`;
  const blockRows = (blocks, depth, firstHead) => blocks.map((b) => html`<li>
      <button type="button" class="se-row" data-act="select" data-id="${b.id}" style="--depth:${depth}" ${b.id === selected ? raw('aria-current="true"') : ''}>${blockTitle(b, b.id === firstHead)}</button>
      ${b.type === 'columns' ? html`<ul class="se-tree">${b.props.cols.map((c, i) => html`<li><span class="se-col" style="--depth:${depth + 1}">Column ${i + 1}</span><ul class="se-tree">${blockRows(c, depth + 2, firstHead)}</ul></li>`)}</ul>` : ''}
    </li>`);
  return html`<ul class="se-tree">${doc.sections.map((s, n) => html`<li>
      <button type="button" class="se-row se-sec" data-act="select" data-id="${s.id}" style="--depth:0" ${s.id === selected ? raw('aria-current="true"') : ''}>${n + 1}. ${sectionHeading(s, n)}</button>
      <ul class="se-tree">${blockRows(s.blocks, 1, firstHeadingId(s))}</ul>
    </li>`)}</ul>`;
}

// ---------------------------------------------------------------- fields

function field({ kind, label, hint, values, value, f, pages }) {
  const help = hint ? html`<span class="muted small">${hint}</span>` : '';
  if (kind.k === 'text') return html`<label class="field">${label}<input type="text" data-f="${f}" maxlength="${kind.max}" value="${value ?? ''}" autocomplete="off">${help}</label>`;
  if (kind.k === 'rich') return html`<label class="field">${label}<textarea data-f="${f}" rows="9" spellcheck="true">${richToText(value)}</textarea>${help}</label>`;
  if (kind.k === 'link') {
    return html`<label class="field">${label}<input type="text" data-f="${f}" data-link list="se-pages" value="${value ?? ''}" autocomplete="off" autocapitalize="none" spellcheck="false" inputmode="url">
      <span class="se-err small" data-err hidden>That address can’t be used. Use a page on this site (like /kids), a web address starting with https://, mailto:, tel:, or #a-section.</span>${help}</label>`;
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
    ${section ? html`<button type="button" class="btn small" data-act="add-section">${icon('plus')} Add a section below</button>` : ''}
  </div>`;

function addBlockRow(containerId, col, canAdd) {
  const id = `se-add-${containerId}-${col ?? 's'}`;
  return html`<div class="se-addrow"><label class="field" for="${id}">Add a block</label>
    <div class="se-addsel"><select id="${id}" data-add-type>${GROUPS.map(([g, name]) => html`<optgroup label="${name}">${Object.entries(BLOCKS).filter(([, b]) => b.group === g).map(([t, b]) => html`<option value="${t}">${b.label}</option>`)}</optgroup>`)}</select>
    <button type="button" class="btn small" data-act="add-block" data-container="${containerId}" ${col != null ? raw(`data-col="${col}"`) : ''} ${canAdd ? '' : 'disabled'}>${icon('plus')} Add</button></div></div>`;
}

// ---------------------------------------------------------------- the panel on the right

export function pagePanel(page, doc) {
  return html`<div class="stack">
    <h2 class="se-h">This page</h2>
    <p class="muted small" style="margin:0">${page.title} · ${page.slug === '' ? 'Front page' : `/${page.slug}`}</p>
    <p style="margin:0">Click a section or a block on the page, or pick one from the list, to change it. Everything saves by itself.</p>
    <div><button type="button" class="btn primary" data-act="add-section">${icon('plus')} Add a section</button></div>
    <p class="muted small" style="margin:0">${doc.sections.length} ${doc.sections.length === 1 ? 'section' : 'sections'}. Shortcuts: Alt+↑ and Alt+↓ move the selection, Ctrl+D duplicates it, Delete removes it, Esc selects what it sits in, Ctrl+Z undoes.</p>
  </div>`;
}

export function sectionPanel(doc, id) {
  const at = locate(doc, id);
  const s = at.section;
  const n = at.si;
  const blocks = (list) => list.map((b) => html`<li><button type="button" class="se-row" data-act="select" data-id="${b.id}">${blockTitle(b)}</button></li>`);
  return html`<div class="stack">
    <h2 class="se-h">${sectionName(s, n)}</h2>
    <p class="muted small" style="margin:0">Section ${n + 1} of ${doc.sections.length}</p>
    ${actionBar('section', { up: n > 0, down: n < doc.sections.length - 1, section: true })}
    <fieldset class="se-group"><legend>Look</legend>
      ${['variant', 'scheme', 'space', 'width'].map((k) => field({ kind: { k: 'enum', values: Object.keys(SECTION_FIELDS[k].values) }, label: SECTION_FIELDS[k].label, values: SECTION_FIELDS[k].values, value: s[k], f: `sec:${k}` }))}
      ${field({ kind: { k: 'text', max: 40 }, label: SECTION_FIELDS.anchor.label, hint: SECTION_FIELDS.anchor.hint, value: s.anchor, f: 'sec:anchor' })}
      <p class="muted small" style="margin:0">${SECTION_VARIANTS[s.variant]?.hint || ''}</p>
    </fieldset>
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
      ${props.map(([name, kind]) => field({ kind, label: meta(b.type, name).label, hint: meta(b.type, name).hint, values: meta(b.type, name).values, value: b.props[name], f: `prop:${name}`, pages }))}
      ${b.type === 'image' ? html`<p class="muted small" style="margin:0">Choosing a picture comes in a later step. For now this shows a box where it will go.</p>` : ''}
      ${styles.map(([name, kind]) => field({ kind: { k: 'enum', values: kind.values }, label: meta(b.type, name).label, values: meta(b.type, name).values, value: b.style[name] ?? kind.values[0], f: `style:${name}` }))}
    </div>
    ${b.type === 'columns' ? b.props.cols.map((c, i) => html`<fieldset class="se-group"><legend>Column ${i + 1}</legend>
        ${c.length ? html`<ul class="se-tree">${c.map((x) => html`<li><button type="button" class="se-row" data-act="select" data-id="${x.id}">${blockTitle(x)}</button></li>`)}</ul>` : html`<p class="muted small" style="margin:0">Empty.</p>`}
        ${addBlockRow(b.id, i, true)}
      </fieldset>`) : ''}
    <label class="field">Move to another section<select data-move>${options(others.filter((o) => o.value !== at.section.id), '', { blank: 'Choose a section…' })}</select></label>
    <p class="muted small" style="margin:0" data-name>${describe(doc, id)}</p>
  </div>`;
}

// Small grey sketches of each layout (lines and boxes), so the picker shows shapes, not just words.
const S = (inner) => raw(`<svg class="se-sketch" viewBox="0 0 120 72" width="120" height="72" fill="none" stroke="currentColor" stroke-linecap="round" aria-hidden="true">${inner}</svg>`);
const line = (x1, x2, y, w = 2.5) => `<path d="M${x1} ${y}H${x2}" stroke-width="${w}"/>`;
const SKETCH = {
  welcome: S(`<rect x="3" y="3" width="114" height="66" rx="5" fill="currentColor" fill-opacity=".14" stroke-width="1.5"/>${line(14, 78, 22, 5)}${line(14, 62, 34)}${line(14, 54, 41)}<rect x="14" y="51" width="28" height="10" rx="5" stroke-width="2"/>`),
  'heading-text': S(`${line(12, 58, 16, 5)}${line(12, 108, 31)}${line(12, 100, 40)}${line(12, 104, 49)}${line(12, 76, 58)}`),
  'text-picture': S(`${line(10, 50, 18, 5)}${line(10, 54, 31)}${line(10, 48, 39)}${line(10, 52, 47)}<rect x="66" y="10" width="46" height="52" rx="4" stroke-width="2"/><path d="m70 54 14-16 10 10 6-6 8 12" stroke-width="2"/>`),
  'three-columns': S([8, 47, 86].map((x) => `${line(x, x + 24, 18, 4)}${line(x, x + 26, 32)}${line(x, x + 22, 40)}${line(x, x + 24, 48)}`).join('')),
  invitation: S(`<rect x="3" y="8" width="114" height="56" rx="5" fill="currentColor" fill-opacity=".14" stroke-width="1.5"/>${line(32, 88, 24, 5)}${line(24, 96, 35)}<rect x="46" y="44" width="28" height="10" rx="5" stroke-width="2"/>`),
  // A dark band with light lines, so it looks different from the Invitation band beside it.
  'next-step': S(`<rect x="3" y="8" width="114" height="56" rx="5" fill="currentColor" fill-opacity=".85" stroke-width="1.5"/><g style="stroke:var(--panel)">${line(36, 84, 26, 5)}${line(28, 92, 37)}<rect x="46" y="45" width="28" height="9" rx="4.5" stroke-width="2"/></g>`),
  blank: S('<rect x="6" y="8" width="108" height="56" rx="5" stroke-width="2" stroke-dasharray="5 5"/>'),
};

// The picker for "Add a section": grouped, each with a sketch, a name and a sentence.
export const sectionChoices = () => html`<div class="se-tplgroups">${SECTION_CATEGORIES.map((cat) => {
  const items = Object.entries(SECTION_TEMPLATES).filter(([, t]) => t.category === cat);
  return items.length ? html`<section aria-labelledby="se-cat-${cat.replace(/\W/g, '')}"><h3 class="se-cat" id="se-cat-${cat.replace(/\W/g, '')}">${cat}</h3>
    <div class="se-tpls">${items.map(([id, t]) => html`<button type="button" class="se-tpl" data-tpl="${id}">${SKETCH[id] || ''}<span class="se-tpl-t"><b>${t.label}</b><span class="muted small">${t.hint}</span></span></button>`)}</div></section>` : '';
})}</div>`;
