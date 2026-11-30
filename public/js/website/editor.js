// The full-screen page editor (R3): a top bar, a left rail, the page at its real size in a sandboxed canvas, drawers
// that slide over it, and today's editing panel. The Hub's own chrome steps aside while it is open.
// The page document is only ever changed by the pure functions in site/ops.js; undo is history.js; saving is
// saver.js. The canvas frame is untrusted: its messages are checked, and the server's cleanDoc is the only gate.
// Layout and the drawers' markup are in shell.js; below 700 px the person gets the "edit text" route (edit-text.js).
import { get, put, html, mount, icon, dialog, toast, toastAction, fail, $, $$ } from '../lib.js';
import { setTitle, go, state } from '../app.js';
import { renderPage } from '../site/render.js';
import { cleanDoc, cleanLink, BLOCKS, LIMITS, has } from '../site/registry.js';
import { textToRich } from '../site/richtext.js';
import * as ops from '../site/ops.js';
import { createHistory } from './history.js';
import { createSaver } from './saver.js';
import { pagePanel, sectionPanel, blockPanel, pageOptions, stylePop } from './panel.js';
import { cleanRects, placeBar, placeGutter } from './rects.js';
import { openGallery } from './gallery.js';
import { openSettings } from './settings.js';
import { SCREENS, layoutFor, closeTarget, forgetOrigin, barHtml, railHtml, screenPop, pagesDrawer, themeDrawer, blocksDrawer, blockTiles, sectionBar, blockBar, gutterBar, widthPop, pageRows, pageOutline, shortcutsBody, placePop } from './shell.js';

const storage = (() => { try { return window.localStorage; } catch { return null; } })();
const session = (() => { try { return window.sessionStorage; } catch { return null; } })();
const sameDoc = (a, b) => JSON.stringify(a) === JSON.stringify(b);
// The editor can't know which pictures exist: it keeps well-formed names and the server decides.
const tidy = (doc) => cleanDoc(doc, { keepAssetNames: true }).doc;
const isEditing = (el) => el && (el.matches?.('input, textarea, select, [contenteditable]') || el.closest?.('dialog[open]'));
const KEY_NAMES = new Set(['Tab', 'Escape', 'Delete', 'Backspace', 'ArrowUp', 'ArrowDown', 'Enter', 'F6', '/', 'd', 'D', 'z', 'Z', 'y', 'Y']);

