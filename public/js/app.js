// App shell: sign-in check, navigation, campus switcher and a small hash router.
import { clearSiteDrafts } from './website/saver.js';
import { signOutRequest, loadDisablePush } from './signout.js';
import { inSiteSpace, siteNav, siteSearchItems } from './website/space.js';
import { get, post, patch, html, raw, mount, icon, avatar, $, fail, watchPressed, groupLabels } from './lib.js';
import { initSearch, searchButton, openSearch } from './search.js';
import { setCourseLabels, courses } from './labels.js';
import { openDeleteAccountDialog } from './delete-account.js';
import { openTwoStep, twoStepLabel } from './two-step.js';
import { takeAppMarker, forgetApp } from './from-app.js';

const RANK = { volunteer: 0, leader: 1, staff: 2, admin: 3 };

// Sidebar: five everyday links, then six areas. An area with two or more visible items swaps the sidebar to its
// sub-menu (like Subsplash) without changing the page; with one it is just that item's link; with none it is hidden. `key` names the area in
// the page (data-area). Settings, Help and Feedback live beside the user's name (HELP_LINKS), not in an area.
// `badge` keys that nothing fills yet ('connect', 'forms') stay hidden until a count is sent to setBadge().
const NAV = [
  { group: '', items: [
    { path: '/', label: 'Home', icon: 'home', min: 'volunteer', mobile: true },
    { path: '/my', label: 'My schedule', short: 'Schedule', icon: 'user', min: 'volunteer', mobile: true },
    // The read-only Google calendar copy. Shown to whoever the server says may see it (staff and up unless an admin changed it); /me carries canCalendar.
    { path: '/calendar', label: 'Calendar', icon: 'calendar', min: 'volunteer', calendar: true, badge: 'calendar' },
    { path: '/chat', label: 'Chat', icon: 'chat', min: 'volunteer', mobile: true, badge: 'chat' },
    { path: '/tasks', label: 'Tasks', icon: 'tasks', min: 'volunteer', badge: 'tasks' },
  ] },
  { group: 'People', key: 'people', icon: 'people', items: [
    { path: '/people', label: 'People', icon: 'people', min: 'leader', mobile: true },
    { path: '/teams', label: 'Teams', icon: 'teams', min: 'leader' },
    { path: '/groups', label: 'Groups', icon: 'groups', min: 'volunteer' },
    { path: '/connect', label: 'Connect cards', icon: 'hand', min: 'leader', badge: 'connect' },
  ] },
  { group: 'Sundays', key: 'sundays', icon: 'calendar', items: [
    { path: '/services', label: 'Services', icon: 'calendar', min: 'volunteer' },
    { path: '/schedule', label: 'Volunteer schedule', icon: 'roster', min: 'leader' },
    { path: '/songs', label: 'Songs', icon: 'music', min: 'leader' },
    { path: '/templates', label: 'Templates', icon: 'copy', min: 'staff' },
    { path: '/attendance', label: 'Attendance', icon: 'chart', min: 'leader' },
    // For accounts with the Attendance switch who aren't leaders: the roll and headcount screens only.
    { path: '/take-attendance', label: 'Take attendance', short: 'Attendance', icon: 'chart', min: 'volunteer', attendanceOnly: true, mobile: true },
    { path: '/checkin', label: 'Kids check-in', icon: 'checkin', min: 'leader', checkin: true, external: true },
    { path: '/stations', label: 'Check-in iPads', icon: 'tablet', min: 'staff' },
  ] },
  { group: 'Grow', key: 'grow', icon: 'sprout', items: [
    // Courses (code name: classes; the label comes from Settings → Church). Staff, and anyone staff named as a manager of at least one (they see only their own).
    { path: '/classes', label: 'Courses', icon: 'cap', min: 'volunteer', classes: true },
    // Coordinators (the Bible studies switch) and staff. The server checks the same rule on every request.
    { path: '/studies', label: 'Bible studies', icon: 'book', min: 'volunteer', studies: true },
  ] },
  { group: 'Outreach', key: 'outreach', icon: 'megaphone', items: [
    { path: '/events', label: 'Events', icon: 'event', min: 'staff' },
    { path: '/announcements', label: 'Announcements', icon: 'bell', min: 'volunteer', announce: true },
    { path: '/forms', label: 'Forms', icon: 'file', min: 'staff', badge: 'forms' },
  ] },
  { group: 'Online', key: 'online', icon: 'monitor', items: [
    { path: '/media', label: 'Media', icon: 'play', min: 'staff', badge: 'media' },
    { path: '/app-builder', label: 'App', also: 'App Builder', icon: 'phone', min: 'volunteer', appEditor: true },
    { path: '/website', label: 'Website', icon: 'globe', min: 'volunteer', siteEditor: true },
  ] },
  { group: 'Giving', key: 'giving', icon: 'heart', items: [
    { path: '/giving', label: 'Giving', icon: 'heart', min: 'volunteer', finance: true },
  ] },
];
// Beside the user's name in the sidebar, and in the footer of the phone More sheet. Still found by search.
const HELP_LINKS = [
  // Settings sits here (not in a group) so it's always visible beside the name, even on short laptop screens.
  { path: '/settings', label: 'Settings', icon: 'settings', min: 'admin' },
  { path: '/help', label: 'Help', icon: 'info', min: 'volunteer' },
  { path: '/feedback', label: 'Feedback', tip: 'Send feedback', icon: 'bulb', min: 'volunteer' },
];

