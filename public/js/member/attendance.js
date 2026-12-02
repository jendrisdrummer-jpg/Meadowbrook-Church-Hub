// Take attendance inside the member app: pick a service (today's, or the next one, comes first), then the Hub's own roll call
// and headcount, then Done. It uses the same routes and rules as the Hub's Take attendance page (GET /attendance/services,
// /services/:id/roll, PUT /services/:id/headcounts): who may use it, and which campuses, is decided there on every request.
// The roll call itself is the Hub's (public/js/rollcall.js), so a fix to one is a fix to both.
import { get, html, mount, icon, fmtDate, fmtTime, fail, toast, today as todayKey } from '../lib.js';
import { drawRollCall } from '../rollcall.js';
import { pickService } from './attendance-pick.js';

const modeLabel = { names: 'Names', headcount: 'Headcount', both: 'Names and headcount' };
const dayKey = (s) => s.starts_at.slice(0, 10);
const longDay = (s) => fmtDate(s.starts_at, { weekday: 'long', month: 'long', day: 'numeric' });
const when = (s) => `${longDay(s)} · ${fmtTime(s.starts_at)}`;
const status = (s) => [s.roll_count ? `${s.roll_count} on the roll` : '', s.headcount_total ? `${s.headcount_total} counted` : ''].filter(Boolean).join(' · ') || 'Nothing yet';
const dateQuery = (q) => (q.get('date') ? `?date=${encodeURIComponent(q.get('date'))}` : '');

// ctx: { setTitle, isLeader, areas() }. `parts` is the route after #/attendance.
export async function attendancePage(el, parts, q, ctx) {
  return parts[0] ? oneService(el, Number(parts[0]), q, ctx) : serviceList(el, q, ctx);
}

async function serviceList(el, q, ctx) {
  ctx.setTitle('Take attendance');
  const picked = /^\d{4}-\d{2}-\d{2}$/.test(q.get('date') || '') ? q.get('date') : '';
  const d = await get(`/attendance/services${picked ? `?from=${picked}&to=${picked}` : ''}`);
  const clock = new Date();
  const { first, kind, rest } = pickService(d.services, todayKey(), clock.getHours() * 60 + clock.getMinutes());
  const label = { now: 'Today', next: 'Coming up next', recent: 'Most recent' }[kind];
  const days = [...new Set(rest.map(dayKey))];
  mount(el, html`<div class="m-att">
    ${first ? html`<a class="card m-att-hero" href="#/attendance/${first.id}${picked ? `?date=${picked}` : ''}">
      <span class="m-eyebrow">${label}</span>
      <b class="m-att-title">${first.title || 'Service'}</b>
      <span class="muted">${when(first)} · ${first.campus_name || first.campus_short}</span>
      <span class="muted small">${status(first)}</span>
      <span class="btn primary m-att-go">${icon('check')} ${first.roll_count || first.headcount_total ? 'Edit attendance' : 'Take attendance'}</span>
    </a>`
      : html`<div class="m-empty">${icon('check')}<p>${picked ? 'There are no services on that date.' : 'There are no recent services at your campuses, so there’s nothing to count right now.'}</p><p class="muted small">If you’re looking for an older one, pick its date below.</p></div>`}
    ${days.map((day) => html`<section><h2 class="m-att-day">${day === todayKey() ? 'Today' : fmtDate(day, { weekday: 'long', month: 'long', day: 'numeric' })}</h2>
      <div class="card m-list">${rest.filter((s) => dayKey(s) === day).map((s) => html`<a href="#/attendance/${s.id}${picked ? `?date=${picked}` : ''}"><span class="grow"><b>${s.title || 'Service'}</b>
        <span class="muted small" style="display:block">${fmtTime(s.starts_at)} · ${s.campus_name || s.campus_short}</span>
        <span class="muted small" style="display:block">${status(s)}</span></span></a>`)}</div></section>`)}
    <form class="card m-att-date" data-date>
      <label class="field" style="margin:0">Another date<input type="date" name="date" value="${picked}"></label>
      <div class="row"><button class="btn">Show services</button>${picked ? html`<button type="button" class="btn ghost" data-recent>Back to recent</button>` : ''}</div>
    </form>
    <p class="muted small">Shows the last two weeks and tomorrow. Pick a date to count or fix an older service.</p>
  </div>`);
  el.querySelector('[data-date]').onsubmit = (e) => {
    e.preventDefault();
    const v = e.target.date.value;
    location.hash = v ? `#/attendance?date=${v}` : '#/attendance';
  };
  el.querySelector('[data-recent]')?.addEventListener('click', () => { location.hash = '#/attendance'; });
}

