// Admin settings: church, campuses, check-in & attendance, sign-in & accounts, and the people import.
import { api, get, post, patch, put, del, html, mount, icon, notInDemo, dialog, formData, exclusiveCampusBoxes, options, toast, fail, displayName, pickPerson, chips, confirm, fmtUtcDate, lowerLabel } from '../lib.js';
import { state, setTitle, go, campusName, applyTheme, drawBrandMark, drawChrome, groupWords, refreshCourseLabels } from '../app.js';
import { course, coursesLc } from '../labels.js';
import { gradeLabel } from '../checkin-rules.js';
import { backups } from './settings-backups.js';
import { brandWarnings, suggestShade } from '../contrast.js';
import { resetTwoStep } from '../two-step.js';
import { PALETTE_ROLES, PALETTE_ROLE_NAMES, fillPalette, readableOn } from '../palette.js';

// What each optional colour is for, in plain words (Settings → Church, "More colours").
const PALETTE_HINTS = { secondary: 'A second brand colour.', accent: 'A bright colour for small things like buttons.', dark: 'For dark bands and text.', light: 'For page backgrounds and light bands.' };

const TABS = [['church', 'Church'], ['campuses', 'Campuses'], ['checkin', 'Check-in & attendance'], ['fields', 'Profile fields'], ['accounts', 'Sign-in & accounts'], ['import', 'Import people'], ['backups', 'Backups'], ['checks', 'Checks']];

// An admin limited to some campuses (state.me.campusIds is a list) can't change church-wide things;
// the server refuses them, so these tabs are left out rather than shown as dead ends.
const limitedAdmin = () => Boolean(state.me?.campusIds);
const CHURCH_WIDE_TABS = ['church', 'fields', 'import', 'backups'];
export const SCOPE_NOTE = 'Some options are for admins who cover every campus.';

export default async function settings(el, tab = 'church') {
  setTitle('Settings');
  if (limitedAdmin() && CHURCH_WIDE_TABS.includes(tab)) tab = 'accounts';
  mount(el, html`<div class="tabs">${TABS.filter(([k]) => !limitedAdmin() || !CHURCH_WIDE_TABS.includes(k)).map(([k, label]) => html`<button class="${k === tab ? 'on' : ''}" data-tab="${k}">${label}</button>`)}</div><div data-panel></div>`);
  el.querySelector('.tabs').onclick = (e) => { const b = e.target.closest('[data-tab]'); if (b) go(`/settings/${b.dataset.tab}`); };
  const panel = el.querySelector('[data-panel]');
  // Old links (#/settings/rooms) land on the section that now holds them.
  const pages = { church, campuses, checkin, rooms: checkin, fields: profileFields, accounts, import: importPeople, backups, checks };
  await (pages[tab] || church)(panel);
}

const refreshCampuses = async () => { state.campuses = await get('/campuses'); };

// ---------------------------------------------------------------- church
async function save(changes) {
  await patch('/settings', changes);
  Object.assign(state.settings, changes);
  toast('Saved.');
}

