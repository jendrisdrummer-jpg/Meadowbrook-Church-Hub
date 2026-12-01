// Website → Settings (R7). General: site name, logo, favicon, announcement bar (with a live strip), contact, social and app
// links, the footer credit. SEO: title pattern, default description, share picture, a share preview and Google Business guidance.
// Each screen loads the settings, edits a copy and saves its own part with the version it started from (409 means someone
// else saved first). The server checks everything again; the pure checks are shared (site/site-settings.js).
import { get, put, html, mount, icon, toast, fail, $, $$ } from '../lib.js';
import { SITE_LIMITS, SOCIALS, APPS, DESC_GOOD, pageTitle, patternProblem, announcement, cleanSiteSettings } from '../site/site-settings.js';
import { photoUrl } from './photos.js';

const photoRow = (a, kind, label, help) => html`<div class="field st-photo"><span class="st-lab" id="st-${kind}-l">${label}</span>
  <div class="se-photo" role="group" aria-labelledby="st-${kind}-l">
    ${a ? html`<img class="se-thumb" src="${photoUrl(a, 800)}" alt="" width="64" height="64">` : html`<span class="se-thumb se-thumb-none" aria-hidden="true">${icon('image')}</span>`}
    <div class="se-photo-t"><b>${a ? a.title : 'None chosen'}</b><span class="small muted">${help}</span></div>
    <div class="se-photo-b"><button type="button" class="btn small" data-pick="${kind}">${a ? 'Change' : 'Choose a photo'}</button>${a ? html`<button type="button" class="btn small" data-clear="${kind}">Remove</button>` : ''}</div>
  </div></div>`;
const err = (e, k) => (e[k] ? html`<span class="st-err small" role="alert">${e[k]}</span>` : '');
const text = (name, label, v, { max, hint = '', type = 'text', e = {}, key = name, ph = '', mode = '' } = {}) => html`<label class="field">${label}
  <input type="${type}" name="${name}" maxlength="${max + 20}" value="${v ?? ''}" placeholder="${ph}" autocomplete="off" ${mode ? html`inputmode="${mode}" autocapitalize="none" spellcheck="false"` : ''} ${e[key] ? html`aria-invalid="true"` : ''}>
  ${hint ? html`<span class="muted small">${hint}</span>` : ''}${err(e, key)}</label>`;

