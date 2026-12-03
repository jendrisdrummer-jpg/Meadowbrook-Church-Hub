// The member app: what's on it comes from the dashboard's App Builder. Anyone can use it;
// signing in adds the person's serving schedule, service plans and notifications.
import { get, post, patch, html, raw, mount, icon, avatar, displayName, fmtDate, fmtTime, toast, fail, dialog, formData, options, scrollBehavior, fieldError, clearFieldErrors } from '../lib.js';
import { timeline } from '../plan.js';
import { drawSchedule, drawNotifyCard, declineAssignment } from '../myschedule.js';
import { signOutRequest, loadDisablePush } from '../signout.js';
import { isIOS, isMobile, isInstalled, inShell, canPromptInstall, promptInstall, currentSubscription, pushSupported, enableGuestPush, disableGuestPush } from '../push.js';
import { openChat } from '../chat.js';
import { taskList, taskPage } from '../tasks.js';
import { giveForm, giveThanks, myGiving } from '../give.js';
import { homeGrid, tickCountdowns, hubHref } from './widgets.js';
import { editHome } from './home-edit.js';
import { eventsPage, eventPage } from './events.js';
import { fileChips, songTitle, wireSongSheets } from '../songfiles.js';
import { watchPage, videoPage } from './watch.js';
import { wireShellLinks } from './shell.js';
import { helpList } from '../help-content.js';
import { groupLabels, lowerLabel } from '../lib.js';
import { formPage } from './forms.js';
import { myInfoPage } from './myinfo.js';
import { myTeamsPage } from './my-teams.js';
import { peoplePage } from './people.js';
import { myClassesList, classPage, stepPage } from './classes.js';
import { setCourseLabels, coursesLc } from '../labels.js';
import { loadThisWeek } from './thisweek.js';
import { homeFor, customiseHome, syncLayout } from './customise.js';
import { lastSunday } from './staff-cards.js';
import { greetingForHour, greetingName } from '../greeting.js';
import { deleteAccountPage } from '../delete-account.js';
import { attendancePage } from './attendance.js';
import { wirePullToRefresh } from './pull-refresh.js';
import { canTakeAttendance } from './attendance-pick.js';

const $ = (s) => document.querySelector(s);
// Inside the iPhone shell the app already moves the web view below the status bar, so Home doesn't add the safe-area inset a second
// time (member.css, --m-inset). Setting localStorage mb.inset to 'env' turns that off, for the real-phone check.
let insetOverride = null;
try { insetOverride = localStorage.getItem('mb.inset'); } catch { /* private window */ }
if (inShell && insetOverride !== 'env') document.documentElement.classList.add('in-shell');
let app; // { church_name, brand_color, config, times, campuses, user, hub_url }
// Only inside the App Builder's own frame; opened on its own, ?preview does nothing.
const preview = new URLSearchParams(location.search).has('preview') && window.parent !== window;
// In the App Builder, the preview's home screen can be rearranged (?preview=1&edit=1).
const editing = preview && new URLSearchParams(location.search).has('edit');
// "Preview as a guest" inside the App Builder: draw the signed-out view without signing anyone out.
// Only inside the builder's own iframe, and it only ever hides things (user becomes null here, in
// this page; the server never hears about it), so it can't be used to see or do anything more.
const previewGuest = new URLSearchParams(location.search).get('preview') === 'guest' && window.parent !== window;
// "Preview as a member": the same idea, for leaders (an admin building the app sees leader cards otherwise).
const previewMember = new URLSearchParams(location.search).get('preview') === 'member' && window.parent !== window;
// "See it as" a level (visitor, waiting, volunteer, leader, staff, admin): like the two above it only ever hides things. The role
// is never raised above the account's own, and nothing is sent to the server.
const previewLevel = window.parent !== window ? new URLSearchParams(location.search).get('preview') : null;
let selectedWidget = null;

const ROLES = ['volunteer', 'leader', 'staff', 'admin'];
const atLeast = (role) => app.user && ROLES.indexOf(app.user.role) >= ROLES.indexOf(role);
// An account that isn't linked to a person yet (app.account) sees the church the way a visitor does:
// the sections about people, schedules, chat and tasks are hidden, and a kind note says why.
const LOCKED_TABS = ['serve', 'chat', 'tasks'];
const LOCKED_WIDGETS = ['serving', 'tasks', 'thisweek'];
const LOCKED_PAGES = ['plan', 'classes', 'my-info', 'inbox', 'giving', 'tasks', 'chat', 'form', 'groups', 'attendance', 'my-teams', 'find-people'];
// The bottom bar. Signed-in people get the church's tabs. Visitors and accounts still waiting to be connected have no use for
// Serve, Chat or Tasks, so those drop off and Events and Give come on (room allowing): Home, Events, Watch, Give, More.
function tabs() {
  const on = app.config.tabs.filter((t) => t.on);
  if (app.user) return on;
  const list = on.filter((t) => !LOCKED_TABS.includes(t.type));
  const add = (type, at) => {
    const t = app.config.tabs.find((x) => x.type === type);
    if (t && !list.some((x) => x.type === type) && list.length < 5) list.splice(at(), 0, { ...t, on: true });
  };
  add('events', () => list.findIndex((t) => t.type === 'home') + 1);
  add('give', () => Math.max(0, list.length - 1));
  return list;
}
// The tab to light up for a screen: its own when it's on the bar, otherwise More (where it's listed).
const barId = (t) => (t && tabs().some((x) => x.id === t.id) ? t.id : 'more');
const signInHref = (back) => `/login?next=${encodeURIComponent(`/app/#${back}`)}`;

