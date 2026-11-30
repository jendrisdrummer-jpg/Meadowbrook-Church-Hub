// Website → Pages (R2): the site's pages as a tree. "In the menu" holds the pages guests see in the site menu, with
// folders that become dropdowns; "Not in the menu" holds the rest. Each row has a "…" menu; the selected page is
// drawn large beside the tree (the same sandboxed ?embed=1 frame as the Overview). Pages move by dragging the handle
// or with Move up / Move down (the handle's arrow keys, the "…" menu), and every move is said in a live region.
// The menu is saved by PUT /site/menu; page rows never change when a page moves, so addresses stay put.
import { get, post, put, patch, del, html, mount, icon, dialog, confirm, formData, options, toast, toastAction, fail, fmtUtcDate } from '../lib.js';
import { state, setTitle } from '../app.js';
import { fit } from './overview.js';
import * as M from './menu-ops.js';

const addressOf = (p) => (p.slug === '' ? 'Front page' : `/${p.slug}`);
const previewUrl = (p, embed) => `/site-preview${p.slug === '' ? '/' : `/${p.slug}`}${embed ? '?embed=1' : ''}`;
const SHOT = { w: 1280 };
let picked = null; // the selected page, kept while moving around the space
const closed = new Set(); // folders folded shut (this visit only)
const phone = () => matchMedia('(max-width: 699px)').matches;
const noPreview = () => matchMedia('(max-width: 1099px)').matches; // no large preview, so a tap opens the actions

