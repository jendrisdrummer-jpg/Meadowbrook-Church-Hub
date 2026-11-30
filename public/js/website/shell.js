// The full-screen editor's furniture (R3): the top bar, the left rail, the drawers, the Screen switch and the
// small pop-ups. Pure drawing and a little arithmetic; editor.js owns the page and wires the clicks.
// Later steps add to this on purpose: the Blocks and Sections drawers (R4) are two more entries in RAIL and
// DRAWERS, the floating toolbars draw into the [data-overlay] layer, and the Theme tab's drawers (R8) replace
// the stub in themeDrawer().
import { html, icon, raw } from '../lib.js';
import { locate, describe } from '../site/ops.js';
import { blockTitle, sectionHeading } from './panel.js';
import { firstHeadingId } from '../site/registry.js';

// ---------------------------------------------------------------- Close: back to where the person came from
// The Website screen that opened the editor (Overview or Pages) is kept for the session, so a reload or a move
// from one page to another inside the editor still closes back to it. Anything else means the Overview.
const keep = (() => { try { return window.sessionStorage; } catch { return null; } })();
// The same shape the router accepts (website.js: /website, /website/a, /website/a/b), and never an edit screen.
export const inSpace = (p) => typeof p === 'string' && /^\/website(?:\/\w+(?:\/\w+)?)?$/.test(p) && !/^\/website\/edit(?:\/|$)/.test(p);
export function closeTarget(prevPath, store = keep) {
  let from = '';
  try { if (inSpace(prevPath)) store?.setItem('mb-site-from', prevPath); from = store?.getItem('mb-site-from') || ''; } catch { /* storage may be blocked */ }
  return inSpace(from) ? from : '/website';
}
export const forgetOrigin = () => { try { keep?.removeItem('mb-site-from'); } catch { /* fine */ } };

// ---------------------------------------------------------------- the Screen switch
export const LAPTOP_MIN = 1100; // the site's own laptop layout starts here (site.css)
export const SCREENS = {
  desktop: { label: 'Desktop', icon: 'monitor', note: 'As wide as your window' },
  tablet: { label: 'Tablet', icon: 'tablet', note: '820 px wide', width: 820 },
  phone: { label: 'Phone', icon: 'phone', note: '390 px wide', width: 390 },
};
const MAX_PAGE = 1600; // a very wide window shows the page no wider than this, centred
const GAP = 16; // air round a tablet or phone frame

// Which Screen is really shown, and how big the frame is, for the room there is. The page is drawn at real size,
// never scaled: a Desktop page is as wide as the area beside the rail, so what you see is what a visitor's browser shows.
export function layoutFor(want, stage) {
  const sw = Math.max(0, stage?.w || 0);
  const sh = Math.max(0, stage?.h || 0);
  const canDesktop = sw >= LAPTOP_MIN;
  const device = want === 'desktop' && !canDesktop ? 'tablet' : (Object.hasOwn(SCREENS, want) ? want : 'desktop');
  if (device === 'desktop') return { device, canDesktop, framed: false, width: Math.min(sw, MAX_PAGE), height: sh };
  return { device, canDesktop, framed: true, width: Math.max(0, Math.min(SCREENS[device].width, sw - GAP * 2)), height: Math.max(0, sh - GAP * 2) };
}

export const screenPop = (device, canDesktop) => html`<div class="se-pop-in" role="group" aria-label="Show the page as">
  ${Object.entries(SCREENS).map(([key, s]) => {
    const off = key === 'desktop' && !canDesktop;
    return html`<button type="button" class="se-opt ${device === key ? 'on' : ''}" data-screen="${key}" aria-pressed="${String(device === key)}" ${off ? raw('disabled aria-describedby="se-desk-why"') : ''}>
      <span class="se-opt-ic">${icon(s.icon)}</span><span class="se-opt-t"><b>${s.label}</b><span class="small muted">${s.note}</span></span><span class="se-opt-ck">${device === key ? icon('check') : ''}</span></button>`;
  })}
  ${canDesktop ? '' : html`<p class="small muted se-pop-note" id="se-desk-why">Your window is narrower than a laptop screen, so this shows the tablet layout.</p>`}
</div>`;

// ---------------------------------------------------------------- the top bar
export const barHtml = (pageTitle) => html`<header class="se-bar" data-region="bar">
  <div class="se-bar-l">
    <div class="seg se-tabs" role="group" aria-label="What to change">
      <button type="button" data-tab="page" class="on" aria-pressed="true">Page</button>
      <button type="button" data-tab="theme" aria-pressed="false">Theme</button>
    </div>
    <h1 class="se-title"><button type="button" class="se-pagebtn" data-act="page-menu" aria-expanded="false" title="${pageTitle}"><span class="sr-only">Editing </span><span data-pagename>${pageTitle}</span>${icon('down')}</button></h1>
  </div>
  <div class="se-bar-m">
    <button type="button" class="icon-btn" data-act="undo" aria-label="Undo" title="Undo (Ctrl+Z)">${icon('undo')}</button>
    <button type="button" class="icon-btn" data-act="redo" aria-label="Redo" title="Redo (Ctrl+Shift+Z)">${icon('redo')}</button>
    <span class="se-save" data-save></span>
  </div>
  <div class="se-bar-r">
    <button type="button" class="btn se-preview" data-act="preview" title="Look at the page in a new tab">${icon('external')}<span>Preview</span></button>
    <button type="button" class="icon-btn se-close" data-act="close" aria-label="Close the editor" title="Close the editor">${icon('x')}</button>
  </div>
</header>`;