// Light/dark is per device: theme.js already applied this browser's choice (or "device", which follows the
// phone's light or dark setting). Only the brand colour comes from the church.
function applyTheme() {
  const root = document.documentElement;
  if (/^#[0-9a-f]{6}$/i.test(app.brand_color)) root.style.setProperty('--accent', app.brand_color);
  try {
    localStorage.setItem('mb.accent', app.brand_color);
  } catch { /* private window */ }
}

// A detail screen (anything deeper than a tab) shows one "Back" at the top left. It steps back through
// the app's own history when there is some, otherwise goes up to its parent tab. `idx` counts how many
// screens deep this tab's history is (kept in history.state so Back and the swipe gesture agree).
let backTo = null;
let idx = Number(history.state?.idx) || 0;
let renderedAt = Date.now();
function trackHistory() {
  const s = history.state?.idx;
  if (Number.isInteger(s)) idx = s;
  else { idx += 1; history.replaceState({ ...history.state, idx }, ''); }
}

// Every screen's title bar ends with the bell and, to its right, the chat button.
let focusTitleNext = false; // set when the person moves to another screen, so keyboard and screen reader users land at its title
function setTitle(title, actions = '', { eyebrow = '', heading = null } = {}) {
  const h = $('[data-title]');
  if (heading) mount(h, heading); else h.textContent = title;
  const e = $('[data-eyebrow]');
  if (typeof eyebrow === 'string') e.textContent = eyebrow; else mount(e, eyebrow);
  e.hidden = !eyebrow;
  if (focusTitleNext) { focusTitleNext = false; h.focus({ preventScroll: true }); }
  document.title = `${title} · ${app.church_name}`;
  mount($('[data-back]'), backTo ? html`<a class="m-back" href="${backTo}" data-go-back>${icon('back')}<span>Back</span></a>` : '');
  mount($('[data-actions]'), html`${actions}${headerButtons()}`);
  refreshChatBadge();
}

async function boot() {
  app = await get('/app/config');
  setCourseLabels(app); // the church's word for classes (Settings → Church)
  if (previewGuest || previewLevel === 'visitor') app.user = null;
  if (previewMember && app.user) app.user = { ...app.user, role: 'volunteer', switches: {} };
  if (previewLevel === 'waiting' && app.user) app.user = { ...app.user, limited: true, switches: {} };
  if (['volunteer', 'leader', 'staff', 'admin'].includes(previewLevel) && app.user) app.user = { ...app.user, role: ROLES[Math.min(ROLES.indexOf(app.user.role), ROLES.indexOf(previewLevel))], ...(previewLevel === 'volunteer' ? { switches: {} } : {}) };
  applyTheme();
  if (app.user?.limited) {
    app.account = app.user;
    app.user = null; // from here on the app draws the visitor view; the server already treats this account that way
    app.config = { ...app.config, home: app.config.home.filter((w) => !LOCKED_WIDGETS.includes(w.type)) };
    if (!preview) post('/me/link-request', {}).catch(() => {}); // tells the office once a week; nothing links by itself
  }
  if (!Number.isInteger(history.state?.idx)) history.replaceState({ ...history.state, idx }, '');
  window.addEventListener('hashchange', () => { trackHistory(); focusTitleNext = true; route(); });
  document.addEventListener('click', (e) => {
    const a = e.target.closest('[data-go-back]');
    if (!a) return;
    e.preventDefault();
    if (idx > 0) return history.back();
    history.replaceState({ idx: 0 }, '', a.getAttribute('href'));
    route();
  });
  // Coming back to the app after a while: show fresh information. Not while someone is typing.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible' || preview || Date.now() - renderedAt < 60e3) return;
    if (document.querySelector('dialog[open]') || document.activeElement?.matches?.('input, textarea, select')) return;
    route();
  });
  // The App Builder's preview reloads this with fresh settings.
  window.addEventListener('message', (e) => {
    if (e.origin !== location.origin || e.data?.type !== 'app-config') return;
    app.config = e.data.config;
    selectedWidget = e.data.selected ?? null;
    // Redrawing just the home screen keeps the scroll position while arranging it.
    const onHome = homeShown && e.data.keepScroll;
    if (onHome) return homeShown();
    route();
  });
  // A picture that won't load shows the tidy placeholder (error events don't bubble, so listen while capturing).
  document.addEventListener('error', (e) => { if (e.target?.matches?.('img.w-probe')) e.target.closest('.w')?.classList.add('w-broken'); }, true);
  if (preview) parent.postMessage({ type: 'app-ready' }, location.origin);
  if ('serviceWorker' in navigator && !preview) {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
    navigator.serviceWorker.addEventListener('message', (e) => { if (e.data?.type === 'navigate') location.href = e.data.url; });
  }
  wireShellLinks();
  syncLayout(app).catch(() => {});
  if (!preview) {
    // Pull down to refresh (touch), and the same action as a button for screen readers and keyboards.
    const ptr = wirePullToRefresh({ refresh, enabled: () => !editing });
    const main = $('[data-content]');
    const sr = document.createElement('button');
    sr.type = 'button';
    sr.className = 'm-sr-refresh';
    sr.textContent = 'Refresh this screen';
    sr.onclick = () => ptr.run();
    main.before(sr);
    const liveBox = document.createElement('div');
    liveBox.className = 'sr-only';
    liveBox.setAttribute('role', 'status');
    liveBox.setAttribute('data-live', '');
    main.before(liveBox);
  }
  route();
}

