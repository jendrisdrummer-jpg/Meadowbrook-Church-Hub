// The page editor (W3): the page in a sandboxed canvas, a list of what is on it, and a panel for what is
// selected. Everything is clicks and the panel for now (dragging and typing on the page come next).
// The page document is only ever changed by the pure functions in site/ops.js; undo is history.js; saving is
// saver.js. The canvas frame is untrusted: its messages are checked, and the server's cleanDoc is the only gate.
import { get, put, html, mount, icon, dialog, toast, toastAction, fail, $, $$ } from '../lib.js';
import { setTitle, go, state } from '../app.js';
import { renderPage } from '../site/render.js';
import { cleanDoc, cleanLink } from '../site/registry.js';
import { textToRich } from '../site/richtext.js';
import * as ops from '../site/ops.js';
import { createHistory } from './history.js';
import { createSaver } from './saver.js';
import { outline, pagePanel, sectionPanel, blockPanel, pageOptions, sectionChoices } from './panel.js';

const LAPTOP = 1100;
const MIN_SCALE = 0.6; // below this the laptop-width page would be too small to read: the phone view is shown instead
const PHONE = 390;
const storage = (() => { try { return window.localStorage; } catch { return null; } })();
const sameDoc = (a, b) => JSON.stringify(a) === JSON.stringify(b);
// The editor can't know which pictures exist: it keeps well-formed names and the server decides.
const tidy = (doc) => cleanDoc(doc, { keepAssetNames: true }).doc;
const isEditing = (el) => el && (el.matches?.('input, textarea, select, [contenteditable]') || el.closest?.('dialog[open]'));
const KEY_NAMES = new Set(['Tab', 'Escape', 'Delete', 'Backspace', 'ArrowUp', 'ArrowDown', 'd', 'D', 'z', 'Z', 'y', 'Y']);