const THEMES = [['light', 'Light'], ['dark', 'Dark'], ['device', 'Match my device']];

// Light/dark is per device (kept in this browser by theme.js), never the account's; only the brand colour comes from the church.
export const deviceTheme = () => window.mbTheme?.get() || 'device';
export function applyTheme(accent) {
  const root = document.documentElement;
  root.dataset.theme = deviceTheme();
  if (/^#[0-9a-f]{6}$/i.test(accent || '')) root.style.setProperty('--accent', accent);
  try {
    if (accent) localStorage.setItem('mb.accent', accent);
  } catch { /* private window: the colour still applies to this page */ }
}

const ROUTES = [
  [/^\/$/, 'home'],
  [/^\/my$/, 'my'],
  [/^\/chat(?:\/(\d+))?$/, 'chat'],
  [/^\/tasks$/, 'tasks'],
  [/^\/giving(?:\/(\w+))?$/, 'giving'],
  [/^\/tasks\/(new|\d+)$/, 'task'],
  [/^\/people$/, 'people'],
  [/^\/people\/(\d+)$/, 'person'],
  [/^\/teams$/, 'teams'],
  [/^\/teams\/(\d+)$/, 'team'],
  [/^\/groups$/, 'groups'],
  [/^\/groups\/(\d+)$/, 'group'],
  [/^\/studies$/, 'studies'],
  [/^\/classes(?:\/(\d+)(?:\/(\w+)(?:\/(\d+))?)?)?$/, 'classes'],
  [/^\/services$/, 'services'],
  [/^\/services\/(\d+)$/, 'service'],
  [/^\/schedule$/, 'schedule'],
  [/^\/away$/, 'away'],
  [/^\/songs$/, 'songs'],
  [/^\/calendar(?:\/(suggestions|settings|releases))?$/, 'calendar'],
  [/^\/events$/, 'events'],
  [/^\/events\/(new|\d+)(?:\/(signups))?$/, 'event'],
  [/^\/templates$/, 'templates'],
  [/^\/templates\/(\d+)$/, 'template'],
  [/^\/attendance$/, 'attendance'],
  [/^\/take-attendance(?:\/(\d+))?$/, 'take-attendance'],
  [/^\/connect$/, 'connect'],
  [/^\/forms(?:\/(new|\d+)(?:\/(responses))?)?$/, 'forms'],
  [/^\/announcements$/, 'announcements'],
  [/^\/stations$/, 'stations'],
  [/^\/media(?:\/(published|skipped|hidden|setup|podcast|stats))?$/, 'media'],
  [/^\/media\/(\d+)$/, 'media-item'],
  [/^\/app-builder$/, 'appbuilder'],
  [/^\/website(?:\/(\w+)(?:\/(\w+))?)?$/, 'website'],
  [/^\/settings(?:\/(\w+))?$/, 'settings'],
  [/^\/feedback$/, 'feedback'],
  [/^\/help$/, 'help'],
];

export const state = { me: null, campuses: [], settings: {}, campusId: null, lastPath: '', prevPath: '', managesClasses: false, teachesStudies: false };

// The church's own logo (the app icon from Settings → Church) in the sidebar corner; the first letter
// of the church name on the brand colour when no icon has been uploaded.
export function drawBrandMark() {
  const mark = $('.brand-mark');
  if (!mark) return;
  const s = state.settings;
  mark.classList.toggle('has-logo', Boolean(s.custom_app_icon));
  mount(mark, s.custom_app_icon
    ? html`<img src="/app-icon/192.png?v=${s.app_icon_version}" alt="" width="34" height="34">`
    : (s.church_name || 'C').trim()[0].toUpperCase());
}

// The church's own word for small groups, from Settings → Church.
export const groupWords = () => groupLabels(state.settings);
export const can = (role) => RANK[state.me?.role] >= RANK[role];
export const go = (path) => { location.hash = '#' + path; };
export const campusName = (id) => state.campuses.find((c) => c.id === id)?.short_name || state.campuses.find((c) => c.id === id)?.name || '';
export const campusById = (id) => state.campuses.find((c) => c.id === id);
export const visibleCampuses = () => state.campuses.filter((c) => c.active && (!state.me.campusIds || state.me.campusIds.includes(c.id)));
// Query-string suffix for the campus picked in the sidebar ("" = all campuses).
export const campusQuery = (sep = '?') => (state.campusId ? `${sep}campus_id=${state.campusId}` : '');

// "?decline=12" style options after a page's path in the address.
export const hashQuery = () => new URLSearchParams(location.hash.split('?')[1] || '');

let focusTitleNext = false; // after the person moves to another page, focus its title so keyboard and screen reader users start there
export function setTitle(title, actions = '') {
  $('[data-title]').textContent = title;
  if (focusTitleNext) { focusTitleNext = false; $('[data-title]').focus({ preventScroll: true }); }
  $('[data-title]').classList.remove('greeting');
  drawCampusTag();
  document.title = `${title} · ${state.settings.church_name || 'Church Hub'}`;
  mount($('[data-actions]'), actions);
}

// "North only": shown beside the page title whenever a campus is picked, so nobody mistakes a
// filtered list for the whole church.
export function drawCampusTag() {
  const tag = $('[data-campus-tag]');
  if (!tag) return;
  const on = state.campusId && visibleCampuses().length > 1;
  tag.textContent = on ? `${campusName(state.campusId)} only` : '';
  tag.classList.toggle('hidden', !on);
}

// Opened from the member app (a leader's Quick action): a sticky "Back to the app" bar, and Home means the app.
// Same web view, so it works inside the iPhone shell too. Cleared as soon as the person goes back.
function drawAppBack() {
  document.querySelector('[data-appback]')?.remove();
  document.body.classList.remove('from-app');
  if (!takeAppMarker()) return;
  document.body.classList.add('from-app');
  const bar = document.createElement('a');
  bar.className = 'app-back';
  bar.href = '/app/';
  bar.dataset.appback = '';
  mount(bar, html`${icon('back')}<span>Back to the app</span>`);
  $('.main').prepend(bar);
}
// Home (sidebar, phone bar, area menu) and the bar all lead to /app/ while the Hub was opened from there.
document.addEventListener('click', (e) => {
  const a = e.target.closest?.('a[data-appback], a[data-path="/"]');
  if (!a || !document.body.classList.contains('from-app') || e.defaultPrevented || e.button || e.metaKey || e.ctrlKey) return;
  e.preventDefault();
  forgetApp();
  location.assign('/app/');
}, true);

async function boot() {
  try {
    state.me = await get('/me');
  } catch {
    location.href = '/login';
    return;
  }
  // An account the office hasn't connected to a person yet has no staff or volunteer tools; the member app explains.
  if (state.me.limited) { location.replace('/app/'); return; }
  [state.campuses, state.settings] = await Promise.all([get('/campuses'), get('/settings')]);
  setCourseLabels(state.settings);
  // Below staff, the Courses page is for accounts with the Course managers switch (in /me), and for people named as a manager of one (asked once here).
  if (!can('staff') && !state.me.courses) state.managesClasses = (await get('/classes').catch(() => [])).length > 0;
  // A teacher who isn't a coordinator still gets the Bible studies page (their own studies, and logging).
  if (!can('staff') && !state.me.studies && state.me.personId) state.teachesStudies = Boolean((await get('/me/studies').catch(() => null))?.as_teacher?.some((x) => x.status !== 'finished'));
  const saved = Number(localStorage.getItem('mb.campus')) || null;
  state.campusId = visibleCampuses().some((c) => c.id === saved) ? saved : (visibleCampuses().length === 1 ? visibleCampuses()[0].id : null);
  $('[data-church]').textContent = state.settings.church_name;
  drawBrandMark();
  applyTheme(state.settings.brand_color);
  drawChrome();
  drawAppBack();
  watchPressed();
  // The skip link must not touch the address (pages are routed by it), so it moves focus by hand.
  document.querySelector('[data-skip]')?.addEventListener('click', (e) => { e.preventDefault(); const m = $('#main'); m.focus(); m.scrollIntoView({ block: 'start' }); });
  // An error message belongs to the screen it came from: moving to another screen takes it away.
  window.addEventListener('hashchange', () => { document.querySelectorAll('.toast.bad').forEach((t) => t.remove()); if (bellOpen) { bellOpen = false; drawBell(); } focusTitleNext = true; route(); });
  route();
  initSearch(searchPages, go);
  drawBell();
  refreshBadges();
  refreshAttentionBadges(true);
  setInterval(() => { if (!document.hidden) { drawBell(); refreshBadges(); } }, 90e3);
  setInterval(() => { if (!document.hidden) refreshAttentionBadges(true); }, 300e3);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { drawBell(); refreshBadges(); refreshAttentionBadges(); } });
  window.addEventListener('focus', () => refreshAttentionBadges());
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
    // A notification tapped while the app is open moves it to that page.
    navigator.serviceWorker.addEventListener('message', (e) => {
      if (e.data?.type === 'navigate') location.href = e.data.url;
    });
  }
}