function drawTabs(current) {
  mount($('[data-tabs]'), tabs().map((t) => html`<a href="${t.type === 'link' ? t.url : `#/${t.id}`}" ${t.type === 'link' ? raw('target="_blank" rel="noopener"') : ''} class="${t.id === current ? 'on' : ''}" ${t.id === current ? raw('aria-current="page"') : ''}>${icon(t.icon)}<span>${t.label}</span>${['chat', 'tasks'].includes(t.type) ? html`<span class="nav-badge hidden" data-badge="${t.type}"></span>` : ''}</a>`));
}

// Counts: unread chat messages (chat button, Chat tab) and my tasks due today or late.
async function refreshChatBadge() {
  if (!app.user || preview) return;
  const set = (kind, n) => document.querySelectorAll(`[data-badge="${kind}"]`).forEach((b) => { b.textContent = n > 99 ? '99+' : n; b.classList.toggle('hidden', !n); });
  get('/chats/unread').then((d) => set('chat', d.total)).catch(() => {});
  get('/tasks/summary').then((d) => set('tasks', d.due)).catch(() => {});
}
const chatTab = () => app.config.tabs.find((t) => t.type === 'chat');
const tasksTab = () => app.config.tabs.find((t) => t.type === 'tasks');

// The church's headcount rooms (Settings → Church), the same list the Hub's roll call uses; "Auditorium" if it can't be read.
let areasCache = null;
const headcountAreas = async () => areasCache ||= await get('/settings').then((x) => x.headcount_areas).catch(() => null) || ['Auditorium'];

let seq = 0;
// soft: draw the screen again where it is (pull to refresh, the Refresh button). The new copy is built out of sight next to the
// old one, which stays on screen, and takes its place when it's ready, so there is no blank flash and the scroll position stays.
async function route({ soft = false } = {}) {
  const [path, query] = (location.hash.slice(1) || '/').split('?');
  const parts = path.split('/').filter(Boolean);
  const q = new URLSearchParams(query || '');
  const mine = ++seq;
  renderedAt = Date.now();
  backTo = null;
  const el = document.createElement('div');
  const box = $('[data-content]');
  const old = soft ? box.firstElementChild : null;
  if (old) { el.className = 'm-soft-new'; box.append(el); } else { box.replaceChildren(el); window.scrollTo(0, 0); }
  try {
    // Open to a waiting account too: the person made this sign-in themselves and may ask for it to be deleted.
    if (parts[0] === 'delete-account') { backTo = '#/more'; drawTabs('more'); return await deleteAccountPage(el, { app, setTitle, signInHref, onSignOut: signOutThenHome }); }
    if (app.account) {
      const lockedTab = app.config.tabs.find((t) => t.id === parts[0] && LOCKED_TABS.includes(t.type));
      if (lockedTab || LOCKED_PAGES.includes(parts[0])) { drawTabs('more'); return waitingPage(el); }
    }
    const serveId = app.config.tabs.find((t) => t.type === 'serve')?.id || 'serve';
    if (parts[0] === 'plan' && parts[1]) { backTo = `#/${serveId}${q.get('from') === 'all' ? '?view=all' : ''}`; drawTabs('serve'); return await plan(el, parts[1], q); }
    if (parts[0] === 'help') { backTo = '#/more'; drawTabs('more'); return await helpPage(el); }
    if (parts[0] === 'form' && parts[1]) { backTo = '#/more'; drawTabs('more'); return await formPage(el, parts[1], { app, setTitle, signInHref }); }
    if (parts[0] === 'classes') {
      backTo = parts[2] ? `#/classes/${parts[1]}` : parts[1] ? '#/classes' : '#/more';
      drawTabs('more');
      setTitle(`My ${coursesLc()}`);
      if (!app.user) { location.href = signInHref(`/classes${parts[1] ? `/${parts[1]}` : ''}`); return; }
      if (parts[2]) return await stepPage(el, parts[1], parts[2], { setTitle });
      return await (parts[1] ? classPage(el, parts[1], { setTitle }) : myClassesList(el, { setTitle }));
    }
    if (parts[0] === 'attendance') {
      backTo = parts[1] ? `#/attendance${q.get('date') ? `?date=${q.get('date')}` : ''}` : '#/';
      drawTabs(barId(app.config.tabs.find((t) => t.type === 'home')));
      if (!app.user) { location.href = signInHref('/attendance'); return; }
      setTitle('Take attendance');
      // Same people as the Hub's page (leaders and up, or the Attendance switch); the server checks every request again.
      if (!canTakeAttendance(app.user)) return mount(el, html`<div class="m-empty">${icon('check')}<p>Taking attendance is for leaders and the attendance team. If you’d like to help count on Sundays, ask the church office.</p></div>`);
      return await attendancePage(el, parts.slice(1), q, { setTitle, isLeader: atLeast('leader'), areas: headcountAreas });
    }
    if (parts[0] === 'find-people') {
      // Leaders' People lookup (Quick actions → People): Home is the parent of the search, the search of a person's card. A visitor signs in first.
      backTo = parts[1] ? '#/find-people' : '#/';
      drawTabs(barId(app.config.tabs.find((t) => t.type === 'home')));
      if (!app.user) { location.href = signInHref('/find-people'); return; }
      return await peoplePage(el, { app, setTitle, id: parts[1] });
    }
    if (parts[0] === 'groups') { backTo = '#/more'; drawTabs('more'); return await groupsPage(el); }
    if (parts[0] === 'my-teams') {
      // Leaders' own screen (Quick actions → Schedule). Home is its parent; a visitor is asked to sign in first.
      backTo = '#/';
      drawTabs(barId(app.config.tabs.find((t) => t.type === 'home')));
      if (!app.user) { location.href = signInHref('/my-teams'); return; }
      return await myTeamsPage(el, { app, setTitle });
    }
    if (parts[0] === 'my-info') { backTo = '#/more'; drawTabs('more'); return await myInfoPage(el, { app, setTitle, signInHref }); }
    if (parts[0] === 'inbox') { backTo = '#/more'; drawTabs('more'); return await inbox(el); }
    if (parts[0] === 'giving') {
      backTo = '#/more';
      drawTabs('more');
      setTitle('My giving');
      if (!app.user) { location.href = signInHref('/giving'); return; }
      return await myGiving(el);
    }
    if (parts[0] === 'give') {
      const t = app.config.tabs.find((x) => x.type === 'give') || { id: 'give', label: 'Give' };
      drawTabs(barId(t));
      return await give(el, t, q);
    }
    if (parts[0] === 'events' && parts[1]) {
      const t = app.config.tabs.find((x) => x.type === 'events');
      backTo = `#/${t?.id || 'events'}`;
      drawTabs(barId(t));
      return await eventPage(el, parts[1], q, { app, setTitle, signInHref });
    }
    const wt = app.config.tabs.find((x) => x.type === 'watch') || { id: 'watch', label: 'Watch', on: false };
    if (parts[1] && (parts[0] === 'watch' || parts[0] === wt.id)) { backTo = `#/${wt.id}`; drawTabs(barId(wt)); return await videoPage(el, wt, parts[1], q, { setTitle }); }
    if (parts[0] === 'tasks') { if (parts[1]) backTo = '#/tasks'; drawTabs(barId(tasksTab())); return await tasks(el, tasksTab() || { label: 'Tasks' }, parts[1], q); }
    if (parts[0] === 'chat') { drawTabs(barId(chatTab())); return await chat(el, chatTab() || { label: 'Chat' }, parts[1]); }
    // Tabs that are off still open (from the More tab or a home screen button).
    const tab = app.config.tabs.find((t) => t.id === parts[0] && t.type !== 'link') || tabs()[0];
    drawTabs(barId(tab));
    await (PAGES[tab.type] || page)(el, tab, q);
  } catch (e) {
    if (mine !== seq) return;
    // A refresh that fails (offline) leaves what was on screen alone.
    if (old?.isConnected) { el.remove(); toast('We couldn’t refresh just now. Check your connection and try again.', 'bad'); return; }
    setTitle('Something went wrong');
    mount(el, html`<div class="alert bad">${e.message}</div>`);
  } finally {
    if (old && mine === seq && el.isConnected) { old.remove(); el.classList.remove('m-soft-new'); }
  }
}

// ---------------------------------------------------------------- refresh (pull down, or the Refresh button)
const live = (msg) => { const l = $('[data-live]'); if (l) l.textContent = msg; };
async function refresh() {
  if (preview) return;
  live('Refreshing');
  await route({ soft: true });
  live('Updated');
  setTimeout(() => live(''), 2500);
}

// ---------------------------------------------------------------- waiting to be connected
const waitingNote = () => html`<div class="card m-waiting" data-waiting>${icon('user')}
  <h2 style="margin:0">Almost there</h2>
  <p style="margin:0">${app.account.linked ? 'Thanks for signing up! Someone from the church office will confirm it soon.' : 'Your account isn’t connected to your church profile yet. Someone from the church office will connect it soon.'}</p>
  <p class="muted small" style="margin:0">Until then you can see what’s open to everyone: events, messages and service times. There’s nothing else you need to do.</p></div>`;

function waitingPage(el) {
  setTitle('Almost there');
  mount(el, html`${waitingNote()}<div class="card"><div class="row"><span class="small">Signed in as <b>${app.account.name}</b></span><span class="spacer"></span><button class="btn small ghost" data-logout>Sign out</button></div></div>`);
  el.onclick = (e) => { if (e.target.closest('[data-logout]')) signOutThenHome(); };
}

async function signOutThenHome() {
  await signOutRequest({ disable: await loadDisablePush() });
  location.href = '/app/';
}

// ---------------------------------------------------------------- home
// The top of Home: today's date and a greeting for a signed-in person, "Welcome" and the church's name for a visitor.
function homeHeading() {
  const now = new Date();
  const date = html`<span class="d-long">${now.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })}</span><span class="d-short">${now.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })}</span>`;
  if (app.user) {
    const name = greetingName(app.user.name);
    return { title: app.church_name, eyebrow: date, heading: html`${greetingForHour(now.getHours())}${name ? html`, <em>${name}</em>` : ''}` };
  }
  return { title: app.church_name, eyebrow: 'Welcome', heading: html`${app.church_name}` };
}

// One card for every request waiting on the person, each with its own Accept and Can't make it. It appears by itself, first, and is
// not one of the cards that can be hidden.
function replyCard(waiting) {
  if (!waiting.length) return '';
  return html`<section class="m-reply m-reply-card" aria-labelledby="reply-h" data-reply><h2 id="reply-h">${icon('alert')} Please reply${waiting.length > 1 ? html` <span class="m-reply-n">${waiting.length} requests</span>` : ''}</h2>
    ${waiting.map((a) => html`<div class="m-req"><a class="m-req-what" href="#/plan/${a.service_id}"><b>${a.position}${a.team ? ` · ${a.team}` : ''}</b>
        <span>${fmtDate(a.starts_at, { weekday: 'short', month: 'short', day: 'numeric' })} · ${fmtTime(a.starts_at)}${a.campus && app.campuses.length > 1 ? ` · ${a.campus}` : ''}</span></a>
      <div class="m-reply-actions"><button class="btn small primary" data-accept="${a.id}">Accept</button><button class="btn small" data-decline="${a.id}">Can’t make it</button></div></div>`)}
  </section>`;
}

let homeShown = null; // redraws the home screen in place (App Builder preview)
async function home(el, tab) {
  const head = homeHeading();
  const signIn = !app.user && !app.account && !preview ? html`<a class="btn small primary m-signin" href="${signInHref('/')}">Sign in</a>` : '';
  setTitle(head.title, signIn, head);
  // Only the cards this person may see, in their own order. The App Builder preview shows the church's order.
  let cards = homeFor(app, { all: preview });
  const has = (type) => cards.some((w) => w.type === type);
  const leader = atLeast('leader');
  // The Please reply card needs the schedule whether or not a card on Home would show it.
  const mine = app.user?.linked && (!preview || has('serving') || has('thisweek')) ? await get('/my/schedule').catch(() => null) : null;
  const myTasks = has('tasks') && app.user && !preview ? await get('/tasks?view=mine').catch(() => []) : [];
  const week = has('thisweek') ? await loadThisWeek(app, { preview }) : null;
  const events = has('events') ? await get('/events?limit=6').catch(() => []) : [];
  const watching = has('sermon') ? await get('/watch').catch(() => null) : null;
  // Leaders' cards read the same dashboard the hub's Home does; it decides what this account gets back.
  const dash = leader && (has('attention') || has('weekservices')) ? await get('/dashboard').catch(() => null) : null;
  // Staff and admin cards read what the hub's own pages do: attendance by campus (Attendance, leaders and up) and the Home summary
  // (Bible studies and groups). Each is checked on the server for this account and its campuses; whatever can't be read hides its card.
  const staffCards = atLeast('staff') && !previewMember;
  const staff = staffCards ? {
    attendance: has('lastsunday') ? await get('/attendance/summary?weeks=4').then(lastSunday).catch(() => null) : null,
    glance: has('biblestudies') || has('lifegroups') ? await get('/dashboard/glance').then((r) => Object.fromEntries((r.cards || []).map((c) => [c.key, c]))).catch(() => null) : null,
  } : null;
  const draw = () => {
    const ctx = { app, mine, week, tasks: myTasks, events, dash, staff, sermon: watching?.items[0], live: watching?.live, edit: editing, signInHref, videoEmbed };
    const waiting = !editing && !preview ? (mine?.assignments || []).filter((a) => a.status === 'pending').sort((a, b) => a.starts_at.localeCompare(b.starts_at)) : [];
    const custom = app.user && !app.account && !preview && !editing;
    mount(el, html`${app.account ? waitingNote() : ''}${installBanner()}${replyCard(waiting)}${homeGrid(cards, ctx)}${editing && !cards.length ? html`<p class="muted" style="text-align:center">Add a card from the list on the left.</p>` : ''}
      ${custom ? html`<button class="btn small ghost m-cust-btn" data-customise>${icon('settings')} Customise Home</button>` : ''}`);
    if (editing) editHome(el.querySelector('[data-grid]'), app.config.home, selectedWidget);
  };
  tickCountdowns(el);
  draw();
  // A new config from the builder (or another level to see it as) changes which cards this person gets.
  homeShown = () => { if (!el.isConnected) return route(); cards = homeFor(app, { all: preview }); draw(); };
  el.onclick = async (e) => {
    const b = e.target.closest('button');
    if (!b || editing) return;
    e.preventDefault();
    try {
      if (b.dataset.done) { await patch(`/tasks/${b.dataset.done}`, { done: true }); toast('Done!'); refreshChatBadge(); return home(el, tab); }
      if (b.dataset.accept) { await patch(`/assignments/${b.dataset.accept}`, { status: 'accepted' }); toast('Thanks for serving!'); home(el, tab); }
      if (b.dataset.decline) { if (await declineAssignment(b.dataset.decline)) home(el, tab); }
      if (b.matches('[data-install-now]')) { await promptInstall(); home(el, tab); }
      if (b.matches('[data-hide-banner]')) { localStorage.setItem('mb.app.banner', '1'); home(el, tab); }
      if (b.matches('[data-customise]')) await customiseHome(app, { done: () => home(el, tab) });
    } catch (err) { fail(err); }
  };
}

function installBanner() {
  let hidden = false;
  try { hidden = localStorage.getItem('mb.app.banner') === '1'; } catch { /* ignore */ }
  if (preview || hidden || isInstalled() || !isMobile) return '';
  return html`<div class="m-banner">${icon('phone')}<span class="grow">Add the ${app.church_name} app to your home screen.</span>
    ${canPromptInstall() ? html`<button class="btn small primary" data-install-now>Add</button>` : html`<a class="btn small primary" href="#/more?install=1">How</a>`}
    <button class="icon-btn" data-hide-banner aria-label="Hide">${icon('x')}</button></div>`;
}

// YouTube links become an embedded player; anything else is opened as a link.
function videoEmbed(url) {
  if (!url) return '';
  let u;
  try { u = new URL(url); } catch { return ''; }
  const host = u.hostname.replace(/^www\.|^m\./, '');
  if (host === 'youtu.be') return `https://www.youtube.com/embed/${u.pathname.slice(1)}`;
  if (host === 'youtube.com') {
    const ch = u.pathname.match(/^\/channel\/([\w-]+)/);
    if (ch) return `https://www.youtube.com/embed/live_stream?channel=${ch[1]}`;
    const live = u.pathname.match(/^\/(?:live|embed)\/([\w-]+)/);
    if (live) return `https://www.youtube.com/embed/${live[1]}`;
    if (u.searchParams.get('v')) return `https://www.youtube.com/embed/${u.searchParams.get('v')}`;
  }
  if (host === 'vimeo.com' && /^\/\d+/.test(u.pathname)) return `https://player.vimeo.com/video${u.pathname}`;
  return '';
}

// ---------------------------------------------------------------- serve (sign-in)
async function serve(el, tab, q) {
  setTitle(tab.label);
  if (!app.user) {
    mount(el, html`<div class="card m-big-action">${icon('calendar')}<h2 style="margin:0">See when you’re serving</h2>
      <p class="muted" style="margin:0">Sign in to accept or decline, add dates you’ll be away, and see the order of service.</p>
      <a class="btn primary" href="${signInHref(`/${tab.id}`)}">Sign in</a></div>`);
    return;
  }
  // Two views: my own schedule, or every service (any campus) to look up a plan and who's serving.
  const all = q.get('view') === 'all';
  const switcher = html`<div class="seg m-seg"><a href="#/${tab.id}" class="${all ? '' : 'on'}" ${all ? '' : raw('aria-current="page"')}>My schedule</a><a href="#/${tab.id}?view=all" class="${all ? 'on' : ''}" ${all ? raw('aria-current="page"') : ''}>All services</a></div>`;
  if (all) return allServices(el, tab, switcher);
  if (!app.user.linked) {
    mount(el, html`${switcher}<div class="card"><p>You’re signed in as <b>${app.user.name}</b>. Your account isn’t connected to your record in the church directory yet, so there’s no schedule to show.</p><p>We’ve let the church office know. They’ll connect your account and you’ll see your schedule here; there’s nothing else you need to do.</p><p class="muted small">In the meantime you can look at <a href="#/${tab.id}?view=all">all services</a>.</p></div>`);
    post('/me/link-request', {}).catch(() => {});
    return;
  }
  const decline = q.get('decline');
  if (decline) history.replaceState(history.state, '', `#/${tab.id}`);
  // Notifications are set up under More; here, just a nudge until they're on.
  const sub = await currentSubscription().catch(() => null);
  const on = sub && 'Notification' in window && Notification.permission === 'granted';
  mount(el, html`${switcher}${on || preview || inShell ? '' : html`<a class="m-banner" href="#/more" style="text-decoration:none">${icon('bell')}<span class="grow">Get a notification when you’re scheduled</span>${icon('forward', 'ic small-ic')}</a>`}<div data-schedule></div>`);
  await drawSchedule(el.querySelector('[data-schedule]'), { planHref: (a) => `#/plan/${a.service_id}`, decline });
}

// Every service in a month, at one campus or all: a small calendar, then each day's services.
async function allServices(el, tab, switcher) {
  const remembered = (k, fallback) => { try { return sessionStorage.getItem(k) || fallback; } catch { return fallback; } };
  const remember = (k, v) => { try { sessionStorage.setItem(k, v); } catch { /* private window */ } };
  let month = remembered('mb.app.month', new Date().toLocaleDateString('en-CA').slice(0, 7));
  let campus = Number(remembered('mb.app.campus', '')) || null;
  const today = new Date().toLocaleDateString('en-CA');

  async function draw() {
    const first = `${month}-01`;
    const days = new Date(Number(month.slice(0, 4)), Number(month.slice(5)), 0).getDate();
    const last = `${month}-${String(days).padStart(2, '0')}`;
    const list = (await get(`/services?all=1&from=${first < today && month === today.slice(0, 7) ? today : first}&to=${last}${campus ? `&campus_id=${campus}` : ''}`));
    const byDay = Map.groupBy(list, (x) => x.starts_at.slice(0, 10));
    const label = new Date(`${first}T12:00`).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
    const lead = new Date(`${first}T12:00`).getDay();
    const status = (x) => (x.my_status === 'pending' ? html`<span class="pill warn">Please reply</span>` : x.my_status === 'accepted' ? html`<span class="pill good">You’re serving</span>` : '');
    mount(el, html`${switcher}
      <div class="card m-cal-card">
        <div class="row"><button class="btn small ghost" data-shift="-1" aria-label="Previous month">‹</button><b class="m-cal-title">${label}</b><button class="btn small ghost" data-shift="1" aria-label="Next month">›</button></div>
        ${app.campuses.length > 1 ? html`<div class="m-chips">${[{ id: null, short_name: 'All' }, ...app.campuses].map((c) => html`<button class="chip ${campus === c.id ? 'on' : ''}" data-campus="${c.id ?? ''}">${c.short_name || c.name}</button>`)}</div>` : ''}
        <div class="m-cal">${['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((d) => html`<span class="dow">${d}</span>`)}
          ${Array.from({ length: lead }, () => html`<span></span>`)}
          ${Array.from({ length: days }, (_, i) => {
            const day = `${month}-${String(i + 1).padStart(2, '0')}`;
            const has = byDay.get(day);
            const mine = has?.some((x) => x.my_status && x.my_status !== 'declined');
            return html`<button class="day ${has ? 'has' : ''} ${mine ? 'mine' : ''} ${day === today ? 'today' : ''}" ${has ? '' : 'disabled'} data-day="${day}" aria-label="${fmtDate(day, { weekday: 'long', day: 'numeric', month: 'long' })}${has ? `, ${has.length} ${has.length === 1 ? 'service' : 'services'}${mine ? ', you’re serving' : ''}` : ''}" ${day === today ? raw('aria-current="date"') : ''}>${i + 1}</button>`;
          })}</div>
      </div>
      ${list.length ? [...byDay].map(([day, rows]) => html`<div class="m-day" id="d-${day}"><h3>${fmtDate(day, { weekday: 'long', month: 'long', day: 'numeric' })}</h3>
        <div class="card m-list">${rows.map((x) => html`<a href="#/plan/${x.id}?from=all"><span class="m-svc-time">${fmtTime(x.starts_at)}</span>
          <span class="grow"><b>${x.campus_short || x.campus_name}</b>${x.title || x.series ? html`<br><span class="muted small">${[x.title, x.series].filter(Boolean).join(' · ')}</span>` : ''}</span>${status(x)}</a>`)}</div></div>`)
        : html`<div class="m-empty">${icon('calendar')}<p>No services ${campus ? 'at this campus ' : ''}in ${label}.</p></div>`}`);
  }

  el.onclick = (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.shift) {
      const d = new Date(`${month}-15T12:00`);
      d.setMonth(d.getMonth() + Number(b.dataset.shift));
      month = d.toLocaleDateString('en-CA').slice(0, 7);
      remember('mb.app.month', month);
      draw().catch(fail);
    } else if (b.dataset.campus !== undefined) {
      campus = Number(b.dataset.campus) || null;
      remember('mb.app.campus', campus ?? '');
      draw().catch(fail);
    } else if (b.dataset.day) {
      el.querySelector(`#d-${b.dataset.day}`)?.scrollIntoView({ behavior: scrollBehavior(), block: 'start' });
    }
  };
  await draw();
}

// One service: tabs for the order of service and who's serving (the last choice is remembered),
// with the signed-in person's own spot shown first.
async function plan(el, id, q) {
  setTitle('Service');
  const s = await get(`/services/${id}`);
  const times = timeline(s.items, s.starts_at);
  const fmt = (m) => new Date(2000, 0, 1, 0, Math.round(m)).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const serving = s.positions.filter((p) => p.assignments.some((a) => a.status !== 'declined'));
  const teams = [...Map.groupBy(serving, (p) => p.team_id).values()].map((ps) => ({ id: ps[0].team_id, name: ps[0].team_name, color: ps[0].team_color, positions: ps }));
  const me = app.user?.person_id;
  const mine = serving.filter((p) => p.assignments.some((a) => a.person_id === me && a.status !== 'declined'));
  const saved = (k, fallback) => { try { return localStorage.getItem(k) || fallback; } catch { return fallback; } };
  let view = saved('mb.app.planTab', 'plan');
  let team = null; // team filter on Who's serving

  function draw() {
    try { localStorage.setItem('mb.app.planTab', view); } catch { /* private window */ }
    const shown = team ? teams.filter((t) => t.id === team) : teams;
    mount(el, html`<div class="card"><h2 style="margin:0">${fmtDate(s.starts_at, { weekday: 'long', month: 'long', day: 'numeric' })}</h2>
        <div class="muted">${fmtTime(s.starts_at)} · ${s.campus.name}${s.title ? ` · ${s.title}` : ''}</div>
        ${s.notes ? html`<p class="small" style="white-space:pre-line">${s.notes}</p>` : ''}
        ${mine.length ? html`<div class="m-banner" style="margin:12px 0 0">${icon('check')}<span class="grow">You’re serving: <b>${mine.map((p) => p.name).join(', ')}</b></span></div>` : ''}</div>
      <div class="seg m-seg"><a href="#" data-view="plan" class="${view === 'plan' ? 'on' : ''}" aria-current="${view === 'plan' ? 'true' : 'false'}">Order of service</a><a href="#" data-view="team" class="${view === 'team' ? 'on' : ''}" aria-current="${view === 'team' ? 'true' : 'false'}">Who’s serving</a></div>
      ${view === 'plan'
        ? html`<div class="card">${s.items.length ? s.items.map((i, n) => (i.kind === 'header'
          ? html`<div class="m-plan-row section">${i.title}</div>`
          : html`<div class="m-plan-row"><span class="when">${fmt(times[n].from)}</span><div>${i.kind === 'song' ? songTitle(i) : html`<b>${i.title || 'Item'}</b>`}${i.song_key ? html` <span class="pill">${i.song_key}</span>` : ''}
              ${i.first_name || i.info ? html`<div class="muted small">${[i.first_name ? displayName(i) : '', i.info].filter(Boolean).join(', ')}</div>` : ''}
              ${i.files?.length ? html`<div>${fileChips(i.files, i.song_key)}</div>` : ''}
              ${i.notes ? html`<div class="details">${i.notes}</div>` : ''}</div></div>`))
          : html`<p class="muted" style="margin:0">The order of service isn’t ready yet.</p>`}</div>`
        : html`${teams.length > 1 ? html`<div class="m-chips" style="margin:0 0 10px">${[{ id: null, name: 'All teams' }, ...teams].map((t) => html`<button class="chip ${team === t.id ? 'on' : ''}" data-team="${t.id ?? ''}">${t.color ? html`<span class="dot" style="background:${t.color}"></span> ` : ''}${t.name}</button>`)}</div>` : ''}
          <div class="card">${shown.length ? shown.map((t) => html`<div class="m-team">
            <div class="m-team-name"><span class="dot" style="background:${t.color}"></span>${t.name}</div>
            ${t.positions.map((p) => html`<div class="small m-pos"><b>${p.name}</b> <span class="muted">· ${p.assignments.filter((a) => a.status !== 'declined').map((a) => (a.person_id === me ? html`<b class="is-me">${displayName(a)} (you)</b>` : displayName(a)))
              .reduce((acc, x, i) => (i ? html`${acc}, ${x}` : x), '')}</span></div>`)}</div>`)
          : html`<p class="muted small" style="margin:0">No one has been scheduled yet.</p>`}</div>`}`);
  }

  wireSongSheets(el, () => s.items);
  el.onclick = (e) => {
    const v = e.target.closest('[data-view]');
    if (v) { e.preventDefault(); view = v.dataset.view; return draw(); }
    const t = e.target.closest('[data-team]');
    if (t) { team = Number(t.dataset.team) || null; draw(); }
  };
  draw();
}

// ---------------------------------------------------------------- give, page, link
async function give(el, tab, q) {
  setTitle(tab.label);
  // Built-in giving (Stripe) when it's set up; otherwise the giving link from the App Builder.
  if (app.giving && !preview) {
    if (q?.get('done')) return giveThanks(el, q.get('done'), { again: `#/${tab.id}`, mine: app.user ? '#/giving' : '' });
    giveForm(el, await get('/giving/config'), { returnTo: 'app', mineHref: app.user ? '#/giving' : '' });
    return;
  }
  const url = app.config.give_url;
  mount(el, url
    ? html`<div class="card m-big-action">${icon('heart')}<h2 style="margin:0">Thank you for your generosity</h2>
        <p class="muted" style="margin:0">Give securely online, one time or recurring.</p>
        <a class="btn primary" href="${url}" target="_blank" rel="noopener">Give now ${icon('external')}</a></div>`
    : html`<div class="m-empty">${icon('heart')}<p>${app.demo ? 'Online giving isn’t available in the demo.' : 'Online giving isn’t set up yet.'}</p></div>`);
}

function page(el, tab) {
  setTitle(tab.label);
  mount(el, html`<div class="card m-text">${tab.title ? html`<h2 style="margin:0">${tab.title}</h2>` : ''}<p>${tab.body || ''}</p></div>`);
}

function link(el, tab) {
  setTitle(tab.label);
  mount(el, html`<div class="card m-big-action">${icon(tab.icon)}<a class="btn primary" href="${tab.url}" target="_blank" rel="noopener">Open ${tab.label} ${icon('external')}</a></div>`);
}

// ---------------------------------------------------------------- connect card
function connect(el, tab) {
  setTitle(tab.label);
  const c = app.config.connect;
  const camps = app.campuses;
  mount(el, html`<form class="card m-form" autocomplete="on" novalidate>
    <h2 style="margin:0 0 4px">${c.title}</h2>${c.intro ? html`<p class="muted" style="margin:0 0 14px">${c.intro}</p>` : ''}
    <div class="form">
      <label class="field">First name<input type="text" name="first_name" required autocomplete="given-name"></label>
      <label class="field">Last name<input type="text" name="last_name" autocomplete="family-name"></label>
      <label class="field">Email<input type="email" name="email" autocomplete="email"></label>
      <label class="field">Phone (required)<input type="tel" name="phone" autocomplete="tel" required></label>
      ${camps.length > 1 ? html`<label class="field wide">Campus (required)<select name="campus_id"><option value="">Choose a campus…</option>${camps.map((x) => html`<option value="${x.id}">${x.name}</option>`)}</select></label>` : ''}
    </div>
    <label class="check"><input type="checkbox" name="first_time"> This is my first time here</label>
    ${c.interests.length ? html`<p style="margin:14px 0 0"><b>I’m interested in…</b></p><div class="checks">${c.interests.map((x) => html`<label class="check"><input type="checkbox" name="interest" value="${x}"> ${x}</label>`)}</div>` : ''}
    <label class="field">Prayer request or question (optional)<textarea name="message" rows="3"></textarea></label>
    <input class="m-hp" name="website" tabindex="-1" autocomplete="off" aria-hidden="true">
    <button class="btn primary" style="width:100%;min-height:48px;justify-content:center">Send</button>
  </form>`);
  const f = el.querySelector('form');
  f.onsubmit = async (e) => {
    e.preventDefault();
    if (preview) return toast('This is a preview.');
    clearFieldErrors(f);
    const digits = f.phone.value.replace(/\D/g, '').length;
    if (!f.phone.value.trim()) return fieldError(f.phone, 'Please add a phone number so we can reach you.');
    if (digits < 7) return fieldError(f.phone, 'That phone number doesn’t look right. For example: 555-123-4567.');
    if (f.campus_id && !f.campus_id.value) return fieldError(f.campus_id, 'Please choose the campus you visited.');
    const body = {
      first_name: f.first_name.value, last_name: f.last_name.value, email: f.email.value, phone: f.phone.value,
      campus_id: f.campus_id?.value || camps[0]?.id, first_time: f.first_time.checked, message: f.message.value, website: f.website.value,
      interests: [...f.querySelectorAll('[name=interest]:checked')].map((x) => x.value),
    };
    try {
      await post('/public/connect', body);
      mount(el, html`<div class="card m-big-action">${icon('check')}<h2 style="margin:0">Thank you, ${body.first_name}!</h2><p class="muted" style="margin:0">Someone from our team will be in touch soon.</p><a class="btn" href="#/">Back home</a></div>`);
    } catch (err) { fail(err); }
  };
}

// ---------------------------------------------------------------- more
// Guests can get the church's announcements without an account.
async function guestPushCard(box) {
  const sub = await currentSubscription().catch(() => null);
  const on = Boolean(sub) && 'Notification' in window && Notification.permission === 'granted';
  const draw = (state) => mount(box, html`<h2>Announcements</h2>
    ${inShell ? html`<p class="small" style="margin:0">Notifications aren’t in the phone app yet. Sign in and you’ll still get emails.</p>`
      : !pushSupported() ? html`<p class="small" style="margin:0">${isIOS && !isInstalled() ? 'Add this app to your home screen (Share, then Add to Home Screen), then open it from there to get announcements.' : 'This browser can’t show notifications.'}</p>`
      : state === 'denied' ? html`<p class="small" style="margin:0">Notifications are blocked for this app. Allow them in your phone’s settings, then come back.</p>`
      : state === 'on' ? html`<div class="row"><span class="pill good">${icon('check')} On for this phone</span><span class="spacer"></span><button class="btn small ghost" data-guest-off>Turn off</button></div>`
      : html`<p class="small" style="margin:0 0 10px">Hear from ${app.church_name}: service changes, events and news. No account needed.</p>
        ${app.campuses.length > 1 ? html`<label class="field" style="margin-bottom:12px">Your campus<select data-guest-campus><option value="">All campuses</option>${app.campuses.map((c) => html`<option value="${c.id}">${c.name}</option>`)}</select></label>` : ''}
        <button class="btn primary" data-guest-on>${icon('bell')} Turn on announcements</button>`}`);
  draw(on ? 'on' : 'off');
  box.onclick = async (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    try {
      if (b.matches('[data-guest-on]')) draw(await enableGuestPush(Number(box.querySelector('[data-guest-campus]')?.value) || null));
      if (b.matches('[data-guest-off]')) { await disableGuestPush(); draw('off'); }
    } catch (err) { fail(err); }
  };
}

async function more(el, tab, q) {
  setTitle(tab.label);
  // Tabs that aren't on the bottom bar are listed here (Events too, so it's always reachable).
  const onBar = tabs();
  const extra = app.config.tabs.filter((t) => !onBar.some((x) => x.id === t.id) && t.type !== 'more' && ['page', 'link', 'watch', 'give', 'connect', 'events'].includes(t.type));
  const share = html`<svg class="share-glyph" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 3v12M8 7l4-4 4 4"/><path d="M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7"/></svg>`;
  const showInstall = !isInstalled() && (isMobile || q.get('install'));
  const forms = app.user && !preview ? await get('/forms').catch(() => []) : []; // forms for signed-in people
  const classes = app.user && !preview ? await get('/me/classes').catch(() => []) : []; // only shown to people who are in a class
  mount(el, html`${app.account ? waitingNote() : ''}<div class="card">${app.user
      ? html`<div class="row"><a class="m-me-row" href="#/my-info">${avatar({ first_name: app.user.name, photo: app.user.photo })}<span class="m-me-text"><b>${app.user.name}</b><span class="muted small">My profile</span></span></a><span class="spacer"></span><button class="btn small ghost" data-logout>Sign out</button></div>`
      : app.account ? html`<div class="row"><span class="m-me-text"><b>${app.account.name}</b><span class="muted small">${app.account.linked ? 'Waiting to be confirmed' : 'Waiting to be connected'}</span></span><span class="spacer"></span><button class="btn small ghost" data-logout>Sign out</button></div>`
      : html`<div class="row"><span>Signed out</span><span class="spacer"></span><a class="btn small primary" href="${signInHref('/more')}">Sign in</a></div>`}</div>
    <div class="card m-list">
      ${app.user ? html`<a href="#/my-info">${icon('user')}<span class="grow">My info</span></a>` : ''}
      ${app.user ? html`<button data-customise>${icon('menu')}<span class="grow">Customise Home<span class="muted small" style="display:block">Show, hide and reorder your cards</span></span></button>` : ''}
      ${classes.length ? html`<a href="#/classes">${icon('cap')}<span class="grow">My ${coursesLc()}</span></a>` : ''}
      ${app.user ? html`<a href="#/inbox">${icon('bell')}<span class="grow">Notifications</span></a>` : ''}
      ${app.user && app.giving ? html`<a href="#/giving">${icon('heart')}<span class="grow">My giving</span></a>` : ''}
      ${app.user && !chatTab()?.on ? html`<a href="#/chat">${icon('chat')}<span class="grow">Chat</span><span class="nav-badge hidden" data-badge="chat"></span></a>` : ''}
      <div data-groups style="display:contents"></div>
      ${app.user && !tasksTab()?.on ? html`<a href="#/tasks">${icon('check')}<span class="grow">Tasks</span><span class="nav-badge hidden" data-badge="tasks"></span></a>` : ''}
      ${forms.map((x) => html`<a href="#/form/${x.slug}">${icon('file')}<span class="grow">${x.title}</span></a>`)}
      ${extra.map((t) => html`<a href="${t.type === 'link' ? t.url : `#/${t.id}`}" ${t.type === 'link' ? raw('target="_blank" rel="noopener"') : ''}>${icon(t.icon)}<span class="grow">${t.label}</span></a>`)}
      ${app.campuses.filter((c) => c.address).map((c) => html`<a href="https://maps.google.com/?q=${encodeURIComponent(c.address)}" target="_blank" rel="noopener">${icon('map')}<span class="grow">${c.name}<br><span class="muted small">${c.address}</span></span></a>`)}
      ${app.user ? html`<button data-theme-cycle>${icon('settings')}<span class="grow">Appearance<span class="muted small" style="display:block">On this device</span></span><span class="muted small">${{ light: 'Light', dark: 'Dark', device: 'Match my device' }[window.mbTheme?.get()] || 'Match my device'}</span></button>` : ''}
      ${preview ? '' : html`<button data-refresh>${icon('redo')}<span class="grow">Refresh<span class="muted small" style="display:block">Get the latest on this screen</span></span></button>`}
      ${app.user ? html`<a href="#/help">${icon('info')}<span class="grow">Help</span></a>` : ''}
      ${app.user ? html`<button data-feedback>${icon('chat')}<span class="grow">Send feedback</span></button>` : ''}
      ${atLeast('leader') ? html`<a href="${hubHref(app, '')}">${icon('external')}<span class="grow">Staff dashboard</span></a>` : ''}
    </div>
    ${showInstall ? html`<div class="card"><h2>Get the app</h2>${isIOS
      ? html`<ol class="steps-inline small"><li>Open this page in <b>Safari</b>.</li><li>Tap the Share button ${share}.</li><li>Choose <b>Add to Home Screen</b>.</li></ol>`
      : canPromptInstall() ? html`<button class="btn primary" data-install>${icon('phone')} Add to home screen</button>`
        : html`<p class="small" style="margin:0">Open your browser’s menu (⋮) and choose <b>Install app</b> or <b>Add to Home screen</b>.</p>`}</div>` : ''}
    ${app.user ? html`<div class="card app-card" data-notify></div>` : html`<div class="card" data-guest-push></div>`}
    ${app.user || app.account ? html`<div class="card m-list" data-account-card aria-labelledby="m-account-h">
      <h2 id="m-account-h" class="small muted" style="margin:0 0 4px">Account</h2>
      <a href="#/delete-account" data-delete-account>${icon('trash')}<span class="grow">Delete my account</span></a>
    </div>` : ''}`);
  if (app.user) myGroups(el.querySelector('[data-groups]'));
  if (app.user) {
    const nbox = el.querySelector('[data-notify]');
    // Fold "Which notifications" into one row, every time the card redraws.
    const fold = () => nbox.querySelectorAll('details:not(.m-fold)').forEach((d) => {
      d.classList.add('m-fold');
      d.open = false;
      const sum = d.querySelector('summary');
      if (sum) { sum.classList.remove('small'); sum.textContent = 'Choose which notifications'; }
    });
    new MutationObserver(fold).observe(nbox, { childList: true });
    drawNotifyCard(nbox, { ui: 'app', role: app.user.role }).catch(() => {});
  }
  else guestPushCard(el.querySelector('[data-guest-push]')).catch(() => {});
  el.onclick = async (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.matches('[data-logout]')) {
      await signOutRequest({ disable: await loadDisablePush() });
      location.href = '/app/';
    }
    if (b.matches('[data-refresh]')) { refresh(); return; }
    if (b.matches('[data-install]')) { await promptInstall(); more(el, tab, q); }
    if (b.matches('[data-customise]')) await customiseHome(app, { done: () => { location.hash = '#/'; } });
    if (b.matches('[data-feedback]')) {
      const sent = await dialog({
        title: 'Send feedback',
        submit: 'Send',
        body: html`<div class="stack">
          <label class="field">What kind<select name="category">${options([['bug', 'Something isn’t working'], ['frustration', 'It works, but it’s hard or slow'], ['missing', 'I can’t do something I need'], ['request', 'A new feature'], ['idea', 'An idea for my ministry']].map(([value, label]) => ({ value, label })), 'bug')}</select></label>
          <label class="field">How much does it matter?<select name="severity">${options([['nice_to_have', 'Nice to have'], ['slows_me_down', 'Slows me down'], ['blocks_sunday', 'Blocks Sunday']].map(([value, label]) => ({ value, label })), 'slows_me_down')}</select></label>
          <label class="field">What happened, or what would help?<textarea name="body" rows="4" maxlength="2000" required></textarea></label></div>`,
        onSubmit: (f) => post('/feedback', { ...formData(f), page: 'app' }),
      });
      if (sent) toast('Thank you, we’ve got it.');
    }
    if (b.matches('[data-theme-cycle]')) {
      const order = ['light', 'dark', 'device'];
      window.mbTheme?.set(order[(order.indexOf(window.mbTheme?.get()) + 1) % 3]);
      more(el, tab, q);
    }
  };
}

