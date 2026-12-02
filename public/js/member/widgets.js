// Draws the home screen: widgets on a grid four columns wide, each at its own size and style.
// ctx: { app, mine (my schedule), tasks (my open tasks), edit (App Builder preview), signInHref, videoEmbed }
import { html, raw, icon, fmtDate, fmtTime, DAYS } from '../lib.js';
import { withAppMarker } from '../from-app.js';
import { taskRow } from '../tasks.js';
import { WIDGETS, SIZES, isHex, linkableTab, announcementLive, QUICK_DESTS, quickTilesOf, canSeeItem, whoIs } from '../app-widgets.js';
import { whenText, badge } from './events.js';
import { livePicture } from './watch.js';
import { thisWeekInner } from './thisweek.js';
import { campusServices, ownCampus } from './campus-times.js';

const clock = (hhmm) => new Date(`2000-01-01T${hhmm}:00`).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

// White or near-black text, whichever reads better on a custom color.
function inkFor(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.4 ? '#111418' : '#ffffff';
}

// Where a widget (or one link in a list) goes. A tab that no longer exists, or is a website tab or
// a switched-off page, gives no link at all, so nobody lands on a dead "#/missing" screen.
let tabsNow = [];
const href = (w) => (w.url ? w.url : w.tab && linkableTab(tabsNow, w.tab) ? `#/${w.tab}` : '');
const isWeb = (u) => /^https?:\/\//i.test(u);

// One widget's outer box. Links make the whole tile tappable.
function box(w, inner, { link = href(w), cls = '' } = {}) {
  const size = SIZES[w.size] || SIZES.F;
  const style = [`grid-column:span ${size.w}`, size.h ? `grid-row:span ${size.h}` : ''];
  if (w.style === 'color' && isHex(w.color)) style.push(`--wbg:${w.color}`, `--wfg:${inkFor(w.color)}`);
  if (w.image) style.push(`--wimg:url('${w.image}')`);
  const classes = `w w-${w.type} sz-${w.size} st-${w.style || 'card'} ${w.image ? 'has-img' : ''} ${cls}`;
  const css = style.filter(Boolean).join(';');
  if (link) return html`<a data-wid="${w.id}" class="${classes}" style="${css}" href="${link}" ${w.url ? raw('target="_blank" rel="noopener"') : ''}>${inner}</a>`;
  return html`<div data-wid="${w.id}" class="${classes}" style="${css}">${inner}</div>`;
}

// A link into the hub (the same page a leader would open there; the hub checks their access). Same address the More tab's Staff dashboard uses.
// The marker tells the Hub to offer a way back to the app (see from-app.js).
export const hubHref = (app, hash) => `${app.hub_url ? `${app.hub_url}/` : '/'}${withAppMarker(hash)}`;
const atLeastLeader = (u) => Boolean(u) && ['leader', 'staff', 'admin'].includes(u.role);
// "today", "tomorrow" or "in 4 days" for the next service.
function relativeDay(start, now = new Date()) {
  const days = Math.round((new Date(start).setHours(0, 0, 0, 0) - new Date(now).setHours(0, 0, 0, 0)) / 864e5);
  return days <= 0 ? 'today' : days === 1 ? 'tomorrow' : `in ${days} days`;
}

// What a widget that has nothing to show looks like in the App Builder (it's hidden in the app).
const placeholder = (w, why) => box(w, html`<div class="w-empty">${icon('info')}<b>${WIDGETS[w.type].label}</b><span>${why}</span></div>`, { link: '', cls: 'w-ghost' });