// Counts on menu items: unread chat messages, and my tasks due today or late.
const badgeCounts = {};
const MORE_KINDS = ['tasks', 'forms', 'connect', 'media'];
// In the More sheet a count says what it counts ("1 new" on Connect cards), so the dot on the More button has an answer.
const SHEET_WORDS = { connect: 'new', forms: 'new', tasks: 'due', media: 'to review' };
const badgeText = (b, n) => `${n > 99 ? '99+' : n}${b.dataset.words ? ` ${b.dataset.words}` : ''}`;
function setBadge(kind, n) {
  badgeCounts[kind] = n;
  // The phone's More button carries the counts for pages that aren't on the bottom bar.
  if (MORE_KINDS.includes(kind)) setBadge('more', MORE_KINDS.reduce((sum, k) => sum + (badgeCounts[k] || 0), 0));
  document.querySelectorAll(`[data-badge="${kind}"]`).forEach((b) => { b.textContent = badgeText(b, n); b.classList.toggle('hidden', !n); });
  paintDots();
}
// Paint the last known counts onto badges that were just drawn (the More sheet is built on demand).
const paintBadges = (root) => root.querySelectorAll('[data-badge]').forEach((b) => {
  const n = badgeCounts[b.dataset.badge] || 0;
  b.textContent = badgeText(b, n);
  b.classList.toggle('hidden', !n);
});
export async function refreshChatBadge() {
  try { setBadge('chat', (await get('/chats/unread')).total); } catch { /* try again later */ }
}
export async function refreshBadges() {
  refreshChatBadge();
  try { setBadge('tasks', (await get('/tasks/summary')).due); } catch { /* try again later */ }
}

