// The full-screen page editor (R3): a top bar, a left rail, the page at its real size in a sandboxed canvas, drawers
// that slide over it, and today's editing panel. The Hub's own chrome steps aside while it is open.
// The page document is only ever changed by the pure functions in site/ops.js; undo is history.js; saving is
// saver.js. The canvas frame is untrusted: its messages are checked, and the server's cleanDoc is the only gate.
// Layout and the drawers' markup are in shell.js; below 700 px the person gets the "edit text" route (edit-text.js).
import { get, put, html, mount, icon, dialog, toast, toastAction, fail, $, $$ } from '../lib.js';
import { setTitle, go, state } from '../app.js';
import { renderPage } from '../site/render.js';
import { cleanDoc, cleanLink, BLOCKS, LIMITS, SECTION_TEMPLATES, has } from '../site/registry.js';
import { textToRich } from '../site/richtext.js';
import * as ops from '../site/ops.js';
import { createHistory } from './history.js';
import { createSaver } from './saver.js';
import { pagePanel, sectionPanel, blockPanel, pageOptions, stylePop } from './panel.js';
import { cleanRects, placeBar, placeGutter, MAX_ALL } from './rects.js';
import { inPlaceFields, cleanTextMessage, cleanEditMessage, cleanPointer, isTypingIn } from './text-msg.js';
import { dropTarget, autoScroll, plusPoints, nearestPlus, movedWords, placeWords, nameOf } from './drag.js';
import { openGallery } from './gallery.js';
import { openSettings } from './settings.js';
import { rendererAssets } from './photos.js';
import { createThemeTab, THEME_DRAWERS } from './theme-tab.js';
import { SCREENS, layoutFor, closeTarget, forgetOrigin, barHtml, railHtml, screenPop, pagesDrawer, blocksDrawer, blockTiles, sectionBar, blockBar, gutterBar, formatBar, linkBar, widthPop, pageRows, pageOutline, shortcutsBody, placePop } from './shell.js';

