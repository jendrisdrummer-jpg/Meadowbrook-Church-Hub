// The Page settings drawer, General tab (R4): a native <dialog> pinned to the right (the md-panel pattern). Title, address
// (checked as you type), and where the page sits in the menu. The checks are pure functions here so they are tested without
// a browser; the server checks everything again (PATCH /site/pages/:id, and PUT /site/menu with the menu's `rev`).
import { get, patch, put, html, mount, icon, options, confirm, toast, fail, trapTab, $ } from '../lib.js';
import { slugProblem, LIMITS } from '../site/registry.js';
import { inMenu, addToMenu, removeFromMenu, place, LIMITS as MENU } from './menu-ops.js';

const cleanSlug = (v) => String(v ?? '').trim().toLowerCase().replace(/^\/+|\/+$/g, '');

// '' when the address is fine, otherwise a plain sentence. The home page keeps the front address.
export function addressProblem(slug, pages, page) {
  if (page.slug === '') return '';
  const s = cleanSlug(slug);
  if (s === '') return 'Only the home page uses the front address. Please type an address, like plan-your-visit.';
  const bad = slugProblem(s);
  if (bad) return bad;
  const other = pages.find((p) => p.id !== page.id && p.slug === s);
  if (other) return other.deleted ? 'A deleted page uses that address. Restore that page, or choose another address.' : 'Another page already uses that address. Please choose another.';
  return '';
}

export const folderOf = (items, id) => items.find((i) => i.type === 'folder' && i.children.includes(id)) || null;

// What to send, from what the person typed. { patch, menu, error }: `patch` is the page change (or null), `menu` the whole
// new menu (or null), `error` a plain sentence when something can't be done. Only what changed is sent.
export function settingsPlan({ page, pages, items }, f) {
  const title = String(f.title ?? '').trim();
  if (!title) return { error: 'A page needs a title.' };
  const body = {};
  if (title !== page.title) body.title = title;
  if (page.slug !== '') {
    const problem = addressProblem(f.slug, pages, page);
    if (problem) return { error: problem };
    if (cleanSlug(f.slug) !== page.slug) body.slug = cleanSlug(f.slug);
  }
  const label = String(f.label ?? '').trim();
  if (label !== (page.nav?.label || '')) body.nav = { label };
  let menu = null;
  if (page.slug !== '') {
    const was = inMenu(items, page.id);
    const wasFolder = folderOf(items, page.id)?.key || '';
    const names = Object.fromEntries(pages.map((p) => [p.id, p.title]));
    const want = f.inMenu === true;
    const folder = want ? String(f.folder || '') : '';
    if (want !== was || (want && folder !== wasFolder)) {
      let next = items;
      if (!want) next = removeFromMenu(items, page.id, names).items;
      else {
        if (!was) { const r = addToMenu(items, page.id, names); if (r.error) return { error: r.error }; next = r.items; }
        if (folder !== (folderOf(next, page.id)?.key || '')) {
          const target = folder ? next.find((i) => i.type === 'folder' && i.key === folder) : null;
          if (folder && !target) return { error: 'That folder wasn’t found. Close this and try again.' };
          const r = place(next, { type: 'page', id: page.id }, folder || null, folder ? target.children.length : next.length, names);
          if (r.error) return { error: r.error };
          next = r.items;
        }
      }
      menu = next;
    }
  }
  return { patch: Object.keys(body).length ? body : null, menu };
}