async function church(panel) {
  const [s, video] = await Promise.all([get('/settings'), get('/calls/usage').catch(() => null)]);
  mount(panel, html`<form class="card stack" style="max-width:640px">
    <label class="field">Church name<input type="text" name="church_name" value="${s.church_name}" required></label>
    <div class="field"><span>What you call small groups</span>
      <div class="row" style="gap:12px;flex-wrap:wrap">
        <label class="field" style="flex:1;min-width:140px">One<input type="text" name="group_label" value="${s.group_label}" required maxlength="30" placeholder="Small group"></label>
        <label class="field" style="flex:1;min-width:140px">Many<input type="text" name="group_label_plural" value="${s.group_label_plural}" required maxlength="30" placeholder="Small groups"></label></div>
      <span class="muted small">Shown in the menu, page titles, Help and the church app, for example “Life group” and “Life groups”.</span></div>
    <label class="field">Kinds of ${lowerLabel(s.group_label_plural)}
      <input type="text" name="group_types" value="${(s.group_types || []).join(', ')}" placeholder="e.g. Serve, Growth, Social" autocomplete="off">
      <span class="muted small">Separate them with commas: up to 8, each up to 30 letters. People pick one when they make or edit a ${lowerLabel(s.group_label)}, and you can filter by it. Leave it empty to not use types.</span></label>
    <label class="field">Description for the ${lowerLabel(s.group_label_plural)} page
      <textarea name="group_intro" rows="4" maxlength="600">${s.group_intro}</textarea>
      <span class="muted small">Shown at the top of the page. Plain text, up to 600 letters. Clear it to use the standard sentence.</span></label>
    <div class="field"><span>Brand colour</span>
      <div class="color-row"><input type="color" name="brand_color" aria-label="Brand colour" value="${s.brand_color}"><code data-hex>${s.brand_color}</code>
        <button type="button" class="btn small ghost" data-reset>Reset</button></div>
      <div data-contrast class="stack" aria-live="polite"></div>
      <span class="muted small">Used for buttons, links and highlights everywhere, including check-in and the sign-in page.</span>
      <span class="pal-note small" data-primary-note><b>Your primary colour also changes how the Hub and the member app look.</b></span></div>
    <div class="field pal" data-palette role="group" aria-labelledby="pal-h">
      <span id="pal-h">More colours <span class="muted">(optional)</span></span>
      <span class="muted small">For your website’s designs. Leave one alone and we’ll work it out from your primary colour. The Hub and the member app use only the primary colour.</span>
      ${PALETTE_ROLES.map((r) => html`<div class="pal-row" data-role="${r}">
        <label class="pal-name" for="pal-${r}"><span>${PALETTE_ROLE_NAMES[r]}</span><span class="muted small">${PALETTE_HINTS[r]}</span></label>
        <input type="color" id="pal-${r}" data-pal="${r}" value="#000000">
        <span class="pal-state small" data-pal-state="${r}"></span>
        <button type="button" class="btn small ghost pal-clear" data-pal-clear="${r}">Clear</button>
      </div>`)}
      <div class="pal-preview" data-pal-preview>
        <div class="pal-band pal-b-light"><b>Welcome</b><span class="pal-link">A link</span><span class="pal-btn">Button</span></div>
        <div class="pal-band pal-b-dark"><b>Dark band</b><span class="pal-chip">Secondary</span><span class="pal-btn2">Button</span></div>
      </div>
      <span class="muted small">Preview of how the colours sit together.</span>
    </div>
    <div class="row end"><button class="btn primary">Save</button></div>
  </form>
  <form class="card stack" style="max-width:640px" data-courses>
    <h2 style="margin:0">What we call courses</h2>
    <p class="muted small" style="margin:0">Training with sessions, videos and quizzes (the Courses page in the menu and My courses in the church app). Use your church’s own word if you like: for example “Class” and “Classes”.</p>
    <div class="grid two">
      <label class="field">One<input type="text" name="course_label" value="${s.course_label}" maxlength="30" placeholder="Course"></label>
      <label class="field">Many<input type="text" name="course_label_plural" value="${s.course_label_plural}" maxlength="30" placeholder="Courses"></label>
    </div>
    <div class="row end"><button class="btn primary">Save</button></div>
  </form>
  <form class="card stack" style="max-width:640px" data-contact>
    <h2 style="margin:0">Account questions</h2>
    <p class="muted small" style="margin:0">When someone asks to delete their account in the app, they’re told to contact this person or address with questions. Leave it empty to say “the church office”.</p>
    <label class="field">Who to contact<input type="text" name="account_contact" value="${s.account_contact || ''}" maxlength="200" placeholder="e.g. office@yourchurch.org"></label>
    <div class="row end"><button class="btn primary">Save</button></div>
  </form>
  <form class="card stack" style="max-width:640px" data-app>
    <h2 style="margin:0">App</h2>
    <p class="muted small" style="margin:0">People can install this site on their phone’s home screen (My schedule shows them how). These set how it looks there and when it reminds volunteers.</p>
    <div class="row" style="align-items:center;gap:14px">
      <img src="/app-icon/192.png?v=${s.app_icon_version}" alt="App icon" width="72" height="72" style="border-radius:16px;border:1px solid var(--line)">
      <div class="stack" style="gap:6px"><label class="btn small">${icon('upload')} Upload icon<input type="file" accept="image/*" data-icon hidden></label>
        ${s.custom_app_icon ? html`<button type="button" class="btn small ghost" data-icon-reset>Use the default</button>` : ''}
        <span class="muted small">A square image, at least 512 × 512.</span></div>
    </div>
    <label class="field">Name under the icon<input type="text" name="app_short_name" value="${s.app_short_name}" maxlength="14" placeholder="${(s.church_name || '').split(' ')[0]}">
      <span class="muted small">Keep it short, about 12 letters.</span></label>
    <label class="field">Remind volunteers before they serve<select name="reminder_hours">${options([{ value: 0, label: 'Don’t send reminders' }, { value: 24, label: 'A day before' }, { value: 48, label: 'Two days before' }, { value: 72, label: 'Three days before' }, { value: 168, label: 'A week before' }], s.reminder_hours)}</select>
      <span class="muted small">People who haven’t replied are asked to accept or decline.</span></label>
    <div class="row end"><button class="btn primary">Save</button></div>
  </form>
  <form class="card stack" style="max-width:640px" data-video>
    <h2 style="margin:0">Video calls</h2>
    ${video?.configured
      ? html`<p class="small" style="margin:0"><span class="pill good">${icon('check')} Connected to Daily</span></p>
        <div><div class="row small"><b>${video.minutes.toLocaleString()} of ${video.limit.toLocaleString()} minutes</b> used this month<span class="spacer"></span><span class="muted">${video.left.toLocaleString()} left</span></div>
          <div class="meter"><span style="width:${Math.min(100, video.limit ? (100 * video.minutes) / video.limit : 100)}%" class="${video.left <= 0 ? 'bad' : video.minutes / (video.limit || 1) > 0.8 ? 'warn' : ''}"></span></div>
          <span class="muted small">A minute is one person on a call for one minute (a 10-person, 1-hour meeting is 600). Counts reset on the 1st.</span></div>`
      : html`<p class="small" style="margin:0"><span class="pill warn">Not set up</span> Calls in chats use Daily (daily.co). Add your Daily API key in Render as <code>MB_DAILY_API_KEY</code>; the README walks through it.</p>`}
    <label class="field">Monthly limit (minutes)<input type="number" name="video_minutes_limit" min="0" step="100" value="${s.video_minutes_limit}">
      <span class="muted small">Daily’s free plan includes 10,000 minutes a month. Keeping this at 9,000 or less keeps calls free: once it’s reached, new calls can’t start and calls going on end, until the 1st. 0 turns video calls off.</span></label>
    <div class="row end"><button class="btn primary">Save</button></div>
  </form>`);
  const vform = panel.querySelector('[data-video]');
  vform.onsubmit = async (e) => {
    e.preventDefault();
    try { await save({ video_minutes_limit: Math.max(0, Math.round(Number(vform.video_minutes_limit.value) || 0)) }); church(panel); } catch (err) { fail(err); }
  };
  const names = panel.querySelector('[data-courses]');
  names.onsubmit = async (e) => {
    e.preventDefault();
    try {
      await save({ course_label: names.course_label.value, course_label_plural: names.course_label_plural.value }); // blank puts the default back
      Object.assign(state.settings, await get('/settings'));
      refreshCourseLabels();
      church(panel);
    } catch (err) { fail(err); }
  };
  const contact = panel.querySelector('[data-contact]');
  contact.onsubmit = async (e) => {
    e.preventDefault();
    try { await save({ account_contact: contact.account_contact.value.trim() }); toast('Saved.'); } catch (err) { fail(err); }
  };
  const app = panel.querySelector('[data-app]');
  app.onsubmit = async (e) => {
    e.preventDefault();
    try { await save({ app_short_name: app.app_short_name.value.trim(), reminder_hours: Number(app.reminder_hours.value) }); } catch (err) { fail(err); }
  };
  app.querySelector('[data-icon]').onchange = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    try {
      for (const size of [512, 192, 180]) await api('POST', `/app-icon/${size}`, await squarePng(file, size));
      toast('App icon updated. Installed apps pick it up the next time they update.');
      await refreshLogo();
      church(panel);
    } catch (err) { fail(err); }
  };
  app.querySelector('[data-icon-reset]')?.addEventListener('click', async () => {
    try { await del('/app-icon'); await refreshLogo(); church(panel); } catch (err) { fail(err); }
  });
  const form = panel.querySelector('form');
  // The four optional colours: `chosen` is what the admin picked ('' = worked out from the primary), the picker shows the chosen
  // colour or, until then, the worked-out one.
  const chosen = { ...(s.brand_palette || {}) };
  const drawPalette = () => {
    const f = fillPalette(form.brand_color.value, chosen);
    for (const r of PALETTE_ROLES) {
      const input = panel.querySelector(`[data-pal=${r}]`);
      input.value = f[r];
      const st = panel.querySelector(`[data-pal-state=${r}]`);
      st.textContent = chosen[r] ? f[r] : 'Worked out from your primary';
      st.classList.toggle('is-code', Boolean(chosen[r]));
      panel.querySelector(`[data-pal-clear=${r}]`).hidden = !chosen[r];
    }
    const pv = panel.querySelector('[data-pal-preview]');
    const set = (k, v) => pv.style.setProperty(k, v);
    set('--p-primary', f.primary); set('--p-secondary', f.secondary); set('--p-accent', f.accent); set('--p-dark', f.dark); set('--p-light', f.light);
    set('--p-on-accent', readableOn(f.accent)); set('--p-on-secondary', readableOn(f.secondary)); set('--p-on-primary', readableOn(f.primary));
  };
  const preview = () => {
    panel.querySelector('[data-hex]').textContent = form.brand_color.value;
    applyTheme(form.brand_color.value);
    checkContrast();
    drawPalette();
  };
  // Low contrast is the owner's choice, so this only warns; saving is never blocked.
  const checkContrast = () => {
    const box = panel.querySelector('[data-contrast]'), hex = form.brand_color.value;
    const warnings = brandWarnings(hex), better = warnings.length ? suggestShade(hex) : null;
    mount(box, warnings.length ? html`<div class="alert" style="display:flex;gap:12px;align-items:center;flex-wrap:wrap">
      <span data-swatch style="background:${hex};color:#fff;border-radius:10px;padding:6px 14px;font-weight:650">Button</span>
      <span style="flex:1;min-width:200px">${warnings.join(' ')} ${better ? 'Try a different shade: ' : 'Try a different colour.'}
        ${better ? html`<button type="button" class="btn small" data-use="${better}"><span style="display:inline-block;width:12px;height:12px;border-radius:3px;vertical-align:-1px;margin-right:6px;background:${better}"></span>Use ${better}</button>` : ''}</span>
    </div>` : html``);
    box.querySelector('[data-use]')?.addEventListener('click', (e) => { form.brand_color.value = e.currentTarget.dataset.use; preview(); });
  };
  checkContrast();
  drawPalette();
  panel.querySelector('[data-palette]').addEventListener('input', (e) => { const r = e.target.dataset?.pal; if (r) { chosen[r] = e.target.value; drawPalette(); } });
  panel.querySelector('[data-palette]').addEventListener('click', (e) => { const b = e.target.closest('[data-pal-clear]'); if (b) { chosen[b.dataset.palClear] = ''; drawPalette(); panel.querySelector(`[data-pal=${b.dataset.palClear}]`).focus(); } });
  form.brand_color.oninput = preview;
  panel.querySelector('[data-reset]').onclick = () => { form.brand_color.value = '#135fd1'; preview(); };
  form.onsubmit = async (e) => {
    e.preventDefault();
    try {
      const f = formData(form);
      f.group_types = f.group_types.split(',').map((t) => t.trim()).filter(Boolean); // one box, commas between
      f.brand_palette = { v: 1, ...Object.fromEntries(PALETTE_ROLES.map((r) => [r, chosen[r] || ''])) };
      await save(f);
      Object.assign(state.settings, await get('/settings')); // a blank description comes back as the standard sentence
      document.querySelector('[data-church]').textContent = state.settings.church_name;
      drawChrome(); // the menu uses the church's word for small groups
    } catch (err) { fail(err); }
  };
}