// What's waiting for staff and leaders (connect cards, new form responses), for the menu badges.
// Asked on load, when the tab is shown again, and every 5 minutes; other people's counts are zero.
let attentionAt = 0;
export async function refreshAttentionBadges(force = false) {
  if (!force && Date.now() - attentionAt < 60e3) return;
  attentionAt = Date.now();
  try {
    const a = await get(`/attention${campusQuery()}`);
    setBadge('connect', a.connect_cards + a.signups);
    setBadge('forms', a.forms_new);
    setBadge('media', a.media_review || 0);
    setBadge('calendar', a.calendar_suggestions || 0);
  } catch { /* try again later */ }
}

// ---------------------------------------------------------------- notifications bell
let bellOpen = false;
async function drawBell() {
  const box = $('[data-bell]');
  let d;
  try { d = await get('/notifications'); } catch { return; }
  const ago = (t) => {
    const mins = Math.round((Date.now() - Date.parse(`${t.replace(' ', 'T')}Z`)) / 60e3);
    return mins < 1 ? 'just now' : mins < 60 ? `${mins} min ago` : mins < 1440 ? `${Math.round(mins / 60)} h ago` : new Date(`${t.replace(' ', 'T')}Z`).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  };
  mount(box, html`<button type="button" class="icon-btn bell ${d.unread ? 'has' : ''}" data-bell-btn aria-label="Notifications${d.unread ? ` (${d.unread} new)` : ''}">${icon('bell')}${d.unread ? html`<span class="bell-count">${d.unread > 9 ? '9+' : d.unread}</span>` : ''}</button>
    ${bellOpen ? html`<div class="menu bell-menu" role="menu">
      <div class="menu-head row">Notifications<span class="spacer"></span>${d.unread ? html`<button type="button" class="btn small ghost" data-read-all>Mark all read</button>` : ''}</div>
      ${d.items.length ? d.items.map((n) => html`<a href="${n.url || '#/'}" class="bell-item ${n.read_at ? '' : 'new'}" data-note="${n.id}">
        <b>${n.read_at ? '' : html`<span class="sr-only">New: </span>`}${n.title}</b><span class="small">${n.body}</span><span class="muted small">${ago(n.created_at)}</span></a>`)
        : html`<p class="muted small" style="padding:8px 12px">Nothing yet. You’ll see it here when you’re scheduled.</p>`}
      <a href="#/my" class="bell-foot small">Notification settings</a>
    </div>` : ''}`);
  box.onclick = async (e) => {
    e.stopPropagation();
    if (e.target.closest('[data-bell-btn]')) { bellOpen = !bellOpen; return drawBell(); }
    if (e.target.closest('[data-read-all]')) { await post('/notifications/read', {}).catch(fail); return drawBell(); }
    const note = e.target.closest('[data-note]');
    if (note) { post('/notifications/read', { ids: [Number(note.dataset.note)] }).catch(() => {}); }
    if (e.target.closest('a')) { bellOpen = false; setTimeout(drawBell, 300); }
  };
}
document.addEventListener('click', (e) => {
  if (bellOpen && !e.target.closest('[data-bell]')) { bellOpen = false; drawBell(); }
});

// The pages this account can open. Finance pages are for accounts with the Finance permission,
// whatever their role; Announcements and Edit the app (App Builder) likewise.
const searchPages = () => [...visibleNav().flatMap((g) => g.items), ...(state.me.siteEditor ? siteSearchItems() : []), ...HELP_LINKS.filter((n) => can(n.min))];
const courseNav = (n) => (n.classes ? { ...n, label: courses() } : n);
const visibleNav = () => NAV.map((g) => ({ ...g, items: g.items.map(courseNav).filter((n) => can(n.min) && (!n.finance || state.me.finance) && (!n.announce || state.me.announce) && (!n.appEditor || state.me.appEditor) && (!n.siteEditor || state.me.siteEditor) && (!n.calendar || state.me.canCalendar) && (!n.checkin || state.me.canCheckin) && (!n.attendanceOnly || (state.me.attendance && !can('leader'))) && (!n.studies || state.me.studies || can('staff') || state.teachesStudies) && (!n.classes || can('staff') || state.me.courses || state.managesClasses)).map((n) => (n.path === '/groups' ? { ...n, label: groupWords().many } : n.path === '/studies' && !state.me.studies && !can('staff') ? { ...n, label: 'My Bible studies' } : n)) })).filter((g) => g.items.length);

