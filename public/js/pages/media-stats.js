// Media stats: how many times videos were watched, as the Hub counted it itself (no outside service).
// A view is counted when a video starts playing; only daily totals are kept, never who watched.
import { get, html, mount, icon, fmtDate } from '../lib.js';
import { setTitle } from '../app.js';

const RANGES = [7, 30, 90];
const SOURCES = { app: 'In the app', website: 'On the website' };
const num = (n) => Number(n || 0).toLocaleString('en-US');
const short = (day) => fmtDate(day, { month: 'short', day: 'numeric' });
let lastDays = 30;

// Rows of "label, bar, number", the bar as a share of the largest row.
const shareRows = (rows) => {
  const max = Math.max(1, ...rows.map((r) => r.n));
  return html`<ul class="ms-rows">${rows.map((r) => html`<li><span class="ms-lab">${r.label}</span><span class="ms-track" aria-hidden="true"><i style="width:${(r.n / max) * 100}%"></i></span><b>${num(r.n)}</b></li>`)}</ul>`;
};

// One bar per day. The labels are every few days; each bar's tooltip and the text summary give the numbers.
function dailyChart(daily) {
  const max = Math.max(1, ...daily.map((d) => d.n));
  const every = Math.ceil(daily.length / 8);
  const busiest = daily.reduce((a, d) => (d.n > a.n ? d : a), daily[0]);
  const alt = `Views each day, ${short(daily[0].day)} to ${short(daily.at(-1).day)}. Busiest day: ${short(busiest.day)}, ${num(busiest.n)} ${busiest.n === 1 ? 'view' : 'views'}.`;
  return html`<div class="ms-chart" role="img" aria-label="${alt}">
    <div class="ms-plot">${daily.map((d) => html`<span class="ms-col" title="${short(d.day)}: ${num(d.n)} ${d.n === 1 ? 'view' : 'views'}"><i class="ms-bar" style="height:${(d.n / max) * 100}%"></i></span>`)}</div>
    <div class="ms-axis" aria-hidden="true">${daily.map((d, i) => html`<span>${i % every === 0 ? short(d.day) : ''}</span>`)}</div></div>`;
}

export default async function mediaStats(el, { days } = {}) {
  const d = RANGES.includes(days) ? days : lastDays;
  lastDays = d;
  const s = await get(`/media/stats?days=${d}`);
  if (!el.isConnected) return;
  setTitle('Media stats', html`<a class="btn ghost" href="#/media">${icon('play')} Media</a>`);
  const since = s.since ? fmtDate(s.since, { month: 'long', day: 'numeric', year: 'numeric' }) : 'now';
  const note = html`<p class="muted small" style="margin:0 0 14px">A view is counted when a video starts playing, once for each time someone opens it. Only daily totals are kept, never who watched.</p>`;
  if (!s.ever) {
    mount(el, html`${note}<div class="card empty"><b>No views counted yet.</b><br>Views are counted from ${since} onward, as people watch in the church app.</div>`);
    return;
  }
  mount(el, html`<div class="ms-page">${note}
    <div class="seg" role="group" aria-label="How far back">${RANGES.map((r) => html`<button type="button" class="${r === d ? 'on' : ''}" aria-pressed="${String(r === d)}" data-days="${r}">${r} days</button>`)}</div>
    <div class="stats" style="margin-top:14px">
      <div class="stat"><b>${num(s.totals[7])}</b><span>views, last 7 days</span></div>
      <div class="stat"><b>${num(s.totals[30])}</b><span>views, last 30 days</span></div>
      <div class="stat"><b>${num(s.totals[90])}</b><span>views, last 90 days</span></div>
    </div>
    <div class="card"><div class="card-head"><h2>Views each day</h2><span class="muted small">${num(s.views)} in the last ${d} days</span></div>
      ${s.views ? dailyChart(s.daily) : html`<p class="muted" style="margin:0">No views in the last ${d} days.</p>`}</div>
    <div class="grid two">
      <div class="card"><h2>Live and recorded</h2>${shareRows([{ label: 'Recorded', n: s.recorded }, { label: 'Live', n: s.live }])}</div>
      <div class="card"><h2>Where it was watched</h2>${shareRows(s.by_source.map((x) => ({ label: SOURCES[x.source] || x.source, n: x.n })))}</div>
    </div>
    <div class="card"><div class="card-head"><h2>Most watched</h2><span class="muted small">Recorded videos, last ${d} days</span></div>
      ${s.top.length ? html`<table class="list stack-sm"><thead><tr><th scope="col">Video</th><th scope="col" style="text-align:right">Views</th><th scope="col">Last viewed</th></tr></thead><tbody>
        ${s.top.map((t) => html`<tr><td>${t.id ? html`<a href="#/media/${t.id}"><b>${t.title}</b></a>` : html`<b>${t.title}</b>`}</td><td class="ms-views"><b>${num(t.views)}</b><span class="ms-unit"> ${t.views === 1 ? 'view' : 'views'}</span></td><td class="nowrap"><span class="ms-unit">last viewed </span>${short(t.last_day)}</td></tr>`)}</tbody></table>`
        : html`<p class="muted" style="margin:0">No recorded videos were watched in the last ${d} days.</p>`}</div></div>`);
  el.onclick = (e) => {
    const b = e.target.closest('[data-days]');
    if (b) mediaStats(el, { days: Number(b.dataset.days) });
  };
}
