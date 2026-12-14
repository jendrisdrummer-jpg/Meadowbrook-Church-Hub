// Two-step sign-in, the parts that live inside the Hub: an admin resetting someone's two-step, and a person
// changing how they get their code. The sign-in screens themselves are in login.html.
import { html, post, confirm, dialog, toast } from './lib.js';

// An admin resets another person's two-step (lost phone, no backup codes). They set it up again at their next sign-in.
// Resolves true when it was reset.
export async function resetTwoStep(userId, email) {
  const ok = await confirm('Reset two-step sign-in?',
    `${email} will be asked to set up two-step sign-in again the next time they open the Hub or the app, and any backup codes they have stop working. Only do this if you are sure it is really them asking.`, 'Reset it');
  if (!ok) return false;
  try {
    await post(`/users/${userId}/mfa-reset`);
    toast('Two-step sign-in was reset. They’ll set it up again when they next sign in.', 'good');
    return true;
  } catch (e) {
    toast(e.message || 'That didn’t work. Please try again.', 'bad');
    return false;
  }
}

// The account-menu item: "Change how I get my code" when two-step is on, "Set up two-step sign-in" when it isn't yet.
export const twoStepLabel = (mfa) => (mfa?.enrolled ? 'Change how I get my code' : 'Set up two-step sign-in');
const backTo = () => encodeURIComponent(location.pathname + location.search + location.hash);

// Not set up yet: the sign-in screen walks them through choosing a method. Set up already: they first prove it's them with the current
// second step (an emailed code, an app code or a backup code), then two-step is cleared and setup starts again so they can pick again.
// A new phone is the same thing: choose the authenticator app again.
export async function openTwoStep(mfa) {
  if (!mfa?.enrolled) { location.href = `/login?mfa=1&next=${backTo()}`; return; }
  const email = mfa.method === 'email';
  const done = await dialog({
    title: 'Change how I get my code',
    submit: 'Continue',
    body: html`<div class="stack">
      <p style="margin:0">You can switch between an emailed code and an authenticator app, or move the app to a new phone. First, show it’s you with a code${email ? ' we email you' : ' from your <b>current</b> authenticator app (or one of your backup codes)'}.</p>
      ${email ? html`<div><button type="button" class="btn" data-send-code>Email me a code</button> <span class="muted small" data-sent></span></div>` : html`<p class="muted small" style="margin:0">Already lost the old phone? Use a backup code, or ask another admin to reset it for you.</p>`}
      <label class="field">Code<input type="text" name="code" inputmode="text" autocomplete="one-time-code" maxlength="12" required></label>
    </div>`,
    onOpen: (d) => {
      d.querySelector('[data-send-code]')?.addEventListener('click', async () => {
        const note = d.querySelector('[data-sent]');
        try { await post('/auth/mfa/email/send'); note.textContent = 'Sent. Check your email.'; } catch (e) { note.textContent = e.message || 'We couldn’t send it. Please try again.'; }
      });
    },
    onSubmit: async (f) => {
      const res = await fetch('/auth/mfa/restart', { method: 'POST', headers: { 'content-type': 'application/json', 'x-mb': '1' }, body: JSON.stringify({ code: f.elements.code.value }) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'That didn’t work. Please try again.');
      return true;
    },
  });
  if (done) location.href = `/login?mfa=1&next=${backTo()}`;
}
