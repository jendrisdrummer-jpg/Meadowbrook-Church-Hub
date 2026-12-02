// Calendar (Phase 0): a read-only copy of the church's Google calendar, as "From Google", in month and list views.
// Google is still the place to edit; the Hub only shows what Google sends (refreshed every 15 minutes). Admins can
// refresh it now, confirm an empty answer, and choose who sees it. All text comes from Google, so it only ever goes
// through the html template (escaped).
import { get, post, patch, html, mount, icon, fmtDate, fmtTime, addDays, dialog, confirm, formData, options, toast, fail, today as deviceToday } from '../lib.js';
import { setTitle } from '../app.js';

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const LIST_DAYS = 56;
const isDay = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);

const remember = (v) => { try { sessionStorage.setItem('mb.calendar', JSON.stringify(v)); } catch { /* private window: it just won't be remembered */ } };
const recall = () => { try { return JSON.parse(sessionStorage.getItem('mb.calendar') || '{}') || {}; } catch { return {}; } };

// "2 hours ago", from an ISO time.
function ago(iso) {
  const ms = Date.now() - Date.parse(iso || '');
  if (!Number.isFinite(ms)) return '';
  const mins = Math.max(0, Math.round(ms / 60e3));
  if (mins < 2) return 'just now';
  if (mins < 60) return `${mins} minutes ago`;
  const h = Math.round(mins / 60);
  if (h < 48) return `${h} ${h === 1 ? 'hour' : 'hours'} ago`;
  return `${Math.round(h / 24)} days ago`;
}

const timeOf = (s) => fmtTime(s).replace(':00', '');
// When an event is, in a few plain words.
function when(e) {
  if (e.all_day) return e.end_date > e.starts_at ? `${fmtDate(e.starts_at)} to ${fmtDate(e.end_date)}` : 'All day';
  const same = e.ends_at.slice(0, 10) === e.starts_at.slice(0, 10);
  if (e.ends_at === e.starts_at) return timeOf(e.starts_at);
  return same ? `${timeOf(e.starts_at)} to ${timeOf(e.ends_at)}` : `${timeOf(e.starts_at)} to ${fmtDate(e.ends_at.slice(0, 10))} ${timeOf(e.ends_at)}`;
}

// One event: a line, opening to place, notes and repeat if it has any. A private event is just "Busy".
function eventRow(e, { showDate = false } = {}) {
  const more = e.location || e.description || e.repeats;
  const head = html`<span class="gev-when">${showDate ? `${fmtDate(e.starts_at.slice(0, 10))} · ` : ''}${when(e)}</span>
    <span class="gev-title">${e.title}</span>${e.tentative ? html` <span class="pill">Tentative</span>` : ''}${e.repeats ? html` <span class="gev-rep" title="${e.repeats_words}">${icon('clock', 'ic small-ic')}<span class="sr-only">${e.repeats_words}</span></span>` : ''}`;
  if (!more) return html`<div class="gev ${e.busy ? 'busy' : ''}"><div class="gev-line">${head}</div></div>`;
  return html`<details class="gev ${e.busy ? 'busy' : ''}"><summary class="gev-line">${head}</summary>
    <div class="gev-body">
      ${e.location ? html`<p><b>Where:</b> ${e.location}</p>` : ''}
      ${e.repeats ? html`<p class="muted small">${e.repeats_words}${e.repeats_unsupported ? ' (only the first date is shown here)' : ''}</p>` : ''}
      ${e.description ? html`<p class="gev-desc">${e.description}</p>` : ''}
    </div></details>`;
}

