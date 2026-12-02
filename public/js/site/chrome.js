// The site's header and footer (R8): the church's name or logo and its menu at the top, its contact details, social links, app links
// and small print at the bottom. Site chrome, not part of any page's document (like the announcement bar), so it is drawn around the
// page and the editor's canvas redraws only `main`. Pure: values in, HTML out, every string escaped by the shared `html` tag, and every
// link and contact value is checked again here (settings are checked on save, but a stored value is never trusted).
// opts: { base: '/site-preview' } goes in front of this site's own links; { inert: true } (the editor's canvas) makes it all
// non-interactive so a click can never leave the page being edited; { current: 'plan-your-visit' } marks the page being shown;
// { year } is the copyright year (passed in, never read from the clock here).
import { html, raw } from '../escape.js';
import { cleanLink, isExternal, cleanText } from './registry.js';
import { SOCIALS, APPS, SITE_LIMITS, httpsUrl, PHONE, EMAIL } from './site-settings.js';
import { assetUrl } from './render.js';

const pick = (v, list, fallback) => (Object.hasOwn(list, v) ? v : fallback);
const HEADERS = { classic: 1, centred: 1, minimal: 1 };
const FOOTERS = { columns: 1, centred: 1, big: 1, minimal: 1 };
const TONES = { dark: 1, brand: 1, alt: 1, light: 1 };
const baseOf = (opts) => (typeof opts.base === 'string' && /^\/[a-z0-9-]*$/.test(opts.base) ? opts.base : '');
const inertAttr = (opts) => (opts.inert === true ? raw(' inert') : '');

// The logo as an image that names the link it sits in (so a screen reader says the site's name), or the site's name as words.
function brand(general, name, assets, base, cls) {
  const a = general.logo && assets && Object.hasOwn(assets, general.logo) && assets[general.logo] && typeof assets[general.logo] === 'object' ? assets[general.logo] : null;
  const inner = a && /^[a-z0-9-]{1,80}$/.test(general.logo)
    ? html`<img class="${cls}-logo" src="${assetUrl(general.logo, a.small ? 800 : 1920, a)}"${Number.isInteger(a.width) && Number.isInteger(a.height) && a.width > 0 && a.height > 0 ? raw(` width="${a.width}" height="${a.height}"`) : ''} alt="${name}">`
    : html`<span class="${cls}-name">${name}</span>`;
  return html`<a class="${cls}-brand" href="${base}/">${inner}</a>`;
}

// A menu entry's link: a site path (checked like every link) under the preview's base.
const here = (href, base) => { const l = cleanLink(href); return l && l.startsWith('/') ? base + l : ''; };
const isCurrent = (href, current) => (typeof current === 'string' ? (href === '/' ? current === '' : href === `/${current}`) : false);
const link = (e, base, current) => {
  const h = here(e.href, base);
  const label = cleanText(e.label, 60);
  if (!h || !label) return '';
  return html`<li><a href="${h}"${isCurrent(e.href, current) ? raw(' aria-current="page"') : ''}>${label}</a></li>`;
};
const menuItems = (menu, base, current) => {
  const items = Array.isArray(menu?.items) ? menu.items.slice(0, 8) : [];
  const out = [];
  if (menu?.home) out.push(link(menu.home, base, current));
  for (const it of items) {
    if (Array.isArray(it?.children)) {
      const kids = it.children.slice(0, 8).map((c) => link(c, base, current)).filter(Boolean);
      const label = cleanText(it.label, 40);
      if (kids.length && label) out.push(html`<li class="hd-folder"><details><summary>${label}</summary><ul>${kids}</ul></details></li>`);
    } else out.push(link(it || {}, base, current));
  }
  return out.filter(Boolean);
};

export function renderHeader({ general = {}, look = {}, menu = null, name = '', assets = {} } = {}, opts = {}) {
  const base = baseOf(opts);
  const variant = pick(look.header, HEADERS, 'classic');
  const items = menuItems(menu, base, opts.current);
  const nav = (cls) => (items.length ? html`<nav class="hd-nav${cls}" aria-label="Main menu"><ul>${items}</ul></nav>` : '');
  const cls = `site-hd scheme-light hd-${variant}${look.sticky === true ? ' hd-sticky' : ''}`;
  const b = brand(general, name, assets, base, 'hd');
  // The menu is behind one plain "Menu" button on a phone (a native details element, so it needs no script); the classic and centred
  // headers also draw it inline from 760 px, and the minimal one keeps the button on every screen. The other copy is hidden by the
  // stylesheet, so a screen reader meets one menu.
  const more = items.length ? html`<details class="hd-more"><summary>Menu</summary>${nav('')}</details>` : '';
  const body = variant === 'minimal' ? html`${b}${more}` : html`${b}${nav(' hd-inline')}${more}`;
  return html`<header class="${cls}"${inertAttr(opts)}><div class="hd-in">${body}</div></header>`.toString();
}

