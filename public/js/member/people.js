// People lookup (member app, leaders, staff and admins): search by name, then a simple person card with a photo, household, teams and
// groups, and tap to call, text or email. Read only. It uses `GET /people?q=` and `GET /people/:id` exactly as the Hub's People page does
// (so a leader sees who they may see there, at their campuses, with the fields the server already sends them) plus
// `GET /people/:id/groups`, which lists only groups this account could open anyway. Anything more is "Open in Hub".
import { get, html, mount, icon, avatar, displayName, groupLabels, lowerLabel } from '../lib.js';
import { hubHref } from './widgets.js';
import { telHref, smsHref, mailHref, searchable } from './people-model.js';

const LIMIT = 25;
const KEY = 'mb.app.findQ';
const dot = (c) => html`<span class="dot" style="background:${c || 'var(--muted)'}"></span>`;
const lastQuery = () => { try { return sessionStorage.getItem(KEY) || ''; } catch { return ''; } };
const rememberQuery = (q) => { try { sessionStorage.setItem(KEY, q); } catch { /* private window */ } };

export async function peoplePage(el, { app, setTitle, id }) {
  const leader = ['leader', 'staff', 'admin'].includes(app.user?.role);
  if (!leader) {
    // The server would say no too (People needs a leader); this just says it kindly, without asking it.
    setTitle('People');
    mount(el, html`<div class="m-empty" data-pp-volunteer>${icon('people')}<p>Looking people up is for team leaders and church staff. If you need to reach someone, ask your team leader or the church office.</p></div>`);
    return;
  }
  return id ? card(el, { app, setTitle, id }) : search(el, { app, setTitle });
}

// ---------------------------------------------------------------- search
function search(el, { setTitle }) {
  setTitle('People');
  mount(el, html`<form class="card m-form pp-search" role="search" data-pp-form novalidate>
      <label class="field">Search by name<input type="search" name="q" autocomplete="off" autocapitalize="words" spellcheck="false" enterkeyhint="search" maxlength="100" placeholder="For example: Sam or Rivera" value="${lastQuery()}"></label>
    </form>
    <div data-pp-results aria-live="polite"></div>`);
  const input = el.querySelector('input');
  const box = el.querySelector('[data-pp-results]');
  let seq = 0;
  let timer = null;

  async function run() {
    const q = input.value.trim();
    rememberQuery(q);
    const mine = ++seq;
    if (!searchable(q)) {
      return mount(box, html`<div class="m-empty" data-pp-hint>${icon('search')}<p>Type at least two letters of a first or last name.</p></div>`);
    }
    let r;
    try { r = await get(`/people?q=${encodeURIComponent(q)}&limit=${LIMIT}`); } catch (e) {
      if (mine !== seq) return;
      return mount(box, html`<div class="alert bad">${e.message}</div>`);
    }
    if (mine !== seq) return; // a newer search is on its way
    if (!r.rows.length) {
      return mount(box, html`<div class="m-empty" data-pp-none>${icon('search')}<p>No one found for “${q}”. Check the spelling, or try just the last name.</p></div>`);
    }
    mount(box, html`<div class="card m-list pp-list" data-pp-list>${r.rows.map((p) => html`<a href="#/find-people/${p.id}" data-person="${p.id}">${avatar(p)}
        <span class="grow pp-who"><b>${displayName(p)}</b>${p.household_name ? html`<span class="muted small">${p.household_name}</span>` : ''}</span>${icon('forward', 'ic w-chev')}</a>`)}</div>
      ${r.total > r.rows.length ? html`<p class="muted small pp-more" data-pp-total>Showing the first ${r.rows.length} of ${r.total}. Type more of the name to narrow it down.</p>` : ''}`);
  }

  input.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(() => run(), 300); });
  el.querySelector('form').onsubmit = (e) => { e.preventDefault(); clearTimeout(timer); run(); input.blur(); };
  run();
}