const storage = (() => { try { return window.localStorage; } catch { return null; } })();
const session = (() => { try { return window.sessionStorage; } catch { return null; } })();
const sameDoc = (a, b) => JSON.stringify(a) === JSON.stringify(b);
// The editor can't know which pictures exist: it keeps well-formed names and the server decides.
const tidy = (doc) => cleanDoc(doc, { keepAssetNames: true }).doc;
const isEditing = (el) => el && (el.matches?.('input, textarea, select, [contenteditable]') || el.closest?.('dialog[open]'));
const reducedMotion = () => { try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch { return false; } };
const KEY_NAMES = new Set(['Tab', 'Escape', 'Delete', 'Backspace', 'ArrowUp', 'ArrowDown', 'Enter', 'F6', 'F2', '/', 'd', 'D', 'z', 'Z', 'y', 'Y', 'k', 'K']);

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
  if (!alive()) return;
  setTitle(`Editing: ${page.title}`);
  let want = 'desktop';
  try { const w = session?.getItem('mb-site-screen'); if (w && Object.hasOwn(SCREENS, w)) want = w; } catch { /* fine */ }
  const S = {
    undoToast: null, doc: tidy(page.draft), selected: null, frameReady: false, announcedProblems: new Set(),
    want, device: want, canDesktop: true, tab: 'page', drawer: null, pagesTab: 'pages', pageQuery: '', blockQuery: '',
    panel: false, screenOpen: false, pop: null,
    photos: [], // the photo library as the server describes it (for the page's pictures and the panel); loaded after the page opens
    rect: null, view: null, barKind: null, // where the selected item is on the canvas (reported by the frame), and which toolbars are drawn
    top0: null, fresh: false, keepScroll: 0, steps: 0, items: [], ptr: null, plus: null, plusHold: false, insertAt: null, // every item's place (for "+" and drop lines), the pointer, the "+" shown, where the Blocks drawer adds
    plusTimer: 0, expectFmt: false, editing: null, typingIn: null, drag: null, // typing in place: { id, field, rich, fmt, mode, href }; the field the frame said it is typing in ({ id, field }, kept until it says it has stopped, so the last words after Done still count); a drag in progress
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
          <div class="se-shield" data-shield hidden></div>
          <div class="se-overlay" data-overlay data-tools></div>
          <div class="se-overlay se-over2" data-over2>
            <div class="se-plusw" data-plusw hidden><span class="se-plusl"></span><button type="button" class="se-plus" data-act="plus">${icon('plus')}<span class="se-plus-w">Add section</span></button></div>
            <div class="se-dropline" data-dropline hidden></div>
            <div class="se-ghost" data-ghost hidden></div>
          </div>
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
  // While someone is typing in the page the frame is left alone (a redraw would drop the caret); it is drawn again, with
  // what the editor kept, the moment they finish.
  function drawFrame() {
    if (S.editing) return;
    send({ type: 'html', html: renderPage(S.doc, {}, { assets: rendererAssets(S.photos) }, { edit: true, base: '/site-preview' }).html.toString(), selected: S.selected });
  }
  // A one-use token rides in the frame's address (never sent to the server); the canvas script reads it once, clears it
  // and puts it on every message, so only the frame this editor opened is listened to.
  const token = crypto.randomUUID();
  let loads = 0;
  // `r` makes each address new, so setting it always loads the page again (a changed fragment alone would not).
  function reloadFrame() {
    const again = loads++ ? `&r=${loads}` : '';
    // Where the page was scrolled to (from where its top item sits now) is put back once the new page reports itself, using the
    // frame's existing "scroll" message, so a theme choice doesn't throw the reader back to the top.
    S.keepScroll = S.top0 != null && S.items.length ? Math.max(0, S.top0 - Math.min(...S.items.map((i) => i.y))) : 0;
    S.top0 = null; S.fresh = false; S.items = []; S.steps = 0;
    S.frameReady = false;
    frame.src = `${previewPath(page)}?edit=1${again}#t=${token}`;
  }
  reloadFrame();

  // The page is drawn at real size: as wide as the area beside the rail on Desktop, 820 px on Tablet, 390 px on Phone.
  // Drawers and panels float over it and never change its width, so the layout being judged doesn't move.
  function layoutStage() {
    if (!alive()) return;
    const stage = $b('[data-stage]');
    const wrap = $b('[data-wrap]');
    // While a Theme drawer is open the page sits beside it instead of under it, so the whole page can be seen as it changes
    // (a page edit's drawers still float over it, so the layout being judged never moves while editing).
    const inset = S.drawer?.startsWith('theme-') && window.matchMedia('(min-width: 1100px)').matches ? $b('[data-drawer]').offsetWidth : 0;
    const L = layoutFor(S.want, { w: stage.clientWidth - inset, h: stage.clientHeight });
    wrap.style.marginLeft = inset ? `${inset + (L.framed ? Math.max(0, (stage.clientWidth - inset - L.width) / 2) : 0)}px` : '';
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
  // The Theme tab (R8): it changes the stylesheet the canvas page links to, so after each saved change the canvas page is
  // loaded again (the frame protocol is unchanged; the page's words are drawn into it again when it says it is ready).
  const themeTab = createThemeTab({ root: el, announce, onApplied: (t) => { S.themeCss = t.css; reloadFrame(); } });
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
    if (S.selected) select(null, { say: false }); // nothing is selected while the whole site is being styled
    if (tab === 'theme') {
      setDrawer('theme-colours', { focus: false });
      themeTab.load().then(() => { if (alive() && S.tab === 'theme' && S.drawer === 'theme-colours') setDrawer('theme-colours', { focus: false, again: true }); drawUndo(); }).catch((e) => { toast(e.message || 'Your theme couldn’t be loaded.', 'bad'); });
    } else if (S.drawer?.startsWith('theme-')) setDrawer(null);
    drawRail();
    drawUndo();
  }

  // The left drawer: Pages (and, from R4, Blocks) or the Theme stub. It slides over the page; it never resizes it.
  function setDrawer(name, { focus = true, back = false, again = false } = {}) {
    const d = $b('[data-drawer]');
    const was = S.drawer;
    S.drawer = name;
    if (name !== 'blocks') S.insertAt = null;
    if (name && S.panel) { S.panel = false; drawPanel(); } // one drawer at a time
    if (!name || !name.startsWith('theme-')) themeTab.close();
    if (name && (name !== was || again)) {
      mount(d, name === 'pages' ? pagesDrawer(S.pagesTab) : name === 'blocks' ? blocksDrawer() : themeTab.drawer(name));
      d.setAttribute('aria-label', name === 'pages' ? 'Pages and what is on this one' : name === 'blocks' ? 'Blocks you can add' : `Theme: ${THEME_DRAWERS[name] || 'Theme'}`);
      if (name === 'pages') { drawPageList(); drawOutline(); }
      if (name === 'blocks') { const q = $b('[data-block-search]'); if (q) q.value = S.blockQuery; drawBlocks(); }
    }
    d.classList.toggle('open', !!name);
    if (name) d.removeAttribute('inert'); else d.setAttribute('inert', '');
    drawRail();
    layoutStage();
    placeBars();
    if (name && focus) $b('[data-drawer] [data-heading]')?.focus();
    else if (!name && back && was) (railBtn(was === 'pages' ? 'pages' : was === 'blocks' ? 'blocks' : was.startsWith('theme-') ? was : 'sections') || $b('.se-pagebtn'))?.focus();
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
    const byName = Object.fromEntries(S.photos.map((a) => [a.name, a]));
    mount(panel, !S.selected ? pagePanel(page, S.doc) : kind === 'section' ? sectionPanel(S.doc, S.selected, byName) : blockPanel(S.doc, S.selected, pages, byName));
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
  // Which bar the selection gets: a section's (with the gutter), a block's (Edit types on the page when it has words), or, while
  // typing in a text block, the formatting bar (or its link box) instead, so one bar is ever above the words.
  const barKindNow = () => {
    const a = S.selected ? ops.locate(S.doc, S.selected) : null;
    if (!a) return null;
    if (S.editing?.rich && S.editing.id === S.selected) return S.editing.mode === 'link' ? 'link' : 'format';
    return a.kind === 'block' && inPlaceFields(a.block.type).length ? 'typeable' : a.kind;
  };
  function drawBars() {
    const a = S.selected ? ops.locate(S.doc, S.selected) : null;
    const kind = barKindNow();
    if (kind !== S.barKind) {
      S.barKind = kind;
      if (S.pop && (S.pop.kind === 'style' || S.pop.kind === 'width')) closePop();
      // Drawing new buttons would drop the keyboard onto the page body, where a Delete key acts on the selection. If
      // focus was in a toolbar, it goes to the first button of the new one (or to the page when there is none).
      const hadFocus = overlay.contains(document.activeElement);
      mount(overlay, kind === 'section' ? html`${sectionBar()}${gutterBar()}` : kind === 'block' ? blockBar(false) : kind === 'typeable' ? blockBar(true) : kind === 'format' ? formatBar(S.editing.fmt) : kind === 'link' ? linkBar(S.editing.href) : '');
      if (hadFocus) {
        overlay.querySelector('.se-fb:not(:disabled)')?.focus(); // (a toolbar not yet placed is hidden and can't take it)
        // Never the page body or the page itself: a Delete there would remove what was just selected or restored.
        if (!overlay.contains(document.activeElement)) railBtn('edit')?.focus();
      }
    }
    if (kind === 'format') drawFormatState();
    const up = a ? overlay.querySelector('[data-act="up"]') : null;
    const down = a ? overlay.querySelector('[data-act="down"]') : null;
    if (up && down) {
      const stay = overlay.querySelector('[data-act="tb-width"]') || overlay.querySelector('[data-act="dup"]');
      const nextUp = a.index === 0;
      const nextDown = a.index === a.list.length - 1;
      // A button that is about to be switched off must not be holding the keyboard.
      if (stay && ((nextUp && document.activeElement === up) || (nextDown && document.activeElement === down))) stay.focus();
      up.disabled = nextUp;
      down.disabled = nextDown;
      if (a.kind === 'section') stay.setAttribute('aria-label', `Width of the section’s content: ${a.section.width}`);
    }
    placeBars();
  }
  function placeBars() {
    const bars = $$('[data-fbar]', overlay);
    if (!bars.length) { placePlus(); return; }
    const rect = S.rect && S.rect.id === S.selected ? S.rect : null;
    const show = (node, pos) => {
      node.style.visibility = pos ? 'visible' : 'hidden';
      if (pos) { node.style.left = `${pos.left}px`; node.style.top = `${pos.top}px`; node.dataset.side = pos.side || ''; }
    };
    if (!rect || !S.view) { bars.forEach((n) => show(n, null)); placePlus(); return; }
    const wrap = $b('[data-wrap]');
    const R = { x: wrap.offsetLeft + rect.x, y: wrap.offsetTop + rect.y, w: rect.w, h: rect.h };
    const bounds = canvasBounds();
    for (const n of bars) {
      if (n.dataset.fbar === 'format') n.classList.remove('vert'); // measured as a row first
      const size = { w: n.offsetWidth, h: n.offsetHeight };
      const k = n.dataset.fbar;
      let pos = k === 'gutter' ? placeGutter(R, size, bounds, $b('[data-stage]').clientWidth) : placeBar(R, size, bounds, k === 'link' ? 'format' : k === 'typeable' ? 'block' : k);
      if (k === 'format') {
        // No room beside the words for the row: stand it on end (icons only), like the gutter, so it still covers nothing.
        if (pos && pos.side !== 'beside') {
          n.classList.add('vert');
          const tall = placeBar(R, { w: n.offsetWidth, h: n.offsetHeight }, bounds, 'format');
          if (tall && tall.side === 'beside') pos = tall; else n.classList.remove('vert');
        }
      }
      show(n, pos);
    }
    placePlus();
  }

  // The Blocks drawer: where a new block would go, and which tiles are dimmed and why.
  function blockTarget(type) {
    const a = at();
    if (!S.doc.sections.length) return null;
    // A "+" between two blocks sent the person here: new blocks go in that gap (until they pick something else).
    const ia = S.insertAt;
    if (ia) {
      const c = ops.locate(S.doc, ia.container);
      const list = c ? (c.kind === 'section' ? c.section.blocks : c.block.props.cols[ia.col ?? 0]) : null;
      if (list && ia.index <= list.length) return { id: ia.container, col: ia.col, index: ia.index, words: placeWords(S.doc, ia.container, ia.col, ia.index) };
      S.insertAt = null;
    }
    if (!a) return { id: S.doc.sections.at(-1).id, col: null, index: null, words: 'at the end of the last section' };
    if (a.kind === 'section') return { id: a.section.id, col: null, index: null, words: `at the end of section ${a.si + 1}` };
    if (a.parent && type === 'columns') return { id: a.section.id, col: null, index: ops.locate(S.doc, a.parent.id).index + 1, words: `after the columns, in section ${a.si + 1}` };
    if (a.parent) return { id: a.parent.id, col: a.col, index: a.index + 1, words: `after ${ops.describe(S.doc, S.selected)}` };
    return { id: a.section.id, col: null, index: a.index + 1, words: `after ${ops.describe(S.doc, S.selected)}` };
  }
  function blockWhy(type) {
    const t = blockTarget(type);
    if (!t) return 'Add a section first, then put blocks in it.';
    if (type === 'columns' && t.col != null) return 'Columns can’t go inside columns.';
    if (ops.order(S.doc).length - S.doc.sections.length >= LIMITS.blocksPerPage) return `A page can hold ${LIMITS.blocksPerPage} blocks.`;
    const c = ops.locate(S.doc, t.id);
    const list = c.kind === 'section' ? c.section.blocks : c.block.props.cols[t.col ?? 0];
    if (list.length >= LIMITS.blocksPerSection) return `This ${c.kind === 'section' ? 'section' : 'column'} is full (${LIMITS.blocksPerSection} blocks).`;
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

  // ---------------------------------------------------------------- typing in place (R5)
  // A block with words (a heading, a text block, a button) can be typed in on the page itself: a second click on its words, F2,
  // or Edit on its toolbar. The frame turns what is typed into plain lines with mark ranges; text-msg.js checks them and they
  // become the block's words through the same setProp and cleanDoc as everything else. One undo step per pause in typing.
  function startTyping(id = S.selected) {
    const a = id ? ops.locate(S.doc, id) : null;
    const field = a && a.kind === 'block' ? inPlaceFields(a.block.type)[0] : null;
    if (!field) { announce('This has no words to type on the page. Press Enter to change it in the panel.'); return false; }
    if (S.selected !== id) select(id, { say: false });
    closePop();
    if (S.panel) closePanel();
    send({ type: 'edit', id, field });
    return true;
  }
  // Stop typing. The frame sends what was typed last (unless `discard`), then leaves the field.
  function endEditing({ discard = false } = {}) {
    if (!S.editing) return;
    S.editing = null;
    send({ type: 'edit', off: true, discard });
    drawBars();
    drawFrame(); // draw the page again from what the editor kept
  }
  // "Finished typing. Heading “Welcome” is selected." (the frame also puts the keyboard back on that block)
  const finishedWords = () => `Finished typing.${S.selected && ops.locate(S.doc, S.selected) ? ` ${nameOf(S.doc, S.selected)} is selected.` : ''}`;
  const fmtWords = { b: 'Bold', i: 'Italic', ul: 'Bulleted list', ol: 'Numbered list', link: 'Link' };
  function onFrameEdit(c) {
    if (!c) return;
    if (!c.on) {
      S.typingIn = null; // the frame has stopped (its last words, if any, arrived just before this)
      if (!S.editing) return;
      S.editing = null;
      drawBars();
      drawFrame();
      announce(finishedWords());
      return;
    }
    S.typingIn = { id: c.id, field: c.field };
    if (S.selected !== c.id) select(c.id, { say: false });
    const was = S.editing;
    if (!was || was.id !== c.id || was.field !== c.field) {
      S.editing = { id: c.id, field: c.field, rich: c.rich, fmt: c.fmt, mode: null, href: '' };
      if (S.panel) closePanel();
      closePop();
      hidePlus();
      drawBars();
      announce(c.rich ? 'Typing on the page. Control B is bold, Control I italic, Control K a link. F6 reaches the formatting buttons. Escape finishes.' : 'Typing on the page. Escape finishes.');
      return;
    }
    const prev = was.fmt;
    was.fmt = c.fmt;
    drawFormatState();
    // Say what a command changed (a toolbar button or Ctrl+B), but not every time the caret moves into bold words.
    if (c.fmt.cmd || S.expectFmt) {
      S.expectFmt = false;
      const said = Object.keys(fmtWords).filter((k) => prev[k] !== c.fmt[k]).map((k) => `${fmtWords[k]} ${c.fmt[k] ? 'on' : 'off'}`);
      if (said.length) announce(`${said.join('. ')}.`);
    }
  }
  function onFrameText(c) {
    if (!isTypingIn(S.typingIn, c)) return; // words are taken only for the field the frame said it is typing in
    const b = ops.locate(S.doc, c.id)?.block;
    if (!b) return;
    if (c.links) announce('A link that isn’t allowed was removed.');
    if (sameDoc(b.props[c.field], c.value)) return;
    apply((d) => ({ doc: tidy(ops.setProp(d, c.id, c.field, c.value).doc) }), { key: `${c.id}:type:${c.field}`, redraw: false, typing: true });
    if (!S.editing) drawFrame();
  }
  // The formatting bar mirrors what is on at the caret, without being redrawn (so keyboard focus stays where it is).
  function drawFormatState() {
    const f = S.editing?.fmt;
    if (!f) return;
    for (const [act, on] of [['fmt-bold', f.b], ['fmt-italic', f.i], ['fmt-link', f.link], ['fmt-ul', f.ul], ['fmt-ol', f.ol]]) overlay.querySelector(`[data-act="${act}"]`)?.setAttribute('aria-pressed', String(Boolean(on)));
  }
  function formatCmd(cmd) {
    if (!S.editing) return;
    S.expectFmt = true;
    send({ type: 'format', cmd });
  }
  // The link box takes the place of the formatting bar. The address is checked here like every other link field; the frame is
  // only told an address that passed.
  function openLink() {
    const e = S.editing;
    if (!e?.rich) return;
    if (!e.fmt.range && !e.fmt.link) { announce('Select the words you want to link first.'); return; }
    e.mode = 'link';
    e.href = e.fmt.href || '';
    drawBars();
    const input = overlay.querySelector('[data-link-input]');
    input?.focus();
    input?.select();
  }
  function closeLink() {
    if (!S.editing || S.editing.mode !== 'link') return;
    S.editing.mode = null;
    drawBars();
    frame.focus();
    send({ type: 'format', cmd: 'focus' });
  }
  function applyLink(value = null) {
    const e = S.editing;
    if (!e || e.mode !== 'link') return;
    const input = overlay.querySelector('[data-link-input]');
    let v = value ?? (input?.value || '').trim();
    if (value === '') {
      e.mode = null;
      drawBars();
      frame.focus();
      send({ type: 'format', cmd: 'unlink' });
      announce('Link removed.');
      return;
    }
    // "example.org/visit" without a scheme: offer the safe https:// form of it (still checked below).
    if (v && !/^[a-z][a-z0-9+.-]*:|^[/#]/i.test(v) && /^[a-z0-9-]+(\.[a-z0-9-]+)+(\/\S*)?$/i.test(v)) v = `https://${v}`;
    const clean = cleanLink(v);
    const err = overlay.querySelector('[data-link-err]');
    if (!v || !clean) { if (err) err.hidden = false; input?.setAttribute('aria-invalid', 'true'); input?.focus(); placeBars(); return; }
    const had = e.fmt.link;
    e.mode = null;
    drawBars();
    frame.focus();
    send({ type: 'format', cmd: 'link', href: clean });
    announce(had ? 'Link changed.' : 'Link added.');
  }
  // A click on a formatting button must not move the caret out of the page: the page keeps its selection and its focus.
  overlay.addEventListener('mousedown', (e) => { if (e.target.closest('[data-fbar="format"] button')) e.preventDefault(); });
  // Typing again takes the error away.
  overlay.addEventListener('input', (e) => {
    if (!e.target.matches?.('[data-link-input]')) return;
    e.target.removeAttribute('aria-invalid');
    const err = overlay.querySelector('[data-link-err]');
    if (err && !err.hidden) { err.hidden = true; placeBars(); }
  });
  overlay.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && e.target.matches?.('[data-link-input]')) { e.preventDefault(); e.stopPropagation(); closeLink(); } else if (e.key === 'Enter' && e.target.matches?.('[data-link-input]')) { e.preventDefault(); applyLink(); }
  });

  // ---------------------------------------------------------------- "+" between sections and between blocks
  // The frame tells the editor where the pointer is (numbers only); the nearest gap within a few pixels gets a thin accent line
  // and a "+". It opens the Sections gallery or the Blocks drawer already aimed at that gap. It is only a pointer helper: the
  // same two places can be reached from the rail, and from the "+" on a selected item's own toolbar, with the keyboard.
  const plusEl = () => $b('[data-plusw]');
  function showPlus() {
    window.clearTimeout(S.plusTimer);
    if (S.drag || S.editing || S.pop) { hidePlus(); return; }
    if (!S.ptr) { // left the page (or is moving onto the "+" itself): give it a moment before putting the "+" away
      if (!S.plusHold) S.plusTimer = window.setTimeout(() => { if (!S.plusHold && !plusEl().contains(document.activeElement)) hidePlus(); }, 140);
      return;
    }
    if (S.plusHold) return;
    const p = nearestPlus(plusPoints(S.doc, S.items), S.ptr);
    if (!p) { if (S.plus) { S.plus = null; placePlus(); } return; }
    if (!S.plus || S.plus.kind !== p.kind || S.plus.index !== p.index || S.plus.container !== p.container || S.plus.col !== p.col) {
      S.plus = p;
      const label = p.kind === 'section' ? 'Add section here' : `Add a block ${placeWords(S.doc, p.container, p.col, p.index)}`;
      const btn = plusEl().querySelector('.se-plus');
      btn.setAttribute('aria-label', label);
      btn.title = label;
    } else S.plus = { ...S.plus, y: p.y, x1: p.x1, x2: p.x2 };
    placePlus();
  }
  function hidePlus() { S.plus = null; S.plusHold = false; placePlus(); }
  function placePlus() {
    const plusW = plusEl();
    const p = S.plus;
    const wrap = $b('[data-wrap]');
    if (!plusW) return;
    if (!p || !wrap) { plusW.hidden = true; return; }
    const b = canvasBounds();
    const y = wrap.offsetTop + p.y;
    const x1 = Math.max(wrap.offsetLeft + p.x1, b.l);
    const x2 = Math.min(wrap.offsetLeft + p.x2, b.r);
    if (y < b.t + 4 || y > b.b - 4 || x2 - x1 < 60) { plusW.hidden = true; return; }
    // Never on top of a toolbar (a section's sits on its top edge, right where the "+" between sections would be).
    const cx = (x1 + x2) / 2;
    for (const bar of $$('[data-fbar]', overlay)) {
      if (bar.style.visibility !== 'visible') continue;
      const l = bar.offsetLeft;
      const t = bar.offsetTop;
      if (cx + 20 > l && cx - 20 < l + bar.offsetWidth && y + 20 > t && y - 20 < t + bar.offsetHeight) { plusW.hidden = true; return; }
    }
    plusW.hidden = false;
    plusW.dataset.kind = p.kind;
    Object.assign(plusW.style, { left: `${Math.round(x1)}px`, width: `${Math.round(x2 - x1)}px`, top: `${Math.round(y)}px` });
  }
  function openPlus() {
    const p = S.plus;
    if (!p) return;
    hidePlus();
    if (p.kind === 'section') { addSectionGallery(p.index); return; }
    S.insertAt = { container: p.container, col: p.col, index: p.index };
    setDrawer('blocks');
    drawBlocks();
  }
  plusEl().addEventListener('pointerenter', () => { S.plusHold = true; window.clearTimeout(S.plusTimer); });
  plusEl().addEventListener('pointerleave', () => { S.plusHold = false; S.plusTimer = window.setTimeout(() => { if (!plusEl().contains(document.activeElement)) hidePlus(); }, 140); });
  plusEl().addEventListener('focusout', () => { window.setTimeout(() => { if (!S.plusHold && !plusEl().contains(document.activeElement)) hidePlus(); }, 0); });

  // ---------------------------------------------------------------- drag and drop (R5)
  // The handle on a toolbar starts a drag. The editor decides everything from the rectangles the frame reports (drag.js): a
  // thin accent line shows where it would land, or a reason it can't. Esc cancels, auto-scroll near the top and bottom edge,
  // one undo step for the whole move. Alt+arrows and the Move buttons do the same thing without a pointer.
  const dropLine = $b('[data-dropline]');
  const ghost = $b('[data-ghost]');
  overlay.addEventListener('pointerdown', (e) => {
    const h = e.target.closest?.('[data-act="drag-handle"]');
    if (!h || e.button !== 0 || !S.selected || S.drag) return;
    startDrag(e, h);
  });
  // The handle also takes the arrow keys, the way a sortable list's handle does.
  overlay.addEventListener('keydown', (e) => {
    const h = e.target.closest?.('[data-act="drag-handle"]');
    if (h && !e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) { e.preventDefault(); move(e.key === 'ArrowUp' ? -1 : 1); }
  });
  function startDrag(e, handle) {
    const a = at();
    if (!a) return;
    endEditing();
    closePop();
    hidePlus();
    S.drag = { id: S.selected, handle, pid: e.pointerId, x0: e.clientX, y0: e.clientY, last: { x: e.clientX, y: e.clientY }, live: false, target: null, vy: 0, raf: 0, said: '' };
    // The canvas is a frame from another origin, which takes over the mouse once the pointer is over it. A clear sheet laid over
    // it for the length of the drag keeps every move and the release in the editor.
    $b('[data-shield]').hidden = false;
    try { handle.setPointerCapture(e.pointerId); } catch { /* a handle that can't capture still works while the pointer stays over it */ }
    handle.addEventListener('pointermove', dragMove);
    handle.addEventListener('pointerup', dragUp);
    handle.addEventListener('pointercancel', cancelDrag);
    handle.addEventListener('lostpointercapture', cancelDrag);
    document.addEventListener('keydown', dragKey, true);
  }
  function dragMove(e) {
    const D = S.drag;
    if (!D || e.pointerId !== D.pid) return;
    D.last = { x: e.clientX, y: e.clientY };
    if (!D.live) {
      if (Math.hypot(e.clientX - D.x0, e.clientY - D.y0) < 6) return; // a press that barely moved is a click
      D.live = true;
      $b('[data-ed]').classList.add('is-dragging');
      send({ type: 'drag', on: true, id: D.id });
      ghost.hidden = false;
      announce(`Dragging ${nameOf(S.doc, D.id)}. Move over the page and let go to drop it. Escape cancels.`);
    }
    updateDrop();
  }
  // Where would it land now? Called on every pointer move and every time the frame reports new positions (it scrolls).
  function updateDrop() {
    const D = S.drag;
    if (!D?.live) return;
    const fr = frame.getBoundingClientRect();
    const st = $b('[data-stage]').getBoundingClientRect();
    const b = canvasBounds();
    const sx = D.last.x - st.left;
    const sy = D.last.y - st.top;
    const over = sx >= b.l && sx <= b.r && sy >= b.t && sy <= b.b;
    const py = D.last.y - fr.top;
    D.target = over ? dropTarget(S.doc, D.id, S.items, { x: D.last.x - fr.left, y: py }) : null;
    D.vy = over ? autoScroll(py, fr.height, 72, reducedMotion() ? 8 : 24) : 0; // slower for people who asked for less motion
    if (D.vy && !D.raf) D.raf = requestAnimationFrame(scrollTick);
    const t = D.target;
    const name = nameOf(S.doc, D.id);
    const bad = !t || !t.ok;
    ghost.textContent = !over ? `${name}: drop it on the page` : t && !t.ok ? t.why : name;
    ghost.classList.toggle('no', bad);
    // Above the pointer (a finger would cover anything below it), and kept inside the part of the canvas that can be seen.
    ghost.style.left = `${Math.round(Math.max(b.l + 8, Math.min(sx - ghost.offsetWidth / 2, b.r - ghost.offsetWidth - 8)))}px`;
    ghost.style.top = `${Math.round(Math.max(b.t + 8, Math.min(sy - ghost.offsetHeight - 14, b.b - ghost.offsetHeight - 8)))}px`;
    const wrap = $b('[data-wrap]');
    if (t) {
      dropLine.hidden = false;
      dropLine.classList.toggle('no', !t.ok);
      dropLine.classList.toggle('same', t.ok && t.same);
      Object.assign(dropLine.style, { left: `${Math.round(wrap.offsetLeft + t.line.x1)}px`, width: `${Math.max(24, Math.round(t.line.x2 - t.line.x1))}px`, top: `${Math.round(wrap.offsetTop + t.line.y)}px` });
    } else dropLine.hidden = true;
    const say = !over ? '' : t && !t.ok ? t.why : '';
    if (say && say !== D.said) announce(say);
    D.said = say;
  }
  function scrollTick() {
    const D = S.drag;
    if (!D || !D.vy) { if (D) D.raf = 0; return; }
    send({ type: 'scroll', dy: D.vy });
    D.raf = requestAnimationFrame(scrollTick);
  }
  function dragUp(e) {
    const D = S.drag;
    if (!D || e.pointerId !== D.pid) return;
    const { id, live, target: t } = D;
    const handle = D.handle;
    endDrag();
    if (!live) return; // a click on the handle
    S.noHint = Date.now() + 400; // the click that follows a drag must not talk over what was just said
    const name = nameOf(S.doc, id);
    if (!t) { announce(`${name} was not moved. Drop it on the page.`); handle.focus({ preventScroll: true }); return; }
    if (!t.ok) { announce(`${name} was not moved. ${t.why}`); handle.focus({ preventScroll: true }); return; }
    if (t.same) { announce(`${name} stays where it is.`); handle.focus({ preventScroll: true }); return; }
    const kind = ops.locate(S.doc, id).kind;
    const r = apply((d) => (kind === 'section' ? ops.moveSectionAt(d, id, t.index) : ops.moveBlockAt(d, id, t.container, t.col, t.index)));
    if (r) announce(movedWords(S.doc, id));
    handle.focus({ preventScroll: true });
  }
  function dragKey(e) {
    if (e.key === 'Escape' && S.drag) { e.preventDefault(); e.stopPropagation(); cancelDrag(); }
  }
  function cancelDrag() {
    const D = S.drag;
    if (!D) return;
    const was = D.live;
    const h = D.handle;
    endDrag();
    if (was) { announce('Move cancelled. Nothing changed.'); h.focus({ preventScroll: true }); }
  }
  function endDrag() {
    const D = S.drag;
    if (!D) return;
    S.drag = null;
    if (D.raf) cancelAnimationFrame(D.raf);
    D.handle.removeEventListener('pointermove', dragMove);
    D.handle.removeEventListener('pointerup', dragUp);
    D.handle.removeEventListener('pointercancel', cancelDrag);
    D.handle.removeEventListener('lostpointercapture', cancelDrag);
    try { D.handle.releasePointerCapture(D.pid); } catch { /* already let go */ }
    document.removeEventListener('keydown', dragKey, true);
    $b('[data-ed]').classList.remove('is-dragging');
    $b('[data-shield]').hidden = true;
    dropLine.hidden = true;
    ghost.hidden = true;
    send({ type: 'drag', on: false });
  }

  // ---------------------------------------------------------------- drawing the rest
  function drawUndo() {
    const theme = S.tab === 'theme'; // on the Theme tab, Undo and Redo step through the theme's changes
    const undoB = $b('[data-act="undo"]');
    const redoB = $b('[data-act="redo"]');
    const offU = !(theme ? themeTab.canUndo : hist.canUndo);
    const offR = !(theme ? themeTab.canRedo : hist.canRedo);
    // A button that is about to switch itself off must not be holding the keyboard: focus moves to its partner, or to the heading.
    const was = document.activeElement;
    undoB.disabled = offU;
    redoB.disabled = offR;
    if ((was === undoB && offU) || (was === redoB && offR)) (was === undoB && !offR ? redoB : was === redoB && !offU ? undoB : $b('[data-drawer].open [data-heading]') || $b('.se-pagebtn'))?.focus();
  }
  const drawAll = () => { drawFrame(); drawOutline(); drawPanel(); drawUndo(); drawBars(); drawBlocks(); };
  drawRail();
  drawAll();
  layoutStage();

  function select(id, { say = true } = {}) {
    const was = S.selected;
    S.selected = id && ops.locate(S.doc, id) ? id : null;
    if (S.selected !== was) { S.rect = null; S.insertAt = null; endEditing(); } // the frame sends the new item's place in a moment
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
  // `typing`: the change is the person typing in the page itself, so the frame is left alone (it already shows it) and typing goes on.
  function apply(op, { key = null, say = '', then = null, redraw = true, typing = false } = {}) {
    let r;
    try { r = op(S.doc); } catch (e) { if (e instanceof ops.OpError) { toast(e.message, 'bad'); return null; } throw e; }
    if (!r) return null;
    if (!typing) endEditing();
    hist.record(S.doc, key);
    S.doc = r.doc;
    if (then) { const was = S.selected; S.selected = then(r); if (S.selected !== was) S.rect = null; }
    saver.change(S.doc);
    if (!typing) drawFrame();
    drawOutline();
    drawUndo();
    if (redraw) drawPanel();
    drawBars();
    drawBlocks();
    announce(say);
    return r;
  }
  function undo(redo = false) {
    if (S.tab === 'theme') { themeTab.undo(redo); setTimeout(drawUndo, 0); return; }
    const prev = redo ? hist.redo(S.doc) : hist.undo(S.doc);
    if (!prev) return;
    S.undoToast?.remove(); // an undo has put back what the toast offered
    S.undoToast = null;
    endEditing({ discard: true }); // what was typed in the last instant is the very thing being undone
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
  function moveId(id, delta, { quiet = false } = {}) {
    const a = ops.locate(S.doc, id);
    if (!a) return;
    const name = nameOf(S.doc, id);
    const r = apply((d) => (a.kind === 'section' ? ops.moveSection(d, id, delta) : ops.moveBlock(d, id, delta)));
    if (r) announce(movedWords(S.doc, id)); else if (!quiet) announce(`${name} is already ${delta < 0 ? 'first' : 'last'}.`);
    return r;
  }
  const move = (delta) => { if (S.selected) moveId(S.selected, delta); };
  function duplicate() {
    const a = at();
    if (!a) return;
    const name = nameOf(S.doc, S.selected);
    apply((d) => (a.kind === 'section' ? ops.duplicateSection(d, S.selected) : ops.duplicateBlock(d, S.selected)), { then: (r) => r.id, say: `Duplicated ${name}. The copy is selected.` });
  }
  function remove() {
    const a = at();
    if (!a || S.editing || Date.now() - (S.removedAt || 0) < 400) return; // a held-down key removes one thing, not a row of them; typing owns Delete
    const name = nameOf(S.doc, S.selected);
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
  // `index`: a "+" between sections names the place; without one it goes below the selected section.
  async function addSectionGallery(index = null) {
    closePop();
    endEditing();
    if (S.drawer) setDrawer(null);
    if (S.panel) closePanel();
    let place = Number.isInteger(index) ? index : null;
    await openGallery({
      church: String(state.settings?.church_name || ''),
      themeCss: S.themeCss || '',
      add: (id) => {
        const r = apply((d) => ops.addSection(d, place ?? afterSelected(), id), { then: (x) => x.id });
        place = null; // with "keep this open", the next one goes after this one
        if (r) announce(`Added ${SECTION_TEMPLATES[id].label} as section ${ops.locate(S.doc, r.id).si + 1}.`);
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
    if (name === 'Escape' && S.drag) { cancelDrag(); return true; }
    if (name === 'Escape') {
      // Inside the panel, Esc closes the panel (even from a field); elsewhere the innermost thing closes first: a pop-up, then the left drawer, then selection moves up a level.
      if (S.pop) { closePop({ back: true }); return true; }
      if (document.activeElement?.closest?.('[data-overlay]')) { frame.focus(); if (S.editing) send({ type: 'format', cmd: 'focus' }); return true; }
      if (S.panel && $b('[data-panelwrap]').contains(document.activeElement)) { closePanel({ back: true }); return true; }
      if (S.drawer && (fromFrame || !typing || $b('[data-drawer]').contains(document.activeElement))) { const inside = $b('[data-drawer]').contains(document.activeElement); setDrawer(null, { back: inside }); return true; }
    }
    // Typing in the page owns these keys; the frame doesn't send them, and if one arrives it is ignored.
    if (S.editing && fromFrame && (name === 'Delete' || name === 'Backspace' || name === 'Enter' || name === 'Escape')) return true;
    if (k.mod && name === '/') { showShortcuts(); return true; }
    if (k.mod && (name === 'k' || name === 'K')) { if (S.editing?.rich) openLink(); return true; }
    if (name === 'F6') { cycleRegions(k.shift); return true; }
    if (k.mod && (name === 'z' || name === 'Z' || name === 'y' || name === 'Y')) { if (typing) return false; undo(k.shift || name === 'y' || name === 'Y'); return true; }
    if (typing) return false;
    if (name === 'F2') { startTyping(); return true; }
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
    if (m.type === 'ready') { S.frameReady = true; S.fresh = true; drawFrame(); }
    else if (m.type === 'select') {
      // A click on the page puts the Pages drawer and any pop-up away; the Blocks drawer stays, so several blocks can be added.
      closePop();
      if (S.drawer === 'pages') setDrawer(null);
      select(typeof m.id === 'string' && ops.locate(S.doc, m.id) ? m.id : null);
    }
    else if (m.type === 'rects') {
      // Numbers only, for ids that are on this page (rects.js); anything else is dropped.
      const r = cleanRects(m, (id) => Boolean(ops.locate(S.doc, id)), MAX_ALL);
      if (r && r.items.length) {
        const top = Math.min(...r.items.map((i) => i.y));
        if (S.fresh && S.top0 == null) S.top0 = top; // a page that has just loaded is at its top
        if (S.keepScroll > 0 && S.top0 != null && S.steps < 400) {
          const dy = top - (S.top0 - S.keepScroll); // how far still to go (the frame moves at most 80 at a time)
          if (Math.abs(dy) <= 1) S.keepScroll = 0; else { S.steps += 1; send({ type: 'scroll', dy: Math.max(-80, Math.min(80, dy)) }); }
        }
      }
      if (r) { S.view = r.view; S.items = r.items; S.rect = r.items.find((i) => i.id === S.selected && !Object.hasOwn(i, 'col')) || null; placeBars(); if (S.drag?.live) updateDrop(); }
    }
    // Typing in place (text-msg.js checks every one of these; nothing here is ever HTML).
    else if (m.type === 'edit') onFrameEdit(cleanEditMessage(m, (id) => ops.locate(S.doc, id)?.block || null));
    else if (m.type === 'text') onFrameText(cleanTextMessage(m, (id) => ops.locate(S.doc, id)?.block || null));
    else if (m.type === 'ptr') { const p = cleanPointer(m); if (p !== undefined) { S.ptr = p; showPlus(); } }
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
        const refused = value.trim() !== '' && clean === '';
        target.closest('label').querySelector('[data-err]').hidden = !refused;
        if (refused) target.setAttribute('aria-invalid', 'true'); else target.removeAttribute('aria-invalid');
        if (value.trim() !== '' && clean === '') return;
        return apply((d) => ops.setProp(d, S.selected, name, clean), { redraw: false });
      }
      if (target.tagName === 'TEXTAREA') return apply((d) => ops.setProp(d, S.selected, name, textToRich(value)), { key: `${S.selected}:${f}`, redraw: false });
      if (target.type === 'checkbox') { if (isChange) apply((d) => ops.setProp(d, S.selected, name, value)); return; }
      if (target.tagName === 'SELECT') { if (isChange) apply((d) => ops.setProp(d, S.selected, name, value)); return; }
      apply((d) => ops.setProp(d, S.selected, name, value), { key: `${S.selected}:${f}`, redraw: false });
    } else if (scope === 'style' && isChange) apply((d) => ops.setStyle(d, S.selected, name, value));
    else if (scope === 'bg') {
      // The section's background photo: cover colour and strength, and the part to keep in view (the sliders move in steps of 5).
      const a = ops.locate(S.doc, S.selected);
      const cur = a?.kind === 'section' ? a.section.bg : null;
      if (!cur || (target.type !== 'range' && !isChange)) return;
      const bg = structuredClone(cur);
      if (name === 'tone') bg.overlay.tone = value;
      else if (name === 'opacity') bg.overlay.opacity = Number(value);
      else if (name === 'fx') bg.focal[0] = Number(value);
      else if (name === 'fy') bg.focal[1] = Number(value);
      else return;
      apply((d) => ops.setBackground(d, S.selected, bg), { key: `${S.selected}:${f}`, redraw: false });
    } else if (scope === 'gal' && name === 'alt') {
      const a = ops.locate(S.doc, S.selected);
      const i = Number(target.dataset.i);
      if (a?.kind !== 'block' || a.block.type !== 'gallery' || !a.block.props.photos[i]) return;
      const photos = a.block.props.photos.map((p, n) => (n === i ? { ...p, alt: value } : p));
      apply((d) => ops.setProp(d, S.selected, 'photos', photos), { key: `${S.selected}:${f}:${i}`, redraw: false });
    }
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
    if (el.isConnected) setTitle(`Editing: ${page.title}`);
    announce('Page settings saved.');
  }

  // The photo library, for the chooser and the page. Failing quietly is fine: pictures then draw without their extra details.
  async function loadPhotos() {
    try { S.photos = (await get('/site/images')).items; } catch { return; }
    if (!alive()) return;
    drawFrame();
    if (!isEditing(document.activeElement) || !$b('[data-panel]').contains(document.activeElement)) drawPanel();
  }
  async function pickPhotos(o) {
    const { choosePhotos } = await import('./picker.js');
    const got = await choosePhotos(o);
    await loadPhotos(); // a photo may have been added inside the chooser
    return got;
  }
  // After a dialog closes, the keyboard goes back to the button that opened it (the panel was redrawn meanwhile).
  const backToPanel = (act) => { requestAnimationFrame(() => (panel.querySelector(`[data-act="${act}"]`) || panel.querySelector('h2'))?.focus()); };
  function galleryMove(i, delta) {
    const a = at();
    if (a?.kind !== 'block' || a.block.type !== 'gallery') return;
    const list = [...a.block.props.photos];
    const j = i + delta;
    if (!list[i] || !list[j]) return;
    [list[i], list[j]] = [list[j], list[i]];
    apply((d) => ops.setProp(d, S.selected, 'photos', list), { say: `Photo moved to place ${j + 1} of ${list.length}.` });
    $b(`[data-act="${delta < 0 ? 'gal-up' : 'gal-down'}"][data-i="${j}"]`)?.focus() || $b(`[data-act="${delta < 0 ? 'gal-down' : 'gal-up'}"][data-i="${j}"]`)?.focus();
  }

  const actions = {
    select: (b) => select(b.dataset.id),
    'row-up': (b) => moveId(b.dataset.id, -1, { quiet: true }),
    'row-down': (b) => moveId(b.dataset.id, 1, { quiet: true }),
    up: () => move(-1), down: () => move(1), dup: duplicate,
    del: (b) => { remove(); if (b?.closest?.('[data-overlay]')) frame.focus(); },
    undo: () => undo(false), redo: () => undo(true),
    'add-section': () => addSectionGallery(),
    'add-section-end': () => addSectionGallery(),
    'pick-icon': (b) => { if (S.selected) apply((d) => ops.setProp(d, S.selected, 'name', b.dataset.value), { say: 'Symbol changed.' }); },
    // Photos (R6). The chooser is a dialog over the library; what comes back is checked again by the registry and the server.
    'pick-photo': async () => { const got = await pickPhotos({ title: 'Choose a photo' }); if (got && S.selected) apply((d) => ops.setProp(d, S.selected, 'asset', got[0].name), { say: 'Photo added.' }); backToPanel('pick-photo'); },
    'remove-photo': () => { if (S.selected) apply((d) => ops.setProp(d, S.selected, 'asset', ''), { say: 'Photo removed.' }); backToPanel('pick-photo'); },
    'gal-add': async () => {
      const a = at();
      if (a?.kind !== 'block' || a.block.type !== 'gallery') return;
      const room = LIMITS.galleryPhotos - a.block.props.photos.length;
      const got = await pickPhotos({ title: 'Add photos to the gallery', multiple: true, max: room });
      if (got && S.selected) apply((d) => ops.setProp(d, S.selected, 'photos', [...a.block.props.photos, ...got.map((p) => ({ asset: p.name, alt: '' }))]), { say: `Added ${got.length} ${got.length === 1 ? 'photo' : 'photos'}.` });
      backToPanel('gal-add');
    },
    'gal-up': (b) => galleryMove(Number(b.dataset.i), -1),
    'gal-down': (b) => galleryMove(Number(b.dataset.i), 1),
    'gal-remove': (b) => {
      const a = at();
      const i = Number(b.dataset.i);
      if (a?.kind !== 'block' || a.block.type !== 'gallery') return;
      apply((d) => ops.setProp(d, S.selected, 'photos', a.block.props.photos.filter((_, n) => n !== i)), { say: `Photo ${i + 1} removed.` });
      $b(`[data-act="gal-remove"][data-i="${Math.min(i, a.block.props.photos.length - 2)}"]`)?.focus() || $b('[data-act="gal-add"]')?.focus();
    },
    'bg-pick': async () => {
      const got = await pickPhotos({ title: 'Choose a background photo', hint: 'Words go on top of it, so pick a photo that is calm in the middle.' });
      const a = at();
      if (got && a?.kind === 'section') {
        const old = a.section.bg;
        apply((d) => ops.setBackground(d, S.selected, { asset: got[0].name, focal: old ? old.focal : got[0].focal, overlay: old ? old.overlay : { tone: 'black', opacity: 60 } }), { say: 'Background photo added.' });
      }
      backToPanel('bg-pick');
    },
    'bg-remove': () => { if (S.selected) apply((d) => ops.setBackground(d, S.selected, null), { say: 'Background photo removed.' }); backToPanel('bg-pick'); },
    'tb-edit': () => { closePop(); openPanel({ focus: true }); },
    'tb-type': () => { closePop(); startTyping(); },
    // The formatting bar. Each button asks the frame to do it; the frame answers with how things now stand, which is what is announced.
    'fmt-bold': () => formatCmd('bold'),
    'fmt-italic': () => formatCmd('italic'),
    'fmt-ul': () => formatCmd('ul'),
    'fmt-ol': () => formatCmd('ol'),
    'fmt-link': () => openLink(),
    'fmt-done': () => { endEditing(); frame.focus(); announce(finishedWords()); },
    'link-apply': () => applyLink(),
    'link-remove': () => applyLink(''),
    'link-cancel': () => closeLink(),
    // The drag handle: a drag is handled on pointerdown; a plain press or key press just says how else to move it.
    'drag-handle': () => { if (Date.now() >= (S.noHint || 0)) announce('To move this with the keyboard, use the Move up and Move down buttons, or press Alt and the up or down arrow. With a mouse or finger, drag this handle.'); },
    // "+" beside the selection: the same gap as the "+" the pointer finds, for people who aren't using one.
    'add-after': () => {
      const a = at();
      if (!a) return;
      if (a.kind === 'section') { addSectionGallery(a.si + 1); return; }
      S.insertAt = { container: a.parent ? a.parent.id : a.section.id, col: a.parent ? a.col : null, index: a.index + 1 };
      setDrawer('blocks');
      drawBlocks();
    },
    plus: () => openPlus(),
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
      if (why) { announce(why); return; }
      const t = blockTarget(type);
      S.insertAt = null; // the new block is selected, so the next one goes after it
      apply((d) => ops.addBlock(d, t.id, type, { col: t.col, index: t.index }), { then: (r) => r.id, say: `Added ${BLOCKS[type].label} ${t.words}.` });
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
  // The Theme tab's drawers (R8): its controls are plain radios, switches, selects and colour inputs, handled in theme-tab.js.
  el.addEventListener('change', (e) => { if (themeTab.onChange(e)) setTimeout(drawUndo, 0); });
  el.addEventListener('click', (e) => { if (themeTab.onClick(e)) setTimeout(drawUndo, 0); });
  el.addEventListener('input', (e) => { themeTab.onInput(e); });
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
  loadPhotos();
  themeTab.load().then((t) => { S.themeCss = t.css; }).catch(() => { /* the Sections gallery just draws the default look */ });
  // The Theme screen's "Change colours and fonts" opens the editor on the Theme tab.
  try { if (session?.getItem('mb-site-open-tab') === 'theme') { session.removeItem('mb-site-open-tab'); setTab('theme'); } } catch { /* the Page tab is fine */ }
  drawUndo();
  drawSave('saved');
}
