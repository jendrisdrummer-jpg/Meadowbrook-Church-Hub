// The website builder's shared vocabulary: block types, section options, limits, the starter pages and
// the ONE validator (cleanDoc) that the server runs on every save. Plain data and pure functions: no DOM,
// no clock, no randomness, so the browser editor and the server agree and tests are repeatable.
// A page is { v: 1, sections: [{ id, variant, scheme, bg, space, width, anchor, blocks: [...] }] }.
// Nothing here ever stores or builds HTML: text is plain, rich text is a small model of runs.
import { ICON_NAMES, ICON_CHOICES } from './icons.js';

export const LIMITS = {
  sections: 40, blocksPerSection: 30, blocksPerPage: 300, docBytes: 300 * 1024, pages: 60, galleryPhotos: 24, galleryMin: 3,
  title: 120, slug: 80, columnsMax: 4, richNodes: 60, richItems: 40, richRuns: 40, runText: 2000, richText: 20000,
};

export const SPACES = ['s', 'm', 'l'];
export const WIDTHS = ['narrow', 'normal', 'wide', 'full'];
// Colour schemes: each is a full set of tokens in public/site/site.css (.scheme-<id>), so a section
// switches look with one class and every block inside it stays readable.
// The names are the theme's, not colours: a dark theme's "Page" is dark. Each theme (R8) gives every one a checked, readable set of colours.
export const SCHEMES = { light: 'Page', alt: 'Soft', dark: 'Contrast', brand: 'Brand colour', accent: 'Tint' };
// Section layouts. W6 adds the full set from design.md; W2 has the three the starter pages need.
export const SECTION_VARIANTS = {
  stack: { label: 'Stacked', hint: 'Blocks one under another, left aligned.', bg: true },
  centered: { label: 'Centred', hint: 'Everything centred. Good for a short invitation.', bg: true },
  hero: { label: 'Big welcome', hint: 'Large type and plenty of space, for the top of a page.', bg: true },
};
export const OVERLAY_TONES = ['scheme', 'black', 'white'];

export const COLUMN_RATIOS = { '1-1': 2, '1-2': 2, '2-1': 2, '1-1-1': 3, '1-1-1-1': 4 };

// What a prop or style value may be. Closed set: anything else is refused.
const text = (max) => ({ k: 'text', max });
const en = (...values) => ({ k: 'enum', values });
const BOOL = { k: 'bool' };
const RICH = { k: 'rich' };
const LINK = { k: 'link' };
const ASSET = { k: 'asset' };
const PHOTOS = { k: 'photos' };

const ALIGN = en('left', 'center');
export const BLOCKS = {
  heading: {
    label: 'Heading', hint: 'A title. Its level is chosen for you so the page stays in order.', group: 'basic',
    props: { text: text(120), eyebrow: text(60) },
    styles: { size: en('s', 'm', 'l', 'xl'), align: ALIGN },
    defaults: { props: { text: 'A heading', eyebrow: '' }, style: {} },
  },
  text: {
    label: 'Text', hint: 'Paragraphs, lists, bold, italic and links.', group: 'basic',
    props: { body: RICH },
    styles: { size: en('normal', 'lead', 'small'), align: ALIGN },
    defaults: { props: { body: [{ k: 'p', runs: [{ t: 'Write something here.' }] }] }, style: {} },
  },
  image: {
    label: 'Picture', hint: 'A photo. Add a short description for people who can’t see it.', group: 'basic',
    props: { asset: ASSET, alt: text(200), decorative: BOOL, caption: text(160), link: LINK },
    styles: { shape: en('auto', 'square', '4-3', '16-9', '3-4', 'circle'), align: ALIGN },
    defaults: { props: { asset: '', alt: '', decorative: false, caption: '', link: '' }, style: {} },
  },
  gallery: {
    label: 'Gallery', hint: 'Three to twenty-four photos in a grid, a mosaic or a strip. Tap a photo to see it larger.', group: 'basic',
    props: { photos: PHOTOS },
    styles: { layout: en('grid', 'mosaic', 'strip') },
    defaults: { props: { photos: [] }, style: { layout: 'grid' } },
  },
  button: {
    label: 'Button', hint: 'A link that looks like a button.', group: 'basic',
    props: { label: text(32), link: LINK },
    styles: { kind: en('main', 'secondary', 'text'), align: ALIGN },
    defaults: { props: { label: 'Plan your visit', link: '/plan-your-visit' }, style: {} },
  },
  spacer: {
    label: 'Spacer', hint: 'Empty space between two blocks. Small, medium or large.', group: 'basic',
    props: {},
    styles: { size: en('s', 'm', 'l') },
    defaults: { props: {}, style: { size: 'm' } },
  },
  icon: {
    label: 'Icon', hint: 'A small symbol, with a few words under it if you like.', group: 'basic',
    props: { name: en(...ICON_NAMES), caption: text(60) },
    styles: { size: en('s', 'm', 'l'), align: ALIGN },
    defaults: { props: { name: 'heart', caption: '' }, style: { size: 'm' } },
  },
  divider: {
    label: 'Divider', hint: 'A thin line, or just some space.', group: 'basic',
    props: {},
    styles: { look: en('line', 'space'), size: en('s', 'm', 'l') },
    defaults: { props: {}, style: {} },
  },
  columns: {
    label: 'Columns', hint: 'Two to four blocks side by side; they stack on a phone.', group: 'layout',
    props: { ratio: en(...Object.keys(COLUMN_RATIOS)), cols: { k: 'cols' } },
    styles: { valign: en('top', 'center') },
    defaults: { props: { ratio: '1-1', cols: [[], []] }, style: {} },
  },
};

