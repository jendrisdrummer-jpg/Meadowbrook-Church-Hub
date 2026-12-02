// Website → Theme (R8): the seven starter themes as cards, each a picture of the church's own Home page drawn in that theme (by the
// same renderer and stylesheet as the site, in an inert sandboxed frame), "Try it" for a bigger look, "Use this theme", "Make my own"
// (a named copy that opens the editor's Theme tab), and the church's saved themes with Rename, Duplicate and Delete.
// Choosing a theme changes how the whole site looks; words and photos stay. Nothing here is typed into a style: a theme is a name.
import { get, post, patch, del, html, mount, icon, toast, fail, dialog, confirm } from '../lib.js';
import { PRESETS, PRESET_ORDER, presetLook, pairName, LOOK_KEYS } from '../site/theme.js';
import { fit } from './overview.js';

const LAPTOP = { w: 1280, h: 800 };
const CARD = { w: 1280, h: 640 }; // the card's picture shows the header, the opening section and the one after it
const PHONE = { w: 390, h: 780 };
const frameUrl = (id) => `/site-preview/?embed=1${id ? `&theme=${encodeURIComponent(id)}` : ''}`;
// Is the look in use the starter theme exactly as it ships (the church's own colour aside)?
const stock = (look) => { const base = presetLook(look.preset); return LOOK_KEYS.every((k) => k === 'brand' || look[k] === base[k]); };

export const openEditorTab = (pageId) => { try { sessionStorage.setItem('mb-site-open-tab', 'theme'); } catch { /* the editor opens on the Page tab instead */ } location.hash = `#/website/edit/${pageId}`; };

