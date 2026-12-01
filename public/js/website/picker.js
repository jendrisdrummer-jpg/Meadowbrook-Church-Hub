// The photo chooser (R6): a dialog over the library, used by the Picture and Gallery blocks, section backgrounds and, from R7, the
// site's logo, favicon and share picture. It can add new photos on the spot. Resolves with the chosen photos (each as the server
// describes it) or null when the person closed it.
import { get, html, mount, icon, toast, fail, dialog, $, $$ } from '../lib.js';
import { uploadMany, ACCEPT } from './upload.js';
import { LIMIT, photoUrl, descriptionState, DESCRIPTION_WORDS } from './photos.js';
import { reportUpload, uploadButton, pillIcon } from './images.js';

export async function choosePhotos({ title = 'Choose a photo', multiple = false, max = 1, hint = '', submit } = {}) {
  let items;
  let count;
  try { const r = await get('/site/images'); items = r.items; count = r.count; } catch (e) { fail(e); return null; }
  const picked = []; // photo ids, in the order they were chosen
  let query = '';
  const kind = multiple ? 'checkbox' : 'radio';
  let host;
  const list = () => items.filter((a) => !query || `${a.title} ${a.description}`.toLowerCase().includes(query.toLowerCase()));
  const drawGrid = () => {
    const g = $('[data-pgrid]', host);
    const l = list();
    mount(g, !items.length ? html`<p class="muted im-none">No photos yet. Add some below, then choose one.</p>`
      : !l.length ? html`<p class="muted im-none">No photo matches that.</p>`
        : html`<fieldset class="im-pgfield"><legend>Photos</legend><ul class="im-pgrid" role="list">${l.map((a) => {
          const on = picked.includes(a.id);
          const s = descriptionState(a);
          return html`<li><label class="im-pick-card ${on ? 'on' : ''}"><input type="${kind}" name="photo" value="${a.id}" ${on ? 'checked' : ''}>
            <span class="im-thumb"><img src="${photoUrl(a, 800)}" alt="" loading="lazy" width="${a.width}" height="${a.height}"></span>
            <span class="im-name">${a.title}</span><span class="im-pill ${s} small">${pillIcon(s)}${DESCRIPTION_WORDS[s]}</span>
            ${on ? html`<span class="im-chosen" aria-hidden="true">${icon('check')} Chosen</span>` : ''}</label></li>`;
        })}</ul></fieldset>`);
    $('[data-count]', host).textContent = multiple ? `${picked.length} chosen${max > 1 ? ` (up to ${max})` : ''}` : '';
  };
  const result = await dialog({
    title, wide: true, submit: submit || (multiple ? 'Add photos' : 'Use this photo'),
    body: html`<div class="im-pick" data-pick>
      ${hint ? html`<p class="muted small" style="margin:0 0 8px">${hint}</p>` : ''}
      <div class="im-picktools"><label class="pg-search im-search">${icon('search')}<span class="sr-only">Search photos</span><input type="search" data-pq placeholder="Search photos" autocomplete="off" maxlength="80"></label>
        <span class="im-upslot" data-up></span><span class="muted small" data-count aria-live="polite"></span></div>
      <div data-pgrid class="im-pgwrap"></div>
    </div>`,
    onOpen: (d) => {
      host = $('[data-pick]', d);
      drawGrid();
      $('[data-pq]', d).addEventListener('input', (e) => { query = e.target.value; drawGrid(); });
      $('[data-pgrid]', d).addEventListener('change', (e) => {
        const id = Number(e.target.value);
        if (!multiple) { picked.splice(0, picked.length, id); } else if (e.target.checked) {
          if (picked.length >= max) { e.target.checked = false; toast(`You can choose up to ${max} here.`, 'bad'); return; }
          picked.push(id);
        } else picked.splice(picked.indexOf(id), 1);
        drawGrid();
        $(`input[value="${id}"]`, d)?.focus();
      });
      const slot = $('[data-up]', d);
      const full = count >= LIMIT;
      if (full) mount(slot, html`<span class="small im-full">Your photo library is full (${LIMIT} of ${LIMIT}). Delete photos you aren’t using on the Images screen.</span>`);
      else slot.append(uploadButton('Add new photos', async (files) => {
        const r = await uploadMany(files);
        reportUpload(r);
        try { const fresh = await get('/site/images'); items = fresh.items; count = fresh.count; } catch (e) { fail(e); }
        for (const a of r.added) { if (!multiple) picked.splice(0, picked.length, a.id); else if (picked.length < max) picked.push(a.id); }
        drawGrid();
      }, { cls: 'btn', multiple }));
    },
    onSubmit: () => {
      if (!picked.length) { toast('Choose a photo first.', 'bad'); return false; }
      return picked.map((id) => items.find((a) => a.id === id)).filter(Boolean);
    },
  });
  return Array.isArray(result) ? result : null;
}