// ---------------------------------------------------------------- sidebar: top level and area sub-menus
const navLink = (n, label = n.label) => html`<a href="${n.external ? n.path : '#' + n.path}" data-path="${n.path}">${icon(n.icon)}<span>${label}</span>${n.badge ? html`<span class="nav-badge hidden" data-badge="${n.badge}"></span>` : ''}</a>`;
const onPath = (path, p) => (p === '/' ? path === '/' : path.startsWith(p));
const hereOf = () => (location.hash.slice(1) || '/').split('?')[0];
// The area (a visibleNav group after the everyday links) that owns a route, if any.
const areaOfPath = (path, groups = visibleNav()) => groups.slice(1).find((g) => g.items.some((n) => !n.external && onPath(path, n.path)));
let sideArea = null; // key of the area whose sub-menu the sidebar is showing; null is the top level
let sidePath = null; // the route the sidebar last followed, so a redraw (campus change) doesn't undo "Back"

// A dot on an area entry while any item inside it has a badge count.
function paintDots() {
  document.querySelectorAll('[data-dot]').forEach((d) => d.classList.toggle('hidden', !d.dataset.dot.split(' ').some((k) => badgeCounts[k] > 0)));
}
let siteMenuShown = false; // the Website menu is already on screen, so it shouldn't slide in again
function drawNav(focus) {
  // Under #/website/... the Website menu takes the sidebar's place (a short menu with a way back to the Hub).
  if (state.me?.siteEditor && inSiteSpace(hereOf())) {
    mount($('[data-nav]'), siteNav(hereOf(), state.settings.church_name, siteMenuShown)); // slide in once, not on every click
    siteMenuShown = true;
    if (focus === 'title') $('[data-nav-title]')?.focus({ preventScroll: true });
    return;
  }
  siteMenuShown = false;
  const groups = visibleNav();
  const open = groups.slice(1).find((g) => g.key === sideArea && g.items.length > 1);
  if (!open) sideArea = null;
  const here = areaOfPath(hereOf(), groups)?.key;
  const entry = (g) => (g.items.length === 1 ? navLink(g.items[0])
    : html`<button type="button" class="nav-area ${here === g.key ? 'on' : ''}" data-area="${g.key}" aria-expanded="false">${icon(g.icon)}<span>${g.group}</span><span class="nav-dot hidden" data-dot="${g.items.map((n) => n.badge).filter(Boolean).join(' ')}"><span class="sr-only">Something new inside</span></span>${icon('forward', 'ic chev')}</button>`);
  mount($('[data-nav]'), open
    ? html`<div class="nav-pane">
        <div class="nav-top">
          <button type="button" class="nav-back" data-back aria-label="Back to the main menu">${icon('back')}${icon('grid')}<span>All</span></button>
          <a class="nav-home" href="#/" data-path="/" aria-label="Home">${icon('home')}<span>Home</span></a>
        </div>
        <h2 class="nav-title" data-nav-title tabindex="-1">${open.group}</h2>
        ${open.items.map((n) => navLink(n))}
      </div>`
    : html`<div class="nav-pane">${groups[0].items.map((n) => navLink(n))}<div class="nav-gap"></div>${groups.slice(1).map(entry)}</div>`);
  paintBadges($('[data-nav]'));
  paintDots();
  markActive(hereOf());
  if (focus === 'title') $('[data-nav-title]')?.focus({ preventScroll: true });
  // After opening an area, keyboard users land on its first page link (or the back control), not on a vanished button.
  if (focus === 'first') ($('[data-nav] .nav-title ~ a') || $('[data-nav] [data-back]'))?.focus({ preventScroll: true });
}
function onNavClick(e) {
  const back = e.target.closest('[data-back]');
  if (back) {
    const left = sideArea;
    sideArea = null;
    drawNav();
    document.querySelector(`[data-nav] [data-area="${left}"]`)?.focus(); // land on the entry we just left
    return;
  }
  const area = e.target.closest('[data-area]');
  if (area) {
    // Opening an area only swaps the sidebar; the page stays until a page is picked.
    sideArea = area.dataset.area;
    drawNav('first');
    return;
  }
  // Home on the Home page doesn't change the route, so take the sidebar back to the top level by hand.
  if (e.target.closest('.nav-home') && sideArea) {
    e.preventDefault();
    sideArea = null;
    if (location.hash !== '#/') location.hash = '#/';
    drawNav();
  }
}
// Which links light up for this route (also what screen readers hear as the current page).
function markActive(path) {
  document.querySelectorAll('[data-path]').forEach((a) => {
    const on = onPath(path, a.dataset.path);
    a.classList.toggle('on', on);
    if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  });
  const owner = areaOfPath(path)?.key;
  document.querySelectorAll('[data-area]').forEach((a) => a.classList.toggle('on', a.dataset.area === owner));
}

// Settings → Church changed what a course is called: redraw the menu with the new word.
export function refreshCourseLabels() { setCourseLabels(state.settings); drawChrome(); }

