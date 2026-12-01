// The "Edit text" route (R3, rework 3.11): below 700 px (a phone, or a laptop zoomed to 200%) there is no page
// builder. This is the page's outline as a full-screen list of everything that has words; tap one to change its words
// in a form. It is the way in for phones and for people zoomed in on a keyboard. Same draft save (with `rev`) as the
// full editor, and the same one gate on the server (cleanDoc).
import { get, put, html, mount, icon, dialog, toast, fail, options, raw, $ } from '../lib.js';
import { setTitle, go, state } from '../app.js';
import { cleanDoc, FIELDS, has, sectionName } from '../site/registry.js';
import { richToText, textToRich } from '../site/richtext.js';
import { textItems } from './text-items.js';
import { richHelp } from './panel.js';
import { closeTarget, forgetOrigin } from './shell.js';
import * as ops from '../site/ops.js';
import { createSaver } from './saver.js';

const storage = (() => { try { return window.localStorage; } catch { return null; } })();
const sameDoc = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const tidy = (doc) => cleanDoc(doc, { keepAssetNames: true }).doc;
const meta = (type, name) => (has(FIELDS, type) && has(FIELDS[type], name) ? FIELDS[type][name] : { label: name });

export default async function editText(el, pageId) {
  setTitle('Edit text');
  document.body.classList.add('site-editing');
  mount(el, html`<div class="site-ed se-loading" role="status">Opening the page…</div>`);
  let page;
  let pages;
  try {
    [page, pages] = await Promise.all([get(`/site/pages/${pageId}`), get('/site/pages')]);
  } catch (e) { document.body.classList.remove('site-editing'); mount(el, ''); fail(e); return; }
  if (!location.hash.startsWith('#/website/edit/')) { document.body.classList.remove('site-editing'); return; }
  if (page.deleted) { document.body.classList.remove('site-editing'); mount(el, html`<div class="alert bad">That page was deleted. Restore it from the pages list to edit it.</div>`); return; }

  const off = new AbortController();
  const alive = () => { if (!el.isConnected) { off.abort(); return false; } return true; };
  if (!alive()) return;
  setTitle(`Edit text: ${page.title}`);
  const S = { doc: tidy(page.draft), view: 'list', id: null, problems: new Set() };
  const back = closeTarget(state.prevPath);

  const saver = createSaver({
    pageId: page.id, userId: state.me?.id ?? 'x', rev: page.draft_rev, storage,
    send: (doc, rev) => put(`/site/pages/${page.id}/draft`, { doc, rev }),
    onState: (st, info) => drawSave(st, info),
    onSaved: ({ doc, problems, newer }) => {
      for (const p of problems) if (!S.problems.has(p)) { S.problems.add(p); toast(p); }
      // Show exactly what the server kept, unless more edits arrived meanwhile or a form is being typed in.
      if (!newer && !sameDoc(doc, S.doc)) { S.doc = doc; if (S.view === 'list') drawBody(); }
    },
  });
  function drawSave(st, info = {}) {
    if (!alive()) return;
    const words = { saved: ['Saved', 'good', 'check'], waiting: ['Saving…', '', 'clock'], saving: ['Saving…', '', 'clock'], retrying: ['Not saved. Trying again…', 'warn', 'alert'], conflict: ['Not saved', 'bad', 'alert'], rejected: ['Not saved', 'bad', 'alert'] }[st];
    const pill = $('[data-save]', el);
    mount(pill, html`${icon(words[2], 'ic small-ic')}<span>${words[0]}</span>`);
    pill.className = `se-save ${words[1]}`;
    const banner = $('[data-banner]', el);
    if (st === 'conflict') mount(banner, html`<div class="alert bad se-alert" role="alert"><span>Someone else changed this page. Reload to see their changes; yours are kept on this phone.</span> <button type="button" class="btn small" data-act="reload">Reload the page</button></div>`);
    else if (st === 'rejected') mount(banner, html`<div class="alert bad se-alert" role="alert"><span>${info.message || 'This page couldn’t be saved.'}</span> <button type="button" class="btn small" data-act="retry">Try again</button></div>`);
    else if (!banner.querySelector('[data-restore]')) mount(banner, '');
  }
  window.addEventListener('beforeunload', (e) => { if (alive() && (saver.unsaved || saver.state === 'saving')) { e.preventDefault(); e.returnValue = ''; } }, { signal: off.signal });
  window.addEventListener('hashchange', () => { if (alive() && !location.hash.startsWith(`#/website/edit/${page.id}`)) saver.flush(); }, { signal: off.signal });

  mount(el, html`<div class="site-ed se-text" data-ed>
    <header class="set-bar">
      <button type="button" class="icon-btn se-close" data-act="close" aria-label="Close and go back" title="Close">${icon('x')}</button>
      <h1 class="set-title" data-title tabindex="-1">Edit text</h1>
      <span class="se-save" data-save></span>
    </header>
    <div data-banner></div>
    <div class="set-body" data-body></div>
    <div class="sr-only" aria-live="polite" data-live></div>
  </div>`);

  const items = () => textItems(S.doc);
  function drawList() {
    const list = items();
    const bySec = new Map();
    for (const it of list) { if (!bySec.has(it.si)) bySec.set(it.si, []); bySec.get(it.si).push(it); }
    mount($('[data-body]', el), html`
      <label class="field sched-pick set-page"><span>Page</span><span class="pick"><select data-page>${options(pages.filter((p) => !p.deleted).map((p) => ({ value: p.id, label: p.title })), page.id)}</select>${icon('down')}</span></label>
      <p class="muted small set-note">Building pages works best on a laptop or tablet. Here you can change the words. To add photos or publish, close this screen.</p>
      ${list.length ? [...bySec].map(([si, rows]) => html`<section class="set-sec" aria-labelledby="set-s${si}"><h2 class="set-sh" id="set-s${si}">${si + 1}. ${sectionName(S.doc.sections[si], si)}</h2>
        <ul class="set-list" role="list">${rows.map((it) => html`<li><button type="button" class="set-row" data-act="open" data-id="${it.id}"><span class="set-kind">${it.label}</span><span class="set-words">${it.excerpt || html`<span class="muted">Nothing written yet</span>`}</span>${icon('forward')}</button></li>`)}</ul></section>`)
        : html`<div class="set-empty"><p><b>There are no words to change on this page yet.</b></p><p class="muted small">Open the page on a laptop or tablet to add sections.</p></div>`}`);
  }
  function drawForm() {
    const it = items().find((x) => x.id === S.id);
    if (!it) { S.view = 'list'; drawBody(); return; }
    const b = ops.locate(S.doc, it.id).block;
    mount($('[data-body]', el), html`<div class="set-form">
      <button type="button" class="btn ghost set-back" data-act="list">${icon('back')} All text</button>
      <h2 class="set-fh" tabindex="-1" data-heading>${it.label}</h2>
      ${it.fields.map((f) => {
        const m = meta(it.type, f.name);
        const hid = `set-h-${f.name}`;
        const help = m.hint ? html`<div class="field-help" id="${hid}">${f.kind.k === 'rich' ? richHelp(m.hint) : html`<span class="muted small">${m.hint}</span>`}</div>` : '';
        const d = m.hint ? raw(`aria-describedby="${hid}"`) : '';
        return f.kind.k === 'rich'
          ? html`<div class="field"><label for="set-f-${f.name}">${m.label}</label><textarea id="set-f-${f.name}" data-f="${f.name}" rows="10" spellcheck="true" ${d}>${richToText(b.props[f.name])}</textarea>${help}</div>`
          : html`<div class="field"><label for="set-f-${f.name}">${m.label}</label><input id="set-f-${f.name}" type="text" data-f="${f.name}" maxlength="${f.kind.max}" value="${b.props[f.name] ?? ''}" autocomplete="off" ${d}>${help}</div>`;
      })}
      <div><button type="button" class="btn primary" data-act="list">Done</button></div></div>`);
  }
  function drawBody() {
    if (S.view === 'form') drawForm(); else drawList();
  }
  const say = (m) => { $('[data-live]', el).textContent = m; };
  function show(view, id = null) {
    S.view = view; S.id = id;
    drawBody();
    window.scrollTo(0, 0);
    $('.set-body', el).scrollTop = 0;
    if (view === 'form') $('[data-heading]', el)?.focus(); else $(`[data-id="${S.last}"]`, el)?.focus();
  }

  el.addEventListener('input', (e) => {
    const f = e.target.dataset?.f;
    if (!f || S.view !== 'form') return;
    const value = e.target.tagName === 'TEXTAREA' ? textToRich(e.target.value) : e.target.value;
    try { const r = ops.setProp(S.doc, S.id, f, value); if (r) { S.doc = r.doc; saver.change(S.doc); } } catch (err) { if (err instanceof ops.OpError) toast(err.message, 'bad'); else throw err; }
  });
  el.addEventListener('change', async (e) => {
    if (!e.target.matches('[data-page]')) return;
    try { await saver.flush(); } catch { /* kept on this phone */ }
    go(`/website/edit/${e.target.value}`);
  });
  const actions = {
    open: (b) => { S.last = b.dataset.id; show('form', b.dataset.id); say(`Changing the words of ${b.querySelector('.set-kind').textContent}.`); },
    list: () => { const id = S.id; show('list', id); },
    reload: () => location.reload(),
    retry: () => saver.retry(),
    close: async () => {
      try { if (saver.unsaved) await saver.flush(); } catch { /* handled below */ }
      if (['conflict', 'rejected', 'retrying'].includes(saver.state) || saver.unsaved) {
        const leave = await dialog({ title: 'This page isn’t saved yet', submit: 'Close', cancel: 'Keep editing', body: html`<p>Your latest changes couldn’t be saved just now. They are kept on this phone, and offered back the next time you open this page on this phone.</p>` });
        if (leave !== true) return;
      }
      forgetOrigin();
      go(back);
    },
  };
  el.addEventListener('click', (e) => {
    const t = e.target.closest('[data-act]');
    if (t && Object.hasOwn(actions, t.dataset.act)) actions[t.dataset.act](t);
  });
  drawBody();
  drawSave('saved');
  $('[data-title]', el).focus({ preventScroll: true });

  // What an earlier visit left behind in this browser (the same copy the full editor keeps).
  const left = saver.pending();
  if (left && !sameDoc(tidy(left.doc), S.doc)) {
    const restore = () => { S.doc = tidy(left.doc); saver.change(S.doc); mount($('[data-banner]', el), ''); drawBody(); say('Your earlier changes are back.'); };
    if (left.rev === page.draft_rev) {
      mount($('[data-banner]', el), html`<div class="alert se-alert" data-restore><span>Changes from your last visit were never saved.</span>
        <button type="button" class="btn small" data-act="restore">Restore them</button> <button type="button" class="btn small" data-act="discard">Throw them away</button></div>`);
      actions.restore = restore;
      actions.discard = () => { saver.discardPending(); mount($('[data-banner]', el), ''); };
    } else {
      const who = page.draft_by_name || 'Someone';
      setTimeout(async () => {
        if (!alive()) return;
        const replace = await dialog({ title: 'Changes from an earlier visit', submit: 'Replace it with my earlier changes', cancel: 'Keep what’s there', danger: true,
          body: html`<p>Some changes you made earlier were never saved. Since then, ${who} changed this page.</p><p>If you restore your earlier changes, they replace what is on the page now.</p>`,
          onOpen: (d) => d.querySelector('[data-close]:not(.icon-btn)')?.focus() });
        if (replace === true) restore(); else saver.discardPending();
      }, 0);
    }
  }
}
