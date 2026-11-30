// The Website space (R1): the short menu that takes the Hub sidebar's place under #/website/..., the same menu as
// a dropdown on a phone, and the plain "not built yet" screen for the parts that arrive in later steps.
// Opening the editor (#/website/edit/<id>) leaves the space; the editor has its own full screen.
import { html, icon, mount } from '../lib.js';

// `soon` marks screens that are not built yet; they show a kind note instead of a broken page.
export const SITE_MENU = [
  { path: '/website', label: 'Overview', icon: 'home' },
  { path: '/website/pages', label: 'Pages', icon: 'file' },
  { path: '/website/theme', label: 'Theme', icon: 'wand', soon: 'The themes arrive in a later step. Then you can change the colours, fonts and look of the whole site here.' },
  { path: '/website/images', label: 'Images', icon: 'image', note: 'Photos for your site.', soon: 'Your photo library arrives in a later step. Then you can add photos here and use them on any page.' },
  { path: '/website/settings/general', label: 'Settings', icon: 'settings', group: '/website/settings', children: [
    { path: '/website/settings/general', label: 'General', soon: 'Site name, logo, announcement bar and contact details arrive in a later step.' },
    { path: '/website/settings/seo', label: 'SEO', soon: 'How your site looks in search results and in shared links arrives in a later step.' },
  ] },
  { path: '/forms', label: 'Forms', icon: 'external', hub: true },
];

export const inSiteSpace = (path) => typeof path === 'string' && (path === '/website' || (path.startsWith('/website/') && !path.startsWith('/website/edit/')));
const same = (a, b) => a === b;
const screenFor = (path) => SITE_MENU.flatMap((m) => [m, ...(m.children || [])]).find((m) => same(m.path, path));
// Old bookmarks: #/website/settings alone means General.
export const normalise = (path) => (path === '/website/settings' ? '/website/settings/general' : path);

// The sidebar's Website pane: back to the Hub, the name of the space, six items and a help link.
export function siteNav(path, church, settle = false) {
  path = normalise(path);
  const link = (m, cls = '') => html`<a href="#${m.path}" class="${cls} ${same(path, m.path) ? 'on' : ''}" ${same(path, m.path) ? html`aria-current="page"` : ''}>${m.icon ? icon(m.icon) : ''}<span>${m.label}</span>${m.hub ? html`<span class="sr-only"> (opens another part of the Hub)</span>` : ''}</a>`;
  return html`<div class="nav-pane site-menu${settle ? ' settled' : ''}">
    <a class="nav-back" href="#/">${icon('back')}<span>Back to the Hub</span></a>
    <h2 class="nav-title" data-nav-title tabindex="-1">Website</h2>
    ${church ? html`<p class="site-menu-church muted small">${church}</p>` : ''}
    ${SITE_MENU.map((m) => html`${link(m, m.group && path.startsWith(m.group) ? 'in' : '')}${m.note && same(path, m.path) ? html`<span class="site-menu-note small muted">${m.note}</span>` : ''}${m.children && path.startsWith(m.group)
      ? html`<div class="site-menu-sub">${m.children.map((c) => link(c))}</div>` : ''}`)}
    <div class="nav-sep"></div>
    <a href="#/help">${icon('info')}<span>Help</span></a>
  </div>`;
}

// On a phone (under 820 px) the sidebar is gone: the same menu is one dropdown under the page title.
export function sitePick(path) {
  path = normalise(path);
  const items = SITE_MENU.flatMap((m) => (m.children ? m.children.map((c) => ({ ...c, label: `Settings: ${c.label}` })) : [m]));
  return html`<label class="field sched-pick site-pick"><span>Website</span><span class="pick"><select data-site-pick aria-label="Website menu">
    ${items.map((m) => html`<option value="${m.path}" ${same(path, m.path) ? 'selected' : ''}>${m.hub ? `${m.label} (opens in the Hub)` : m.label}</option>`)}
  </select>${icon('down')}</span></label>`;
}

// Mounts the phone dropdown above the screen's own content and returns the element for that content.
export function frame(el, path) {
  mount(el, html`${sitePick(path)}<div data-site-body></div>`);
  el.querySelector('[data-site-pick]').onchange = (e) => { location.hash = `#${e.target.value}`; };
  return el.querySelector('[data-site-body]');
}

// A screen that is planned but not built yet: a plain note and a way back.
export function comingSoon(el, path) {
  const m = screenFor(normalise(path));
  mount(el, html`<div class="card stack site-soon">
    <div aria-hidden="true">${icon(m?.icon || 'globe')}</div>
    <h2 style="margin:0">${m?.label || 'This part'} isn’t ready yet</h2>
    <p class="muted" style="margin:0">${m?.soon || 'This part of the website builder arrives in a later step.'}</p>
    <div><a class="btn" href="#/website">${icon('back')} Back to Overview</a></div>
  </div>`);
}

// What the Hub's search offers for the space: "Website: Pages", "Website: Theme" and so on.
export const siteSearchItems = () => SITE_MENU.filter((m) => !m.hub && m.path !== '/website')
  .flatMap((m) => (m.children ? m.children.map((c) => ({ path: c.path, label: `Website: Settings: ${c.label}`, icon: m.icon })) : [{ path: m.path, label: `Website: ${m.label}`, icon: m.icon }]));