// ---------------------------------------------------------------- the left rail
// Words always show under the icons (an icon-only rail fails "plain words"). The Theme tab swaps these for its own five in R8.
export const RAIL = {
  page: [
    { key: 'sections', label: 'Sections', icon: 'grid', act: 'add-section', hint: 'Add a section to the page' },
    { key: 'pages', label: 'Pages', icon: 'file', drawer: 'pages', hint: 'Pages and what is on this one' },
    { key: 'edit', label: 'Edit', icon: 'edit', act: 'edit-panel', panel: true, hint: 'Change the selected section or block' },
  ],
  // The Theme tab's five, shown now so the shape is clear; they come alive with the themes (R8).
  theme: ['Colours', 'Fonts', 'Shape and buttons', 'Header and footer', 'Motion'].map((label, i) => ({ key: `theme${i}`, label, icon: ['wand', 'book', 'grid', 'monitor', 'play'][i], soon: true })),
};
export const railHtml = (tab, S) => html`<nav class="se-rail" aria-label="Editor tools" data-region="rail"><div class="se-rail-in" role="toolbar" aria-label="Tools" aria-orientation="vertical">
  ${RAIL[tab].map((b) => {
    if (b.soon) return html`<button type="button" class="se-rb soon" data-rail="${b.key}" aria-disabled="true" title="Arrives with themes">${icon(b.icon)}<span>${b.label}</span></button>`;
    const open = b.drawer ? S.drawer === b.drawer : b.panel ? S.panel : false;
    return html`<button type="button" class="se-rb ${open ? 'on' : ''}" data-rail="${b.key}" ${b.drawer ? html`data-drawer-btn="${b.drawer}"` : ''} data-act="${b.act || 'drawer'}" ${b.drawer || b.panel ? html`aria-expanded="${String(open)}"` : ''} title="${b.hint}">${icon(b.icon)}<span>${b.label}</span></button>`;
  })}
  <span class="se-rail-gap" aria-hidden="true"></span>
  <button type="button" class="se-rb ${S.screenOpen ? 'on' : ''}" data-rail="screen" data-act="screen" aria-expanded="${String(!!S.screenOpen)}" aria-label="Screen: ${SCREENS[S.device].label}" title="Show the page at laptop, tablet or phone size">${icon(SCREENS[S.device].icon)}<span>Screen</span></button>
</div></nav>`;

// ---------------------------------------------------------------- the left drawers
const where = (p) => (p.slug === '' ? 'Front page' : `/${p.slug}`);

export const pageRows = (pages, currentId, query = '') => {
  const q = query.trim().toLowerCase();
  const live = pages.filter((p) => !p.deleted && (!q || p.title.toLowerCase().includes(q) || where(p).toLowerCase().includes(q)));
  if (!live.length) return html`<p class="muted small se-note">No page called that.</p>`;
  return html`<ul class="se-pages" role="list">${live.map((p) => html`<li><button type="button" class="se-prow" data-act="goto" data-id="${p.id}" ${p.id === currentId ? raw('aria-current="page"') : ''}>
    <span class="se-prow-t">${p.title}</span><span class="se-prow-s small muted">${where(p)}</span>${p.id === currentId ? html`<span class="se-prow-ck">${icon('check')}</span>` : ''}</button></li>`)}</ul>`;
};

export const searchBox = (label, attr) => html`<label class="se-search"><span class="sr-only">${label}</span>${icon('search')}<input type="search" ${raw(attr)} placeholder="${label}" autocomplete="off" spellcheck="false"></label>`;

export const pagesDrawer = (tab) => html`<div class="se-dh"><h2 class="se-dt" data-heading tabindex="-1">Pages</h2><button type="button" class="icon-btn" data-act="close-drawer" aria-label="Close the pages drawer">${icon('x')}</button></div>
  <div class="seg se-dtabs" role="group" aria-label="Show">
    <button type="button" data-ptab="pages" class="${tab === 'pages' ? 'on' : ''}" aria-pressed="${String(tab === 'pages')}">Pages</button>
    <button type="button" data-ptab="outline" class="${tab === 'outline' ? 'on' : ''}" aria-pressed="${String(tab === 'outline')}">This page</button>
  </div>
  <div class="se-dbody" data-pane="pages" ${tab === 'pages' ? '' : 'hidden'}>${searchBox('Search pages', 'data-page-search')}<div data-pagelist></div></div>
  <div class="se-dbody" data-pane="outline" ${tab === 'outline' ? '' : 'hidden'}><div data-outline></div></div>
  <div class="se-dfoot"><a href="#/website/pages" class="small">Manage pages</a></div>`;