export default async function pagesScreen(el) {
  setTitle('Website: Pages', html`<button type="button" class="btn primary" data-add>${icon('plus')} Add a page</button>`);
  let pages, menu;
  try {
    [pages, menu] = await Promise.all([get('/site/pages'), get('/site/menu')]);
  } catch (e) {
    fail(e);
    return;
  }
  const reload = () => pagesScreen(el);

  if (!pages.some((p) => !p.deleted)) {
    mount(el, html`<div class="card stack" style="max-width:640px;margin:24px auto;text-align:center">
      <div aria-hidden="true">${icon('globe')}</div>
      <h2 style="margin:0">Start with some ready-made pages</h2>
      <p class="muted" style="margin:0">We’ll make a home page, plan your visit, times and locations, kids, about, contact, giving and more, with friendly wording you can change.
        Words in [square brackets] are for you to fill in. We never write what your church believes; that page waits for your words.</p>
      <div><button type="button" class="btn primary" data-starter>Create the starter pages</button></div>
    </div>`);
    el.querySelector('[data-starter]').onclick = async () => {
      try {
        const r = await post('/site/starter');
        toast(r.created.length ? `Made ${r.created.length} starter ${r.created.length === 1 ? 'page' : 'pages'}.` : 'Nothing new to make.');
        reload();
      } catch (e) { fail(e); }
    };
    const top = document.querySelector('[data-actions] [data-add]');
    if (top) top.onclick = () => addPage(null, reload);
    return;
  }

  const live = () => pages.filter((p) => !p.deleted);
  const byId = (id) => pages.find((p) => p.id === id);
  const home = () => live().find((p) => p.slug === '');
  const names = () => Object.fromEntries(pages.map((p) => [p.id, p.title]));
  const anyPublished = () => live().some((p) => p.published);
  if (!live().some((p) => p.id === picked)) picked = (home() || live()[0]).id;
  let items = menu.items;
  let rev = menu.rev;
  let query = '';
  let focusRef = null;
  let saving = Promise.resolve();

  mount(el, html`<div class="pg">
    <div class="pg-tools">
      <label class="pg-search">${icon('search')}<span class="sr-only">Search pages</span><input type="search" data-q placeholder="Search pages" autocomplete="off" maxlength="80"></label>
    </div>
    <div class="pg-grid">
      <div class="card pg-list" data-tree></div>
      <aside class="pg-prev" data-prev aria-label="Preview of the selected page"></aside>
    </div>
    <p class="sr-only" id="pg-hint">To move a page, focus its handle and press the up or down arrow key, or use the More menu beside it.</p>
    <div class="sr-only" role="status" aria-live="polite" data-live></div>
  </div>`);
  const tree = el.querySelector('[data-tree]');
  const prev = el.querySelector('[data-prev]');
  const live$ = el.querySelector('[data-live]');
  const say = (msg) => { live$.textContent = ''; setTimeout(() => { live$.textContent = msg; }, 30); };

  // ---------------------------------------------------------------- the tree
  const pill = (p) => {
    if (!anyPublished()) return '';
    if (!p.published) return html`<span class="pill draft">Not published yet</span>`;
    return p.draft_at && p.published_at && p.draft_at > p.published_at ? html`<span class="pill warn">Changed since publish</span>` : html`<span class="pill good">Published</span>`;
  };
  const sub = (p) => `${addressOf(p)}${p.campus ? ` · ${p.campus}` : ''}`;
  const refKey = (r) => (r.type === 'folder' ? `f:${r.key}` : `p:${r.id}`);

  const pageRow = (p, { parent = '', index = -1, movable = false, nested = false } = {}) => {
    const rk = `p:${p.id}`;
    return html`<li class="pg-item${nested ? ' nested' : ''}" data-row data-ref="${rk}" data-kind="page" data-id="${p.id}" data-parent="${parent}" data-index="${index}" ${movable ? html`data-drop-row` : ''}>
      <div class="pg-row${p.id === picked ? ' on' : ''}">
        ${movable ? html`<button type="button" class="pg-grip" data-grip aria-describedby="pg-hint" aria-label="Move ${p.title}">${icon('grip')}</button>` : html`<span class="pg-grip slot" aria-hidden="true"></span>`}
        <button type="button" class="pg-main" data-select ${p.id === picked ? html`aria-current="true"` : ''}><span class="pg-title">${p.title}</span><span class="pg-sub">${sub(p)}</span></button>
        <span class="pg-pill">${pill(p)}</span>
        <span class="kebab"><button type="button" class="icon-btn" data-more aria-haspopup="menu" aria-expanded="false" aria-label="More for ${p.title}">${icon('dots')}</button></span>
      </div></li>`;
  };

  const folderRow = (f, index) => {
    const open = !closed.has(f.key);
    const kids = f.children.map(byId).filter(Boolean);
    return html`<li class="pg-item pg-folder" data-row data-ref="f:${f.key}" data-kind="folder" data-key="${f.key}" data-index="${index}">
      <div class="pg-row" data-drop-row data-folder-head>
        <button type="button" class="pg-grip" data-grip aria-describedby="pg-hint" aria-label="Move folder ${f.label}">${icon('grip')}</button>
        <button type="button" class="pg-main pg-fold" data-fold aria-expanded="${open}"><span class="pg-chev">${icon('chev')}</span><span class="pg-ficon">${icon('folder')}</span><span class="pg-title">${f.label}</span><span class="pg-sub">${kids.length === 1 ? '1 page' : `${kids.length} pages`}</span></button>
        <span class="pg-pill"></span>
        <span class="kebab"><button type="button" class="icon-btn" data-more aria-haspopup="menu" aria-expanded="false" aria-label="More for folder ${f.label}">${icon('dots')}</button></span>
      </div>
      ${open ? html`<ul class="pg-kids" role="list">${kids.length ? kids.map((p, i) => pageRow(p, { parent: f.key, index: i, movable: true, nested: true }))
        : html`<li class="pg-empty small muted" data-drop-row data-empty="${f.key}">Empty. Move pages here.</li>`}</ul>` : ''}
    </li>`;
  };

  const paint = () => {
    const q = query.trim().toLowerCase();
    const deleted = pages.filter((p) => p.deleted);
    const inMenu = new Set(M.flatIds(items));
    const outside = live().filter((p) => p.slug !== '' && !inMenu.has(p.id));
    let body;
    if (q) {
      const hits = live().filter((p) => p.title.toLowerCase().includes(q) || addressOf(p).toLowerCase().includes(q));
      body = hits.length ? html`<h2 class="pg-h">${hits.length === 1 ? '1 page' : `${hits.length} pages`}</h2><ul class="pg-ul" role="list">${hits.map((p) => pageRow(p))}</ul>`
        : html`<div class="pg-none"><p style="margin:0">No page called that.</p><button type="button" class="btn small" data-add-from-search>${icon('plus')} Add one</button></div>`;
    } else {
      const h = home();
      body = html`<div class="pg-head"><h2 class="pg-h">In the menu</h2><button type="button" class="btn small ghost" data-add-folder ${items.length >= M.LIMITS.top ? html`aria-disabled="true"` : ''}>${icon('plus')} Add a folder</button></div>
        ${items.length >= M.LIMITS.top ? html`<p class="muted small pg-note" style="margin-top:0">The menu is full. Hide a page to add a folder.</p>` : ''}
        <ul class="pg-ul" role="list">${h ? pageRow(h) : ''}${items.map((it, i) => (it.type === 'folder' ? folderRow(it, i) : pageRow(byId(it.id), { index: i, movable: true })))}</ul>
        <h2 class="pg-h">Not in the menu</h2>
        ${outside.length ? html`<ul class="pg-ul" role="list">${outside.map((p) => pageRow(p))}</ul>` : html`<p class="muted small pg-note">Every page is in the menu.</p>`}
        ${deleted.length ? html`<details class="pg-del"><summary><span class="pg-chev">${icon('chev')}</span> Deleted pages (${deleted.length})</summary><ul class="pg-ul" role="list">${deleted.map((p) => html`<li class="pg-row pg-gone"><span class="pg-grip slot" aria-hidden="true"></span><span class="pg-main"><span class="pg-title">${p.title}</span><span class="pg-sub">${addressOf(p)}</span></span><span class="pg-pill"></span>
          <button type="button" class="btn small" data-restore="${p.id}">Restore<span class="sr-only"> ${p.title}</span></button></li>`)}</ul></details>` : ''}`;
    }
    mount(tree, body);
    if (focusRef) {
      const li = tree.querySelector(`[data-ref="${focusRef}"]`);
      (li?.querySelector(':scope > .pg-row [data-more]') || li?.querySelector('[data-more]') || tree.querySelector('[data-select]'))?.focus();
      focusRef = null;
    }
  };

  // ---------------------------------------------------------------- the large preview (laptop and wider)
  const paintPreview = () => {
    const p = byId(picked);
    if (!p) return;
    const head = html`<div class="pg-prev-head"><div class="pg-prev-name"><h2 style="margin:0">${p.title}</h2><p class="muted small" style="margin:2px 0 0">${sub(p)}${p.draft_at ? ` · saved ${fmtUtcDate(p.draft_at)}` : ''}</p></div>
      <a class="btn primary se-edit-link" href="#/website/edit/${p.id}">${icon('edit')} <span class="se-only-wide">Edit this page</span><span class="se-only-narrow">Edit text</span><span class="sr-only">: ${p.title}</span></a></div>`;
    const shot = prev.querySelector('[data-shot]');
    if (!shot) {
      // Tall enough to use the screen: the frame's height follows the window, between 0.6 and 1.3 times its width.
      const w = prev.clientWidth || 600;
      const h = Math.round(SHOT.w * Math.min(1.3, Math.max(0.6, (innerHeight - 200) / w)));
      mount(prev, html`<div data-prev-head></div>
        <div class="site-shot plain" data-shot data-w="${SHOT.w}" data-h="${h}">
          <!-- Never add allow-same-origin together with allow-scripts: the page could lift its own sandbox. -->
          <iframe class="site-shot-frame" src="${previewUrl(p, true)}" sandbox="" inert tabindex="-1" loading="lazy" style="width:${SHOT.w}px;height:${h}px" title="${p.title} (a picture, not clickable)"></iframe></div>`);
      fit(prev);
    } else {
      const f = shot.querySelector('iframe');
      const want = previewUrl(p, true);
      if (f.getAttribute('src') !== want) { f.setAttribute('src', want); f.title = `${p.title} (a picture, not clickable)`; }
    }
    mount(prev.querySelector('[data-prev-head]'), head);
  };

  // ---------------------------------------------------------------- saving the menu
  const save = (next, said) => {
    items = next;
    paint();
    if (said) say(said);
    return persist();
  };
  // One save at a time, each with the version it last read; a 409 means a colleague changed the menu, so we reload theirs.
  const persist = () => {
    saving = saving.then(() => put('/site/menu', { items, rev })).then((r) => { items = r.items; rev = r.rev; }).catch((e) => { toast(e.message || String(e), 'bad'); return reload(); });
    return saving;
  };
  const apply = (result, ref) => {
    if (result.error) { toast(result.error); say(result.error); return false; }
    focusRef = ref;
    save(result.items, result.said);
    return true;
  };
  const folderRef = (key) => ({ type: 'folder', key });
  const pageRef = (id) => ({ type: 'page', id });
  const folderOfPage = (id) => items.find((i) => i.type === 'folder' && i.children.includes(id)) || null;

  // ---------------------------------------------------------------- the "…" menu (a pop-up on a laptop, a sheet on a phone)
  const actionsForPage = (p) => {
    const isHome = p.slug === '';
    const inM = M.inMenu(items, p.id);
    const f = folderOfPage(p.id);
    const list = [];
    list.push({ key: 'edit', label: phone() ? 'Edit text' : 'Edit', icon: 'edit', href: `#/website/edit/${p.id}` });
    list.push({ key: 'preview', label: 'Preview', icon: 'globe', href: previewUrl(p), blank: true });
    list.push({ key: 'settings', label: 'Page settings', icon: 'settings' });
    list.push({ key: 'dup', label: 'Duplicate', icon: 'copy', disabled: isHome, why: 'The home page can’t be copied.' });
    if (!isHome) {
      list.push({ key: inM ? 'hide' : 'show', label: inM ? 'Hide from the menu' : 'Show in the menu', icon: inM ? 'eyeoff' : 'eye' });
      if (inM) {
        list.push({ key: 'up', label: 'Move up', icon: 'up' }, { key: 'down', label: 'Move down', icon: 'down' });
        if (f) list.push({ key: 'out', label: 'Move out of the folder', icon: 'back' });
        const others = items.filter((i) => i.type === 'folder' && (!f || i.key !== f.key));
        if (others.length === 1) list.push({ key: `into:${others[0].key}`, label: `Move into “${others[0].label}”`, icon: 'folder' });
        else if (others.length > 1) list.push({ key: 'choose', label: 'Move to a folder…', icon: 'folder' });
      }
      list.push({ key: 'del', label: 'Delete', icon: 'trash', danger: true });
    }
    return list;
  };
  const actionsForFolder = () => [
    { key: 'rename', label: 'Rename folder', icon: 'edit' },
    { key: 'up', label: 'Move up', icon: 'up' },
    { key: 'down', label: 'Move down', icon: 'down' },
    { key: 'del', label: 'Delete folder', icon: 'trash', danger: true },
  ];

  let openMenu = null;
  const closeMenu = (refocus = false) => {
    if (!openMenu) return;
    const { pop, btn } = openMenu;
    pop.remove();
    btn.setAttribute('aria-expanded', 'false');
    openMenu = null;
    if (refocus) btn.focus();
  };
  const outside = (e) => {
    if (!el.isConnected) return document.removeEventListener('click', outside);
    if (openMenu && !openMenu.pop.contains(e.target) && !openMenu.btn.contains(e.target)) closeMenu();
  };
  document.addEventListener('click', outside);

  const entry = (a) => (a.href
    ? html`<a role="menuitem" class="${a.danger ? 'danger' : ''}" href="${a.href}" ${a.blank ? html`target="_blank" rel="noopener"` : ''} data-act="${a.key}">${icon(a.icon)} ${a.label}${a.blank ? html`<span class="sr-only"> (opens in a new tab)</span>` : ''}</a>`
    : html`<button type="button" role="menuitem" class="${a.danger ? 'danger' : ''}" data-act="${a.key}" ${a.disabled ? html`disabled title="${a.why}"` : ''}>${icon(a.icon)} ${a.label}</button>`);

  const openActions = (li, btn) => {
    closeMenu();
    const isFolder = li.dataset.kind === 'folder';
    const p = isFolder ? null : byId(Number(li.dataset.id));
    const list = isFolder ? actionsForFolder() : actionsForPage(p);
    const title = isFolder ? (items.find((i) => i.key === li.dataset.key)?.label || 'Folder') : p.title;
    const onPick = (act) => runAction(act, li, p);
    if (phone()) {
      const d = document.createElement('dialog');
      d.className = 'sheet';
      d.setAttribute('aria-labelledby', 'pg-sheet-t');
      mount(d, html`<div class="sheet-body"><div class="sheet-head"><h2 id="pg-sheet-t">${title}</h2><button type="button" class="icon-btn" data-close aria-label="Close">${icon('x')}</button></div>
        <div class="pg-sheet-list" role="menu">${list.map(entry)}</div></div>`);
      document.body.append(d);
      d.addEventListener('close', () => { d.remove(); btn.focus(); });
      d.addEventListener('click', (e) => {
        const t = e.target.closest('[data-act],[data-close]');
        if (!t) return;
        const act = t.dataset.act;
        d.close();
        if (act && !t.getAttribute('href')) onPick(act);
      });
      d.showModal();
      return;
    }
    const pop = document.createElement('div');
    pop.className = 'kebab-menu pg-menu';
    pop.setAttribute('role', 'menu');
    mount(pop, html`${list.map(entry)}`);
    btn.parentElement.append(pop);
    // Near the bottom of the screen, open upward when there is more room above.
    const b = pop.getBoundingClientRect();
    if (b.bottom > innerHeight - 8 && btn.getBoundingClientRect().top > b.height + 16) pop.classList.add('up');
    btn.setAttribute('aria-expanded', 'true');
    openMenu = { pop, btn };
    const first = pop.querySelector('[role=menuitem]:not([disabled])');
    first?.focus();
    pop.addEventListener('click', (e) => {
      const t = e.target.closest('[data-act]');
      if (!t || t.disabled) return;
      const act = t.dataset.act;
      closeMenu(!t.getAttribute('href'));
      if (!t.getAttribute('href')) onPick(act);
    });
    pop.addEventListener('keydown', (e) => {
      const its = [...pop.querySelectorAll('[role=menuitem]:not([disabled])')];
      const at = its.indexOf(document.activeElement);
      if (e.key === 'ArrowDown') { e.preventDefault(); its[(at + 1) % its.length]?.focus(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); its[(at - 1 + its.length) % its.length]?.focus(); }
      else if (e.key === 'Home') { e.preventDefault(); its[0]?.focus(); }
      else if (e.key === 'End') { e.preventDefault(); its[its.length - 1]?.focus(); }
      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeMenu(true); }
      else if (e.key === 'Tab') closeMenu();
    });
  };

  // ---------------------------------------------------------------- what each action does
  async function runAction(act, li, p) {
    const refOf = li.dataset.ref;
    if (li.dataset.kind === 'folder') {
      const key = li.dataset.key;
      if (act === 'up' || act === 'down') return apply(M.moveBy(items, folderRef(key), act === 'up' ? -1 : 1), refOf);
      if (act === 'rename') {
        const f = items.find((i) => i.key === key);
        const ok = await dialog({ title: 'Rename folder', submit: 'Save', body: html`<label>Folder name<input name="label" maxlength="${M.LIMITS.label}" required value="${f.label}" autocomplete="off"></label>`,
          onSubmit: (form) => { const r = M.renameFolder(items, key, formData(form).label); if (r.error) { toast(r.error); return false; } focusRef = refOf; save(r.items, r.said); return true; } });
        if (!ok) tree.querySelector(`[data-ref="${refOf}"] [data-more]`)?.focus();
        return;
      }
      if (act === 'del') {
        const f = items.find((i) => i.key === key);
        if (await confirm('Delete this folder?', `“${f.label}” will go from the menu. ${f.children.length ? 'Its pages stay on your site, just not in the menu.' : ''}`, 'Delete folder')) { const r = M.removeFolder(items, key); save(r.items, r.said); }
        return;
      }
      return;
    }
    if (act === 'settings') return details(p);
    if (act === 'dup') return act2(async () => { const r = await post(`/site/pages/${p.id}/duplicate`); picked = r.id; toast('Copy made. It is under “Not in the menu”.'); }, true);
    if (act === 'show') return apply(M.addToMenu(items, p.id, names()), refOf);
    if (act === 'hide') return apply(M.removeFromMenu(items, p.id, names()), refOf);
    if (act === 'up' || act === 'down') return apply(M.moveBy(items, pageRef(p.id), act === 'up' ? -1 : 1, names()), refOf);
    if (act === 'out') {
      const f = folderOfPage(p.id);
      const at = items.indexOf(f) + 1;
      return apply(M.place(items, pageRef(p.id), null, at, names()), refOf);
    }
    if (act === 'choose') {
      const f = folderOfPage(p.id);
      const others = items.filter((i) => i.type === 'folder' && (!f || i.key !== f.key));
      let pick = others[0].key;
      const ok = await dialog({ title: 'Move to a folder', submit: 'Move',
        body: html`<fieldset class="stack" style="border:0;padding:0;margin:0"><legend class="sr-only">Folder</legend>${others.map((g, i) => html`<label class="pg-radio"><input type="radio" name="folder" value="${g.key}" ${i === 0 ? 'checked' : ''}> ${g.label}</label>`)}</fieldset>`,
        onSubmit: (form) => { pick = formData(form).folder || pick; return true; } });
      if (!ok) { tree.querySelector(`[data-ref="${refOf}"] [data-more]`)?.focus(); return; }
      const g = items.find((i) => i.key === pick);
      return apply(M.place(items, pageRef(p.id), g.key, g.children.length, names()), refOf);
    }
    if (act.startsWith('into:')) {
      const f = items.find((i) => i.key === act.slice(5));
      return apply(M.place(items, pageRef(p.id), f.key, f.children.length, names()), refOf);
    }
    if (act === 'del') {
      if (!(await confirm('Delete this page?', `“${p.title}” will be hidden from the site. You can bring it back with Restore, under “Deleted pages”.`, 'Delete page'))) return;
      try {
        await del(`/site/pages/${p.id}`);
      } catch (e) { return fail(e); }
      if (picked === p.id) picked = (home() || {}).id;
      await refresh();
      toastAction('Page deleted.', 'Undo', async () => {
        try { await post(`/site/pages/${p.id}/restore`); await refresh(); toast('Page restored. It is under “Not in the menu”.'); } catch (e) { fail(e); }
      }, 8000);
    }
  }

  // Re-reads pages and the menu without redrawing the preview frame.
  async function refresh(focus = null) {
    try { [pages, menu] = await Promise.all([get('/site/pages'), get('/site/menu')]); } catch (e) { return fail(e); }
    items = menu.items;
    rev = menu.rev;
    if (!live().some((p) => p.id === picked)) picked = (home() || live()[0] || {}).id;
    focusRef = focus;
    paint();
    paintPreview();
  }
  async function act2(fn, focusNew = false) {
    try { await fn(); await refresh(focusNew ? `p:${picked}` : null); } catch (e) { fail(e); }
  }

  const details = async (p) => {
    const ok = await dialog({
      title: 'Page settings', submit: 'Save',
      body: html`<div class="stack">
        <label>Title<input name="title" maxlength="120" required value="${p.title}"></label>
        <label>Name in the menu<input name="label" maxlength="40" value="${p.nav?.label || ''}" placeholder="${p.title}" autocomplete="off"><span class="muted small">Leave this empty to use the page title.</span></label>
        <label>Address<input name="slug" maxlength="80" value="${p.slug}" ${p.slug === '' ? 'disabled' : ''} autocapitalize="none" spellcheck="false">
          <span class="muted small">${p.slug === '' ? 'The home page always uses the front address.' : 'Changing this changes the page’s web address.'}</span></label>
      </div>`,
      onSubmit: async (form) => {
        const b = formData(form);
        const body = { title: b.title };
        if (p.slug !== '' && b.slug !== p.slug) body.slug = b.slug;
        if ((b.label || '') !== (p.nav?.label || '')) body.nav = { label: b.label };
        await patch(`/site/pages/${p.id}`, body);
      },
    });
    if (ok) { toast('Saved.'); await refresh(`p:${p.id}`); } else tree.querySelector(`[data-ref="p:${p.id}"] [data-more]`)?.focus();
  };

  // ---------------------------------------------------------------- clicks, keys, search
  tree.addEventListener('click', async (e) => {
    const t = e.target.closest('button');
    if (!t || !tree.contains(t)) return;
    const li = t.closest('[data-row]');
    if (t.dataset.more !== undefined) return openActions(li, t);
    if (t.dataset.select !== undefined) {
      const id = Number(li.dataset.id);
      if (noPreview()) return openActions(li, li.querySelector('[data-more]'));
      picked = id;
      tree.querySelectorAll('.pg-row.on').forEach((r) => { r.classList.remove('on'); r.querySelector('[aria-current]')?.removeAttribute('aria-current'); });
      li.querySelector(':scope > .pg-row').classList.add('on');
      t.setAttribute('aria-current', 'true');
      return paintPreview();
    }
    if (t.dataset.fold !== undefined) {
      const key = li.dataset.key;
      if (closed.has(key)) closed.delete(key); else closed.add(key);
      focusRef = null;
      paint();
      tree.querySelector(`[data-ref="f:${key}"] [data-fold]`)?.focus();
      return;
    }
    if (t.dataset.addFolder !== undefined) {
      if (t.getAttribute('aria-disabled') === 'true') { say('The menu is full. Hide a page to add a folder.'); return; }
      const ok = await dialog({ title: 'Add a folder', submit: 'Add folder', body: html`<label>Folder name<input name="label" maxlength="${M.LIMITS.label}" required autocomplete="off" placeholder="For example: About us"></label>
        <p class="muted small" style="margin:8px 0 0">A folder groups pages under one heading in the site menu.</p>`,
        onSubmit: (form) => { const r = M.addFolder(items, formData(form).label); if (r.error) { toast(r.error); return false; } focusRef = `f:${r.key}`; save(r.items, r.said); return true; } });
      if (!ok) tree.querySelector('[data-add-folder]')?.focus();
      return;
    }
    if (t.dataset.addFromSearch !== undefined) return addPage(null, refresh);
    if (t.dataset.restore) return act2(async () => { await post(`/site/pages/${t.dataset.restore}/restore`); toast('Page restored. It is under “Not in the menu”.'); });
  });

  // The handle: arrow keys move by one, like Move up and Move down.
  tree.addEventListener('keydown', (e) => {
    const g = e.target.closest('[data-grip]');
    if (!g || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
    e.preventDefault();
    const li = g.closest('[data-row]');
    const ref = li.dataset.kind === 'folder' ? folderRef(li.dataset.key) : pageRef(Number(li.dataset.id));
    const r = M.moveBy(items, ref, e.key === 'ArrowUp' ? -1 : 1, names());
    if (r.error) { say(r.error); return; }
    items = r.items;
    paint();
    tree.querySelector(`[data-ref="${refKey(ref)}"] [data-grip]`)?.focus();
    say(r.said);
    persist();
  });

  // Dragging by the handle (a mouse, a finger or a pen).
  let drag = null;
  const hit = (y, ref) => {
    const rows = [...tree.querySelectorAll('[data-drop-row]')];
    let best = null;
    for (const r of rows) {
      const li = r.closest('[data-row]');
      if (ref.type === 'page' && li?.dataset.id === String(ref.id)) continue;
      if (ref.type === 'folder' && li?.dataset.key === ref.key) continue;
      const b = r.getBoundingClientRect();
      if (y < b.top || y > b.bottom) continue;
      const frac = (y - b.top) / (b.height || 1);
      const kind = r.dataset.empty ? 'empty' : r.hasAttribute('data-folder-head') ? 'folder' : 'page';
      if (kind === 'empty') { if (ref.type === 'folder') return null; best = { row: r, mode: 'into', parent: r.dataset.empty, index: 0 }; break; }
      if (kind === 'folder') {
        const idx = Number(li.dataset.index);
        if (ref.type === 'folder') best = { row: r, mode: frac < 0.5 ? 'before' : 'after', parent: null, index: frac < 0.5 ? idx : idx + 1 };
        else best = frac < 0.3 ? { row: r, mode: 'before', parent: null, index: idx } : { row: r, mode: 'into', parent: li.dataset.key, index: 0 };
        break;
      }
      const idx = Number(li.dataset.index);
      const parent = li.dataset.parent || null;
      if (ref.type === 'folder') {
        if (!parent) best = { row: r, mode: frac < 0.5 ? 'before' : 'after', parent: null, index: frac < 0.5 ? idx : idx + 1 };
        else { const fi = Number(tree.querySelector(`[data-ref="f:${parent}"]`).dataset.index); best = { row: r, mode: 'before', parent: null, index: fi }; }
      } else best = { row: r, mode: frac < 0.5 ? 'before' : 'after', parent, index: frac < 0.5 ? idx : idx + 1 };
      break;
    }
    return best;
  };
  const clearDrop = () => tree.querySelectorAll('.drop-before, .drop-after, .drop-into').forEach((x) => x.classList.remove('drop-before', 'drop-after', 'drop-into'));
  tree.addEventListener('pointerdown', (e) => {
    const g = e.target.closest('[data-grip]');
    if (!g || e.button !== 0 || phone()) return;
    const li = g.closest('[data-row]');
    const ref = li.dataset.kind === 'folder' ? folderRef(li.dataset.key) : pageRef(Number(li.dataset.id));
    drag = { ref, li, g, x: e.clientX, y: e.clientY, moved: false, target: null, id: e.pointerId };
    g.setPointerCapture(e.pointerId);
  });
  tree.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    if (!drag.moved && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 5) return;
    drag.moved = true;
    drag.li.classList.add('dragging');
    tree.classList.add('is-dragging');
    clearDrop();
    drag.target = hit(e.clientY, drag.ref);
    if (drag.target) drag.target.row.classList.add(`drop-${drag.target.mode}`);
  });
  const endDrag = (e, cancel) => {
    if (!drag || e.pointerId !== drag.id) return;
    const d = drag;
    drag = null;
    clearDrop();
    d.li.classList.remove('dragging');
    tree.classList.remove('is-dragging');
    if (!d.moved || cancel || !d.target) return;
    const r = M.place(items, d.ref, d.target.parent, d.target.index, names());
    if (r.error) { toast(r.error); say(r.error); return; }
    focusRef = null;
    save(r.items, r.said).then(() => tree.querySelector(`[data-ref="${refKey(d.ref)}"] [data-grip]`)?.focus());
  };
  tree.addEventListener('pointerup', (e) => endDrag(e, false));
  tree.addEventListener('pointercancel', (e) => endDrag(e, true));
  tree.addEventListener('keydown', (e) => { if (e.key === 'Escape' && drag) { drag.moved = false; } });

  el.querySelector('[data-q]').addEventListener('input', (e) => { query = e.target.value; paint(); });
  const top = document.querySelector('[data-actions] [data-add]');
  if (top) top.onclick = () => addPage(pages, async (id) => { if (id) picked = id; await refresh(id ? `p:${id}` : null); });

  paint();
  paintPreview();
}