// ---------------------------------------------------------------- one person
async function card(el, { app, setTitle, id }) {
  setTitle('Person');
  let p;
  try { p = await get(`/people/${encodeURIComponent(id)}`); } catch (e) {
    return mount(el, html`<div class="alert bad">${e.status === 403 || e.status === 404 ? 'We couldn’t open that person. They may be at a campus you don’t cover, or no longer in the directory.' : e.message}</div>`);
  }
  // Groups are optional: if they can't be read, the rest of the card still shows.
  const groups = await get(`/people/${encodeURIComponent(id)}/groups`).catch(() => []);
  if (!el.isConnected) return; // the person moved on while this loaded
  setTitle(displayName(p));
  const tel = telHref(p.phone);
  const sms = smsHref(p.phone);
  const mail = mailHref(p.email);
  const others = (p.household?.members || []).filter((m) => m.id !== p.id);
  const word = lowerLabel(groupLabels(app).many);
  mount(el, html`<section class="card pp-card" aria-labelledby="pp-name" data-pp-card>
      <div class="pp-head">${avatar(p, 'pp-photo')}<div class="pp-id"><h2 id="pp-name">${displayName(p)}</h2>
        ${p.household ? html`<span class="muted">${p.household.name}</span>` : ''}</div></div>
      ${tel || mail ? html`<div class="pp-actions" data-n="${[tel, sms, mail].filter(Boolean).length}">
        ${tel ? html`<a class="btn" href="${tel}" data-call>${icon('phone')}<span>Call</span></a>` : ''}
        ${sms ? html`<a class="btn" href="${sms}" data-text>${icon('chat')}<span>Text</span></a>` : ''}
        ${mail ? html`<a class="btn" href="${mail}" data-email>${icon('mail')}<span>Email</span></a>` : ''}</div>` : ''}
      <div class="pp-contact">${p.phone ? html`<span><span class="muted small">Phone</span> ${p.phone}</span>` : ''}${p.email ? html`<span><span class="muted small">Email</span> ${p.email}</span>` : ''}
        ${!p.phone && !p.email ? html`<span class="muted" data-pp-nocontact>No phone or email on file.</span>` : ''}</div></section>
    ${others.length ? html`<section class="card" data-pp-household><h2>Household</h2><div class="m-list pp-rows">${others.map((m) => html`<a href="#/find-people/${m.id}">${avatar(m)}<span class="grow pp-who"><b>${displayName(m)}</b>${m.household_role === 'child' ? html`<span class="muted small">Child</span>` : ''}</span>${icon('forward', 'ic w-chev')}</a>`)}</div></section>` : ''}
    <section class="card" data-pp-teams><h2>Teams</h2>${p.teams.length
      ? html`<ul class="pp-lines">${p.teams.map((t) => html`<li>${dot(t.color)}<span class="grow"><b>${t.name}</b>${t.position ? html` <span class="muted">· ${t.position}</span>` : ''}</span>${t.is_leader ? html`<span class="pill info">Leader</span>` : ''}</li>`)}</ul>`
      : html`<p class="muted" style="margin:0">Not on a team yet.</p>`}</section>
    <section class="card" data-pp-groups><h2>${groupLabels(app).many}</h2>${groups.length
      ? html`<ul class="pp-lines">${groups.map((g) => html`<li>${icon('people', 'ic small-ic')}<span class="grow"><b>${g.name}</b>${g.group_type ? html` <span class="muted">· ${g.group_type}</span>` : ''}</span>${g.is_leader ? html`<span class="pill info">Leader</span>` : ''}</li>`)}</ul>`
      : html`<p class="muted" style="margin:0">No ${word} to show here.</p>`}</section>
    <div class="card pp-full"><p class="muted small" style="margin:0 0 10px">To change anything about ${p.nickname || p.first_name}, or see their full record, open it in the Hub.</p>
      <a class="btn" href="${hubHref(app, `#/people/${p.id}`)}" data-open-hub>${icon('external')} Open in Hub</a></div>`);
}
