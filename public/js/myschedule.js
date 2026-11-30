// The signed-in person's own schedule (accept/decline, dates away) and their notification
// settings. Shared by the dashboard's My schedule page and the member app's Serve tab.
import { get, post, patch, del, html, raw, mount, icon, fmtDate, fmtTime, dialog, formData, toast, toastAction, fail, today } from './lib.js';
import { isIOS, isMobile, isInstalled, inShell, pushSupported, canPromptInstall, promptInstall, currentSubscription, enablePush, disablePush } from './push.js';
import { courses } from './labels.js';
import { editRule, ruleText, setBy } from './serving-rule.js';

const ROLES = ['volunteer', 'leader', 'staff', 'admin'];

// The "Can’t make it?" question, shared by My schedule and Home. Resolves true once it's saved.
export function declineAssignment(id) {
  return dialog({
    title: 'Can’t make it?', submit: 'Let my leader know',
    body: html`<label class="field">Reason (optional)<input type="text" name="reason" placeholder="Out of town"><span class="muted small">Your team leader will see this.</span></label>`,
    onSubmit: (f) => patch(`/assignments/${id}`, { status: 'declined', reason: formData(f).reason }),
  });
}

// planHref(a): link to that service's order of service. decline: an assignment id to ask about
// straight away (from a notification's "Can't make it").
export async function drawSchedule(el, { planHref, decline: askDecline, notifyCard } = {}) {
  const d = await get('/my/schedule');
  if (!d.linked) {
    mount(el, html`<div class="alert info">Your account isn’t connected to your record in the church directory yet, so there’s no schedule to show. We’ve let the church office know; they’ll connect it, and your schedule will appear here.</div>`);
    post('/me/link-request', {}).catch(() => {});
    return;
  }
  const status = (a) => ({
    pending: html`<span class="pill warn">Please reply</span>`,
    accepted: html`<span class="pill good">${icon('check')} Accepted</span>`,
    declined: html`<span class="pill bad">Declined</span>`,
  })[a.status];

  // Requests still waiting for a reply come first; accepted (and declined) ones follow by date.
  const waiting = d.assignments.filter((a) => a.status === 'pending');
  const rest = d.assignments.filter((a) => a.status !== 'pending');
  const card = (a) => html`<div class="card" data-assignment="${a.id}" tabindex="-1">
        <div class="row"><span class="dot" style="background:${a.team_color}"></span><b>${fmtDate(a.starts_at, { weekday: 'long', month: 'long', day: 'numeric' })}</b><span class="spacer"></span>${status(a)}</div>
        <div style="margin-top:6px"><b>${a.position}</b> <span class="muted">· ${a.team}</span></div>
        <div class="muted small">${fmtTime(a.starts_at)} at ${a.campus}${a.title ? ` · ${a.title}` : ''}</div>
        ${a.decline_reason ? html`<div class="muted small">“${a.decline_reason}”</div>` : ''}
        ${a.outside_rule_text && a.status !== 'declined' ? html`<div class="small" style="margin-top:6px">${icon('info', 'ic small-ic')} ${a.outside_rule_text}</div>` : ''}
        <div class="row" style="margin-top:10px">
          ${a.status !== 'accepted' ? html`<button class="btn small primary" data-accept="${a.id}">Accept</button>` : ''}
          ${a.status !== 'declined' ? html`<button class="btn small" data-decline="${a.id}">Can’t make it</button>` : ''}
          <a class="btn small ghost" href="${planHref(a)}">Order of service</a>
        </div>
      </div>`;

  // A team is a quiet fold-out: "When I can serve" lives inside it, never on the main screen. A team that turned
  // self-service off still shows the pattern its leaders set, without a Change button.
  const mayEdit = (t) => t.members_set_rules || t.is_leader;
  const teamRow = (t) => (!mayEdit(t) && !t.rule?.restrictive
    ? html`<div class="row" style="padding:4px 0"><span class="dot" style="background:${t.color}"></span>${t.name}${t.position ? html`<span class="muted">· ${t.position}</span>` : ''}${t.is_leader ? html`<span class="pill info">Leader</span>` : ''}</div>`
    : html`<details class="team-detail" data-team-detail="${t.id}"><summary><span class="dot" style="background:${t.color}"></span>${t.name}${t.position ? html`<span class="muted">· ${t.position}</span>` : ''}${t.is_leader ? html`<span class="pill info">Leader</span>` : ''}</summary>
      <div class="rule-line small"><b>When I can serve:</b> <span class="${t.rule?.restrictive ? '' : 'muted'}">${ruleText(t.rule)}</span>
        ${t.rule?.note ? html`<span class="muted">“${t.rule.note}”</span>` : ''}
        ${setBy(t.rule) && !t.rule.updated_by_self ? html`<span class="muted">${setBy(t.rule)}</span>` : ''}
        ${mayEdit(t) ? html`<button type="button" class="btn small ghost" data-rule="${t.id}" aria-label="Change when I can serve with ${t.name}">Change</button>`
          : html`<span class="muted">Your team leaders set this.</span>`}</div></details>`);

  mount(el, html`<div class="grid two">
    <div class="stack">
      ${waiting.length ? html`<h2 data-please-reply>Please reply</h2>
        <p class="muted small" style="margin:-6px 0 0">${waiting.length === 1 ? 'Someone is waiting to hear if you can serve.' : 'Your team is waiting to hear if you can serve.'}</p>
        ${waiting.map(card)}` : ''}
      <h2>Coming up</h2>
      ${rest.length ? rest.map(card) : html`<div class="card empty">${waiting.length ? 'Nothing else yet. Once you reply, it shows up here.' : 'Nothing scheduled yet.'}</div>`}
    </div>
    <div class="stack">
      <div class="card"><div class="card-head"><h2>Dates I’m away</h2><button class="btn small" data-away>${icon('plus')} I’ll be away…</button></div>
        ${d.blockouts.length ? html`<table class="list away-list"><tbody>${d.blockouts.map((b) => html`<tr>
          <td>${fmtDate(b.start_date)}${b.end_date !== b.start_date ? ` – ${fmtDate(b.end_date)}` : ''}</td><td class="muted away-why">${b.reason}</td>
          <td style="text-align:right"><button class="icon-btn" data-remove-away="${b.id}" title="Remove" aria-label="Remove ${fmtDate(b.start_date)}">${icon('trash')}</button></td></tr>`)}</tbody></table>`
          : html`<p class="muted">Let your team leaders know when you’re out of town, and you won’t be scheduled.</p>`}
      </div>
      ${notifyCard ? html`<div class="card app-card notify-banner" data-app-card></div>` : ''}
      <div class="card"><h2>My teams</h2>
        ${d.teams.length ? d.teams.map((t) => teamRow(t)) : html`<p class="muted">You’re not on a team yet.</p>`}
      </div>
    </div>
  </div>`);

  if (notifyCard) drawNotifyCard(el.querySelector('[data-app-card]'), { ...notifyCard, compact: true }).catch(fail);

  // After a change the list is drawn again; keep keyboard and screen reader users where they were.
  const reload = async (focusSel) => {
    await drawSchedule(el, { planHref, notifyCard });
    el.querySelector(focusSel || '')?.focus({ preventScroll: true });
  };
  const decline = async (id) => {
    if (await declineAssignment(id)) reload(`[data-assignment="${id}"]`);
  };
  el.onclick = async (e) => {
    const t = e.target.closest('button');
    if (!t) return;
    try {
      if (t.dataset.accept) { await patch(`/assignments/${t.dataset.accept}`, { status: 'accepted' }); toast('Thanks for serving!'); reload(`[data-assignment="${t.dataset.accept}"]`); }
      if (t.dataset.decline) await decline(t.dataset.decline);
      if (t.dataset.removeAway) {
        const b = d.blockouts.find((x) => String(x.id) === t.dataset.removeAway);
        await del(`/blockouts/${t.dataset.removeAway}`);
        reload('[data-away]');
        if (b) toastAction('Date removed.', 'Undo', () => post('/blockouts', { start_date: b.start_date, end_date: b.end_date, reason: b.reason || '' }).then(() => reload('[data-away]')).catch(fail));
      }
      if (t.matches('[data-away]')) await away();
      if (t.dataset.rule) {
        const team = d.teams.find((x) => x.id === Number(t.dataset.rule));
        const others = d.teams.filter((x) => x.id !== team.id && mayEdit(x));
        if (await editRule({ personId: d.person_id, team, rule: team.rule, others })) reload(`[data-team-detail="${team.id}"] [data-rule]`);
      }
    } catch (err) { fail(err); }
  };
  const away = async () => {
    const ok = await dialog({
      title: 'I’ll be away', submit: 'Save',
      body: html`<div class="form"><label class="field">First day<input type="date" name="start_date" required min="${today()}"></label>
        <label class="field">Last day<input type="date" name="end_date"></label>
        <label class="field wide">Reason (optional)<input type="text" name="reason" placeholder="Vacation"><span class="muted small">Your team leader will see this.</span></label></div>`,
      onSubmit: (f) => post('/blockouts', formData(f)),
    });
    if (ok) reload('[data-away]');
  };

  if (askDecline && d.assignments.some((a) => a.id === Number(askDecline) && a.status !== 'declined')) decline(askDecline).catch(fail);
}


