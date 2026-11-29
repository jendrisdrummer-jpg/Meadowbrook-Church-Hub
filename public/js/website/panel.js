// The editor's left list and right panel, drawn from the registry: a block's fields come from BLOCKS (what
// it holds) and FIELDS (what to call it), so a new block type needs no new panel code. Pure drawing: these
// return html`` and never touch the page; editor.js wires the clicks and typing.
import { html, icon, options, raw } from '../lib.js';
import { BLOCKS, FIELDS, SECTION_FIELDS, SECTION_VARIANTS, SECTION_TEMPLATES, LIMITS, has } from '../site/registry.js';
import { richToText } from '../site/richtext.js';
import { locate, describe } from '../site/ops.js';

const GROUPS = [['basic', 'Basics'], ['layout', 'Layout']];
const meta = (type, name) => (has(FIELDS, type) && has(FIELDS[type], name) ? FIELDS[type][name] : { label: name });

const choices = (values) => Object.entries(values).map(([value, label]) => ({ value, label }));

// A short name for a section in the list: its first heading, or “Section N”.
export function sectionTitle(sec, n) {
  const find = (blocks) => {
    for (const b of blocks) {
      if (b.type === 'heading' && b.props.text) return b.props.text;
      if (b.type === 'columns') for (const c of b.props.cols) { const h = find(c); if (h) return h; }
    }
    return '';
  };
  return find(sec.blocks) || `Section ${n + 1}`;
}
export function blockTitle(b) {
  const words = b.type === 'heading' ? b.props.text : b.type === 'button' ? b.props.label : '';
  return words ? `${BLOCKS[b.type].label}: ${String(words).slice(0, 36)}` : BLOCKS[b.type].label;
}

// ---------------------------------------------------------------- the list on the left

export function outline(doc, selected) {
  if (!doc.sections.length) return html`<p class="muted small se-note">This page is empty. Add a section to begin.</p>`;
  const blockRows = (blocks, depth) => blocks.map((b) => html`<li>
      <button type="button" class="se-row" data-act="select" data-id="${b.id}" style="--depth:${depth}" ${b.id === selected ? raw('aria-current="true"') : ''}>${blockTitle(b)}</button>
      ${b.type === 'columns' ? html`<ul class="se-tree">${b.props.cols.map((c, i) => html`<li><span class="se-col" style="--depth:${depth + 1}">Column ${i + 1}</span><ul class="se-tree">${blockRows(c, depth + 2)}</ul></li>`)}</ul>` : ''}
    </li>`);
  return html`<ul class="se-tree">${doc.sections.map((s, n) => html`<li>
      <button type="button" class="se-row se-sec" data-act="select" data-id="${s.id}" style="--depth:0" ${s.id === selected ? raw('aria-current="true"') : ''}>${n + 1}. ${sectionTitle(s, n)}</button>
      <ul class="se-tree">${blockRows(s.blocks, 1)}</ul>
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
    <h2 class="se-h">Section ${n + 1} of ${doc.sections.length}</h2>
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
  const where = at.parent ? `in a column of Columns, in Section ${at.si + 1}` : `in Section ${at.si + 1}`;
  const props = Object.entries(def.props).filter(([, k]) => k.k !== 'cols' && k.k !== 'asset');
  const styles = Object.entries(def.styles);
  const others = doc.sections.map((s, i) => ({ value: s.id, label: `Section ${i + 1}` }));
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

// The picker for "Add a section".
export const sectionChoices = () => html`<div class="se-tpls" role="list">${Object.entries(SECTION_TEMPLATES).map(([id, t]) => html`<button type="button" class="se-tpl" role="listitem" data-tpl="${id}"><b>${t.label}</b><span class="muted small">${t.hint}</span></button>`)}</div>`;