export const themeDrawer = () => html`<div class="se-dh"><h2 class="se-dt" data-heading tabindex="-1">Theme</h2><button type="button" class="icon-btn" data-act="close-drawer" aria-label="Close the theme drawer">${icon('x')}</button></div>
  <div class="se-dbody"><div class="se-soon">${icon('wand')}<p><b>Themes arrive in a later step.</b></p><p class="muted small">Then you can change the colours, fonts and look of the whole site from here, and watch the page change as you go.</p><button type="button" class="btn small" data-tab="page">Back to the page</button></div></div>`;

// The outline: every section and block, named by what it holds, each with a select button and Move up and Move down.
// This is the keyboard and screen-reader way to any item, and the way to one that is hidden or off screen.
export function pageOutline(doc, selected) {
  if (!doc.sections.length) return html`<p class="muted small se-note">This page is empty. Add a section to begin.</p>`;
  const row = (id, label, depth, cls = '') => {
    const at = locate(doc, id);
    const first = at.index === 0;
    const last = at.index === at.list.length - 1;
    const name = describe(doc, id);
    return html`<div class="se-orow ${cls}" style="--depth:${depth}">
      <button type="button" class="se-osel" data-act="select" data-id="${id}" data-rk="s:${id}" ${id === selected ? raw('aria-current="true"') : ''}>${label}</button>
      <button type="button" class="icon-btn se-omv" data-act="row-up" data-id="${id}" data-rk="u:${id}" aria-label="Move ${name} up" title="Move up" ${first ? 'disabled' : ''}>${icon('up')}</button>
      <button type="button" class="icon-btn se-omv" data-act="row-down" data-id="${id}" data-rk="d:${id}" aria-label="Move ${name} down" title="Move down" ${last ? 'disabled' : ''}>${icon('down')}</button></div>`;
  };
  const blocks = (list, depth, firstHead) => list.map((b) => html`${row(b.id, blockTitle(b, b.id === firstHead), depth)}
    ${b.type === 'columns' ? b.props.cols.map((c, i) => html`<p class="se-ocol" style="--depth:${depth + 1}">Column ${i + 1}</p>${blocks(c, depth + 2, firstHead)}`) : ''}`);
  return html`${doc.sections.map((s, n) => html`<section class="se-osec" aria-label="Section ${n + 1}">${row(s.id, html`<span class="se-onum">${n + 1}</span>${sectionHeading(s, n)}`, 0, 'se-osec-row')}${blocks(s.blocks, 1, firstHeadingId(s))}</section>`)}`;
}

// ---------------------------------------------------------------- the shortcuts list (Ctrl+/)
const SHORTCUTS = [
  ['Tab, Shift+Tab', 'Next or previous section or block on the page'],
  ['Enter', 'Change the words of the selected item'],
  ['Alt+↑, Alt+↓', 'Move it up or down'],
  ['Ctrl+D', 'Duplicate it'],
  ['Delete', 'Remove it (Undo brings it back)'],
  ['Esc', 'Close a drawer, or select what the item sits in'],
  ['Ctrl+Z, Shift+Ctrl+Z', 'Undo, redo'],
  ['F6, Shift+F6', 'Move between the top bar, the tools, the page and the panels'],
  ['Ctrl+/', 'Show this list'],
];
export const shortcutsBody = () => html`<p class="muted small" style="margin-top:0">On a Mac, use Cmd where it says Ctrl.</p>
  <dl class="se-keys">${SHORTCUTS.map(([k, d]) => html`<dt>${k}</dt><dd>${d}</dd>`)}</dl>`;

// ---------------------------------------------------------------- pop-ups that never leave the screen
// Opens below the anchor (or to its right, for the rail), flips above when there is no room below, and is
// pulled back inside the window on every side.
export function placePop(pop, anchor, side = 'below') {
  const a = anchor.getBoundingClientRect();
  pop.style.maxHeight = `${window.innerHeight - 16}px`;
  const r = pop.getBoundingClientRect();
  let left;
  let top;
  if (side === 'right') { left = a.right + 8; top = a.bottom - r.height; } else {
    left = a.left;
    top = a.bottom + 6;
    if (top + r.height > window.innerHeight - 8) top = a.top - 6 - r.height;
  }
  left = Math.min(Math.max(8, left), Math.max(8, window.innerWidth - r.width - 8));
  top = Math.min(Math.max(8, top), Math.max(8, window.innerHeight - r.height - 8));
  pop.style.left = `${Math.round(left)}px`;
  pop.style.top = `${Math.round(top)}px`;
}
