// The one website renderer, used on the server (the preview now, the public site later) and, in later steps,
// in the editor's frame, so the editor never shows something the public site draws differently.
// Pure: a document in, HTML out, every string escaped by the shared `html` tag. Only values that passed the
// validator in registry.js are expected, but links and enums are checked again here (belt and braces).
import { html, raw, esc } from '../escape.js';
import { iconSvg } from './icons.js';
import { SCHEMES, SECTION_VARIANTS, SPACES, WIDTHS, COLUMN_RATIOS, BLOCKS, sectionName, cleanLink, isExternal } from './registry.js';

const pick = (v, list, fallback) => (list.includes(v) ? v : fallback);

// opts: { edit: true } adds data-sid / data-bid / data-field for the editor and nothing else;
//       { base: '/site-preview' } is put in front of links to this site's own pages.
export function renderPage(doc, globals = {}, data = {}, opts = {}) {
  const edit = opts.edit === true;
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
        const shape = pick(st.shape, ['auto', 'square', '4-3', '16-9', '3-4', 'circle'], 'auto');
        const name = typeof p.asset === 'string' && /^[a-z0-9-]{1,80}$/.test(p.asset) ? p.asset : '';
        const alt = p.decorative ? '' : p.alt || '';
        const link = p.link ? href(p.link) : '';
        // No picture yet: a calm box, so the page's layout is already right. (Pictures arrive with the image library.)
        const img = name
          ? html`<img src="/uploads/site/${name}-800.webp" srcset="/uploads/site/${name}-800.webp 800w, /uploads/site/${name}-1920.webp 1920w" sizes="(min-width: 800px) 50vw, 100vw" alt="${alt}" loading="lazy">`
          : html`<div class="img-ph" role="img" aria-label="A picture will go here"></div>`;
        const body = link ? html`<a href="${link}">${img}</a>` : img;
        return html`<figure class="${cls(`shape-${shape}`)}"${attrs(b.id, 'bid', BLOCKS[b.type]?.label)}>${body}${p.caption ? html`<figcaption${field('caption')}>${p.caption}</figcaption>` : ''}</figure>`;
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
    return html`<section class="sec scheme-${scheme} v-${variant} sp-${space} w-${width}"${anchor ? raw(` id="${anchor}"`) : ''}${attrs(s.id, 'sid', sectionName(s, n))}><div class="sec-in">${(Array.isArray(s.blocks) ? s.blocks : []).map((b) => block(b, ctx))}</div></section>`;
  });
  // css: reserved for per-section values (background pictures) that arrive later, kept out of style="" attributes.
  return { html: html`${body}`.toString(), css: '' };
}
