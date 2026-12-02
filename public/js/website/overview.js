// Website → Overview (R1): the church's own page drawn twice, laptop and phone, by the real renderer in the same
// sandboxed frame the editor uses (never clickable here), one button to edit it, and a card that says where the
// site stands. Publishing arrives in a later step, so the card says so plainly instead of offering a button.
import { get, post, html, mount, icon, toast, fail, fmtUtcDate } from '../lib.js';
import { THEME_SCREEN_ENABLED } from './space.js';

const LAPTOP = { w: 1280, h: 800 };
const PHONE = { w: 390, h: 780 };
const SHOW_WARNINGS = 5;
let picked = null; // the page chosen in the picker, kept while the person moves around the space

const previewUrl = (p) => `/site-preview${p.slug === '' ? '/' : `/${p.slug}`}?embed=1`;

// Draws a page at its real width inside a smaller box: the frame is scaled down to fit whatever room there is.
export function fit(el) {
  const boxes = [...el.querySelectorAll('[data-shot]')];
  // Both boxes get the same height (the larger scaled one); each frame is then taller than its page's first screen
  // by the right amount (height / scale), so the laptop simply shows a bit more of the page.
  const size = () => {
    const live = boxes.filter((b) => b.clientWidth > 0); // the laptop box is hidden on a phone
    const scales = live.map((b) => b.clientWidth / Number(b.dataset.w));
    const H = Math.max(0, ...live.map((b, i) => Number(b.dataset.h) * scales[i]));
    live.forEach((b, i) => {
      b.style.height = `${Math.round(H)}px`;
      const f = b.firstElementChild;
      f.style.height = `${Math.round(H / scales[i])}px`;
      f.style.transform = `scale(${scales[i]})`;
    });
  };
  size();
  if (typeof ResizeObserver === 'undefined') return;
  const ro = new ResizeObserver(() => { if (!el.isConnected) return ro.disconnect(); size(); });
  boxes.forEach((b) => ro.observe(b));
}