export default async function siteSettings(el, tab = 'general') {
  let S;
  const load = async () => { S = await get('/site/settings'); };
  try { await load(); } catch (e) { fail(e); return; }
  const draft = { general: structuredClone(S.general), seo: structuredClone(S.seo) };
  const photos = { ...S.photos };
  let errors = {};
  let dirty = false;

  const draw = () => {
    mount(el, html`<form class="st" data-form novalidate>
      <nav class="seg st-tabs" aria-label="Settings"><a href="#/website/settings/general" class="${tab === 'general' ? 'on' : ''}" ${tab === 'general' ? html`aria-current="page"` : ''}>General</a><a href="#/website/settings/seo" class="${tab === 'seo' ? 'on' : ''}" ${tab === 'seo' ? html`aria-current="page"` : ''}>SEO</a></nav>
      ${tab === 'general' ? general() : seo()}
      <div class="st-foot"><p class="small muted" data-state role="status" aria-live="polite">${dirty ? 'You have changes that aren’t saved yet.' : ''}</p>
        <button type="submit" class="btn primary">Save</button></div>
    </form>`);
  };

  const general = () => {
    const g = draft.general;
    const a = g.announce;
    const ann = announcement({ announce: a });
    return html`
    <section class="card stack st-sec"><h2 class="st-h">Your site</h2>
      ${text('name', 'Site name', g.name, { max: SITE_LIMITS.name, ph: S.church, hint: 'Shown in the header and in search results. Leave it empty to use your church name from Settings.', e: errors })}
      ${photoRow(photos.logo, 'logo', 'Logo', 'Shown in the header. Without one, your site name is shown as words.')}
      ${photoRow(photos.favicon, 'favicon', 'Favicon', 'The tiny picture in the browser tab. Choose a square photo.')}${err(errors, 'favicon')}${err(errors, 'logo')}
    </section>
    <section class="card stack st-sec"><h2 class="st-h">Announcement bar</h2>
      <label class="toggle-row"><span><b>Show an announcement bar</b><span class="muted small st-block">A short message across the top of every page, like a time change or a special service.</span></span><input type="checkbox" class="switch" role="switch" name="ann_on" ${a.on ? 'checked' : ''}></label>
      <div class="st-ann-fields" ${a.on ? '' : 'hidden'}>
        <label class="field">Message<input type="text" name="ann_text" maxlength="${SITE_LIMITS.announce + 20}" value="${a.text}" autocomplete="off" aria-describedby="st-ann-count" ${errors.announce_text ? html`aria-invalid="true"` : ''}>
          <span class="muted small" id="st-ann-count" data-ann-count>${a.text.length} of ${SITE_LIMITS.announce}</span>${err(errors, 'announce_text')}</label>
        <label class="field">Link (optional)<input type="text" name="ann_link" value="${a.link}" autocomplete="off" autocapitalize="none" spellcheck="false" inputmode="url" ${errors.announce_link ? html`aria-invalid="true"` : ''}>
          <span class="muted small">A page on this site, like /plan-your-visit, or a full address starting with https://. A “Learn more” link is added after your message.</span>${err(errors, 'announce_link')}</label>
        <label class="check"><input type="checkbox" name="ann_x" ${a.dismissible ? 'checked' : ''}> <span>Guests can close it</span></label>
      </div>
      <div class="st-strip-wrap" data-strip-wrap ${a.on ? '' : 'hidden'}><span class="small muted">What guests will see</span>
        <div class="st-strip" data-strip role="note">${a.on ? (ann ? html`<span class="st-strip-t">${ann.text}${ann.link ? html` <span class="st-strip-link">Learn more</span>` : ''}</span>${ann.dismissible ? html`<span class="st-strip-x" aria-hidden="true">${icon('x')}</span>` : ''}` : html`<span class="st-strip-t st-strip-empty">Write a message to see it here.</span>`) : html`<span class="st-strip-t st-strip-empty">The bar is off.</span>`}</div></div>
    </section>
    <section class="card stack st-sec"><h2 class="st-h">Contact</h2>
      <p class="muted small" class="im-flat">Typed once; the footer and the Contact blocks use it.</p>
      ${text('phone', 'Phone', g.contact.phone, { max: SITE_LIMITS.phone, type: 'tel', mode: 'tel', e: errors })}
      ${text('email', 'Email', g.contact.email, { max: SITE_LIMITS.email, type: 'text', mode: 'email', e: errors })}
      ${text('hours', 'Office hours', g.contact.hours, { max: SITE_LIMITS.hours, ph: 'Tuesday to Friday, 9 to 4', e: errors })}
    </section>
    <section class="card stack st-sec"><h2 class="st-h">Social links</h2>
      <p class="muted small" class="im-flat">Full addresses starting with https://. Leave any you don’t use empty.</p>
      ${Object.entries(SOCIALS).map(([k, label]) => text(`social_${k}`, label, g.social[k], { max: SITE_LIMITS.url, mode: 'url', e: errors, key: `social_${k}` }))}
    </section>
    <section class="card stack st-sec"><h2 class="st-h">Your app</h2>
      <p class="muted small" class="im-flat">For the “Get the app” block. Plain buttons that go to these addresses.</p>
      ${Object.entries(APPS).map(([k, label]) => text(`apps_${k}`, label, g.apps[k], { max: SITE_LIMITS.url, mode: 'url', e: errors, key: `apps_${k}` }))}
    </section>
    <section class="card stack st-sec"><h2 class="st-h">Footer credit</h2>
      <label class="toggle-row"><span><b>Show “Powered by Steeple”</b><span class="muted small st-block">A small, quiet link in the footer. You can turn it off at no cost.</span></span><input type="checkbox" class="switch" role="switch" name="powered_by" ${g.powered_by ? 'checked' : ''}></label>
    </section>`;
  };

  const seo = () => {
    const s = draft.seo;
    const church = draft.general.name || S.church;
    const pat = patternProblem(s.title_pattern) ? S.default_pattern : s.title_pattern;
    const len = s.description.length;
    const state = len === 0 ? 'Empty. Search engines will pick their own words.' : len < DESC_GOOD.min ? 'A little short. Aim for about 120 to 160 characters.' : len > DESC_GOOD.max ? 'A little long. Search engines may cut it off after about 160.' : 'A good length.';
    const share = photos.share_image;
    return html`
    <section class="card stack st-sec"><h2 class="st-h">Page titles</h2>
      <label class="field">Title pattern<input type="text" name="title_pattern" maxlength="${SITE_LIMITS.pattern + 20}" value="${s.title_pattern}" autocomplete="off" autocapitalize="none" spellcheck="false" aria-describedby="st-pat-ex" ${errors.title_pattern ? html`aria-invalid="true"` : ''}>
        <span class="muted small">Use {page} for the page’s title and {church} for your site name. Your home page is shown as just the site name.</span>${err(errors, 'title_pattern')}</label>
      <p class="small st-ex" id="st-pat-ex" data-example>For example: <b>${pageTitle(pat, { page: 'Plan your visit', church })}</b> (the Plan your visit page) and <b>${pageTitle(pat, { page: 'Home', church, home: true })}</b> (the home page).</p>
    </section>
    <section class="card stack st-sec"><h2 class="st-h">Description</h2>
      <label class="field">Default description<textarea name="description" rows="3" maxlength="${SITE_LIMITS.description + 20}" aria-describedby="st-desc-n">${s.description}</textarea>
        <span class="muted small" id="st-desc-n" data-desc-n>${len} characters. ${state}</span>${err(errors, 'description')}</label>
      <p class="muted small" class="im-flat">Used when a page has no description of its own (set per page in the editor’s Page settings). Say who you are, where, and who is welcome.</p>
    </section>
    <section class="card stack st-sec"><h2 class="st-h">Share picture</h2>
      ${photoRow(share, 'share_image', 'Picture for shared links', 'Shown when someone shares a link in a message or on social media. A wide picture works best (about 1200 × 630).')}${err(errors, 'share_image')}
      <div class="st-share-wrap"><span class="small muted">How a shared link looks</span>
        <div class="st-share" data-share>${share ? html`<img src="${photoUrl(share, 800)}" alt="">` : html`<div class="st-share-none"><span>No picture. Links will show your name only.</span></div>`}
          <div class="st-share-t"><span class="small muted">your website address</span><b>${pageTitle(pat, { page: 'Home', church, home: true })}</b><span class="small">${s.description || 'Your description appears here.'}</span></div></div></div>
    </section>
    <section class="card stack st-sec"><h2 class="st-h">Search engines</h2>
      <label class="toggle-row"><span><b>Hide the whole site from search engines</b><span class="muted small st-block">Turn this on for a test site while you are building it, and off for the real one. It asks search engines not to list any page.</span></span><input type="checkbox" class="switch" role="switch" name="noindex" ${s.noindex ? 'checked' : ''}></label>
    </section>
    <section class="card stack st-sec"><h2 class="st-h">Google Business Profile</h2>
      <p class="muted small" class="im-flat">Guests often find a church on Google Maps before they find the website. A few things help.</p>
      <ul class="st-check"><li>Make one profile for each campus, not one for the whole church.</li><li>Use the same name, address, phone number and service times as this site.</li>
        <li>Link each profile to that campus’s page on this site (for example your Times and locations page).</li><li>Add a few photos of the building and the entrance so guests know where to go.</li>
        <li>When your times change, change them in both places.</li></ul>
    </section>`;
  };

  // Reads the form back into the draft (before any redraw, so nothing typed is lost).
  const read = () => {
    const f = $('[data-form]', el);
    if (!f) return;
    const v = (n) => f.elements[n]?.value ?? '';
    if (tab === 'general') {
      const g = draft.general;
      g.name = v('name'); g.announce.on = f.elements.ann_on.checked; g.announce.text = v('ann_text'); g.announce.link = v('ann_link'); g.announce.dismissible = f.elements.ann_x.checked;
      g.contact = { phone: v('phone'), email: v('email'), hours: v('hours') };
      for (const k of Object.keys(SOCIALS)) g.social[k] = v(`social_${k}`);
      for (const k of Object.keys(APPS)) g.apps[k] = v(`apps_${k}`);
      g.powered_by = f.elements.powered_by.checked;
    } else {
      const s = draft.seo;
      s.title_pattern = v('title_pattern'); s.description = v('description'); s.noindex = f.elements.noindex.checked;
    }
  };
  // A problem on a field that has a box goes to that box; one on a photo (logo, favicon, share picture) goes to its Change button.
  const focusFirstBad = () => {
    const bad = $('[aria-invalid="true"]', el);
    if (bad) { bad.focus(); return; }
    const k = ['logo', 'favicon', 'share_image'].find((x) => errors[x]);
    if (k) $(`[data-pick="${k}"]`, el)?.focus();
  };
  const redraw = (focus) => { draw(); if (focus) $(focus, el)?.focus(); };

  el.onclick = async (e) => {
    const pick = e.target.closest('[data-pick]');
    const clear = e.target.closest('[data-clear]');
    if (!pick && !clear) return;
    read();
    const kind = (pick || clear).dataset.pick || (pick || clear).dataset.clear;
    const which = kind === 'share_image' ? draft.seo : draft.general;
    if (clear) { which[kind] = ''; photos[kind] = null; dirty = true; redraw(`[data-pick="${kind}"]`); return; }
    const { choosePhotos } = await import('./picker.js');
    const got = await choosePhotos({ title: kind === 'logo' ? 'Choose your logo' : kind === 'favicon' ? 'Choose a favicon' : 'Choose a share picture', hint: kind === 'favicon' ? 'A square photo works best, because it is shown very small.' : '' });
    if (got) { which[kind] = got[0].name; photos[kind] = got[0]; dirty = true; }
    redraw(`[data-pick="${kind}"]`);
  };
  el.oninput = (e) => {
    dirty = true;
    $('[data-state]', el).textContent = 'You have changes that aren’t saved yet.';
    const n = e.target.name || '';
    if (/^ann_/.test(n)) { read(); const a = draft.general.announce; $('[data-ann-count]', el).textContent = `${a.text.length} of ${SITE_LIMITS.announce}`; if (n !== 'ann_on') drawStrip(); }
    if (n === 'description') { const l = e.target.value.length; $('[data-desc-n]', el).textContent = `${l} characters. ${l === 0 ? 'Empty. Search engines will pick their own words.' : l < DESC_GOOD.min ? 'A little short. Aim for about 120 to 160 characters.' : l > DESC_GOOD.max ? 'A little long. Search engines may cut it off after about 160.' : 'A good length.'}`; read(); $('[data-share] .st-share-t .small:last-child', el).textContent = e.target.value || 'Your description appears here.'; }
    if (n === 'title_pattern') { read(); const pat = patternProblem(draft.seo.title_pattern) ? S.default_pattern : draft.seo.title_pattern; const church = draft.general.name || S.church; $('[data-example]', el).innerHTML = ''; const p = $('[data-example]', el); p.append('For example: '); const b1 = document.createElement('b'); b1.textContent = pageTitle(pat, { page: 'Plan your visit', church }); p.append(b1, ' (the Plan your visit page) and '); const b2 = document.createElement('b'); b2.textContent = pageTitle(pat, { page: 'Home', church, home: true }); p.append(b2, ' (the home page).'); }
  };
  el.onchange = (e) => { if (e.target.name === 'ann_on') { read(); $('.st-ann-fields', el).hidden = !draft.general.announce.on; drawStrip(); } else if (e.target.name === 'ann_x') { read(); drawStrip(); } };
  function drawStrip() {
    $('[data-strip-wrap]', el).hidden = !draft.general.announce.on; // off: nothing to show, so no strip and no label
    const ann = announcement({ announce: draft.general.announce });
    const a = draft.general.announce;
    mount($('[data-strip]', el), a.on ? (ann ? html`<span class="st-strip-t">${ann.text}${ann.link ? html` <span class="st-strip-link">Learn more</span>` : ''}</span>${ann.dismissible ? html`<span class="st-strip-x" aria-hidden="true">${icon('x')}</span>` : ''}` : html`<span class="st-strip-t st-strip-empty">Write a message to see it here.</span>`) : html`<span class="st-strip-t st-strip-empty">The bar is off.</span>`);
  }

  el.onsubmit = async (e) => {
    e.preventDefault();
    read();
    const part = tab === 'general' ? { general: draft.general } : { seo: draft.seo };
    // Checked here first for a quick, specific answer; the server checks again.
    const check = cleanSiteSettings(part, { general: S.general, seo: S.seo }, (n) => (Object.values(photos).find((p) => p?.name === n) ? { width: 1, height: 1 } : null));
    errors = check.errors;
    if (Object.keys(errors).length) { draw(); focusFirstBad(); toast(Object.values(errors)[0], 'bad'); return; }
    const btn = $('button[type=submit]', el);
    btn.disabled = true;
    try {
      S = await put('/site/settings', { rev: S.rev, ...part });
      Object.assign(draft, { general: structuredClone(S.general), seo: structuredClone(S.seo) });
      Object.assign(photos, S.photos);
      dirty = false; errors = {};
      draw();
      toast('Saved.');
    } catch (x) {
      if (x.status === 409 && x.data?.general) {
        S = x.data; Object.assign(draft, { general: structuredClone(S.general), seo: structuredClone(S.seo) }); Object.assign(photos, S.photos); dirty = false; draw();
      } else if (x.data?.errors) { errors = x.data.errors; draw(); focusFirstBad(); }
      fail(x);
      btn.disabled = false;
    }
  };
  draw();
}