// Short how-to guides for this person's role (the same words as the hub's Help page).
async function helpPage(el) {
  setTitle('Help');
  const enrolled = app.user ? (await get('/me/classes').catch(() => [])).length > 0 : false; // the courses guide is for people in one
  mount(el, html`<div class="help-page"><p class="muted" style="margin-top:0">Quick steps for the things you’ll do most. Tap a heading to open it. Stuck? Ask the church office.</p>${helpList('app', app.user?.role || 'volunteer', { enrolled, groups: groupLabels(app) })}</div>`);
}

// My small groups, each opening its chat. Quietly absent when you're in none.
// The groups this person is in that have a chat (staff and the groups team are sent every group; the app lists only these).
async function groupRows() {
  const { groups } = await get('/groups');
  const { one } = groupLabels(app);
  return groups.filter((g) => g.is_member && g.chat_id).map((g) => html`<a href="#/chat/${g.chat_id}">${icon('people')}<span class="grow">${g.name}${g.group_type ? html` <span class="pill">${g.group_type}</span>` : ''}<br><span class="muted small">${g.members} ${g.members === 1 ? 'person' : 'people'} · ${one} chat</span></span></a>`);
}

async function myGroups(box) {
  try {
    const rows = await groupRows();
    if (!rows.length || !box.isConnected) return;
    mount(box, html`<div class="m-list-head muted small" style="padding:10px 4px 2px">My ${lowerLabel(groupLabels(app).many)}</div>${rows}`);
  } catch { /* the rest of More still works */ }
}

