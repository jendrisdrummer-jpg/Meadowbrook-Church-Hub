// The editor's Theme tab (R8): five left drawers (Colours, Fonts, Shape and buttons, Header and footer, Motion) that change the look of
// the whole site, and the page on the canvas follows each change (the canvas page is drawn again with the new stylesheet; the
// frame protocol is unchanged). One choice is one undo step. Every choice is a name from a fixed list, a number or a #rrggbb colour;
// the server checks it again and moves any colour to a shade that reads well (explained here in plain words, never silently).
// Controls are native radios, switches, selects and colour inputs, so the keyboard and screen readers work as they do anywhere.
import { get, put, html, mount, icon, toast } from '../lib.js';
import { THEME_SCREEN_ENABLED } from './space.js';
import {
  PRESETS, FONTS, FONT_PAIRS, SHAPES, BUTTONS, DENSITIES, SCALES, SIZES, HEADERS, FOOTERS, FOOTER_TONES, MOTIONS, isHex,
  fontsFor, presetLook, derive, pairName,
} from '../site/theme.js';

export const THEME_DRAWERS = {
  'theme-colours': 'Colours', 'theme-fonts': 'Fonts', 'theme-shape': 'Shape and buttons', 'theme-chrome': 'Header and footer', 'theme-motion': 'Motion',
};
// Which look fields each drawer owns (for "Reset to the theme's look").
const OWN = {
  'theme-colours': ['brand', 'accent2'], 'theme-fonts': ['head', 'body', 'size', 'scale', 'caps'], 'theme-shape': ['shape', 'btn', 'density'],
  'theme-chrome': ['header', 'sticky', 'footer', 'footer_tone'], 'theme-motion': ['motion'],
};

const radios = (name, legend, list, cur, hint = '') => html`<fieldset class="th-set"><legend>${legend}</legend>${hint ? html`<p class="muted small th-hint">${hint}</p>` : ''}
  ${Object.entries(list).map(([v, label]) => html`<label class="th-opt"><input type="radio" name="th-${name}" value="${v}" data-th="${name}" ${cur === v ? 'checked' : ''}><span>${label}</span></label>`)}</fieldset>`;
const toggle = (name, label, on, hint = '') => html`<label class="toggle-row th-tog"><span><b>${label}</b>${hint ? html`<span class="muted small st-block">${hint}</span>` : ''}</span><input type="checkbox" class="switch" role="switch" data-th="${name}" ${on ? 'checked' : ''}></label>`;

// A small picture of a tone, in the tokens the page itself will use (so what is shown is what is drawn).
const chip = (label, s) => html`<li class="th-chip" style="background:${s.bg};color:${s.text}"><b>${label}</b><span style="color:${s.link}">A link</span><i style="background:${s.primary};color:${s.onPrimary}">Button</i></li>`;

// What is said aloud once a choice is saved: what changed, that it saved, and (for a colour) what the readability guard did.
const LABEL = { brand: 'Brand colour', accent2: 'Second colour', head: 'Heading font', body: 'Body font', size: 'Text size', scale: 'Heading size', caps: 'Capital headings', shape: 'Corners', btn: 'Buttons', density: 'Spacing', header: 'Header', sticky: 'Sticky header', footer: 'Footer', footer_tone: 'Footer colour', motion: 'Movement' };
const NAMES = { shape: SHAPES, btn: BUTTONS, density: DENSITIES, scale: SCALES, size: SIZES, header: HEADERS, footer: FOOTERS, footer_tone: FOOTER_TONES, motion: MOTIONS };
const valueName = (k, v) => (typeof v === 'boolean' ? (v ? 'on' : 'off') : (k === 'head' || k === 'body') ? FONTS[v]?.label : NAMES[k]?.[v] ?? (v === '' ? (k === 'brand' ? 'your church’s colour' : 'none') : v));

