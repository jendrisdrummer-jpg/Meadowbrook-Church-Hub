// One event: its details (what shows in the app, and where it sits on the Hub calendar) and, with sign-ups on, who's coming.
// Calendar editors add and change events here. Everyone else who may suggest one gets the same form, titled "Suggest an
// event", which goes to the editors to approve (no private, notes, sign-ups or price). Planners of a release batch not yet
// released edit their batch's events here too.
import { get, post, patch, del, api, html, mount, icon, options, toast, fail, confirm, dialog, formData, pickPerson, shrinkImage, displayName, fmtDate } from '../lib.js';
import { state, setTitle, go, visibleCampuses } from '../app.js';
import { eventWhen } from './events.js';

const money = (c) => `$${((c || 0) / 100).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const QTYPES = { text: 'Short answer', choice: 'Pick one', yesno: 'Yes / No' };
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const query = () => new URLSearchParams(location.hash.split('?')[1] || '');

export default async function eventPage(el, id, tab) {
  if (id === 'new') return editor(el, null, { suggest: query().get('suggest') === '1', date: query().get('date') || '' });
  const on = query().get('on') || '';
  const e = await get(`/calendar/events/${id}${/^\d{4}-\d{2}-\d{2}$/.test(on) ? `?on=${on}` : ''}`);
  if (!el.isConnected) return;
  if (e.busy) throw new Error('That one is private.');
  return tab === 'signups' ? signups(el, e) : editor(el, e, { on });
}

function tabs(e, on) {
  return html`<div class="tabs"><button class="${on === 'details' ? 'on' : ''}" data-go="/events/${e.id}">Details</button>
    <button class="${on === 'signups' ? 'on' : ''}" data-go="/events/${e.id}/signups" ${e.signup ? '' : 'disabled title="Turn on sign-ups first"'}>Sign-ups</button></div>`;
}

// ---------------------------------------------------------------- details
async function editor(el, e, { suggest = false, date = '', on = '' } = {}) {
  const lists = await get('/calendar/calendars');
  if (!el.isConnected) return;
  const today = new Date().toLocaleDateString('en-CA');
  const canEdit = e ? e.can_edit : lists.can.edit;
  const fullEditor = Boolean(state.me.calendarEditor); // a planner who isn't an editor edits only their batch's events, without private, notes or sign-ups
  const planOnly = canEdit && !fullEditor;
  if (!e && !canEdit && !lists.can.suggest) throw new Error('Only calendar editors can add events. Ask one of them, or suggest an event if your account may.');
  const asSuggestion = !e ? !canEdit : e.status === 'suggested' || e.status === 'declined';
  const reviewing = Boolean(e) && e.status === 'suggested' && canEdit;
  const mineOnly = suggest || (!e && !canEdit); // the plain "Suggest an event" form
  const ev = e ? structuredClone(e) : {
    title: '', description: '', image: '', location: '', address: '', campus_id: state.me.campusIds ? state.campusId || state.me.campusIds[0] : null,
    starts_at: `${date || today}T18:00`, ends_at: null, all_day: false, status: 'live', kind: 'event', private: '', people: [], notes: '', repeat: null,
    calendar_id: null, calendars: [], teams: [], release_id: Number(query().get('release')) || null,
    signup: false, capacity: null, max_per: 10, signup_closes: null, price_cents: 0, questions: [],
  };
  if (!e && planOnly && !ev.release_id) ev.release_id = lists.releases?.[0]?.id ?? null;
  if (!e) ev.calendar_id = (lists.calendars.find((c) => c.can_add && c.audience === 'public') || lists.calendars.find((c) => c.can_add) || {}).id ?? null;
  ev.team_ids = ev.teams.map((t) => t.id);
  ev.also_calendar_ids = ev.calendars.filter((c) => !c.home).map((c) => c.id);
  let dirty = false;
  const title = mineOnly || (e && asSuggestion && !canEdit) ? 'Suggest an event' : e ? e.title : 'New event';
  const headActions = html`${e && canEdit && !asSuggestion ? html`<button class="btn ghost" data-duplicate>Duplicate</button>
      ${e.status === 'cancelled' ? html`<button class="btn" data-reinstate>Bring it back</button>` : html`<button class="btn ghost" data-cancel>Cancel event</button>`}` : ''}
    ${e && canEdit ? html`<button class="btn ghost danger" data-delete>${icon('trash')} Delete</button>` : ''}
    ${reviewing ? html`<button class="btn ghost danger" data-decline>Decline</button><button class="btn" data-approve>Approve</button>` : ''}
    ${canEdit ? html`<button class="btn ${reviewing ? '' : 'primary'}" data-save>${e ? 'Save' : 'Create event'}</button>`
      : !e ? html`<button class="btn primary" data-save>Send to the calendar editors</button>` : ''}`;
  setTitle(title, headActions);
  const readOnly = Boolean(e) && !canEdit;

  const repeatBlock = () => {
    const r = ev.repeat || { freq: '' };
    const freq = r.freq || '';
    const startDow = new Date(`${ev.starts_at.slice(0, 10)}T12:00:00Z`).getUTCDay();
    return html`<div class="field"><span>Repeats</span>
      <select name="rp_freq" aria-label="Repeats">${options([{ value: '', label: 'Doesn’t repeat' }, { value: 'daily', label: 'Every day' }, { value: 'weekly', label: 'Every week' }, { value: 'monthly', label: 'Every month' }, { value: 'yearly', label: 'Every year' }], freq)}</select></div>
      ${freq ? html`<div class="form">
        <label class="field">Every<input type="number" name="rp_interval" min="1" max="52" value="${r.interval || 1}"></label>
        ${freq === 'weekly' ? html`<div class="field wide"><span>On</span><div class="row" style="gap:8px;flex-wrap:wrap">${DAYS.map((d, i) => html`<label class="check"><input type="checkbox" data-rpday="${i}" ${(r.days?.length ? r.days : [startDow]).includes(i) ? 'checked' : ''}> ${d}</label>`)}</div></div>` : ''}
        ${freq === 'monthly' ? html`<label class="field">Each month on<select name="rp_by">${options([{ value: 'date', label: `The same date (the ${Number(ev.starts_at.slice(8, 10))}th)` }, { value: 'weekday', label: 'The same weekday (like the second Tuesday)' }], r.by || 'date')}</select></label>` : ''}
        <label class="field">Ends<select name="rp_end">${options([{ value: 'never', label: 'Never' }, { value: 'until', label: 'On a date' }, { value: 'count', label: 'After a number of times' }], r.end || 'never')}</select></label>
        ${r.end === 'until' ? html`<label class="field">Last date<input type="date" name="rp_until" value="${r.until || ''}"></label>` : ''}
        ${r.end === 'count' ? html`<label class="field">Times<input type="number" name="rp_count" min="1" max="500" value="${r.count || 10}"></label>` : ''}
      </div>
      <p class="muted small" style="margin:0">Open-ended repeats stop showing after five years. Repeating events can’t take sign-ups.</p>` : ''}`;
  };

  function draw() {
    const [sd, st] = ev.starts_at.split('T');
    const [ed, et] = (ev.ends_at || '').split('T');
    const [cd, ct] = (ev.signup_closes || '').split('T');
    const addable = lists.calendars.filter((c) => c.can_add);
    const plain = addable.filter((c) => !c.team_id);
    const homeOptions = (canEdit ? addable : lists.calendars).filter((c) => !c.team_id || c.id === ev.calendar_id);
    mount(el, html`${e && !asSuggestion ? tabs(e, 'details') : ''}
      ${asSuggestion && e ? html`<div class="alert info" role="status">${e.status === 'declined' ? html`<b>This suggestion wasn’t used.</b> ${e.review_note || ''}` : html`<b>A suggestion${e.suggested_by ? ` from ${e.suggested_by.name || e.suggested_by.email}` : ''}.</b> It’s only on the calendar once an editor approves it. Choose a calendar below, fix anything, then Approve.`}</div>` : ''}
      ${mineOnly && !e ? html`<p class="muted" style="margin-top:-6px">Tell the calendar editors about an event. They’ll check the date and place, choose where it shows, and let you know.</p>` : ''}
      ${readOnly ? html`<div class="alert info" role="status">Only calendar editors can change events. ${lists.can.suggest ? 'To ask for a change, suggest an event from the Calendar.' : ''}</div>` : ''}
      ${e && ev.repeats && canEdit && !asSuggestion ? html`<div class="alert info" role="status"><b>This repeats (${ev.repeats_words}).</b> Changes here are for every date. <button class="btn small" data-onedate>Change just ${on ? fmtDate(on) : 'one date'}…</button></div>` : ''}
      <form class="grid two event-form" data-form novalidate><fieldset ${readOnly ? 'disabled' : ''} class="plain" style="display:contents">
        <div class="card stack"><h2 style="margin:0">Details</h2>
          <label class="field">Title<input type="text" name="title" value="${ev.title}" maxlength="140" required placeholder="Fall Revival"></label>
          ${mineOnly ? '' : html`<div class="field"><span>Picture</span><div class="row" style="gap:10px">
            ${ev.image ? html`<img src="${ev.image}" alt="" class="ev-pic"><button type="button" class="btn small ghost" data-unimage>Remove</button>` : ''}
            <label class="btn small">${icon('upload')} ${ev.image ? 'Replace' : 'Upload'}<input type="file" accept="image/*" data-image hidden></label></div>
            <span class="muted small">Shows at the top of the event in the app. A wide picture (16:9) looks best.</span></div>`}
          <label class="check"><input type="checkbox" name="all_day" ${ev.all_day ? 'checked' : ''}> All day</label>
          <div class="form">
            <label class="field">Starts<input type="date" name="sd" value="${sd}" required></label>
            ${ev.all_day ? '' : html`<label class="field">at<input type="time" name="st" value="${st}" required></label>`}
            <label class="field">Ends (optional)<input type="date" name="ed" value="${ed || ''}"></label>
            ${ev.all_day ? '' : html`<label class="field">at<input type="time" name="et" value="${et || ''}"></label>`}
          </div>
          <div class="form">
            <label class="field">Place<input type="text" name="location" value="${ev.location}" placeholder="Main sanctuary"></label>
            <label class="field">Address (for maps)<input type="text" name="address" value="${ev.address}" placeholder="100 Meadow Ln"></label>
          </div>
          <label class="field">Campus<select name="campus_id">${options(visibleCampuses().map((c) => ({ value: c.id, label: c.name })), ev.campus_id, state.me.campusIds && !mineOnly ? {} : { blank: 'All campuses' })}</select></label>
          <label class="field">Description<textarea name="description" rows="6" placeholder="What to expect, what to bring, who it’s for…">${ev.description}</textarea></label>
        </div>
        <div class="stack" style="gap:14px">
          ${mineOnly ? html`<div class="card stack"><h2 style="margin:0">Repeat</h2>${repeatBlock()}</div>` : html`
          <div class="card stack"><h2 style="margin:0">Where it shows</h2>
            <label class="field">Home calendar<select name="calendar_id">${options(homeOptions.map((c) => ({ value: c.id, label: `${c.name}${c.audience === 'public' ? ' (everyone)' : c.audience === 'members' ? ' (signed-in people)' : ''}` })), ev.calendar_id, { blank: asSuggestion ? 'Editors will choose' : undefined })}</select></label>
            ${canEdit ? html`${plain.length > 1 ? html`<div class="field"><span>Also show on</span>${plain.filter((c) => c.id !== ev.calendar_id).map((c) => html`<label class="check"><input type="checkbox" data-also="${c.id}" ${ev.also_calendar_ids.includes(c.id) ? 'checked' : ''}> ${c.name}</label>`)}</div>` : ''}
              ${lists.teams.length ? html`<div class="field"><span>Teams</span><span class="muted small">Tagging a team puts it on that team’s calendar.</span>${lists.teams.map((t) => html`<label class="check"><input type="checkbox" data-team="${t.id}" ${ev.team_ids.includes(t.id) ? 'checked' : ''}> ${t.name}</label>`)}</div>` : ''}
              ${lists.releases?.length || ev.release_id ? html`<label class="field">Release<select name="release_id">${options((lists.releases || []).map((r) => ({ value: r.id, label: `${r.name}: hidden until ${r.release_at.replace('T', ' ')}` })), ev.release_id, planOnly ? {} : { blank: 'None: shows by the normal rules' })}</select>
                <span class="muted small">${planOnly ? 'Only the release’s planning group sees it until then.' : 'An event in a release is hidden from everyone but its planning group until the release goes out.'}</span></label>` : ''}
              <label class="field">Status<select name="status">${options([{ value: 'live', label: 'Live: shows to the people who can see its calendars' }, { value: 'draft', label: 'Draft: only calendar editors see it' }], ev.status === 'cancelled' ? 'live' : ev.status)}</select></label>
              ${ev.status === 'cancelled' ? html`<p class="muted small" style="margin:0"><b>This event is cancelled.</b> It stays on the calendar, struck through.</p>` : ''}` : ''}
          </div>
          <div class="card stack"><h2 style="margin:0">Repeat</h2>${repeatBlock()}</div>
          ${canEdit && fullEditor ? html`<div class="card stack"><h2 style="margin:0">More</h2>
            <label class="field">Kind<select name="kind">${options([{ value: 'event', label: 'Event' }, { value: 'closure', label: 'Closure (office or building closed)' }, { value: 'away', label: 'Away (someone is out)' }, { value: 'rental', label: 'Rental' }], ev.kind)}</select></label>
            <label class="field">Private<select name="private">${options([{ value: '', label: 'No: everyone who sees the calendar sees the details' }, { value: 'busy', label: 'Show others as “Busy”' }, { value: 'hidden', label: 'Hide it from everyone else' }], ev.private)}</select></label>
            ${ev.private ? html`<div class="field"><span>People who can see the details</span><span class="muted small">You and church-wide admins always can.</span>
              <div class="row" style="gap:6px;flex-wrap:wrap">${ev.people.map((p, i) => html`<span class="chip">${p.name}<button type="button" class="chip-x" data-unperson="${i}" aria-label="Remove ${p.name}">${icon('x')}</button></span>`)}
                <button type="button" class="btn small" data-person>${icon('plus')} Add a person</button></div></div>` : ''}
            <label class="field">Notes for editors<textarea name="notes" rows="3" maxlength="2000" placeholder="Only calendar editors see this. A renter’s details, a reminder to yourself…">${ev.notes || ''}</textarea></label>
          </div>
          <div class="card stack"><h2 style="margin:0">Sign-ups</h2>
            ${ev.repeat ? html`<p class="muted small" style="margin:0">Repeating events can’t take sign-ups. Make each date its own event if people need to sign up.</p>` : html`
            <label class="toggle-row"><span><b>Take sign-ups</b><br><span class="muted small">People RSVP in the app and get a confirmation email.</span></span><input type="checkbox" class="switch" name="signup" ${ev.signup ? 'checked' : ''}></label>
            ${ev.signup ? html`<div class="form">
                <label class="field">Spots (people)<input type="number" name="capacity" min="1" value="${ev.capacity ?? ''}" placeholder="No limit"></label>
                <label class="field">Most per sign-up<input type="number" name="max_per" min="1" max="50" value="${ev.max_per}"></label>
                <label class="field">Price per person<input type="text" inputmode="decimal" name="price" value="${ev.price_cents ? (ev.price_cents / 100).toFixed(2) : ''}" placeholder="Free"></label>
                <label class="field">Sign-ups close<input type="date" name="cd" value="${cd || ''}"></label>
                ${cd ? html`<label class="field">at<input type="time" name="ct" value="${ct || '23:59'}"></label>` : ''}
              </div>
              <p class="muted small" style="margin:0">${ev.price_cents ? 'Paid by card through your Stripe account, and refundable from the Sign-ups tab.' : 'Leave the price blank for a free event.'} Without a closing date, sign-ups close when the event starts.</p>
              <div class="field"><span>Questions to ask</span>
                <div class="q-list">${ev.questions.map((q, i) => html`<div class="q-row" data-q="${i}">
                  <input type="text" data-qk="label" value="${q.label}" aria-label="Question" placeholder="Question, e.g. T-shirt size" maxlength="200">
                  <select data-qk="type" aria-label="Answer type">${options(Object.entries(QTYPES).map(([value, label]) => ({ value, label })), q.type)}</select>
                  <label class="check small"><input type="checkbox" data-qk="required" ${q.required ? 'checked' : ''}> Required</label>
                  <button type="button" class="icon-btn danger" data-qdel="${i}" title="Remove">${icon('x')}</button>
                  ${q.type === 'choice' ? html`<input type="text" data-qk="options" class="q-opts" aria-label="Choices" value="${(q.options || []).join(', ')}" placeholder="Choices, separated by commas: Small, Medium, Large">` : ''}
                </div>`)}</div>
                ${ev.questions.length < 12 ? html`<button type="button" class="btn small ghost" data-qadd>${icon('plus')} Add a question</button>` : ''}</div>` : ''}`}
          </div>` : ''}`}
        </div></fieldset>
      </form>`);
  }

  // Keep the form's values in ev, so redraws (all day, sign-ups on…) don't lose typing.
  function read() {
    const f = el.querySelector('[data-form]');
    const d = formData(f);
    const t = (dt, time, fallback) => (dt ? `${dt}T${ev.all_day ? fallback : time || fallback}` : null);
    Object.assign(ev, {
      title: d.title, description: d.description, location: d.location, address: d.address,
      campus_id: d.campus_id ? Number(d.campus_id) : null, all_day: d.all_day,
      starts_at: t(d.sd, d.st, '00:00') || ev.starts_at,
      ends_at: t(d.ed, d.et, '23:59'),
    });
    if ('calendar_id' in d) ev.calendar_id = d.calendar_id ? Number(d.calendar_id) : null;
    if ('status' in d) ev.status = d.status;
    if ('release_id' in d) ev.release_id = d.release_id ? Number(d.release_id) : null;
    if ('kind' in d) ev.kind = d.kind;
    if ('private' in d) ev.private = d.private;
    if ('notes' in d) ev.notes = d.notes;
    ev.also_calendar_ids = [...f.querySelectorAll('[data-also]:checked')].map((c) => Number(c.dataset.also)).filter((id) => id !== ev.calendar_id);
    if (f.querySelector('[data-team]')) ev.team_ids = [...f.querySelectorAll('[data-team]:checked')].map((c) => Number(c.dataset.team));
    if ('rp_freq' in d) {
      ev.repeat = d.rp_freq ? { freq: d.rp_freq, interval: Number(d.rp_interval) || 1, end: d.rp_end || 'never' } : null;
      if (ev.repeat) {
        if (d.rp_freq === 'weekly') ev.repeat.days = [...f.querySelectorAll('[data-rpday]:checked')].map((c) => Number(c.dataset.rpday));
        if (d.rp_freq === 'monthly') ev.repeat.by = d.rp_by || 'date';
        if (ev.repeat.end === 'until') ev.repeat.until = d.rp_until || '';
        if (ev.repeat.end === 'count') ev.repeat.count = Number(d.rp_count) || 10;
      }
    }
    if ('signup' in d) ev.signup = d.signup;
    if ('capacity' in d) {
      Object.assign(ev, {
        capacity: d.capacity ? Number(d.capacity) : null, max_per: Number(d.max_per) || 10, price: d.price,
        price_cents: Math.round(Number(String(d.price || 0).replace(/[$,\s]/g, '')) * 100) || 0,
        signup_closes: d.cd ? `${d.cd}T${d.ct || '23:59'}` : null,
      });
    }
    f.querySelectorAll('[data-q]').forEach((row) => {
      const q = ev.questions[row.dataset.q];
      q.label = row.querySelector('[data-qk=label]').value;
      q.type = row.querySelector('[data-qk=type]').value;
      q.required = row.querySelector('[data-qk=required]').checked;
      const opts = row.querySelector('[data-qk=options]');
      if (opts) q.options = opts.value.split(',').map((x) => x.trim()).filter(Boolean);
    });
  }

  // What the server takes.
  const body = () => {
    const b = {
      title: ev.title, description: ev.description, image: ev.image, location: ev.location, address: ev.address, campus_id: ev.campus_id, all_day: ev.all_day,
      starts_at: ev.starts_at, ends_at: ev.ends_at, repeat: ev.repeat || null, calendar_id: ev.calendar_id,
    };
    if (canEdit && !mineOnly) Object.assign(b, { release_id: ev.release_id ?? null, also_calendar_ids: ev.also_calendar_ids, team_ids: ev.team_ids, status: ev.status === 'cancelled' ? undefined : ev.status });
    if (!mineOnly && canEdit && fullEditor) {
      Object.assign(b, {
        kind: ev.kind, private: ev.private, notes: ev.notes,
        people: ev.people.map((p) => p.id), signup: ev.repeat ? false : ev.signup, capacity: ev.capacity, max_per: ev.max_per, signup_closes: ev.signup_closes, questions: ev.questions,
        price: ev.signup && !ev.repeat ? (ev.price_cents / 100).toFixed(2) : undefined,
      });
    }
    return b;
  };

  el.oninput = () => { dirty = true; };
  el.onchange = async (x) => {
    dirty = true;
    const t = x.target;
    if (t.matches('[data-image]') && t.files[0]) {
      read();
      try { toast('Uploading…'); ev.image = (await api('POST', '/app/images', await shrinkImage(t.files[0], 1600))).url; } catch (err) { fail(err); }
      return draw();
    }
    if (['all_day', 'signup', 'cd', 'rp_freq', 'rp_end', 'private', 'calendar_id'].includes(t.name) || t.dataset.qk === 'type') { read(); draw(); }
  };
  el.onclick = async (x) => {
    const b = x.target.closest('button');
    if (!b) return;
    if (b.dataset.go) return go(b.dataset.go);
    if (b.matches('[data-unimage]')) { read(); ev.image = ''; dirty = true; return draw(); }
    if (b.matches('[data-qadd]')) { read(); ev.questions.push({ id: `q${Date.now().toString(36)}`, label: '', type: 'text', required: false }); return draw(); }
    if (b.dataset.qdel) { read(); ev.questions.splice(Number(b.dataset.qdel), 1); dirty = true; return draw(); }
    if (b.matches('[data-person]')) {
      read();
      const p = await pickPerson('Who can see the details?');
      if (p && !ev.people.some((q) => q.id === p.id)) { ev.people.push({ id: p.id, name: displayName(p) }); dirty = true; }
      return draw();
    }
    if (b.dataset.unperson) { read(); ev.people.splice(Number(b.dataset.unperson), 1); dirty = true; return draw(); }
    if (b.matches('[data-onedate]')) { x.preventDefault(); return oneDate(); }
  };

  // Just one date of a repeating event, or that date and the ones after it.
  async function oneDate() {
    const day = on || ev.starts_at.slice(0, 10);
    const [, t0] = ev.starts_at.split('T');
    const [, t1] = (ev.ends_at || '').split('T');
    const ok = await dialog({
      title: `Change ${fmtDate(day, { weekday: 'long', month: 'long', day: 'numeric' })}`, submit: 'Save',
      body: html`<div class="form">
        <label class="field wide">Title<input type="text" name="title" value="${ev.occurrence?.title || ev.title}" maxlength="140"></label>
        <label class="field">Starts at<input type="time" name="st" value="${(ev.occurrence?.starts_at || '').slice(11, 16) || t0}" ${ev.all_day ? 'disabled' : ''}></label>
        <label class="field">Ends at<input type="time" name="et" value="${(ev.occurrence?.ends_at || '').slice(11, 16) || t1 || ''}" ${ev.all_day ? 'disabled' : ''}></label>
        <label class="field wide">Place<input type="text" name="location" value="${ev.occurrence?.location || ev.location}"></label>
        <label class="field wide">Apply to<select name="scope">${options([{ value: 'this', label: 'Only this date' }, { value: 'following', label: 'This date and the ones after it' }], 'this')}</select></label></div>`,
      onSubmit: async (form) => {
        const v = formData(form);
        const sameDay = ev.ends_at ? ev.ends_at.slice(0, 10) === ev.starts_at.slice(0, 10) : true;
        await patch(`/calendar/events/${ev.id}`, { scope: v.scope, on_date: day, title: v.title, location: v.location,
          ...(ev.all_day ? {} : { starts_at: `${day}T${v.st || t0}`, ends_at: v.et ? `${sameDay ? day : ev.ends_at.slice(0, 10)}T${v.et}` : null }) });
      },
    });
    if (ok) { dirty = false; toast('Saved.'); go('/calendar'); }
  }

  const save = async () => {
    read();
    try {
      let saved;
      if (!e && !canEdit) { saved = await post('/calendar/suggestions', body()); dirty = false; toast('Sent. The calendar editors will look at it, and you’ll get a note either way.'); return go('/calendar'); }
      saved = e ? await patch(`/calendar/events/${e.id}`, { ...body(), scope: 'all' }) : await post('/calendar/events', body());
      dirty = false;
      toast(saved.status === 'live' ? 'Saved. It’s on the calendar.' : saved.status === 'draft' ? 'Saved as a draft.' : 'Saved.');
      if (!e) go(`/events/${saved.id}`); else go(`/events/${saved.id}${on ? `?on=${on}` : ''}`);
      return saved;
    } catch (err) { fail(err); return null; }
  };
  const act = (sel, fn) => document.querySelector(`[data-actions] ${sel}`)?.addEventListener('click', fn);
  document.querySelector('[data-actions] [data-save]')?.addEventListener('click', save);
  act('[data-delete]', async () => {
    if (!(await confirm('Delete this event?', 'It comes off the calendar and the app. If anyone paid, it’s hidden instead so the payments stay on record. To keep it on the calendar, cancel it instead.', 'Delete'))) return;
    try { await del(`/calendar/events/${e.id}`); dirty = false; toast('Deleted.'); go('/calendar'); } catch (err) { fail(err); }
  });
  act('[data-duplicate]', async () => {
    try { const c = await post(`/calendar/events/${e.id}/duplicate`); dirty = false; toast('Copied as a draft.'); go(`/events/${c.id}`); } catch (err) { fail(err); }
  });
  act('[data-reinstate]', async () => {
    try { await post(`/calendar/events/${e.id}/reinstate`, {}); dirty = false; toast('It’s back on the calendar.'); go(`/events/${e.id}`); } catch (err) { fail(err); }
  });
  act('[data-cancel]', async () => {
    const repeating = ev.repeats && on;
    const ok = await dialog({
      title: 'Cancel this event?', submit: 'Cancel event', danger: true, cancel: 'Keep it',
      body: html`<p>It stays on the calendar, struck through and marked Cancelled, so people can see it isn’t happening. Nobody is notified yet.</p>
        ${repeating ? html`<label class="field">Cancel<select name="scope">${options([{ value: 'this', label: `Only ${fmtDate(on)}` }, { value: 'all', label: 'Every date' }], 'this')}</select></label>` : ''}`,
      onSubmit: (form) => post(`/calendar/events/${e.id}/cancel`, { scope: repeating ? formData(form).scope : 'all', on_date: on }),
    });
    if (ok) { dirty = false; toast('Cancelled.'); go('/calendar'); }
  });
  act('[data-approve]', async () => {
    read();
    try { await post(`/calendar/suggestions/${e.id}/approve`, { ...body(), status: undefined }); dirty = false; toast('Approved. It’s on the calendar, and they’ve been told.'); go('/calendar/suggestions'); } catch (err) { fail(err); }
  });
  act('[data-decline]', async () => {
    const ok = await dialog({
      title: 'Decline this suggestion', submit: 'Decline', danger: true,
      body: html`<label class="field">A short note for them (optional)<textarea name="note" rows="3" maxlength="280" placeholder="We already have something that week…"></textarea></label>`,
      onSubmit: (form) => post(`/calendar/suggestions/${e.id}/decline`, { note: formData(form).note }),
    });
    if (ok) { dirty = false; toast('Declined. They’ve been told.'); go('/calendar/suggestions'); }
  });
  window.onbeforeunload = (x) => { if (dirty) { x.preventDefault(); x.returnValue = ''; } };
  window.addEventListener('hashchange', () => { window.onbeforeunload = null; }, { once: true });
  draw();
}

// ---------------------------------------------------------------- sign-ups
async function signups(el, e) {
  const d = await get(`/admin/events/${e.id}/signups`);
  const ev = d.event;
  const live = d.rows.filter((s) => s.status === 'confirmed');
  const people = live.reduce((n, s) => n + s.count, 0);
  const paid = live.reduce((n, s) => n + s.amount_cents, 0);
  const STATUS = { pending: html`<span class="pill warn">Paying…</span>`, canceled: html`<span class="pill">Canceled</span>`, refunded: html`<span class="pill">Refunded</span>` };
  if (!el.isConnected) return;
  setTitle(ev.title, html`<a class="btn ghost" href="/api/admin/events/${ev.id}/signups.csv">${icon('download')} Export CSV</a><button class="btn primary" data-add>${icon('plus')} Add someone</button>`);
  mount(el, html`${tabs(ev, 'signups')}
    <div class="stats">
      <div class="stat"><b>${people}</b><span>${people === 1 ? 'person' : 'people'} coming</span></div>
      <div class="stat"><b>${live.length}</b><span>sign-ups</span></div>
      <div class="stat"><b>${ev.capacity ? Math.max(0, ev.capacity - d.sign_ups.taken) : '∞'}</b><span>spots left</span></div>
      ${ev.price_cents ? html`<div class="stat"><b>${money(paid)}</b><span>paid</span></div>` : ''}
    </div>
    <p class="muted small" style="margin:-4px 0 12px">${eventWhen(ev)} · ${d.sign_ups.open ? 'Sign-ups are open' : d.sign_ups.closed || 'Sign-ups are closed'}</p>
    <div class="card table-scroll"><table class="list"><thead><tr><th scope="col">Name</th><th scope="col">People</th>${ev.questions.map((q) => html`<th scope="col">${q.label}</th>`)}${ev.price_cents ? html`<th scope="col">Paid</th>` : ''}<th scope="col">Signed up</th><th scope="col"></th></tr></thead><tbody>
      ${d.rows.map((s) => html`<tr class="${s.status === 'confirmed' ? '' : 'muted'}">
        <td>${s.person_id ? html`<a href="#/people/${s.person_id}"><b>${s.name}</b></a>` : html`<b>${s.name}</b>`}${s.email || s.phone ? html`<div class="muted small">${[s.email, s.phone].filter(Boolean).join(' · ')}</div>` : ''}</td>
        <td>${s.count}</td>${ev.questions.map((q) => html`<td>${s.answers[q.id] || html`<span class="muted">—</span>`}</td>`)}
        ${ev.price_cents ? html`<td class="nowrap">${s.amount_cents ? money(s.amount_cents) : s.added_by ? html`<span class="muted small">Added by staff</span>` : '—'}</td>` : ''}
        <td class="nowrap small">${fmtDate(s.created_at.slice(0, 10))} ${STATUS[s.status] || ''}</td>
        <td style="text-align:right">${['confirmed', 'pending'].includes(s.status) ? html`<button class="btn small ghost danger" data-cancel="${s.id}" data-paid="${s.status === 'confirmed' && s.stripe_pi ? 1 : ''}">${s.status === 'confirmed' && s.stripe_pi ? 'Cancel & refund' : 'Cancel'}</button>` : ''}</td></tr>`)}
      ${d.rows.length ? '' : html`<tr><td colspan="9" class="muted">No sign-ups yet.</td></tr>`}</tbody></table></div>`);

  el.onclick = async (x) => {
    const b = x.target.closest('button');
    if (!b) return;
    if (b.dataset.go) return go(b.dataset.go);
    if (b.dataset.cancel) {
      const refund = Boolean(b.dataset.paid);
      if (!(await confirm(refund ? 'Cancel and refund?' : 'Cancel this sign-up?', refund ? 'Their card is refunded in full through Stripe. It can take 5–10 days to show up.' : 'Their spot opens up for someone else.', refund ? 'Refund' : 'Cancel sign-up'))) return;
      try { await post(`/admin/event-signups/${b.dataset.cancel}/cancel`, { refund }); toast(refund ? 'Refunded.' : 'Canceled.'); signups(el, ev); } catch (err) { fail(err); }
    }
  };
  document.querySelector('[data-actions] [data-add]').onclick = async () => {
    let person = null;
    const ok = await dialog({
      title: 'Add someone',
      body: html`<div class="form">
        <div class="field wide"><span>From People (optional)</span><button type="button" class="btn small" data-pick>${icon('search')} Choose a person</button> <b data-picked></b></div>
        <label class="field">Name<input type="text" name="name"></label>
        <label class="field">How many people<input type="number" name="count" min="1" value="1"></label>
        <label class="field">Email<input type="email" name="email"></label>
        <label class="field">Phone<input type="tel" name="phone"></label>
        ${ev.questions.map((q) => html`<label class="field wide">${q.label}${q.type === 'choice' ? html`<select name="q_${q.id}"><option value=""></option>${q.options.map((o) => html`<option>${o}</option>`)}</select>`
          : q.type === 'yesno' ? html`<select name="q_${q.id}"><option value=""></option><option>Yes</option><option>No</option></select>` : html`<input type="text" name="q_${q.id}">`}</label>`)}
        <p class="muted small wide" style="margin:0">For people who signed up in person or by phone. ${ev.price_cents ? 'They’re marked as added by staff (collect payment at the door).' : ''}</p></div>`,
      submit: 'Add',
      onOpen: (dlg) => {
        dlg.querySelector('[data-pick]').onclick = async () => {
          const p = await pickPerson('Who’s coming?');
          if (!p) return;
          person = p;
          dlg.querySelector('[data-picked]').textContent = displayName(p);
          dlg.querySelector('[name=name]').value = displayName(p);
          if (p.email) dlg.querySelector('[name=email]').value = p.email;
        };
      },
      onSubmit: (f) => {
        const v = formData(f);
        return post(`/admin/events/${ev.id}/signups`, { person_id: person?.id, name: v.name, count: v.count, email: v.email, phone: v.phone, answers: Object.fromEntries(ev.questions.map((q) => [q.id, v[`q_${q.id}`]])) });
      },
    });
    if (ok) { toast('Added.'); signups(el, ev); }
  };
}
