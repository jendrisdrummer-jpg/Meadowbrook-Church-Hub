// Website → Images (R6): the church's photo library. A grid of photos with what each still needs ("Needs a description",
// "Used on 3 pages"), filters with counts, upload by button or drag (many at once, from the camera on a phone), and the photo
// drawer (the md-panel pattern): description (required unless the photo is only decoration), focus point, crop, replace
// the file, where it is used, delete. Everything the server accepts is checked again there; this file only draws and asks.
import { get, patch, del, html, mount, icon, confirm, toast, fail, trapTab, $, $$, debounce } from '../lib.js';
import { uploadMany, uploadPhoto, ACCEPT } from './upload.js';
import { LIMIT, photoUrl, fileSize, descriptionState, DESCRIPTION_WORDS, usedWords, sizeNote, whereUsed, meterWords, CROP_CHOICES, cropRatio } from './photos.js';

const FILTERS = [['all', 'All'], ['needs', 'Needs a description'], ['unused', 'Not used']];
export const pillIcon = (s) => icon(s === 'needs' ? 'alert' : s === 'ok' ? 'check' : 'eye');
const pill = (a) => {
  const s = descriptionState(a);
  return html`<span class="im-pill ${s}">${pillIcon(s)}${DESCRIPTION_WORDS[s]}</span>`;
};

// Shared with the picker: tells the person what an upload did, in plain words.
export function reportUpload({ added, failed }) {
  const needs = added.filter((a) => descriptionState(a) === 'needs').length;
  if (added.length) toast(`Added ${added.length} ${added.length === 1 ? 'photo' : 'photos'}.${needs ? ` ${needs === 1 ? 'It needs' : `${needs} need`} a description.` : ''}`);
  if (failed.length) {
    const shown = failed.slice(0, 3).map((f) => f.message).join(' ');
    toast(failed.length > 3 ? `${shown} (and ${failed.length - 3} more couldn’t be added.)` : shown, 'bad');
  }
}

// A Choose-photos button with a hidden file input; `onFiles(files)` runs with what was chosen.
export function uploadButton(label, onFiles, { cls = 'btn primary', multiple = true } = {}) {
  const b = document.createElement('span');
  b.className = 'im-upbtn';
  mount(b, html`<label class="${cls}">${icon('upload')} ${label}<input type="file" class="sr-only" accept="${ACCEPT}" ${multiple ? 'multiple' : ''} data-file></label>`);
  const input = $('[data-file]', b);
  input.addEventListener('change', () => { const files = [...input.files]; input.value = ''; if (files.length) onFiles(files); });
  return b;
}