// ---------------------------------------------------------------- small checks

const CONTROL = /[\x00-\x1f\x7f-\x9f\u{200b}-\u{200f}\u{202a}-\u{202e}\u{2066}-\u{2069}\u{feff}]/gu;
// Same, but a line break survives (rich text keeps its \n).
const CONTROL_KEEP_NL = /[\x00-\x09\x0b-\x1f\x7f-\x9f\u{200b}-\u{200f}\u{202a}-\u{202e}\u{2066}-\u{2069}\u{feff}]/gu;
// Own-property lookups only: a stored type, layout or colour named constructor or __proto__ is simply unknown.
export const has = (obj, key) => typeof key === 'string' && Object.hasOwn(obj, key);
// Bytes as stored (a 3-byte character counts 3), the same in Node and the browser.
export const byteLength = (s) => new TextEncoder().encode(s).length;
// A length cut that never leaves half a character: a high surrogate left at the end of the cut (its pair was cut off) is dropped.
export const cutText = (s, n) => {
  const t = s.slice(0, Math.max(0, n));
  const c = t.charCodeAt(t.length - 1);
  return t.length && c >= 0xd800 && c <= 0xdbff ? t.slice(0, -1) : t;
};
export const cleanText = (s, max) => cutText(String(s ?? '').replace(/[\r\n\t]+/g, ' ').replace(CONTROL, '').trim(), max);