// Opens the drawer. Resolves with the saved page (the server's version) or null when nothing was saved.
export async function openSettings({ page, pages }) {
  let menu;
  try { menu = await get('/site/menu'); } catch (e) { fail(e); return null; }
  const folders = menu.items.filter((i) => i.type === 'folder');
  const isHome = page.slug === '';
  const nowIn = inMenu(menu.items, page.id);
  const nowFolder = folderOf(menu.items, page.id)?.key || '';
  return new Promise((resolve) => {
    const d = document.createElement('dialog');
    d.className = 'md-panel se-settings';
    d.setAttribute('aria-labelledby', 'se-set-title');
    mount(d, html`<form data-form novalidate>
      <div class="md-panel-head"><h2 id="se-set-title">Page settings</h2><button type="button" class="icon-btn" data-cancel aria-label="Close">${icon('x')}</button></div>
      <div class="md-panel-body">
        <div class="seg se-settabs" role="group" aria-label="Kinds of setting">
          <button type="button" class="on" aria-pressed="true">General</button>
          <button type="button" disabled title="Arrives in a later step">Search</button>
          <button type="button" disabled title="Arrives in a later step">Versions</button>
        </div>
        <label class="field">Page title<input type="text" name="title" maxlength="${LIMITS.title}" value="${page.title}" required autocomplete="off"></label>
        <div class="field"><label for="se-set-slug">Address</label>
          <input type="text" id="se-set-slug" name="slug" maxlength="${LIMITS.slug}" value="${isHome ? '/' : page.slug}" ${isHome ? 'disabled' : ''} autocapitalize="none" spellcheck="false" autocomplete="off" aria-describedby="se-set-addr">
          <span class="muted small" id="se-set-addr" data-addr aria-live="polite">${isHome ? 'The home page always uses the front address.' : ''}</span></div>
        <div class="se-setgroup">
          <label class="toggle-row"><span><b>Show this page in the menu</b></span><input type="checkbox" class="switch" role="switch" name="inMenu" ${nowIn || isHome ? 'checked' : ''} ${isHome ? 'disabled' : ''}></label>
          ${isHome ? html`<p class="muted small" style="margin:0">Home is always first in the menu.</p>` : ''}
          <label class="field">Name in the menu<input type="text" name="label" maxlength="${MENU.label}" value="${page.nav?.label || ''}" placeholder="${page.title}" autocomplete="off"><span class="muted small">Leave this empty to use the page title.</span></label>
          ${isHome ? '' : html`<label class="field">Folder<select name="folder" ${nowIn ? '' : 'disabled'}>${options([{ value: '', label: 'None, it sits in the main menu' }, ...folders.map((f) => ({ value: f.key, label: f.label }))], nowFolder)}</select></label>`}
        </div>
        <p class="se-set-err small" data-err role="alert" hidden></p>
      </div>
      <div class="md-panel-foot"><span class="grow"></span><button type="button" class="btn" data-cancel>Cancel</button><button type="submit" class="btn primary">Save</button></div>
    </form>`);
    document.body.append(d);
    const form = $('form', d);
    const err = $('[data-err]', d);
    const addr = $('[data-addr]', d);
    let dirty = false;
    let done = null;
    const values = () => ({ title: form.title.value, slug: form.slug?.value, label: form.label.value, inMenu: Boolean(form.inMenu?.checked), folder: form.folder?.value || '' });
    const showErr = (m) => { err.textContent = m; err.hidden = !m; };
    const live = () => {
      if (isHome) return;
      const s = cleanSlug(form.slug.value);
      const problem = addressProblem(form.slug.value, pages, page);
      form.slug.setAttribute('aria-invalid', String(Boolean(problem)));
      addr.textContent = problem || `This page will be at /${s}`;
      addr.classList.toggle('se-set-bad', Boolean(problem));
    };
    form.addEventListener('input', () => { dirty = true; showErr(''); live(); });
    form.addEventListener('change', (e) => {
      dirty = true;
      if (e.target.name === 'inMenu' && form.folder) form.folder.disabled = !form.inMenu.checked;
    });
    const finish = (v) => { done = v || done; d.close(); };
    const ask = async () => {
      if (!dirty) return finish(null);
      const discard = await confirm('Throw away your changes?', 'You changed something here and haven’t saved it.', 'Throw them away');
      if (discard) finish(null);
    };
    d.addEventListener('cancel', (e) => { e.preventDefault(); ask(); });
    d.addEventListener('click', (e) => { if (e.target.closest('[data-cancel]')) ask(); });
    d.addEventListener('close', () => { d.remove(); resolve(done); });
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const plan = settingsPlan({ page, pages, items: menu.items }, values());
      if (plan.error) { showErr(plan.error); return; }
      if (!plan.patch && !plan.menu) return finish(null);
      const btn = $('button[type=submit]', d);
      btn.disabled = true;
      let saved = null;
      try {
        // `from` is what this drawer loaded: the server refuses (409) if someone changed it since, instead of overwriting.
        if (plan.patch) saved = await patch(`/site/pages/${page.id}`, { ...plan.patch, from: { title: page.title, slug: page.slug, nav_label: page.nav?.label || '' } });
      } catch (x) {
        if (x.status === 409 && x.data?.current) {
          // Show the newer values, keep what was typed out of the way, and say so kindly.
          const c = x.data.current;
          page.title = c.title; page.slug = c.slug; page.nav = { ...(page.nav || {}), label: c.nav_label };
          form.title.value = c.title; if (form.slug && !isHome) form.slug.value = c.slug; form.label.value = c.nav_label;
          dirty = false; done = { ...page }; live();
          showErr(x.message);
        } else showErr(x.message || 'That couldn’t be saved.');
        btn.disabled = false;
        return;
      }
      if (plan.menu) {
        try { await put('/site/menu', { items: plan.menu, rev: menu.rev }); } catch (x) {
          // The page itself was saved; only the menu is left. Say which, and keep the drawer open.
          if (saved) dirty = false;
          showErr(`${saved ? 'The page was saved, but the menu wasn’t. ' : ''}${x.message || 'The menu couldn’t be saved.'}`);
          btn.disabled = false;
          if (saved) done = saved;
          try { menu = await get('/site/menu'); } catch { /* the next try will say */ }
          return;
        }
      }
      toast('Saved.');
      finish(saved || { ...page });
    });
    trapTab(d);
    d.showModal();
    live();
    form.title.focus();
  });
}
