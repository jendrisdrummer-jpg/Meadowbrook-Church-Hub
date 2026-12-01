// Away: who has marked themselves away in a chosen week (seven days), for the people this account may see.
// Staff see everyone at their campuses; a team leader sees people on the teams they lead. Opened from the Away card on Home.
import { get, html, mount, icon, fmtDate, addDays, fail } from '../lib.js';
import { setTitle, campusQuery } from '../app.js';

export default async function away(el) {
  setTitle('Away');
  let from = null; // null = this week; the server says what today is
  let team = '';

  async function draw() {
    let d;
    const q = new URLSearchParams(campusQuery().slice(1));
    if (from) q.set('from', from);
    if (team) q.set('team_id', team);
    try { d = await get(`/away?${q}`); } catch (e) { fail(e); return; }
    from = d.from;
    const thisWeek = d.from === d.today;
    const range = `${fmtDate(d.from)} – ${fmtDate(d.to)}`;
    const when = thisWeek ? 'this week' : 'that week';
    mount(el, html`<div class="away-bar row">
        <div class="row away-week"><button class="btn small" data-shift="-7" aria-label="The week before">${icon('back')}</button>
          <div class="away-range" aria-live="polite"><b>${thisWeek ? 'This week' : 'Week of'}</b> <span class="muted">${range}</span></div>
          <button class="btn small" data-shift="7" aria-label="The week after">${icon('forward')}</button>
          ${thisWeek ? '' : html`<button class="btn small" data-today>This week</button>`}</div>
        <label class="away-pick small muted">Starting <input type="date" data-from value="${d.from}"></label>
        ${d.teams.length > 1 ? html`<label class="away-pick small muted">Team <select data-team><option value="">Everyone</option>${d.teams.map((t) => html`<option value="${t.id}" ${String(t.id) === team ? 'selected' : ''}>${t.name}</option>`)}</select></label>` : ''}
      </div>
      <div class="card">${d.away.length
    ? html`<p class="away-count"><b>${d.count}</b> ${d.count === 1 ? 'person is' : 'people are'} away ${when}.</p>
        <table class="list stack-sm away-table"><thead><tr><th>Who</th><th>Dates</th><th>Reason</th></tr></thead><tbody>${d.away.map((b) => html`<tr>
          <td><a href="#/people/${b.person_id}"><b>${b.nickname || b.first_name} ${b.last_name}</b></a>${b.teams.length ? html`<div class="muted small">${[...new Set(b.teams)].join(', ')}</div>` : ''}</td>
          <td class="away-dates">${fmtDate(b.start_date)}${b.end_date !== b.start_date ? ` – ${fmtDate(b.end_date)}` : ''}</td>
          <td class="muted away-why">${b.reason || ''}</td></tr>`)}</tbody></table>`
    : html`<div class="empty">${icon('check')} Nobody has marked themselves away ${when}.</div>`}</div>`);
  }

  el.onclick = (e) => {
    const shift = e.target.closest('[data-shift]');
    if (shift) { from = addDays(from, Number(shift.dataset.shift)); draw(); }
    if (e.target.closest('[data-today]')) { from = null; draw(); }
  };
  el.onchange = (e) => {
    if (e.target.matches('[data-from]') && /^\d{4}-\d{2}-\d{2}$/.test(e.target.value)) { from = e.target.value; draw(); }
    if (e.target.matches('[data-team]')) { team = e.target.value; draw(); }
  };
  await draw();
}
