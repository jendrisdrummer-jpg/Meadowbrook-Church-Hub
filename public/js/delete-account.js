// "Delete my account" (Apple 5.1.1(v)): one explanation and one set of buttons, used by the member app's
// screen (More → Account) and the Hub's menu. Confirming sends a request to the office; nothing is deleted
// on the spot. The wording lives here so both places say the same thing.
import { get, post, del, html, mount, icon, toast, fail, dialog, fmtUtcDate } from './lib.js';

// What will happen, as a list. `info` is GET /me/deletion-request ({ church_name, contact, requested_at }).
export function deletionNotes(info) {
  const who = info.contact || `the ${info.church_name} office`;
  return html`<ul class="stack small" style="margin:0;padding-left:1.2em" data-delete-notes>
    <li><b>Your sign-in account will be deleted and you’ll be signed out.</b> If you sign in again later, a new, empty account is made. Your other devices are signed out as soon as you send the request, and notifications are turned off on all your devices.</li>
    <li><b>The church office will review your request,</b> usually within a few days. Until then you can still use the app on this device, and you can change your mind.</li>
    <li><b>Your church record is handled by the office.</b> That is your family details, any giving statements the church has to keep, and your serving history. The office may keep what the church needs, and can change or remove the rest if you ask.</li>
    <li><b>Questions?</b> Please contact ${who}.</li></ul>`;
}

// The part after the request is in: when, what happens next, and a way to take it back.
export const deletionSent = (info) => html`<div class="stack" data-delete-sent>
  <p style="margin:0"><b>Your request is in.</b> ${info.requested_at ? `You asked on ${fmtUtcDate(info.requested_at)}. ` : ''}The church office will review it, usually within a few days.</p>
  <p class="muted small" style="margin:0">Until then your account still works on this device. If you change your mind, you can cancel the request here. Notifications are turned off on all your devices, so you’ll want to turn them on again.</p></div>`;

// The member app's screen. `app.user` or `app.account` (a waiting account) is who is asking.
export async function deleteAccountPage(el, { app, setTitle, signInHref, onSignOut }) {
  setTitle('Delete my account');
  if (!app.user && !app.account) {
    return mount(el, html`<div class="card m-big-action">${icon('lock')}<h2 style="margin:0">Sign in first</h2><a class="btn primary" href="${signInHref('/delete-account')}">Sign in</a></div>`);
  }
  let info;
  try { info = await get('/me/deletion-request'); } catch (e) { return mount(el, html`<div class="alert bad">${e.message}</div>`); }
  const draw = () => mount(el, html`<div class="card stack" data-delete-card>
      <h2 style="margin:0" tabindex="-1">${info.requested_at ? 'Your request' : 'Delete my account?'}</h2>
      ${info.requested_at ? deletionSent(info) : html`<p style="margin:0">This asks ${info.church_name} to delete your account.</p>${deletionNotes(info)}`}
      ${info.requested_at
        ? html`<button class="btn" style="width:100%;min-height:48px;justify-content:center" data-withdraw>Cancel my request</button>`
        : html`<button class="btn danger" style="width:100%;min-height:48px;justify-content:center" data-send>${icon('trash')} Send my request</button>
          <a class="btn ghost" style="width:100%;min-height:48px;justify-content:center" href="#/more" data-go-back>Not now</a>`}
    </div>
    ${info.requested_at ? html`<div class="card"><div class="stack small"><span class="muted">Your church record stays with the office either way.</span>
      <button class="btn small ghost" data-signout>Sign out</button></div></div>` : ''}`);
  draw();
  el.onclick = async (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    try {
      if (b.matches('[data-send]')) {
        b.disabled = true;
        const r = await post('/me/deletion-request', {});
        info = { ...info, requested_at: r.requested_at };
        toast('Your request has been sent.', 'good');
        draw();
        el.querySelector('[data-delete-card] h2')?.focus?.();
      } else if (b.matches('[data-withdraw]')) {
        b.disabled = true;
        await del('/me/deletion-request');
        info = { ...info, requested_at: null };
        toast('Your request was cancelled.');
        draw();
      } else if (b.matches('[data-signout]')) onSignOut?.();
    } catch (err) { b.disabled = false; fail(err); }
  };
}

// The Hub's version, from the "My profile" menus: the same words in a dialog.
export async function openDeleteAccountDialog() {
  let info;
  try { info = await get('/me/deletion-request'); } catch (e) { return fail(e); }
  if (info.requested_at) {
    const cancelled = await dialog({
      title: 'Your deletion request', submit: 'Cancel my request', cancel: 'Close',
      body: deletionSent(info),
      onSubmit: () => del('/me/deletion-request'),
    });
    if (cancelled) toast('Your request was cancelled.');
    return;
  }
  const sent = await dialog({
    title: 'Delete my account?', submit: 'Send my request', cancel: 'Not now', danger: true,
    body: html`<div class="stack"><p style="margin:0">This asks ${info.church_name} to delete your account.</p>${deletionNotes(info)}</div>`,
    onSubmit: () => post('/me/deletion-request', {}),
  });
  if (sent) toast('Your request has been sent.', 'good');
}