async function oneService(el, id, q, ctx) {
  ctx.setTitle('Take attendance');
  // The service comes from the same list the Hub uses (it carries the campus's mode and the headcounts); an older one by its own date.
  const day = /^\d{4}-\d{2}-\d{2}$/.test(q.get('date') || '') ? q.get('date') : '';
  const d = await get(`/attendance/services${day ? `?from=${day}&to=${day}` : ''}`);
  if (!el.isConnected) return;
  const s = d.services.find((x) => x.id === id);
  if (!s) {
    mount(el, html`<div class="m-empty">${icon('check')}<p>We couldn’t find that service. It may be at a campus you don’t count for, or on another date.</p><p><a class="btn" href="#/attendance">See the services</a></p></div>`);
    return;
  }
  if (!el.isConnected) return; // the person has moved on while this loaded
  ctx.setTitle(s.title || 'Take attendance');
  drawBody(el, s, q, ctx);
}

async function drawBody(el, s, q, ctx) {
  mount(el, html`<div class="m-att">
    <div class="m-att-head"><b>${when(s)}</b><span class="muted small">${s.campus_name || s.campus_short} · ${modeLabel[s.attendance_mode] || modeLabel.both}</span>
      <span class="muted small">Every tap saves right away. Tap Done when you’re finished.</span></div>
    <div data-roll></div>
    <div class="m-att-foot"><button type="button" class="btn primary" data-done>${icon('check')} Done</button></div>
  </div>`);
  let roll;
  try {
    roll = await drawRollCall(el.querySelector('[data-roll]'), s, { mode: s.attendance_mode, simple: !ctx.isLeader, areas: await ctx.areas() });
  } catch (e) { fail(e); mount(el.querySelector('[data-roll]'), html`<div class="alert bad">${e.message}</div>`); return; }
  const done = el.querySelector('[data-done]');
  done.onclick = async () => {
    done.disabled = true;
    try {
      // A headcount typed a moment ago may not have been sent yet; Done only says "saved" once it has.
      if (!(await roll.flush())) return;
      confirmed(el, s, roll.summary(), q, ctx);
    } finally { done.disabled = false; }
  };
}

function confirmed(el, s, n, q, ctx) {
  const lines = [
    n.here ? `${n.here} marked here` : '', n.counted ? `${n.counted} in the headcount` : '',
  ].filter(Boolean);
  ctx.setTitle('Attendance saved');
  toast('Attendance saved.');
  mount(el, html`<div class="m-att"><div class="card m-att-done" role="status">
    <span class="m-att-tick">${icon('check')}</span>
    <h2 data-done-title tabindex="-1">Attendance saved</h2>
    <p style="margin:0"><b>${s.title || 'Service'}</b><br><span class="muted">${when(s)} · ${s.campus_short || s.campus_name}</span></p>
    <p style="margin:0">${lines.length ? lines.join(' · ') : 'Nothing was marked or counted yet. You can come back to add it.'}</p>
    <div class="stack">
      <a class="btn primary" href="#/">Back to Home</a>
      <button type="button" class="btn" data-again>Edit this service</button>
      <a class="btn ghost" href="#/attendance${dateQuery(q)}">Other services</a>
    </div></div></div>`);
  el.querySelector('[data-done-title]')?.focus({ preventScroll: true });
  window.scrollTo(0, 0);
  el.querySelector('[data-again]').onclick = () => drawBody(el, s, q, ctx).then(() => ctx.setTitle(s.title || 'Take attendance'));
}