export function createThemeTab({ root, announce, onApplied }) {
  let T = null;
  let past = [];
  let future = [];
  let queue = Promise.resolve();
  let drawn = null;

  const look = () => T.active;
  const sayFor = (patch) => {
    const said = Object.keys(patch).filter((k) => LABEL[k]).map((k) => `${LABEL[k]}: ${valueName(k, patch[k])}`).join('. ');
    const colour = ('brand' in patch || 'accent2' in patch) && T.notes?.length ? ` ${T.notes.map((n) => n.text).join(' ')}` : '';
    return `${said || 'Theme'}. Saved.${colour}`;
  };
  const brandNow = () => (isHex(look().brand) ? look().brand : T.church_brand);

  // ------------------------------------------------------------ the drawers
  function colours() {
    const L = look();
    const d = derive(L, T.church_brand);
    const brand = brandNow();
    const second = isHex(L.accent2) ? L.accent2 : '';
    return html`<div class="th-ctl">
      <fieldset class="th-set"><legend>Your brand colour</legend>
        <p class="muted small th-hint">${L.brand ? 'A colour you chose for this site.' : 'This is your church’s colour from Settings, so it follows if you change it there.'}</p>
        <div class="th-colour"><input type="color" value="${brand}" data-th-colour="brand" aria-label="Brand colour, colour picker"><label class="field th-hex"><span class="sr-only">Brand colour as a code</span><input type="text" value="${brand}" data-th-hex="brand" maxlength="7" spellcheck="false" autocomplete="off" aria-describedby="th-brand-help th-err-brand"></label>
          ${L.brand ? html`<button type="button" class="btn small" data-th-follow>Use my church’s colour</button>` : ''}</div>
        <p class="muted small" id="th-brand-help">Type a code like #135fd1, or pick a colour.</p><p class="th-err small" id="th-err-brand" role="alert"></p>
        ${d.notes.length ? html`<div class="alert th-note" role="status">${icon('info')}<ul>${d.notes.map((n) => html`<li>${n.text}</li>`)}</ul></div>` : html`<p class="small th-ok">${icon('check')} <span>This colour reads well on buttons and as links, so it is used exactly as it is.</span></p>`}
      </fieldset>
      <fieldset class="th-set"><legend>A second colour (optional)</legend>
        <p class="muted small th-hint" id="th-second-help">Used exactly as you choose it, for small details like icons and thin lines. Never for words. On a section where it would be faint (less than 3 to 1), that section uses your brand colour for its details instead.</p>
        <div class="th-colour"><span class="th-swatch${second ? '' : ' none'}"><input type="color" value="${second || brand}" data-th-colour="accent2" aria-label="${second ? 'Second colour, colour picker' : 'Second colour, none chosen, colour picker'}"></span><label class="field th-hex"><span class="sr-only">Second colour as a code</span><input type="text" value="${second}" placeholder="None chosen" data-th-hex="accent2" maxlength="7" spellcheck="false" autocomplete="off" aria-describedby="th-second-help th-err-accent2"></label>
          ${second ? html`<button type="button" class="btn small" data-th-clear2>Remove it</button>` : ''}</div><p class="th-err small" id="th-err-accent2" role="alert"></p>
      </fieldset>
      <section aria-labelledby="th-tones"><h3 class="th-sub" id="th-tones">How it looks in each kind of section</h3>
        <p class="muted small th-hint">The other colours come from ${d.preset.name}. Words are never a free choice, so every section stays readable.</p>
        <ul class="th-chips" role="list">${[['Page', d.schemes.light], ['Soft', d.schemes.alt], ['Contrast', d.schemes.dark], ['Brand colour', d.schemes.brand], ['Tint', d.schemes.accent]].map(([n, s]) => chip(n, s))}</ul></section>
    </div>`;
  }
  function fonts() {
    const L = look();
    const heads = fontsFor('head');
    const bodies = fontsFor('body');
    const cur = `${L.head}|${L.body}`;
    const pairs = [...new Map([[`${PRESETS[L.preset].look.head}|${PRESETS[L.preset].look.body}`, 1], ...FONT_PAIRS.map((p) => [p.join('|'), 1])]).keys()];
    return html`<div class="th-ctl">
      <fieldset class="th-set"><legend>Suggested pairs</legend><p class="muted small th-hint">A pair is one font for headings and one for the words. These go well together.</p>
        ${pairs.map((p) => { const [h, b] = p.split('|'); return html`<label class="th-opt"><input type="radio" name="th-pair" value="${p}" data-th-pair ${cur === p ? 'checked' : ''}><span>${pairName(h, b)}<span class="muted small th-sub-l">${FONTS[h].note}</span></span></label>`; })}
      </fieldset>
      <fieldset class="th-set"><legend>Or choose any</legend>
        <label class="field">Headings<select data-th="head">${heads.map((f) => html`<option value="${f.id}" ${L.head === f.id ? 'selected' : ''}>${f.label}</option>`)}</select></label>
        <label class="field">Body text<select data-th="body">${bodies.map((f) => html`<option value="${f.id}" ${L.body === f.id ? 'selected' : ''}>${f.label}</option>`)}</select></label>
        <p class="muted small th-hint">All fonts are free and open, and are served from your own site, not from anyone else’s.</p></fieldset>
      ${radios('size', 'Text size', SIZES, L.size, 'Larger text is easier to read for many guests.')}
      ${radios('scale', 'Heading size', SCALES, L.scale, 'How much bigger headings are than the words.')}
      ${toggle('caps', 'Capital letters for headings', L.caps)}
    </div>`;
  }
  const shape = () => html`<div class="th-ctl">${radios('shape', 'Corners', SHAPES, look().shape, 'For photos and cards.')}${radios('btn', 'Buttons', BUTTONS, look().btn, 'Every style has a clear label and a big, easy target.')}${radios('density', 'Spacing', DENSITIES, look().density, 'How much room there is between sections.')}</div>`;
  const chrome = () => html`<div class="th-ctl">${radios('header', 'Header', HEADERS, look().header, 'The name or logo and the menu at the top of every page. “Over the photo” and “Split” come with the big-picture sections later.')}${toggle('sticky', 'Keep the header at the top while scrolling', look().sticky)}
    ${radios('footer', 'Footer', FOOTERS, look().footer, 'Your contact details, social links and small print come from Settings.')}${radios('footer_tone', 'Footer colour', FOOTER_TONES, look().footer_tone)}</div>`;
  const motion = () => html`<div class="th-ctl">${radios('motion', 'Movement', MOTIONS, look().motion, 'How much the page moves when guests hover over buttons and photos. Guests who ask their device for less motion never see any.')}</div>`;
  const BODIES = { 'theme-colours': colours, 'theme-fonts': fonts, 'theme-shape': shape, 'theme-chrome': chrome, 'theme-motion': motion };

  // The whole drawer (heading, close button, controls, and the way back to the starter theme's own look).
  function drawer(name) {
    const title = THEME_DRAWERS[name] || 'Theme';
    return html`<div class="se-dh"><h2 class="se-dt" data-heading tabindex="-1">${title}</h2><button type="button" class="icon-btn" data-act="close-drawer" aria-label="Close the ${title.toLowerCase()} drawer">${icon('x')}</button></div>
      <div class="se-dbody" data-thd="${name}">${T ? html`<p class="muted small th-using">${T.mine_id ? `Changing “${T.mine.find((m) => m.id === T.mine_id)?.name || 'your theme'}”.` : `Changing ${PRESETS[T.active.preset].name}.`} Every change is saved at once.${THEME_SCREEN_ENABLED ? html` <a href="#/website/theme">Choose a different theme</a>` : ''}</p>${BODIES[name]()}` : html`<p class="muted small" role="status">Loading your theme…</p>`}</div>
      ${T ? html`<div class="se-dfoot"><button type="button" class="btn ghost small" data-th-reset="${name}">Reset to the theme’s look</button></div>` : ''}`;
  }

  // ------------------------------------------------------------ saving (one at a time, each from the version before it)
  const send = (patch, say) => {
    const job = queue.then(async () => {
      try {
        const next = await put('/site/theme', { rev: T.rev, look: patch });
        T = next;
        onApplied(T);
        announce(say || sayFor(patch));
      } catch (e) {
        if (e.status === 409 && e.data?.rev != null) { T = e.data; onApplied(T); toast('Someone else changed the theme. We’ve loaded their version.', 'bad'); } else toast(e.message || 'That couldn’t be saved.', 'bad');
        past.pop();
        throw e;
      } finally { redraw(); }
    });
    queue = job.catch(() => {});
    return job;
  };
  // One choice → one undo step. `patch` is only the fields that change.
  function change(patch, say = '') {
    if (!T) return null;
    const was = structuredClone(look());
    const next = { ...was, ...patch };
    if (Object.keys(patch).every((k) => was[k] === next[k])) return null;
    past.push(was);
    future = [];
    return send(patch, say).catch(() => {});
  }
  function step(redo) {
    if (!T) return;
    const from = redo ? future : past;
    if (!from.length) return;
    const target = from.pop();
    (redo ? past : future).push(structuredClone(look()));
    // A whole look is sent back (the server checks it like any other save).
    queue = queue.then(async () => {
      try { T = await put('/site/theme', { rev: T.rev, look: target }); onApplied(T); announce(redo ? 'Change redone.' : 'Change undone.'); } catch (e) { toast(e.message || 'That couldn’t be changed back.', 'bad'); } finally { redraw(); }
    });
  }

  // Where focus is, as selectors to try in order after the drawer is drawn again (the drawer's markup is replaced on every save).
  const esc = (v) => CSS.escape(String(v));
  function focusTargets(el, host) {
    if (!el || !host.contains(el)) return [];
    const out = [];
    if (el.matches('input[type=radio]')) out.push(`input[type="radio"][name="${esc(el.name)}"][value="${esc(el.value)}"]`);
    for (const a of ['data-th-hex', 'data-th-colour', 'data-th', 'data-th-reset']) if (el.hasAttribute(a)) out.push(`[${a}="${esc(el.getAttribute(a))}"]`);
    if (el.hasAttribute('data-th-follow')) out.push('[data-th-hex="brand"]');
    if (el.hasAttribute('data-th-clear2')) out.push('[data-th-hex="accent2"]');
    return out;
  }
  function redraw() {
    const host = root.querySelector('[data-drawer]');
    if (!host || !drawn || !host.querySelector('[data-thd]')) return;
    // Someone typing a colour code is never interrupted: a redraw that arrives while the box holds words not yet saved waits for them.
    const typing = document.activeElement;
    if (typing?.matches?.('[data-th-hex]') && host.contains(typing) && typing.value.trim() !== (typing.dataset.thHex === 'brand' ? brandNow() : look().accent2)) return;
    const targets = focusTargets(document.activeElement, host);
    const hadFocus = host.contains(document.activeElement);
    const was = host.querySelector('[data-thd]')?.scrollTop;
    // Redraw in place: the drawer's own markup is replaced and focus goes back to the same control (or, failing that, the heading).
    mount(host, drawer(drawn));
    const body = host.querySelector('[data-thd]');
    if (body && was) body.scrollTop = was;
    if (!hadFocus) return;
    const hit = targets.map((q) => host.querySelector(q)).find(Boolean) || host.querySelector('[data-heading]');
    hit?.focus({ preventScroll: true });
  }

  // ------------------------------------------------------------ events (the editor hands every click and change here)
  const asValue = (el) => (el.type === 'checkbox' ? el.checked : el.value);
  function onChange(e) {
    const t = e.target;
    if (!T || !t.closest?.('[data-thd]')) return false;
    if (t.matches('[data-th-pair]')) { const [head, body] = t.value.split('|'); change({ head, body }, `Fonts changed to ${pairName(head, body)}.`); return true; }
    if (t.matches('[data-th]')) { const k = t.dataset.th; change({ [k]: asValue(t) }, ''); return true; }
    if (t.matches('[data-th-colour]')) { change({ [t.dataset.thColour]: t.value }); return true; }
    if (t.matches('[data-th-hex]')) {
      const k = t.dataset.thHex;
      const v = t.value.trim();
      if (v === '' && k === 'accent2') { markHex(t, ''); change({ accent2: '' }); }
      else if (isHex(v)) { markHex(t, ''); change({ [k]: v.toLowerCase() }); }
      else markHex(t, `The ${k === 'brand' ? 'brand colour' : 'second colour'} should look like #135fd1. What you typed is kept so you can fix it.`);
      return true;
    }
    return false;
  }
  // A hex box that isn't a colour keeps what was typed, is marked invalid, and says why under the box (read out by the alert).
  function markHex(t, message) {
    const err = root.querySelector(`#th-err-${CSS.escape(t.dataset.thHex)}`);
    if (message) t.setAttribute('aria-invalid', 'true'); else t.removeAttribute('aria-invalid');
    if (err) err.textContent = message;
  }
  // Typing a good colour clears the complaint at once.
  function onInput(e) {
    const t = e.target;
    if (T && t.matches?.('[data-th-hex][aria-invalid]') && (isHex(t.value.trim()) || (t.value.trim() === '' && t.dataset.thHex === 'accent2'))) markHex(t, '');
  }
  function onClick(e) {
    const b = e.target.closest?.('button');
    if (!T || !b) return false;
    if (b.hasAttribute('data-th-follow')) { change({ brand: '' }); return true; }
    if (b.hasAttribute('data-th-clear2')) { change({ accent2: '' }); return true; }
    if (b.dataset.thReset) {
      const base = presetLook(look().preset);
      const own = OWN[b.dataset.thReset] || [];
      const patch = Object.fromEntries(own.map((k) => [k, k === 'brand' ? '' : base[k]]));
      change(patch, `Back to ${PRESETS[look().preset].name}’s own look. Saved.`);
      return true;
    }
    return false;
  }

  return {
    // Loads the theme once (and again if asked); resolves when the drawers can be drawn.
    async load(force = false) { if (!T || force) T = await get('/site/theme'); return T; },
    drawer(name) { drawn = name; return drawer(name); },
    close() { drawn = null; },
    get ready() { return Boolean(T); },
    get css() { return T?.css || ''; },
    get canUndo() { return past.length > 0; },
    get canRedo() { return future.length > 0; },
    undo: (redo = false) => step(redo),
    onChange, onClick, onInput,
  };
}
