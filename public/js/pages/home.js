import { get, patch, put, del, html, raw, mount, icon, fmtDate, fmtTime, toast, fail, dialog, today } from '../lib.js';
import { state, can, setTitle, campusQuery, groupWords } from '../app.js';
import { loadGlance } from '../glance.js';
import { course, courses } from '../labels.js';
import { greetingForHour, greetingName } from '../greeting.js';
import { sparkline, pctChange, changeText } from '../attendance-chart.js';
import { declineAssignment } from '../myschedule.js';
import { orderFor, blocks, shortRange, CARD_NAMES, arrange, isStandard, hiddenByDefault } from '../home-layout.js';

export default async function home(el) {
  const first = greetingName(state.me.name);
  const hello = greetingForHour(new Date().getHours());
  setTitle(first ? `${hello}, ${first}` : hello);
  // The name is set in italics; the text is the same for screen readers and the tab title.
  const h1 = document.querySelector('[data-title]');
  h1.classList.add('greeting');
  h1.replaceChildren(...(first ? [`${hello}, `, Object.assign(document.createElement('em'), { textContent: first })] : [hello]));
  // Staff and admins also see last Sunday's attendance; a failure here just hides the card.
  const gw = groupWords();
  const [d, att, glance] = await Promise.all([get(`/dashboard${campusQuery()}`), can('staff') ? get(`/attendance/summary?weeks=12${campusQuery('&')}`).catch(() => null) : null,
    // Volunteers with none of these switches have no cards (the server returns none); skip the request for them.
    // A flag holder below staff gets that area's card, as the area's own page allows.
    can('leader') || state.me.courses || state.managesClasses || state.me.studies || state.me.finance || state.me.lifeGroups
      ? loadGlance(campusQuery(), { me: state.me, groupOne: gw.one, groupMany: gw.many, courseOne: course(), courseMany: courses(), fmtDate }) : '']);

  // Volunteers: anything waiting for a reply comes first, then what's coming up.
  const row = (a) => html`<tr>
        <td><b class="nowrap">${fmtDate(a.starts_at)}</b><br>${a.position}<br><span class="muted small">${fmtTime(a.starts_at)} · ${a.campus_short || a.campus}</span>
          ${a.status === 'pending' ? html`<div class="row" style="margin-top:8px"><button class="btn small primary" data-accept="${a.id}">Accept</button><button class="btn small" data-decline="${a.id}">Can’t make it</button></div>` : ''}</td>
        <td>${a.status === 'pending' ? html`<span class="pill warn">Please reply</span>` : html`<span class="pill good">${icon('check')} Accepted</span>`}</td></tr>`;
  const waitingReply = d.my_next.filter((a) => a.status === 'pending');
  const comingUp = d.my_next.filter((a) => a.status !== 'pending');
  const table = (list) => html`<table class="list pair"><tbody>${list.map(row)}</tbody></table>`;
  const volunteer = !can('leader');
  const mine = d.my_next.length
    ? html`${waitingReply.length ? html`${volunteer ? '' : html`<h3 class="home-sub warn">Please reply</h3>`}${table(waitingReply)}` : ''}
        ${comingUp.length ? html`${waitingReply.length ? html`<h3 class="home-sub">Coming up</h3>` : ''}${table(comingUp)}` : ''}`
    : html`<div class="empty">You’re not scheduled for anything coming up.</div>`;

  const setupHint = can('admin') && !state.campuses.length
    ? html`<div class="alert info" style="margin-bottom:14px">Welcome! Start in <a href="#/settings/campuses">Settings → Campuses</a> to add your campuses, then import people from Faith Teams in <a href="#/settings/import">Settings → Import</a>.</div>`
    : '';

  // An account that isn't tied to a person yet has no name to greet and nothing of its own to show: say why, kindly.
  const linkHint = state.me.personId ? '' : html`<div class="alert info" style="margin-bottom:14px">Your account isn’t linked to a person yet. Ask an admin to connect it.</div>`;
  const plural = (n, one1, many) => (n === 1 ? one1 : many);
  const role = can('staff') ? 'staff' : can('leader') ? 'leader' : 'volunteer';
  const layout = state.me.homeLayout;
  // Draws the page from the cards this account can see, in the saved order (or the standard one for its role).
  const finish = (cards, extra = '') => {
    const available = orderFor(role).filter((id) => cards[id]);
    const shown = arrange(available, layout || { hidden: hiddenByDefault(available) }).filter((c) => !c.hidden).map((c) => c.id);
    const tools = available.length > 1 ? html`<div class="home-tools"><button type="button" class="btn small ghost" data-customise>${icon('settings')} Customise</button></div>` : '';
    const THIS_WEEK = ['serving', 'services', 'away'];
    const body = blocks(shown).map((b) => (b.wide
      ? html`<div class="home-sec">${cards[b.ids[0]]}</div>`
      : html`<div class="home-sec">${b.ids.some((id) => THIS_WEEK.includes(id)) && role !== 'volunteer' ? html`<h2 class="home-label">This week</h2>` : ''}<div class="home-cards" data-n="${b.ids.length}">${b.ids.map((id) => cards[id])}</div></div>`));
    mount(el, html`${setupHint}${linkHint}${extra}${tools}<div class="home-body">${body}</div>`);
    el.querySelector('[data-customise]')?.addEventListener('click', () => customise(el, available));
    bind(el);
  };

  if (!can('leader')) {
    // Volunteers keep the fuller list: anything waiting for a reply first, then what's coming up.
    finish({ serving: html`<div class="card"><div class="card-head"><h2>${volunteer && waitingReply.length ? 'Please reply' : 'Your next times serving'}</h2><a href="#/my" class="btn small">My schedule</a></div>${mine}</div>`, ...(glance ? { glance } : {}) });
    return;
  }

  const a = d.attention;
  const staff = can('staff');
  const teams = !staff ? d.my_teams : [];
  const one = teams.length === 1 ? teams[0] : null;
  const dayName = (t) => (t ? new Date(`${t.slice(0, 10)}T12:00`).toLocaleDateString(undefined, { weekday: 'long' }) : '');
  // "this Sunday" only when it is within the next six days; today, tomorrow or "next Sunday" otherwise, so the tile never points at the wrong day.
  const whenOf = (t) => {
    if (!t) return '';
    const day = t.slice(0, 10), now = today(), n = Math.round((new Date(`${day}T12:00:00Z`) - new Date(`${now}T12:00:00Z`)) / 864e5);
    return n <= 0 ? 'today' : n === 1 ? 'tomorrow' : `${n >= 7 ? 'next' : 'this'} ${dayName(t)}`;
  };
  // Each tile is hidden at zero and links to where it's fixed. Connect cards and app sign-ups show for
  // every leader, the same people the menu badge counts (/attention), so the two always agree.
  const tiles = [
    a.open_spots && { n: a.open_spots, text: one ? `open ${plural(a.open_spots, 'spot', 'spots')} on ${one.name} ${whenOf(a.open_next || one.next_service)}` : `open volunteer ${plural(a.open_spots, 'spot', 'spots')} this week`, href: '#/schedule', warn: true, team: true },
    a.not_replied && { n: a.not_replied, text: `${plural(a.not_replied, 'person hasn’t', 'people haven’t')} replied to a request`, href: '#/schedule', team: true },
    a.declines && { n: a.declines, text: `declined ${plural(a.declines, 'spot', 'spots')} to cover${a.declines_next ? ` (${fmtDate(a.declines_next)})` : ''}`,
      // To the soonest affected service's Who's serving tab, where Find a replacement is; the schedule if we don't know which.
      href: a.declines_service ? `#/services/${a.declines_service}` : '#/schedule', tab: a.declines_service ? 'people' : null, team: true },
    a.connect_cards && { n: a.connect_cards, text: `connect ${plural(a.connect_cards, 'card', 'cards')} to follow up`, href: '#/connect' },
    a.signups && { n: a.signups, text: `app ${plural(a.signups, 'sign-up', 'sign-ups')} to welcome`, href: '#/connect?tab=signups' },
    // Regulars missed the last 2+ Sundays attendance was taken (leaders: people on their teams).
    a.missing && { n: a.missing, text: `${plural(a.missing, 'regular has', 'regulars have')} missed 2+ Sundays`, href: '#/attendance', tab: null },
    staff && a.forms_new && { n: a.forms_new, text: `new ${plural(a.forms_new, 'response', 'responses')}${a.forms_title ? `: ${a.forms_title}` : ''}`, href: '#/forms' },
  ].filter(Boolean);
  const tileRow = tiles.length
    ? html`<h2 class="home-label">${staff ? 'Needs your attention' : one ? 'Your team this week' : 'Needs your attention'}</h2>
        <div class="attn" data-n="${tiles.length}">${tiles.map((t) => html`<a class="attn-tile ${t.warn ? 'warn' : ''}" href="${t.href}" ${t.tab ? raw(`data-tab-go="${t.tab}"`) : ''}><b>${t.n}</b><span>${t.text}</span></a>`)}</div>`
    : html`<div class="attn-clear">${icon('check')} You’re all caught up. Nothing needs your attention right now.</div>`;

  const teamHead = teams.length
    ? html`<div class="home-team row">
        ${one ? html`<span class="dot" style="background:${one.color}"></span><h2>${one.name}</h2><span class="muted">${one.members} ${plural(one.members, 'person', 'people')}</span>`
          : html`<h2>Your teams</h2><span class="muted">${teams.map((t) => t.name).join(', ')}</span>`}
        <span class="spacer"></span>
        ${one?.chat_id ? html`<a class="btn" href="#/chat/${one.chat_id}">${icon('chat')} Message team</a>` : ''}
        <a class="btn primary" href="#/schedule" ${one ? raw(`data-sched-team="${one.id}"`) : ''}>${icon('teams')} Schedule ${one ? 'this team' : 'a team'}</a></div>`
    : '';

  // The three "This week" cards share one pattern: the title is a link that stretches over the whole card
  // (so the card opens its page); buttons and lines inside sit above it and do their own thing.
  const svcLine = (s) => {
    const pct = s.needed ? Math.min(100, Math.round((s.filled / s.needed) * 100)) : 0;
    return html`<a class="home-line" href="#/services/${s.id}" data-tab-go="people">
      <span class="home-line-when"><b>${fmtDate(s.starts_at)} · ${fmtTime(s.starts_at)}</b><span class="muted small"><span class="dot" style="background:${s.campus_color}"></span>${s.campus_short || s.campus}</span></span>
      ${s.needed ? html`<span class="bar" aria-hidden="true"><i style="width:${pct}%"></i></span>` : html`<span></span>`}
      ${s.needed ? (s.open_total ? html`<span class="pill warn">${s.open_total} open</span>` : html`<span class="pill good">${icon('check')} Filled</span>`) : html`<span class="muted small">${s.accepted} accepted</span>`}
    </a>`;
  };
  const openSpots = d.services.reduce((n, s) => n + s.open_total, 0);
  const spotsNeeded = d.services.reduce((n, s) => n + s.needed, 0);
  const svcHead = `${d.services.length} ${plural(d.services.length, 'service', 'services')}${spotsNeeded ? ` · ${openSpots ? `${openSpots} open ${plural(openSpots, 'spot', 'spots')}` : 'every spot filled'}` : ''}`;
  const SHOW = 6;
  const services = d.services.length
    ? html`<div class="card home-card"><div class="card-head"><h2><a class="home-card-link" href="#/services">${one ? `${one.name} this week` : 'This week’s services'}</a></h2></div>
        <p class="home-big">${svcHead}</p>
        <div class="home-lines">${d.services.slice(0, SHOW).map(svcLine)}</div>
        ${d.services.length > SHOW ? html`<p class="muted small home-more">and ${d.services.length - SHOW} more</p>` : ''}<span class="home-go" aria-hidden="true">All services ›</span></div>`
    : html`<div class="card home-card"><div class="card-head"><h2><a class="home-card-link" href="#/services">${one ? `${one.name} this week` : 'This week’s services'}</a></h2></div><div class="empty">No services in the next 7 days. ${staff ? html`<a href="#/services" class="home-above">Add services</a>` : ''}</div></div>`;

  // "Last Sunday" attendance: the latest week with a number, a sparkline of the 12 weeks, and the change vs a year ago.
  const latest = att?.weeks.filter((w) => w.total != null).pop();
  const attCard = latest
    ? html`<a class="card att-home" href="#/attendance"><div class="card-head"><h2>${latest.week === att.to ? 'Last Sunday' : 'Latest attendance'}</h2><span class="muted small">${fmtDate(latest.week)}</span></div>
        <div class="att-big">${latest.total}</div>
        ${pctChange(latest.total, latest.prev_total) != null ? html`<div class="muted small">${changeText(pctChange(latest.total, latest.prev_total))}</div>` : ''}
        <div class="att-spark-wrap">${sparkline(att.weeks.map((w) => w.total), 'Attendance over the last 12 weeks')}</div></a>`
    : '';

  // Away this week: a count and a few first names; the card opens the Away page (everyone, with dates and reasons).
  const away = d.away;
  const awayCard = html`<div class="card home-card"><div class="card-head"><h2><a class="home-card-link" href="#/away">${teams.length ? 'Away on your team' : 'Away this week'}</a></h2></div>${away.count
    ? html`<p class="home-big"><b>${away.count}</b> away this week</p>
        <ul class="home-away">${away.people.map((x) => html`<li><b>${x.name}</b><span class="muted">${shortRange(x.start_date, x.end_date)}</span></li>`)}</ul>
        ${away.count > away.people.length ? html`<p class="muted small home-more">and ${away.count - away.people.length} more</p>` : ''}<span class="home-go" aria-hidden="true">See who’s away ›</span>`
    : html`<p class="home-big">Nobody away this week</p><p class="muted">Nobody has marked themselves away.</p><span class="home-go" aria-hidden="true">See who’s away ›</span>`}</div>`;

  // Your next time serving: just the next one, with the reply buttons on the card; the card opens My schedule.
  const next = waitingReply[0] || comingUp[0];
  const moreReplies = waitingReply.length - (next?.status === 'pending' ? 1 : 0);
  const yourTime = html`<div class="card home-card"><div class="card-head"><h2><a class="home-card-link" href="#/my">Your next time serving</a></h2></div>${next
    ? html`<p class="muted small home-when">${fmtDate(next.starts_at)} · ${fmtTime(next.starts_at)} · ${next.campus_short || next.campus}</p>
        <p class="home-big">${next.position}</p>
        ${next.status === 'pending'
    ? html`<div class="row home-act"><button class="btn small primary" data-accept="${next.id}">Accept</button><button class="btn small" data-decline="${next.id}">Can’t make it</button></div>`
    : html`<div><span class="pill good">${icon('check')} Accepted</span></div>`}
        ${moreReplies ? html`<p class="warn-text small home-more">${moreReplies} more ${plural(moreReplies, 'needs', 'need')} a reply</p>` : ''}`
    : html`<div class="empty">You’re not scheduled for anything coming up.</div>`}<span class="home-go" aria-hidden="true">My schedule ›</span></div>`;
  const p = d.people;
  const totals = html`<p class="home-totals muted small"><b>${p.total ?? 0}</b> people · <b>${p.members ?? 0}</b> members · <b>${p.new_guests ?? 0}</b> new guests in 30 days</p>`;
  // Every card has a stable id; the ones this role can't see simply aren't in `cards`.
  finish({ attention: tileRow, services, serving: yourTime, away: awayCard, ...(staff ? { attendance: attCard, totals } : {}), ...(glance ? { glance } : {}) }, teamHead);
}