export default async function overview(el) {
  let o;
  try { o = await get('/site/overview'); } catch (e) { fail(e); return; }

  if (!o.pages.length) {
    mount(el, html`<div class="card stack" style="max-width:640px;margin:24px auto;text-align:center">
      <div aria-hidden="true">${icon('globe')}</div>
      <h2 style="margin:0">Start with some ready-made pages</h2>
      <p class="muted" style="margin:0">We’ll make a home page, plan your visit, times and locations, kids, about, contact, giving and more, with friendly wording you can change.
        Words in [square brackets] are for you to fill in. We never write what your church believes; that page waits for your words.</p>
      <div><button type="button" class="btn primary" data-starter>Create the starter pages</button></div>
    </div>`);
    el.querySelector('[data-starter]').onclick = async () => {
      try {
        const r = await post('/site/starter');
        toast(r.created.length ? `Made ${r.created.length} starter ${r.created.length === 1 ? 'page' : 'pages'}.` : 'Nothing new to make.');
        overview(el);
      } catch (e) { fail(e); }
    };
    return;
  }

  const home = o.pages.find((p) => p.slug === '') || o.pages[0];
  const page = o.pages.find((p) => p.id === picked) || home;
  // One line per page, so a page with many gaps doesn't fill the card.
  const byPage = [];
  for (const w of o.warnings) {
    let g = byPage.find((x) => x.id === w.id);
    if (!g) byPage.push(g = { id: w.id, title: w.title, items: [] });
    g.items.push(w.text);
  }
  const shown = byPage.slice(0, SHOW_WARNINGS);
  const count = o.pages.length;
  const foldMissing = page.slug === '' && o.plan_button_in_view === false;
  const pageWord = (n) => `${n} ${n === 1 ? 'page' : 'pages'}`;

  mount(el, html`<div class="site-ov">
    <div class="site-ov-head">
      <label class="field sched-pick"><span>Page</span><span class="pick"><select data-page>
        ${o.pages.map((p) => html`<option value="${p.id}" ${p.id === page.id ? 'selected' : ''}>${p.title}</option>`)}
      </select>${icon('down')}</span></label>
      <a class="btn primary se-edit-link" href="#/website/edit/${page.id}" data-edit>${icon('edit')} <span class="se-only-wide">Edit this page</span><span class="se-only-narrow">Edit text</span><span class="sr-only">: ${page.title}</span></a>
    </div>
    <div class="site-ov-grid">
      <div class="site-ov-main">
      <div class="site-shots">
        <!-- Never add allow-same-origin together with allow-scripts: the page could lift its own sandbox. -->
        <figure class="site-shot-fig laptop"><div class="site-shot" data-shot data-w="${LAPTOP.w}" data-h="${LAPTOP.h}">
          <iframe class="site-shot-frame" src="${previewUrl(page)}" sandbox="" inert tabindex="-1" loading="lazy" style="width:${LAPTOP.w}px;height:${LAPTOP.h}px" title="${page.title} on a laptop (a picture, not clickable)"></iframe></div>
          <figcaption class="small muted">On a laptop</figcaption></figure>
        <figure class="site-shot-fig mobile"><div class="site-shot mobile" data-shot data-w="${PHONE.w}" data-h="${PHONE.h}">
          <iframe class="site-shot-frame" src="${previewUrl(page)}" sandbox="" inert tabindex="-1" loading="lazy" style="width:${PHONE.w}px;height:${PHONE.h}px" title="${page.title} on a phone (a picture, not clickable)"></iframe></div>
          <figcaption class="small muted">On a phone</figcaption></figure>
      </div>
      <p class="site-ov-links small"><a href="#/website/pages">Add a page</a> <span aria-hidden="true">·</span> <a href="#/website/images">Upload photos</a> ${THEME_SCREEN_ENABLED ? html`<span aria-hidden="true">·</span> <a href="#/website/theme">Change the theme</a>` : ''}</p>
      </div>
      <aside class="card stack site-status" aria-labelledby="site-status-h">
        <h2 id="site-status-h" style="margin:0">Your site</h2>
        <div><span class="pill ${o.published_count ? 'good' : ''}">${o.published_count ? `Published: ${o.published_count} of ${pageWord(count)}` : 'Not published yet'}</span></div>
        <p class="muted small" style="margin:0">${o.published_count ? '' : 'Nothing is public yet. These pages can only be seen by people with the Edit the website switch. Publishing arrives in a later step.'}</p>
        <p class="small" style="margin:0">${pageWord(count)}${o.last_saved ? html`. Last saved ${fmtUtcDate(o.last_saved.at)}${o.last_saved.by ? ` by ${o.last_saved.by}` : ''}.` : '.'}</p>
        <div>
          <h3 class="site-status-sub">Before you publish</h3>
          ${shown.length ? html`<ul class="site-warn">${shown.map((w) => html`<li><span><b>${w.title}</b> · ${w.items.length === 1 ? w.items[0].replace(/^Section \d+: /, '') : `${w.items.length} things to finish`}</span> <a class="small" href="#/website/edit/${w.id}">Show me<span class="sr-only"> on ${w.title}</span></a></li>`)}</ul>
            ${byPage.length > shown.length ? html`<p class="muted small" style="margin:6px 0 0">And ${byPage.length - shown.length} more.</p>` : ''}`
            : html`<p class="muted small" style="margin:0">Nothing needs fixing.</p>`}
        </div>
      </aside>
    </div>
    ${foldMissing ? html`<p class="alert site-fold" role="note">${icon('alert')} <span>On a phone, guests should see a <b>Plan your visit</b> button without scrolling. It isn’t in the first section of your home page yet.</span></p>` : ''}
  </div>`);

  el.querySelector('[data-page]').onchange = (e) => { picked = Number(e.target.value); overview(el); };
  fit(el);
}