export function drawChrome() {
  const groups = visibleNav();
  mount($('[data-search]'), searchButton());
  $('[data-search]').onclick = () => openSearch(searchPages, go);
  const link = (n, label = n.label) => navLink(n, label);
  const nav = $('[data-nav]');
  nav.onclick = onNavClick;
  drawNav();
  mount($('[data-bottomnav]'), html`${groups.flatMap((g) => g.items).filter((n) => n.mobile).map((n) => link(n, n.short || n.label))}
    <button type="button" data-more aria-haspopup="dialog">${icon('menu')}<span>More</span><span class="nav-badge hidden" data-badge="more"></span></button>`);
  $('[data-more]').onclick = openMore;
  paintBadges(document);
  const sel = $('[data-campus]');
  fillCampusSelect(sel);
  sel.closest('label').classList.toggle('hidden', visibleCampuses().length < 2);
  sel.onchange = () => pickCampus(sel.value);
  mount($('[data-side-links]'), HELP_LINKS.filter((n) => can(n.min)).map((n) => html`<a href="#${n.path}" data-path="${n.path}" title="${n.tip || n.label}">${icon(n.icon)}<span>${n.label}</span></a>`));
  drawCampusTag();
  drawMe();
}

function fillCampusSelect(sel) {
  const camps = visibleCampuses();
  mount(sel, html`${camps.length > 1 || !state.me.campusIds ? html`<option value="">All campuses</option>` : ''}${camps.map((c) => html`<option value="${c.id}">${c.name}</option>`)}`);
  sel.value = state.campusId ?? '';
}
function pickCampus(value) {
  state.campusId = Number(value) || null;
  localStorage.setItem('mb.campus', state.campusId ?? '');
  document.querySelectorAll('[data-campus]').forEach((s) => { s.value = state.campusId ?? ''; });
  drawCampusTag();
  route();
}

// ---------------------------------------------------------------- phone "More" sheet
// Everything the sidebar offers on a laptop, for the phone: the same visibleNav() groups (so what
// someone can see never changes), minus what already sits on the bottom bar.
async function signOut() {
  try { clearSiteDrafts(window.localStorage); } catch { /* storage may be blocked */ }
  await signOutRequest({ disable: await loadDisablePush() });
  location.href = '/login';
}
// Admins and Finance holders see a two-step item in their menus: "Change how I get my code" once it's on, "Set up two-step sign-in" before that
// (they can turn it on by choice even while the church hasn't made it a rule).
const twoStepOn = () => Boolean(state.me.mfa?.required);
function openMore() {
  if (document.querySelector('dialog.sheet')) return;
  const here = (location.hash.slice(1) || '/').split('?')[0];
  const onBar = new Set(visibleNav().flatMap((g) => g.items).filter((n) => n.mobile).map((n) => n.path));
  const footer = new Set(['/help', '/feedback']);
  const groups = visibleNav().map((g) => ({ ...g, items: g.items.filter((n) => !onBar.has(n.path) && !footer.has(n.path)) })).filter((g) => g.items.length);
  const tile = (n) => html`<a class="sheet-tile ${here === n.path || (n.path !== '/' && here.startsWith(n.path)) ? 'on' : ''}" href="${n.external ? n.path : '#' + n.path}">${icon(n.icon)}<span>${n.short || n.label}</span>${n.badge ? html`<span class="nav-badge hidden" data-badge="${n.badge}" data-words="${SHEET_WORDS[n.badge] || ''}"></span>` : ''}</a>`;
  const dlg = document.createElement('dialog');
  dlg.className = 'sheet';
  dlg.setAttribute('aria-labelledby', 'more-title');
  const camps = visibleCampuses();
  mount(dlg, html`<div class="sheet-body">
    <div class="sheet-head"><h2 id="more-title">More</h2><button type="button" class="icon-btn" data-close aria-label="Close">${icon('x')}</button></div>
    ${(() => {
      const mine = profileLink();
      const who = html`${avatar({ first_name: state.me.name, photo: state.me.photo })}<span class="sheet-me-text"><b>${state.me.name}</b><span class="muted small">${mine ? 'My profile' : NOT_LINKED_NOTE}</span></span>`;
      return mine ? html`<a class="sheet-me" href="${mine}" data-profile>${who}${icon('forward', 'ic chev')}</a>` : html`<div class="sheet-me off">${who}</div>`;
    })()}
    ${camps.length > 1 ? html`<label class="field">Campus<select data-campus></select></label>` : ''}
    ${groups.map((g) => html`<section aria-label="${g.group || 'Everyday'}"><div class="sheet-group">${g.group || 'Everyday'}</div><div class="sheet-tiles">${g.items.map(tile)}</div></section>`)}
    <div class="sheet-group">Appearance <span class="muted small">On this device</span></div>
    <div class="seg" role="group" aria-label="Appearance, on this device">${THEMES.map(([v, label]) => html`<button type="button" data-theme-pick="${v}" aria-pressed="${String(deviceTheme() === v)}" class="${deviceTheme() === v ? 'on' : ''}">${label}</button>`)}</div>
    <div class="sheet-foot">
      ${can('admin') ? html`<a href="#/settings">${icon('settings')} Settings</a>` : ''}
      <a href="#/help">${icon('info')} Help</a>
      <a href="#/feedback">${icon('bulb')} Feedback</a>
      ${twoStepOn() ? html`<button type="button" data-new-phone>${icon('lock')} ${twoStepLabel(state.me.mfa)}</button>` : ''}
      <button type="button" data-delete-account>${icon('trash')} Delete my account</button>
      <button type="button" data-logout>${icon('logout')} Sign out</button>
    </div>
  </div>`);
  document.body.append(dlg);
  const csel = dlg.querySelector('[data-campus]');
  if (csel) { fillCampusSelect(csel); csel.onchange = () => pickCampus(csel.value); }
  paintBadges(dlg);
  const close = () => dlg.close();
  dlg.addEventListener('close', () => { dlg.remove(); window.removeEventListener('hashchange', close); });
  window.addEventListener('hashchange', close);
  dlg.addEventListener('click', (e) => {
    if (e.target === dlg || e.target.closest('[data-close]') || e.target.closest('a')) return close();
    const pick = e.target.closest('[data-theme-pick]');
    if (pick) {
      window.mbTheme?.set(pick.dataset.themePick);
      dlg.querySelectorAll('[data-theme-pick]').forEach((b) => { const on = b === pick; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); });
    }
    if (e.target.closest('[data-delete-account]')) { close(); openDeleteAccountDialog(); return; }
    if (e.target.closest('[data-new-phone]')) { close(); openTwoStep(state.me.mfa); return; }
    if (e.target.closest('[data-logout]')) signOut();
  });
  dlg.showModal();
}