export default async function calendar(el) {
  const saved = recall();
  let view = saved.view === 'list' ? 'list' : 'month';
  let month = /^\d{4}-\d{2}$/.test(saved.month || '') ? saved.month : deviceToday().slice(0, 7);
  let from = isDay(saved.from) ? saved.from : deviceToday();
  let selected = isDay(saved.selected) ? saved.selected : null;
  let first = true;
  let data = null;

  setTitle('Calendar', html`<div class="seg"><button data-view="month" class="${view === 'month' ? 'on' : ''}">Month</button><button data-view="list" class="${view === 'list' ? 'on' : ''}">List</button></div>`);
  const top = document.querySelector('[data-actions]');
  top.querySelectorAll('[data-view]').forEach((b) => b.addEventListener('click', () => {
    view = b.dataset.view;
    top.querySelectorAll('[data-view]').forEach((x) => x.classList.toggle('on', x === b));
    draw();
  }));

  const gridStart = () => { const f = `${month}-01`; return addDays(f, -new Date(`${f}T12:00:00Z`).getUTCDay()); };

  async function draw() {
    remember({ view, month, from, selected });
    const range = view === 'month' ? { from: gridStart(), to: addDays(gridStart(), 41) } : { from, to: addDays(from, LIST_DAYS - 1) };
    try {
      data = await get(`/calendar/google?from=${range.from}&to=${range.to}`);
    } catch (e) {
      if (first) throw e; // the router shows the kind "no access" screen for a 403
      if (el.isConnected) fail(e);
      return;
    }
    first = false;
    if (!el.isConnected) return;
    paint(range);
  }

  function paint(range) {
    const byDay = new Map();
    for (const e of data.events) {
      const last = e.all_day ? e.end_date : e.starts_at.slice(0, 10);
      for (let d = e.starts_at.slice(0, 10), n = 0; d <= last && n < 60; d = addDays(d, 1), n++) {
        if (d < range.from || d > range.to) continue;
        byDay.set(d, [...(byDay.get(d) || []), e]);
      }
    }
    mount(el, html`${header()}${data.source.configured ? (view === 'month' ? month_(byDay, range) : list_(byDay)) : ''}`);
  }

  // ---------------------------------------------------------------- header: where this comes from and how fresh it is
  function header() {
    const s = data.source;
    const admin = data.can.refresh;
    if (!s.configured) {
      return html`<div class="card stack"><div class="row" style="gap:10px"><h2 style="margin:0">${s.name}</h2><span class="pill">Not connected yet</span></div>
        ${admin ? html`<p style="margin:0">The Hub can show the church’s Google calendar here, read-only. To connect it, an admin adds the calendar’s <b>secret address in iCal format</b> in Render.</p>
          <ol class="small" style="margin:0;padding-left:20px;display:grid;gap:4px">
            <li>In Google Calendar, open the calendar’s settings and find <b>Integrate calendar → Secret address in iCal format</b>. Copy it.</li>
            <li>In the Render dashboard, open the Hub’s service → <b>Environment</b>, and add a variable named <b>MB_CALENDAR_SOURCE_URL</b> with that address as its value. Save, and let Render restart.</li>
          </ol>
          <p class="muted small" style="margin:0">Treat that address like a password: anyone who has it can read the whole calendar. Paste it only into Render, never into chat, email or a document. The Hub only ever reads from Google; it never changes anything there. <b>Settings → Checks</b> shows whether it’s connected, never the address.</p>`
          : html`<p style="margin:0" class="muted">The church’s Google calendar isn’t connected to the Hub yet. An admin can connect it.</p>`}</div>`;
    }
    const problem = s.held
      ? html`<div class="alert" role="status"><b>Google sent an empty calendar.</b> The Hub is keeping the last copy${s.last_ok_at ? ` (from ${ago(s.last_ok_at)})` : ''} until an admin confirms that it really is empty.
          ${data.can.configure ? html` <button class="btn small" data-confirm>Confirm it’s empty</button>` : ''}</div>`
      : s.error_code
        ? html`<div class="alert" role="status">${s.last_ok_at ? `Last updated ${ago(s.last_ok_at)}: ` : 'Not loaded yet: '}${s.error}.${s.last_ok_at ? ' Showing the last copy that worked.' : ''}</div>`
        : '';
    return html`<div class="card stack">
      <div class="row" style="gap:10px;flex-wrap:wrap">
        <h2 style="margin:0">${s.name}</h2>
        ${s.last_ok_at && !s.error_code && !s.held ? html`<span class="pill good">Updated ${ago(s.last_ok_at)}</span>` : s.last_ok_at ? html`<span class="pill warn">Updated ${ago(s.last_ok_at)}</span>` : html`<span class="pill">Not loaded yet</span>`}
        <span class="spacer"></span>
        ${admin ? html`<button class="btn small" data-refresh>Refresh now</button>` : ''}
        ${data.can.configure ? html`<button class="btn small" data-settings>${icon('settings')} Settings</button>` : ''}
      </div>
      ${problem}
      ${admin && s.skipped ? html`<div class="alert info" role="status">${s.skipped} ${s.skipped === 1 ? 'event couldn’t be read' : 'events couldn’t be read'} and ${s.skipped === 1 ? 'isn’t' : 'aren’t'} shown (for example, a time zone the Hub doesn’t know). Look at them in Google.</div>` : ''}
      <p class="muted small" style="margin:0">A read-only copy of the church’s Google calendar, refreshed every 15 minutes. <b>Google is still the place to add or change events</b>; they show up here within about 15 minutes. Times are shown in ${data.zone.replace(/_/g, ' ')}.</p>
      <p class="muted small" style="margin:0">Google events don’t belong to a campus, so everyone who can see this calendar sees all of them, whatever campus they cover.${data.truncated ? ' This window has more events than can be shown; choose a shorter one.' : ''}</p>
    </div>`;
  }

  // ---------------------------------------------------------------- month
  function month_(byDay, range) {
    const days = Array.from({ length: 42 }, (_, i) => addDays(range.from, i));
    const weeks = days.slice(35).every((d) => !d.startsWith(month)) ? 5 : 6;
    const label = new Date(`${month}-01T12:00`).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
    const sel = selected && days.includes(selected) ? selected : (days.includes(data.today) && data.today.startsWith(month) ? data.today : `${month}-01`);
    const dayEvents = byDay.get(sel) || [];
    return html`<div class="card">
      <div class="row" style="margin-bottom:12px"><button class="btn small" data-shift="-1" aria-label="Previous month">←</button>
        <button class="btn small" data-shift="0">Today</button><button class="btn small" data-shift="1" aria-label="Next month">→</button>
        <h2 style="margin:0 0 0 6px" aria-live="polite">${label}</h2></div>
      <div class="cal" role="group" aria-label="${label}">${WEEKDAYS.map((w) => html`<div class="cal-dow">${w}</div>`)}
        ${days.slice(0, weeks * 7).map((d) => {
          const evs = byDay.get(d) || [];
          return html`<button type="button" class="cal-day pick ${d.startsWith(month) ? '' : 'out'} ${d === data.today ? 'today' : ''} ${d === sel ? 'sel' : ''}" data-day="${d}" aria-pressed="${d === sel}"
            aria-label="${fmtDate(d, { weekday: 'long', month: 'long', day: 'numeric' })}${evs.length ? `, ${evs.length} ${evs.length === 1 ? 'event' : 'events'}` : ''}">
            <span class="cal-num">${Number(d.slice(8))}</span>
            ${evs.slice(0, 3).map((e) => html`<span class="cal-ev ${e.busy ? 'busy' : ''}">${e.all_day ? '' : html`<span class="t">${timeOf(e.starts_at)}</span> `}${e.title}</span>`)}
            ${evs.length > 3 ? html`<span class="cal-more">+${evs.length - 3} more</span>` : ''}
            ${evs.length ? html`<span class="cal-dots" aria-hidden="true">${evs.slice(0, 4).map(() => html`<i></i>`)}</span>` : ''}
          </button>`;
        })}</div>
    </div>
    <div class="card stack">
      <h2 style="margin:0">${fmtDate(sel, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })}</h2>
      ${dayEvents.length ? dayEvents.map((e) => eventRow(e)) : html`<p class="muted" style="margin:0">Nothing on this day.</p>`}
    </div>`;
  }

  // ---------------------------------------------------------------- list
  function list_(byDay) {
    const days = [...byDay.keys()].sort();
    const to = addDays(from, LIST_DAYS - 1);
    return html`<div class="card stack">
      <div class="row"><button class="btn small" data-list="-1">← Earlier</button><button class="btn small" data-list="0">Today</button><button class="btn small" data-list="1">Later →</button>
        <span class="muted small" style="margin-left:6px">${fmtDate(from, { month: 'short', day: 'numeric', year: 'numeric' })} to ${fmtDate(to, { month: 'short', day: 'numeric', year: 'numeric' })}</span></div>
      ${days.length ? days.map((d) => html`<section class="gday"><h3 class="gday-h ${d === data.today ? 'today' : ''}">${fmtDate(d, { weekday: 'long', month: 'long', day: 'numeric' })}${d === data.today ? ' · today' : ''}</h3>
          ${byDay.get(d).map((e) => eventRow(e))}</section>`)
        : html`<p class="muted" style="margin:0">Nothing on the calendar in these weeks.</p>`}
    </div>`;
  }

  // ---------------------------------------------------------------- actions
  el.onclick = async (e) => {
    const shift = e.target.closest('[data-shift]');
    if (shift) {
      const n = Number(shift.dataset.shift);
      const base = n === 0 ? deviceToday().slice(0, 7) : month;
      const d = new Date(`${base}-01T12:00:00Z`);
      d.setUTCMonth(d.getUTCMonth() + n);
      month = d.toISOString().slice(0, 7);
      selected = n === 0 ? (data?.today || deviceToday()) : null;
      return draw();
    }
    const lst = e.target.closest('[data-list]');
    if (lst) {
      const n = Number(lst.dataset.list);
      from = n === 0 ? (data?.today || deviceToday()) : addDays(from, n * 28);
      return draw();
    }
    const day = e.target.closest('[data-day]');
    if (day) { selected = day.dataset.day; remember({ view, month, from, selected }); return paint({ from: gridStart(), to: addDays(gridStart(), 41) }); }
    if (e.target.closest('[data-refresh]')) {
      const b = e.target.closest('[data-refresh]');
      b.disabled = true;
      try {
        const r = await post('/calendar/google/refresh');
        toast(r.recent ? 'Just refreshed a moment ago.' : r.ok ? 'Calendar refreshed.' : `Couldn’t refresh: ${r.error || 'something went wrong'}. The last copy is still shown.`, r.ok ? '' : 'bad');
      } catch (err) { fail(err); }
      return draw();
    }
    if (e.target.closest('[data-confirm]')) {
      const yes = await confirm('Use the empty calendar?', 'Google says the calendar has no events. If that is right, the Hub’s copy will be emptied too. If you’re not sure, look at Google first.', 'Yes, empty it');
      if (!yes) return;
      try { await post('/calendar/google/confirm-empty'); toast('Done. The copy now matches Google.'); } catch (err) { fail(err); }
      return draw();
    }
    if (e.target.closest('[data-settings]')) {
      const s = data.source;
      const ok = await dialog({
        title: 'Calendar settings', submit: 'Save',
        body: html`<div class="form">
          <label class="field">Name<input name="name" value="${s.name}" maxlength="60" required></label>
          <label class="field">Who can see this calendar<select name="visible_to">${options([
            { value: 'admins', label: 'Admins only' }, { value: 'staff', label: 'Staff and admins (the usual choice)' }, { value: 'leaders', label: 'Team leaders, staff and admins' }], s.visible_to || 'staff')}</select>
            <span class="muted small">Volunteers, guests and the church app never see it. It includes team meetings, so it starts with staff.</span></label>
          <p class="muted small" style="margin:0">Where it comes from isn’t shown or changed here. The secret address lives only in Render.</p></div>`,
        onSubmit: async (form) => { const f = formData(form); await patch('/calendar/google/settings', { name: f.name, visible_to: f.visible_to }); },
      });
      if (ok) { toast('Saved.'); return draw(); }
    }
  };

  await draw();
}
