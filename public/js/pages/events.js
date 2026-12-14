// Events: what's coming up, for the app's calendar. Each event can take sign-ups.
import { get, html, mount, icon, fmtDate, fmtTime } from '../lib.js';
import { state, setTitle, go } from '../app.js';

const money = (c) => `$${((c || 0) / 100).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export function eventWhen(e) {
  const day = fmtDate(e.starts_at.slice(0, 10), { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
  return e.all_day ? day : `${day} · ${fmtTime(e.starts_at)}`;
}

export default async function events(el) {
  const past = new URLSearchParams(location.hash.split('?')[1] || '').get('view') === 'past';
  const editor = Boolean(state.me.calendarEditor);
  setTitle('Events', editor ? html`<a class="btn primary" href="#/events/new">${icon('plus')} New event</a>` : html`<a class="btn" href="#/calendar">${icon('calendar')} Calendar</a>`);
  const list = (await get(`/admin/events${past ? '?scope=past' : ''}`)).filter((e) => !state.campusId || !e.campus_id || e.campus_id === state.campusId);
  mount(el, html`<p class="muted" style="margin-top:-6px">Live events show on the church app’s calendar (turn on the Events tab or add an Upcoming events widget in the App Builder). ${editor ? 'Turn on sign-ups to collect RSVPs, answers and payments.' : 'Calendar editors add and change events; you can see who signed up. To ask for an event, suggest one from the Calendar.'}</p>
    <div class="tabs"><button class="${past ? '' : 'on'}" data-view="">Upcoming</button><button class="${past ? 'on' : ''}" data-view="past">Past</button></div>
    ${list.length ? html`<div class="card"><table class="list stack-sm"><thead><tr><th scope="col">Event</th><th scope="col">When</th><th scope="col">Sign-ups</th><th scope="col"></th></tr></thead><tbody>
      ${list.map((e) => html`<tr data-id="${e.id}" class="clickable">
        <td><div class="row" style="gap:10px;flex-wrap:nowrap">${e.image ? html`<img src="${e.image}" alt="" class="ev-mini">` : html`<span class="ev-mini ev-mini-blank">${icon('calendar')}</span>`}
          <span style="min-width:0"><b>${e.title}</b><br><span class="muted small">${[e.location, e.campus_short || e.campus_name || 'All campuses'].filter(Boolean).join(' · ')}</span></span></div></td>
        <td class="nowrap">${eventWhen(e)}</td>
        <td>${e.signup ? html`<b>${e.people}</b> ${e.people === 1 ? 'person' : 'people'}${e.capacity ? html` <span class="muted">of ${e.capacity}</span>` : ''}${e.paid ? html`<div class="muted small">${money(e.paid)} paid</div>` : ''}` : html`<span class="muted">—</span>`}</td>
        <td style="text-align:right">${e.status === 'cancelled' ? html`<span class="pill bad">Cancelled</span>` : e.status === 'draft' ? html`<span class="pill">Draft</span>` : e.repeats_words || e.rrule ? html`<span class="pill info">Repeats</span>` : e.published ? (e.visibility === 'members' ? html`<span class="pill info">Members only</span>` : html`<span class="pill good">Published</span>`) : html`<span class="pill info">Team calendar</span>`}</td></tr>`)}
      </tbody></table></div>`
    : html`<div class="card empty">${past ? 'No past events yet. Events appear here after their date.'
      : html`<b>No upcoming events.</b><br>Events like a baptism Sunday, a picnic or a class show here and in the church app once they’re live. They can take sign-ups and payments too.${editor ? html`<br><a class="btn primary" href="#/events/new" style="margin-top:12px">${icon('plus')} Add an event</a>` : ''}`}</div>`}`);
  el.onclick = (e) => {
    const t = e.target.closest('[data-view]');
    if (t) return go(`/events${t.dataset.view ? `?view=${t.dataset.view}` : ''}`);
    const row = e.target.closest('tr[data-id]');
    if (row) go(`/events/${row.dataset.id}`);
  };
}