// "Add a page": a starter to begin from, a title and (if wanted) an address.
async function addPage(_pages, done) {
  let templates;
  try { templates = await get('/site/templates'); } catch (e) { return fail(e); }
  let newId = null;
  const ok = await dialog({
    title: 'Add a page', submit: 'Add page',
    body: html`<div class="stack">
      <label>Start from<select name="template">${options(templates.map((t) => ({ value: t.id, label: t.title })), 'blank')}</select></label>
      <p class="muted small" data-blurb style="margin:0"></p>
      <label>Title<input name="title" maxlength="120" autocomplete="off" placeholder="For example: Youth"></label>
      <label data-campus-row class="hidden">Campus<select name="campus_id">${options(state.campuses.filter((c) => c.active).map((c) => ({ value: c.id, label: c.name })), '', { blank: 'Choose a campus' })}</select></label>
      <label>Address<input name="slug" maxlength="80" autocomplete="off" placeholder="Made from the title if you leave it blank" inputmode="url" autocapitalize="none" spellcheck="false">
        <span class="muted small">Letters, numbers and dashes, like “youth” or “locations/north”.</span></label>
    </div>`,
    onOpen: (d) => {
      const sync = () => {
        const t = templates.find((x) => x.id === d.querySelector('[name=template]').value);
        d.querySelector('[data-blurb]').textContent = t?.blurb || '';
        d.querySelector('[data-campus-row]').classList.toggle('hidden', !t?.campus);
      };
      d.querySelector('[name=template]').addEventListener('change', sync);
      sync();
    },
    onSubmit: async (form) => {
      const b = formData(form);
      const body = { template: b.template };
      if (b.title.trim()) body.title = b.title.trim();
      if (b.slug.trim()) body.slug = b.slug.trim();
      if (b.campus_id) body.campus_id = Number(b.campus_id);
      newId = (await post('/site/pages', body)).id;
    },
  });
  if (ok) { toast('Page added. It isn’t in the menu yet.'); done(newId); }
}