export default async function images(el) {
  const S = { items: [], count: 0, needs: 0, unused: 0, filter: 'all', q: '', busy: null, loaded: false };
  async function load() {
    try {
      const r = await get('/site/images');
      Object.assign(S, { items: r.items, count: r.count, needs: r.needs_description, unused: r.unused, loaded: true });
    } catch (e) { fail(e); }
  }
  const visible = () => S.items.filter((a) => (S.filter === 'needs' ? descriptionState(a) === 'needs' : S.filter === 'unused' ? !a.used_on.length : true)
    && (!S.q || `${a.title} ${a.description}`.toLowerCase().includes(S.q.toLowerCase())));
  const counts = { all: () => S.count, needs: () => S.needs, unused: () => S.unused };

  mount(el, html`<div class="im">
    <div class="im-head">
      <div class="im-meter" data-meter></div>
      <div class="im-actions" data-actions></div>
    </div>
    <div class="im-tools"><div class="seg im-chips" role="group" aria-label="Show" data-chips></div>
      <label class="pg-search im-search">${icon('search')}<span class="sr-only">Search photos</span><input type="search" data-q placeholder="Search photos" autocomplete="off" maxlength="80"></label></div>
    <div class="im-drop" data-drop>
      <div class="im-grid-wrap" data-grid></div>
    </div>
    <p class="sr-only" role="status" aria-live="polite" data-status></p>
  </div>`);
  const say = (m) => { $('[data-status]', el).textContent = m; };

  function drawHead() {
    const full = S.count >= LIMIT;
    mount($('[data-meter]', el), html`<p class="im-count"><strong>${meterWords(S.count)}</strong></p>
      <div class="im-bar" role="presentation"><span class="${S.count >= LIMIT * 0.9 ? 'near' : ''}" data-fill></span></div>
      ${full ? html`<p class="small im-full">Your photo library is full. Delete photos you aren’t using (see “Not used”) to make room.</p>` : S.count >= LIMIT * 0.9 ? html`<p class="small muted">Nearly full. You can delete photos you aren’t using (see “Not used”).</p>` : html`<p class="small muted">Photos for your pages. Each is shrunk before it is kept, and the original stays on your device.</p>`}`);
    $('[data-fill]', el).style.width = `${Math.min(100, (S.count / LIMIT) * 100)}%`;
    const act = $('[data-actions]', el);
    mount(act, '');
    if (full) mount(act, html`<button type="button" class="btn primary" disabled>${icon('upload')} Add photos</button>`);
    else act.append(uploadButton('Add photos', addFiles));
  }
  function drawChips() {
    mount($('[data-chips]', el), html`${FILTERS.map(([k, label]) => html`<button type="button" data-filter="${k}" class="${S.filter === k ? 'on' : ''}" aria-pressed="${String(S.filter === k)}">${label} <span class="im-n">${counts[k]()}</span></button>`)}`);
  }
  function drawGrid() {
    const list = visible();
    const g = $('[data-grid]', el);
    if (!S.items.length) {
      mount(g, html`<div class="empty im-empty"><div aria-hidden="true">${icon('image')}</div><h2 class="im-flat">No photos yet</h2>
        <p class="muted im-flat">Add photos of your building, events and church family. On a phone you can take one with the camera. Each photo gets a short description so everyone can enjoy your site.</p></div>`);
      return;
    }
    if (!list.length) { mount(g, html`<p class="muted im-none">${S.filter === 'needs' ? 'Every photo has a description. Well done.' : S.filter === 'unused' ? 'Every photo is used on a page.' : 'No photo matches that.'}</p>`); return; }
    mount(g, html`<ul class="im-grid" role="list" aria-label="Photos">${list.map((a) => html`<li><button type="button" class="im-card" data-open="${a.id}" aria-label="${a.title}, ${DESCRIPTION_WORDS[descriptionState(a)]}, ${usedWords(a)}. Open its settings.">
      <span class="im-thumb"><img src="${photoUrl(a, 800)}" alt="" loading="lazy" width="${a.width}" height="${a.height}"></span>
      <span class="im-name">${a.title}</span><span class="im-meta small muted">${a.width} × ${a.height} · ${fileSize(a.bytes)}</span>
      <span class="im-badges">${pill(a)}<span class="im-used small ${a.used_on.length ? '' : 'muted'}">${usedWords(a)}</span></span></button></li>`)}</ul>`);
  }
  const drawAll = () => { drawHead(); drawChips(); drawGrid(); };

  async function addFiles(files) {
    if (S.busy) return;
    const room = LIMIT - S.count;
    if (files.length > room) { toast(room <= 0 ? 'Your photo library is full. Delete photos you aren’t using first.' : `There’s room for ${room} more ${room === 1 ? 'photo' : 'photos'}. Please choose fewer.`, 'bad'); return; }
    S.busy = true;
    const bar = $('[data-status]', el);
    const r = await uploadMany(files, { onProgress: (i, n) => { bar.textContent = `Adding photo ${i} of ${n}…`; $('[data-actions]', el).querySelector('label,button')?.setAttribute('aria-busy', 'true'); } });
    S.busy = null;
    bar.textContent = '';
    reportUpload(r);
    await load();
    if (r.added.some((a) => descriptionState(a) === 'needs')) S.filter = 'needs';
    drawAll();
    // One photo added: open it straight away, so its description is the next thing.
    if (r.added.length === 1) openDrawer(r.added[0].id);
  }

  el.addEventListener('click', (e) => {
    const f = e.target.closest('[data-filter]');
    if (f) { S.filter = f.dataset.filter; drawChips(); $(`[data-filter="${S.filter}"]`, el)?.focus(); drawGrid(); say(`Showing ${visible().length} ${visible().length === 1 ? 'photo' : 'photos'}.`); return; }
    const o = e.target.closest('[data-open]');
    if (o) openDrawer(Number(o.dataset.open));
  });
  $('[data-q]', el).addEventListener('input', debounce((e) => { S.q = e.target.value; drawGrid(); }, 150));
  // Dropping files anywhere on the grid.
  const drop = $('[data-drop]', el);
  drop.addEventListener('dragover', (e) => { if (e.dataTransfer?.types?.includes('Files')) { e.preventDefault(); drop.classList.add('over'); } });
  drop.addEventListener('dragleave', (e) => { if (!drop.contains(e.relatedTarget)) drop.classList.remove('over'); });
  drop.addEventListener('drop', (e) => { e.preventDefault(); drop.classList.remove('over'); const files = [...(e.dataTransfer?.files || [])]; if (files.length) addFiles(files); });

  async function openDrawer(id) {
    const before = visible().map((a) => a.id);
    const saved = await openPhoto(id);
    if (saved) { await load(); drawAll(); }
    if (saved === 'deleted') {
      // The photo is gone: focus goes to the next card (or the one before it), and to Add photos when none is left.
      const now = visible().map((a) => a.id);
      const i = before.indexOf(id);
      const next = [...before.slice(i + 1), ...before.slice(0, i).reverse()].find((x) => now.includes(x));
      if (next != null) $(`[data-open="${next}"]`, el)?.focus();
      else $('[data-actions] [data-file], [data-actions] button', el)?.focus();
      return;
    }
    $(`[data-open="${id}"]`, el)?.focus();
  }
  await load();
  drawAll();
}

