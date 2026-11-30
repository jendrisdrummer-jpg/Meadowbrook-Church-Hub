// Draws "Your church at a glance" (cards from glance-model.js). Charts are inline SVG, no library; every
// chart carries a text alternative and the donut's legend spells out its numbers.
import { html, raw, icon, get } from './lib.js';
import { sparkline } from './attendance-chart.js';
import { glanceModel } from './glance-model.js';

// Circumference of r=15.9155 is 100, so a slice's length is its percentage.
function donut(chart) {
  const total = chart.slices.reduce((a, s) => a + s.n, 0);
  let at = 0;
  const arcs = chart.slices.map((s) => {
    const len = (s.n / total) * 100;
    const arc = html`<circle class="g-d${s.i}" cx="21" cy="21" r="15.9155" pathLength="100" stroke-dasharray="${Math.max(len - 0.8, 0.2).toFixed(2)} ${(100 - len + 0.8).toFixed(2)}" stroke-dashoffset="${(25 - at).toFixed(2)}"></circle>`;
    at += len;
    return arc;
  });
  return html`<div class="g-donut"><svg viewBox="0 0 42 42" role="img" aria-label="${chart.alt}"><circle class="g-ring" cx="21" cy="21" r="15.9155"></circle>${arcs}</svg>
    <div class="g-leg">${chart.caption ? html`<p class="g-cap">${chart.caption}</p>` : ''}<ul class="g-legend" aria-hidden="true">${chart.slices.map((s) => html`<li><i class="g-d${s.i}"></i>${s.name} <b>${s.n.toLocaleString('en-US')}</b></li>`)}</ul></div></div>`;
}

const chartOf = (c) => (!c ? '' : c.kind === 'donut' ? donut(c) : html`<div class="att-spark-wrap g-spark">${sparkline(c.values, c.alt)}</div>`);

export function glanceCard(m) {
  return html`<section class="card g-card" aria-labelledby="g-${m.key}">
    <div class="g-head"><span class="g-ic">${icon(m.icon)}</span><h3 id="g-${m.key}">${m.title}</h3>${m.scope ? html`<span class="g-scope">${m.scope}</span>` : ''}<span class="pill g-chip">${m.chip}</span></div>
    ${m.sentence ? html`<p class="g-plain">${m.sentence}</p>` : html`<div class="g-main"><div class="g-num"><b>${m.big}</b><span>${m.label}</span></div>${chartOf(m.chart)}</div>`}
    ${m.secondary ? html`<p class="g-sub">${m.secondary}</p>` : ''}
    <div class="g-acts">${m.actions.map((a) => html`<a class="g-act" href="${a.href}" ${a.add ? raw('data-g-add') : ''} ${a.people ? raw(`data-g-people="${a.people}"`) : ''}><span class="g-act-ic">${icon(a.icon)}</span><span>${a.label}</span></a>`)}</div>
  </section>`;
}

// Loads the summary and returns the grid, or '' when it can't (Home never breaks because this did).
export async function loadGlance(query, ctx) {
  const d = await get(`/dashboard/glance${query}`).catch(() => null);
  const cards = (d?.cards || []).map((c) => glanceModel(c, { ...ctx, filtered: /campus_id=/.test(query || '') })).filter(Boolean);
  if (!cards.length) return '';
  return html`<div class="glance"><h2 class="home-label">Your church at a glance</h2><div class="g-grid">${cards.map(glanceCard)}</div></div>`;
}