// Center-crops an image to a square PNG on white (home screens don't show transparency well).
function squarePng(file, size) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const side = Math.min(img.width, img.height);
      const c = document.createElement('canvas');
      c.width = c.height = size;
      const g = c.getContext('2d');
      g.fillStyle = '#fff';
      g.fillRect(0, 0, size, size);
      g.drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, size, size);
      c.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not read that image.'))), 'image/png');
      URL.revokeObjectURL(img.src);
    };
    img.onerror = () => reject(new Error('Could not read that image.'));
    img.src = URL.createObjectURL(file);
  });
}

// ---------------------------------------------------------------- check-in & attendance
async function checkin(panel) {
  const s = await get('/settings');
  mount(panel, html`<div class="stack" style="max-width:820px">
    ${limitedAdmin() ? html`<div class="alert info small">Name tags and headcount areas are the same for every campus, so an admin who covers every campus changes them. Kids' rooms for your campus are below.</div>` : ''}
    ${limitedAdmin() ? '' : html`    <form class="card stack" data-labels>
      <h2>Name tags</h2>
      <label class="field">Label printer and size<select name="label_size">${options([
        { value: 'brother-62x29', label: 'Brother QL: 62 × 29 mm (DK-1209)' },
        { value: 'brother-62x100', label: 'Brother QL: 62 × 100 mm (DK-1202)' },
        { value: 'dymo-30252', label: 'DYMO 30252: 1⅛ × 3½ in' },
        { value: 'dymo-30256', label: 'DYMO 30256: 2⁵⁄₁₆ × 4 in' },
        { value: 'letter', label: 'Plain paper (no label printer)' },
      ], s.label_size)}</select></label>
      <label class="check"><input type="checkbox" name="checkin_print_parent_tag" ${s.checkin_print_parent_tag ? 'checked' : ''}> Print a parent pickup tag with each check-in</label>
      <div class="row end"><button class="btn primary">Save</button></div>
    </form>`}
    ${limitedAdmin() ? '' : html`<div class="card"><h2>Headcount areas</h2>
      <p class="muted small">The rooms you count on each service’s Attendance tab.</p><div data-areas></div></div>`}
    <div data-rooms></div>
  </div>`);
  if (panel.querySelector('[data-labels]')) panel.querySelector('[data-labels]').onsubmit = async (e) => {
    e.preventDefault();
    try { await save(formData(e.target)); } catch (err) { fail(err); }
  };
  if (panel.querySelector('[data-areas]')) chips(panel.querySelector('[data-areas]'), s.headcount_areas, (list) => save({ headcount_areas: list }).catch(fail), { placeholder: 'e.g. Balcony', addLabel: 'Add area' });
  await rooms(panel.querySelector('[data-rooms]'));
}

// ---------------------------------------------------------------- campuses
async function campuses(panel) {
  await refreshCampuses();
  const zones = Intl.supportedValuesOf ? Intl.supportedValuesOf('timeZone').filter((z) => z.startsWith('America/') || z.startsWith('Pacific/Honolulu')) : ['America/New_York', 'America/Chicago', 'America/Denver', 'America/Los_Angeles'];
  mount(panel, html`<div class="card">
    <div class="card-head"><h2>Campuses</h2>${limitedAdmin() ? '' : html`<button class="btn primary" data-add>${icon('plus')} Add campus</button>`}</div>
    ${state.campuses.length ? html`<table class="list"><tbody>${state.campuses.map((c) => html`<tr class="${!limitedAdmin() || state.me.campusIds.includes(c.id) ? 'click' : ''}" data-id="${!limitedAdmin() || state.me.campusIds.includes(c.id) ? c.id : ''}">
      <td><span class="dot" style="background:${c.color}"></span></td><td><b>${c.name}</b> <span class="muted">${c.short_name}</span><div class="muted small">${c.address}</div></td>
      <td class="muted small">${c.timezone}</td><td>${c.active ? '' : html`<span class="pill">Closed</span>`}</td></tr>`)}</tbody></table>`
      : html`<div class="empty">Add each of your campuses. You can add more whenever a new one opens.</div>`}
  </div>`);
  const edit = async (c = {}) => {
    const ok = await dialog({
      title: c.id ? c.name : 'New campus',
      body: html`<div class="form">
        <label class="field">Name<input type="text" name="name" value="${c.name || ''}" required placeholder="Meadowbrook North"></label>
        <label class="field">Short name<input type="text" name="short_name" value="${c.short_name || ''}" placeholder="North" maxlength="20"></label>
        <label class="field wide">Address<input type="text" name="address" value="${c.address || ''}"></label>
        <label class="field">Time zone<select name="timezone">${options(zones.map((z) => ({ value: z, label: z.replace('America/', '').replace(/_/g, ' ') })), c.timezone || 'America/Chicago')}</select></label>
        <label class="field">Colour<input type="color" name="color" value="${c.color || '#2f7d4f'}" style="height:38px;width:100%"></label>
        <label class="field wide">Take attendance opens with<select name="attendance_mode">${options([{ value: 'both', label: 'Names and headcount' }, { value: 'names', label: 'Names only (roll call)' }, { value: 'headcount', label: 'Headcount first' }], c.attendance_mode || 'both')}</select>
          <span class="muted small">What the Take attendance screen on a phone shows first at this campus.</span></label>
        ${c.id ? html`<label class="check wide"><input type="checkbox" name="active" ${c.active ? 'checked' : ''}> Open (uncheck to hide a campus that has closed)</label>` : ''}</div>`,
      onSubmit: (f) => (c.id ? patch(`/campuses/${c.id}`, formData(f)) : post('/campuses', formData(f))),
    });
    if (ok) { await refreshCampuses(); location.reload(); }
  };
  panel.onclick = (e) => {
    if (e.target.closest('[data-add]')) return edit();
    const tr = e.target.closest('tr[data-id]');
    if (tr && tr.dataset.id) edit(state.campuses.find((c) => c.id === Number(tr.dataset.id))); // other campuses aren't editable for a campus admin
  };
}

// ---------------------------------------------------------------- kids' rooms
const AGES = [0, 6, 12, 18, 24, 36, 48, 60, 72, 84, 96, 108, 120, 132, 144, 156, 168, 180].map((m) => ({ value: m, label: m < 24 ? `${m} months` : `${m / 12} years` }));
const GRADES = [-1, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map((g) => ({ value: g, label: gradeLabel(g) }));

async function rooms(panel) {
  const list = await get('/rooms');
  // A campus admin sees and adds rooms for their own campuses only (the server checks the same).
  const mine = state.campuses.filter((c) => !limitedAdmin() || state.me.campusIds.includes(c.id));
  const describe = (r) => [
    r.min_grade != null ? `${gradeLabel(r.min_grade)} – ${gradeLabel(r.max_grade)}` : '',
    r.min_age_months != null ? `ages ${AGES.find((a) => a.value === r.min_age_months)?.label ?? `${r.min_age_months} mo`} – ${AGES.find((a) => a.value === r.max_age_months)?.label ?? `${r.max_age_months} mo`}` : '',
  ].filter(Boolean).join(', or ');
  mount(panel, html`<div class="card">
    <div class="card-head"><h2>Kids’ rooms</h2><button class="btn primary" data-add>${icon('plus')} Add room</button></div>
    <p class="muted small">At check-in, school-age kids go to the room for their grade; younger kids go by age. Rooms are checked top to bottom.</p>
    ${mine.map((c) => html`<h3 style="margin-top:14px">${c.name}</h3>${list.filter((r) => r.campus_id === c.id).length
      ? html`<table class="list"><tbody>${list.filter((r) => r.campus_id === c.id).map((r) => html`<tr class="click" data-id="${r.id}"><td><b>${r.name}</b></td><td class="muted small">${describe(r)}</td><td class="muted small">${r.capacity ? `Max ${r.capacity}` : ''}</td></tr>`)}</tbody></table>`
      : html`<p class="muted small">No rooms yet.</p>`}`)}
  </div>`);
  const edit = async (r = {}) => {
    const ok = await dialog({
      title: r.id ? r.name : 'New room',
      body: html`<div class="form">
        <label class="field">Campus<select name="campus_id" ${r.id ? 'disabled' : ''}>${options(mine.map((c) => ({ value: c.id, label: c.name })), r.campus_id ?? state.campusId)}</select></label>
        <label class="field">Room name<input type="text" name="name" value="${r.name || ''}" required placeholder="Nursery"></label>
        <label class="field">From age<select name="min_age_months">${options(AGES, r.min_age_months, { blank: '—' })}</select></label>
        <label class="field">Through age (months)<input type="number" name="max_age_months" value="${r.max_age_months ?? ''}" placeholder="e.g. 23 for under 2s"></label>
        <label class="field">From grade<select name="min_grade">${options(GRADES, r.min_grade, { blank: '—' })}</select></label>
        <label class="field">Through grade<select name="max_grade">${options(GRADES, r.max_grade, { blank: '—' })}</select></label>
        <label class="field">Capacity<input type="number" name="capacity" value="${r.capacity ?? ''}"></label>
        <label class="field">Order<input type="number" name="sort" value="${r.sort ?? 0}"></label>
        ${r.id ? html`<label class="check wide"><input type="checkbox" name="archived"> Remove this room</label>` : ''}</div>`,
      onSubmit: (f) => (r.id ? patch(`/rooms/${r.id}`, formData(f)) : post('/rooms', formData(f))),
    });
    if (ok) rooms(panel);
  };
  panel.onclick = (e) => {
    if (e.target.closest('[data-add]')) return edit();
    const tr = e.target.closest('tr[data-id]');
    if (tr) edit(list.find((r) => r.id === Number(tr.dataset.id)));
  };
}

// ---------------------------------------------------------------- profile fields
const TYPE_LABELS = { text: 'Short text', longtext: 'Paragraph', date: 'Date', yesno: 'Yes / no', choice: 'One choice (steps)', multi: 'Several choices', number: 'Number' };

async function profileFields(panel) {
  const fields = await get('/profile-fields?all=1');
  const sections = [...new Set(fields.map((f) => f.section))];
  mount(panel, html`<div class="card" style="max-width:900px">
    <div class="card-head"><h2>Profile fields</h2><button class="btn primary" data-add>${icon('plus')} Add field</button></div>
    <p class="muted small">Things you track for each person: milestones, classes, leadership steps and anything else.
      They show on each profile, grouped by section, and you can filter People by them. Drag to reorder.</p>
    ${sections.map((sec) => html`<h3 style="margin-top:16px">${sec}</h3>
      <div data-sortable>${fields.filter((f) => f.section === sec).map((f) => html`<div class="field-row ${f.archived ? 'archived' : ''}" draggable="true" data-id="${f.id}">
        <span class="grip">${icon('grip')}</span>
        <span><b>${f.label}</b> <span class="muted small">${TYPE_LABELS[f.type]}${f.visibility === 'staff' ? ' · staff only' : ''}${f.archived ? ' · hidden' : ''}</span>
          ${f.options.length ? html`<div class="small muted">${f.options.join(' · ')}</div>` : ''}</span>
        <button class="btn small" data-edit="${f.id}">${icon('edit')} Edit</button></div>`)}</div>`)}
    ${!fields.length ? html`<div class="empty">No fields yet.</div>` : ''}
  </div>`);

  const edit = async (f = { type: 'text', section: sections[0] || 'Spiritual journey', options: [], visibility: 'leader' }) => {
    let opts = [...f.options];
    const ok = await dialog({
      title: f.id ? `Edit “${f.label}”` : 'New profile field', wide: true,
      body: html`<div class="form">
        <label class="field">Name<input type="text" name="label" value="${f.label || ''}" required placeholder="Date of baptism"></label>
        <label class="field">Section<input type="text" name="section" value="${f.section}" list="sections" required>
          <datalist id="sections">${sections.map((x) => html`<option value="${x}">`)}</datalist></label>
        <label class="field">Kind of answer<select name="type">${options(Object.entries(TYPE_LABELS).map(([value, label]) => ({ value, label })), f.type)}</select></label>
        <label class="field">Who can see it<select name="visibility">${options([{ value: 'leader', label: 'Leaders and staff' }, { value: 'staff', label: 'Staff only' }], f.visibility)}</select></label>
        <div class="field wide" data-opts-wrap><span>Choices <span class="muted small">(in order: for steps, list them first to last)</span></span><div data-opts></div></div>
        ${f.id ? html`<label class="check wide"><input type="checkbox" name="archived" ${f.archived ? 'checked' : ''}> Hide this field (answers are kept)</label>` : ''}
      </div>`,
      onOpen: (d) => {
        const sel = d.querySelector('[name=type]');
        const wrap = d.querySelector('[data-opts-wrap]');
        const sync = () => wrap.classList.toggle('hidden', !['choice', 'multi'].includes(sel.value));
        sel.onchange = sync;
        sync();
        chips(d.querySelector('[data-opts]'), opts, (list) => { opts = list; }, { placeholder: 'Add a choice', addLabel: 'Add' });
      },
      onSubmit: (form) => {
        const b = formData(form);
        const pending = form.querySelector('[data-new]')?.value.trim();
        if (pending && !opts.includes(pending)) opts.push(pending);
        const body = { ...b, options: ['choice', 'multi'].includes(b.type) ? opts : [] };
        return f.id ? patch(`/profile-fields/${f.id}`, body) : post('/profile-fields', body);
      },
    });
    if (ok) profileFields(panel);
  };

  let dragging = null;
  panel.ondragstart = (e) => { dragging = e.target.closest('.field-row'); };
  panel.ondragover = (e) => {
    e.preventDefault();
    const over = e.target.closest('.field-row');
    if (!dragging || !over || over === dragging || over.parentElement !== dragging.parentElement) return;
    over[e.clientY > over.getBoundingClientRect().top + over.offsetHeight / 2 ? 'after' : 'before'](dragging);
  };
  panel.ondragend = async () => {
    if (!dragging) return;
    dragging = null;
    try { await put('/profile-fields/order', { ids: [...panel.querySelectorAll('.field-row')].map((r) => Number(r.dataset.id)) }); } catch (e) { fail(e); }
  };
  panel.onclick = (e) => {
    if (e.target.closest('[data-add]')) return edit();
    const b = e.target.closest('[data-edit]');
    if (b) edit(fields.find((f) => f.id === Number(b.dataset.edit)));
  };
}

// ---------------------------------------------------------------- accounts
async function accounts(panel, q = '') {
  const [list, s, auth] = await Promise.all([get(`/users${q ? `?q=${encodeURIComponent(q)}` : ''}`), get('/settings'), fetch('/auth/options').then((r) => r.json()).catch(() => ({}))]);
  const users = list.users;
  const roleHelp = {
    volunteer: 'Their own schedule and the services they serve at',
    leader: 'Also people, teams, scheduling their teams, check-in',
    staff: 'Also edits people, services, rooms and all scheduling',
    admin: 'Everything, including settings and accounts',
  };
  const limited = limitedAdmin();
  const mine = state.me.campusIds || [];
  mount(panel, html`${list.mfa_key === false && !state.me.demo ? html`<div class="alert warn small" data-mfa-key>The authenticator app can’t be used for now: the server has no <code>MB_MFA_KEY</code> (or it’s too short). Emailed codes still work, and anyone already on the app is sent an emailed code instead. Add a long random value in Render → Environment to turn the app back on. Settings → Checks shows more.</div>` : ''}${html`<div class="card stack" style="max-width:820px" data-two-step-rule>
    <h2>Two-step sign-in</h2>
    <label class="check"><input type="checkbox" name="require_two_step" ${s.require_two_step ? 'checked' : ''}> Require two-step sign-in for admins and people with the Finance switch</label>
    <p class="muted small" style="margin:0">They sign in as usual, then type a code we email them or one from an authenticator app. While this is off, nobody is held up; anyone who sets it up from their menu is still asked for it. Before turning it on, make sure the admins can get email at the address on their account.${limited ? ' A campus-limited admin can turn this on but not off.' : ''}</p>
    <p class="small" style="margin:0" data-two-step-count aria-live="polite"></p>
  </div>`}${limited ? html`<div class="alert small" data-scope-note>${SCOPE_NOTE} You can manage accounts for your own campuses.</div>` : html`<form class="card stack" style="max-width:820px" data-signin>
    <h2>Who can sign in</h2>
    ${auth.email === false && !state.me.demo ? html`<div class="alert warn small">Email sign-in (codes and passwords) isn’t set up yet, so people can only use Google. Add <code>MB_SMTP_USER</code> and <code>MB_SMTP_PASS</code> in your host’s settings (see README → Email).</div>` : ''}
    <label class="field">On their own, with Google or their email<select name="sign_in_policy">${options([
      { value: 'anyone', label: 'Anyone: people in People, and new people (added to People)' },
      { value: 'directory', label: 'Only people whose email is in People, and church accounts' },
      { value: 'domain', label: 'Church Google accounts only' },
      { value: 'invited', label: 'Only accounts an admin adds below' },
    ], s.sign_in_policy)}</select>
      <span class="muted small">Everyone starts as a volunteer: their own schedule and the services they serve at. With “Anyone”, people new to the church can create an account in the app and are added to People for you to welcome.</span></label>
    <label class="field">Church Google domain<input type="text" name="workspace_domain" value="${s.workspace_domain}" placeholder="mbclife.church">
      <span class="muted small">Used by the “church accounts” options.</span></label>
    <h2 style="margin-top:8px">Who can make changes</h2>
    <label class="field">Edit orders of service<select name="plan_edit_role">${options([
      { value: 'leader', label: 'Leaders, staff and admins' },
      { value: 'staff', label: 'Staff and admins' },
      { value: 'admin', label: 'Admins only' },
    ], s.plan_edit_role)}</select></label>
    <label class="field">Schedule volunteers<select name="schedule_role">${options([
      { value: 'team_leaders', label: 'Team leaders (their own teams), staff and admins' },
      { value: 'staff', label: 'Staff and admins' },
      { value: 'admin', label: 'Admins only' },
    ], s.schedule_role)}</select>
      <span class="muted small">Staff can also <b>Lock</b> a single service so only admins can change it.</span></label>
    <div class="row end"><button class="btn primary">Save</button></div>
  </form>`}
  ${list.deletion_requests?.length ? html`<div class="card" style="margin-top:14px" data-deletion-requests>
    <h2>${list.deletion_requests.length === 1 ? 'One person has' : `${list.deletion_requests.length} people have`} asked to delete their account</h2>
    <p class="muted small">They were told the office would reply within a few days. <b>Delete account</b> removes only the sign-in (the account, its sessions, devices and notifications). <b>Their record in People stays</b>: family, giving statements, serving history and notes are not touched, and you can archive or edit the person by hand. <b>Cancel request</b> keeps the account.</p>
    ${list.deletion_requests.map((u) => html`<div class="row" style="flex-wrap:wrap;gap:8px;padding:8px 0;border-top:1px solid var(--line, rgba(128,128,128,.25))">
      <div style="flex:1;min-width:200px"><span style="overflow-wrap:anywhere">${u.email}</span> <span class="pill">${u.role}</span>
        <div class="small muted">${u.person_name ? html`<a href="#/people/${u.person_id}">${u.person_name}</a> in People · ` : 'Not linked to a person · '}Asked ${fmtUtcDate(u.requested_at)}</div></div>
      <div class="row" style="gap:6px;flex-wrap:wrap"><button class="btn small danger" data-deletion-approve="${u.id}">${icon('trash')} Delete account</button><button class="btn small" data-deletion-cancel="${u.id}">Cancel request</button></div></div>`)}
  </div>` : ''}
  ${list.duplicate_links?.length ? html`<div class="card" style="margin-top:14px" data-duplicates>
    <h2>${list.duplicate_links.length === 1 ? 'One person has' : `${list.duplicate_links.length} people have`} more than one account</h2>
    <p class="muted small">Each person should have one account. Nothing has been changed. For each person below, decide which account should stay linked, then press <b>Find</b> next to the other one, open it and choose <b>Unlink</b>. Please don’t delete accounts to fix this. Once it’s sorted out, the hub enforces the rule by itself.</p>
    <div class="table-wrap"><table class="list"><thead><tr><th scope="col">Person</th><th scope="col">Accounts</th></tr></thead><tbody>
    ${list.duplicate_links.map((d) => html`<tr><td>${d.name || 'Person'} <span class="muted small">#${d.person_id}</span></td>
      <td>${d.accounts.map((a) => html`<div class="small">${a.email} <span class="pill">${a.role}</span>${a.active ? '' : html` <span class="pill bad">Disabled</span>`} <span class="muted">last sign-in ${a.last_login ? fmtUtcDate(a.last_login) : 'never'}</span> <button class="btn small ghost" data-find="${a.email}">Find</button></div>`)}</td></tr>`)}
    </tbody></table></div></div>` : ''}
  <div class="card" style="margin-top:14px">
    <div class="card-head"><h2>Accounts with more access</h2><button class="btn primary" data-add>${icon('plus')} Add account</button></div>
    <p class="muted small">Whoever the sign-in option above allows can sign in as a volunteer: no account needed. ${list.volunteers} volunteer accounts so far. A new account is never linked to a person automatically; you link it below. Add someone here to give them more access, even before their first sign-in, or search to find any account.</p>
    <form class="row" data-search style="margin-bottom:8px"><input type="search" aria-label="Search all accounts by name or email" name="q" value="${q}" placeholder="Search all accounts by name or email" style="flex:1"><button class="btn">Search</button>${q ? html`<button type="button" class="btn ghost" data-clear>Clear</button>` : ''}</form>
    <div class="table-wrap"><table class="list stack-sm"><thead><tr><th scope="col">Email</th><th scope="col">Person</th><th scope="col">Access</th><th scope="col">Campuses</th><th scope="col">Last sign-in</th></tr></thead><tbody>
    ${users.length ? '' : html`<tr><td colspan="5" class="muted">${q ? 'No accounts match.' : 'No one has more than volunteer access yet.'}</td></tr>`}
    ${users.map((u) => html`<tr class="click" data-id="${u.id}"><td>${u.email}${u.active ? '' : html` <span class="pill bad">Disabled</span>`}</td>
      <td>${u.first_name ? `${u.first_name} ${u.last_name}` : html`<span class="pill warn">Not linked</span>`}</td>
      <td><span class="pill">${u.role}</span>${u.finance ? html` <span class="pill info">Finance</span>` : ''}${u.announce ? html` <span class="pill info">Announcements</span>` : ''}${u.attendance ? html` <span class="pill info">Attendance</span>` : ''}${u.studies ? html` <span class="pill info">Bible studies</span>` : ''}${u.life_groups ? html` <span class="pill info">${groupWords().many} team</span>` : ''}${u.courses ? html` <span class="pill info">${course()} managers</span>` : ''}${u.app_editor ? html` <span class="pill info">Edit the app</span>` : ''}${u.site_editor ? html` <span class="pill info">Edit the website</span>` : ''}${u.calendar_editor ? html` <span class="pill info">Calendar editor</span>` : ''}${u.checkin && !['staff', 'admin'].includes(u.role) ? html` <span class="pill info">Check-in</span>` : ''}</td><td class="small muted">${u.campus_ids ? u.campus_ids.map(campusName).join(', ') : 'All'}</td>
      <td class="small muted">${u.last_login ? fmtUtcDate(u.last_login) : 'Never'}</td></tr>`)}
    </tbody></table></div></div>
  <div class="card" style="margin-top:14px" data-unlinked>
    <h2>Accounts not linked to a person</h2>
    <p class="muted small">These people can sign in, but their account isn’t connected to anyone in People. Until you link it, a plain volunteer account sees only what a visitor sees (public events, messages and service times), not rosters, people, groups or chat. Nothing is linked automatically. Where the email matches one person in People you’ll see them suggested, and you confirm; otherwise choose the right person for each one.</p>
    ${list.unlinked.length ? list.unlinked.map((u) => html`<div class="row" style="flex-wrap:wrap;gap:8px;padding:8px 0;border-top:1px solid var(--line, rgba(128,128,128,.25))">
      <div style="flex:1;min-width:200px"><span style="overflow-wrap:anywhere">${u.email}</span> <span class="pill">${u.role}</span>
        ${u.suggestion ? html`<div class="small muted">Same email as ${u.suggestion.name}${u.suggestion.campus_short ? ` (${u.suggestion.campus_short})` : ''}${u.suggestion.note ? `, ${u.suggestion.note}` : ''}</div>` : ''}
        <div class="small muted">${u.link_requested_at ? `Asked to be linked ${fmtUtcDate(u.link_requested_at)} · ` : ''}Last sign-in ${u.last_login ? fmtUtcDate(u.last_login) : 'never'}</div></div>
      <div class="row" style="gap:6px;flex-wrap:wrap">${u.suggestion && u.suggestion.note !== 'already has an account' ? html`<button class="btn small primary" data-link-suggested="${u.id}">Link to ${u.suggestion.name}</button>` : ''}<button class="btn small" data-link-account="${u.id}">Link to person…</button></div></div>`) : html`<p class="muted">Every account is linked to a person.</p>`}
  </div>
  ${list.shared_emails?.length ? html`<details class="card" style="margin-top:14px" data-shared-emails>
    <summary><b>People sharing an email</b> <span class="muted small">${list.shared_emails.length} ${list.shared_emails.length === 1 ? 'email' : 'emails'}</span></summary>
    <p class="muted small">An email that belongs to more than one person can’t be matched to an account automatically, and a sign-in could be linked to the wrong person. Open each person and give them their own email, or remove it. Nothing here changes by itself.</p>
    ${list.shared_emails.map((g) => html`<div style="padding:8px 0;border-top:1px solid var(--line, rgba(128,128,128,.25))"><div class="small" style="overflow-wrap:anywhere"><b>${g.email}</b></div>
      ${g.people.map((p) => html`<div class="small"><a href="#/people/${p.id}">${p.name}</a>${p.campus ? html` <span class="muted">· ${p.campus}</span>` : ''}</div>`)}</div>`)}
  </details>` : ''}`);
  const rule = panel.querySelector('[name=require_two_step]');
  if (rule) rule.onchange = async () => {
    const note = panel.querySelector('[data-two-step-count]');
    try {
      const r = await put('/two-step/rule', { on: rule.checked });
      note.textContent = rule.checked ? (r.missing ? `On. ${r.missing} of ${r.required} admins and Finance holders haven’t set it up yet; they’ll be asked at their next sign-in.` : 'On. Everyone who needs it has set it up.') : 'Off. Nobody is held up for a second step unless they set it up themselves.';
      toast(rule.checked ? 'Two-step sign-in is now required.' : 'Two-step sign-in is no longer required.', 'good');
    } catch (err) { rule.checked = !rule.checked; fail(err); }
  };
  const signin = panel.querySelector('[data-signin]');
  if (signin) signin.onsubmit = async (e) => {
    e.preventDefault();
    try { await save(formData(e.target)); } catch (err) { fail(err); }
  };
  const edit = async (u = { role: 'volunteer', active: 1, campus_ids: limited ? [...mine] : null }) => {
    let campusTouched = !u.id; // a limited admin sends the campus list only when it was changed
    // Admins who cover every campus always have Edit the website (shown ticked and greyed); a campus-limited admin needs the switch.
    const alwaysSite = u.role === 'admin' && !u.campus_ids;
    let personId = u.person_id ?? null;
    let personLabel = u.first_name ? `${u.first_name} ${u.last_name}` : '';
    const ok = await dialog({
      title: u.id ? u.email : 'Add account',
      body: html`<div class="stack">
        ${u.id ? '' : html`<label class="field">Email<input type="email" name="email" required></label>`}
        <label class="field">Access<select name="role">${options(Object.keys(roleHelp).filter((r) => !limited || r !== 'admin').map((r) => ({ value: r, label: `${r[0].toUpperCase()}${r.slice(1)} — ${roleHelp[r]}` })), u.role)}</select></label>
        <div class="field"><span>Campuses</span>
          <label class="check"><input type="checkbox" name="all" ${!u.campus_ids ? 'checked' : ''} ${limited ? 'disabled' : ''}> All campuses</label>
          ${state.campuses.map((c) => html`<label class="check"><input type="checkbox" data-campus="${c.id}" ${u.campus_ids?.includes(c.id) ? 'checked' : ''} ${limited && !mine.includes(c.id) ? 'disabled' : ''}> ${c.name}</label>`)}</div>
        ${limited ? html`<p class="muted small" style="margin:0">${SCOPE_NOTE}</p>` : ''}
        <label class="check"><input type="checkbox" name="finance" ${u.finance ? 'checked' : ''} ${limited ? 'disabled' : ''}> <span><b>Finance</b>: sees giving (who gave and how much), records gifts, sends statements. Separate from Access above: admins don’t see giving without it.</span></label>
        <label class="check"><input type="checkbox" name="announce" ${u.announce ? 'checked' : ''} ${limited ? 'disabled' : ''}> <span><b>Announcements</b>: sends notifications to the congregation from the hub (everyone, a campus or a team). Admins can always.</span></label>
        <label class="check"><input type="checkbox" name="app_editor" ${u.app_editor ? 'checked' : ''} ${limited ? 'disabled' : ''}> <span><b>Edit the app</b>: can open the App Builder and change what the church app shows: its tabs, home screen and pictures. Admins always can.</span></label>
        <label class="check"><input type="checkbox" name="site_editor" ${u.site_editor || alwaysSite ? 'checked' : ''} ${limited || alwaysSite ? 'disabled' : ''}> <span><b>Edit the website</b>: can open the Website page and build and publish the church’s public website. Admins who cover every campus always can; a campus-limited admin needs this switch.</span></label>
        <label class="check"><input type="checkbox" name="calendar_editor" ${u.calendar_editor ? 'checked' : ''} ${limited ? 'disabled' : ''}> <span><b>Calendar editor</b>: adds, changes and cancels events on the church calendar, and sets up the calendars. Everyone else can only suggest an event for an editor to approve. Admins always can.</span></label>
        <label class="check"><input type="checkbox" name="attendance" ${u.attendance ? 'checked' : ''}> <span><b>Attendance</b>: can take attendance (roll call, families, new guests, headcounts) at the campuses ticked above, and nothing else. Leaders and above already can. Needs a campus ticked.</span></label>
        <label class="check"><input type="checkbox" name="studies" ${u.studies ? 'checked' : ''} ${limited ? 'disabled' : ''}> <span><b>Bible studies coordinator</b>: sees every Bible study, who is waiting for a teacher and the approved materials, and matches people with teachers. Gets a notice when someone asks for a study. Staff and admins already can.</span></label>
        <label class="check"><input type="checkbox" name="life_groups" ${u.life_groups ? 'checked' : ''}> <span><b>${groupWords().many} team</b>: sees all ${groupWords().many.toLowerCase()} at the campuses ticked above, makes and edits them, sets leaders, adds and removes members, and sees members’ phone numbers and emails. Nothing else: no teams, no People, no notes or medical details. Needs a campus ticked.</span></label>
        <label class="check"><input type="checkbox" name="courses" ${u.courses ? 'checked' : ''}> <span><b>${course()} managers</b>: can create and edit ${coursesLc()} at the campuses ticked above, enrol people, name managers, take attendance and see progress and scores, and nothing else in the Hub. Staff and admins already can. Needs a campus ticked, or All campuses for ${coursesLc()} that belong to the whole church.</span></label>
        <label class="check"><input type="checkbox" name="checkin" ${u.checkin ? 'checked' : ''}> <span><b>Kids’ check-in</b>: a leader can open check-in and the family list (children’s allergies and medical notes) on this account. For children’s ministry people only. Staff, admins and paired check-in iPads always can.</span></label>
        <div class="row"><span>Person: <b data-person>${personLabel || 'not linked'}</b></span><button type="button" class="btn small" data-link>Link to person…</button>${personId ? html`<button type="button" class="btn small ghost" data-unlink>Unlink</button>` : ''}</div>
        ${u.id ? html`<label class="check"><input type="checkbox" name="active" ${u.active ? 'checked' : ''}> Can sign in</label>` : ''}
        ${u.id ? html`<p class="muted small" style="margin:0">${u.has_password ? 'Signs in with email and password (or Google).' : 'Hasn’t set a password; signs in with Google or an emailed code.'}</p>
          ${u.mfa_required || u.mfa_on ? html`<div class="stack" style="gap:6px" data-two-step><p class="muted small" style="margin:0"><b>Two-step sign-in:</b> ${u.mfa_on ? 'on.' : 'not set up yet. They’ll be asked at their next sign-in.'}</p>
            ${u.mfa_on && !limited ? html`<div><button type="button" class="btn small" data-mfa-reset>Reset two-step sign-in</button></div>` : ''}</div>` : ''}
          <div><button type="button" class="btn danger small" data-delete>${icon('trash')} Delete account</button></div>` : ''}
      </div>`,
      onOpen: (d, close) => {
        const site = d.querySelector('[name=site_editor]');
        const syncSite = () => {
          const always = d.querySelector('[name=role]').value === 'admin' && Boolean(d.querySelector('input[name=all]')?.checked);
          if (always) { site.checked = true; site.disabled = true; } else { site.checked = Boolean(u.site_editor); site.disabled = limited; }
        };
        d.querySelector('[name=role]').addEventListener('change', syncSite);
        d.querySelectorAll('input[name=all], [data-campus]').forEach((c) => c.addEventListener('change', syncSite));
        exclusiveCampusBoxes(d, () => { campusTouched = true; syncSite(); });
        syncSite();
        d.querySelector('[data-delete]')?.addEventListener('click', async () => {
          if (!(await confirm('Delete this account?', `${u.email} can’t sign in until they set up again (as a volunteer, if they’re in People). Their record in People, attendance and serving history stay.`))) return;
          try { await del(`/users/${u.id}`); toast('Account deleted.'); close('deleted'); } catch (err) { fail(err); }
        });
        d.querySelector('[data-mfa-reset]')?.addEventListener('click', async () => { if (await resetTwoStep(u.id, u.email)) close('reset'); });
        d.querySelector('[data-unlink]')?.addEventListener('click', (e) => {
          personId = null; d.querySelector('[data-person]').textContent = 'not linked'; e.target.remove();
        });
        d.querySelector('[data-link]').onclick = async () => {
          const p = await pickPerson('Link to which person?');
          if (p) { personId = p.id; d.querySelector('[data-person]').textContent = displayName(p); }
        };
      },
      onSubmit: (f) => {
        const b = formData(f);
        const body = { role: b.role, person_id: personId, finance: b.finance, announce: b.announce, app_editor: b.app_editor, site_editor: b.site_editor, calendar_editor: b.calendar_editor, studies: b.studies, life_groups: b.life_groups, courses: b.courses, attendance: b.attendance, checkin: b.checkin, campus_ids: b.all ? 'all' : [...f.querySelectorAll('[data-campus]:checked')].map((c) => Number(c.dataset.campus)) };
        if (limited) { delete body.finance; delete body.announce; delete body.app_editor; delete body.site_editor; delete body.calendar_editor; delete body.studies; if (!campusTouched) delete body.campus_ids; } // disabled for them; the server refuses changes
        if (u.id) body.active = b.active;
        else body.email = b.email;
        return u.id ? patch(`/users/${u.id}`, body) : post('/users', body);
      },
    });
    if (ok) accounts(panel, q);
  };
  panel.querySelector('[data-search]').onsubmit = (e) => { e.preventDefault(); accounts(panel, e.target.q.value.trim()); };
  panel.onclick = async (e) => {
    const delBtn = e.target.closest('[data-deletion-approve]');
    if (delBtn) {
      const u = list.deletion_requests.find((x) => x.id === Number(delBtn.dataset.deletionApprove));
      if (!(await confirm('Delete this account?', `${u.email} is removed and signed out everywhere. If they sign in again later, they get a new account that is waiting to be linked. This can’t be undone. Their record in People${u.person_name ? ` (${u.person_name})` : ''}, giving, attendance and serving history all stay. You can archive or edit the person there by hand.`))) return;
      try { await post(`/users/${u.id}/deletion-request/approve`); toast('Account deleted. Their record in People is unchanged.'); accounts(panel, q); } catch (err) { fail(err); }
      return;
    }
    const cancelBtn = e.target.closest('[data-deletion-cancel]');
    if (cancelBtn) {
      const u = list.deletion_requests.find((x) => x.id === Number(cancelBtn.dataset.deletionCancel));
      if (!(await confirm('Cancel this request?', `${u.email} keeps their account. They won’t be told automatically, so you may want to let them know.`, 'Cancel request', { danger: false }))) return;
      try { await post(`/users/${u.id}/deletion-request/cancel`); toast('Request cancelled.'); accounts(panel, q); } catch (err) { fail(err); }
      return;
    }
    const findBtn = e.target.closest('[data-find]');
    if (findBtn) return accounts(panel, findBtn.dataset.find);
    const linkBtn = e.target.closest('[data-link-account]');
    if (linkBtn) {
      const u = list.unlinked.find((x) => x.id === Number(linkBtn.dataset.linkAccount));
      const p = await pickPerson(`Link ${u.email} to which person?`);
      if (!p) return;
      if (!(await dialog({ title: `Link this account to ${displayName(p)}?`, body: html`<p>${u.email} will see ${displayName(p)}’s schedule, teams and chats. Only link it if you’re sure this account belongs to them.</p>`, submit: 'Link' }))) return;
      try { await patch(`/users/${u.id}`, { person_id: p.id }); toast('Account linked.'); accounts(panel, q); } catch (err) { fail(err); }
      return;
    }
    const suggBtn = e.target.closest('[data-link-suggested]');
    if (suggBtn) {
      const u = list.unlinked.find((x) => x.id === Number(suggBtn.dataset.linkSuggested));
      const sg = u.suggestion;
      if (!(await dialog({ title: `Link this account to ${sg.name}?`, body: html`<p>${u.email} will see ${sg.name}’s schedule, teams and chats. Only link it if you’re sure this account belongs to them.</p>`, submit: 'Link' }))) return;
      try { await patch(`/users/${u.id}`, { person_id: sg.person_id }); toast('Account linked.'); accounts(panel, q); } catch (err) { fail(err); }
      return;
    }
    if (e.target.closest('[data-clear]')) return accounts(panel);
    if (e.target.closest('[data-add]')) return edit();
    const tr = e.target.closest('tr[data-id]');
    if (tr) edit(users.find((u) => u.id === Number(tr.dataset.id)));
  };
}

// ---------------------------------------------------------------- import
const FIELD_LABELS = {
  external_id: 'Faith Teams person ID', first_name: 'First name', last_name: 'Last name', nickname: 'Goes by', email: 'Email', phone: 'Phone',
  birthdate: 'Birthdate', gender: 'Gender', grade: 'Grade', status: 'Membership status', household: 'Household / family', household_role: 'Family role',
  address: 'Street address', city: 'City', state: 'State', zip: 'ZIP', allergies: 'Allergies', campus: 'Campus',
};

async function importPeople(panel) {
  mount(panel, html`<div class="card" style="max-width:820px">
    <h2>Import people from Faith Teams (or any spreadsheet)</h2>
    <ol class="small" style="padding-left:18px">
      <li>In Faith Teams, export your people list as a CSV file. Include family/household, birthdates and allergies if you can.</li>
      <li>Choose the file below. We’ll match up the columns, and you can fix any we got wrong.</li>
      <li>Run a <b>test import</b> first: it shows what would happen without changing anything.</li>
    </ol>
    <p class="muted small">Importing the same file again updates people instead of duplicating them.</p>
    <input type="file" accept=".csv,text/csv" data-file aria-label="Choose a CSV file">
    <div data-step></div>
  </div>`);
  panel.querySelector('[data-file]').onchange = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const csv = await file.text();
    try {
      const pv = await post('/import/preview', csv);
      drawMapping(panel.querySelector('[data-step]'), csv, pv);
    } catch (err) { fail(err); }
  };
}

function drawMapping(box, csv, pv) {
  mount(box, html`<h3 style="margin-top:18px">${pv.count} rows found. Match the columns:</h3>
    <form class="form" data-map>${pv.fields.map((f) => html`<label class="field">${FIELD_LABELS[f] || pv.labels?.[f] || f}<select name="${f}">${options(pv.headers.map((h) => ({ value: h, label: h })), pv.mapping[f], { blank: '— skip —' })}</select></label>`)}
      ${state.campuses.length ? html`<label class="field">Campus for anyone without one<select name="__campus">${options(state.campuses.map((c) => ({ value: c.id, label: c.name })), state.campusId, { blank: '—' })}</select></label>` : ''}</form>
    <h3 style="margin-top:14px">First few rows</h3>
    <div class="table-wrap"><table class="list small"><thead><tr>${pv.headers.map((h) => html`<th scope="col">${h}</th>`)}</tr></thead>
      <tbody>${pv.sample.map((r) => html`<tr>${pv.headers.map((h) => html`<td>${r[h]}</td>`)}</tr>`)}</tbody></table></div>
    <div class="row end" style="margin-top:14px"><button class="btn" data-run="dry">Test import</button><button class="btn primary" data-run="real">Import</button></div>
    <div data-result style="margin-top:12px"></div>`);
  box.onclick = async (e) => {
    const b = e.target.closest('[data-run]');
    if (!b) return;
    const m = formData(box.querySelector('[data-map]'));
    const campus = m.__campus || null;
    delete m.__campus;
    Object.keys(m).forEach((k) => !m[k] && delete m[k]);
    b.disabled = true;
    try {
      const r = await post('/import/people', { csv, mapping: m, campus_id: campus, dry_run: b.dataset.run === 'dry' });
      mount(box.querySelector('[data-result]'), html`<div class="alert ${r.dry_run ? 'info' : ''}">
        <b>${r.dry_run ? 'Test only, nothing was saved.' : 'Import finished.'}</b>
        ${r.created} new people, ${r.updated} updated, ${r.households} new households.
        ${r.skipped.length ? html`<br>Skipped ${r.skipped.length}: ${r.skipped.slice(0, 10).map((s) => `row ${s.row} (${s.reason})`).join(', ')}${r.skipped.length > 10 ? '…' : ''}` : ''}
        ${!r.dry_run ? html`<br><a href="#/people">Go to People →</a>` : ''}</div>`);
    } catch (err) { fail(err); } finally { b.disabled = false; }
  };
}

// ---------------------------------------------------------------- checks
// Is this server set up safely for real use? Yes/no checks from the server; no secrets shown.
async function checks(panel) {
  if (state.me.demo) return mount(panel, notInDemo('Checks', 'These checks are about a real church’s live settings (payments, Google, email, backups), none of which are connected in the demo.'));
  const c = await get('/admin/production-checks');
  const empty = await get('/households/empty').catch(() => ({ count: 0, households: [] }));
  let reviewing = false;
  const pill = { ok: ['good', 'Yes'], warn: ['warn', 'Check'], bad: ['bad', 'No'], info: ['info', 'Info'] };
  const draw = () => {
    mount(panel, html`<div class="card stack" style="max-width:820px">
    <h2 style="margin:0">Checks</h2>
    <p class="muted small" style="margin:0">${c.hosted ? 'This server is hosted, so these are the settings for real use.' : 'This isn’t the hosted server, so some checks are for information only.'} Settings marked “No” must be fixed before staff use the hub.</p>
    ${c.ready ? html`<div class="alert good small">Nothing here blocks real use.</div>` : html`<div class="alert bad small">Some checks say “No”. Fix those first.</div>`}
    <table class="list stack-sm"><tbody>${c.checks.map((x) => html`<tr>
      <td style="width:5.5em"><span class="pill ${pill[x.status][0]}">${pill[x.status][1]}</span></td>
      <td><b>${x.label}</b><div class="muted small">${x.detail}</div></td></tr>`)}
      <tr>
      <td style="width:5.5em"><span class="pill ${empty.count ? 'info' : 'good'}">${empty.count ? 'Tidy up' : 'Yes'}</span></td>
      <td><b>Empty families: ${empty.count}</b>
        <div class="muted small">${empty.count ? 'Families with no one in them, left over from moving people between families. Nothing is removed until you review the list and confirm.' : 'No empty families to tidy up.'}</div>
        ${empty.count ? html`<button class="btn small" type="button" data-review>${reviewing ? 'Hide list' : 'Review'}</button>` : ''}</td></tr></tbody></table>
    ${reviewing && empty.count ? html`<div class="stack" data-empty>
      <h3 style="margin:0">Empty families</h3>
      <p class="muted small" style="margin:0">None of these has anyone in it (not even archived people), nor pickup people or notes.${empty.count > empty.households.length ? ` Showing the first ${empty.households.length}; remove these and review again for the rest.` : ''}</p>
      <div style="overflow-x:auto"><table class="list"><thead><tr><th scope="col">Family</th><th scope="col">Campus</th><th scope="col">Created</th><th scope="col">Last updated</th></tr></thead>
        <tbody>${empty.households.map((h) => html`<tr><td>${h.name}</td><td>${h.campus || 'No campus'}</td><td>${fmtUtcDate(h.created_at)}</td><td>${fmtUtcDate(h.updated_at)}</td></tr>`)}</tbody></table></div>
      <div><button class="btn danger" type="button" data-remove>Remove ${empty.households.length} empty ${empty.households.length === 1 ? 'family' : 'families'}</button></div>
    </div>` : ''}
  </div>`);
    const review = panel.querySelector('[data-review]');
    if (review) review.onclick = () => { reviewing = !reviewing; draw(); };
    const rm = panel.querySelector('[data-remove]');
    if (rm) rm.onclick = async () => {
      const n = empty.households.length;
      if (!(await confirm(`Remove ${n} empty ${n === 1 ? 'family' : 'families'}?`, `This permanently removes ${n === 1 ? 'this family' : `these ${n} families`}. No one is in ${n === 1 ? 'it' : 'them'}, so no people or history are lost. Any family that has gained a member since this list was shown is skipped.`, `Remove ${n}`))) return;
      try {
        const r = await post('/households/empty/remove', { ids: empty.households.map((h) => h.id) });
        toast(`Removed ${r.removed} empty ${r.removed === 1 ? 'family' : 'families'}.${r.skipped ? ` Skipped ${r.skipped} that are no longer empty.` : ''}`, 'good');
        const next = await get('/households/empty');
        empty.count = next.count; empty.households = next.households; reviewing = false;
        draw();
      } catch (err) { fail(err); }
    };
  };
  draw();
}

// After the icon changes, the sidebar corner shows the new one straight away.
async function refreshLogo() {
  const fresh = await get('/settings');
  Object.assign(state.settings, { custom_app_icon: fresh.custom_app_icon, app_icon_version: fresh.app_icon_version });
  drawBrandMark();
}