// A link is kept only when it is one of: https:, mailto:, tel:, a path on this site, or an #anchor.
// Anything else (javascript:, data:, http:, //host, backslashes, spaces, control characters) becomes ''.
export function cleanLink(v) {
  if (typeof v !== 'string') return '';
  const s = v.trim();
  if (!s || s.length > 500 || /[\x00-\x20\x7f-\x9f\\<>"'`\u{2028}\u{2029}]/u.test(s)) return '';
  if (/^#[A-Za-z0-9_-]{1,60}$/.test(s)) return s;
  if (/^\/(?!\/)[A-Za-z0-9\-_./%?=&#~+,;:@!$*()]*$/.test(s)) return s;
  if (/^mailto:[^\s@]{1,100}@[^\s@]{1,100}$/i.test(s)) return s;
  if (/^tel:\+?[0-9().-]{3,30}$/i.test(s)) return s;
  if (/^https:\/\//i.test(s)) {
    try {
      const u = new URL(s);
      if (u.protocol === 'https:' && u.hostname && !u.username && !u.password) return s;
    } catch { /* not a link */ }
  }
  return '';
}
// An address on another website (opens in a new tab); site paths, anchors, mail and phone stay put.
export const isExternal = (link) => /^https:\/\//i.test(link);

// What the server will name a picture (never the client's file name).
export const ASSET_NAME = /^[a-z0-9-]{1,80}$/;
export const isId = (s) => typeof s === 'string' && /^[a-z0-9]{6,12}$/.test(s);
export const isSlug = (s) => typeof s === 'string' && s.length <= LIMITS.slug && /^[a-z0-9]+(-[a-z0-9]+)*(\/[a-z0-9]+(-[a-z0-9]+)*)?$/.test(s);
// First path segments the site must never use (they belong to the Hub or to the site machinery).
export const RESERVED_SLUGS = ['api', 'site-api', 'site-preview', 'uploads', 'site', 'robots.txt', 'sitemap.xml', 'app', 'login', 'favicon.ico', 'site.css', 'theme.css'];
export const slugProblem = (slug) => {
  if (slug === '') return '';
  if (!isSlug(slug)) return 'Use lower-case letters, numbers and dashes, with at most one “/” (for example locations/north).';
  if (RESERVED_SLUGS.includes(slug.split('/')[0])) return 'That address is reserved. Please choose another.';
  return '';
};
export const slugify = (s) => String(s ?? '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);

// Ids are assigned here when missing, invalid or repeated, so a saved page always has unique ones.
export function freshId(used) {
  for (let n = used.size; ; n++) {
    const id = `z${n.toString(36).padStart(5, '0')}`;
    if (!used.has(id)) return id;
  }
}

// ---------------------------------------------------------------- rich text

// Model: an array of nodes. { k: 'p' | 'h3' | 'h4', runs: [run] } or { k: 'ul' | 'ol', items: [[run]] },
// where a run is { t, b?, i?, href? }. Never HTML; the renderer escapes each run.
export function cleanRich(v, note = () => {}) {
  if (!Array.isArray(v)) return [];
  let budget = LIMITS.richText;
  const runs = (list) => {
    const out = [];
    for (const r of Array.isArray(list) ? list.slice(0, LIMITS.richRuns) : []) {
      if (!r || typeof r !== 'object') continue;
      const t = cutText(String(r.t ?? '').replace(/\r\n?/g, '\n').replace(CONTROL_KEEP_NL, ''), Math.min(LIMITS.runText, Math.max(0, budget)));
      if (!t) continue;
      budget -= t.length;
      const run = { t };
      if (r.b === true) run.b = true;
      if (r.i === true) run.i = true;
      if (typeof r.href === 'string' && r.href) {
        const href = cleanLink(r.href);
        if (href) run.href = href; else note('A link that isn’t allowed was removed.');
      }
      out.push(run);
    }
    return out;
  };
  const nodes = [];
  for (const n of v.slice(0, LIMITS.richNodes)) {
    if (!n || typeof n !== 'object') continue;
    if (n.k === 'p' || n.k === 'h3' || n.k === 'h4') {
      const r = runs(n.runs);
      if (r.length) nodes.push({ k: n.k, runs: r });
    } else if (n.k === 'ul' || n.k === 'ol') {
      const items = (Array.isArray(n.items) ? n.items.slice(0, LIMITS.richItems) : []).map(runs).filter((r) => r.length);
      if (items.length) nodes.push({ k: n.k, items });
    }
  }
  return nodes;
}
export const richPlain = (nodes) => (Array.isArray(nodes) ? nodes : []).flatMap((n) => (n.runs ? [n.runs] : n.items || [])).map((r) => r.map((x) => x.t).join('')).join('\n');

// ---------------------------------------------------------------- the validator

const blankDoc = () => ({ v: 1, sections: [] });
export const countBlocks = (blocks) => blocks.reduce((n, b) => n + 1 + (b.type === 'columns' ? b.props.cols.reduce((m, c) => m + c.length, 0) : 0), 0);

// cleanDoc(doc, ctx) → { doc, problems }. Unknown types, props and styles are dropped, enums checked,
// strings cut, links filtered, limits enforced. ctx: { assets: [names], campuses: [ids] } says what exists.
// The editor (which can't know what exists) passes { keepAssetNames: true }: a well-formed picture name is kept and
// the server, which can check, decides. Without it (the server) an unknown name is dropped.
export function cleanDoc(input, ctx = {}) {
  const problems = [];
  const note = (m) => { if (!problems.includes(m) && problems.length < 20) problems.push(m); };
  if (!input || typeof input !== 'object' || Array.isArray(input)) { note('That page wasn’t in a form we could read.'); return { doc: blankDoc(), problems }; }
  const assets = new Set(ctx.assets || []);
  const knownAsset = (a) => assets.has(a) || (ctx.keepAssetNames === true && ASSET_NAME.test(a));
  const used = new Set();
  const take = (id) => {
    if (isId(id) && !used.has(id)) { used.add(id); return id; }
    const f = freshId(used); used.add(f); return f;
  };
  let total = 0;

  const cleanBlock = (b, inColumns) => {
    if (!b || typeof b !== 'object' || !has(BLOCKS, b.type)) { note('Something we don’t recognise was removed.'); return null; }
    if (total >= LIMITS.blocksPerPage) { note(`A page can hold ${LIMITS.blocksPerPage} blocks, so the rest were left out.`); return null; }
    const def = BLOCKS[b.type];
    if (b.type === 'columns' && inColumns) { note('Columns can’t go inside columns, so they were removed.'); return null; }
    total++;
    const props = {};
    const src = b.props && typeof b.props === 'object' ? b.props : {};
    for (const [name, kind] of Object.entries(def.props)) {
      const v = src[name];
      if (kind.k === 'text') props[name] = cleanText(v, kind.max);
      else if (kind.k === 'rich') props[name] = cleanRich(v, note);
      else if (kind.k === 'link') { props[name] = cleanLink(v); if (v && !props[name]) note('A link that isn’t allowed was removed.'); }
      else if (kind.k === 'asset') { const a = typeof v === 'string' ? v : ''; props[name] = knownAsset(a) ? a : ''; if (a && !props[name]) note('A picture that no longer exists was removed.'); }
      else if (kind.k === 'photos') {
        // Up to 24 photos, each a known picture and a short description (kept as typed; blank falls back to the photo's own).
        const list = [];
        for (const it of Array.isArray(v) ? v : []) {
          if (!it || typeof it !== 'object' || typeof it.asset !== 'string') continue;
          if (!knownAsset(it.asset)) { note('A picture that no longer exists was removed.'); continue; }
          if (list.length >= LIMITS.galleryPhotos) { note(`A gallery can hold ${LIMITS.galleryPhotos} photos, so the rest were left out.`); break; }
          list.push({ asset: it.asset, alt: cleanText(it.alt, 200) });
        }
        props[name] = list;
      }
      else if (kind.k === 'enum') props[name] = kind.values.includes(v) ? v : def.defaults.props[name];
      else if (kind.k === 'bool') props[name] = v === true;
      else if (kind.k === 'cols') {
        const want = has(COLUMN_RATIOS, props.ratio) ? COLUMN_RATIOS[props.ratio] : 2;
        const cols = Array.from({ length: want }, () => []);
        (Array.isArray(v) ? v : []).forEach((col, i) => {
          for (const child of Array.isArray(col) ? col.slice(0, LIMITS.blocksPerSection) : []) {
            const c = cleanBlock(child, true);
            if (c) cols[Math.min(i, want - 1)].push(c);
          }
        });
        props[name] = cols;
      }
    }
    const style = {};
    const ssrc = b.style && typeof b.style === 'object' ? b.style : {};
    for (const [name, kind] of Object.entries(def.styles)) if (kind.values.includes(ssrc[name])) style[name] = ssrc[name];
    return { id: take(b.id), type: b.type, props, style };
  };

  const sections = [];
  for (const s of Array.isArray(input.sections) ? input.sections : []) {
    if (!s || typeof s !== 'object') continue;
    if (sections.length >= LIMITS.sections) { note(`A page can hold ${LIMITS.sections} sections, so the rest were left out.`); break; }
    const blocks = [];
    for (const b of Array.isArray(s.blocks) ? s.blocks : []) {
      if (blocks.length >= LIMITS.blocksPerSection) { note(`A section can hold ${LIMITS.blocksPerSection} blocks, so the rest were left out.`); break; }
      const c = cleanBlock(b, false);
      if (c) blocks.push(c);
    }
    const variant = has(SECTION_VARIANTS, s.variant) ? s.variant : 'stack';
    const sec = {
      id: take(s.id), variant, scheme: has(SCHEMES, s.scheme) ? s.scheme : 'light',
      space: SPACES.includes(s.space) ? s.space : 'm', width: WIDTHS.includes(s.width) ? s.width : 'normal',
      anchor: typeof s.anchor === 'string' && /^[a-z0-9-]{1,40}$/.test(s.anchor) ? s.anchor : '', blocks,
    };
    if (typeof s.template === 'string' && /^[a-z0-9-]{1,40}$/.test(s.template)) sec.template = s.template;
    const bg = s.bg && typeof s.bg === 'object' ? s.bg : {};
    if (SECTION_VARIANTS[variant].bg && typeof bg.asset === 'string' && knownAsset(bg.asset)) {
      const f = Array.isArray(bg.focal) ? bg.focal : [];
      const pct = (n) => (Number.isInteger(n) && n >= 0 && n <= 100 ? n : 50);
      const o = bg.overlay && typeof bg.overlay === 'object' ? bg.overlay : {};
      sec.bg = { asset: bg.asset, focal: [pct(f[0]), pct(f[1])], overlay: { tone: OVERLAY_TONES.includes(o.tone) ? o.tone : 'scheme', opacity: Number.isInteger(o.opacity) && o.opacity >= 0 && o.opacity <= 80 ? o.opacity : 40 } };
    }
    sections.push(sec);
  }
  return { doc: { v: 1, sections }, problems };
}

// Things to fix before a page goes public, in plain words (W8 shows them at Publish). Not errors the
// server refuses on save: an unfinished draft is fine.
// `assets` (optional, name -> { description, decorative }) lets a photo's own description count: a picture block is fine when
// its photo has one.
export function publishWarnings(doc, assets = {}) {
  const out = [];
  const known = (name) => (has(assets, name) ? assets[name] : null);
  const walk = (blocks, where) => {
    for (const b of blocks) {
      if (b.type === 'columns') b.props.cols.forEach((c) => walk(c, where));
      if (b.type === 'image' && b.props.asset && !b.props.decorative && !b.props.alt && !(known(b.props.asset)?.decorative || known(b.props.asset)?.description)) out.push(`${where}: a picture needs a short description (or mark it as decoration).`);
      if (b.type === 'gallery') {
        const photos = b.props.photos || [];
        if (photos.some((p) => !p.alt && !known(p.asset)?.description)) out.push(`${where}: every photo in a gallery needs a short description.`);
        if (photos.length && photos.length < LIMITS.galleryMin) out.push(`${where}: a gallery looks best with ${LIMITS.galleryMin} or more photos.`);
      }
      if (b.type === 'button' && !b.props.link) out.push(`${where}: the “${b.props.label || 'Button'}” button has nowhere to go yet.`);
      if (b.type === 'button' && !b.props.label) out.push(`${where}: a button has no words on it.`);
      const words = b.type === 'heading' ? `${b.props.text} ${b.props.eyebrow}` : b.type === 'text' ? richPlain(b.props.body) : b.type === 'button' ? b.props.label : '';
      if (/\[[^\]]{2,}\]/.test(words)) out.push(`${where}: some words are still in [square brackets], waiting for you to replace them.`);
    }
  };
  (doc?.sections || []).forEach((s, i) => {
    walk(s.blocks, `Section ${i + 1}`);
    // Words over a photo are read through a cover; a very light one can leave them hard to read.
    if (s.bg?.asset && (s.bg.overlay?.opacity ?? 40) < 25) out.push(`Section ${i + 1}: the cover over the background photo is very light, so the words on it may be hard to read.`);
  });
  return [...new Set(out)];
}

// ---------------------------------------------------------------- starter pages

const P = (...runs) => ({ k: 'p', runs: runs.map((r) => (typeof r === 'string' ? { t: r } : r)) });
const H = (t, size, extra = {}) => ({ type: 'heading', props: { text: t, ...extra }, style: size ? { size } : {} });
const T = (...nodes) => ({ type: 'text', props: { body: nodes.map((n) => (typeof n === 'string' ? P(n) : n)) }, style: {} });
const TL = (s) => ({ type: 'text', props: { body: [P(s)] }, style: { size: 'lead' } });
const B = (label, link, kind = 'main') => ({ type: 'button', props: { label, link }, style: { kind } });
const SEC = (variant, scheme, blocks, extra = {}) => ({ variant, scheme, blocks, ...extra });
const IMG = () => ({ type: 'image', props: { alt: '', decorative: false }, style: { shape: '4-3' } });
const COLS = (ratio, ...cols) => ({ type: 'columns', props: { ratio, cols }, style: {} });
const LIST = (kind, ...items) => ({ k: kind, items: items.map((t) => [{ t }]) });
const CTA = (title, line, label, link = '/plan-your-visit') => SEC('centered', 'dark', [H(title, 'l', {}), TL(line), B(label, link)], { template: 'cta' });
const HERO = (title, line, ...buttons) => SEC('hero', 'brand', [H(title, 'xl'), TL(line), ...buttons], { template: 'hero' });

// Starter pages follow design.md section 6. {church} and {campus} are filled in when a page is made.
// Anything in [square brackets] is a placeholder the church replaces; it stops a page from publishing
// until it is gone. No doctrine is written for anyone.
export const PAGE_TEMPLATES = {
  blank: { title: 'Blank page', slug: null, blurb: 'An empty page to build from.', sections: [SEC('stack', 'light', [H('A heading'), T('Write something here.')])] },
  home: {
    title: 'Home', slug: '', blurb: 'The front door: a welcome, when to come and what to do next.',
    sections: [
      HERO('Welcome to {church}', '[One or two sentences: who you are, where you meet and when.]', B('Plan your visit', '/plan-your-visit'), B('Find a campus', '/times-and-locations', 'secondary')),
      SEC('stack', 'light', [H('Sundays', 'l'), T('[Add your service times, for example: Sundays at 9:00 and 10:45 am, with the campus and address.]')], { template: 'times' }),
      SEC('stack', 'alt', [COLS('1-1', [H('Who we are', 'l'), T('[Two or three sentences about your church: how long you have met, who comes, and what a Sunday is like.]')], [IMG()])], { template: 'welcome' }),
      SEC('centered', 'brand', [H('Visiting for the first time?', 'l'), TL('Tell us you’re coming and someone will meet you, show you where to park and help with kids.'), B('Plan your visit', '/plan-your-visit')], { template: 'plan-your-visit' }),
      SEC('stack', 'light', [H('Kids on Sunday', 'l'), T('Classes run during the service. [Say which ages, and where to check in.]'), B('About kids', '/kids', 'secondary')], { template: 'kids' }),
      SEC('stack', 'alt', [H('Latest messages', 'l'), B('Watch online', '/watch', 'secondary')], { template: 'watch' }),
      CTA('This Sunday', '[Add your next service, for example: Sunday at 10:45 am at the main campus.]', 'Plan your visit'),
    ],
  },
  'what-we-believe': {
    title: 'What we believe', slug: 'what-we-believe', blurb: 'A place for your church’s own words. We don’t write beliefs for you.',
    sections: [
      HERO('What we believe', '[One sentence introducing what follows.]'),
      SEC('stack', 'light', [T('[Paste or write what your church believes here. If your current website has a beliefs page, you can copy it in.]')], { width: 'narrow' }),
      CTA('Questions about what we believe?', 'Visit on a Sunday, or get in touch.', 'Plan your visit'),
    ],
  },
  'plan-your-visit': {
    title: 'Plan your visit', slug: 'plan-your-visit', blurb: 'What to expect on a first Sunday.',
    sections: [
      HERO('Plan your visit', 'What to expect on a Sunday, and how to tell us you’re coming.'),
      SEC('stack', 'light', [
        COLS('1-1', [H('1. Find us', 'm'), T('[Add your campus addresses and a parking tip, for example “Park near the main entrance; guest spaces are marked”.]')], [H('2. Come on in', 'm'), T('[Say who greets people at the door and where to go first.]')]),
        COLS('1-1', [H('3. Bring the kids', 'm'), T('Check-in is quick, and kids head to classes made for their age. [Add one line about where to check in.]')], [H('4. Stay and say hello', 'm'), T('After the service, we’d love to meet you. [Add where guests can go, for example a welcome desk.]')]),
      ]),
      SEC('stack', 'alt', [
        H('Questions people ask', 'l'),
        H('What should I wear?', 'm'), T('Whatever you’re comfortable in. You’ll see everything from jeans to dresses.'),
        H('How long is the service?', 'm'), T('[About 75 minutes.]'),
        H('Is there something for my kids?', 'm'), T('Yes. [One line on ages and classes.]'),
        H('Do I have to do anything?', 'm'), T('Not at all. Come, sit back and take it in.'),
      ], { width: 'narrow' }),
      SEC('centered', 'light', [H('Let us know you’re coming', 'l'), TL('Tell us when you’re coming and who is with you.'), T('[The plan-your-visit form goes here once forms are added to the website builder.]')], { template: 'plan-form' }),
    ],
  },
  'times-and-locations': {
    title: 'Times and locations', slug: 'times-and-locations', blurb: 'Where and when, for each campus.',
    sections: [
      HERO('Times and locations', 'Join us in person on Sunday, at the campus nearest you.'),
      SEC('stack', 'light', [H('{church}', 'l'), T('[For each campus add its name, service times and address.]')]),
      CTA('Not sure which campus?', 'We’re happy to help you choose.', 'Plan your visit'),
    ],
  },
  campus: {
    title: '{campus}', slug: null, campus: true, blurb: 'One page for a campus: its welcome, times and address.',
    sections: [
      HERO('{church} {campus}', 'Sundays at [times].'),
      SEC('stack', 'light', [COLS('1-1', [H('About the {campus} campus', 'l'), T('[A few plain lines about this campus: the building, the people, what a Sunday is like. Add your campus pastor’s photo and name.]')], [IMG()])]),
      SEC('stack', 'alt', [H('Find us', 'l'), T('[Address and parking]')], { template: 'find-us' }),
      CTA('Coming this Sunday?', 'Tell us and we’ll look out for you.', 'Plan your visit'),
    ],
  },
  kids: {
    title: 'Kids', slug: 'kids', blurb: 'What kids’ ministry looks like, and how safe it is.',
    sections: [
      HERO('Kids', '[Which ages have classes, and when.]'),
      SEC('stack', 'light', [COLS('1-1-1',
        [H('Classes for every age', 'm'), T('[Describe your classes, for example: babies and toddlers, preschool, and elementary, with what a typical morning looks like.]')],
        [H('Easy check-in', 'm'), T('Checking in takes a minute. [Describe how it works at your church: where to go, what you’ll receive and how pick-up works.]')],
        [H('Keeping kids safe', 'm'), T('[List the safety measures your church has in place, in your own words.]')])]),
      CTA('Coming with kids this Sunday?', 'Tell us the ages and we’ll have check-in ready.', 'Plan your visit'),
    ],
  },
  ministries: {
    title: 'Ministries', slug: 'ministries', blurb: 'Ways to grow, belong and serve.',
    sections: [
      HERO('Ministries', 'Ways to take part beyond Sunday.'),
      SEC('stack', 'light', [COLS('1-1-1',
        [H('[Ministry name]', 'm'), T('[One line about who it’s for and when it meets.]')],
        [H('[Ministry name]', 'm'), T('[One line about who it’s for and when it meets.]')],
        [H('[Ministry name]', 'm'), T('[One line about who it’s for and when it meets.]')])]),
      SEC('stack', 'alt', [H('Groups', 'l'), T('[Say what groups are, when they meet and how to join one.]'), B('Ask about groups', '/contact', 'secondary')], { template: 'groups' }),
      CTA('Not sure where to start?', 'Visit on a Sunday and ask anyone.', 'Plan your visit'),
    ],
  },
  about: {
    title: 'About', slug: 'about', blurb: 'Your story and the people to meet.',
    sections: [
      HERO('About {church}', '[One sentence: who you are and who leads you.]'),
      SEC('stack', 'light', [H('Our story', 'l'), T('[Tell your church’s story in a few sentences: how it began and what you hope for your community.]')], { width: 'narrow' }),
      SEC('stack', 'alt', [H('Our team', 'l'), COLS('1-1-1', [IMG(), H('[Name]', 'm'), T('[Role]')], [IMG(), H('[Name]', 'm'), T('[Role]')], [IMG(), H('[Name]', 'm'), T('[Role]')])], { template: 'leadership' }),
      CTA('Visit us', 'Come on a Sunday, or get in touch.', 'Plan your visit'),
    ],
  },
  contact: {
    title: 'Contact', slug: 'contact', blurb: 'How to reach the church.',
    sections: [
      HERO('Contact', 'How to reach {church}.'),
      SEC('stack', 'light', [H('Where to find us', 'l'), T('[Campus name and address]', '[Phone]', '[Email]', '[Office hours]')], { width: 'narrow' }),
    ],
  },
  give: {
    title: 'Give', slug: 'give', blurb: 'Ways to give.',
    sections: [
      HERO('Give', '[Say what giving supports at {church}.]'),
      SEC('centered', 'light', [H('Give online', 'l'), TL('Online giving is handled by [your giving provider].'), B('Give online', '[Add the link to your giving page]')], { template: 'giving' }),
      SEC('stack', 'alt', [H('Other ways to give', 'l'), { type: 'text', props: { body: [LIST('ul', 'Online, any time', 'In person on Sunday [where]', '[By post: address]')] }, style: {} }], { width: 'narrow' }),
    ],
  },
  watch: {
    title: 'Watch', slug: 'watch', blurb: 'Messages to watch online.',
    sections: [
      HERO('Watch online', 'Live on Sundays at [time], and recent messages below.'),
      SEC('stack', 'light', [H('Recent messages', 'l'), T('[Your latest messages appear here once the message blocks are added to the website builder.]')]),
      CTA('Visit in person', 'Services are every Sunday.', 'Plan your visit'),
    ],
  },
};
// The set "Create my starter pages" builds (the campus page is made once per campus when there are two or more).
// In the order the church's menu should show them (the page list follows it).
export const STARTER_SET = ['home', 'plan-your-visit', 'times-and-locations', 'kids', 'ministries', 'about', 'watch', 'give', 'contact', 'what-we-believe'];

// buildTemplate(id, { church, campus }) → a cleaned page document. Deterministic: ids are assigned in order.
export function buildTemplate(id, vars = {}) {
  if (!has(PAGE_TEMPLATES, id)) return null;
  const t = PAGE_TEMPLATES[id];
  const fill = (v) => (typeof v === 'string' ? v.replace(/\{church\}/g, () => vars.church || 'our church').replace(/\{campus\}/g, () => vars.campus || 'our campus') : Array.isArray(v) ? v.map(fill) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, fill(x)])) : v);
  const withDefaults = (b) => ({ ...b, props: { ...BLOCKS[b.type].defaults.props, ...b.props, ...(b.type === 'columns' ? { cols: b.props.cols.map((c) => c.map(withDefaults)) } : {}) } });
  const doc = fill({ v: 1, sections: t.sections.map((s) => ({ ...s, blocks: s.blocks.map(withDefaults) })) });
  return cleanDoc(doc).doc;
}
export const templateTitle = (id, vars = {}) => String(has(PAGE_TEMPLATES, id) ? PAGE_TEMPLATES[id].title : '').replace(/\{campus\}/g, () => vars.campus || 'Campus').replace(/\{church\}/g, () => vars.church || 'Church');

// ---------------------------------------------------------------- words for the editor (W3)

// Plain-English names for every field and choice, so the side panel can be drawn from the registry alone.
// Keyed by block type, then prop or style name. `values` names the choices of an enum.
export const FIELDS = {
  heading: {
    text: { label: 'Heading' }, eyebrow: { label: 'Small line above (optional)' },
    size: { label: 'Size', values: { s: 'Small', m: 'Medium', l: 'Large', xl: 'Extra large' } },
    align: { label: 'Alignment', values: { left: 'Left', center: 'Centre' } },
  },
  text: {
    body: { label: 'Words', hint: 'Leave a blank line between paragraphs. Start a line with “- ” for a bullet or “1. ” for a numbered list, or “### ” for a small heading. **bold**, *italic* and [a link](https://example.org) work too.' },
    size: { label: 'Size', values: { normal: 'Normal', lead: 'Large', small: 'Small' } },
    align: { label: 'Alignment', values: { left: 'Left', center: 'Centre' } },
  },
  image: {
    asset: { label: 'Picture' }, alt: { label: 'Describe the picture', hint: 'For people who can’t see it, for example “Families talking in the lobby after the service”. Leave it empty to use the photo’s own description.' },
    decorative: { label: 'This picture is only decoration' }, caption: { label: 'Caption (optional)' }, link: { label: 'Where it goes (optional)' },
    shape: { label: 'Shape', values: { auto: 'As it is', square: 'Square', '4-3': 'Landscape (4:3)', '16-9': 'Wide (16:9)', '3-4': 'Portrait (3:4)', circle: 'Circle' } },
    align: { label: 'Alignment', values: { left: 'Left', center: 'Centre' } },
  },
  gallery: {
    photos: { label: 'Photos' },
    layout: { label: 'Layout', values: { grid: 'Grid', mosaic: 'Mosaic', strip: 'Strip (scrolls sideways)' } },
  },
  button: {
    label: { label: 'Words on the button' }, link: { label: 'Where it goes', hint: 'A page on this site (like /kids), a web address starting with https://, mailto:, tel:, or #a-section.' },
    kind: { label: 'Look', values: { main: 'Main button', secondary: 'Quieter button', text: 'Text link' } },
    align: { label: 'Alignment', values: { left: 'Left', center: 'Centre' } },
  },
  spacer: {
    size: { label: 'Size', values: { s: 'Small', m: 'Medium', l: 'Large' } },
  },
  icon: {
    name: { label: 'Symbol', values: ICON_CHOICES }, caption: { label: 'Words under it (optional)' },
    size: { label: 'Size', values: { s: 'Small', m: 'Medium', l: 'Large' } },
    align: { label: 'Alignment', values: { left: 'Left', center: 'Centre' } },
  },
  divider: {
    look: { label: 'Look', values: { line: 'A thin line', space: 'Just space' } },
    size: { label: 'Size', values: { s: 'Small', m: 'Medium', l: 'Large' } },
  },
  columns: {
    ratio: { label: 'Columns', values: { '1-1': 'Two, equal', '1-2': 'Two, narrow then wide', '2-1': 'Two, wide then narrow', '1-1-1': 'Three, equal', '1-1-1-1': 'Four, equal' } },
    valign: { label: 'Line up', values: { top: 'At the top', center: 'In the middle' } },
  },
};
export const SECTION_FIELDS = {
  variant: { label: 'Layout', values: Object.fromEntries(Object.entries(SECTION_VARIANTS).map(([k, v]) => [k, v.label])) },
  scheme: { label: 'Colours', values: SCHEMES },
  space: { label: 'Space above and below', values: { s: 'Tight', m: 'Normal', l: 'Roomy' } },
  width: { label: 'Width of the content', values: { narrow: 'Narrow', normal: 'Normal', wide: 'Wide', full: 'Full width' } },
  anchor: { label: 'Jump-to name (optional)', hint: 'Lower-case letters, numbers and dashes. A button can then link to #this-name.' },
};

// A fresh block of one type, with the editor's starting words (no ids: the editor gives them).
export const newBlock = (type) => {
  const d = has(BLOCKS, type) ? BLOCKS[type].defaults : null;
  return d ? { type, props: structuredClone(d.props), style: structuredClone(d.style) } : null;
};

// Ready-made sections the editor can add. Wording is plain; anything in [brackets] is for the church to fill in.
export const SECTION_TEMPLATES = {
  welcome: { category: 'Start here', label: 'Big welcome', hint: 'A large headline, one line under it and a button, on the brand colour. For the top of a page.',
    keywords: 'hero banner top headline opening',
    sample: HERO('Welcome to {church}', 'Join us on Sunday. There is a seat for you, and we would love to meet you.', B('Plan your visit', '/plan-your-visit')),
    section: HERO('[Your headline]', '[One sentence about who you are and who is welcome.]', B('Plan your visit', '/plan-your-visit')) },
  'heading-text': { category: 'Basics', label: 'Heading and text', hint: 'A heading with a paragraph under it.',
    keywords: 'title paragraph words text',
    sample: SEC('stack', 'light', [H('Who we are', 'l'), T('{church} is a church family that meets every Sunday. Visit once and see what a morning with us is like.')]),
    section: SEC('stack', 'light', [H('A heading', 'l'), T('Write something here.')]) },
  'text-picture': { category: 'About', label: 'Text beside a picture', hint: 'Words on one side, a picture on the other. They stack on a phone.',
    keywords: 'photo image picture side by side',
    sample: SEC('stack', 'alt', [COLS('1-1', [H('Our story', 'l'), T('{church} began with a few families meeting in a home. Today we meet on Sunday mornings and everyone is welcome.')], [IMG()])]),
    section: SEC('stack', 'alt', [COLS('1-1', [H('A heading', 'l'), T('Write something here.')], [IMG()])]) },
  'three-columns': { category: 'Basics', label: 'Three columns', hint: 'Three short pieces side by side, each with a heading and a few words.',
    keywords: 'columns grid three side by side',
    sample: SEC('stack', 'light', [COLS('1-1-1', [H('Sundays', 'm'), T('Services start at 10:00 am.')], [H('Kids', 'm'), T('Classes for every age run during the service.')], [H('Groups', 'm'), T('Small groups meet during the week.')])]),
    section: SEC('stack', 'light', [COLS('1-1-1', [H('First', 'm'), T('A few words.')], [H('Second', 'm'), T('A few words.')], [H('Third', 'm'), T('A few words.')])]) },
  invitation: { category: 'Next steps', label: 'Invitation band', hint: 'A short, centred invitation with one button, on the brand colour.',
    keywords: 'call to action band button invite',
    sample: SEC('centered', 'brand', [H('This Sunday', 'l'), TL('Tell us you are coming and someone will say hello at the door.'), B('Plan your visit', '/plan-your-visit')]),
    section: SEC('centered', 'brand', [H('[A short invitation]', 'l'), TL('[One or two sentences.]'), B('Plan your visit', '/plan-your-visit')]) },
  'next-step': { category: 'Next steps', label: 'Next step', hint: 'A dark, centred band that points to one next step.',
    keywords: 'call to action dark button next step',
    sample: CTA('Visiting for the first time?', 'Tell us you are coming and we will save you a seat.', 'Plan your visit'),
    section: CTA('[The next step]', '[One line that says what happens next.]', 'Plan your visit') },
  blank: { category: 'Basics', label: 'Empty section', hint: 'Nothing in it yet; add blocks one at a time.', keywords: 'nothing empty blank',
    sample: SEC('stack', 'light', []),
    section: SEC('stack', 'light', []) },
};
// The groups the section picker shows, in order (design.md 5.3; empty groups are left out).
export const SECTION_CATEGORIES = ['Start here', 'About', 'Next steps', 'Basics'];

// A section's name in lists, the panel and the canvas: its kind and first heading (“Big welcome · Welcome to X”),
// or “Section 3” when it has neither.
export const sectionName = (sec, n) => {
  const find = (blocks) => {
    for (const b of blocks) {
      if (b.type === 'heading' && b.props.text) return b;
      if (b.type === 'columns') for (const c of b.props.cols) { const h = find(c); if (h) return h; }
    }
    return null;
  };
  const head = find(sec.blocks);
  let words = head ? String(head.props.text).replace(/\s+/g, ' ').trim() : '';
  if (words.length > 40) { const cut = words.slice(0, 40); words = `${cut.slice(0, Math.max(cut.lastIndexOf(' '), 12)).trimEnd()}…`; } // on a word boundary
  const kind = sec.variant === 'hero' ? 'Big welcome' : '';
  return [kind, words].filter(Boolean).join(' · ') || `Section ${n + 1}`;
};
export const firstHeadingId = (sec) => {
  const find = (blocks) => {
    for (const b of blocks) {
      if (b.type === 'heading' && b.props.text) return b.id;
      if (b.type === 'columns') for (const c of b.props.cols) { const h = find(c); if (h) return h; }
    }
    return null;
  };
  return find(sec.blocks);
};
