// App Builder: choose the member app's tabs and home screen, with a live phone preview.
import { get, put, api, html, raw, mount, icon, options, toast, fail, chips, confirm, dialog, shrinkImage, scrollBehavior } from '../lib.js';
import { setTitle } from '../app.js';
import { WIDGETS, GROUPS, AUDIENCES, LEVELS, LEVEL_IDS, ceilingOf, levelsOf, itemLevelsOf, levelsLabel, ICONS, MAX_LINKS, QUICK_MIN, QUICK_MAX, QUICK_LABEL_MAX, QUICK_DESTS, quickTilesOf, DEFAULT_APP, linkableTab, audienceOf, isLocked, widthOf, countChanges } from '../app-widgets.js';

// [short name, what it does]. The long text sits behind a small "?" so rows stay short on a phone.
const TAB_INFO = {
  home: ['Home screen', 'The widgets you arrange below. Always on.'],
  events: ['Events', 'Everything coming up, from Events in the hub, on a calendar with service times. People sign up and pay right in the app.'],
  serve: ['Serving', 'Sign in to see your schedule, accept or decline, and add dates away.'],
  watch: ['Watch', 'Past messages from Media (search, speaker, series, topic), and the livestream when you’re live.'],
  give: ['Give', 'Opens your online giving page.'],
  connect: ['Connect card', 'Guests tell you they were here. Cards arrive under Connect cards.'],
  chat: ['Chat', 'Team chats and groups, for signed-in volunteers. The tab shows the unread count. While it’s on, Home’s header leaves out its own chat button.'],
  tasks: ['Tasks', 'Tasks people are given (and their own), with due dates and checklists. Also under More.'],
  page: ['Page', 'Your own text: beliefs, next steps, staff, anything.'],
  link: ['Link', 'Opens any website: events, sermons, small groups sign-up…'],
  more: ['More', 'Account, notifications, appearance, campuses. Always last and always on.'],
};
const WIDGET_ICON = { countdown: 'clock', events: 'calendar', button: 'link', image: 'image', welcome: 'home', serving: 'calendar', thisweek: 'clock', tasks: 'tasks', times: 'clock', watch: 'play', sermon: 'video', text: 'edit', announcement: 'bell', linklist: 'menu', quicklinks: 'link', attention: 'alert', weekservices: 'calendar', quickactions: 'check', lastsunday: 'chart', biblestudies: 'book', lifegroups: 'people' };
const MAX_TABS = 5;
// "See it as": you as you are signed in, or any one level.
const AS_OPTIONS = [{ value: 'me', label: 'Me, as I’m signed in' }, ...LEVELS.map((l) => ({ value: l.id, label: l.label }))];

// What this widget is called in the list: the words on it, or its kind when it has none.
const customName = (w) => (w.type === 'button' ? w.label : w.title) || '';
const widgetName = (w) => customName(w) || WIDGETS[w.type].label;

const SELECTED = { id: null, count: 0 };
let CAMPUSES = [];
let TARGETS = []; // the tabs a button or link can open

const getAt = (obj, path) => path.split('.').reduce((o, k) => o?.[k], obj);
const targetValue = (o) => (o.url !== undefined ? '__url' : o.tab || '');
const needsTarget = (o, optional) => !optional && o.url === undefined && !o.tab;

// "Opens…" choice for a button, picture, announcement or one link in a list. `path` says where the
// thing lives in the settings (e.g. home.2 or home.4.links.1). optional: it may open nothing.
function targetField(path, o, { optional = '', label = 'Opens' } = {}) {
  const emptyUrl = o.url === '';
  return html`<label class="field">${label}<select data-link="${path}">${options([
    ...(optional ? [{ value: '', label: optional }] : needsTarget(o) ? [{ value: '', label: 'Choose where it opens…' }] : []),
    ...TARGETS, { value: 'giving', label: 'My giving' }, { value: '__url', label: 'A website…' }], targetValue(o))}</select></label>
    ${o.url !== undefined ? html`<input type="url" data-k="${path}.url" value="${o.url}" placeholder="https://…" aria-label="Website" class="${emptyUrl ? 'bad' : ''}"><p class="b-hint" data-hint ${emptyUrl ? '' : 'hidden'}>Add a website</p>` : ''}
    ${needsTarget(o) ? html`<p class="b-hint">Choose where it opens</p>` : ''}`;
}

// "Everyone", "Visitors", "Leaders, Staff"…: who a card is for, as a small tag.
const tag = (w) => html`<span class="b-tag b-tag-${Array.isArray(w.levels) ? 'custom' : audienceOf(w)}">${levelsLabel(levelsOf(w))}</span>`;
// Why a level is greyed out on a card: what the kind of card is for.
const CEILING_TEXT = { visitors: 'Only for visitors', members: 'Signed-in people only', leaders: 'Team leaders and above only', staff: 'Staff and admins only' };
const OPEN_LEVELS = new Set(); // which tile and link "Who sees it" boxes are open, so they stay open when the list redraws

// "Who sees it": a box for each of the six levels. `allowed` is what this card (or, for one tile or link, its card) can reach; the
// rest are greyed out with the reason. `scope` says what it is for: card:2, tile:2:1 or link:4:0.
function levelsField(scope, current, allowed, why) {
  return html`<div class="lv-boxes" role="group" aria-label="Who sees it">${LEVELS.map((l) => {
    const ok = allowed.includes(l.id);
    return html`<label class="check lv-opt ${ok ? '' : 'off'}"><input type="checkbox" data-lv="${scope}" value="${l.id}" ${current.includes(l.id) ? 'checked' : ''} ${ok ? '' : 'disabled'}><span>${l.label}${!ok ? html`<span class="muted small lv-who">${why}</span>` : l.id === 'waiting' ? html`<span class="muted small lv-who">${l.who}</span>` : ''}</span></label>`;
  })}</div>`;
}
// The same for one tile or link, folded away so a list of them stays short.
const itemWho = (scope, item, card) => html`<details class="lv-item" data-lv-open="${scope}" ${OPEN_LEVELS.has(scope) ? 'open' : ''}><summary>Who sees it: <b>${levelsLabel(itemLevelsOf(item, card))}</b></summary>
  ${levelsField(scope, itemLevelsOf(item, card), levelsOf(card), 'Not shown on this card')}</details>`;