// "Groups" as a Quick links tile: the same list More shows, on its own screen.
async function groupsPage(el) {
  const many = groupLabels(app).many;
  setTitle(`My ${lowerLabel(many)}`);
  if (!app.user) {
    mount(el, html`<div class="card m-big-action">${icon('people')}<h2 style="margin:0">Your ${lowerLabel(many)}</h2>
      <p class="muted" style="margin:0">Sign in to see the ${lowerLabel(many)} you’re in.</p><a class="btn primary" href="${signInHref('/groups')}">Sign in</a></div>`);
    return;
  }
  const rows = await groupRows().catch(() => null);
  mount(el, rows?.length ? html`<div class="card m-list">${rows}</div>`
    : html`<div class="card"><p class="muted" style="margin:0">${rows ? `You’re not in a ${lowerLabel(groupLabels(app).one)} yet. When someone adds you to one, it shows up here with its chat.` : 'We couldn’t load your groups just now. Please try again in a moment.'}</p></div>`);
}

// ---------------------------------------------------------------- tasks
async function tasks(el, tab, id, q) {
  if (!app.user) {
    setTitle(tab.label);
    mount(el, html`<div class="card m-big-action">${icon('check')}<h2 style="margin:0">Your tasks</h2>
      <p class="muted" style="margin:0">Sign in to see tasks your team gives you, and keep your own.</p>
      <a class="btn primary" href="${signInHref('/tasks')}">Sign in</a></div>`);
    return;
  }
  if (id) return taskPage(el, id, { setTitle, q, showBack: false, me: app.user.person_id, onChange: refreshChatBadge });
  return taskList(el, { setTitle, q, onChange: refreshChatBadge });
}