export function widget(w, ctx) {
  const { app } = ctx;
  tabsNow = app.config.tabs;
  const tall = w.size === 'F';
  const tabFor = (type) => app.config.tabs.find((t) => t.type === type)?.id || type;
  switch (w.type) {
    case 'button':
      return box(w, html`<span class="w-ic">${icon(w.icon || 'link')}</span><b class="w-label">${w.label}</b>`);
    case 'image': {
      // No picture saved, or one that won't load (the probe image reports that), shows a tidy
      // placeholder instead of a broken image.
      const caption = w.title ? html`<b class="w-caption">${w.title}</b>` : '';
      if (!w.image) return box(w, html`<span class="w-pic-missing">${icon('image')}<span>Picture not available</span></span>${caption}`, { cls: 'w-broken' });
      return box(w, html`<img class="w-probe" src="${w.image}" alt="" hidden><span class="w-pic-missing">${icon('image')}<span>Picture not available</span></span>${caption}`);
    }
    case 'announcement': {
      if (!announcementLive(w, app.today)) return ctx.edit ? placeholder(w, `Ended ${w.ends}. Hidden in the app`) : null;
      const go = href(w);
      return box(w, html`<span class="w-ic">${icon('bell')}</span><span class="w-ann-text"><b class="w-label">${w.title}</b>${w.text ? html`<span class="w-ann-body">${w.text}</span>` : ''}</span>${go ? icon('forward', 'ic w-chev') : ''}`, { link: go, cls: 'w-ann' });
    }
    case 'linklist': {
      const rows = (w.links || []).filter((x) => canSeeItem(x, w, whoIs(app.user || app.account))).map((x) => ({ x, to: href(x) })).filter((r) => r.to);
      if (!rows.length) return ctx.edit ? placeholder(w, 'Add links to show them here') : null;
      return box(w, html`${w.title ? html`<h2>${w.title}</h2>` : ''}<div class="w-ll">${rows.map(({ x, to }) => html`<a class="w-ll-row" href="${to}" ${isWeb(to) ? raw('target="_blank" rel="noopener"') : ''}><span class="grow">${x.label}</span>${icon('forward', 'ic w-chev')}</a>`)}</div>`, { link: '' });
    }
    case 'welcome': {
      // For visitors and people waiting to be connected (the Home screen only draws it for them): the next service and where to start.
      const own = ownCampus(app);
      const next = nextService(app.times.filter((t) => !own || t.campus_id === own));
      const connect = `#/${tabFor('connect')}`;
      // A church that kept its own "I’m new here" button doesn't get a second one.
      const hasOwnButton = (app.config.home || []).some((x) => x.type === 'button' && x.tab === 'connect');
      let service = '';
      if (next) {
        const { t, start } = next;
        const same = app.times.filter((x) => x.campus_id === t.campus_id && x.day_of_week === t.day_of_week && x.start_time !== t.start_time).map((x) => clock(x.start_time));
        const camp = app.campuses.find((c) => c.id === t.campus_id);
        service = html`<span class="w-sub">Next service · ${relativeDay(start)}</span><b class="w-big-time">${DAYS[t.day_of_week]} ${clock(t.start_time)}</b>
          <span class="w-sub">${[same.length ? `also ${same.join(' & ')}` : '', app.campuses.length > 1 ? t.campus_name : '', camp?.address].filter(Boolean).join(' · ')}</span>`;
      }
      const maps = next && app.campuses.find((c) => c.id === next.t.campus_id)?.address;
      return box(w, html`${w.text ? html`<small>${app.church_name}</small><h2>${w.title || 'Welcome'}</h2><p>${w.text}</p>` : ''}${service}
        <div class="w-btns">${hasOwnButton ? '' : html`<a class="btn primary" href="${connect}">${icon('hand')} I’m new here</a>`}${maps ? html`<a class="btn" href="https://maps.google.com/?q=${encodeURIComponent(maps)}" target="_blank" rel="noopener">${icon('map')} Directions</a>` : ''}</div>`, { link: '' });
    }
    case 'text':
      return box(w, html`${w.title ? html`<h2>${w.title}</h2>` : ''}${w.text ? html`<p>${w.text}</p>` : ''}`, { link: '' });
    case 'countdown': {
      const next = nextService(app.times.filter((t) => !w.campus_id || t.campus_id === w.campus_id));
      if (!next) return ctx.edit ? placeholder(w, 'Add repeating services to count down to') : null;
      const { t, start } = next;
      const where = app.campuses.length > 1 ? t.campus_short || t.campus_name : '';
      return box(w, html`<span class="w-cd-when"><span class="w-sub">${w.title || 'Next service'}</span>
        <b class="w-label">${DAYS[t.day_of_week]} ${clock(t.start_time)}${where ? html` <span class="w-sub">· ${where}</span>` : ''}</b></span>
        <span class="w-count" data-countdown="${start.getTime()}" data-live-min="${LIVE_MIN}">${countdownText(start.getTime())}</span>`,
      { link: `#/${tabFor('watch')}`, cls: 'w-cd' });
    }
    case 'events': {
      const list = ctx.events || [];
      const tab = `#/${tabFor('events')}`;
      if (!list.length) return ctx.edit ? placeholder(w, 'Shows your next events once you add some') : null;
      if (w.size !== 'F') {
        const e = list[0];
        const pic = e.image && !w.image ? { ...w, image: e.image } : w;
        return box(pic, html`${!pic.image ? html`<span class="w-ic">${icon('calendar')}</span>` : ''}<span class="w-sub">${w.title || 'Coming up'}</span>
          <b class="w-label">${e.title}</b><span class="w-sub">${whenText(e)}</span>`, { link: `#/events/${e.id}` });
      }
      return box(w, html`<div class="card-head"><h2>${w.title || 'Coming up'}</h2><a class="btn small ghost" href="${tab}">All</a></div>
        <div class="ev-list">${list.slice(0, 3).map((e) => html`<a class="ev-row" href="#/events/${e.id}">${e.image ? html`<img src="${e.image}" alt="" class="ev-thumb">` : html`<span class="ev-date"><small>${fmtDate(e.starts_at.slice(0, 10), { month: 'short' })}</small><b>${Number(e.starts_at.slice(8, 10))}</b></span>`}
          <span class="grow"><b>${e.title}</b><br><span class="w-sub">${whenText(e)}</span></span>${badge(e)}</a>`)}</div>`, { link: '' });
    }
    case 'tasks': {
      if (!app.user) return ctx.edit ? placeholder(w, 'Shows to signed-in people') : null;
      const list = ctx.tasks || [];
      const due = list.filter((t) => t.due_date && t.due_date <= new Date().toLocaleDateString('en-CA')).length;
      if (!tall) {
        return box(w, html`<span class="w-ic">${icon('tasks')}</span><b class="w-big">${list.length}</b><span class="w-sub">${list.length ? `open task${list.length === 1 ? '' : 's'}${due ? ` · ${due} due` : ''}` : 'All caught up'}</span>`, { link: `#/${tabFor('tasks')}` });
      }
      if (!list.length) return ctx.edit ? placeholder(w, 'Hidden when someone has no open tasks') : null;
      return box(w, html`<div class="card-head"><h2>My tasks</h2><a class="btn small ghost" href="#/${tabFor('tasks')}">All</a></div>
        <div class="task-list">${list.slice(0, 4).map((t) => taskRow(t, { showWho: false }))}</div>`, { link: '' });
    }
    case 'serving': {
      const serve = tabFor('serve');
      if (!app.user) {
        return box(w, tall ? html`<div class="row">${icon('calendar')}<span class="grow"><b>Serve on a team?</b><br><span class="w-sub">Sign in to see when you’re scheduled.</span></span></div>`
          : html`<span class="w-ic">${icon('calendar')}</span><b class="w-label">Serving</b><span class="w-sub">Sign in to see your schedule</span>`, { link: ctx.signInHref(`/${serve}`) });
      }
      // Requests waiting for a reply are on the Please reply card at the top of Home, so this lists what's accepted.
      const next = (ctx.mine?.assignments || []).filter((a) => a.status === 'accepted').sort((a, b) => a.starts_at.localeCompare(b.starts_at));
      if (!tall) {
        const a = next[0];
        return box(w, html`<span class="w-ic">${icon('calendar')}</span><span class="w-sub">${a ? 'You’re serving' : 'Serving'}</span>
          <b class="w-label">${a ? fmtDate(a.starts_at, { weekday: 'short', month: 'short', day: 'numeric' }) : 'Nothing scheduled'}</b>
          ${a ? html`<span class="w-sub">${a.position}</span>` : ''}`, { link: `#/${serve}` });
      }
      if (!next.length) return ctx.edit ? placeholder(w, 'Hidden until someone is scheduled') : null;
      return box(w, html`<div class="card-head"><h2>You’re serving</h2><a class="btn small ghost" href="#/${serve}">All</a></div>
        ${next.slice(0, 3).map((a) => html`<div class="m-serving-row"><div class="what"><b>${fmtDate(a.starts_at)}</b> · ${fmtTime(a.starts_at)}<div class="w-sub">${a.position} · ${a.campus}</div></div>
          <a class="btn small ghost" href="#/plan/${a.service_id}">Plan</a></div>`)}`, { link: '' });
    }
    case 'thisweek':
      return box(w, thisWeekInner(w, ctx, { tabFor }), { link: '' });
    case 'times': {
      if (!app.times.length) return ctx.edit ? placeholder(w, 'Add repeating services to fill this in') : null;
      if (!tall) {
        const t = nextTime(app.times);
        return box(w, html`<span class="w-ic">${icon('clock')}</span><span class="w-sub">${w.title || 'Next service'}</span>
          <b class="w-label">${DAYS[t.day_of_week]} ${clock(t.start_time)}</b><span class="w-sub">${t.campus_short || t.campus_name}</span>`,
        { link: t.address ? `https://maps.google.com/?q=${encodeURIComponent(t.address)}` : '' });
      }
      // The person's own campus first (all its times), then the others, each labelled by campus.
      return box(w, html`${w.title ? html`<h2>${w.title}</h2>` : ''}
        ${campusServices(app, { all: true }).map((c) => {
          const byDay = Map.groupBy(c.times, (t) => t.day_of_week);
          return html`<div class="campus"><b>${c.name}</b>
            ${[...byDay].map(([day, ts]) => html`<div><span class="t">${DAYS[day]}s</span> · ${ts.map((t) => clock(t.start_time)).join(' & ')}</div>`)}
            ${c.address ? html`<a class="small" href="https://maps.google.com/?q=${encodeURIComponent(c.address)}" target="_blank" rel="noopener">${icon('map', 'ic small-ic')} ${c.address}</a>` : ''}</div>`;
        })}`, { link: '' });
    }
    case 'sermon': {
      const watchTab = tabFor('watch');
      if (ctx.live) {
        return box(w, html`<span class="w-sermon-pic" style="background-image:url('${livePicture(ctx.live)}')"><span class="w-live">${icon('video')} Live now</span></span>
          <span class="w-sermon-text"><b class="w-label">${ctx.live.title}</b><span class="w-sub">Tap to watch</span></span>`, { link: `#/${watchTab}`, cls: 'w-sermon' });
      }
      const m = ctx.sermon;
      if (!m) return ctx.edit ? placeholder(w, 'Shows your newest message once Media has one') : null;
      return box(w, html`<span class="w-sermon-pic" style="background-image:url('${m.picture}')"><span class="w-play">${icon('play')}</span></span>
        <span class="w-sermon-text"><span class="w-sub">${w.title || 'Latest message'}</span><b class="w-label">${m.title}</b>${m.speaker && w.size !== 'T' ? html`<span class="w-sub">${m.speaker}</span>` : ''}</span>`,
      { link: `#/${watchTab}/${m.id}`, cls: 'w-sermon' });
    }
    case 'watch': {
      const watchUrl = app.config.watch_url;
      if (!tall) return box(w, html`<span class="w-ic">${icon('play')}</span><b class="w-label">${w.title || 'Watch live'}</b>`, { link: `#/${tabFor('watch')}` });
      if (!watchUrl) return ctx.edit ? placeholder(w, 'Add your livestream link below') : null;
      const embed = ctx.videoEmbed(watchUrl);
      return box(w, html`${w.title ? html`<h2>${w.title}</h2>` : ''}${embed ? html`<div class="m-video"><iframe src="${embed}" referrerpolicy="strict-origin-when-cross-origin" allow="autoplay; encrypted-media; picture-in-picture" allowfullscreen title="Livestream"></iframe></div>`
        : html`<a class="btn primary" href="${watchUrl}" target="_blank" rel="noopener">${icon('play')} Watch</a>`}`, { link: '' });
    }
    case 'quicklinks': {
      // The church's tiles (the standard four until it edits them). A tile is left out when that part of the app isn't set up for
      // this person (the builder preview keeps them all).
      const givable = app.giving || app.config.give_url;
      const where = {
        give: '#/give', events: `#/${tabFor('events')}`, watch: `#/${tabFor('watch')}`, connect: `#/${tabFor('connect')}`,
        serve: `#/${tabFor('serve')}`, groups: '#/groups', chat: `#/${tabFor('chat')}`, tasks: `#/${tabFor('tasks')}`, giving: '#/giving', myinfo: '#/my-info',
      };
      // Each tile is also for the levels the church chose for it; the others are left out for this person.
      const tiles = quickTilesOf(w).filter((t) => canSeeItem(t, w, whoIs(app.user || app.account))).map((t) => {
        if (t.dest) {
          const d = QUICK_DESTS[t.dest];
          if (!d) return null;
          if (d.member && !app.user && !ctx.edit) return null;
          if (t.dest === 'give' && !givable && !ctx.edit) return null;
          if (t.dest === 'giving' && !app.giving && !ctx.edit) return null;
          return { label: d.label, ic: d.icon, to: where[t.dest] };
        }
        // A website tile only ever opens https, whatever was saved.
        return /^https:\/\//i.test(t.url || '') && t.label ? { label: t.label, ic: t.icon || 'link', to: t.url, web: true } : null;
      }).filter(Boolean);
      if (!tiles.length) return ctx.edit ? placeholder(w, 'None of the tiles can open for this person yet') : null;
      return box(w, html`<span class="w-sec">${w.title || 'Quick links'}</span><div class="w-quick" data-n="${tiles.length}">${tiles.map((t) => html`<a href="${t.to}" ${t.web ? raw('target="_blank" rel="noopener"') : ''}>${icon(t.ic)}<span>${t.label}</span></a>`)}</div>`, { link: '', cls: 'w-bare' });
    }
    case 'attention': {
      // Read only: the counts the hub's dashboard already works out for this account, nothing more.
      const a = ctx.dash?.attention;
      if (!a) return ctx.edit ? placeholder(w, 'Shows leaders what needs them this week') : null;
      const tiles = [
        [a.open_spots, 'open spots this week'], [a.not_replied, 'people haven’t replied'], [a.declines, 'declined spots to cover'],
        [a.connect_cards, 'connect cards to follow up'], [a.signups, 'new app sign-ups'], [a.forms_new, 'new form replies'],
      ].filter(([n]) => n > 0).slice(0, 6);
      return box(w, html`<div class="card-head"><h2>${w.title || 'Needs your attention'}</h2></div>
        ${tiles.length ? html`<div class="w-attn">${tiles.map(([n, label], i) => html`<div class="${i === 0 ? 'hot' : ''}"><b class="w-big">${n}</b><span>${label}</span></div>`)}</div>`
          : html`<p class="w-sub tw-none">Nothing needs you right now. Enjoy the week.</p>`}
        <a class="small w-foot" href="${hubHref(app, '')}">Open the dashboard ${icon('forward', 'ic small-ic')}</a>`, { link: '' });
    }
    case 'weekservices': {
      const list = ctx.dash?.services;
      if (!list) return ctx.edit ? placeholder(w, 'Shows leaders this week’s services') : null;
      return box(w, html`<div class="card-head"><h2>${w.title || 'This week’s services'}</h2></div>
        ${list.length ? list.slice(0, 6).map((s) => html`<div class="w-svc"><div class="row"><span class="grow"><b>${fmtDate(s.starts_at, { weekday: 'short' })} · ${fmtTime(s.starts_at)}</b><span class="w-sub" title="${s.campus_short || s.campus}${s.title ? ` · ${s.title}` : ''}">${s.campus_short || s.campus}${s.title ? ` · ${s.title}` : ''}</span></span>
          ${s.needed ? (s.open_total ? html`<span class="pill warn">${s.open_total} open</span>` : html`<span class="pill good">${icon('check')} Filled</span>`) : html`<span class="pill">No spots set</span>`}</div>
          ${s.needed ? html`<span class="w-meter" role="img" aria-label="${s.filled} of ${s.needed} spots filled"><i style="width:${Math.min(100, Math.round((s.filled / s.needed) * 100))}%"></i></span>` : ''}</div>`)
          : html`<p class="w-sub tw-none">No services this week.</p>`}`, { link: '' });
    }
    case 'quickactions': {
      const sw = app.user?.switches || {};
      const leader = atLeastLeader(app.user);
      const acts = [
        leader || sw.attendance ? { label: 'Take attendance', ic: 'check', to: hubHref(app, '#/take-attendance'), hot: true } : null,
        leader ? { label: 'Schedule', ic: 'roster', to: hubHref(app, '#/schedule') } : null,
        leader ? { label: 'People', ic: 'people', to: hubHref(app, '#/people') } : null,
      ].filter(Boolean);
      if (!acts.length) return ctx.edit ? placeholder(w, 'Shows leaders their shortcuts') : null;
      return box(w, html`<span class="w-sec">${w.title || 'Quick actions'}</span><div class="w-quick" data-n="${acts.length}">${acts.map((t) => html`<a class="${t.hot ? 'hot' : ''}" href="${t.to}">${icon(t.ic)}<span>${t.label}</span></a>`)}</div>`, { link: '', cls: 'w-bare' });
    }
    case 'lastsunday': {
      // Staff and admins. ctx.staff.attendance comes from /attendance/summary (leader and up, campus-scoped); null means it
      // couldn't be read, which hides the card, while no counts yet is a kind note.
      const a = ctx.staff?.attendance;
      if (!a) return ctx.edit ? placeholder(w, 'Shows staff last Sunday’s attendance') : null;
      return box(w, html`<div class="card-head"><h2>${w.title || 'Last Sunday'}</h2>${a.week ? html`<span class="pill">${fmtDate(a.week, { month: 'short', day: 'numeric' })}</span>` : ''}</div>
        ${a.week ? html`<div class="w-stat"><b class="w-big">${a.total.toLocaleString()}</b><span>${a.campuses.length > 1 ? 'in total' : 'came'}</span></div>
          ${a.campuses.length > 1 ? html`<div class="w-rows">${a.campuses.map((c) => html`<div class="row"><span class="grow">${c.name}</span><b>${c.n.toLocaleString()}</b></div>`)}</div>` : ''}`
          : html`<p class="w-sub tw-none">No attendance has been counted yet. Once someone records a Sunday, it shows up here.</p>`}
        <a class="small w-foot" href="${hubHref(app, '#/attendance')}">Open Attendance ${icon('forward', 'ic small-ic')}</a>`, { link: '' });
    }
    case 'biblestudies': {
      // From the same summary the hub's Home uses (/dashboard/glance); it only includes Bible studies for accounts that can open that page.
      const st = ctx.staff?.glance?.grow?.studies?.sessions?.last_week;
      if (!st) return ctx.edit ? placeholder(w, 'Shows staff last week’s Bible study sessions') : null;
      return box(w, html`<div class="card-head"><h2>${w.title || 'Bible studies'}</h2><span class="pill">Last week</span></div>
        ${st.count ? html`<div class="w-attn"><div><b class="w-big">${st.count}</b><span>${st.count === 1 ? 'session' : 'sessions'}</span></div><div><b class="w-big">${st.people}</b><span>${st.people === 1 ? 'person came' : 'people came'}</span></div></div>`
          : html`<p class="w-sub tw-none">No Bible study sessions were logged last week. When teachers log them, they show up here.</p>`}
        <a class="small w-foot" href="${hubHref(app, '#/studies')}">Open Bible studies ${icon('forward', 'ic small-ic')}</a>`, { link: '' });
    }
    case 'lifegroups': {
      const g = ctx.staff?.glance?.groups;
      if (!g) return ctx.edit ? placeholder(w, 'Shows staff how many groups there are') : null;
      const word = g.label || 'Groups';
      return box(w, html`<div class="card-head"><h2>${w.title || word}</h2></div>
        ${g.groups ? html`<div class="w-attn"><div><b class="w-big">${g.groups}</b><span>${g.groups === 1 ? 'group' : 'groups'}</span></div><div><b class="w-big">${g.people}</b><span>${g.people === 1 ? 'person in a group' : 'people in a group'}</span></div></div>`
          : html`<p class="w-sub tw-none">There aren’t any groups yet. When one is started, the numbers show up here.</p>`}
        <a class="small w-foot" href="${hubHref(app, '#/groups')}">Open ${word} ${icon('forward', 'ic small-ic')}</a>`, { link: '' });
    }
    default:
      return null;
  }
}