export default async function editor(el, pageId) {
  setTitle('Website', html`<a class="btn" href="#/website/pages">${icon('back')} All pages</a>`);
  if (window.matchMedia('(max-width: 699px)').matches) {
    mount(el, html`<div class="card stack" style="max-width:560px;margin:24px auto;text-align:center">
      <h2 style="margin:0">Please use a laptop or tablet to edit</h2>
      <p class="muted" style="margin:0">Building pages needs more room than a phone has. You can still look at the page here.</p>
      <div><a class="btn primary" href="/site-preview/" target="_blank" rel="noopener">Look at the site</a></div></div>`);
    return;
  }
  let page;
  let pages;
  try {
    [page, pages] = await Promise.all([get(`/site/pages/${pageId}`), get('/site/pages')]);
  } catch (e) { fail(e); return; }
  // Moved on while the page was loading (the Website menu, a link): don't take the screen over afterwards.
  if (!location.hash.startsWith('#/website/edit/')) return;
  if (page.deleted) { mount(el, html`<div class="alert bad">That page was deleted. Restore it from the pages list to edit it.</div>`); return; }

  const off = new AbortController();
  const alive = () => { if (!el.isConnected) { off.abort(); return false; } return true; };
  // The Hub's sidebar steps aside so the page has room; "All pages" is the way back (app.js clears this on the next route).
  document.body.classList.add('site-editing');
  const S = { scale: 1, undoToast: null, doc: tidy(page.draft), selected: null, device: 'laptop', frameReady: false, announcedProblems: new Set() };
  const hist = createHistory();
  const previewPath = (p) => `/site-preview${p.slug === '' ? '/' : `/${p.slug}`}`;

  mount(el, html`<div class="site-ed">
    <div class="se-bar">
      <div class="se-bar-l">
        <button type="button" class="btn" data-act="toggle-list" aria-expanded="true" aria-controls="se-rail">List</button>
        <label class="se-pick"><span class="sr-only">Page</span><select data-page>${pages.filter((p) => !p.deleted).map((p) => html`<option value="${p.id}" ${p.id === page.id ? 'selected' : ''}>${p.title}</option>`)}</select></label>
      </div>
      <div class="seg" role="group" aria-label="Show the page as">
        <button type="button" data-device="laptop" class="on" aria-pressed="true">Laptop</button>
        <button type="button" data-device="phone" aria-pressed="false">Phone</button>
      </div>
      <div class="se-bar-r">
        <button type="button" class="btn" data-act="add-section">${icon('plus')} Add a section</button>
        <button type="button" class="icon-btn" data-act="undo" aria-label="Undo" title="Undo (Ctrl+Z)">${icon('undo')}</button>
        <button type="button" class="icon-btn" data-act="redo" aria-label="Redo" title="Redo (Ctrl+Shift+Z)">${icon('redo')}</button>
        <span class="se-save" data-save role="status"></span>
        <button type="button" class="btn" data-act="preview">${icon('external')} Preview</button>
      </div>
    </div>
    <div data-banner></div>
    <div class="se-main">
      <aside class="se-rail" id="se-rail" aria-label="What is on this page"><h2 class="se-h">On this page</h2><nav data-outline aria-label="Sections and blocks"></nav>
        <div style="margin-top:10px"><button type="button" class="btn small" data-act="add-section-end">${icon('plus')} Add a section</button></div></aside>
      <div class="se-stage" data-stage><div class="se-frame-wrap" data-wrap><iframe class="se-frame" data-frame title="The page, as visitors will see it" sandbox="allow-scripts"></iframe></div></div>
      <aside class="se-panel" data-panel aria-label="Change the selection" tabindex="-1"></aside>
    </div>
    <div class="sr-only" aria-live="polite" data-live></div>
    ${pageOptions(pages)}
  </div>`);
  const $b = (s) => $(s, el);
  // The list is open when there is room for it (or the person last left it open).
  let listPref = null;
  try { listPref = storage?.getItem('mb-site-list'); } catch { /* fine */ }
  if (listPref === '0' || (listPref == null && window.innerWidth < 1500)) { $b('.se-main').classList.add('no-rail'); $b('[data-act="toggle-list"]').setAttribute('aria-expanded', 'false'); }
  const frame = $b('[data-frame]');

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
    // Plain text with a small icon, not a button-sized pill.
    const pill = $b('[data-save]');
    const words = { saved: ['Saved', 'good', 'check'], waiting: ['Saving…', '', 'clock'], saving: ['Saving…', '', 'clock'], retrying: ['Not saved. Trying again…', 'warn', 'alert'], conflict: ['Not saved', 'bad', 'alert'], rejected: ['Not saved', 'bad', 'alert'] }[state];
    mount(pill, html`${icon(words[2], 'ic small-ic')} ${words[0]}`);
    pill.className = `se-save ${words[1]}`;
    const banner = $b('[data-banner]');
    if (state === 'conflict') {
      mount(banner, html`<div class="alert bad se-alert" role="alert"><span>Someone else changed this page. Reload to see their changes; yours are kept on this computer.</span> <button type="button" class="btn small" data-act="reload">Reload the page</button></div>`);
    } else if (state === 'rejected') {
      mount(banner, html`<div class="alert bad se-alert" role="alert"><span>${info.message || 'This page couldn’t be saved.'}</span> <button type="button" class="btn small" data-act="retry">Try again</button></div>`);
    } else if (!banner.querySelector('[data-restore]')) mount(banner, '');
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
    send({ type: 'html', html: renderPage(S.doc, {}, {}, { edit: true, base: '/site-preview' }).html.toString(), selected: S.selected, scale: S.scale });
  }
  frame.src = `${previewPath(page)}?edit=1`;

  function layoutStage() {
    if (!alive()) return;
    const stage = $b('[data-stage]');
    const wrap = $b('[data-wrap]');
    const w = stage.clientWidth;
    const h = stage.clientHeight - 2;
    // Not enough room for a readable laptop-width page: show the phone view instead (and say why on the Laptop button).
    const fits = w - 2 >= LAPTOP * MIN_SCALE;
    const laptopBtn = $b('[data-device="laptop"]');
    laptopBtn.disabled = !fits;
    laptopBtn.title = fits ? '' : 'There isn’t room for the laptop view at this width. Close the list or use a wider window.';
    if (!fits && S.device === 'laptop') { S.device = 'phone'; S.autoPhone = true; }
    else if (fits && S.autoPhone) { S.device = 'laptop'; S.autoPhone = false; }
    $$('[data-device]', el).forEach((x) => { const on = x.dataset.device === S.device; x.classList.toggle('on', on); x.setAttribute('aria-pressed', String(on)); });
    if (S.device === 'phone') {
      const ph = Math.min(844, h);
      S.scale = 1;
      wrap.classList.add('phone');
      wrap.style.cssText = `width:${PHONE + 2}px;height:${ph}px`;
      frame.style.cssText = `width:${PHONE}px;height:${ph - 2}px;transform:none`;
    } else {
      // A laptop-width page, scaled down to fit but never below a readable size (then the canvas scrolls sideways).
      const scale = Math.min(1, (w - 2) / LAPTOP);
      S.scale = scale;
      wrap.classList.remove('phone');
      wrap.style.cssText = `width:${Math.round(LAPTOP * scale) + 2}px;height:${Math.round(h)}px`;
      frame.style.cssText = `width:${LAPTOP}px;height:${Math.round((h - 2) / scale)}px;transform:scale(${scale});transform-origin:0 0`;
    }
    send({ type: 'scale', scale: S.scale });
  }
  new ResizeObserver(layoutStage).observe($b('[data-stage]'));
  layoutStage();

  // ---------------------------------------------------------------- drawing the rest
  const announce = (msg) => { if (msg) $b('[data-live]').textContent = msg; };
  function drawOutline() { mount($b('[data-outline]'), outline(S.doc, S.selected)); }
  function drawPanel() {
    const panel = $b('[data-panel]');
    const kind = S.selected ? ops.locate(S.doc, S.selected)?.kind : null;
    if (S.selected && !kind) S.selected = null;
    const wasFocus = document.activeElement?.dataset?.f;
    mount(panel, !S.selected ? pagePanel(page, S.doc) : kind === 'section' ? sectionPanel(S.doc, S.selected) : blockPanel(S.doc, S.selected, pages));
    if (wasFocus) panel.querySelector(`[data-f="${wasFocus}"]`)?.focus();
  }
  function drawUndo() {
    $b('[data-act="undo"]').disabled = !hist.canUndo;
    $b('[data-act="redo"]').disabled = !hist.canRedo;
  }
  const drawAll = () => { drawFrame(); drawOutline(); drawPanel(); drawUndo(); };
  drawAll();

  function select(id, { say = true } = {}) {
    S.selected = id && ops.locate(S.doc, id) ? id : null;
    hist.breakRun();
    send({ type: 'select', id: S.selected });
    drawOutline();
    drawPanel();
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
    if (then) S.selected = then(r);
    saver.change(S.doc);
    drawFrame();
    drawOutline();
    drawUndo();
    if (redraw) drawPanel();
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
    announce(redo ? 'Change redone.' : 'Change undone.');
  }

  const at = () => (S.selected ? ops.locate(S.doc, S.selected) : null);
  const word = (a) => (a.kind === 'section' ? 'section' : 'block');
  function move(delta) {
    const a = at();
    if (!a) return;
    const name = a.kind === 'section' ? 'Section' : ops.describe(S.doc, S.selected);
    const r = apply((d) => (a.kind === 'section' ? ops.moveSection(d, S.selected, delta) : ops.moveBlock(d, S.selected, delta)));
    if (r) { const b = at(); announce(`${name} moved to position ${b.index + 1} of ${b.list.length}${a.kind === 'block' ? ` in section ${b.si + 1}` : ''}.`); } else announce(`It is already ${delta < 0 ? 'first' : 'last'}.`);
  }
  function duplicate() {
    const a = at();
    if (!a) return;
    apply((d) => (a.kind === 'section' ? ops.duplicateSection(d, S.selected) : ops.duplicateBlock(d, S.selected)), { then: (r) => r.id, say: `${word(a)[0].toUpperCase()}${word(a).slice(1)} duplicated.` });
  }
  function remove() {
    const a = at();
    if (!a) return;
    const name = ops.describe(S.doc, S.selected);
    const before = S.doc;
    const r = apply((d) => (a.kind === 'section' ? ops.removeSection(d, S.selected) : ops.removeBlock(d, S.selected)), { then: (res) => (a.kind === 'block' ? res.parent : null) });
    if (r) {
      announce(`${name} removed.`);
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
    if (to < 0 && back) { select(null); $b('[data-outline] button')?.focus(); return; }
    if (to >= list.length) { $b('[data-panel]').focus(); return; }
    select(list[Math.max(0, to)]);
  }
  async function addSectionDialog(index) {
    const id = await dialog({
      title: 'Add a section', submit: '', cancel: 'Cancel', wide: true, body: sectionChoices(),
      onOpen: (d, close) => d.addEventListener('click', (e) => { const b = e.target.closest('[data-tpl]'); if (b) close(b.dataset.tpl); }),
    });
    if (typeof id !== 'string') return;
    apply((d) => ops.addSection(d, index, id), { then: (r) => r.id, say: 'Section added.' });
  }
  const afterSelected = () => { const a = at(); return a ? a.section ? ops.locate(S.doc, a.section.id).si + 1 : S.doc.sections.length : S.doc.sections.length; };

  function handleKey(k, fromFrame) {
    if (!alive()) return;
    const name = k.key;
    const typing = !fromFrame && isEditing(document.activeElement);
    if (k.mod && (name === 'z' || name === 'Z' || name === 'y' || name === 'Y')) { if (typing) return false; undo(k.shift || name === 'y' || name === 'Y'); return true; }
    if (typing) return false;
    if (k.alt && (name === 'ArrowUp' || name === 'ArrowDown')) { move(name === 'ArrowUp' ? -1 : 1); return true; }
    if (k.mod && (name === 'd' || name === 'D')) { duplicate(); return true; }
    if (name === 'Delete' || (name === 'Backspace' && fromFrame)) { remove(); return true; }
    if (name === 'Escape') { parent(); return true; }
    if (name === 'Tab' && fromFrame) { tab(k.shift); return true; }
    return false;
  }
  document.addEventListener('keydown', (e) => {
    if (!alive() || !KEY_NAMES.has(e.key)) return;
    const mod = e.ctrlKey || e.metaKey;
    if (e.key === 'Tab' || (e.key === 'Backspace')) return;
    if (handleKey({ key: e.key, alt: e.altKey, mod, shift: e.shiftKey }, false)) e.preventDefault();
  }, { signal: off.signal });

  // ---------------------------------------------------------------- messages from the canvas (untrusted)
  window.addEventListener('message', (e) => {
    if (!alive() || e.source !== frame.contentWindow || e.origin !== 'null') return;
    const m = e.data;
    if (!m || typeof m !== 'object' || typeof m.type !== 'string') return;
    if (m.type === 'ready') { S.frameReady = true; drawFrame(); }
    else if (m.type === 'select') select(typeof m.id === 'string' && ops.locate(S.doc, m.id) ? m.id : null);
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

  const actions = {
    select: (b) => select(b.dataset.id),
    up: () => move(-1), down: () => move(1), dup: duplicate, del: remove,
    undo: () => undo(false), redo: () => undo(true),
    'add-section': () => addSectionDialog(afterSelected()),
    'add-section-end': () => addSectionDialog(S.doc.sections.length),
    'add-block': (b) => {
      const type = b.closest('.se-addrow').querySelector('[data-add-type]').value;
      const col = b.dataset.col != null ? Number(b.dataset.col) : null;
      apply((d) => ops.addBlock(d, b.dataset.container, type, { col }), { then: (r) => r.id, say: 'Block added.' });
    },
    'toggle-list': (b) => {
      const main = $b('.se-main');
      const shown = main.classList.toggle('no-rail') === false;
      b.setAttribute('aria-expanded', String(shown));
      try { storage?.setItem('mb-site-list', shown ? '1' : '0'); } catch { /* fine */ }
      layoutStage();
    },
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
      announce('Your earlier changes are back.');
    },
    discard: () => { saver.discardPending(); mount($b('[data-banner]'), ''); },
    preview: async () => {
      const w = window.open('', '_blank');
      try { await saver.flush(); } catch { /* the page is shown as last saved */ }
      if (w) { w.opener = null; w.location = previewPath(page); } else toast('Your browser blocked the new tab. Allow pop-ups for this site to use Preview.');
    },
  };
  el.addEventListener('click', (e) => {
    const b = e.target.closest('[data-act], [data-device]');
    if (!b) return;
    if (b.dataset.device) {
      S.device = b.dataset.device;
      S.autoPhone = false;
      $$('[data-device]', el).forEach((x) => { x.classList.toggle('on', x === b); x.setAttribute('aria-pressed', String(x === b)); });
      layoutStage();
      drawFrame(); // the same page and selection, drawn again at the new size
      return;
    }
    if (Object.hasOwn(actions, b.dataset.act)) actions[b.dataset.act](b);
  });
  $b('[data-page]').addEventListener('change', async (e) => { try { await saver.flush(); } catch { /* kept in this browser */ } go(`/website/edit/${e.target.value}`); });
  drawUndo();
  drawSave('saved');
}