// Where "My profile" goes. Leaders and above open their own People page (GET /people/:id needs leader, and there is no
// self-access on it, so below that we never point at it). Volunteers go to My info in the member app, where they
// already edit their own details. An account with no linked person has nowhere to go yet (null).
function profileLink() {
  const id = state.me.personId;
  if (!id) return null;
  return can('leader') ? `#/people/${id}` : '/app/#/my-info';
}
const NOT_LINKED_NOTE = 'Your account isn’t linked to a person yet. The office can connect it.';

// The signed-in person's menu: my profile, appearance and sign out.
// On phones the sidebar is hidden, so the same menu also sits in the top bar.
function drawMe(open = false, sel = '[data-me]', focus = null) {
  if (sel === '[data-me]' && !open) drawMe(false, '[data-me-top]');
  const box = $(sel);
  const mine = profileLink();
  mount(box, html`<button type="button" class="me-btn" data-me-btn aria-haspopup="menu" aria-expanded="${String(open)}" aria-label="${state.me.name}, ${state.me.role}. Your menu">${avatar({ first_name: state.me.name, photo: state.me.photo })}<span class="small">${state.me.name}<br><span class="muted">${state.me.role}</span></span></button>
    ${open ? html`<div class="menu" role="menu" aria-label="Your menu">
      ${mine ? html`<a role="menuitem" href="${mine}" data-profile>${icon('user')} My profile</a>`
        : html`<button type="button" role="menuitem" aria-disabled="true" data-profile-off aria-describedby="me-note">${icon('user')} My profile</button><p class="menu-note small muted" id="me-note">${NOT_LINKED_NOTE}</p>`}
      <hr><div class="menu-head">Appearance <span class="muted small">On this device</span></div>
      ${THEMES.map(([v, label]) => html`<button type="button" role="menuitemradio" aria-checked="${String(deviceTheme() === v)}" data-theme-pick="${v}" class="${deviceTheme() === v ? 'on' : ''}">${deviceTheme() === v ? icon('check') : html`<span style="width:17px"></span>`}${label}</button>`)}
      <hr>${twoStepOn() ? html`<button type="button" role="menuitem" data-new-phone>${icon('lock')} ${twoStepLabel(state.me.mfa)}</button>` : ''}<button type="button" role="menuitem" data-delete-account>${icon('trash')} Delete my account</button>
      <button type="button" role="menuitem" data-logout>${icon('logout')} Sign out</button>
    </div>` : ''}`);
  const close = (refocus) => { drawMe(false, sel); if (refocus) $(sel).querySelector('[data-me-btn]')?.focus(); };
  box.onclick = async (e) => {
    // Keep the document listener below from closing the menu we're about to redraw.
    e.stopPropagation();
    if (e.target.closest('[data-profile-off]')) return; // disabled: the note beside it says why
    if (e.target.closest('[data-profile]')) return close(false); // the link itself navigates
    const pick = e.target.closest('[data-theme-pick]');
    if (pick) {
      window.mbTheme?.set(pick.dataset.themePick);
      return drawMe(true, sel, `[data-theme-pick="${deviceTheme()}"]`);
    }
    if (e.target.closest('[data-logout]')) {
      return signOut();
    }
    if (e.target.closest('[data-delete-account]')) { close(false); return openDeleteAccountDialog(); }
    if (e.target.closest('[data-new-phone]')) { close(false); return openTwoStep(state.me.mfa); }
    if (e.target.closest('[data-me-btn]')) { if (open) close(true); else drawMe(true, sel, '[data-profile], [data-profile-off]'); }
  };
  box.onkeydown = (e) => {
    const items = [...box.querySelectorAll('.menu [role^="menuitem"]')];
    if (e.key === 'Escape' && open) { e.preventDefault(); e.stopPropagation(); return close(true); }
    if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && items.length) {
      e.preventDefault();
      const i = items.indexOf(document.activeElement);
      items[(i + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length].focus();
    }
    if (e.key === 'Tab' && open) setTimeout(() => { if (!box.contains(document.activeElement)) drawMe(false, sel); });
  };
  if (focus) box.querySelector(focus)?.focus();
  // Never let the menu run off the screen, whatever the layout puts the avatar next to.
  const menu = box.querySelector('.menu');
  if (menu) {
    const r = menu.getBoundingClientRect();
    const shift = r.left < 8 ? 8 - r.left : r.right > innerWidth - 8 ? innerWidth - 8 - r.right : 0;
    if (shift) menu.style.transform = `translateX(${shift}px)`;
  }
}
document.addEventListener('click', (e) => {
  if (!e.target.closest('[data-me], [data-me-top]') && document.querySelector('[data-me] .menu, [data-me-top] .menu')) drawMe(false);
});

