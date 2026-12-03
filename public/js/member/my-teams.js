// My teams (member app, leaders and up): the next weeks of services for the teams this person may see, who is serving in which
// role and how they replied, and what needs them (who hasn't replied, open spots and declines). It reads `GET /schedule`, `/teams`
// and `/chats` as they are, so the server's team and campus limits decide everything shown; nothing here widens what anyone sees.
// Building or editing a whole schedule stays in the Hub ("Open full schedule").
import { get, html, mount, icon, displayName, fmtDate, fmtTime, fail } from '../lib.js';
import { assignDialog, sendRequests, teamChats, remindTeamAcrossServices } from '../scheduling.js';
import { buildMyTeams, monthsToLoad, localStamp } from './my-teams-model.js';
import { hubHref } from './widgets.js';

const WEEKS = 8;
const FIRST_WEEKS = 4; // the list shows these first; the rest is one tap away (the “Needs you” card always covers all of them)
const SHOW = 5; // how many lines of a list show before "Show all"
const STATUS = {
  accepted: ['good', 'Accepted'], waiting: ['', 'Waiting for a reply'], declined: ['bad', 'Declined'], draft: ['draft', 'Not asked yet'],
};
const dayTime = (at) => `${fmtDate(at, { weekday: 'short', month: 'short', day: 'numeric' })} · ${fmtTime(at)}`;
const dot = (c) => html`<span class="dot" style="background:${c || 'var(--muted)'}"></span>`;

