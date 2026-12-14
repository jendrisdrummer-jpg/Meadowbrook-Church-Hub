// Two-step sign-in, the parts that live inside the Hub: an admin resetting someone's two-step, and a person
// moving to a new phone. The sign-in screens themselves are in login.html.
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

// "Use a new phone": the person types a current code (or a backup code), and two-step is cleared so they can set it up again.
// Setup then starts straight away on the sign-in screen.
export async function openNewPhoneDialog() {
  const done = await dialog({
    title: 'Use a new phone',
    submit: 'Set up again',
    body: html`<div class="stack">
      <p style="margin:0">This takes two-step sign-in off your old phone, then walks you through adding it to your new one. First, type a code from your <b>current</b> authenticator app (or one of your backup codes) to show it’s you.</p>
      <p class="muted small" style="margin:0">Already lost the old phone? Use a backup code, or ask another admin to reset it for you.</p>
      <label class="field">Code<input type="text" name="code" inputmode="text" autocomplete="one-time-code" maxlength="12" required></label>
    </div>`,
    onSubmit: async (f) => {
      const res = await fetch('/auth/mfa/restart', { method: 'POST', headers: { 'content-type': 'application/json', 'x-mb': '1' }, body: JSON.stringify({ code: f.elements.code.value }) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'That didn’t work. Please try again.');
      return true;
    },
  });
  if (done) location.href = `/login?mfa=1&next=${encodeURIComponent(location.pathname + location.search + location.hash)}`;
}
