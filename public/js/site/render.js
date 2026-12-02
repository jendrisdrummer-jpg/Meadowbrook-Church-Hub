// The one website renderer, used on the server (the preview now, the public site later) and, in later steps,
// in the editor's frame, so the editor never shows something the public site draws differently.
// Pure: a document in, HTML out, every string escaped by the shared `html` tag. Only values that passed the
// validator in registry.js are expected, but links and enums are checked again here (belt and braces).
import { html, raw, esc } from '../escape.js';
import { iconSvg } from './icons.js';
import { announcement } from './site-settings.js';
import { SCHEMES, SECTION_VARIANTS, SPACES, WIDTHS, COLUMN_RATIOS, BLOCKS, sectionName, cleanLink, isExternal } from './registry.js';

const pick = (v, list, fallback) => (list.includes(v) ? v : fallback);
const NAME = /^[a-z0-9-]{1,80}$/;
// A focal point is drawn from a fixed set of classes (steps of 5 %), so no number ever reaches a style attribute.
const step = (n) => (Number.isInteger(n) ? Math.min(100, Math.max(0, Math.round(n / 5) * 5)) : 50);
const CROPS = ['square', '4-3', '16-9', '3-4'];
const SPOT = { auto: '3:2', square: '1:1', '4-3': '4:3', '16-9': '16:9', '3-4': '3:4', circle: '1:1' };
// How wide a stored copy is: the big one is the photo itself; the small one is the same picture with its longest side at 800.
const smallWidth = (a) => (Math.max(a.width, a.height) <= 800 ? a.width : a.width >= a.height ? 800 : Math.max(1, Math.round((800 * a.width) / a.height)));

// A stored photo's address: its version (so a replaced file is fetched again) and, for the preview and the editor, the signed link an
// editor was handed (a sandboxed page has no cookie to prove who it is; see server/site/file-token.js). The public site passes no token.
export function assetUrl(name, size, a) {
  const q = [a && Number.isInteger(a.rev) ? `v=${a.rev}` : '', a && typeof a.token === 'string' && /^\d{9,12}-[0-9a-f]{32}$/.test(a.token) ? `t=${a.token}` : ''].filter(Boolean).join('&');
  return `/uploads/site/${name}-${size}${q ? `?${q}` : ''}`;
}

// The announcement bar (R7): site chrome above the page, not part of a page's document. Every word is escaped; the link goes through
// the same check as every link; closing it is a hidden checkbox, so it works with no script (it returns on the next visit).
export function renderAnnouncement(general, opts = {}) {
  const a = announcement(general);
  if (!a) return '';
  const base = typeof opts.base === 'string' && /^\/[a-z0-9-]*$/.test(opts.base) ? opts.base : '';
  const link = a.link ? (a.link.startsWith('/') ? base + a.link : a.link) : '';
  const ext = link && isExternal(link);
  return html`<div class="ann scheme-brand${a.dismissible ? ' ann-dis' : ''}" role="region" aria-label="Announcement">${a.dismissible ? html`<input type="checkbox" class="ann-x" id="ann-x" aria-label="Close this announcement">` : ''}<div class="ann-bar"><p>${a.text}${link ? html` <a href="${link}"${ext ? raw(' target="_blank" rel="noopener"') : ''}>Learn more<span class="sr-only"> about ${a.text}${ext ? ' (opens in a new tab)' : ''}</span></a>` : ''}</p>${a.dismissible ? html`<label class="ann-close" for="ann-x" aria-hidden="true">×</label>` : ''}</div></div>`.toString();
}