// ---------------------------------------------------------------- the photo drawer
// Resolves with true when something changed (saved, replaced or deleted), otherwise false.
export function openPhoto(id) {
  return new Promise(async (resolve) => {
    let a;
    try { a = await get(`/site/images/${id}`); } catch (e) { fail(e); resolve(false); return; }
    const d = document.createElement('dialog');
    d.className = 'md-panel im-drawer';
    d.setAttribute('aria-labelledby', 'im-d-title');
    const crops = Object.entries(CROP_CHOICES);
    mount(d, html`<form data-form novalidate>
      <div class="md-panel-head"><h2 id="im-d-title">Photo settings</h2><button type="button" class="icon-btn" data-cancel aria-label="Close">${icon('x')}</button></div>
      <div class="md-panel-body">
        <div class="im-prev" data-prev><div class="im-crop" data-crop><img src="${photoUrl(a, 1920)}" alt="" data-img><span class="im-dot" data-dot aria-hidden="true"></span></div></div>
        <p class="muted small im-flat" data-note></p>
        <label class="field">Name<input type="text" name="title" maxlength="80" value="${a.title}" autocomplete="off"><span class="muted small">Only you see this. It isn’t shown on the site.</span></label>
        <div class="field im-field"><label for="im-d-desc">Describe the photo</label>
          <textarea id="im-d-desc" name="description" rows="3" maxlength="200" data-desc aria-describedby="im-d-help im-d-derr">${a.description}</textarea>
          <span class="muted small" id="im-d-help">For people who can’t see it. For example: “Families talking in the lobby after the service”.</span>
          <span class="muted small" data-counter></span>
          <span class="im-ferr small" id="im-d-derr" data-derr role="alert" hidden></span></div>
        <label class="check"><input type="checkbox" name="decorative" ${a.decorative ? 'checked' : ''}> <span>This photo is only decoration, so it needs no description</span></label>
        <fieldset class="field im-focus"><legend>Focus point</legend>
          <span class="muted small">Pick the most important part (a face, a sign). When the photo is cropped to fit, this part stays in view. Click the picture, or use the sliders.</span>
          <label class="im-range">Left to right <input type="range" name="fx" min="0" max="100" step="5" value="${a.focal[0]}" aria-valuetext="${a.focal[0]} percent"></label>
          <label class="im-range">Top to bottom <input type="range" name="fy" min="0" max="100" step="5" value="${a.focal[1]}" aria-valuetext="${a.focal[1]} percent"></label></fieldset>
        <label class="field">Crop<select name="crop">${crops.map(([v, l]) => html`<option value="${v}" ${a.crop === v ? 'selected' : ''}>${l}</option>`)}</select><span class="muted small">How the photo is shaped when a picture block is set to “As it is”. The original isn’t cut; the shape is applied on the page.</span></label>
        <div class="im-where"><h3 class="im-h">Where it’s used</h3><div data-where></div></div>
        <div class="im-replace"><h3 class="im-h">Replace the photo</h3><p class="muted small im-replace-t">Keeps the description and everywhere it is used. It should be the same shape as this one.</p><span data-replace></span></div>
        <p class="im-err small" data-err role="alert" hidden></p>
      </div>
      <div class="md-panel-foot"><p class="small im-delnote" id="im-d-delnote" data-delnote hidden></p><button type="button" class="btn danger" data-delete aria-describedby="im-d-delnote">${icon('trash')} Delete</button><span class="grow"></span><button type="button" class="btn" data-cancel>Close</button><button type="submit" class="btn primary">Save</button></div>
    </form>`);
    document.body.append(d);
    const form = $('form', d);
    const err = $('[data-err]', d);
    let changed = false; // saved, replaced: the list needs redrawing
    let dirty = false;
    const showErr = (m) => { err.textContent = m; err.hidden = !m; };
    const derr = $('[data-derr]', d);
    // The description's own problem sits right under the field, with the red border; it clears when the person starts typing.
    const showDescErr = (m) => { derr.textContent = m; derr.hidden = !m; if (m) form.description.setAttribute('aria-invalid', 'true'); else form.description.removeAttribute('aria-invalid'); };

    const crop = $('[data-crop]', d);
    const img = $('[data-img]', d);
    const dot = $('[data-dot]', d);
    const paintFocus = () => {
      const fx = Number(form.fx.value);
      const fy = Number(form.fy.value);
      form.fx.setAttribute('aria-valuetext', `${fx} percent`); form.fy.setAttribute('aria-valuetext', `${fy} percent`);
      img.style.objectPosition = `${fx}% ${fy}%`;
      dot.style.left = `${fx}%`; dot.style.top = `${fy}%`;
    };
    // The picture is shown in the shape the crop gives it; with “As it is”, in its own shape, so the dot sits on the real photo.
    const paintCrop = () => { crop.style.aspectRatio = cropRatio(form.crop.value, a); };
    const paintDesc = () => {
      const dec = form.decorative.checked;
      form.description.required = !dec;
      form.description.setAttribute('aria-required', String(!dec));
      $('[data-counter]', d).textContent = `${form.description.value.length} of 200 characters`;
    };
    const paintWhere = () => {
      const w = $('[data-where]', d);
      const list = a.used_on || [];
      mount(w, list.length ? html`<ul class="im-uses">${list.map((p) => html`<li>${p.id != null ? html`<a href="#/website/edit/${p.id}" data-go>${p.title}</a>` : html`<span>${p.title}</span>`}</li>`)}</ul>` : html`<p class="muted small" style="margin:0">Not used yet. You can add it to a page from the editor.</p>`);
      // Not disabled: a disabled button can't be focused, so its reason would be unreachable. It stays focusable and says why.
      const del = $('[data-delete]', d);
      const note = $('[data-delnote]', d);
      del.setAttribute('aria-disabled', String(list.length > 0));
      note.textContent = list.length ? `Used on ${whereUsed(list)}. Remove it there first.` : '';
      note.hidden = !list.length;
    };
    const paintNote = () => { $('[data-note]', d).textContent = sizeNote(a); };
    // A click or tap on the picture sets the focus point.
    crop.addEventListener('click', (e) => {
      const r = crop.getBoundingClientRect();
      if (!r.width || !r.height) return;
      const snap = (n) => Math.min(100, Math.max(0, Math.round((n * 100) / 5) * 5));
      form.fx.value = snap((e.clientX - r.left) / r.width);
      form.fy.value = snap((e.clientY - r.top) / r.height);
      dirty = true; paintFocus();
    });
    form.addEventListener('input', (e) => { dirty = true; showErr(''); if (e.target === form.description) showDescErr(''); paintFocus(); paintDesc(); });
    form.addEventListener('change', () => { dirty = true; paintCrop(); paintDesc(); });
    paintFocus(); paintCrop(); paintDesc(); paintWhere(); paintNote();

    // Replace the file (the same photo, a better file).
    const rep = $('[data-replace]', d);
    rep.replaceChildren(uploadButton('Choose a new file', async (files) => {
      try {
        const next = await uploadPhoto(files[0], { replace: a.id });
        a = { ...next };
        img.src = photoUrl(a, 1920);
        changed = true;
        paintCrop(); paintNote(); showErr('');
        toast('Photo replaced. Everywhere it is used now shows the new file.');
      } catch (x) { showErr(x.message); }
    }, { cls: 'btn', multiple: false }));

    let done = false;
    const finish = () => { if (!done) { done = true; d.close(); } };
    const ask = async () => {
      if (!dirty) return finish();
      const discard = await confirm('Throw away your changes?', 'You changed something here and haven’t saved it.', 'Throw them away');
      if (discard) finish();
    };
    d.addEventListener('cancel', (e) => { e.preventDefault(); ask(); });
    d.addEventListener('click', (e) => { if (e.target.closest('[data-cancel]')) ask(); if (e.target.closest('[data-go]')) { dirty = false; finish(); } });
    d.addEventListener('close', () => { d.remove(); resolve(changed); });
    $('[data-delete]', d).addEventListener('click', async () => {
      if ($('[data-delete]', d).getAttribute('aria-disabled') === 'true') return;
      const ok = await confirm('Delete this photo?', `“${a.title}” will be removed from your library. This can’t be undone.`, 'Delete the photo');
      if (!ok) return;
      try { await del(`/site/images/${a.id}`); changed = 'deleted'; toast('Photo deleted.'); dirty = false; finish(); } catch (x) { showErr(x.message); }
    });
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const dec = form.decorative.checked;
      const text = form.description.value.trim();
      if (!dec && !text) { showDescErr('Please describe the photo (or tick “only decoration”). It helps people who can’t see it, and search engines.'); form.description.focus(); return; }
      showDescErr('');
      if (!form.title.value.trim()) { showErr('Please give the photo a name.'); form.title.focus(); return; }
      const btn = $('button[type=submit]', d);
      btn.disabled = true;
      try {
        await patch(`/site/images/${a.id}`, { title: form.title.value, description: form.description.value, decorative: dec, focal: [Number(form.fx.value), Number(form.fy.value)], crop: form.crop.value });
        changed = true; dirty = false;
        toast('Saved.');
        finish();
      } catch (x) { showErr(x.message || 'That couldn’t be saved.'); btn.disabled = false; }
    });
    trapTab(d);
    d.showModal();
    form.description.focus();
  });
}