export default async function editor(el, pageId) {
  // Narrow screens (phones, or a laptop zoomed to 200%) get the simple "edit text" route, not the page builder.
  if (window.matchMedia('(max-width: 699px)').matches) return (await import('./edit-text.js')).default(el, pageId);
  setTitle('Website');
  // The Hub steps aside while editing; the class is taken off again if the editor can't open.
  document.body.classList.add('site-editing');
  const closeTo = closeTarget(state.prevPath); // the screen the person came from
  mount(el, html`<div class="site-ed se-loading" role="status">Opening the editor…</div>`);
  let page;
  let pages;
  try {
    [page, pages] = await Promise.all([get(`/site/pages/${pageId}`), get('/site/pages')]);
  } catch (e) { document.body.classList.remove('site-editing'); mount(el, ''); fail(e); return; }
  // Moved on while the page was loading (the Website menu, a link): don't take the screen over afterwards.
  if (!location.hash.startsWith('#/website/edit/')) { document.body.classList.remove('site-editing'); return; }
  if (page.deleted) { document.body.classList.remove('site-editing'); mount(el, html`<div class="alert bad">That page was deleted. Restore it from the pages list to edit it.</div>`); return; }

  const off = new AbortController();
  const alive = () => { if (!el.isConnected) { off.abort(); return false; } return true; };
  setTitle(`Editing: ${page.title}`);
  let want = 'desktop';
  try { const w = session?.getItem('mb-site-screen'); if (w && Object.hasOwn(SCREENS, w)) want = w; } catch { /* fine */ }
  const S = {
    undoToast: null, doc: tidy(page.draft), selected: null, frameReady: false, announcedProblems: new Set(),
    want, device: want, canDesktop: true, tab: 'page', drawer: null, pagesTab: 'pages', pageQuery: '', blockQuery: '',
    panel: false, screenOpen: false, pop: null,
    rect: null, view: null, barKind: null, // where the selected item is on the canvas (reported by the frame), and which toolbars are drawn
  };
  const hist = createHistory();
  const previewPath = (p) => `/site-preview${p.slug === '' ? '/' : `/${p.slug}`}`;

  mount(el, html`<div class="site-ed" data-ed>
    <a class="se-skip" href="#se-canvas" data-act="skip">Skip to the page</a>
    ${barHtml(page.title)}
    <div data-banner></div>
    <div class="se-body">
      <div data-rail-host></div>
      <div class="se-work">
        <section class="se-stage" id="se-canvas" data-stage data-region="canvas" aria-label="${page.title} page, editing">
          <div class="se-frame-wrap" data-wrap><iframe class="se-frame" data-frame title="${page.title} page, editing" sandbox="allow-scripts"></iframe></div>
          <div class="se-overlay" data-overlay data-tools></div>
        </section>
        <aside class="se-drawer left" data-drawer data-region="drawer" aria-label="Pages and what is on this one" inert></aside>
        <aside class="se-drawer right" data-panelwrap data-region="panel" aria-label="Change the selection" inert>
          <button type="button" class="icon-btn se-pclose" data-act="close-panel" aria-label="Close this panel">${icon('x')}</button>
          <div class="se-panel" data-panel tabindex="-1"></div>
        </aside>
      </div>
    </div>
    <div class="sr-only" aria-live="polite" data-live></div>
    ${pageOptions(pages)}
  </div>`);
  const $b = (s) => $(s, el);
  const frame = $b('[data-frame]');
  $b('.se-title').setAttribute('tabindex', '-1');
  $b('.se-title').focus({ preventScroll: true });

  // ---------------------------------------------------------------- saving
  const saver = createSaver({
    pageId: page.id, userId: state.me?.id ?? 'x', rev: page.draft_rev, storage,
    send: (doc, rev) => put(`/site/pages/${page.id}/draft`, { doc, rev }),
    onState: (state, info) => drawSave(state, info),
    onSaved: ({ doc, problems, newer }) => {
      for (const p of problems) if (!S.announcedProblems.has(p)) { S.announcedProblems.add(p); toast(p); }
      // Show exactly what the server kept (trimmed words, a refused link), unless more edits arrived meanwhile.
      if (!newer && !sameDoc(doc, S.doc)) { S.doc = doc; drawFrame(); drawOutline(); if (!isEditing(document.activeElement) || !$b('[data-panel]').contains(document.activeElement)) drawPanel(); }
    },
  });
  function drawSave(state, info = {}) {
    if (!alive()) return;
    // Plain text with a small icon, not a button-sized pill. On a narrow bar the word hides unless something is wrong.
    const pill = $b('[data-save]');
    const words = { saved: ['Saved', 'good', 'check'], waiting: ['Saving…', '', 'clock'], saving: ['Saving…', '', 'clock'], retrying: ['Not saved. Trying again…', 'warn', 'alert'], conflict: ['Not saved', 'bad', 'alert'], rejected: ['Not saved', 'bad', 'alert'] }[state];
    mount(pill, html`${icon(words[2], 'ic small-ic')}<span class="se-save-w">${words[0]}</span>`);
    pill.className = `se-save ${words[1]}`;
    pill.title = words[0];
    const banner = $b('[data-banner]');
    if (state === 'conflict') {
      mount(banner, html`<div class="alert bad se-alert" role="alert"><span>Someone else changed this page. Reload to see their changes; yours are kept on this computer.</span> <button type="button" class="btn small" data-act="reload">Reload the page</button></div>`);
    } else if (state === 'rejected') {
      mount(banner, html`<div class="alert bad se-alert" role="alert"><span>${info.message || 'This page couldn’t be saved.'}</span> <button type="button" class="btn small" data-act="retry">Try again</button></div>`);
    } else if (!banner.querySelector('[data-restore]')) mount(banner, '');
    layoutStage(); // the banner takes a little height
  }
  window.addEventListener('beforeunload', (e) => { if (alive() && (saver.unsaved || saver.state === 'saving')) { e.preventDefault(); e.returnValue = ''; } }, { signal: off.signal });
  window.addEventListener('hashchange', () => { if (alive() && !location.hash.startsWith(`#/website/edit/${page.id}`)) saver.flush(); }, { signal: off.signal });

  // What an earlier visit left behind (a closed tab, a lost connection).
  const left = saver.pending();
  if (left && !sameDoc(tidy(left.doc), S.doc)) {
    if (left.rev === page.draft_rev) {
      mount($b('[data-banner]'), html`<div class="alert se-alert" data-restore><span>Changes from your last visit were never saved.</span>
        <button type="button" class="btn small" data-act="restore">Restore them</button> <button type="button" class="btn small" data-act="discard">Throw them away</button></div>`);
    } else {
      // The page was saved by someone since: say who and when, and make leaving it alone the easy choice.
      const when = page.draft_at ? new Date(`${page.draft_at.replace(' ', 'T')}Z`).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '';
      const who = page.draft_by_name || 'Someone';
      setTimeout(async () => {
        if (!alive()) return;
        const replace = await dialog({
          title: 'Changes from an earlier visit', submit: 'Replace it with my earlier changes', cancel: 'Keep what’s there', danger: true,
          body: html`<p>Some changes you made earlier were never saved. Since then, ${who} changed this page${when ? html` (${when})` : ''}.</p>
            <p>If you restore your earlier changes, they replace ${who === 'Someone' ? 'what is on the page now' : `${who}’s version`}. If you keep what’s there, your earlier changes are thrown away.</p>`,
          onOpen: (d) => d.querySelector('[data-close]:not(.icon-btn)')?.focus(),
        });
        if (replace === true) actions.restore(); else saver.discardPending();
      }, 0);
    }
  }

  // ---------------------------------------------------------------- the canvas
  const send = (msg) => { if (S.frameReady) frame.contentWindow?.postMessage(msg, '*'); };
  function drawFrame() {
    send({ type: 'html', html: renderPage(S.doc, {}, {}, { edit: true, base: '/site-preview' }).html.toString(), selected: S.selected });
  }
  // A one-use token rides in the frame's address (never sent to the server); the canvas script reads it once, clears it
  // and puts it on every message, so only the frame this editor opened is listened to.
  const token = crypto.randomUUID();
  frame.src = `${previewPath(page)}?edit=1#t=${token}`;

  // The page is drawn at real size: as wide as the area beside the rail on Desktop, 820 px on Tablet, 390 px on Phone.
  // Drawers and panels float over it and never change its width, so the layout being judged doesn't move.
  function layoutStage() {
    if (!alive()) return;
    const stage = $b('[data-stage]');
    const wrap = $b('[data-wrap]');
    const L = layoutFor(S.want, { w: stage.clientWidth, h: stage.clientHeight });
    const changed = L.device !== S.device || L.canDesktop !== S.canDesktop;
    S.device = L.device;
    S.canDesktop = L.canDesktop;
    wrap.classList.toggle('framed', L.framed);
    wrap.dataset.device = L.device;
    wrap.style.width = `${L.width}px`;
    wrap.style.height = `${L.height}px`;
    if (changed) { drawRail(); if (S.screenOpen) openScreen(); }
    placeBars();
  }
  new ResizeObserver(layoutStage).observe($b('[data-stage]'));

  // ---------------------------------------------------------------- the rail, drawers and pop-ups
  // Clear first, then set on the next frame, so the same words said twice are still spoken twice.
  const announce = (msg) => {
    if (!msg) return;
    const live = $b('[data-live]');
    live.textContent = '';
    requestAnimationFrame(() => { live.textContent = msg; });
  };
  function drawRail() {
    const had = document.activeElement?.closest?.('[data-rail]')?.dataset.rail;
    mount($b('[data-rail-host]'), railHtml(S.tab, S));
    // One stop in the Tab order; the arrow keys move along the rail.
    const btns = $$('.se-rb', el);
    btns.forEach((b, i) => b.setAttribute('tabindex', (had ? b.dataset.rail === had : i === 0) ? '0' : '-1'));
    if (had) $b(`[data-rail="${had}"]`)?.focus();
  }
  const railBtn = (key) => $b(`[data-rail="${key}"]`);
  function setTab(tab) {
    if (tab === S.tab) return;
    S.tab = tab;
    $$('[data-tab]', $b('.se-tabs')).forEach((b) => { const on = b.dataset.tab === tab; b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); });
    closePop();
    if (tab === 'theme') setDrawer('theme', { focus: false });
    else if (S.drawer === 'theme') setDrawer(null);
    drawRail();
  }

  // The left drawer: Pages (and, from R4, Blocks) or the Theme stub. It slides over the page; it never resizes it.
  function setDrawer(name, { focus = true, back = false } = {}) {
    const d = $b('[data-drawer]');
    const was = S.drawer;
    S.drawer = name;
    if (name && S.panel) { S.panel = false; drawPanel(); } // one drawer at a time
    if (name && name !== was) {
      mount(d, name === 'pages' ? pagesDrawer(S.pagesTab) : name === 'blocks' ? blocksDrawer() : themeDrawer());
      d.setAttribute('aria-label', name === 'pages' ? 'Pages and what is on this one' : name === 'blocks' ? 'Blocks you can add' : 'Theme');
      if (name === 'pages') { drawPageList(); drawOutline(); }
      if (name === 'blocks') { const q = $b('[data-block-search]'); if (q) q.value = S.blockQuery; drawBlocks(); }
    }
    d.classList.toggle('open', !!name);
    if (name) d.removeAttribute('inert'); else d.setAttribute('inert', '');
    drawRail();
    placeBars();
    if (name && focus) $b('[data-drawer] [data-heading]')?.focus();
    else if (!name && back && was) (railBtn(was === 'pages' ? 'pages' : was === 'blocks' ? 'blocks' : 'sections') || $b('.se-pagebtn'))?.focus();
  }
  function drawPageList() { const l = $b('[data-pagelist]'); if (l) mount(l, pageRows(pages, page.id, S.pageQuery)); }
  function drawOutline() {
    const o = $b('[data-outline]');
    if (!o) return;
    const key = document.activeElement?.dataset?.rk;
    mount(o, pageOutline(S.doc, S.selected));
    if (key) {
      // Keep focus on the same button; if it is now disabled (it moved to the end), on that row's select button.
      const again = o.querySelector(`[data-rk="${key}"]`);
      (again && !again.disabled ? again : o.querySelector(`[data-rk="s:${key.slice(2)}"]`))?.focus();
    }
  }

  // The right panel: today's editing panel, carried across. It opens by itself when something is picked.
  function drawPanel() {
    const panel = $b('[data-panel]');
    const kind = S.selected ? ops.locate(S.doc, S.selected)?.kind : null;
    if (S.selected && !kind) S.selected = null;
    const wasFocus = document.activeElement?.dataset?.f;
    mount(panel, !S.selected ? pagePanel(page, S.doc) : kind === 'section' ? sectionPanel(S.doc, S.selected) : blockPanel(S.doc, S.selected, pages));
    panel.querySelector('h2')?.setAttribute('tabindex', '-1');
    const wrap = $b('[data-panelwrap]');
    wrap.classList.toggle('open', S.panel);
    if (S.panel) wrap.removeAttribute('inert'); else wrap.setAttribute('inert', '');
    if (wasFocus) panel.querySelector(`[data-f="${wasFocus}"]`)?.focus();
    if (railBtn('edit')) { railBtn('edit').classList.toggle('on', S.panel); railBtn('edit').setAttribute('aria-expanded', String(S.panel)); }
    placeBars();
  }
  function openPanel({ focus = false } = {}) {
    if (S.drawer) setDrawer(null); // one drawer at a time
    S.panel = true;
    drawPanel();
    if (focus) { const f = $b('[data-panel] [data-f]') || $b('[data-panel] h2'); f?.focus(); }
  }
  function closePanel({ back = false } = {}) {
    S.panel = false;
    drawPanel();
    if (back) railBtn('edit')?.focus();
  }

  // ---------------------------------------------------------------- the floating toolbars and the gutter
  // They are drawn here, in the editor (real buttons, in the keyboard order), over the frame. The frame reports the selected
  // item's rectangle (rects.js checks it); placeBar/placeGutter turn it into a position that is always inside the visible
  // canvas, less any open drawer. The buttons are drawn once per kind of selection and only moved after that, so focus and
  // an open pop-up stay where they are while the page scrolls.
  const overlay = $b('[data-overlay]');
  function canvasBounds() {
    const stage = $b('[data-stage]');
    const wrap = $b('[data-wrap]');
    let l = wrap.offsetLeft;
    let r = wrap.offsetLeft + wrap.clientWidth;
    const t = wrap.offsetTop;
    const b = Math.min(wrap.offsetTop + wrap.clientHeight, stage.clientHeight);
    const left = $b('[data-drawer]');
    const right = $b('[data-panelwrap]');
    if (S.drawer && left.classList.contains('open')) l = Math.max(l, left.offsetWidth);
    if (S.panel) r = Math.min(r, stage.clientWidth - right.offsetWidth);
    return { l, t, r, b };
  }
  function drawBars() {
    const a = S.selected ? ops.locate(S.doc, S.selected) : null;
    const kind = a ? a.kind : null;
    if (kind !== S.barKind) {
      S.barKind = kind;
      if (S.pop && (S.pop.kind === 'style' || S.pop.kind === 'width')) closePop();
      // Drawing new buttons would drop the keyboard onto the page body, where a Delete key acts on the selection. If
      // focus was in a toolbar, it goes to the first button of the new one (or to the page when there is none).
      const hadFocus = overlay.contains(document.activeElement);
      mount(overlay, kind === 'section' ? html`${sectionBar()}${gutterBar()}` : kind === 'block' ? blockBar() : '');
      if (hadFocus) {
        overlay.querySelector('.se-fb:not(:disabled)')?.focus(); // (a toolbar not yet placed is hidden and can't take it)
        // Never the page body or the page itself: a Delete there would remove what was just selected or restored.
        if (!overlay.contains(document.activeElement)) railBtn('edit')?.focus();
      }
    }
    if (a && a.kind === 'section') {
      const up = overlay.querySelector('[data-act="up"]');
      const down = overlay.querySelector('[data-act="down"]');
      const stay = overlay.querySelector('[data-act="tb-width"]');
      const nextUp = a.index === 0;
      const nextDown = a.index === a.list.length - 1;
      // A button that is about to be switched off must not be holding the keyboard.
      if ((nextUp && document.activeElement === up) || (nextDown && document.activeElement === down)) stay.focus();
      up.disabled = nextUp;
      down.disabled = nextDown;
      stay.setAttribute('aria-label', `Width of the section’s content: ${a.section.width}`);
    }
    placeBars();
  }
  function placeBars() {
    const bars = $$('[data-fbar]', overlay);
    if (!bars.length) return;
    const rect = S.rect && S.rect.id === S.selected ? S.rect : null;
    const show = (node, pos) => {
      node.style.visibility = pos ? 'visible' : 'hidden';
      if (pos) { node.style.left = `${pos.left}px`; node.style.top = `${pos.top}px`; node.dataset.side = pos.side || ''; }
    };
    if (!rect || !S.view) { bars.forEach((n) => show(n, null)); return; }
    const wrap = $b('[data-wrap]');
    const R = { x: wrap.offsetLeft + rect.x, y: wrap.offsetTop + rect.y, w: rect.w, h: rect.h };
    const bounds = canvasBounds();
    for (const n of bars) {
      const size = { w: n.offsetWidth, h: n.offsetHeight };
      show(n, n.dataset.fbar === 'gutter' ? placeGutter(R, size, bounds, $b('[data-stage]').clientWidth) : placeBar(R, size, bounds, n.dataset.fbar));
    }
  }

  // The Blocks drawer: where a new block would go, and which tiles are dimmed and why.
  function blockTarget(type) {
    const a = at();
    if (!S.doc.sections.length) return null;
    if (!a) return { id: S.doc.sections.at(-1).id, col: null, index: null, words: 'at the end of the last section' };
    if (a.kind === 'section') return { id: a.section.id, col: null, index: null, words: `at the end of section ${a.si + 1}` };
    if (a.parent && type === 'columns') return { id: a.section.id, col: null, index: ops.locate(S.doc, a.parent.id).index + 1, words: `after the columns, in section ${a.si + 1}` };
    if (a.parent) return { id: a.parent.id, col: a.col, index: a.index + 1, words: `after ${ops.describe(S.doc, S.selected)}` };
    return { id: a.section.id, col: null, index: a.index + 1, words: `after ${ops.describe(S.doc, S.selected)}` };
  }
  function blockWhy(type) {
    const t = blockTarget(type);
    if (!t) return 'Add a section first, then put blocks in it.';
    if (ops.order(S.doc).length - S.doc.sections.length >= LIMITS.blocksPerPage) return `A page can hold ${LIMITS.blocksPerPage} blocks.`;
    const c = ops.locate(S.doc, t.id);
    const list = c.kind === 'section' ? c.section.blocks : c.block.props.cols[t.col ?? 0];
    if (list.length >= LIMITS.blocksPerSection) return `A ${c.kind === 'section' ? 'section' : 'column'} can hold ${LIMITS.blocksPerSection} blocks.`;
    return '';
  }
  function drawBlocks() {
    const list = $b('[data-blocklist]');
    if (!list) return;
    const had = document.activeElement?.dataset?.type;
    const inside = list.contains(document.activeElement);
    mount(list, blockTiles(S.blockQuery, blockWhy));
    const t = blockTarget('heading');
    mount($b('[data-block-where]'), html`${t ? `New blocks go ${t.words}.` : 'Add a section first, then put blocks in it.'}`);
    if (had && inside) list.querySelector(`[data-type="${had}"]`)?.focus();
  }

  // Pop-ups (the page list from the bar, the Screen choices from the rail). Always kept on screen.
  function closePop({ back = false } = {}) {
    const p = S.pop;
    if (!p) return;
    S.pop = null; S.screenOpen = false;
    p.el.remove();
    p.anchor.setAttribute('aria-expanded', 'false');
    p.anchor.classList.remove('on');
    if (p.kind === 'screen') drawRail();
    if (back) (p.kind === 'screen' ? railBtn('screen') : p.anchor)?.focus();
  }
  function openPop(kind, anchor, content, side) {
    closePop();
    const pop = document.createElement('div');
    pop.className = 'se-pop';
    pop.dataset.pop = kind;
    mount(pop, content);
    $b('[data-ed]').append(pop);
    S.pop = { kind, anchor, el: pop, side };
    anchor.setAttribute('aria-expanded', 'true');
    placePop(pop, anchor, side);
    return pop;
  }
  function openScreen() {
    closePop();
    const anchor = railBtn('screen');
    S.screenOpen = true;
    const pop = openPop('screen', anchor, screenPop(S.device, S.canDesktop), 'right');
    S.screenOpen = true;
    anchor.classList.add('on');
    (pop.querySelector('.se-opt.on') || pop.querySelector('.se-opt:not(:disabled)'))?.focus();
  }
  function openPageMenu() {
    closePop();
    const anchor = $b('.se-pagebtn');
    const pop = openPop('pages', anchor, html`<div class="se-pop-in se-pop-pages">${html`<label class="se-search"><span class="sr-only">Search pages</span>${icon('search')}<input type="search" data-pop-search placeholder="Search pages" autocomplete="off" spellcheck="false"></label>`}<div data-pop-list>${pageRows(pages, page.id)}</div></div>`, 'below');
    pop.querySelector('[data-pop-search]').focus();
  }
  function openStyle(anchor) {
    closePop();
    if (!S.selected) return;
    const pop = openPop('style', anchor, stylePop(S.doc, S.selected), 'below');
    pop.querySelector('select, input')?.focus();
  }
  function openWidth(anchor) {
    const a = at();
    if (!a || a.kind !== 'section') return;
    closePop();
    const pop = openPop('width', anchor, widthPop(a.section.width), 'left');
    (pop.querySelector('.se-opt.on') || pop.querySelector('.se-opt'))?.focus();
  }
  document.addEventListener('pointerdown', (e) => {
    if (!alive() || !S.pop) return;
    if (!S.pop.el.contains(e.target) && !S.pop.anchor.contains(e.target)) closePop();
  }, { signal: off.signal, capture: true });
  window.addEventListener('resize', () => { if (alive() && S.pop) placePop(S.pop.el, S.pop.anchor, S.pop.side); }, { signal: off.signal });

  // ---------------------------------------------------------------- drawing the rest
  function drawUndo() {
    $b('[data-act="undo"]').disabled = !hist.canUndo;
    $b('[data-act="redo"]').disabled = !hist.canRedo;
  }
  const drawAll = () => { drawFrame(); drawOutline(); drawPanel(); drawUndo(); drawBars(); drawBlocks(); };
  drawRail();
  drawAll();
  layoutStage();

  function select(id, { say = true } = {}) {
    const was = S.selected;
    S.selected = id && ops.locate(S.doc, id) ? id : null;
    if (S.selected !== was) S.rect = null; // the frame sends the new item's place in a moment
    hist.breakRun();
    send({ type: 'select', id: S.selected });
    drawOutline();
    drawPanel();
    drawBars();
    drawBlocks();
    if (say && S.selected) announce(`${ops.describe(S.doc, S.selected)} selected.`);
  }

  // ---------------------------------------------------------------- making changes
  // op(doc) → { doc, id? } | null. `key` names a field being typed in (so a burst of typing is one undo step).
  function apply(op, { key = null, say = '', then = null, redraw = true } = {}) {
    let r;
    try { r = op(S.doc); } catch (e) { if (e instanceof ops.OpError) { toast(e.message, 'bad'); return null; } throw e; }
    if (!r) return null;
    hist.record(S.doc, key);
    S.doc = r.doc;
    if (then) { const was = S.selected; S.selected = then(r); if (S.selected !== was) S.rect = null; }
    saver.change(S.doc);
    drawFrame();
    drawOutline();
    drawUndo();
    if (redraw) drawPanel();
    drawBars();
    drawBlocks();
    announce(say);
    return r;
  }
  function undo(redo = false) {
    const prev = redo ? hist.redo(S.doc) : hist.undo(S.doc);
    if (!prev) return;
    S.undoToast?.remove(); // an undo has put back what the toast offered
    S.undoToast = null;
    const had = new Set(ops.order(S.doc));
    S.doc = prev;
    if (S.selected && !ops.locate(S.doc, S.selected)) S.selected = null;
    // Something came back (an undone removal): select it (its section first), instead of dropping to "This page".
    const back = ops.order(S.doc).filter((id) => !had.has(id));
    if (back.length) S.selected = back.find((id) => ops.locate(S.doc, id).kind === 'section') ?? back[0];
    saver.change(S.doc);
    drawAll();
    send({ type: 'select', id: S.selected });
    announce(redo ? 'Change redone.' : 'Change undone.');
  }

  const at = () => (S.selected ? ops.locate(S.doc, S.selected) : null);
  const word = (a) => (a.kind === 'section' ? 'section' : 'block');
  function moveId(id, delta, { quiet = false } = {}) {
    const a = ops.locate(S.doc, id);
    if (!a) return;
    const name = ops.describe(S.doc, id);
    const r = apply((d) => (a.kind === 'section' ? ops.moveSection(d, id, delta) : ops.moveBlock(d, id, delta)));
    if (r) { const b = ops.locate(S.doc, id); announce(`${name} moved to position ${b.index + 1} of ${b.list.length}${a.kind === 'block' ? ` in section ${b.si + 1}` : ''}.`); } else if (!quiet) announce(`It is already ${delta < 0 ? 'first' : 'last'}.`);
    return r;
  }
  const move = (delta) => { if (S.selected) moveId(S.selected, delta); };
  function duplicate() {
    const a = at();
    if (!a) return;
    apply((d) => (a.kind === 'section' ? ops.duplicateSection(d, S.selected) : ops.duplicateBlock(d, S.selected)), { then: (r) => r.id, say: `${word(a)[0].toUpperCase()}${word(a).slice(1)} duplicated.` });
  }
  function remove() {
    const a = at();
    if (!a || Date.now() - (S.removedAt || 0) < 400) return; // a held-down key removes one thing, not a row of them
    const name = ops.describe(S.doc, S.selected);
    const before = S.doc;
    const r = apply((d) => (a.kind === 'section' ? ops.removeSection(d, S.selected) : ops.removeBlock(d, S.selected)), { then: () => null });
    if (r) {
      S.removedAt = Date.now();
      announce(`${name} removed.`);
      send({ type: 'select', id: S.selected });
      S.undoToast?.remove();
      S.undoToast = toastAction(`${a.kind === 'section' ? 'Section' : 'Block'} removed.`, 'Undo', () => { if (S.doc !== before && hist.canUndo) undo(); });
    }
  }
  function parent() { const p = S.selected ? ops.parentId(S.doc, S.selected) : null; select(p); }
  function tab(back) {
    const list = ops.order(S.doc);
    if (!list.length) return;
    const i = S.selected ? list.indexOf(S.selected) : -1;
    const to = back ? i - 1 : i + 1;
    // Past the ends, focus leaves the page for the next part of the editor.
    if (to < 0 && back) { select(null); $b('.se-pagebtn').focus(); return; }
    if (to >= list.length) { (S.panel ? $b('[data-panel] h2') || $b('[data-panel]') : railBtn('pages') || $b('.se-pagebtn'))?.focus(); return; }
    select(list[Math.max(0, to)]);
  }
  // The Sections gallery (gallery.js). Each choice goes in below the selected section (or at the end), is selected, and
  // the page scrolls to it; with "keep this open" ticked the next one goes in after that.
  async function addSectionGallery() {
    closePop();
    if (S.drawer) setDrawer(null);
    if (S.panel) closePanel();
    await openGallery({
      church: String(state.settings?.church_name || ''),
      add: (id) => {
        apply((d) => ops.addSection(d, afterSelected(), id), { then: (r) => r.id, say: 'Section added.' });
        send({ type: 'select', id: S.selected });
      },
    });
    frame.focus(); // keys now act on the new section (Delete needs focus on the page, not on the rail button)
  }
  const afterSelected = () => { const a = at(); return a ? a.section ? ops.locate(S.doc, a.section.id).si + 1 : S.doc.sections.length : S.doc.sections.length; };
  const showShortcuts = () => dialog({ title: 'Keyboard shortcuts', submit: '', cancel: 'Close', body: shortcutsBody() });

  // F6 and Shift+F6 go round the parts of the editor: bar, tools, drawer, page, panel.
  function cycleRegions(back) {
    const regions = [
      () => $b('.se-pagebtn'),
      () => railBtn('pages') && ($b('.se-rb[tabindex="0"]') || railBtn('pages')),
      () => (S.drawer ? $b('[data-drawer] [data-heading]') : null),
      () => frame,
      () => overlay.querySelector('[data-fbar] .se-fb:not(:disabled)'),
      () => (S.panel ? $b('[data-panel] h2') || $b('[data-panel]') : null),
    ];
    const active = document.activeElement;
    // The floating toolbars sit inside the canvas's box, so they are told apart first.
    const here = overlay.contains(active) ? 4 : regions.findIndex((r, i) => { const n = r(); return n && i !== 4 && (n === active || (n.closest('[data-region]') && n.closest('[data-region]').contains(active))); });
    for (let step = 1; step <= regions.length; step++) {
      const n = regions[(((here < 0 ? 0 : here) + (back ? -step : step)) % regions.length + regions.length) % regions.length]();
      if (n) { n.focus(); return; }
    }
  }
  function handleKey(k, fromFrame) {
    if (!alive()) return;
    const name = k.key;
    const typing = !fromFrame && isEditing(document.activeElement);
    if (name === 'Escape') {
      // Inside the panel, Esc closes the panel (even from a field); elsewhere the innermost thing closes first: a pop-up, then the left drawer, then selection moves up a level.
      if (S.pop) { closePop({ back: true }); return true; }
      if (document.activeElement?.closest?.('[data-overlay]')) { frame.focus(); return true; }
      if (S.panel && $b('[data-panelwrap]').contains(document.activeElement)) { closePanel({ back: true }); return true; }
      if (S.drawer && (fromFrame || !typing || $b('[data-drawer]').contains(document.activeElement))) { const inside = $b('[data-drawer]').contains(document.activeElement); setDrawer(null, { back: inside }); return true; }
    }
    if (k.mod && name === '/') { showShortcuts(); return true; }
    if (name === 'F6') { cycleRegions(k.shift); return true; }
    if (k.mod && (name === 'z' || name === 'Z' || name === 'y' || name === 'Y')) { if (typing) return false; undo(k.shift || name === 'y' || name === 'Y'); return true; }
    if (typing) return false;
    if (k.alt && (name === 'ArrowUp' || name === 'ArrowDown')) { move(name === 'ArrowUp' ? -1 : 1); return true; }
    if (k.mod && (name === 'd' || name === 'D')) { duplicate(); return true; }
    if (name === 'Delete' || (name === 'Backspace' && fromFrame)) {
      // Only when focus is on the page or the selected item's own outline row, never on a button that happens to have focus.
      const f = document.activeElement;
      if (fromFrame || f === document.body || f === frame || (f?.matches?.('[data-act="select"]') && f.dataset.id === S.selected)) { remove(); return true; }
      return false;
    }
    if (name === 'Enter' && S.selected && (fromFrame || document.activeElement === document.body)) { openPanel({ focus: true }); return true; }
    if (name === 'Escape') { parent(); return true; }
    if (name === 'Tab' && fromFrame) { tab(k.shift); return true; }
    return false;
  }
  document.addEventListener('keydown', (e) => {
    if (!alive() || !KEY_NAMES.has(e.key)) return;
    const mod = e.ctrlKey || e.metaKey;
    if (e.key === 'Tab' || e.key === 'Backspace') return;
    if (e.key === 'Enter' && document.activeElement !== document.body) return;
    if (e.key === '/' && !mod) return;
    if (e.key === 'Escape' && document.querySelector('dialog[open]')) return; // a dialog's own Escape
    if (e.repeat && (e.key === 'Delete' || e.key === 'Backspace' || ((e.key === 'd' || e.key === 'D') && mod))) { if (!isEditing(document.activeElement)) e.preventDefault(); return; } // a held key acts once
    if (handleKey({ key: e.key, alt: e.altKey, mod, shift: e.shiftKey }, false)) e.preventDefault();
  }, { signal: off.signal });

  // ---------------------------------------------------------------- messages from the canvas (untrusted)
  window.addEventListener('message', (e) => {
    if (!alive() || e.source !== frame.contentWindow || e.origin !== 'null') return;
    const m = e.data;
    if (!m || typeof m !== 'object' || typeof m.type !== 'string') return;
    if (m.t !== token) return;
    if (m.type === 'ready') { S.frameReady = true; drawFrame(); }
    else if (m.type === 'select') {
      // A click on the page puts the Pages drawer and any pop-up away; the Blocks drawer stays, so several blocks can be added.
      closePop();
      if (S.drawer === 'pages') setDrawer(null);
      select(typeof m.id === 'string' && ops.locate(S.doc, m.id) ? m.id : null);
    }
    else if (m.type === 'rects') {
      // Numbers only, for ids that are on this page (rects.js); anything else is dropped.
      const r = cleanRects(m, (id) => Boolean(ops.locate(S.doc, id)));
      if (r) { S.view = r.view; S.rect = r.items.find((i) => i.id === S.selected) || null; placeBars(); }
    }
    else if (m.type === 'key' && typeof m.key === 'string' && KEY_NAMES.has(m.key)) handleKey({ key: m.key, alt: m.alt === true, mod: m.mod === true, shift: m.shift === true }, true);
  }, { signal: off.signal });

  // ---------------------------------------------------------------- the panel and bar
  function onField(target, isChange) {
    const f = target.dataset.f;
    if (!f || !S.selected) return;
    const [scope, name] = f.split(':');
    const value = target.type === 'checkbox' ? target.checked : target.value;
    if (scope === 'sec') {
      if (name === 'anchor') return apply((d) => ops.setSection(d, S.selected, name, value), { key: `${S.selected}:${f}`, redraw: false });
      if (isChange) apply((d) => ops.setSection(d, S.selected, name, value));
    } else if (scope === 'prop') {
      if (target.hasAttribute('data-link')) {
        // Checked when the person finishes (not on every key), so a half-typed address isn't wiped.
        if (!isChange) return;
        const clean = value.trim() === '' ? '' : cleanLink(value);
        target.closest('label').querySelector('[data-err]').hidden = !(value.trim() !== '' && clean === '');
        if (value.trim() !== '' && clean === '') return;
        return apply((d) => ops.setProp(d, S.selected, name, clean), { redraw: false });
      }
      if (target.tagName === 'TEXTAREA') return apply((d) => ops.setProp(d, S.selected, name, textToRich(value)), { key: `${S.selected}:${f}`, redraw: false });
      if (target.type === 'checkbox') { if (isChange) apply((d) => ops.setProp(d, S.selected, name, value)); return; }
      if (target.tagName === 'SELECT') { if (isChange) apply((d) => ops.setProp(d, S.selected, name, value)); return; }
      apply((d) => ops.setProp(d, S.selected, name, value), { key: `${S.selected}:${f}`, redraw: false });
    } else if (scope === 'style' && isChange) apply((d) => ops.setStyle(d, S.selected, name, value));
  }
  const panel = $b('[data-panel]');
  panel.addEventListener('input', (e) => onField(e.target, false));
  panel.addEventListener('change', (e) => {
    if (e.target.matches('[data-move]')) {
      const to = e.target.value;
      if (to) apply((d) => ops.moveBlockTo(d, S.selected, to), { say: 'Block moved.' });
      return;
    }
    if (e.target.matches('[data-add-type]')) return;
    onField(e.target, true);
  });

  async function switchPage(id) {
    closePop();
    if (id === page.id) { if (S.drawer === 'pages') setDrawer(null, { back: true }); return; }
    try { await saver.flush(); } catch { /* kept in this browser */ }
    go(`/website/edit/${id}`);
  }
  // Close the editor: save first; if saving isn't working, say what is kept here and ask.
  async function close() {
    try { if (saver.unsaved) await saver.flush(); } catch { /* handled below */ }
    if (['conflict', 'rejected', 'retrying'].includes(saver.state) || saver.unsaved) {
      const leave = await dialog({
        title: 'This page isn’t saved yet', submit: 'Close the editor', cancel: 'Keep editing',
        body: html`<p>Your latest changes couldn’t be saved just now. They are kept on this computer, and the editor will offer them back the next time you open this page.</p>`,
      });
      if (leave !== true) return;
    }
    forgetOrigin();
    go(closeTo);
  }

  // The Page settings drawer saved: keep the page's own record, the list of pages and the words on the bar in step.
  function savedSettings(saved) {
    for (const key of ['title', 'slug', 'nav', 'seo', 'campus_id']) if (has(saved, key)) { page[key] = saved[key]; const row = pages.find((p) => p.id === page.id); if (row) row[key] = saved[key]; }
    $b('[data-pagename]').textContent = page.title;
    $b('.se-pagebtn').title = page.title;
    $b('[data-stage]').setAttribute('aria-label', `${page.title} page, editing`);
    frame.title = `${page.title} page, editing`;
    setTitle(`Editing: ${page.title}`);
    announce('Page settings saved.');
  }

  const actions = {
    select: (b) => select(b.dataset.id),
    'row-up': (b) => moveId(b.dataset.id, -1, { quiet: true }),
    'row-down': (b) => moveId(b.dataset.id, 1, { quiet: true }),
    up: () => move(-1), down: () => move(1), dup: duplicate,
    del: (b) => { remove(); if (b?.closest?.('[data-overlay]')) frame.focus(); },
    undo: () => undo(false), redo: () => undo(true),
    'add-section': addSectionGallery,
    'add-section-end': addSectionGallery,
    'pick-icon': (b) => { if (S.selected) apply((d) => ops.setProp(d, S.selected, 'name', b.dataset.value), { say: 'Symbol changed.' }); },
    'tb-edit': () => { closePop(); openPanel({ focus: true }); },
    'tb-style': (b) => { if (S.pop?.kind === 'style') closePop({ back: true }); else openStyle(b); },
    'tb-width': (b) => { if (S.pop?.kind === 'width') closePop({ back: true }); else openWidth(b); },
    'set-width': (b) => {
      const a = at();
      if (!a || a.kind !== 'section') return;
      const w = b.dataset.value;
      apply((d) => ops.setSection(d, S.selected, 'width', w), { say: `Width set to ${w}.` });
      closePop({ back: true });
    },
    // A tile in the Blocks drawer: adds that block after the selected one (or at the end of the selected section) and selects it.
    'add-block-tile': (b) => {
      const type = b.dataset.type;
      if (!has(BLOCKS, type)) return;
      const why = blockWhy(type);
      if (why) { announce(why); toast(why); return; }
      const t = blockTarget(type);
      apply((d) => ops.addBlock(d, t.id, type, { col: t.col, index: t.index }), { then: (r) => r.id, say: `${BLOCKS[type].label} added.` });
      send({ type: 'select', id: S.selected });
    },
    settings: async () => {
      closePop();
      if (S.drawer) setDrawer(null);
      if (S.panel) closePanel();
      const saved = await openSettings({ page, pages });
      if (saved) savedSettings(saved);
      (railBtn('settings') || $b('.se-pagebtn'))?.focus();
    },
    'add-block': (b) => {
      const type = b.closest('.se-addrow').querySelector('[data-add-type]').value;
      const col = b.dataset.col != null ? Number(b.dataset.col) : null;
      apply((d) => ops.addBlock(d, b.dataset.container, type, { col }), { then: (r) => r.id, say: 'Block added.' });
      send({ type: 'select', id: S.selected });
    },
    drawer: (b) => { const name = b.dataset.drawerBtn; closePop(); if (S.drawer === name) setDrawer(null, { back: true }); else setDrawer(name); },
    'edit-panel': () => { closePop(); if (S.panel) closePanel({ back: true }); else openPanel({ focus: true }); },
    'close-drawer': () => setDrawer(null, { back: true }),
    'close-panel': () => closePanel({ back: true }),
    screen: () => { if (S.pop?.kind === 'screen') closePop({ back: true }); else openScreen(); },
    'page-menu': () => { if (S.pop?.kind === 'pages') closePop({ back: true }); else openPageMenu(); },
    goto: (b) => switchPage(Number(b.dataset.id)),
    skip: () => { frame.focus(); },
    shortcuts: showShortcuts,
    close,
    reload: () => location.reload(),
    retry: () => saver.retry(),
    restore: () => {
      const l = saver.pending();
      if (!l) return;
      hist.record(S.doc);
      S.doc = tidy(l.doc);
      S.selected = null;
      saver.change(S.doc);
      mount($b('[data-banner]'), '');
      drawAll();
      layoutStage();
      announce('Your earlier changes are back.');
    },
    discard: () => { saver.discardPending(); mount($b('[data-banner]'), ''); layoutStage(); },
    preview: async () => {
      const w = window.open('', '_blank');
      try { await saver.flush(); } catch { /* the page is shown as last saved */ }
      if (w) { w.opener = null; w.location = previewPath(page); } else toast('Your browser blocked the new tab. Allow pop-ups for this site to use Preview.');
    },
  };
  el.addEventListener('click', (e) => {
    const t = e.target.closest('[data-act], [data-screen], [data-tab], [data-ptab]');
    if (!t) return;
    if (t.tagName === 'A' && t.dataset.act) e.preventDefault(); // the skip link moves focus; it must not change the address
    if (t.dataset.screen) {
      S.want = t.dataset.screen;
      try { session?.setItem('mb-site-screen', S.want); } catch { /* fine */ }
      layoutStage();
      closePop({ back: true });
      announce(`Showing the ${SCREENS[S.device].label.toLowerCase()} layout.`);
      return;
    }
    if (t.dataset.tab) { setTab(t.dataset.tab); return; }
    if (t.dataset.ptab) {
      S.pagesTab = t.dataset.ptab;
      $$('[data-ptab]', el).forEach((b) => { const on = b.dataset.ptab === S.pagesTab; b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); });
      $$('[data-pane]', el).forEach((p) => { p.hidden = p.dataset.pane !== S.pagesTab; });
      return;
    }
    if (Object.hasOwn(actions, t.dataset.act)) {
      // A pop-up item or a drawer row that goes somewhere closes the pop-up it was in.
      if (t.dataset.act === 'goto') { actions.goto(t); return; }
      actions[t.dataset.act](t);
    }
  });
  el.addEventListener('input', (e) => {
    if (e.target.matches('[data-page-search]')) { S.pageQuery = e.target.value; drawPageList(); }
    else if (e.target.matches('[data-pop-search]')) mount($b('[data-pop-list]'), pageRows(pages, page.id, e.target.value));
    else if (e.target.matches('[data-block-search]')) { S.blockQuery = e.target.value; drawBlocks(); }
    else if (e.target.closest('[data-pop="style"]')) onField(e.target, false);
  });
  el.addEventListener('change', (e) => { if (e.target.closest('[data-pop="style"]')) onField(e.target, true); });
  // Arrow keys move along the rail (Tab keeps one stop for it), and Home and End jump to its ends.
  el.addEventListener('keydown', (e) => {
    if (!e.target.closest?.('.se-rail-in') || !['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(e.key)) return;
    const btns = $$('.se-rb', el);
    const i = btns.indexOf(e.target.closest('.se-rb'));
    const to = e.key === 'Home' ? 0 : e.key === 'End' ? btns.length - 1 : (i + (e.key === 'ArrowDown' ? 1 : -1) + btns.length) % btns.length;
    btns.forEach((b, n) => b.setAttribute('tabindex', n === to ? '0' : '-1'));
    btns[to].focus();
    e.preventDefault();
  });
  // Pop-up lists: arrow keys step through the choices.
  el.addEventListener('keydown', (e) => {
    const pop = e.target.closest?.('.se-pop');
    if (!pop || !['ArrowUp', 'ArrowDown'].includes(e.key)) return;
    const items = $$('button:not(:disabled), input[type=search]', pop);
    const i = items.indexOf(document.activeElement);
    items[(i + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus();
    e.preventDefault();
  });
  el.addEventListener('focusout', () => {
    // Tabbing out of a pop-up closes it.
    setTimeout(() => { if (alive() && S.pop && !S.pop.el.contains(document.activeElement) && document.activeElement !== S.pop.anchor && !S.pop.anchor.contains(document.activeElement) && document.activeElement !== document.body) closePop(); }, 0);
  });
  drawUndo();
  drawSave('saved');
}
