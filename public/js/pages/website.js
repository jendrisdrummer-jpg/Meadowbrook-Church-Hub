// Website: the church's public website. This step lists its pages (starting from ready-made starter pages)
// and opens any page as a real web page. The page editor itself comes next; nothing here is public.
import { get, post, patch, del, html, mount, icon, dialog, confirm, formData, options, toast, fail, fmtUtcDate } from '../lib.js';
import { state, setTitle } from '../app.js';

const addressOf = (p) => (p.slug === '' ? 'Front page' : `/${p.slug}`);
const previewUrl = (p) => `/site-preview${p.slug === '' ? '/' : `/${p.slug}`}`;

export default async function website(el, editId) {
  if (editId) return (await import('../website/editor.js')).default(el, Number(editId));
  setTitle('Website', html`<button type="button" class="btn primary" data-add>${icon('plus')} Add a page</button>`);
  let pages, templates;
  try {
    [pages, templates] = await Promise.all([get('/site/pages'), get('/site/templates')]);
  } catch (e) {
    fail(e);
    return;
  }
  const live = pages.filter((p) => !p.deleted);
  const gone = pages.filter((p) => p.deleted);
  const reload = () => website(el);

  const row = (p) => html`<tr data-id="${p.id}">
    <td data-label="Page"><b>${p.title}</b><br><span class="muted small">${addressOf(p)}${p.campus ? ` · ${p.campus}` : ''}</span></td>
    <td data-label="Last saved" class="small muted">${p.draft_at ? fmtUtcDate(p.draft_at) : ''}</td>
    <td style="text-align:right;white-space:nowrap">
      <a class="btn small se-edit-link" href="#/website/${p.id}">${icon('edit')} Edit<span class="sr-only"> ${p.title}</span></a>
      <a class="btn small" href="${previewUrl(p)}" target="_blank" rel="noopener">${icon('globe')} Open<span class="sr-only"> ${p.title} in a new tab</span></a>
      <button type="button" class="btn small ghost" data-edit="${p.id}">Details<span class="sr-only"> for ${p.title}</span></button>
      ${p.slug === '' ? html`<span class="btn small ghost se-slot" aria-hidden="true">Delete</span>` : html`<button type="button" class="btn small ghost danger" data-delete="${p.id}">Delete<span class="sr-only"> ${p.title}</span></button>`}
    </td></tr>`;

  mount(el, html`
    <p class="muted" style="margin-top:-6px">This is where the church’s public website will be built. <span class="se-only-wide">Create starter pages, then press Edit to change a page: pick a section or a block, change its words and look in the panel, and watch the page change. Everything saves by itself.</span><span class="se-only-narrow">You can look at each page here with Open. To change a page, use a laptop or tablet.</span> Nothing is public yet: these pages can only be seen here, by people with the Edit the website switch.</p>
    ${live.length ? html`<div class="card table-scroll"><table class="list stack-sm"><thead><tr><th scope="col">Page</th><th scope="col">Last saved</th><th scope="col"><span class="sr-only">Actions</span></th></tr></thead>
        <tbody>${live.map(row)}</tbody></table></div>`
      : html`<div class="card stack" style="max-width:640px;margin:24px auto;text-align:center">
        <div aria-hidden="true">${icon('globe')}</div>
        <h2 style="margin:0">Start with some ready-made pages</h2>
        <p class="muted" style="margin:0">We’ll make a home page, plan your visit, times and locations, kids, about, contact, giving and more, with friendly wording you can change.
          Words in [square brackets] are for you to fill in. We never write what your church believes; that page waits for your words.</p>
        <div><button type="button" class="btn primary" data-starter>Create the starter pages</button></div>
      </div>`}
    ${gone.length ? html`<h2 class="small muted" style="margin:24px 0 8px">Deleted pages</h2><div class="card"><ul class="plain" style="margin:0;padding:0;list-style:none">${gone.map((p) => html`<li style="display:flex;gap:12px;align-items:center;justify-content:space-between;padding:6px 0"><span>${p.title} <span class="muted small">${addressOf(p)}</span></span>
      <button type="button" class="btn small" data-restore="${p.id}">Restore<span class="sr-only"> ${p.title}</span></button></li>`)}</ul></div>` : ''}`);

  const act = async (fn, msg) => { try { await fn(); if (msg) toast(msg); await reload(); } catch (e) { fail(e); } };
  const add = async () => {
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
        await post('/site/pages', body);
      },
    });
    if (ok) { toast('Page added.'); reload(); }
  };

  const details = async (p) => {
    const ok = await dialog({
      title: 'Page details', submit: 'Save',
      body: html`<div class="stack">
        <label>Title<input name="title" maxlength="120" required value="${p.title}"></label>
        <label>Address<input name="slug" maxlength="80" value="${p.slug}" ${p.slug === '' ? 'disabled' : ''} autocapitalize="none" spellcheck="false">
          <span class="muted small">${p.slug === '' ? 'The home page always uses the front address.' : 'Changing this changes the page’s web address.'}</span></label>
      </div>`,
      onSubmit: async (form) => {
        const b = formData(form);
        const body = { title: b.title };
        if (p.slug !== '' && b.slug !== p.slug) body.slug = b.slug;
        await patch(`/site/pages/${p.id}`, body);
      },
    });
    if (ok) { toast('Saved.'); reload(); }
  };

  const top = document.querySelector('[data-actions] [data-add]');
  if (top) top.onclick = add;
  el.onclick = async (e) => {
    const t = e.target.closest('button');
    if (!t) return;
    if (t.dataset.starter !== undefined) return act(async () => {
      const r = await post('/site/starter');
      toast(r.created.length ? `Made ${r.created.length} starter ${r.created.length === 1 ? 'page' : 'pages'}.` : 'Nothing new to make.');
    });
    const page = pages.find((p) => String(p.id) === (t.dataset.edit || t.dataset.delete || t.dataset.restore));
    if (!page) return;
    if (t.dataset.edit) return details(page);
    if (t.dataset.restore) return act(() => post(`/site/pages/${page.id}/restore`), 'Page restored.');
    if (t.dataset.delete && await confirm('Delete this page?', `“${page.title}” will be hidden from the site. You can bring it back from “Deleted pages”.`, 'Delete page')) {
      act(() => del(`/site/pages/${page.id}`), 'Page deleted.');
    }
  };
}
