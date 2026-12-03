// Customise Home in the member app: each person shows, hides and reorders the cards the church put on Home.
// Stored on the account (users.app_layout) so it follows them from phone to laptop; a copy stays in this
// browser's storage so a change made offline isn't lost. Only cards this account may see are listed, and
// the Please reply card and announcements can't be turned off.
import { html, icon, mount, dialog, put, del, toast } from '../lib.js';
import { WIDGETS, canSeeCard, whoIs, isLocked } from '../app-widgets.js';
import { arrange } from '../home-layout.js';

const KEY = 'mb.app.layout';
const readLocal = (uid) => { try { const v = JSON.parse(localStorage.getItem(KEY) || 'null'); return v && v.uid === uid ? v : null; } catch { return null; } };
const writeLocal = (uid, layout, pending = false) => {
  try { if (layout) localStorage.setItem(KEY, JSON.stringify({ uid, layout, pending })); else localStorage.removeItem(KEY); } catch { /* private window */ }
};

// The layout to draw with: the account's saved one, or a change that hasn't reached the server yet.
export function currentLayout(app) {
  if (!app.user) return null;
  if (app.user.app_layout) return app.user.app_layout;
  const local = readLocal(app.user.id);
  return local?.pending ? local.layout : null;
}

// Called once at start-up: keeps this browser's copy in step, and sends a change that couldn't be sent earlier.
export async function syncLayout(app) {
  if (!app.user?.id) return;
  const local = readLocal(app.user.id);
  if (local?.pending) {
    try {
      const r = await put('/me/app-layout', local.layout);
      app.user.app_layout = r.app_layout;
      writeLocal(app.user.id, r.app_layout);
    } catch (e) {
      if (e.status) writeLocal(app.user.id, null); // the server said no (a card went away): drop it rather than retry forever
    }
  } else writeLocal(app.user.id, app.user.app_layout || null);
}

// The cards this person sees, in their order and without the ones they hid. `all` keeps hidden ones (the App Builder preview).
export function homeFor(app, { all = false } = {}) {
  const who = whoIs(app.user || app.account);
  const visible = app.config.home.filter((w) => canSeeCard(w, who));
  if (all) return visible;
  const layout = currentLayout(app);
  if (!layout) return visible;
  const byId = new Map(visible.map((w) => [w.id, w]));
  return arrange(visible.map((w) => w.id), layout).filter((c) => !c.hidden || isLocked(byId.get(c.id))).map((c) => byId.get(c.id));
}

// What a card is called in this list: its own words when it has some, else its kind.
const cardName = (w) => (w.type === 'button' ? w.label : w.title) || WIDGETS[w.type].label;

export async function customiseHome(app, { done } = {}) {
  const who = whoIs(app.user || app.account);
  const visible = app.config.home.filter((w) => canSeeCard(w, who));
  const byId = new Map(visible.map((w) => [w.id, w]));
  const ids = visible.map((w) => w.id);
  let cards = arrange(ids, currentLayout(app));
  const row = (c) => {
    const w = byId.get(c.id);
    const name = cardName(w);
    return html`<li class="cust-row" data-id="${c.id}">
      ${isLocked(w) ? html`<span class="cust-main"><span class="cust-lock">${icon('lock')}</span><b>${name}</b></span><span class="muted small cust-on">Always on</span>`
        : html`<label class="cust-main"><input type="checkbox" class="switch" ${c.hidden ? '' : 'checked'} aria-label="Show ${name}"><span class="cust-text"><b>${name}</b><span class="muted small">${WIDGETS[w.type].blurb}</span></span></label>`}
      <button type="button" class="icon-btn cust-move" data-move="-1" aria-label="Move ${name} up">${icon('up')}</button>
      <button type="button" class="icon-btn cust-move" data-move="1" aria-label="Move ${name} down">${icon('down')}</button></li>`;
  };
  const read = (list) => [...list.querySelectorAll('.cust-row')].map((li) => ({ id: li.dataset.id, hidden: li.querySelector('input') ? !li.querySelector('input').checked : false }));
  const saved = await dialog({
    title: 'Customise Home', submit: 'Save', cancel: 'Cancel',
    body: html`<p class="muted">Show, hide and reorder your cards. Only you see this, on every device you sign in on.</p>
      <ul class="cust-list cust-fixed"><li class="cust-row"><span class="cust-main"><span class="cust-lock">${icon('lock')}</span><span class="cust-text"><b>Please reply</b><span class="muted small">Shows only when someone is waiting on you</span></span></span><span class="muted small cust-on">Always on</span></li></ul>
      <ul class="cust-list" data-cards></ul>
      <p class="muted small">Cards your church hasn’t turned on, or that your account can’t open, aren’t listed.</p>
      <button type="button" class="btn small" data-reset>Use the church’s layout</button>`,
    onOpen: (d) => {
      const list = d.querySelector('[data-cards]');
      const paint = () => {
        mount(list, html`${cards.map(row)}`);
        const rows = list.querySelectorAll('.cust-row');
        rows[0]?.querySelector('[data-move="-1"]').setAttribute('disabled', '');
        rows[rows.length - 1]?.querySelector('[data-move="1"]').setAttribute('disabled', '');
      };
      paint();
      d.addEventListener('click', (e) => {
        if (e.target.closest('[data-reset]')) { cards = arrange(ids, null); paint(); return; }
        const mv = e.target.closest('[data-move]');
        if (!mv || mv.disabled) return;
        cards = read(list);
        const i = cards.findIndex((c) => c.id === mv.closest('.cust-row').dataset.id);
        const j = i + Number(mv.dataset.move);
        [cards[i], cards[j]] = [cards[j], cards[i]];
        paint();
        // Keep focus on the card that moved, on the same direction button if it can still go that way.
        const moved = list.querySelectorAll('.cust-row')[j];
        (moved.querySelector(`[data-move="${mv.dataset.move}"]:not([disabled])`) || moved.querySelector('[data-move]:not([disabled])'))?.focus();
      });
    },
    onSubmit: async (_f, d) => {
      const next = read(d.querySelector('[data-cards]'));
      const standard = next.every((c, i) => c.id === ids[i] && !c.hidden);
      const uid = app.user.id;
      // Back to exactly the church's layout: forget the saved choice (so later church changes show up) rather than store a copy.
      if (standard) {
        await del('/me/app-layout');
        app.user.app_layout = null;
        writeLocal(uid, null);
        return true;
      }
      const layout = { order: next.map((c) => c.id), hidden: next.filter((c) => c.hidden).map((c) => c.id) };
      try {
        const r = await put('/me/app-layout', layout);
        app.user.app_layout = r.app_layout;
        writeLocal(uid, r.app_layout);
      } catch (e) {
        if (e.status) throw e; // the server said no: tell the person
        app.user.app_layout = layout; // offline: keep it on this phone and send it next time the app opens
        writeLocal(uid, layout, true);
      }
      return true;
    },
  });
  if (saved) { toast('Home updated.'); done?.(); }
}