// opts: { edit: true } adds data-sid / data-bid / data-field for the editor and nothing else, and draws a labelled spot
//         where a picture block has no photo (the published page never draws an empty box);
//       { sketch: true } draws a flat "Your photo" tile in that place instead (the sections gallery's layout sketches);
//       { base: '/site-preview' } is put in front of links to this site's own pages.
// data.assets: { name: { width, height, small, description, decorative, focal: [x, y], crop, rev } } for the photos on the page.
export const MIN_COVER_WITH_WORDS = 35;
const WORD_BLOCKS = ['heading', 'text', 'button', 'icon'];
export const hasWords = (blocks) => (Array.isArray(blocks) ? blocks : []).some((b) => WORD_BLOCKS.includes(b?.type) || (b?.type === 'columns' && (Array.isArray(b.props?.cols) ? b.props.cols : []).some(hasWords)));
export function renderPage(doc, globals = {}, data = {}, opts = {}) {
  const edit = opts.edit === true;
  const sketch = opts.sketch === true;
  const assets = data && typeof data.assets === 'object' && data.assets ? data.assets : {};
  let firstPhoto = true;
  const info = (name) => (name && Object.hasOwn(assets, name) && assets[name] && typeof assets[name] === 'object' ? assets[name] : null);
  // A photo's address: its version (so a replaced file is fetched again) and, for the preview and the editor, the signed link an
  // editor was handed (a sandboxed page has no cookie to prove who it is; see server/site/file-token.js).
  const url = assetUrl;
  // One <img> for a stored photo: the small copy for phones when there is one, the big one otherwise, with its true size so the
  // page doesn't jump as it loads. The first photo on the page loads at once; the rest wait until they are near the screen.
  const photo = (name, alt, cls, sizes, focal) => {
    const a = info(name);
    const f = a ? a.focal : null;
    const fp = Array.isArray(focal) ? focal : Array.isArray(f) ? f : [50, 50];
    const first = firstPhoto;
    firstPhoto = false;
    const big = url(name, 1920, a);
    const hasSmall = Boolean(a && a.small && Number.isInteger(a.width) && Number.isInteger(a.height) && a.width > 0 && a.height > 0);
    const dims = a && Number.isInteger(a.width) && Number.isInteger(a.height) && a.width > 0 && a.height > 0 ? raw(` width="${a.width}" height="${a.height}"`) : '';
    const srcset = hasSmall ? raw(` srcset="${esc(url(name, 800, a))} ${smallWidth(a)}w, ${esc(big)} ${a.width}w" sizes="${esc(sizes)}"`) : '';
    return html`<img src="${hasSmall ? url(name, 800, a) : big}"${srcset}${dims} class="${cls} fx-${step(fp[0])} fy-${step(fp[1])}" alt="${alt}" ${first ? raw('fetchpriority="high"') : raw('loading="lazy"')} decoding="async">`;
  };
  const base = typeof opts.base === 'string' && /^\/[a-z0-9-]*$/.test(opts.base) ? opts.base : '';
  const sections = Array.isArray(doc?.sections) ? doc.sections : [];
  let h1Used = false;

  const href = (link) => {
    const l = cleanLink(link);
    if (!l) return '';
    return l.startsWith('/') ? base + l : l;
  };
  // In edit mode: the id the editor selects by, and the name shown on the outline (a fixed word, never page text).
  const attrs = (id, kind, label = '') => (edit ? raw(` data-${kind}="${String(id).replace(/[^a-z0-9]/g, '')}" data-label="${esc(label)}"`) : '');
  const field = (name) => (edit ? raw(` data-field="${name}"`) : '');

  const runHtml = (r) => {
    let out = html`${r.t}`;
    const h = r.href ? href(r.href) : '';
    if (r.b) out = html`<strong>${out}</strong>`;
    if (r.i) out = html`<em>${out}</em>`;
    if (h) out = isExternal(h) ? html`<a href="${h}" target="_blank" rel="noopener">${out}<span class="sr-only"> (opens in a new tab)</span></a>` : html`<a href="${h}">${out}</a>`;
    return out;
  };
  const runs = (list) => (Array.isArray(list) ? list : []).map(runHtml);
  const rich = (nodes) => (Array.isArray(nodes) ? nodes : []).map((n) => {
    if (n.k === 'ul') return html`<ul>${(n.items || []).map((it) => html`<li>${runs(it)}</li>`)}</ul>`;
    if (n.k === 'ol') return html`<ol>${(n.items || []).map((it) => html`<li>${runs(it)}</li>`)}</ol>`;
    // A sub-heading inside text sits two levels under the section's title, so the page order never skips.
    return n.k === 'h3' ? html`<h3>${runs(n.runs)}</h3>` : n.k === 'h4' ? html`<h4>${runs(n.runs)}</h4>` : html`<p>${runs(n.runs)}</p>`;
  });

  // The first heading on the page is the H1; the first heading of each later section is H2; the rest are H3,
  // so levels never skip, even when the first heading sits inside a column.
  const levelFor = (firstInSection) => {
    if (!h1Used) { h1Used = true; return 1; }
    return firstInSection ? 2 : 3;
  };

  function block(b, ctx) {
    const st = b.style || {};
    const p = b.props || {};
    const align = pick(st.align, ['left', 'center'], '');
    const cls = (...c) => ['b', `b-${b.type}`, ...c, align ? `al-${align}` : ''].filter(Boolean).join(' ');
    switch (b.type) {
      case 'heading': {
        const lvl = levelFor(ctx.first);
        ctx.first = false;
        const size = pick(st.size, ['s', 'm', 'l', 'xl'], 'm');
        return html`<div class="${cls(`sz-${size}`)}"${attrs(b.id, 'bid', BLOCKS[b.type]?.label)}>${p.eyebrow ? html`<p class="eyebrow"${field('eyebrow')}>${p.eyebrow}</p>` : ''}${raw(`<h${lvl}`)}${field('text')}>${p.text}${raw(`</h${lvl}>`)}</div>`;
      }
      case 'text': {
        return html`<div class="${cls(`tx-${pick(st.size, ['normal', 'lead', 'small'], 'normal')}`)}"${attrs(b.id, 'bid', BLOCKS[b.type]?.label)}${field('body')}>${rich(p.body)}</div>`;
      }
      case 'image': {
        const name = typeof p.asset === 'string' && NAME.test(p.asset) ? p.asset : '';
        const a = info(name);
        // "As it is" uses the photo's own crop when it has one (set in the photo's settings).
        let shape = pick(st.shape, ['auto', 'square', '4-3', '16-9', '3-4', 'circle'], 'auto');
        if (shape === 'auto' && a && CROPS.includes(a.crop)) shape = a.crop;
        const alt = p.decorative || (a?.decorative && !p.alt) ? '' : p.alt || a?.description || '';
        const link = p.link ? href(p.link) : '';
        if (!name) {
          // No photo yet. Editing: a flat, labelled spot. A layout sketch: a flat tile. The published page: nothing, so it
          // reads as the plain, type-led page instead of an empty box.
          if (!edit && !sketch) return '';
          const spot = edit ? html`<div class="img-spot" role="img" aria-label="Photo spot. Choose a photo for this block."><span class="img-spot-t">Add your photo</span><span class="img-spot-s">${SPOT[shape]}, a wide photo works best</span></div>`
            : html`<div class="img-spot img-sketch" role="img" aria-label="A photo goes here"><span class="img-spot-t">Your photo</span></div>`;
          return html`<figure class="${cls(`shape-${shape}`)}"${attrs(b.id, 'bid', BLOCKS[b.type]?.label)}>${spot}${p.caption ? html`<figcaption${field('caption')}>${p.caption}</figcaption>` : ''}</figure>`;
        }
        const img = photo(name, alt, '', '(min-width: 800px) 50vw, 100vw');
        // A link around a picture with no words of its own still needs a name a screen reader can say.
        const body = link ? html`<a href="${link}">${img}${alt ? '' : html`<span class="sr-only">Photo, opens its link</span>`}</a>` : img;
        return html`<figure class="${cls(`shape-${shape}`)}"${attrs(b.id, 'bid', BLOCKS[b.type]?.label)}>${body}${p.caption ? html`<figcaption${field('caption')}>${p.caption}</figcaption>` : ''}</figure>`;
      }
      case 'gallery': {
        const layout = pick(st.layout, ['grid', 'mosaic', 'strip'], 'grid');
        const list = (Array.isArray(p.photos) ? p.photos : []).filter((x) => x && typeof x.asset === 'string' && NAME.test(x.asset)).slice(0, 24);
        if (!list.length) {
          if (!edit && !sketch) return '';
          return html`<div class="${cls('gal', `gal-${layout}`)}"${attrs(b.id, 'bid', BLOCKS[b.type]?.label)}><ul class="gal-list" role="list">${[0, 1, 2].map(() => html`<li><div class="img-spot${sketch ? ' img-sketch' : ''}" role="img" aria-label="${edit ? 'Photo spot. Add photos to this gallery.' : 'A photo goes here'}"><span class="img-spot-t">${edit ? 'Add your photos' : 'Your photo'}</span></div></li>`)}</ul></div>`;
        }
        return html`<div class="${cls('gal', `gal-${layout}`)}"${attrs(b.id, 'bid', BLOCKS[b.type]?.label)}><ul class="gal-list" role="list">${list.map((x, i) => {
          const a = info(x.asset);
          const alt = x.alt || a?.description || '';
          // Tapping a photo opens the large copy (a plain link; a pop-up viewer needs a script file and comes with the page effects).
          return html`<li><a href="${url(x.asset, 1920, a)}" target="_blank" rel="noopener">${photo(x.asset, alt, '', layout === 'strip' ? '(min-width: 800px) 33vw, 80vw' : '(min-width: 800px) 33vw, 50vw')}<span class="sr-only">${alt ? ' (opens larger in a new tab)' : `Photo ${i + 1}, opens larger in a new tab`}</span></a></li>`;
        })}</ul></div>`;
      }
      case 'button': {
        const h = p.link ? href(p.link) : '';
        const kind = pick(st.kind, ['main', 'secondary', 'text'], 'main');
        if (!h) return html`<p class="${cls()}"${attrs(b.id, 'bid', BLOCKS[b.type]?.label)}><span class="btn btn-${kind} btn-off"${field('label')}>${p.label}</span></p>`;
        return html`<p class="${cls()}"${attrs(b.id, 'bid', BLOCKS[b.type]?.label)}><a class="btn btn-${kind}" href="${h}"${isExternal(h) ? raw(' target="_blank" rel="noopener"') : ''}><span${field('label')}>${p.label}</span>${isExternal(h) ? html`<span class="sr-only"> (opens in a new tab)</span>` : ''}</a></p>`;
      }
      case 'divider': {
        return html`<div class="${cls(`look-${pick(st.look, ['line', 'space'], 'line')}`, `sz-${pick(st.size, ['s', 'm', 'l'], 'm')}`)}"${attrs(b.id, 'bid', BLOCKS[b.type]?.label)}${raw(st.look === 'space' ? ' aria-hidden="true"' : '')}>${st.look === 'space' ? '' : raw('<hr>')}</div>`;
      }
      case 'spacer': {
        // Empty on purpose: only space. Hidden from screen readers (there is nothing to read).
        return html`<div class="${cls(`sz-${pick(st.size, ['s', 'm', 'l'], 'm')}`)}" aria-hidden="true"${attrs(b.id, 'bid', BLOCKS[b.type]?.label)}></div>`;
      }
      case 'icon': {
        // The symbol comes from the fixed list in icons.js (never from the document); an unknown name draws nothing.
        const svg = iconSvg(p.name);
        if (!svg) return '';
        return html`<div class="${cls(`sz-${pick(st.size, ['s', 'm', 'l'], 'm')}`)}"${attrs(b.id, 'bid', BLOCKS[b.type]?.label)}>${raw(svg)}${p.caption ? html`<p class="icon-cap"${field('caption')}>${p.caption}</p>` : ''}</div>`;
      }
      case 'columns': {
        const ratio = pick(p.ratio, Object.keys(COLUMN_RATIOS), '1-1');
        const cols = Array.isArray(p.cols) ? p.cols : [];
        return html`<div class="${cls(`cols-${ratio}`, `va-${pick(st.valign, ['top', 'center'], 'top')}`)}"${attrs(b.id, 'bid', BLOCKS[b.type]?.label)}>${cols.map((c, ci) => {
          return html`<div class="col"${edit ? raw(` data-col="${ci}"`) : ''}>${(Array.isArray(c) ? c : []).map((x) => block(x, ctx))}</div>`;
        })}</div>`;
      }
      default:
        return '';
    }
  }

  const body = sections.map((s, n) => {
    const variant = pick(s.variant, Object.keys(SECTION_VARIANTS), 'stack');
    const scheme = pick(s.scheme, Object.keys(SCHEMES), 'light');
    const space = pick(s.space, SPACES, 'm');
    const width = pick(s.width, WIDTHS, 'normal');
    const anchor = typeof s.anchor === 'string' && /^[a-z0-9-]{1,40}$/.test(s.anchor) ? s.anchor : '';
    const ctx = { first: true };
    // A background photo (only where the layout allows one): the picture and a cover over it, both from fixed classes. The cover's
    // colour decides the words' colours (a black cover gets the dark colours, a white one the light), so they stay readable.
    const bgName = typeof s.bg?.asset === 'string' && NAME.test(s.bg.asset) && SECTION_VARIANTS[variant]?.bg ? s.bg.asset : '';
    const tone = pick(s.bg?.overlay?.tone, ['scheme', 'black', 'white'], 'scheme');
    // A section with words on a photo keeps a cover of at least 35, so the words stay readable on a busy picture.
    const lowest = hasWords(s.blocks) ? MIN_COVER_WITH_WORDS : 0;
    const opacity = Math.max(lowest, Number.isInteger(s.bg?.overlay?.opacity) ? Math.min(80, Math.max(0, Math.round(s.bg.overlay.opacity / 5) * 5)) : 40);
    const bgHtml = bgName ? html`<div class="sec-bg" aria-hidden="true">${photo(bgName, '', '', '100vw', Array.isArray(s.bg.focal) ? [s.bg.focal[0], s.bg.focal[1]] : null)}</div><div class="sec-ov ovt-${tone} ov-${opacity}" aria-hidden="true"></div>` : '';
    return html`<section class="sec scheme-${scheme} v-${variant} sp-${space} w-${width}${bgName ? ` has-bg bg-${tone}` : ''}"${anchor ? raw(` id="${anchor}"`) : ''}${attrs(s.id, 'sid', sectionName(s, n))}>${bgHtml}<div class="sec-in">${(Array.isArray(s.blocks) ? s.blocks : []).map((b) => block(b, ctx))}</div></section>`;
  });
  // css: stays empty on purpose. Focal points and covers are fixed classes in site.css, never inline styles, so the page's
  // content-security policy can refuse every inline style.
  return { html: html`${body}`.toString(), css: '' };
}