// Pages whose forms must not open by URL for people the server would refuse anyway (the server guards
// hold; this just shows the normal refusal instead of a form or an error).
const PAGE_RULES = {
  // The same minimums the server's guards use for each page's own data (the server still decides; this just shows the kind refusal first).
  people: () => can('leader'), person: () => can('leader'), team: () => can('leader'), connect: () => can('leader'), schedule: () => can('leader'), attendance: () => can('leader'),
  templates: () => can('leader'), template: () => can('leader'), events: () => can('staff'), event: (me) => can('staff') || me.calendarEditor || me.canSuggestEvent || me.canPlanEvents, forms: () => can('staff'), stations: () => can('staff'),
  calendar: (me) => me.canCalendar, away: () => can('leader'), studies: (me) => me.studies || can('staff') || state.teachesStudies, 'take-attendance': (me) => me.attendance || can('leader'), giving: (me) => me.finance, media: () => can('staff'), 'media-item': () => can('staff'), settings: () => can('admin'), appbuilder: (me) => me.appEditor, website: (me) => me.siteEditor, announcements: (me) => me.announce || can('admin'), classes: (me) => can('staff') || me.courses || state.managesClasses };

// The one "No access" screen, used for every page someone may not open (a typed address, an old link, or the server saying no).
export function noAccessScreen(message = 'If you think you should, ask an admin.') {
  return html`<div class="empty no-access" role="status">${icon('lock', 'ic no-access-ic')}<h2>You don’t have access to this page</h2><p>${message}</p><a class="btn" href="#/">${icon('home')} Back to Home</a></div>`;
}
function showNoAccess(content, page) {
  setTitle('No access');
  mount(content, noAccessScreen(page === 'giving'
    ? (can('admin') ? 'Giving is private. It needs the Finance switch on your account (Settings → Sign-in & accounts). Admins don’t get it automatically.' : 'Giving is private. It needs the Finance switch on your account. Ask an admin if you think you should have it.')
    : undefined));
}

let renderSeq = 0;
async function route() {
  const path = (location.hash.slice(1) || '/').split('?')[0];
  // The page editor takes the whole screen (it sets this class); moving between two pages inside it keeps the class, so the Hub doesn't flash.
  if (!path.startsWith('/website/edit/')) document.body.classList.remove('site-editing');
  if (path !== '/feedback') {
    if (path !== state.lastPath) state.prevPath = state.lastPath; // where the editor's Close goes back to
    state.lastPath = path; // so feedback says which page it was about
  }
  const seq = ++renderSeq;
  const hit = ROUTES.map(([re, page]) => [path.match(re), page]).find(([m]) => m);
  const content = $('[data-content]');
  // The sidebar follows the route: into the area that owns it, or back to the top level. (Only when the route
  // changes, so choosing "Back" on the same page isn't undone by a campus change.)
  if (path !== sidePath) {
    const wasSite = inSiteSpace(sidePath);
    sidePath = path;
    const a = areaOfPath(path);
    const next = a && a.items.length > 1 ? a.key : null;
    // The Website menu is redrawn on every move inside it (to mark where you are) and when you leave it.
    if (next !== sideArea || wasSite || inSiteSpace(path)) { sideArea = next; drawNav(); }
  }
  markActive(path);
  // On a page that lives under More, light up More so people know where they are.
  document.querySelector('[data-more]')?.classList.toggle('on', !document.querySelector('[data-bottomnav] a.on'));
  if (!hit) { setTitle('Not found'); mount(content, html`<div class="empty">That page doesn’t exist.</div>`); return; }
  const [m, page] = hit;
  if (PAGE_RULES[page] && !PAGE_RULES[page](state.me)) { showNoAccess(content, page); return; }
  try {
    const mod = await import(`./pages/${page}.js`);
    if (seq !== renderSeq) return;
    // A fresh element per page, so one page's event handlers never leak into the next.
    const pageEl = document.createElement('div');
    content.replaceChildren(pageEl);
    await mod.default(pageEl, ...m.slice(1));
  } catch (e) {
    if (seq !== renderSeq) return;
    // The server said no (a page the menu never offered this account): the same kind screen, not an error.
    if (e.status === 403) { showNoAccess(content, page); return; }
    setTitle('Something went wrong');
    mount(content, html`<div class="alert bad">${e.message}</div>`);
    fail(e);
  }
  window.scrollTo(0, 0);
}

boot();