// Installing the app and turning notifications on for this phone or computer.
// ui: 'app' (member app) or 'hub' (dashboard). appLink: where the member app lives, shown in
// the dashboard instead of install steps.
export async function drawNotifyCard(box, { ui = 'hub', role = 'volunteer', appLink = '', compact = false, studies = false } = {}) {
  const [info, sub] = await Promise.all([get('/me/notify'), currentSubscription().catch(() => null)]);
  const installed = isInstalled();
  const perm = 'Notification' in window ? Notification.permission : 'unsupported';
  const on = Boolean(sub) && perm === 'granted';
  const share = html`<svg class="share-glyph" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 3v12M8 7l4-4 4 4"/><path d="M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7"/></svg>`;
  const labels = {
    announcement: 'Announcements from the church', media: 'When we go live, and new messages',
    scheduled: 'When I’m scheduled', reminder: 'Reminders before I serve',
    declined: 'When someone I scheduled or lead can’t make it', accepted: 'When someone I scheduled or lead accepts',
    connect: 'New connect cards from guests', form: 'New responses to my forms', chat: 'New chat messages', task: 'Tasks: given to me, due soon, comments', call: 'Calls and meetings in my chats', account: 'Account links and notes from members to the office', study: 'New Bible study requests', class: `${courses()}: finished, and make-ups ready`, email: 'Also send me emails',
  };
  const atLeast = (r) => ROLES.indexOf(role) >= ROLES.indexOf(r);
  const kinds = Object.keys(labels).filter((k) => (['declined', 'accepted'].includes(k) ? atLeast('leader') : ['connect', 'form', 'account'].includes(k) ? atLeast('staff') : k === 'study' ? (atLeast('staff') || studies) : true) || (k === 'accepted' ? info.prefs[k] : info.prefs[k] === false));

  let install = '';
  if (ui === 'hub' && appLink) {
    install = html`<p class="small" style="margin:0">Volunteers and members: get the church app at <a href="${appLink}">${appLink.replace(/^https?:\/\//, '')}</a>.</p>`;
  } else if (!installed && isIOS) {
    install = html`<p class="small" style="margin:0">Add this app to your home screen to get notifications on your iPhone:</p>
      <ol class="steps-inline small"><li>Open this page in <b>Safari</b>.</li><li>Tap the Share button ${share}.</li><li>Choose <b>Add to Home Screen</b>, then open the app from there.</li></ol>`;
  } else if (!installed && canPromptInstall()) {
    install = html`<p class="small" style="margin:0 0 8px">Put this app on your ${isMobile ? 'home screen' : 'computer'} for one-tap access.</p><button class="btn small" data-install>${icon('phone')} Install the app</button>`;
  } else if (!installed && isMobile) {
    install = html`<p class="small" style="margin:0">To install: open your browser’s menu (⋮) and choose <b>Install app</b> or <b>Add to Home screen</b>.</p>`;
  }

  let push;
  if (inShell) {
    push = html`<p class="small" style="margin:0">Notifications aren’t in the phone app yet. You’ll still get emails.</p>`;
  } else if (!pushSupported()) {
    push = html`<p class="muted small">${isIOS && !installed ? 'Notifications work once the app is on your home screen.' : 'This browser can’t show notifications. Your notices still appear under the bell.'}</p>`;
  } else if (perm === 'denied') {
    push = html`<p class="small">Notifications are blocked for this app. Allow them in your ${isMobile ? 'phone’s settings' : 'browser’s site settings'}, then come back here.</p>`;
  } else if (on) {
    push = html`<div class="row"><span class="pill good">${icon('check')} On for this device</span><button class="btn small ghost" data-test>Send a test</button><button class="btn small ghost" data-off>Turn off</button></div>`;
  } else {
    push = html`<button class="btn primary" data-on>${icon('bell')} Turn on notifications</button>
      <p class="muted small" style="margin:6px 0 0">Get a notice when you’re scheduled, and accept right from it.</p>`;
  }

  // Compact (My schedule in the dashboard): one line saying where things stand, options folded away.
  const again = () => drawNotifyCard(box, { ui, role, appLink, compact, studies });
  if (compact) {
    const state = !pushSupported() || perm === 'denied' ? push
      : on ? html`<div class="notify-line"><span><b>Notifications</b> are on for this device</span><span class="row"><button class="btn small ghost" data-test>Send a test</button><button class="btn small ghost" data-off>Turn off</button></span></div>`
      : html`<div class="notify-line"><span><b>Notifications</b> are off on this device. Get a notice when you’re scheduled.</span><button class="btn small primary" data-on>Turn on</button></div>`;
    mount(box, html`${state}
      <details class="notify-options"><summary class="small">Choose which notices you get (${kinds.length} option${kinds.length === 1 ? '' : 's'})</summary>
        ${kinds.map((k) => html`<label class="toggle-row small"><span>${labels[k]}</span><input type="checkbox" data-pref="${k}" ${info.prefs[k] ? raw('checked') : ''}></label>`)}
        ${install ? html`<div style="margin-top:10px">${install}</div>` : ''}
        ${info.devices.length > (on ? 1 : 0) ? html`<p class="muted small" style="margin:8px 0 0">Also on: ${info.devices.filter((x) => x.endpoint !== sub?.endpoint).map((x) => x.device || 'another device').join(', ')}</p>` : ''}</details>`);
  } else mount(box, html`<div class="card-head"><h2>${ui === 'app' ? 'Notifications' : 'App & notifications'}</h2></div>
    ${install ? html`<div style="margin-bottom:14px">${install}</div>` : ''}
    ${push}
    <details style="margin-top:10px" ${on ? '' : raw('open')}><summary class="small">Which notifications</summary>
      ${kinds.map((k) => html`<label class="toggle-row small"><span>${labels[k]}</span><input type="checkbox" data-pref="${k}" ${info.prefs[k] ? raw('checked') : ''}></label>`)}</details>
    ${info.devices.length > (on ? 1 : 0) ? html`<p class="muted small" style="margin:8px 0 0">Also on: ${info.devices.filter((x) => x.endpoint !== sub?.endpoint).map((x) => x.device || 'another device').join(', ')}</p>` : ''}`);

  box.onclick = async (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    try {
      if (b.matches('[data-install]')) await promptInstall();
      if (b.matches('[data-on]')) {
        const r = await enablePush(ui);
        if (r === 'on') { await post('/push/test'); toast('Notifications are on.'); }
        else if (r === 'denied') toast('Notifications weren’t allowed.', 'bad');
      }
      if (b.matches('[data-off]')) { await disablePush(); toast('Notifications are off for this device.'); }
      if (b.matches('[data-test]')) { await post('/push/test'); toast('Sent. It should arrive in a few seconds.'); }
      again();
    } catch (err) { fail(err); }
  };
  box.onchange = (e) => {
    const k = e.target.dataset.pref;
    if (k) patch('/me/notify', { [k]: e.target.checked }).catch(fail);
  };
}