// One home screen card in the list; the selected one opens to show its settings.
function widgetRow(w, i) {
  const d = WIDGETS[w.type];
  const k = (f) => `home.${i}.${f}`;
  const named = customName(w);
  const half = Boolean(d.half);
  const highlighted = w.style === 'accent' || w.style === 'color';
  return html`<div class="w-row ${w.id === SELECTED.id ? 'on' : ''}" data-row="${w.id}">
    <button type="button" class="w-row-head" data-pick="${w.id}">${icon(WIDGET_ICON[w.type])}<span class="grow"><b>${widgetName(w)}</b> <span class="muted small">${named ? `${d.label} · ` : ''}${half ? (widthOf(w) === 'half' ? 'Half width' : 'Full width') : ''}</span></span>${tag(w)}${icon('down', 'ic small-ic')}</button>
    ${w.id === SELECTED.id ? html`<div class="w-row-body">
      ${half ? html`<div class="field"><span>Width</span><div class="seg w-sizes" role="group" aria-label="Width">${['full', 'half'].map((wd) => html`<button type="button" class="${widthOf(w) === wd ? 'on' : ''}" data-width="${i}:${wd}">${widthIcon(wd)}<span>${wd === 'full' ? 'Full' : 'Half'}</span></button>`)}</div>
        <p class="muted small" style="margin:6px 0 0">${widthOf(w) === 'full' ? 'Fills the width of the phone.' : 'Sits next to another half-width card.'}</p></div>` : ''}
      <label class="check b-highlight"><input type="checkbox" class="switch" data-highlight="${i}" ${highlighted ? 'checked' : ''}><span><b>Highlight this card</b><span class="muted small" style="display:block">Uses your church color so it stands out.</span></span></label>
      <div class="field"><span>Who sees it</span>${levelsField(`card:${i}`, levelsOf(w), ceilingOf(w.type), CEILING_TEXT[d.audience])}
        <p class="muted small" style="margin:6px 0 0">${d.audience === 'everyone' ? 'Untick a level to leave the card out for them.' : `Greyed-out levels can’t be chosen: ${CEILING_TEXT[d.audience].toLowerCase()}, even with a switch like Bible studies.`}${w.type === 'quickactions' ? ' People with the Attendance switch still get Take attendance while this is left as it is.' : ''}</p>
        ${isLocked(w) ? html`<p class="muted small" style="margin:6px 0 0">People can’t hide announcements in Customise Home.</p>` : ''}</div>
      ${d.image ? html`<div class="field"><span>Picture${w.type === 'image' ? '' : ' (optional, shows behind the words)'}</span><div class="row" style="gap:8px">
        ${w.image ? html`<img src="${w.image}" alt="" class="w-thumb"><button type="button" class="btn small ghost" data-unimage="${i}">Remove</button>` : ''}
        <label class="btn small">${icon('upload')} ${w.image ? 'Replace' : 'Upload'}<input type="file" accept="image/*" data-image="${i}" hidden></label></div></div>` : ''}
      ${d.fields.includes('label') ? html`<label class="field">Button text<input type="text" data-k="${k('label')}" value="${w.label || ''}" maxlength="30"></label>` : ''}
      ${d.fields.includes('icon') ? html`<div class="field"><span>Icon</span>${iconPicker(`data-icon="${i}:`, w.icon)}</div>` : ''}
      ${d.fields.includes('campus') && CAMPUSES.length > 1 ? html`<label class="field">Campus<select data-campus="${i}">${options([{ value: '', label: 'Any campus (the soonest)' }, ...CAMPUSES.map((c) => ({ value: c.id, label: c.name }))], w.campus_id ?? '')}</select></label>` : ''}
      ${d.fields.includes('title') ? html`<label class="field">${{ image: 'Caption (optional)', countdown: 'Heading (optional)', announcement: 'Headline' }[w.type] || 'Heading'}<input type="text" data-k="${k('title')}" value="${w.title || ''}" maxlength="${w.type === 'announcement' ? 80 : 120}"></label>` : ''}
      ${d.fields.includes('text') ? html`<label class="field">${w.type === 'welcome' ? 'A few words from your church (optional)' : 'Text'}<textarea data-k="${k('text')}" rows="3" maxlength="${w.type === 'announcement' ? 300 : 4000}">${w.text || ''}</textarea></label>` : ''}
      ${d.fields.includes('link') ? targetField(`home.${i}`, w, { optional: w.type === 'image' ? 'Nothing (just a picture)' : w.type === 'announcement' ? 'Nothing (just show it)' : '' }) : ''}
      ${d.fields.includes('ends') ? html`<label class="field">Hide after<input type="date" data-k="${k('ends')}" value="${w.ends || ''}"><span class="muted small">Optional. It stays up through this day and hides itself the day after.</span></label>` : ''}
      ${d.fields.includes('tiles') ? tilesField(i, w) : ''}
      ${d.fields.includes('links') ? html`<div class="field"><span>Links (${(w.links || []).length} of ${MAX_LINKS})</span>
        ${(w.links || []).map((x, j) => html`<div class="b-ll"><div class="row" style="gap:6px"><input type="text" data-k="${k(`links.${j}.label`)}" value="${x.label || ''}" maxlength="40" placeholder="Link text" aria-label="Link text"><button type="button" class="icon-btn danger" data-del-link="${i}:${j}" aria-label="Remove this link">${icon('trash')}</button></div>
          ${targetField(k(`links.${j}`), x)}${itemWho(`link:${i}:${j}`, x, w)}</div>`)}
        <button type="button" class="btn small" data-add-link="${i}" ${(w.links || []).length >= MAX_LINKS ? 'disabled' : ''}>${icon('plus')} ${(w.links || []).length >= MAX_LINKS ? `${MAX_LINKS} of ${MAX_LINKS} links` : 'Add a link'}</button></div>` : ''}
      <p class="muted small" style="margin:0">${d.hint}</p>
      <div class="row" style="gap:6px;flex-wrap:wrap"><button type="button" class="btn small ghost" data-up="home:${i}" ${i === 0 ? 'disabled' : ''}>↑ Earlier</button><button type="button" class="btn small ghost" data-down="home:${i}" ${i === SELECTED.count - 1 ? 'disabled' : ''}>↓ Later</button>
        <span class="grow"></span><button type="button" class="btn small ghost" data-dup="${i}">${icon('copy')} Duplicate</button><button type="button" class="btn small ghost danger" data-del="home:${i}">${icon('trash')} Remove</button></div>
    </div>` : ''}</div>`;
}

// Quick links: the tiles in order. Each opens a place in the app (every place once) or a website with its own text and icon.
function tilesField(i, w) {
  const tiles = quickTilesOf(w);
  const taken = new Set(tiles.map((t) => t.dest).filter(Boolean));
  const full = tiles.length >= QUICK_MAX;
  return html`<div class="field"><span>Tiles (${tiles.length} of ${QUICK_MAX}, at least ${QUICK_MIN})</span>
    ${tiles.map((t, j) => {
      const web = t.dest === undefined;
      const choices = [...Object.entries(QUICK_DESTS).filter(([id]) => id === t.dest || !taken.has(id)).map(([id, d]) => ({ value: id, label: d.label })), { value: '__url', label: 'A website…' }];
      return html`<div class="b-ll" data-tile="${i}:${j}">
        <div class="row" style="gap:6px"><select data-tile-dest="${i}:${j}" aria-label="Tile ${j + 1} opens">${options(choices, web ? '__url' : t.dest)}</select>
          <button type="button" class="icon-btn" data-tile-up="${i}:${j}" ${j === 0 ? 'disabled' : ''} aria-label="Move tile ${j + 1} earlier">↑</button>
          <button type="button" class="icon-btn" data-tile-down="${i}:${j}" ${j === tiles.length - 1 ? 'disabled' : ''} aria-label="Move tile ${j + 1} later">↓</button>
          <button type="button" class="icon-btn danger" data-tile-del="${i}:${j}" ${tiles.length <= QUICK_MIN ? 'disabled' : ''} aria-label="Remove tile ${j + 1}">${icon('trash')}</button></div>
        ${web ? html`<input type="text" data-k="home.${i}.tiles.${j}.label" value="${t.label || ''}" maxlength="${QUICK_LABEL_MAX}" placeholder="Text on the tile" aria-label="Text on the tile">
          <input type="url" data-k="home.${i}.tiles.${j}.url" value="${t.url || ''}" placeholder="https://…" aria-label="Website" class="${t.url ? '' : 'bad'}"><p class="b-hint" data-hint ${t.url ? 'hidden' : ''}>Add a website (it starts with https://)</p>
          <details class="b-icon"><summary title="Icon" aria-label="Icon: ${t.icon || 'link'}"><span class="b-icon-preview">${icon(t.icon || 'link')}</span>${icon('down', 'ic small-ic')}</summary>${iconPicker(`data-tile-icon="${i}:${j}:`, t.icon || 'link')}</details>` : ''}
        ${itemWho(`tile:${i}:${j}`, t, w)}</div>`;
    })}
    <div class="row" style="gap:6px;flex-wrap:wrap"><button type="button" class="btn small" data-tile-add="${i}" ${full ? 'disabled' : ''}>${icon('plus')} ${full ? `${QUICK_MAX} of ${QUICK_MAX} tiles` : 'Add a tile'}</button>
      ${Array.isArray(w.tiles) ? html`<button type="button" class="btn small ghost" data-tile-reset="${i}">Back to the standard four</button>` : ''}</div>
    <p class="muted small" style="margin:6px 0 0">Until you change them, the tiles are Give, Events, Watch live and Connect. People only see the tiles that are set up and open to them.</p></div>`;
}

// A grid of icons to choose from; `attr` is the start of a data attribute (the choice is appended).
function iconPicker(attr, current) {
  return html`<div class="w-icons">${ICONS.map((x) => html`<button type="button" class="${current === x ? 'on' : ''}" ${raw(`${attr}${x}"`)} title="${x}" aria-label="${x}">${icon(x)}</button>`)}</div>`;
}

// A tiny drawing of a width on the four-wide grid.
function widthIcon(width) {
  return html`<svg viewBox="0 0 28 16" class="w-size-ic" aria-hidden="true"><rect x="0.5" y="0.5" width="27" height="15" rx="2" fill="none" stroke="currentColor" opacity=".3"/><rect x="1.5" y="1.5" width="${width === 'full' ? 25 : 12}" height="13" rx="1.5" fill="currentColor"/></svg>`;
}

// The "Add a card" sheet: cards grouped by purpose, each with what it does in plain words and who sees it.
const addableCards = () => GROUPS.map(([id, label]) => [label, Object.entries(WIDGETS).filter(([, d]) => d.group === id && d.add !== false)]).filter(([, list]) => list.length);

// Asks for a picture before adding a Picture widget.
function pickFile() {
  return new Promise((resolve) => {
    const input = Object.assign(document.createElement('input'), { type: 'file', accept: 'image/*' });
    input.onchange = () => resolve(input.files[0] || null);
    input.oncancel = () => resolve(null);
    input.click();
  });
}

export default async function appBuilder(el) {
  const [{ config, campuses }, settings] = await Promise.all([get('/app/config'), get('/settings')]);
  CAMPUSES = campuses || [];
  let cfg = structuredClone(config);
  let published = structuredClone(config); // what everyone has now; the count of changes is measured against it
  let dirty = false;
  let selected = null; // the home screen widget being edited
  let previewAs = 'me'; // or a level: drawn by the preview alone, never sent to the server
  const appUrl = settings.app_url.startsWith('http') ? settings.app_url : new URL(settings.app_url, location.origin).href;
  const frameSrc = () => `/app/?preview=${previewAs === 'me' ? '1' : previewAs}&edit=1`;

  if (!el.isConnected) return;
  setTitle('App Builder', html`<a class="btn ghost b-wide-only" href="${appUrl}" target="_blank" rel="noopener">${icon('external')} Open the app</a>`);
  mount(el, html`<p class="muted" style="margin-top:-6px">Your church app is at <a href="${appUrl}" target="_blank" rel="noopener"><b>${appUrl.replace(/^https?:\/\//, '')}</b></a>. Anyone can use it; signing in adds serving schedules and notifications. Changes show in the preview straight away and reach everyone when you press Publish.</p>
    <div class="b-tools"><button type="button" class="btn small ghost" data-reset>Reset to starting layout</button></div>
    <div class="builder"><div class="builder-edit" data-edit></div>
      <div class="builder-phone" data-phone><div class="b-sheet-head"><b>Preview</b><button type="button" class="btn small" data-preview-close>${icon('x')} Close</button></div>
        <label class="b-as"><span class="small">See it as</span><select data-as aria-label="See it as">${options(AS_OPTIONS, previewAs)}</select></label>
        <div class="phone"><iframe src="${frameSrc()}" title="App preview" data-preview></iframe></div>
        <p class="muted small" style="text-align:center">On the home screen, drag cards to move them and drag a corner for full or half width. Tap one to change it. “See it as” shows what each level sees.</p></div></div>
    <div class="b-foot" role="region" aria-label="Publish"><span class="b-foot-state" data-state aria-live="polite"></span><span class="grow"></span>
      <button type="button" class="btn b-narrow-only" data-preview-open>${icon('phone')} Preview</button>
      <button type="button" class="btn ghost" data-discard>Discard</button><button type="button" class="btn primary" data-publish>Publish</button></div>`);
  const frame = el.querySelector('[data-preview]');
  const phone = el.querySelector('[data-phone]');
  const sendPreview = () => frame.contentWindow?.postMessage({ type: 'app-config', config: cfg, selected, keepScroll: true }, location.origin);
  frame.addEventListener('load', sendPreview);
  let changes = 0;
  const updateTools = () => {
    changes = countChanges(published, cfg);
    dirty = changes > 0;
    el.querySelector('[data-state]').textContent = dirty ? `${changes} ${changes === 1 ? 'change' : 'changes'}, not published yet` : 'Everything is published';
    el.querySelector('[data-discard]').disabled = !dirty;
    const pub = el.querySelector('[data-publish]');
    pub.disabled = !dirty;
    pub.textContent = dirty ? `Publish ${changes} ${changes === 1 ? 'change' : 'changes'}` : 'Publish';
  };
  const changed = (redraw = false) => { updateTools(); sendPreview(); if (redraw) draw(); };
  // The preview tells us when a widget is tapped, moved or resized on the phone.
  const onMessage = (e) => {
    if (e.origin !== location.origin || e.source !== frame.contentWindow) return;
    if (e.data?.type === 'app-ready') sendPreview();
    if (e.data?.type === 'app-select') { selected = e.data.id; sendPreview(); draw(); scrollToWidget(); }
    if (e.data?.type === 'app-home') { cfg.home = e.data.home; selected = e.data.select ?? selected; changed(true); }
  };
  window.addEventListener('message', onMessage);
  const scrollToWidget = () => box.querySelector('.w-row.on')?.scrollIntoView({ behavior: scrollBehavior(), block: 'nearest' });

  // On a phone the preview opens full screen instead of sitting at the bottom of a long page.
  const sheet = (open) => { phone.classList.toggle('b-sheet-open', open); if (open) setTimeout(sendPreview, 50); };
  const onKey = (e) => { if (e.key === 'Escape') sheet(false); };
  document.addEventListener('keydown', onKey);
  el.querySelector('[data-preview-open]').onclick = () => sheet(true);
  phone.querySelector('[data-preview-close]').onclick = () => sheet(false);
  phone.querySelector('[data-as]').addEventListener('change', (e) => {
    previewAs = e.target.value;
    frame.src = frameSrc();
  });

  // Buttons and links that open a tab (so removing the tab can clear them first).
  const refsTo = (tabId) => cfg.home.reduce((n, w) => n + (w.tab === tabId ? 1 : 0) + (w.links || []).filter((x) => x.tab === tabId).length, 0);
  const clearRefs = (tabId) => cfg.home.forEach((w) => { if (w.tab === tabId) delete w.tab; (w.links || []).forEach((x) => { if (x.tab === tabId) delete x.tab; }); });
  const refsText = (n) => (n === 1 ? '1 button or link opens this tab' : `${n} buttons and links open this tab`);
  // A tab that stops being a place to go (removed, or a Page switched off): its buttons stop opening it.
  const checkDead = () => cfg.home.forEach((w) => {
    if (w.tab && !linkableTab(cfg.tabs, w.tab)) delete w.tab;
    (w.links || []).forEach((x) => { if (x.tab && !linkableTab(cfg.tabs, x.tab)) delete x.tab; });
  });

  const box = el.querySelector('[data-edit]');
  function draw() {
    SELECTED.id = selected;
    SELECTED.count = cfg.home.length;
    cfg.home.forEach((w) => { if (w.type === 'linklist') w.links ||= []; });
    const onCount = cfg.tabs.filter((t) => t.on).length;
    const full = onCount >= MAX_TABS;
    TARGETS = cfg.tabs.filter((t) => linkableTab(cfg.tabs, t.id)).map((t) => ({ value: t.id, label: `${t.label} tab` }));
    mount(box, html`
      <div class="card" data-home><div class="card-head"><h2>Home screen</h2><span class="muted small">${cfg.home.length} card${cfg.home.length === 1 ? '' : 's'}</span>
          <button type="button" class="btn small primary" data-add-card>${icon('plus')} Add a card</button></div>
        <p class="muted small" style="margin:0 0 10px">Each card is full or half width. New cards go in near the top. Drag cards on the phone, or use Earlier and Later. Cards tagged Leaders, Visitors or Signed in only show to those people.</p>
        <div class="w-rows">${cfg.home.map((w, i) => widgetRow(w, i))}</div>
        ${!cfg.home.length ? html`<p class="muted">Add cards to build the home screen.</p>` : ''}</div>

      <div class="card"><div class="card-head"><h2>Tabs</h2><span class="b-count ${full ? 'full' : ''}">${onCount} of ${MAX_TABS} on the bar${full ? ', it’s full' : ''}</span>
          <button class="btn small" data-add-tab="page">${icon('plus')} Page</button><button class="btn small" data-add-tab="link">${icon('plus')} Link</button></div>
        ${cfg.tabs.map((t, i) => html`<div class="b-row ${t.on ? '' : 'off'}">
          <div class="b-move">${t.type !== 'more' ? html`<button type="button" class="icon-btn" data-up="tabs:${i}" ${i === 0 ? 'disabled' : ''} aria-label="Move up">↑</button><button type="button" class="icon-btn" data-down="tabs:${i}" ${i >= cfg.tabs.length - 2 ? 'disabled' : ''} aria-label="Move down">↓</button>` : ''}</div>
          <details class="b-icon"><summary title="Icon" aria-label="Icon: ${t.icon}"><span class="b-icon-preview">${icon(t.icon)}</span>${icon('down', 'ic small-ic')}</summary>
            ${iconPicker(`data-tabicon="${i}:`, t.icon)}</details>
          <div class="b-main"><input type="text" data-k="tabs.${i}.label" value="${t.label}" maxlength="20" aria-label="Tab name">
            <div class="muted small b-kind">${TAB_INFO[t.type][0]} · ${t.on ? 'On the bar' : 'In More'}<details class="b-help"><summary aria-label="What is this?">?</summary><p>${TAB_INFO[t.type][1]}</p></details></div>
            ${t.type === 'link' ? html`<input type="url" data-k="tabs.${i}.url" value="${t.url || ''}" placeholder="https://…" aria-label="Link" class="${t.url ? '' : 'bad'}"><p class="b-hint" data-hint ${t.url ? 'hidden' : ''}>Add a website</p>` : ''}
            ${t.type === 'page' ? html`<input type="text" data-k="tabs.${i}.title" aria-label="Page heading" value="${t.title || ''}" placeholder="Page heading"><textarea data-k="tabs.${i}.body" aria-label="What the page says" rows="4" placeholder="What the page says">${t.body || ''}</textarea>` : ''}
          </div>
          ${['more', 'home'].includes(t.type) ? html`<span class="muted small b-on">Always on</span>`
            : t.on ? html`<button type="button" class="btn small b-on" data-to-more="${i}">To More</button>`
            : html`<button type="button" class="btn small b-on" data-onto-bar="${i}">${full ? 'Swap onto bar' : 'Put on bar'}</button>`}
          ${['page', 'link'].includes(t.type) ? html`<button type="button" class="icon-btn danger b-del" data-del="tabs:${i}" title="Remove" aria-label="Remove this tab">${icon('trash')}</button>` : html`<span class="b-del-gap"></span>`}
        </div>`)}
        <p class="muted small" style="margin:8px 0 0">Tabs that aren’t on the bar are listed in the app’s More tab. Visitors and people waiting to be connected get their own bar (Home, Events, Give, More): Serve, Chat and Tasks only make sense signed in.</p></div>

      <div class="card"><h2>Links</h2><div class="form">
        <label class="field wide">Livestream<input type="url" data-k="watch_url" value="${cfg.watch_url}" placeholder="https://www.youtube.com/@yourchurch/live or a channel link">
          <span class="muted small">Once Media in the hub has your channel, Watch shows the library and goes live on its own; this link is used until then. A YouTube channel link (youtube.com/channel/…) shows your live service whenever you’re live.</span></label>
        <label class="field wide">Online giving<input type="url" data-k="give_url" value="${cfg.give_url}" placeholder="Your Subsplash or other giving page">
          <span class="muted small">Give opens this page. Built-in giving can replace it later.</span></label></div></div>

      <div class="card"><h2>Connect card</h2><div class="form">
        <label class="field wide">Heading<input type="text" data-k="connect.title" value="${cfg.connect.title}"></label>
        <label class="field wide">Intro<textarea data-k="connect.intro" rows="2">${cfg.connect.intro}</textarea></label></div>
        <p class="small" style="margin:12px 0 6px"><b>“I’m interested in…” choices</b></p><div data-interests></div></div>`);
    chips(box.querySelector('[data-interests]'), cfg.connect.interests, (list) => { cfg.connect.interests = [...list]; changed(); }, { placeholder: 'e.g. Baptism', addLabel: 'Add' });
  }

  // The tiles of a Quick links card, ready to change: the standard four become a saved list the first time.
  const editTiles = (wi) => (cfg.home[wi].tiles ||= structuredClone(quickTilesOf(cfg.home[wi])));
  const setPath = (path, value) => {
    const keys = path.split('.');
    const o = keys.slice(0, -1).reduce((x, k) => x[k], cfg);
    o[keys.at(-1)] = value;
  };

  box.addEventListener('input', (e) => {
    const k = e.target.dataset.k;
    if (!k || e.target.type === 'checkbox') return;
    setPath(k, e.target.value);
    // A website box shows its red hint until something is typed, without redrawing (and losing the cursor).
    if (e.target.type === 'url' && e.target.nextElementSibling?.dataset.hint !== undefined) {
      e.target.classList.toggle('bad', !e.target.value.trim());
      e.target.nextElementSibling.hidden = Boolean(e.target.value.trim());
    }
    changed(e.target.tagName === 'SELECT');
  });
  // A tile or link's "Who sees it" stays open while the list redraws.
  box.addEventListener('toggle', (e) => { const k = e.target.dataset?.lvOpen; if (k) { if (e.target.open) OPEN_LEVELS.add(k); else OPEN_LEVELS.delete(k); } }, true);
  box.addEventListener('change', async (e) => {
    const t = e.target;
    if (t.dataset.k && t.type === 'checkbox') {
      if (t.checked && cfg.tabs.filter((x) => x.on).length >= MAX_TABS) { t.checked = false; return toast(`Only ${MAX_TABS} tabs fit along the bottom of a phone. Turn one off first.`, 'bad'); }
      const tab = getAt(cfg, t.dataset.k.replace(/\.on$/, ''));
      const n = !t.checked && tab.type === 'page' ? refsTo(tab.id) : 0;
      if (n && !(await confirm(`Turn off “${tab.label}”?`, `${refsText(n)}. Once it’s off, they won’t open anything until you choose a new place for them.`, 'Turn off', { danger: false }))) { t.checked = true; return; }
      setPath(t.dataset.k, t.checked);
      checkDead();
      return changed(true);
    }
    if (t.dataset.highlight !== undefined) {
      const w = cfg.home[Number(t.dataset.highlight)];
      const d = WIDGETS[w.type];
      delete w.color;
      w.style = t.checked ? 'accent' : (d.style === 'accent' ? 'card' : d.style);
      return changed(true);
    }
    if (t.dataset.lv !== undefined) {
      const [kind, wi, j] = t.dataset.lv.split(':');
      const w = cfg.home[Number(wi)];
      const picked = LEVEL_IDS.filter((id) => [...box.querySelectorAll(`[data-lv="${t.dataset.lv}"]`)].some((x) => x.value === id && x.checked));
      if (!picked.length) { t.checked = true; return toast('Choose at least one level, or remove the card.', 'bad'); }
      const same = (a, b) => a.length === b.length && a.every((x) => b.includes(x));
      if (kind === 'card') {
        const max = ceilingOf(w.type);
        delete w.audience; // levels replace the older single audience
        if (same(picked, max)) delete w.levels; else w.levels = picked;
        // Tiles and links can't be wider than their card: trim them to what's left.
        const now = levelsOf(w);
        for (const x of [...(w.tiles || []), ...(w.links || [])]) {
          if (!Array.isArray(x.levels)) continue;
          x.levels = x.levels.filter((l) => now.includes(l));
          if (!x.levels.length || same(x.levels, now)) delete x.levels;
        }
        return changed(true);
      }
      const item = kind === 'tile' ? editTiles(Number(wi))[Number(j)] : w.links[Number(j)];
      if (same(picked, levelsOf(w))) delete item.levels; else item.levels = picked;
      t.closest('details').querySelector('summary b').textContent = levelsLabel(itemLevelsOf(item, w));
      return changed();
    }
    if (t.dataset.tileDest !== undefined) {
      const [wi, j] = t.dataset.tileDest.split(':').map(Number);
      const tiles = editTiles(wi);
      tiles[j] = t.value === '__url' ? { label: '', url: '', icon: 'link' } : { dest: t.value };
      return changed(true);
    }
    if (t.dataset.campus !== undefined) {
      cfg.home[Number(t.dataset.campus)].campus_id = t.value ? Number(t.value) : null;
      return changed(true);
    }
    if (t.dataset.link !== undefined) {
      const o = getAt(cfg, t.dataset.link);
      delete o.url; delete o.tab;
      if (t.value === '__url') o.url = '';
      else if (t.value) o.tab = t.value;
      return changed(true);
    }
    if (t.dataset.image !== undefined && t.files[0]) {
      const w = cfg.home[Number(t.dataset.image)];
      try {
        toast('Uploading…');
        w.image = (await api('POST', '/app/images', await shrinkImage(t.files[0], 1600))).url;
        changed(true);
      } catch (err) { fail(err); }
    }
  });
  // A new card drops in under the top, so it's rarely lost at the end of a long list.
  async function addCard(type) {
    const d = WIDGETS[type];
    const w = { id: `${type}-${Date.now().toString(36)}`, type, size: d.size, style: d.style };
    if (type === 'button') Object.assign(w, { label: 'New button', icon: 'link', tab: cfg.tabs[0].id });
    if (type === 'times') w.title = 'Service times';
    if (type === 'welcome') Object.assign(w, { title: 'Welcome', text: '' });
    if (type === 'text') Object.assign(w, { title: 'Heading', text: '' });
    if (type === 'announcement') Object.assign(w, { title: 'Good news', text: '' });
    if (type === 'linklist') Object.assign(w, { title: 'Quick links', links: [{ label: 'New link', tab: cfg.tabs[0].id }] });
    if (type === 'image') {
      const file = await pickFile();
      if (!file) return;
      try { w.image = (await api('POST', '/app/images', await shrinkImage(file, 1600))).url; } catch (err) { return fail(err); }
    }
    cfg.home.splice(Math.min(1, cfg.home.length), 0, w);
    selected = w.id;
    changed(true);
    scrollToWidget();
  }

  box.addEventListener('click', async (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    const move = (spec, d) => {
      const [list, i] = spec.split(':');
      const arr = cfg[list];
      const j = Number(i) + d;
      [arr[i], arr[j]] = [arr[j], arr[i]];
      changed(true);
    };
    if (b.dataset.up) return move(b.dataset.up, -1);
    if (b.dataset.down) return move(b.dataset.down, 1);
    if (b.dataset.del) {
      const [list, i] = b.dataset.del.split(':');
      const item = cfg[list][Number(i)];
      if (list === 'tabs') {
        const n = refsTo(item.id);
        if (!(await confirm(`Remove the “${item.label}” tab?`, n ? `${refsText(n)}. They’ll stop opening anything, and you can choose a new place for them. It comes off the app when you publish.` : 'It comes off the app when you publish.', 'Remove'))) return;
        cfg.tabs.splice(Number(i), 1);
        checkDead();
        return changed(true);
      }
      if (!(await confirm(`Remove “${widgetName(item)}”?`, 'It comes off the home screen when you publish.', 'Remove'))) return;
      cfg[list].splice(Number(i), 1);
      return changed(true);
    }
    if (b.dataset.tabicon) { const [i, name] = b.dataset.tabicon.split(':'); cfg.tabs[i].icon = name; return changed(true); }
    if (b.dataset.addTab) {
      const type = b.dataset.addTab;
      const on = cfg.tabs.filter((t) => t.on).length < MAX_TABS;
      cfg.tabs.splice(cfg.tabs.length - 1, 0, type === 'page'
        ? { id: `page-${Date.now().toString(36)}`, type, label: 'About', icon: 'info', on, title: '', body: '' }
        : { id: `link-${Date.now().toString(36)}`, type, label: 'Events', icon: 'calendar', on, url: '' });
      if (!on) toast('Added to the More tab. Turn another tab off to put it on the bottom bar.');
      return changed(true);
    }
    // Quick links tiles (the first edit turns the standard four into a saved list)
    const tileAt = (spec) => spec.split(':').map(Number);
    if (b.dataset.tileAdd !== undefined) {
      const tiles = editTiles(Number(b.dataset.tileAdd));
      if (tiles.length >= QUICK_MAX) return;
      const free = Object.keys(QUICK_DESTS).find((id) => !tiles.some((t) => t.dest === id));
      tiles.push(free ? { dest: free } : { label: '', url: '', icon: 'link' });
      return changed(true);
    }
    if (b.dataset.tileDel) { const [wi, j] = tileAt(b.dataset.tileDel); const tiles = editTiles(wi); if (tiles.length > QUICK_MIN) tiles.splice(j, 1); return changed(true); }
    if (b.dataset.tileUp || b.dataset.tileDown) {
      const [wi, j] = tileAt(b.dataset.tileUp || b.dataset.tileDown);
      const k2 = j + (b.dataset.tileUp ? -1 : 1);
      const tiles = editTiles(wi);
      if (k2 >= 0 && k2 < tiles.length) [tiles[j], tiles[k2]] = [tiles[k2], tiles[j]];
      return changed(true);
    }
    if (b.dataset.tileIcon) { const [wi, j, name] = b.dataset.tileIcon.split(':'); editTiles(Number(wi))[Number(j)].icon = name; return changed(true); }
    if (b.dataset.tileReset !== undefined) { delete cfg.home[Number(b.dataset.tileReset)].tiles; return changed(true); }
    // Home screen widgets
    if (b.dataset.pick) { selected = selected === b.dataset.pick ? null : b.dataset.pick; sendPreview(); return draw(); }
    if (b.dataset.addLink) { (cfg.home[b.dataset.addLink].links ||= []).push({ label: '', tab: cfg.tabs[0].id }); return changed(true); }
    if (b.dataset.delLink) { const [wi, j] = b.dataset.delLink.split(':'); cfg.home[wi].links.splice(Number(j), 1); return changed(true); }
    const [wi, val] = (b.dataset.width || b.dataset.icon || '').split(':');
    if (b.dataset.width) { cfg.home[wi].size = WIDGETS[cfg.home[wi].type][val]; return changed(true); }
    if (b.dataset.icon) { cfg.home[wi].icon = val; return changed(true); }
    if (b.dataset.toMore !== undefined) {
      const tab = cfg.tabs[Number(b.dataset.toMore)];
      const n = tab.type === 'page' ? refsTo(tab.id) : 0;
      if (n && !(await confirm(`Move “${tab.label}” to More?`, `${refsText(n)}. Once it’s in More, they won’t open anything until you choose a new place for them.`, 'To More', { danger: false }))) return;
      tab.on = false;
      checkDead();
      return changed(true);
    }
    if (b.dataset.ontoBar !== undefined) {
      const i = Number(b.dataset.ontoBar);
      if (cfg.tabs.filter((x) => x.on).length < MAX_TABS) { cfg.tabs[i].on = true; return changed(true); }
      // The bar is full: choose which tab gives up its place. The new one takes that spot on the bar.
      const swappable = cfg.tabs.map((x, j) => ({ x, j })).filter(({ x }) => x.on && !['home', 'more'].includes(x.type));
      const pick = await dialog({
        title: `Put “${cfg.tabs[i].label}” on the bar`, submit: 'Swap', cancel: 'Cancel',
        body: html`<p class="muted">The bar holds ${MAX_TABS}. Which tab moves to More?</p><div class="stack">${swappable.map(({ x, j }, n) => html`<label class="check"><input type="radio" name="swap" value="${j}" ${n === 0 ? 'checked' : ''}> ${x.label}</label>`)}</div>`,
        onSubmit: (f) => Number(new FormData(f).get('swap')),
      });
      if (pick === undefined) return;
      const [a, c] = [cfg.tabs[i], cfg.tabs[pick]];
      a.on = true; c.on = false;
      [cfg.tabs[i], cfg.tabs[pick]] = [c, a]; // the new tab takes the old one's place along the bar
      checkDead();
      return changed(true);
    }
    if (b.dataset.addCard !== undefined) {
      const type = await dialog({
        title: 'Add a card', submit: null, cancel: 'Close', wide: true,
        body: html`<div class="b-addsheet">${addableCards().map(([label, list]) => html`<h3>${label}</h3>${list.map(([k, d]) => html`<button type="button" class="b-addcard" data-pick-card="${k}">${icon(WIDGET_ICON[k])}<span class="grow"><b>${d.label}</b><span class="muted small">${d.blurb}</span></span><span class="b-tag b-tag-${d.audience}">${AUDIENCES[d.audience]}</span></button>`)}`)}</div>`,
        onOpen: (d, close) => d.addEventListener('click', (e) => { const c = e.target.closest('[data-pick-card]'); if (c) close(c.dataset.pickCard); }),
      });
      if (!type || typeof type !== 'string') return;
      return addCard(type);
    }
    if (b.dataset.unimage) {
      if (cfg.home[b.dataset.unimage].type === 'image') return toast('A Picture widget needs a picture. Replace it, or remove the widget.', 'bad');
      delete cfg.home[b.dataset.unimage].image;
      return changed(true);
    }
    if (b.dataset.dup) {
      const w = { ...structuredClone(cfg.home[b.dataset.dup]), id: `${cfg.home[b.dataset.dup].type}-${Date.now().toString(36)}` };
      cfg.home.splice(Number(b.dataset.dup) + 1, 0, w);
      selected = w.id;
      return changed(true);
    }
  });

  // Things that can't be saved as they are: a website left empty, a link with nowhere to go.
  const problems = () => {
    const out = [];
    for (const t of cfg.tabs) if (t.type === 'link' && !t.url?.trim()) out.push({ msg: `Add a website for the “${t.label}” tab.` });
    for (const w of cfg.home) {
      const name = widgetName(w);
      const d = WIDGETS[w.type];
      if (d.fields.includes('label') && !w.label?.trim()) out.push({ id: w.id, msg: 'Give the button some text.' });
      if (w.type === 'announcement' && !w.title?.trim()) out.push({ id: w.id, msg: 'Give the announcement a headline.' });
      if (d.fields.includes('link')) {
        if (w.url !== undefined && !w.url.trim()) out.push({ id: w.id, msg: `Add a website for “${name}”.` });
        else if (w.type === 'button' && w.url === undefined && !w.tab) out.push({ id: w.id, msg: `Choose where “${name}” opens.` });
      }
      for (const t of w.tiles || []) {
        if (t.dest !== undefined) continue;
        if (!t.label?.trim()) out.push({ id: w.id, msg: `Give each website tile in “${name}” some text.` });
        else if (!/^https:\/\/./i.test(t.url || '')) out.push({ id: w.id, msg: `Websites start with https:// (the “${t.label}” tile in “${name}”).` });
      }
      for (const x of w.links || []) {
        if (!x.label?.trim()) out.push({ id: w.id, msg: `Give each link in “${name}” some text.` });
        else if (x.url !== undefined ? !x.url.trim() : !x.tab) out.push({ id: w.id, msg: `Choose where “${x.label}” opens, in “${name}”.` });
      }
    }
    return out;
  };

  const save = async () => {
    const [first] = problems();
    if (first) {
      toast(first.msg, 'bad');
      if (first.id) { selected = first.id; sendPreview(); draw(); scrollToWidget(); }
      return;
    }
    if (!cfg.home.length && !(await confirm('Your home screen is empty', 'The Home tab will show nothing. Publish it anyway?', 'Publish anyway', { danger: false }))) return;
    try {
      cfg = await put('/app/config', cfg);
      published = structuredClone(cfg);
      updateTools();
      toast('Published. Everyone sees the changes the next time they open the app.');
      draw();
      frame.contentWindow?.location.reload();
    } catch (err) { fail(err); }
  };
  el.querySelector('[data-publish]').onclick = save;

  // Go back to what's saved.
  el.querySelector('[data-discard]').onclick = async () => {
    if (dirty && !(await confirm('Discard your changes?', 'The builder goes back to what’s published, and what you changed since is lost.', 'Discard'))) return;
    try {
      cfg = structuredClone((await get('/app/config')).config);
      published = structuredClone(cfg); selected = null;
      updateTools(); draw(); sendPreview();
      toast('Back to what’s published.');
    } catch (err) { fail(err); }
  };
  // The tabs and home screen a new church starts with. Nothing is saved until Save; Discard undoes it.
  el.querySelector('[data-reset]').onclick = async () => {
    if (!(await confirm('Reset to the starting layout?', 'The tabs and home screen go back to how a new church’s app starts, and any pages and links you added come off. Your livestream, giving and connect card settings stay. Nothing changes in the app until you press Publish.', 'Reset', { danger: false }))) return;
    cfg.tabs = structuredClone(DEFAULT_APP.tabs);
    cfg.home = structuredClone(DEFAULT_APP.home);
    selected = null;
    changed(true);
  };

  // Leaving with unsaved changes asks first.
  const guard = (e) => { if (dirty) { e.preventDefault(); e.returnValue = ''; } };
  window.addEventListener('beforeunload', guard);
  const off = () => { window.removeEventListener('beforeunload', guard); window.removeEventListener('message', onMessage); document.removeEventListener('keydown', onKey); window.removeEventListener('hashchange', off); };
  window.addEventListener('hashchange', off);

  updateTools();
  draw();
}