export default async function themeScreen(el) {
  let T;
  let pages = [];
  try { [T, pages] = await Promise.all([get('/site/theme'), get('/site/pages')]); } catch (e) { fail(e); return; }
  const live = pages.filter((p) => !p.deleted);
  const home = live.find((p) => p.slug === '') || live[0] || null;

  const apply = (d) => { T = d; };
  // A change made from an out-of-date copy loads the newer one and says so (the server already refused it).
  const attempt = async (fn, done) => {
    try { apply(await fn()); if (done) toast(done); draw(); el.querySelector('.th-card.on .th-name')?.focus(); return true; } catch (e) {
      if (e.status === 409) { try { apply(await get('/site/theme')); } catch { /* the toast below still explains */ } draw(); }
      fail(e); return false;
    }
  };
  const useStarter = (id) => attempt(() => post('/site/theme/use', { rev: T.rev, preset: id }), `Now using ${PRESETS[id].name}. Your words and photos stay.`);
  const useMine = (m) => attempt(() => post('/site/theme/use', { rev: T.rev, mine: m.id }), `Now using ${m.name}. Your words and photos stay.`);

  const swatches = (id) => { const p = PRESETS[id]; return html`<span class="th-sw" aria-hidden="true">${[p.bg, p.alt, p.text, p.inv.bg].map((c) => html`<i data-c="${c}"></i>`)}</span>`; };
  // While a picture loads (they load as they scroll in) the box is the theme's own page colour, not a white flash.
  const shot = (id, bg) => (home
    ? html`<div class="th-shot site-shot" style="background:${bg}" data-shot data-w="${CARD.w}" data-h="${CARD.h}" aria-hidden="true"><iframe class="site-shot-frame" src="${frameUrl(id)}" sandbox="" inert tabindex="-1" loading="lazy" style="width:${CARD.w}px;height:${CARD.h}px" title=""></iframe></div>`
    : html`<div class="th-shot th-nopage" aria-hidden="true">${icon('file')}<span>Make your pages first to see them here</span></div>`);

  const inUse = (kind, id) => (kind === 'mine' ? T.mine_id === id : !T.mine_id && T.active.preset === id);
  const fonts = (l) => pairName(l.head, l.body);

  const starterCard = (id) => {
    const p = PRESETS[id];
    const on = inUse('starter', id);
    const changed = on && !stock(T.active);
    const pair = pairName(p.look.head, p.look.body);
    return html`<li class="th-card${on ? ' on' : ''}" data-theme="${id}">
      ${shot(on ? '' : id, on ? PRESETS[T.active.preset].bg : p.bg)}
      <div class="th-info"><h3 class="th-name" tabindex="-1">${p.name}${on ? html` <span class="pill good">In use${changed ? ', with your changes' : ''}</span>` : ''}</h3>
        <p class="muted small th-line">${p.tagline}</p>
        <p class="muted small th-meta">${swatches(id)}<span>${pair}</span></p></div>
      <div class="th-acts">${on
        ? html`<button type="button" class="btn" data-customise>${icon('wand')} Change colours and fonts</button>`
        : html`<button type="button" class="btn primary" data-use="${id}">Use this theme<span class="sr-only">: ${p.name}</span></button><button type="button" class="btn" data-try="${id}">Try it<span class="sr-only">: ${p.name}</span></button>`}</div>
    </li>`;
  };
  const mineCard = (m) => {
    const on = inUse('mine', m.id);
    const base = PRESETS[m.look.preset];
    return html`<li class="th-card${on ? ' on' : ''}" data-mine="${m.id}">
      ${shot(on ? '' : m.id, base.bg)}
      <div class="th-info"><h3 class="th-name" tabindex="-1">${m.name}${on ? html` <span class="pill good">In use</span>` : ''}</h3>
        <p class="muted small th-line">Started from ${base.name}. ${fonts(m.look)}.</p></div>
      <div class="th-acts">${on
        ? html`<button type="button" class="btn" data-customise>${icon('wand')} Change colours and fonts</button>`
        : html`<button type="button" class="btn primary" data-use-mine="${m.id}">Use this theme<span class="sr-only">: ${m.name}</span></button><button type="button" class="btn" data-try="${m.id}">Try it<span class="sr-only">: ${m.name}</span></button>`}
        <button type="button" class="btn small" data-rename="${m.id}">Rename<span class="sr-only"> ${m.name}</span></button>
        <button type="button" class="btn small" data-dup="${m.id}" ${T.mine.length >= T.limits.mine ? html`disabled aria-describedby="th-full"` : ''}>Duplicate<span class="sr-only"> ${m.name}</span></button>
        <button type="button" class="btn small danger" data-del="${m.id}" ${on ? html`disabled aria-describedby="th-del-${m.id}"` : ''}>Delete<span class="sr-only"> ${m.name}</span></button>
        ${on ? html`<span class="small muted" id="th-del-${m.id}">The theme in use can’t be deleted. Choose another first.</span>` : ''}</div>
    </li>`;
  };

  function draw() {
    const cur = T.mine_id ? T.mine.find((m) => m.id === T.mine_id) : null;
    const name = cur ? cur.name : PRESETS[T.active.preset].name;
    mount(el, html`<div class="th">
      <div class="th-head"><div><h2 class="th-h">Your site’s theme</h2>
        <p class="muted th-lead">Now using <b>${name}</b>. Changing the theme changes how the whole site looks. Your words and photos stay.</p></div>
        <div class="th-head-acts"><button type="button" class="btn primary" data-customise ${home ? '' : 'disabled'}>${icon('wand')} Change colours and fonts</button>
          <button type="button" class="btn" data-make ${home ? '' : 'disabled'} ${T.mine.length >= T.limits.mine ? html`aria-describedby="th-full"` : ''}>Make my own</button></div></div>
      ${home ? '' : html`<p class="alert" role="note">${icon('info')} <span>You don’t have any pages yet. <a href="#/website">Create the starter pages</a> and each theme is drawn with your own Home page.</span></p>`}
      ${T.mine.length >= T.limits.mine ? html`<p class="small muted" id="th-full">You have ${T.limits.mine} of your own themes, which is the most. Delete one you don’t use to make another.</p>` : ''}
      <section aria-labelledby="th-start"><h2 class="th-h2" id="th-start">Starter themes</h2>
        <ul class="th-cards" role="list">${PRESET_ORDER.map(starterCard)}</ul></section>
      ${T.mine.length ? html`<section aria-labelledby="th-mine"><h2 class="th-h2" id="th-mine">My themes</h2>
        <ul class="th-cards" role="list">${T.mine.map(mineCard)}</ul></section>` : ''}
    </div>`);
    // Swatch colours come from the fixed list of starter themes; they are set here (never as a typed value) through a data attribute.
    el.querySelectorAll('.th-sw i').forEach((i) => { i.style.background = i.dataset.c; });
    fit(el);
  }

  // A bigger look at a theme before using it: the Home page on a laptop and on a phone (pictures, not clickable).
  async function tryIt(id) {
    const mine = T.mine.find((m) => m.id === id);
    const name = mine ? mine.name : PRESETS[id].name;
    const who = home ? html`<div class="site-shots th-try">
      <figure class="site-shot-fig laptop"><div class="site-shot" data-shot data-w="${LAPTOP.w}" data-h="${LAPTOP.h}"><iframe class="site-shot-frame" src="${frameUrl(id)}" sandbox="" inert tabindex="-1" style="width:${LAPTOP.w}px;height:${LAPTOP.h}px" title="${name} on a laptop (a picture, not clickable)"></iframe></div><figcaption class="small muted">On a laptop</figcaption></figure>
      <figure class="site-shot-fig mobile"><div class="site-shot mobile" data-shot data-w="${PHONE.w}" data-h="${PHONE.h}"><iframe class="site-shot-frame" src="${frameUrl(id)}" sandbox="" inert tabindex="-1" style="width:${PHONE.w}px;height:${PHONE.h}px" title="${name} on a phone (a picture, not clickable)"></iframe></div><figcaption class="small muted">On a phone</figcaption></figure>
    </div>` : html`<p>Make your pages first, then you can see them in this theme.</p>`;
    const done = await dialog({
      title: `Try ${name}`, wide: true, submit: 'Use this theme', cancel: 'Back',
      body: html`${who}<p class="muted small" style="margin:12px 0 0">This is only a look. Nothing changes until you choose “Use this theme”.</p>`,
      onOpen: (d) => fit(d),
      onSubmit: async () => (mine ? useMine(mine) : useStarter(id)).then((ok) => (ok ? true : false)),
    });
    return done;
  }
  const askName = (title, start, submit) => dialog({
    title, submit, body: html`<label class="field">Name<input type="text" name="name" maxlength="${T.limits.name + 10}" value="${start}" autocomplete="off" required></label><p class="muted small" style="margin:0">Up to ${T.limits.name} letters. Only your team sees this name.</p>`,
    onSubmit: (form) => { const v = form.name.value.trim(); if (!v) throw new Error('Please give your theme a name.'); return v; },
  });

  el.addEventListener('click', async (e) => {
    const b = e.target.closest('button');
    if (!b || !el.contains(b)) return;
    if (b.dataset.use) useStarter(b.dataset.use);
    else if (b.dataset.useMine) useMine(T.mine.find((m) => m.id === b.dataset.useMine));
    else if (b.dataset.try) tryIt(b.dataset.try);
    else if (b.hasAttribute('data-customise')) { if (home) openEditorTab(home.id); }
    else if (b.hasAttribute('data-make')) {
      const cur = T.mine_id ? T.mine.find((m) => m.id === T.mine_id)?.name : PRESETS[T.active.preset].name;
      const v = await askName('Make my own theme', `${cur} (mine)`.slice(0, T.limits.name), 'Make it and start changing it');
      if (typeof v !== 'string') return;
      if (await attempt(() => post('/site/theme/mine', { rev: T.rev, name: v }))) openEditorTab(home.id);
    } else if (b.dataset.rename) {
      const m = T.mine.find((x) => x.id === b.dataset.rename);
      const v = await askName('Rename this theme', m.name, 'Rename');
      if (typeof v === 'string') attempt(() => patch(`/site/theme/mine/${m.id}`, { rev: T.rev, name: v }), 'Renamed.');
    } else if (b.dataset.dup) attempt(() => post(`/site/theme/mine/${b.dataset.dup}/duplicate`, { rev: T.rev }), 'Copied. The copy is in My themes.');
    else if (b.dataset.del) {
      const m = T.mine.find((x) => x.id === b.dataset.del);
      if (await confirm('Delete this theme?', `“${m.name}” will be deleted. Your site isn’t using it, so nothing on your site changes.`, 'Delete')) attempt(() => del(`/site/theme/mine/${m.id}`, { rev: T.rev }), 'Deleted.');
    }
  });
  draw();
}
