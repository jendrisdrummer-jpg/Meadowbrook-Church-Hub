// The Sections gallery (R4, v1): a large native <dialog> with the categories on the left and a picture of every
// ready-made section on the right. Each picture is the real section, drawn by the same renderer and stylesheet as
// the site, in a small inert frame (so it is the church's own look: with the theme's stylesheet linked, the pictures follow
// the church's theme, R8). Choosing one adds it and, unless "keep this open" is ticked, closes the gallery.
import { html, mount, icon, trapTab, $ } from '../lib.js';
import { SECTION_TEMPLATES, SECTION_CATEGORIES, has } from '../site/registry.js';
import { renderPage } from '../site/render.js';
import { addSection } from '../site/ops.js';
import { themeClass, themeCssHref, DEFAULT_THEME } from '../site/themes/index.js';

const FRAME_W = 640; // the page is drawn this wide, then scaled to fit the card
const FRAME_H = 380;

// One section as a small web page. Nothing here is typed by a person: the section comes from the registry, and the
// renderer escapes everything. The frame is sandboxed with no scripts at all.
export function thumbDoc(id, church = '', themeHref = '') {
  const t = has(SECTION_TEMPLATES, id) ? SECTION_TEMPLATES[id] : null;
  if (!t) return '';
  const doc = addSection({ v: 1, sections: [] }, 0, id, { sample: true, church }).doc;
  const body = renderPage(doc, {}, {}, { sketch: true }).html;
  return `<!doctype html><html lang="en" class="${themeClass(DEFAULT_THEME)}"><head><meta charset="utf-8"><meta name="viewport" content="width=${FRAME_W}"><link rel="stylesheet" href="/site/site.css"><link rel="stylesheet" href="${themeCssHref(DEFAULT_THEME)}">${/^\/site\/theme\.css\?[A-Za-z0-9=&_.-]{1,200}$/.test(themeHref) ? `<link rel="stylesheet" href="${themeHref}">` : ''}<style>html{overflow:hidden}main{min-height:100vh;display:flex;flex-direction:column}main>.sec{flex:1;display:flex;flex-direction:column;justify-content:center}.sec-in:empty::after{content:'An empty section. Blocks go here.';display:block;padding:28px;text-align:center;color:#4a5565;border:2px dashed #6b7686;border-radius:12px}</style></head><body><main>${body}</main></body></html>`;
}

// What the grid shows for a category and a search. Pure, so it is tested without a browser.
// The plain words a section's sample shows, so a search for "Sundays" or "kids" finds it.
const wordsOf = (v, out = []) => {
  if (typeof v === 'string') out.push(v);
  else if (Array.isArray(v)) v.forEach((x) => wordsOf(x, out));
  else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) if (['props', 'blocks', 'cols', 'text', 'label', 'body', 'runs', 't', 'items'].includes(k)) wordsOf(x, out);
  return out;
};
export function galleryItems(category = 'All', query = '') {
  const q = query.trim().toLowerCase();
  return Object.entries(SECTION_TEMPLATES)
    .filter(([, t]) => (category === 'All' || t.category === category) && (!q || `${t.label} ${t.hint} ${t.keywords || ''} ${wordsOf(t.sample).join(' ')}`.toLowerCase().includes(q)))
    .map(([id, t]) => ({ id, label: t.label, hint: t.hint, category: t.category }));
}

const card = (it, church, themeHref) => html`<li class="se-card">
  <div class="se-thumb" aria-hidden="true"><iframe class="se-thumb-f" sandbox="" inert tabindex="-1" loading="lazy" title="" srcdoc="${thumbDoc(it.id, church, themeHref)}" style="width:${FRAME_W}px;height:${FRAME_H}px"></iframe></div>
  <button type="button" class="se-cardbtn" data-tpl="${it.id}"><b>${it.label}</b><span class="muted small">${it.hint}</span></button>
</li>`;

// Opens the gallery. `add(id)` is called for every choice; it throws nothing the gallery needs to handle.
// Resolves when the gallery closes.
export function openGallery({ add, church = '', themeCss = '' }) {
  return new Promise((resolve) => {
    const d = document.createElement('dialog');
    d.className = 'se-gallery';
    d.setAttribute('aria-labelledby', 'se-gal-title');
    const cats = ['All', ...SECTION_CATEGORIES];
    let category = 'All';
    let query = '';
    mount(d, html`<form method="dialog" class="se-gal-form">
      <div class="se-gal-head"><h2 id="se-gal-title">Add a section</h2>
        <label class="se-search"><span class="sr-only">Search sections</span>${icon('search')}<input type="search" data-gal-search placeholder="Search sections" autocomplete="off" spellcheck="false"></label>
        <button type="button" class="icon-btn" data-close aria-label="Close">${icon('x')}</button></div>
      <div class="se-gal-main">
        <nav class="se-gal-cats" aria-label="Kinds of section"><div class="se-gal-catlist" data-cats></div></nav>
        <div class="se-gal-grid" data-grid tabindex="-1"></div>
      </div>
      <div class="se-gal-foot"><label class="check"><input type="checkbox" data-keep> <span>Keep this open to add several</span></label><button type="button" class="btn" data-close>Done</button></div>
    </form>`);
    document.body.append(d);
    const grid = $('[data-grid]', d);
    const catBox = $('[data-cats]', d);
    const drawCats = () => mount(catBox, html`${cats.map((c) => html`<button type="button" class="se-gal-cat ${c === category ? 'on' : ''}" data-cat="${c}" aria-pressed="${String(c === category)}">${c}</button>`)}`);
    const fit = () => { const w = $('.se-thumb', d)?.clientWidth || 0; if (w) grid.style.setProperty('--k', String(w / FRAME_W)); };
    const drawGrid = () => {
      const items = galleryItems(category, query);
      mount(grid, items.length ? html`<ul class="se-cards" role="list">${items.map((it) => card(it, church, themeCss))}</ul>` : html`<div class="se-gal-none"><p>No sections match “${query.trim()}”.</p><button type="button" class="btn" data-act="show-all">Show all sections</button></div>`);
      fit();
    };
    drawCats();
    drawGrid();
    const ro = new ResizeObserver(fit);
    ro.observe(grid);
    let said = '';
    const live = document.createElement('div');
    live.className = 'sr-only';
    live.setAttribute('aria-live', 'polite');
    d.append(live);
    d.addEventListener('click', (e) => {
      const c = e.target.closest('[data-cat]');
      if (c) { category = c.dataset.cat; drawCats(); drawGrid(); $(`[data-cat="${CSS.escape(category)}"]`, d)?.focus(); return; }
      if (e.target.closest('[data-act="show-all"]')) { query = ''; category = 'All'; $('[data-gal-search]', d).value = ''; drawCats(); drawGrid(); $('[data-gal-search]', d).focus(); return; }
      const t = e.target.closest('[data-tpl]');
      if (t && has(SECTION_TEMPLATES, t.dataset.tpl)) {
        const keep = $('[data-keep]', d).checked;
        add(t.dataset.tpl);
        if (keep) { said = said === 'Added.' ? 'Added again.' : 'Added.'; live.textContent = said; } else d.close();
        return;
      }
      if (e.target.closest('[data-close]')) d.close();
    });
    d.addEventListener('input', (e) => { if (e.target.matches('[data-gal-search]')) { query = e.target.value; drawGrid(); } });
    d.addEventListener('close', () => { ro.disconnect(); d.remove(); resolve(); });
    trapTab(d);
    d.showModal();
    fit();
    $('[data-gal-search]', d)?.focus();
  });
}