// How long a service counts as "live" after it starts.
const LIVE_MIN = 90;

// The next service from the weekly times, or the one on now: { t, start: Date }.
export function nextService(times, now = new Date()) {
  let best = null;
  for (const t of times) {
    const [h, m] = t.start_time.split(':').map(Number);
    const start = new Date(now);
    start.setHours(h, m, 0, 0);
    start.setDate(start.getDate() + ((t.day_of_week - now.getDay() + 7) % 7));
    // Already over this week: next week's.
    if (start.getTime() + LIVE_MIN * 60e3 <= now.getTime()) start.setDate(start.getDate() + 7);
    if (!best || start < best.start) best = { t, start };
  }
  return best;
}

export function countdownText(at, now = Date.now(), liveMin = LIVE_MIN) {
  const ms = at - now;
  if (ms <= 0 && -ms < liveMin * 60e3) return 'Live now';
  const mins = Math.ceil(ms / 60e3);
  if (mins <= 60) {
    const sec = Math.max(0, Math.floor(ms / 1e3));
    return `Starts in ${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
  }
  const d = Math.floor(mins / 1440);
  const h = Math.floor((mins % 1440) / 60);
  const m = mins % 60;
  return d ? `in ${d} day${d === 1 ? '' : 's'}${h ? ` ${h} hr` : ''}` : `in ${h} hr${m ? ` ${m} min` : ''}`;
}

// Keeps countdowns on a page up to date (every second, so the last hour ticks).
export function tickCountdowns(root) {
  const tick = () => {
    const els = root.querySelectorAll('[data-countdown]');
    if (!root.isConnected) return clearInterval(timer);
    els.forEach((el) => {
      const text = countdownText(Number(el.dataset.countdown));
      if (el.textContent !== text) el.textContent = text;
      el.closest('.w')?.classList.toggle('is-live', text.startsWith('Live now'));
    });
  };
  const timer = setInterval(tick, 1000);
  tick();
}

// The next repeating service from now (by day of week and time).
function nextTime(times) {
  const now = new Date();
  const mins = now.getDay() * 1440 + now.getHours() * 60 + now.getMinutes();
  const at = (t) => {
    const [h, m] = t.start_time.split(':').map(Number);
    const v = t.day_of_week * 1440 + h * 60 + m;
    return v >= mins ? v - mins : v + 7 * 1440 - mins;
  };
  return [...times].sort((a, b) => at(a) - at(b))[0];
}

// A button tile left alone in its row pair (say, "Give" after "I’m new here" and "Watch live" when
// the rest is hidden for a visitor) would sit half-empty and tall. Work out where tiles land on the
// four-column grid, and let such a lone button run the full width at one row tall instead.
export function widenLoneButtons(items) {
  const used = new Set();
  const free = (r, c, w, h) => { for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (c + x > 3 || used.has(`${r + y}:${c + x}`)) return false; return true; };
  const placed = items.map((w) => {
    const sz = SIZES[w.size] || SIZES.F;
    const h = sz.h || 1;
    for (let r = 0; ; r++) for (let c = 0; c + sz.w <= 4; c++) {
      if (!free(r, c, sz.w, h)) continue;
      for (let y = 0; y < h; y++) for (let x = 0; x < sz.w; x++) used.add(`${r + y}:${c + x}`);
      return { w, r, c, sw: sz.w, h };
    }
  });
  return placed.map(({ w, r, c, sw, h }) => {
    if (w.type !== 'button' || sw !== 2 || h > 2) return w;
    const oc = c === 0 ? 2 : 0;
    for (let y = 0; y < h; y++) for (let x = 0; x < 2; x++) if (used.has(`${r + y}:${oc + x}`)) return w;
    return { ...w, size: 'W' };
  });
}

export function homeGrid(home, ctx) {
  let shown = home.filter((w) => widget(w, ctx));
  if (!ctx.edit) shown = widenLoneButtons(shown);
  return html`<div class="w-wrap"><div class="w-grid ${ctx.edit ? 'editing' : ''}" data-grid>${shown.map((w) => widget(w, ctx)).filter(Boolean)}</div></div>`;
}