// ---------------------------------------------------------------- chat
async function chat(el, tab, id) {
  if (!app.user) {
    setTitle(tab.label);
    mount(el, html`<div class="card m-big-action">${icon('chat')}<h2 style="margin:0">Chat with your team</h2>
      <p class="muted" style="margin:0">Sign in to message the teams you serve on.</p>
      <a class="btn primary" href="${signInHref('/chat')}">Sign in</a></div>`);
    return;
  }
  await openChat(el, { id: id ? Number(id) : null, split: false, setTitle, onUnread: refreshChatBadge });
}

// ---------------------------------------------------------------- notifications
function headerButtons() {
  return app.user && !preview ? html`<a class="icon-btn bell" href="#/inbox" aria-label="Notifications">${icon('bell')}</a>${chatTab()?.on ? '' : html`<a class="icon-btn m-chat-btn" href="#/chat" aria-label="Chat">${icon('chat')}<span class="nav-badge hidden" data-badge="chat"></span></a>`}<a class="icon-btn m-me-btn" href="#/my-info" aria-label="My profile, ${app.user.name}">${avatar({ first_name: app.user.name, photo: app.user.photo })}</a>` : '';
}

async function inbox(el) {
  setTitle('Notifications');
  const d = await get('/notifications');
  mount(el, d.items.length ? html`<div class="card m-list">${d.items.map((n) => html`<a href="${n.app_url || '#/'}" data-note="${n.id}" style="${n.read_at ? '' : 'font-weight:600'}">${n.read_at ? '' : html`<span class="pill info">New</span>`}<span class="grow">${n.title}<br><span class="muted small" style="font-weight:400">${n.body}</span></span></a>`)}</div>`
    : html`<div class="m-empty">${icon('bell')}<p>Nothing yet.</p></div>`);
  if (d.unread) post('/notifications/read', {}).catch(() => {});
}

const PAGES = { home, serve, events: (el, tab) => eventsPage(el, tab, { app, setTitle, signInHref }), watch: (el, tab, q) => watchPage(el, tab, q, { app, setTitle, videoEmbed }), give, connect, page, link, more, chat: (el, tab) => chat(el, tab), tasks: (el, tab, q) => tasks(el, tab, null, q) };

boot().catch((e) => { document.body.textContent = e.message; });
