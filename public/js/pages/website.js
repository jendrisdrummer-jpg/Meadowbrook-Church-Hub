// Website: where the church's public site will be built. This first step is the page and its switch
// only: it confirms access with the server and says plainly that the editor isn't here yet.
import { get, html, mount, icon, fail } from '../lib.js';
import { setTitle } from '../app.js';

export default async function website(el) {
  setTitle('Website');
  try {
    await get('/site/status');
  } catch (e) {
    fail(e);
    return;
  }
  mount(el, html`<div class="card stack" style="max-width:640px;margin:24px auto;text-align:center">
    <div aria-hidden="true">${icon('globe')}</div>
    <h2 style="margin:0">Your website is on its way</h2>
    <p class="muted" style="margin:0">You can see this page because you have the Edit the website switch. The page editor is still being built.
      When it’s ready, you’ll build the church’s public website here, from what the Hub already knows. Nothing will go public until you press Publish.</p>
  </div>`);
}