// After "+ Person" / "+ Group" / "+ Course" the page opens by itself; press its add button once it has drawn
// (a few tries; if it never shows up the person simply lands on the page).
function openAdd() {
  let tries = 0;
  const t = setInterval(() => {
    const b = document.querySelector('[data-actions] [data-add], [data-actions] [data-new]');
    if (b) { clearInterval(t); b.click(); } else if (++tries > 20) clearInterval(t);
  }, 100);
}

function bind(el) {
  el.onclick = async (e) => {
    // Remember which tab or team the link should open on; the link itself then does its normal thing.
    const go = e.target.closest('[data-tab-go]');
    if (go) { try { sessionStorage.setItem('mb.service.tab', go.dataset.tabGo); } catch { /* not remembered */ } }
    // Quick actions on the glance cards: "Guests" opens People already filtered; "+ Person" opens its Add dialog.
    const gp = e.target.closest('[data-g-people]');
    if (gp) { try { sessionStorage.setItem('mb.people', JSON.stringify({ status: gp.dataset.gPeople })); } catch { /* not remembered */ } }
    if (e.target.closest('[data-g-add]')) openAdd();
    const sched = e.target.closest('[data-sched-team]');
    if (sched) {
      try { sessionStorage.setItem('mb.schedule', JSON.stringify({ ...JSON.parse(sessionStorage.getItem('mb.schedule') || '{}'), teamId: Number(sched.dataset.schedTeam) })); } catch { /* not remembered */ }
    }
    const b = e.target.closest('[data-accept], [data-decline]');
    if (!b) return;
    try {
      if (b.dataset.decline) {
        if (await declineAssignment(b.dataset.decline)) home(el);
        return;
      }
      await patch(`/assignments/${b.dataset.accept}`, { status: 'accepted' });
      toast('Thanks for serving!');
      home(el);
    } catch (err) { fail(err); }
  };
}

