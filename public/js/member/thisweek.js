// The "Your week" Home card: what the signed-in person is serving this week, the events they've said
// they're going to, and the service times. Requests still waiting for a reply are not here: the Please
// reply card at the top of Home lists every one of them. Everything comes from endpoints that already
// exist and only ever return the caller's own data.
import { html, icon, fmtDate, fmtTime, get, DAYS } from '../lib.js';
import { whenText } from './events.js';
import { campusServices } from './campus-times.js';

const ymd = (d) => d.toLocaleDateString('en-CA');

// Fetches what the card needs beyond the app config and the member's schedule: their events this week.
export async function loadThisWeek(app, { preview = false } = {}) {
  if (!app.user || preview) return { events: [] };
  const from = new Date();
  const to = new Date(from.getTime() + 6 * 864e5);
  const events = await get(`/events?from=${ymd(from)}&to=${ymd(to)}`).catch(() => []);
  return { events: events.filter((e) => e.mine?.status === 'confirmed') };
}

// This week's accepted assignments, soonest first. A request waiting for a reply isn't listed (it has its own card).
export function servingThisWeek(assignments = [], now = new Date()) {
  const end = `${ymd(new Date(now.getTime() + 6 * 864e5))}T23:59`;
  const start = `${ymd(now)}T00:00`;
  return assignments.filter((a) => a.status === 'accepted' && a.starts_at >= start && a.starts_at <= end)
    .sort((a, b) => a.starts_at.localeCompare(b.starts_at));
}

// The Sunday-services row: one line for a single campus, a labelled line per campus otherwise.
function serviceRow(app) {
  const groups = campusServices(app);
  if (!groups.length) return html`<div class="tw-row">${icon('clock')}<span class="grow w-sub">Service times will show here once they’re set up.</span></div>`;
  const days = new Set(groups.flatMap((g) => g.days));
  const title = days.size === 1 ? `${DAYS[[...days][0]]} services` : 'Services';
  const labelled = groups.length > 1 || app.campuses.length > 1;
  return html`<div class="tw-row">${icon('clock')}<span class="grow"><b>${title}</b>${groups.map((g) => html`<br><span class="w-sub">${labelled ? html`${g.short} · ` : ''}${g.text}</span>`)}</span></div>`;
}

// h: { tabFor } from widgets.js (passed in so the two files don't import each other).
export function thisWeekInner(w, ctx, h) {
  const { app } = ctx;
  const serving = servingThisWeek(ctx.mine?.assignments);
  const events = (ctx.week?.events || []).slice(0, 3);
  const serveTab = `#/${h.tabFor('serve')}`;
  const servingRows = !app.user.linked ? html`<p class="w-sub" style="margin:0">Once the office connects your account to your record, what you’re serving will show here.</p>`
    : serving.slice(0, 3).map((a) => html`<a class="tw-row" href="#/plan/${a.service_id}">${icon('calendar')}<span class="grow"><b>${a.position}</b> · ${a.team}<br>
        <span class="w-sub">${fmtDate(a.starts_at, { weekday: 'short', month: 'short', day: 'numeric' })} · ${fmtTime(a.starts_at)}${a.campus && app.campuses.length > 1 ? ` · ${a.campus}` : ''}</span></span>
        <span class="pill good">Accepted</span></a>`);
  const eventRows = events.map((e) => html`<a class="tw-row" href="#/events/${e.id}">${icon('calendar')}<span class="grow"><b>${e.title}</b><br><span class="w-sub">${whenText(e)} · You’re going</span></span></a>`);
  const nothing = app.user.linked && !serving.length && !events.length;
  return html`<div class="card-head"><h2>${w.title || 'Your week'}</h2><a class="btn small ghost" href="${serveTab}">${app.config.tabs.find((t) => t.type === 'serve')?.label || 'Serve'}</a></div>
    ${servingRows}${eventRows}
    ${nothing ? html`<p class="w-sub tw-none">Nothing on your schedule this week. Enjoy the rest.</p>` : ''}
    ${serviceRow(app)}`;
}
