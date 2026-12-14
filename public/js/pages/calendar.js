// Calendar: the Hub's own events and calendars, with the read-only "From Google" copy of the church's Google calendar beside
// them (Phase 0; staff and up by default). Month and list views. Calendar editors add and change events; everyone else who
// may suggests one, and editors review the suggestions here. All text (Hub or Google) only ever goes through the html
// template (escaped).
import { get, post, patch, put, del, html, mount, icon, fmtDate, fmtTime, addDays, dialog, confirm, formData, options, toast, fail, today as deviceToday } from '../lib.js';
import { setTitle, go, state } from '../app.js';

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

// One Hub event: a line that opens its sheet. Cancelled ones are struck through, drafts say so, a private one is just "Busy".
function hubRow(e, { showDate = false } = {}) {
  const head = html`<span class="gev-when">${showDate ? `${fmtDate(e.starts_at.slice(0, 10))} · ` : ''}${when(e)}</span>
    <span class="gev-title ${e.cancelled ? 'struck' : ''}"><i class="gev-dot" style="background:${e.color || 'var(--accent)'}" aria-hidden="true"></i>${e.title}</span>
    ${e.cancelled ? html` <span class="pill bad">Cancelled</span>` : ''}${e.status === 'draft' ? html` <span class="pill">Draft</span>` : ''}${e.unreleased ? html` <span class="pill info">Not released</span>` : ''}${e.repeats ? html` <span class="gev-rep">${icon('clock', 'ic small-ic')}<span class="sr-only">${e.repeats_words}</span></span>` : ''}`;
  if (e.busy) return html`<div class="gev busy"><div class="gev-line">${head}</div></div>`;
  return html`<div class="gev ${e.cancelled ? 'cancelled' : ''}"><button type="button" class="gev-open" data-open="${e.event_id}" data-on="${e.on_date}"><span class="gev-line">${head}</span></button></div>`;
}