// "Customise": show or hide each Home card and move it up or down (buttons, no dragging, so it works
// on a phone). Reset only changes the dialog; nothing is saved until Save.
async function customise(el, available) {
  let cards = arrange(available, state.me.homeLayout || { hidden: hiddenByDefault(available) });
  const row = (c) => html`<li class="cust-row" data-id="${c.id}">
      <label class="cust-main"><input type="checkbox" class="switch" ${c.hidden ? '' : 'checked'} aria-label="Show ${CARD_NAMES[c.id]}"><b>${CARD_NAMES[c.id]}</b></label>
      <button type="button" class="icon-btn cust-move" data-move="-1" aria-label="Move ${CARD_NAMES[c.id]} up">${icon('up')}</button>
      <button type="button" class="icon-btn cust-move" data-move="1" aria-label="Move ${CARD_NAMES[c.id]} down">${icon('down')}</button></li>`;
  const read = (d) => [...d.querySelectorAll('.cust-row')].map((li) => ({ id: li.dataset.id, hidden: !li.querySelector('input').checked }));
  const draw = (d) => {
    const list = d.querySelector('.cust-list');
    mount(list, html`${cards.map(row)}`);
    list.firstElementChild?.querySelector('[data-move="-1"]').setAttribute('disabled', '');
    list.lastElementChild?.querySelector('[data-move="1"]').setAttribute('disabled', '');
  };
  const saved = await dialog({
    title: 'Customise Home', submit: 'Save', cancel: 'Cancel',
    body: html`<p class="muted">Choose what you see on Home, and the order. This is just for you.</p><ul class="cust-list"></ul>
      <button type="button" class="btn small" data-reset>Reset to default</button>`,
    onOpen: (d) => {
      draw(d);
      d.addEventListener('click', (e) => {
        if (e.target.closest('[data-reset]')) { cards = available.map((id) => ({ id, hidden: hiddenByDefault(available).includes(id) })); draw(d); return; }
        const mv = e.target.closest('[data-move]');
        if (!mv || mv.disabled) return;
        cards = read(d);
        const i = cards.findIndex((c) => c.id === mv.closest('.cust-row').dataset.id);
        const j = i + Number(mv.dataset.move);
        [cards[i], cards[j]] = [cards[j], cards[i]];
        draw(d);
        // Keep focus on the card that moved, on the same direction button if it can still go that way.
        const moved = d.querySelectorAll('.cust-row')[j];
        (moved.querySelector(`[data-move="${mv.dataset.move}"]:not([disabled])`) || moved.querySelector('[data-move]:not([disabled])'))?.focus();
      });
    },
    onSubmit: async (_f, d) => {
      const next = read(d);
      // Back to exactly the standard Home: forget the saved layout rather than store a copy of it.
      if (isStandard(next, available)) { await del('/me/home-layout'); state.me.homeLayout = null; return true; }
      const r = await put('/me/home-layout', { order: next.map((c) => c.id), hidden: next.filter((c) => c.hidden).map((c) => c.id) });
      state.me.homeLayout = r.home_layout;
      return true;
    },
  });
  if (saved) { toast('Home updated.'); home(el); }
}