export async function myTeamsPage(el, { app, setTitle }) {
  setTitle('My teams');
  const leader = ['leader', 'staff', 'admin'].includes(app.user?.role);
  const staff = ['staff', 'admin'].includes(app.user?.role);
  if (!leader) {
    // The server would say no too (these routes need a leader); this just says it kindly.
    mount(el, html`<div class="m-empty" data-mt-volunteer>${icon('people')}<p>This page is for team leaders. You’ll find your own turns to serve under Serve.</p></div>`);
    return;
  }
  const saved = () => { try { return Number(sessionStorage.getItem('mb.app.myTeam')) || null; } catch { return null; } };
  let teamId = saved();
  let grids = [];
  let teamList = [];
  let chats = new Map();
  let ledNone = false;
  let allWeeks = false;

  async function load() {
    const [g, t, c] = await Promise.all([
      Promise.all(monthsToLoad(new Date(), WEEKS).map((m) => get(`/schedule?month=${m}`))),
      get('/teams').catch(() => []),
      teamChats(),
    ]);
    grids = g;
    chats = c;
    ledNone = !staff && g.every((x) => Array.isArray(x.led_team_ids) && !x.led_team_ids.length);
    // The team picker: the teams a leader leads, or (staff and admins) every team they may see. The server already limited the list.
    teamList = t.filter((x) => (staff ? true : x.mine)).map((x) => ({ id: x.id, name: x.name, color: x.color }));
    if (teamId && !teamList.some((x) => x.id === teamId)) teamId = null;
    draw();
  }

  function draw() {
    const m = buildMyTeams(grids, { weeks: WEEKS, teamId });
    const team = teamList.find((x) => x.id === teamId);
    const cut = localStamp(new Date(Date.now() + FIRST_WEEKS * 7 * 864e5));
    const shownServices = allWeeks ? m.services : m.services.filter((s) => s.starts_at <= cut);
    const later = m.services.length - shownServices.length;
    const chat = (id) => chats.get(id);
    const picker = teamList.length > 1 ? html`<div class="m-chips mt-chips" role="group" aria-label="Show a team">
      <button class="chip ${teamId ? '' : 'on'}" data-pick="" aria-pressed="${teamId ? 'false' : 'true'}">All teams</button>
      ${teamList.map((x) => html`<button class="chip ${x.id === teamId ? 'on' : ''}" data-pick="${x.id}" aria-pressed="${x.id === teamId ? 'true' : 'false'}">${dot(x.color)} ${x.name}</button>`)}</div>` : '';
    const message = team && chat(team.id) ? html`<a class="btn mt-msg" href="#/chat/${chat(team.id)}" data-message-team>${icon('chat')} Message ${team.name}</a>`
      : !team && teamList.length === 1 && chat(teamList[0].id) ? html`<a class="btn mt-msg" href="#/chat/${chat(teamList[0].id)}" data-message-team>${icon('chat')} Message ${teamList[0].name}</a>` : '';

    const gapRows = m.gaps.map((g, i) => html`<div class="mt-gap" data-gap="${i}">
      <div class="mt-gap-what"><b>${dayTime(g.starts_at)} · ${g.position}</b>
        <span class="muted small">${[g.team_name, app.campuses.length > 1 && !g.team_name.includes(g.campus_short || '') ? g.campus_short : ''].filter(Boolean).join(' · ')}</span>
        ${g.type === 'declined' ? html`<span class="small"><span class="pill bad">Declined</span> ${displayName(g.person)}${g.reason ? html` <span class="muted">“${g.reason}”</span>` : ''}</span>`
          : html`<span class="small"><span class="pill warn">Open spot</span></span>`}</div>
      ${g.can ? html`<button class="btn small" data-find="${i}">${g.type === 'declined' ? 'Find a replacement' : 'Find someone'}</button>` : ''}</div>`);
    const waitingBlocks = m.waiting.map((w, i) => html`<div class="mt-block">
      <div class="mt-block-head"><span class="grow">${dot(w.team.color)} <b>${w.team.name}</b><span class="muted small"> · ${w.count} ${w.count === 1 ? 'hasn’t' : 'haven’t'} replied</span></span>
        ${w.can ? html`<button class="btn small" data-remind="${i}">${icon('bell')} Remind${w.mayCount < w.count ? ` ${w.mayCount}` : ''}</button>` : ''}
        ${!team && chat(w.team.id) ? html`<a class="btn small ghost" href="#/chat/${chat(w.team.id)}" data-message-team aria-label="Message ${w.team.name}">${icon('chat')}</a>` : ''}</div>
      <details class="mt-more"><summary>See who</summary><ul class="mt-lines">${w.items.map((x) => html`<li><b>${displayName(x.person)}</b> <span class="muted small">${x.position} · ${dayTime(x.starts_at)}</span></li>`)}</ul></details></div>`);
    const draftBlocks = m.drafts.filter((d) => d.can).map((d, i) => html`<div class="mt-block">
      <div class="mt-block-head"><span class="grow">${dot(d.team.color)} <b>${d.team.name}</b><span class="muted small"> · ${d.count} ${d.count === 1 ? 'person' : 'people'} not asked yet</span></span>
        <button class="btn small primary" data-send="${m.drafts.indexOf(d)}">${icon('send')} Send ${d.count} ${d.count === 1 ? 'request' : 'requests'}</button></div></div>`);
    const needs = waitingBlocks.length || gapRows.length || draftBlocks.length;
    const lines = (rows) => html`${rows.slice(0, SHOW)}${rows.length > SHOW ? html`<details class="mt-more"><summary>Show all ${rows.length}</summary>${rows.slice(SHOW)}</details>` : ''}`;

    const empty = ledNone
      ? html`<div class="m-empty" data-mt-empty>${icon('people')}<p>You aren’t set up as the leader of a team yet. When the church office adds you to a team as its leader, it shows up here.</p></div>`
      : html`<div class="m-empty" data-mt-empty>${icon('calendar')}<p>No services need ${team ? team.name : 'your teams'} in the next ${WEEKS} weeks yet. When positions are set for a service, they appear here.</p></div>`;

    mount(el, html`${picker}${message}
      ${m.services.length ? html`<section class="card mt-needs" aria-labelledby="mt-needs-h" data-mt-needs><h2 id="mt-needs-h">Needs you</h2>
        ${needs ? html`${waitingBlocks.length ? html`<div class="mt-group" data-mt-waiting><h3>Who hasn’t replied</h3>${waitingBlocks}</div>` : ''}
          ${gapRows.length ? html`<div class="mt-group" data-mt-gaps><h3>Open spots and declines <span class="pill">${gapRows.length}</span></h3>${lines(gapRows)}</div>` : ''}
          ${draftBlocks.length ? html`<div class="mt-group" data-mt-drafts><h3>Not asked yet</h3>${draftBlocks}<p class="muted small" style="margin:6px 0 0">Anyone you add stays a draft until you send the request.</p></div>` : ''}`
          : html`<p class="mt-ok" data-mt-ok>${icon('check')} <span>You’re all caught up. Everyone has replied and every spot is filled for the next ${WEEKS} weeks.</span></p>`}</section>` : ''}
      ${m.services.length ? html`<h2 class="mt-h">Coming up</h2>${shownServices.map((s) => html`<article class="card mt-svc" data-service="${s.id}">
        <header class="mt-svc-head"><div class="grow"><b>${dayTime(s.starts_at)}</b>
            <span class="muted small">${[app.campuses.length > 1 ? s.campus_short || s.campus_name : '', s.title].filter(Boolean).join(' · ')}</span></div>
          <span class="mt-flags">${s.counts.open ? html`<span class="pill warn">${s.counts.open} open</span>` : ''}${s.counts.waiting ? html`<span class="pill">${s.counts.waiting} waiting</span>` : ''}${!s.counts.open && !s.counts.waiting ? html`<span class="pill good">${icon('check')} Filled</span>` : ''}</span></header>
        ${s.teams.map((t) => html`<div class="mt-team"><div class="mt-team-name">${dot(t.color)} ${t.name}</div>
          ${t.positions.map((p) => html`<div class="mt-pos"><div class="mt-pos-name"><b>${p.name}</b>${p.needed ? html` <span class="muted small">${p.needed - p.open} of ${p.needed}</span>` : ''}</div>
            <ul class="mt-people">${p.people.map((a) => html`<li class="mt-person"><span class="mt-name">${displayName(a)}</span><span class="pill ${STATUS[a.kind][0]}">${a.kind === 'accepted' ? icon('check') : ''}${STATUS[a.kind][1]}</span></li>`)}
              ${Array.from({ length: p.open }, () => html`<li class="mt-person mt-open"><span class="mt-name">Open spot</span><span class="pill warn">Needs someone</span></li>`)}
              ${!p.people.length && !p.open ? html`<li class="mt-person"><span class="muted small">Not needed this time</span></li>` : ''}</ul></div>`)}</div>`)}
        <a class="small mt-plan" href="#/plan/${s.id}">See the order of service ${icon('forward', 'ic small-ic')}</a></article>`)}
        ${later ? html`<button class="btn mt-later" data-later>Show ${later} more ${later === 1 ? 'service' : 'services'} (weeks ${FIRST_WEEKS + 1} to ${WEEKS})</button>` : ''}` : empty}
      <div class="card mt-full"><p class="muted small" style="margin:0 0 10px">To build or change a whole schedule, use the full schedule in the Hub.</p>
        <a class="btn" href="${hubHref(app, '#/schedule')}" data-open-hub>${icon('external')} Open full schedule</a></div>`);

    el.onclick = async (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      try {
        if (b.dataset.pick !== undefined) {
          teamId = Number(b.dataset.pick) || null;
          try { if (teamId) sessionStorage.setItem('mb.app.myTeam', teamId); else sessionStorage.removeItem('mb.app.myTeam'); } catch { /* private window */ }
          return draw();
        }
        if (b.matches('[data-later]')) { allWeeks = true; return draw(); }
        if (b.dataset.remind !== undefined) {
          const w = m.waiting[Number(b.dataset.remind)];
          if (await remindTeamAcrossServices(w.team, w.services)) await load();
        }
        if (b.dataset.find !== undefined) {
          const g = m.gaps[Number(b.dataset.find)];
          // The same picker the Hub opens; whoever is chosen is added as a draft (the "Not asked yet" list), so nobody is told until Send.
          await assignDialog(g.service_id, { id: g.position_id, name: g.position }, g.taken, () => load().catch(fail));
        }
        if (b.dataset.send !== undefined) {
          const d = m.drafts[Number(b.dataset.send)];
          if (await sendRequests(d.serviceIds, d.team.id)) await load();
        }
      } catch (err) { fail(err); }
    };
  }

  await load();
}