// One Google event: a line, opening to place, notes and repeat if it has any. A private event is just "Busy".
function eventRow(e, opts = {}) {
  if (e.hub) return hubRow(e, opts);
  const { showDate = false } = opts;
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

export default async function calendar(el, sub) {
  if (sub === 'suggestions') return suggestions(el);
  if (sub === 'settings') return settings(el);
  if (sub === 'releases') return releases(el);
  return main(el);
}

async function main(el) {
  const saved = recall();
  let view = saved.view === 'list' ? 'list' : 'month';
  let month = /^\d{4}-\d{2}$/.test(saved.month || '') ? saved.month : deviceToday().slice(0, 7);
  let from = isDay(saved.from) ? saved.from : deviceToday();
  let selected = isDay(saved.selected) ? saved.selected : null;
  let first = true;
  let data = null; // the Google copy, or null when this person can't see it
  let hub = null; // the Hub's own events and calendars
  let hidden = new Set(Array.isArray(saved.hidden) ? saved.hidden : []); // calendars switched off in the filter ('google' for the Google copy)

  setTitle('Calendar', html`<div class="seg"><button data-view="month" class="${view === 'month' ? 'on' : ''}">Month</button><button data-view="list" class="${view === 'list' ? 'on' : ''}">List</button></div>`);
  const top = document.querySelector('[data-actions]');
  top.querySelectorAll('[data-view]').forEach((b) => b.addEventListener('click', () => {
    view = b.dataset.view;
    top.querySelectorAll('[data-view]').forEach((x) => x.classList.toggle('on', x === b));
    draw();
  }));

  const gridStart = () => { const f = `${month}-01`; return addDays(f, -new Date(`${f}T12:00:00Z`).getUTCDay()); };

  async function draw() {
    remember({ view, month, from, selected, hidden: [...hidden] });
    const range = view === 'month' ? { from: gridStart(), to: addDays(gridStart(), 41) } : { from, to: addDays(from, LIST_DAYS - 1) };
    try {
      hub = await get(`/calendar?from=${range.from}&to=${range.to}`);
      data = hub.can.google ? await get(`/calendar/google?from=${range.from}&to=${range.to}`).catch(() => null) : null;
    } catch (e) {
      if (first) throw e; // the router shows the kind "no access" screen for a 403
      if (el.isConnected) fail(e);
      return;
    }
    first = false;
    if (!el.isConnected) return;
    paint(range);
  }

  // Hub events whose calendars are all switched off are left out; so is the Google copy when it is off.
  const shown = () => [
    ...hub.events.filter((e) => !e.calendars.length || e.calendars.some((id) => !hidden.has(String(id)))),
    ...(data && data.source.configured && !hidden.has('google') ? data.events : []),
  ].sort((a, b) => a.starts_at.slice(0, 10).localeCompare(b.starts_at.slice(0, 10)) || Number(b.all_day) - Number(a.all_day) || a.starts_at.localeCompare(b.starts_at) || a.title.localeCompare(b.title));

  let lastRange = null;
  function paint(range) {
    lastRange = range;
    const byDay = new Map();
    for (const e of shown()) {
      const last = e.all_day ? e.end_date : e.starts_at.slice(0, 10);
      for (let d = e.starts_at.slice(0, 10), n = 0; d <= last && n < 60; d = addDays(d, 1), n++) {
        if (d < range.from || d > range.to) continue;
        byDay.set(d, [...(byDay.get(d) || []), e]);
      }
    }
    mount(el, html`${toolbar()}${data ? header() : ''}${view === 'month' ? month_(byDay, range) : list_(byDay)}`);
  }

  // ---------------------------------------------------------------- toolbar: add or suggest, and which calendars to show
  function toolbar() {
    const can = hub.can;
    const filters = [...hub.calendars.filter((c) => !c.team_id).map((c) => ({ id: String(c.id), name: c.name, color: c.color })),
      ...(hub.calendars.some((c) => c.team_id) ? [{ id: 'teams', name: 'Teams' }] : []), ...(data?.source.configured ? [{ id: 'google', name: data.source.name, color: '#8a8f98' }] : [])];
    const teamIds = hub.calendars.filter((c) => c.team_id).map((c) => String(c.id));
    const on = (f) => (f.id === 'teams' ? teamIds.some((id) => !hidden.has(id)) : !hidden.has(f.id));
    return html`<div class="cal-bar">
      <div class="row" style="gap:8px;flex-wrap:wrap">
        ${can.edit ? html`<a class="btn primary" href="#/events/new">${icon('plus')} Add an event</a>` : can.suggest ? html`<a class="btn primary" href="#/events/new?suggest=1">${icon('plus')} Suggest an event</a>` : ''}
        ${can.edit || hub.suggestions_waiting || can.suggest ? html`<a class="btn" href="#/calendar/suggestions">Suggestions${hub.suggestions_waiting ? html` <span class="pill warn">${hub.suggestions_waiting}</span>` : ''}</a>` : ''}
        ${can.edit ? html`<a class="btn ghost" href="#/calendar/settings">${icon('settings')} Calendars</a>` : ''}
        ${can.edit || hub.planning ? html`<a class="btn ghost" href="#/calendar/releases">Releases</a>` : ''}
      </div>
      ${filters.length > 1 ? html`<div class="cal-filter" role="group" aria-label="Calendars to show">${filters.map((f) => html`<button type="button" class="chip link" data-filter="${f.id}" aria-pressed="${on(f)}">
        ${f.color ? html`<i class="gev-dot" style="background:${f.color}" aria-hidden="true"></i>` : ''}${f.name}</button>`)}</div>` : ''}
    </div>`;
  }

  // ---------------------------------------------------------------- header: where the Google copy comes from and how fresh it is
  function header() {
    const s = data.source;
    const admin = data.can.refresh;
    if (!s.configured) {
      if (!admin) return '';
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
    const sel = selected && days.includes(selected) ? selected : (days.includes(hub.today) && hub.today.startsWith(month) ? hub.today : `${month}-01`);
    const dayEvents = byDay.get(sel) || [];
    return html`<div class="card">
      <div class="row" style="margin-bottom:12px"><button class="btn small" data-shift="-1" aria-label="Previous month">←</button>
        <button class="btn small" data-shift="0">Today</button><button class="btn small" data-shift="1" aria-label="Next month">→</button>
        <h2 style="margin:0 0 0 6px" aria-live="polite">${label}</h2></div>
      <div class="cal" role="group" aria-label="${label}">${WEEKDAYS.map((w) => html`<div class="cal-dow">${w}</div>`)}
        ${days.slice(0, weeks * 7).map((d) => {
          const evs = byDay.get(d) || [];
          return html`<button type="button" class="cal-day pick ${d.startsWith(month) ? '' : 'out'} ${d === hub.today ? 'today' : ''} ${d === sel ? 'sel' : ''}" data-day="${d}" aria-pressed="${d === sel}"
            aria-label="${fmtDate(d, { weekday: 'long', month: 'long', day: 'numeric' })}${evs.length ? `, ${evs.length} ${evs.length === 1 ? 'event' : 'events'}` : ''}">
            <span class="cal-num">${Number(d.slice(8))}</span>
            ${evs.slice(0, 3).map((e) => html`<span class="cal-ev ${e.busy ? 'busy' : ''} ${e.cancelled ? 'struck' : ''}" style="${e.hub && e.color && !e.busy ? `border-left-color:${e.color}` : ''}">${e.all_day ? '' : html`<span class="t">${timeOf(e.starts_at)}</span> `}${e.title}</span>`)}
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
      ${days.length ? days.map((d) => html`<section class="gday"><h3 class="gday-h ${d === hub.today ? 'today' : ''}">${fmtDate(d, { weekday: 'long', month: 'long', day: 'numeric' })}${d === hub.today ? ' · today' : ''}</h3>
          ${byDay.get(d).map((e) => eventRow(e))}</section>`)
        : html`<p class="muted" style="margin:0">Nothing on the calendar in these weeks.</p>`}
    </div>`;
  }

  // ---------------------------------------------------------------- actions
  // One Hub event, opened: when, where, the calendars you can see it on, and for editors a way to change it.
  async function sheet(id, on) {
    let d;
    try { d = await get(`/calendar/events/${id}${on ? `?on=${on}` : ''}`); } catch (err) { return fail(err); }
    const day = d.repeats && on ? on : d.starts_at.slice(0, 10);
    const cancelled = d.status === 'cancelled' || d.occurrence?.cancelled;
    const startAt = d.occurrence?.starts_at || (d.repeats && on ? `${on}${d.starts_at.slice(10)}` : d.starts_at);
    const whenText = d.all_day ? fmtDate(day, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })
      : `${fmtDate(day, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })} · ${timeOf(startAt)}${d.ends_at && d.ends_at.slice(0, 10) === d.starts_at.slice(0, 10) && d.ends_at !== d.starts_at ? ` to ${timeOf(d.occurrence?.ends_at || d.ends_at)}` : ''}`;
    const ok = await dialog({
      title: d.title, submit: d.can_edit ? 'Edit' : '', cancel: 'Close',
      body: html`<div class="stack">
        <div class="row" style="gap:6px;flex-wrap:wrap">${cancelled ? html`<span class="pill bad">Cancelled</span>` : ''}${d.status === 'draft' ? html`<span class="pill">Draft: only editors see it</span>` : ''}${d.private ? html`<span class="pill">Private</span>` : ''}</div>
        <p style="margin:0" class="${cancelled ? 'struck' : ''}"><b>${whenText}</b></p>
        ${d.repeats ? html`<p class="muted small" style="margin:0">${d.repeats_words}</p>` : ''}
        ${d.location || d.address ? html`<p style="margin:0"><b>Where:</b> ${[d.location, d.address].filter(Boolean).join(', ')}</p>` : ''}
        ${d.campus_name ? html`<p style="margin:0"><b>Campus:</b> ${d.campus_name}</p>` : ''}
        ${d.description ? html`<p class="gev-desc" style="margin:0">${d.description}</p>` : ''}
        ${d.calendars.length || d.teams.length ? html`<p class="muted small" style="margin:0">Shown on: ${[...d.calendars.map((c) => c.name), ...d.teams.map((t) => t.name)].join(', ')}</p>` : ''}
        ${d.signup ? html`<p class="small" style="margin:0">People can sign up in the church app.${d.can_edit || state.me.role !== 'volunteer' ? html` <a href="#/events/${d.id}/signups">See who signed up</a>` : ''}</p>` : ''}
        ${d.notes ? html`<p class="small" style="margin:0"><b>Notes for editors:</b> ${d.notes}</p>` : ''}
      </div>`,
      onSubmit: () => { go(`/events/${d.id}${on ? `?on=${on}` : ''}`); return true; },
    });
    return ok;
  }
  el.onclick = async (e) => {
    const shift = e.target.closest('[data-shift]');
    if (shift) {
      const n = Number(shift.dataset.shift);
      const base = n === 0 ? deviceToday().slice(0, 7) : month;
      const d = new Date(`${base}-01T12:00:00Z`);
      d.setUTCMonth(d.getUTCMonth() + n);
      month = d.toISOString().slice(0, 7);
      selected = n === 0 ? (hub?.today || deviceToday()) : null;
      return draw();
    }
    const lst = e.target.closest('[data-list]');
    if (lst) {
      const n = Number(lst.dataset.list);
      from = n === 0 ? (hub?.today || deviceToday()) : addDays(from, n * 28);
      return draw();
    }
    const flt = e.target.closest('[data-filter]');
    if (flt) {
      const id = flt.dataset.filter;
      const ids = id === 'teams' ? hub.calendars.filter((c) => c.team_id).map((c) => String(c.id)) : [id];
      const turnOn = ids.every((x) => hidden.has(x)) || (id === 'teams' && ids.some((x) => hidden.has(x)) && !ids.every((x) => hidden.has(x)));
      for (const x of ids) { if (turnOn) hidden.delete(x); else hidden.add(x); }
      remember({ view, month, from, selected, hidden: [...hidden] });
      return paint(lastRange);
    }
    const opener = e.target.closest('[data-open]');
    if (opener) return sheet(opener.dataset.open, opener.dataset.on);
    const day = e.target.closest('[data-day]');
    if (day) { selected = day.dataset.day; remember({ view, month, from, selected, hidden: [...hidden] }); return paint({ from: gridStart(), to: addDays(gridStart(), 41) }); }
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

// ---------------------------------------------------------------- suggestions
// Editors see every waiting suggestion in their reach; anyone else sees only their own, and what happened to them.
async function suggestions(el) {
  setTitle('Event suggestions', html`<a class="btn" href="#/calendar">${icon('calendar')} Calendar</a>`);
  const d = await get('/calendar/suggestions');
  if (!el.isConnected) return;
  const when_ = (s) => `${fmtDate(s.starts_at.slice(0, 10), { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })}${s.all_day ? '' : ` · ${timeOf(s.starts_at)}`}`;
  const rows = d.suggestions;
  mount(el, html`<p class="muted" style="margin-top:-6px">${d.can.review ? 'Events people suggested for the calendar. Open one to check it, choose where it shows, and approve or decline it. They’re told either way.' : 'Events you suggested. A calendar editor looks at each one and you’ll get a note.'}</p>
    ${rows.length ? html`<div class="stack">${rows.map((s) => html`<div class="card stack">
      <div class="row" style="gap:8px;flex-wrap:wrap"><b>${s.title}</b>${s.status === 'declined' ? html`<span class="pill bad">Not used</span>` : html`<span class="pill warn">Waiting</span>`}</div>
      <div class="muted small">${when_(s)}${s.location ? ` · ${s.location}` : ''}${s.campus_name ? ` · ${s.campus_name}` : ''}${d.can.review && s.suggested_by ? ` · from ${s.suggested_by.name || s.suggested_by.email}` : ''}</div>
      ${s.description ? html`<div class="small" style="white-space:pre-wrap">${s.description}</div>` : ''}
      ${s.status === 'declined' && s.review_note ? html`<div class="small"><b>Note from the editors:</b> ${s.review_note}</div>` : ''}
      ${d.can.review && s.can_edit ? html`<div><a class="btn small primary" href="#/events/${s.id}">${s.status === 'declined' ? 'Open' : 'Review'}</a></div>` : ''}
    </div>`)}</div>`
    : html`<div class="card empty">${d.can.review ? 'No suggestions waiting. When a leader or staff member suggests an event, it appears here.' : 'You haven’t suggested any events yet.'}${d.can.suggest ? html`<br><a class="btn primary" href="#/events/new?suggest=1" style="margin-top:12px">${icon('plus')} Suggest an event</a>` : ''}</div>`}`);
}

// ---------------------------------------------------------------- calendars (editors)
async function settings(el) {
  setTitle('Calendars', html`<a class="btn" href="#/calendar">${icon('calendar')} Calendar</a><button class="btn primary" data-new>${icon('plus')} Add a calendar</button>`);
  const d = await get('/calendar/admin/calendars');
  if (!el.isConnected) return;
  const campusName = (id) => state.campuses.find((c) => c.id === id)?.name || '';
  const AUD = { public: 'Everyone, even guests', members: 'Anyone signed in', rules: 'Only the people chosen' };
  const roleName = { volunteer: 'volunteers and up', leader: 'leaders and up', staff: 'staff and up', admin: 'admins' };
  const who = (c) => (c.audience === 'rules'
    ? [c.see_role ? roleName[c.see_role] : '', ...c.see_team_ids.map((id) => d.teams.find((t) => t.id === id)?.name).filter(Boolean)].filter(Boolean).join(', ') || 'Only calendar editors'
    : AUD[c.audience]);
  mount(el, html`<p class="muted" style="margin-top:-6px">Each event sits on a home calendar, and can show on others. A calendar decides who sees its events. Team calendars see their own team.</p>
    <div class="card table-scroll"><table class="list"><thead><tr><th scope="col">Calendar</th><th scope="col">Who sees it</th><th scope="col">Campus</th><th scope="col"></th></tr></thead><tbody>
      ${d.calendars.map((c) => html`<tr class="${c.archived ? 'muted' : ''}"><td><i class="gev-dot" style="background:${c.color || 'var(--accent)'}" aria-hidden="true"></i><b>${c.name}</b>${c.team_id ? html` <span class="pill info">Team</span>` : ''}${c.archived ? html` <span class="pill">Archived</span>` : ''}</td>
        <td class="small">${who(c)}</td><td class="small">${c.campus_id ? campusName(c.campus_id) : 'Whole church'}</td>
        <td style="text-align:right">${c.can_change ? html`<button class="btn small" data-edit="${c.id}">Change</button>` : ''}</td></tr>`)}</tbody></table></div>
    ${d.editors.length ? html`<div class="card stack"><h2 style="margin:0">Calendar editors</h2>
      <p class="muted small" style="margin:0">Only these accounts add and change events. Everyone else suggests. Admins always can; an admin who covers every campus gives or removes the switch in Settings → Accounts.</p>
      <div>${d.editors.map((u) => html`<div class="small">${u.first_name ? `${u.first_name} ${u.last_name}` : u.email} <span class="muted">· ${u.role === 'admin' ? 'admin' : 'calendar editor'}</span></div>`)}</div></div>` : ''}`);

  const edit = async (c) => {
    const limited = Boolean(state.me.campusIds);
    const campuses = state.campuses.filter((x) => x.active && (!limited || state.me.campusIds.includes(x.id)));
    const ok = await dialog({
      title: c ? c.name : 'Add a calendar', submit: 'Save', wide: true,
      body: html`<div class="form">
        <label class="field">Name<input name="name" value="${c?.name || ''}" maxlength="60" required></label>
        <label class="field">Colour<input type="color" name="color" value="${c?.color || '#4f6bed'}"></label>
        <label class="field">Campus<select name="campus_id" ${c?.team_id ? 'disabled' : ''}>${options(campuses.map((x) => ({ value: x.id, label: x.name })), c?.campus_id ?? (limited ? campuses[0]?.id : ''), limited ? {} : { blank: 'Whole church' })}</select></label>
        <label class="field">Who sees it<select name="audience">${options(Object.entries(AUD).map(([value, label]) => ({ value, label })), c?.audience || 'members')}</select></label>
        <div class="field wide" data-rules><span>When only the people chosen see it</span>
          <label class="field">Everyone with this access or higher<select name="see_role">${options([{ value: 'volunteer', label: 'Volunteers and up' }, { value: 'leader', label: 'Leaders and up' }, { value: 'staff', label: 'Staff and up' }, { value: 'admin', label: 'Admins' }], c?.see_role || '', { blank: 'Nobody by access' })}</select></label>
          <span class="muted small">And people on these teams:</span>
          <div class="row" style="gap:10px;flex-wrap:wrap">${d.teams.map((t) => html`<label class="check"><input type="checkbox" data-team="${t.id}" ${c?.see_team_ids.includes(t.id) ? 'checked' : ''}> ${t.name}</label>`)}</div></div>
        ${c ? html`<label class="check wide"><input type="checkbox" name="archived" ${c.archived ? 'checked' : ''}> Archived (its events stop showing)</label>` : ''}
        <p class="muted small wide" style="margin:0">Calendar editors, and admins who cover every campus, always see every calendar.</p></div>`,
      onSubmit: async (form) => {
        const v = formData(form);
        const body = { name: v.name, color: v.color, audience: v.audience, see_role: v.see_role || '', see_team_ids: [...form.querySelectorAll('[data-team]:checked')].map((x) => Number(x.dataset.team)) };
        if (!c?.team_id) body.campus_id = v.campus_id ? Number(v.campus_id) : null;
        if (c) { body.archived = v.archived; await patch(`/calendar/admin/calendars/${c.id}`, body); } else await post('/calendar/admin/calendars', body);
      },
    });
    if (ok) { toast('Saved.'); settings(el); }
  };
  document.querySelector('[data-actions] [data-new]').onclick = () => edit(null);
  el.onclick = (e) => { const b = e.target.closest('[data-edit]'); if (b) edit(d.calendars.find((c) => c.id === Number(b.dataset.edit))); };
}

// ---------------------------------------------------------------- releases
// Events planned in private and released together. Editors who cover every campus make and change them; the planning
// group sees and edits the events inside until the release goes out.
async function releases(el) {
  setTitle('Releases', html`<a class="btn" href="#/calendar">${icon('calendar')} Calendar</a>`);
  const d = await get('/calendar/releases');
  if (!el.isConnected) return;
  const at = (t) => `${fmtDate(t.slice(0, 10), { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })} at ${timeOf(t)}`;
  const names = (ids) => ids.map((id) => d.teams.find((t) => t.id === id)?.name).filter(Boolean).join(', ') || 'only whoever made it and church-wide admins';
  const zoneName = d.zone.replace(/_/g, ' ');
  mount(el, html`<p class="muted" style="margin-top:-6px">Enter next year’s events now, hidden. They stay out of sight, in the Hub, the app, search and everywhere else, except for the planning group, until the release time (${zoneName} time). Then they appear by the normal rules, all at once.</p>
    ${d.can.manage ? html`<div><button class="btn primary" data-new>${icon('plus')} New release</button></div>` : ''}
    ${d.releases.length ? html`<div class="stack">${d.releases.map((r) => html`<div class="card stack" data-rel="${r.id}">
      <div class="row" style="gap:8px;flex-wrap:wrap"><b>${r.name}</b>${r.released_at ? html`<span class="pill good">Released</span>` : html`<span class="pill warn">Hidden until ${at(r.release_at)}</span>`}${r.announce ? html`<span class="pill info">Announcement${r.announcement_status === 'sent' ? ' sent' : ''}</span>` : ''}</div>
      <div class="small muted">Planning group: ${names(r.team_ids)}${r.event_count != null ? ` · ${r.event_count} ${r.event_count === 1 ? 'event' : 'events'}` : r.released_at ? '' : ' · you’re not in the planning group, so its events are hidden from you'}</div>
      ${r.released_at ? '' : html`<div class="row" style="gap:8px;flex-wrap:wrap">
        ${r.planner ? html`<a class="btn small primary" href="#/events/new?release=${r.id}">${icon('plus')} Add an event</a><button class="btn small" data-look="${r.id}">What becomes visible</button>` : ''}
        ${d.can.manage ? html`<button class="btn small" data-change="${r.id}">Change time or group</button><button class="btn small" data-now="${r.id}">Release now</button><button class="btn small ghost danger" data-del="${r.id}">Delete</button>` : ''}</div>`}
    </div>`)}</div>` : html`<div class="card empty">No releases yet.${d.can.manage ? ' Make one for next year’s events, with a date and time and the teams who plan it.' : ''}</div>`}
    ${d.can.manage ? html`<div class="card stack"><h2 style="margin:0">Defaults for new releases</h2>
      <p class="muted small" style="margin:0">The planning group starts with these teams (each release can change them).</p>
      <div class="row" style="gap:10px;flex-wrap:wrap">${d.teams.map((t) => html`<label class="check"><input type="checkbox" data-default="${t.id}" ${d.defaults.planning_team_ids.includes(t.id) ? 'checked' : ''}> ${t.name}</label>`)}</div>
      <div><button class="btn small" data-save-defaults>Save</button></div></div>` : ''}`);

  const form = (r) => {
    const sel = r ? r.team_ids : d.defaults.planning_team_ids;
    const [dt, tm] = (r?.release_at || '').split('T');
    return html`<div class="form">
      <label class="field wide">Name<input name="name" value="${r?.name || ''}" maxlength="60" required placeholder="2027 calendar"></label>
      <label class="field">Goes out on<input type="date" name="rd" value="${dt || ''}" required></label>
      <label class="field">at<input type="time" name="rt" value="${tm || '10:00'}" required></label>
      <p class="muted small wide" style="margin:0">${zoneName} time.</p>
      <div class="field wide"><span>Planning group: these teams see and edit it until then</span>
        <div class="row" style="gap:10px;flex-wrap:wrap">${d.teams.map((t) => html`<label class="check"><input type="checkbox" data-t="${t.id}" ${sel.includes(t.id) ? 'checked' : ''}> ${t.name}</label>`)}</div></div>
      <label class="check wide"><input type="checkbox" name="announce" ${r?.announce ? 'checked' : ''} ${d.defaults.can_announce ? '' : 'disabled'}> <span>Send one announcement when it goes out${d.defaults.can_announce ? '' : ' (needs the Announcements permission)'}</span></label>
      <label class="field wide">Announcement title<input name="at" value="${r?.announce_title || ''}" maxlength="80" placeholder="The 2027 calendar is now available"></label>
      <label class="field wide">Announcement message (optional)<textarea name="ab" rows="2" maxlength="400">${r?.announce_body || ''}</textarea></label></div>`;
  };
  const bodyOf = (f) => { const v = formData(f); return { name: v.name, release_at: `${v.rd}T${v.rt}`, team_ids: [...f.querySelectorAll('[data-t]:checked')].map((x) => Number(x.dataset.t)), announce: Boolean(v.announce), announce_title: v.at, announce_body: v.ab }; };

  el.onclick = async (e) => {
    const btn = e.target.closest('[data-change],[data-now],[data-del],[data-look]');
    const id = Number(btn?.dataset.change ?? btn?.dataset.now ?? btn?.dataset.del ?? btn?.dataset.look);
    const r = d.releases.find((x) => x.id === id);
    if (e.target.closest('[data-new]')) {
      if (await dialog({ title: 'New release', submit: 'Create', body: form(null), onSubmit: (f) => post('/calendar/releases', bodyOf(f)) })) { toast('Created. Add its events from here.'); releases(el); }
    } else if (e.target.closest('[data-change]') && r) {
      if (await dialog({ title: r.name, submit: 'Save', body: form(r), onSubmit: (f) => patch(`/calendar/releases/${r.id}`, bodyOf(f)) })) { toast('Saved.'); releases(el); }
    } else if (e.target.closest('[data-now]') && r) {
      if (!(await confirm('Release now?', `Everything in “${r.name}” becomes visible to the people who can see its calendars, straight away${r.announce ? ', and the announcement goes out' : ''}. This can’t be undone.`, 'Release now'))) return;
      try { const x = await post(`/calendar/releases/${r.id}/release`, {}); toast(`Released ${x.events} ${x.events === 1 ? 'event' : 'events'}.`); releases(el); } catch (err) { fail(err); }
    } else if (e.target.closest('[data-del]') && r) {
      const others = d.releases.filter((x) => x.id !== r.id && !x.released_at && x.planner);
      const has = r.event_count == null ? 0 : r.event_count;
      if (has) {
        const ok = await dialog({ title: `Delete “${r.name}”?`, submit: 'Delete', danger: true,
          body: html`<p>It holds ${has} ${has === 1 ? 'event' : 'events'}. They never become visible by accident.</p><label class="field">What should happen to them?<select name="what">
            <option value="delete">Delete them</option>${others.map((o) => html`<option value="move:${o.id}">Move them to “${o.name}”</option>`)}</select></label>`,
          onSubmit: (f) => { const w = formData(f).what; return del(`/calendar/releases/${r.id}`, w.startsWith('move:') ? { events: 'move', move_to: Number(w.slice(5)) } : { events: 'delete' }); } });
        if (ok) { toast('Deleted.'); releases(el); }
      } else if (await confirm(`Delete “${r.name}”?`, 'It has no events in it.', 'Delete')) { try { await del(`/calendar/releases/${r.id}`, {}); toast('Deleted.'); releases(el); } catch (err) { fail(err); } }
    } else if (e.target.closest('[data-look]') && r) {
      const p = await get(`/calendar/releases/${r.id}`);
      await dialog({ title: `${r.name}: what becomes visible`, submit: '', cancel: 'Close', body: html`<div class="stack"><p style="margin:0"><b>${p.preview.events}</b> ${p.preview.events === 1 ? 'event' : 'events'}: ${p.preview.by_audience.public} to everyone, ${p.preview.by_audience.members} to signed-in people, ${p.preview.by_audience.rules} to chosen teams${p.preview.by_audience.nobody ? `, ${p.preview.by_audience.nobody} to nobody yet (drafts)` : ''}.</p>
        ${p.preview.by_calendar.map((c) => html`<div class="small">${c.name}: ${c.count}</div>`)}
        ${p.events.slice(0, 30).map((x) => html`<div class="small"><a href="#/events/${x.id}">${x.title}</a> <span class="muted">${fmtDate(x.starts_at.slice(0, 10))}${x.status === 'draft' ? ' · draft' : ''}</span></div>`)}</div>` });
    } else if (e.target.closest('[data-save-defaults]')) {
      try { await fetchPut(); toast('Saved.'); } catch (err) { fail(err); }
    }
  };
  const fetchPut = () => put('/calendar/admin/settings', { planning_team_ids: [...el.querySelectorAll('[data-default]:checked')].map((x) => Number(x.dataset.default)) });
}