// An extension ("x4") is dropped: dialled as part of the number it would reach the wrong line.
const phoneHref = (p) => { const n = PHONE.test(p) ? p.split(/x/i)[0].replace(/[^0-9+]/g, '') : ''; return /^\+?[0-9]{3,20}$/.test(n) ? `tel:${n}` : ''; };

export function renderFooter({ general = {}, look = {}, menu = null, name = '', assets = {} } = {}, opts = {}) {
  const base = baseOf(opts);
  const variant = pick(look.footer, FOOTERS, 'columns');
  const tone = pick(look.footer_tone, TONES, 'dark');
  const c = general.contact || {};
  const phone = typeof c.phone === 'string' ? c.phone.trim() : '';
  const email = typeof c.email === 'string' ? c.email.trim() : '';
  const hours = cleanText(c.hours, SITE_LIMITS.hours);
  const contact = [];
  if (phone && phoneHref(phone)) contact.push(html`<li><a href="${phoneHref(phone)}">${phone}</a></li>`);
  if (email && email.length <= SITE_LIMITS.email && EMAIL.test(email)) contact.push(html`<li><a href="mailto:${email}">${email}</a></li>`);
  if (hours) contact.push(html`<li>${hours}</li>`);
  const ext = (label, href) => html`<li><a href="${href}" target="_blank" rel="noopener">${label}<span class="sr-only"> (opens in a new tab)</span></a></li>`;
  const social = Object.entries(SOCIALS).map(([k, label]) => { const u = httpsUrl(general.social?.[k]); return u ? ext(label, u) : ''; }).filter(Boolean);
  const apps = Object.entries(APPS).map(([k, label]) => { const u = httpsUrl(general.apps?.[k]); return u ? ext(label, u) : ''; }).filter(Boolean);
  const links = menuItems(menu ? { home: menu.home, items: (menu.items || []).flatMap((i) => (Array.isArray(i?.children) ? i.children : [i])) } : null, base, opts.current);
  const year = Number.isInteger(opts.year) && opts.year >= 1990 && opts.year <= 2200 ? opts.year : null;
  const small = html`<p class="ft-small">${year ? `© ${year} ` : '© '}${name}</p>${general.powered_by !== false ? html`<p class="ft-credit">Powered by Steeple</p>` : ''}`;
  const group = (title, list, cls = '') => (list.length ? html`<div class="${['ft-col', cls].filter(Boolean).join(' ')}"><h2 class="ft-h">${title}</h2><ul class="ft-list">${list}</ul></div>` : '');
  const b = brand(general, name, assets, base, 'ft');
  const cls = `site-ft scheme-${tone} ft-${variant}`;
  let body;
  if (variant === 'minimal') {
    body = html`<div class="ft-row">${b}<nav aria-label="Footer menu"><ul class="ft-inline">${links}</ul></nav></div>${contact.length || social.length || apps.length ? html`<ul class="ft-inline ft-meta">${contact}${social}${apps}</ul>` : ''}<div class="ft-base">${small}</div>`;
  } else {
    body = html`${variant === 'big' ? html`<p class="ft-sign" aria-hidden="true">${name}</p>` : ''}
      <div class="ft-cols">${variant === 'big' ? '' : html`<div class="ft-col ft-about">${b}</div>`}
      ${links.length ? html`<div class="ft-col"><h2 class="ft-h">Pages</h2><nav aria-label="Footer menu"><ul class="ft-list">${links}</ul></nav></div>` : ''}
      ${group('Contact us', contact)}${group('Follow us', social)}${group('Get our app', apps)}</div>
      <div class="ft-base">${small}</div>`;
  }
  return html`<footer class="${cls}"${inertAttr(opts)}><div class="ft-in">${body}</div></footer>`.toString();
}
