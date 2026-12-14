// Shared browser helpers: API calls, safe HTML templates, dialogs, toasts, formatting.

export async function api(method, url, body) {
  const opts = { method, headers: { 'x-mb': '1' } };
  if (body instanceof Blob) {
    opts.body = body;
    opts.headers['content-type'] = body.type;
  } else if (typeof body === 'string') {
    opts.body = body;
    opts.headers['content-type'] = 'text/plain';
  } else if (body !== undefined) {
    opts.body = JSON.stringify(body);
    opts.headers['content-type'] = 'application/json';
  }
  const res = await fetch('/api' + url, opts);
  if (res.status === 401) {
    // Signed in, but the second step (authenticator code) isn't done yet: finish it, then come back here. Applies to /me too.
    const body = await res.clone().json().catch(() => null);
    if (body?.needs_mfa) {
      location.href = `/login?mfa=1&next=${encodeURIComponent(location.pathname + location.search + location.hash)}`;
      // The page is on its way to the code screen. Never settle, so no caller's catch (several send people to /login) overrides it.
      return new Promise(() => {});
    }
    if (!url.startsWith('/me')) {
      location.href = '/login';
      throw new Error('Please sign in.');
    }
  }
  const data = res.headers.get('content-type')?.includes('json') ? await res.json() : await res.text();
  if (!res.ok) {
    const err = new Error(data?.error || `Request failed (${res.status})`);
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}
// The public demo's stand-in for a screen that would connect a real service.
export const notInDemo = (title, why) => html`<div class="card stack" style="max-width:640px"><h2 style="margin:0">${title}</h2>
  <p style="margin:0"><span class="pill info">Not available in the demo</span></p>
  <p class="muted small" style="margin:0">${why}</p></div>`;
export const get = (url) => api('GET', url);
export const post = (url, body) => api('POST', url, body ?? {});
export const patch = (url, body) => api('PATCH', url, body);
export const put = (url, body) => api('PUT', url, body);
export const del = (url, body) => api('DELETE', url, body);

// ---------------------------------------------------------------- safe HTML
// The escaping core lives in escape.js (shared with the website renderer on the server).
import { esc, raw, html, render } from './escape.js';
export { esc, raw, html };

export function mount(el, content) {
  el.innerHTML = render(content);
  return el;
}

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

// ---------------------------------------------------------------- icons (inline SVG, Lucide-style)
const PATHS = {
  dots: '<circle cx="5" cy="12" r="1.3"/><circle cx="12" cy="12" r="1.3"/><circle cx="19" cy="12" r="1.3"/>',
  home: '<path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V21h14V9.5"/>',
  people: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.8-3.6 3.3-5.5 6.5-5.5s5.7 1.9 6.5 5.5"/><circle cx="17" cy="9" r="2.5"/><path d="M16 14.6c2.7-.3 4.8 1.4 5.5 4.4"/>',
  teams: '<rect x="3" y="4" width="18" height="16" rx="3"/><path d="M8 9h8M8 13h8M8 17h5"/>',
  calendar: '<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M3 10h18M8 3v4M16 3v4"/>',
  groups: '<circle cx="12" cy="7" r="3"/><circle cx="5.5" cy="16" r="2.5"/><circle cx="18.5" cy="16" r="2.5"/><path d="M8 21c.4-2.2 2-3.5 4-3.5s3.6 1.3 4 3.5"/>',
  roster: '<rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 4h6v3H9z"/><circle cx="12" cy="12" r="2"/><path d="M8.5 18c.4-2 1.8-3 3.5-3s3.1 1 3.5 3"/>',
  event: '<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M3 10h18M8 3v4M16 3v4"/><path d="m12 12.5.9 1.8 2 .3-1.4 1.4.3 2-1.8-.9-1.8.9.3-2-1.4-1.4 2-.3z"/>',
  tablet: '<rect x="4" y="3" width="16" height="18" rx="2.5"/><path d="M11 18h2"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21c1-4.5 4.2-7 8-7s7 2.5 8 7"/>',
  check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
  checkin: '<rect x="4" y="3" width="16" height="18" rx="3"/><path d="m8.5 12.5 2.5 2.5 4.5-5"/>',
  chart: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
  music: '<path d="M9 18V5l11-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="17" cy="16" r="3"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  x: '<path d="M6 6l12 12M18 6 6 18"/>',
  trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>',
  edit: '<path d="M4 20h4L19 9l-4-4L4 16v4z"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
  wand: '<path d="m4 20 11-11M15 4v2M19 8h2M18 4l-1.5 1.5M14 9l1 1"/>',
  upload: '<path d="M12 16V4M7 9l5-5 5 5M4 20h16"/>',
  download: '<path d="M12 4v12M7 11l5 5 5-5M4 20h16"/>',
  logout: '<path d="M15 4h4v16h-4M10 8l-4 4 4 4M6 12h11"/>',
  play: '<circle cx="12" cy="12" r="9"/><path d="m10 8.5 5.5 3.5-5.5 3.5z"/>',
  heart: '<path d="M12 20s-7.5-4.6-9-9.3C1.9 7.4 4 4.5 7.2 4.5c2 0 3.6 1.1 4.8 2.8 1.2-1.7 2.8-2.8 4.8-2.8 3.2 0 5.3 2.9 4.2 6.2-1.5 4.7-9 9.3-9 9.3z"/>',
  hand: '<path d="M7 11V6a1.5 1.5 0 0 1 3 0v4M10 10V4.5a1.5 1.5 0 0 1 3 0V10M13 10V5.5a1.5 1.5 0 0 1 3 0V12M16 9a1.5 1.5 0 0 1 3 0v4.5a7.5 7.5 0 0 1-7.5 7.5h-.6a6 6 0 0 1-4.6-2.2L3.4 15a1.5 1.5 0 0 1 2.2-2L7 14.5V11"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5v.5"/>',
  link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
  menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
  gift: '<rect x="3" y="8" width="18" height="5" rx="1"/><path d="M5 13v8h14v-8M12 8v13M12 8c-1.5-4-6-4-6-1.5S10 8 12 8zM12 8c1.5-4 6-4 6-1.5S14 8 12 8z"/>',
  cap: '<path d="M21.42 10.922a1 1 0 0 0-.019-1.838L12.83 5.18a2 2 0 0 0-1.66 0L2.6 9.08a1 1 0 0 0 0 1.832l8.57 3.908a2 2 0 0 0 1.66 0z"/><path d="M22 10v6"/><path d="M6 12.5V16a6 3 0 0 0 12 0v-3.5"/>',
  book: '<path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v15H6.5A2.5 2.5 0 0 0 4 20.5z"/><path d="M4 20.5A2.5 2.5 0 0 0 6.5 23H20v-5"/>',
  chat: '<path d="M4 5h16v11H9l-5 4z"/>',
  bulb: '<path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.2 1 2.1h5c0-.9.4-1.6 1-2.1A6 6 0 0 0 12 3z"/>',
  map: '<path d="M12 21s-6.5-6-6.5-11a6.5 6.5 0 0 1 13 0c0 5-6.5 11-6.5 11z"/><circle cx="12" cy="10" r="2.5"/>',
  external: '<path d="M14 4h6v6M20 4l-9 9M18 14v6H4V6h6"/>',
  bell: '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/>',
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18"/>',
  phone: '<rect x="6" y="2" width="12" height="20" rx="2"/><path d="M11 18h2"/>',
  mail: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/>',
  copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V4H4v12h4"/>',
  alert: '<path d="M12 3 2 20h20L12 3z"/><path d="M12 10v4M12 17v.5"/>',
  printer: '<path d="M7 9V3h10v6M7 17H4v-7h16v7h-3"/><rect x="7" y="14" width="10" height="7"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
  unlock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 7.5-2"/>',
  grip: '<circle cx="9" cy="6" r="1"/><circle cx="15" cy="6" r="1"/><circle cx="9" cy="12" r="1"/><circle cx="15" cy="12" r="1"/><circle cx="9" cy="18" r="1"/><circle cx="15" cy="18" r="1"/>',
  filter: '<path d="M3 5h18l-7 8v6l-4-2v-4z"/>',
  bellOff: '<path d="M8.7 3.7A6 6 0 0 1 18 8c0 2.6.4 4.6 1 6M17 17H3s3-2 3-9c0-.6.1-1.2.3-1.8"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0M3 3l18 18"/>',
  back: '<path d="m15 18-6-6 6-6"/>',
  down: '<path d="m6 9 6 6 6-6"/>',
  up: '<path d="m18 15-6-6-6 6"/>',
  forward: '<path d="m9 18 6-6-6-6"/>',
  coffee: '<path d="M6 2v2M10 2v2M14 2v2"/><path d="M16 8a1 1 0 0 1 1 1v8a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4V9a1 1 0 0 1 1-1h14a4 4 0 1 1 0 8h-1"/>',
  shirt: '<path d="M20.38 3.46 16 2a4 4 0 0 1-8 0L3.62 3.46a2 2 0 0 0-1.34 2.23l.58 3.47a1 1 0 0 0 .99.84H6v10a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2V10h2.15a1 1 0 0 0 .99-.84l.58-3.47a2 2 0 0 0-1.34-2.23z"/>',
  send: '<path d="M4 12 20 4l-4 16-4-7-8-1z"/><path d="m12 13 8-9"/>',
  attach: '<path d="m20 11.5-8.3 8.3a5 5 0 0 1-7.1-7.1l8.5-8.5a3.3 3.3 0 0 1 4.7 4.7l-8.5 8.5a1.7 1.7 0 0 1-2.4-2.4l7.8-7.8"/>',
  file: '<path d="M14 3H6v18h12V7z"/><path d="M14 3v4h4"/>',
  image: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="2"/><path d="m21 17-5-5-9 8"/>',
  smile: '<circle cx="12" cy="12" r="9"/><path d="M8.5 14.5a4.5 4.5 0 0 0 7 0M9 9.5v.5M15 9.5v.5"/>',
  undo: '<path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/>',
  redo: '<path d="m15 14 5-5-5-5"/><path d="M20 9H9.5a5.5 5.5 0 0 0 0 11H13"/>',
  reply: '<path d="M10 8 5 12l5 4"/><path d="M5 12h9a5 5 0 0 1 5 5v1"/>',
  video: '<rect x="3" y="6" width="13" height="12" rx="2"/><path d="m16 10 5-3v10l-5-3z"/>',
  grid: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',
  sprout: '<path d="M7 20h10M12 20v-9"/><path d="M12 11C12 7 9 5 5 5c0 4 2 6 7 6zM12 13c0-3 2-5 6-5 0 4-2 6-6 6"/>',
  megaphone: '<path d="m3 11 18-5v12L3 14v-3z"/><path d="M11.6 16.8a3 3 0 1 1-5.8-1.6"/>',
  monitor: '<rect x="2" y="3" width="20" height="14" rx="2"/><path d="M8 21h8M12 17v4"/>',
  folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  eyeoff: '<path d="M3 3l18 18M10.6 5.1A9.7 9.7 0 0 1 12 5c6.5 0 10 7 10 7a17 17 0 0 1-3.2 4M6.6 6.6A16.7 16.7 0 0 0 2 12s3.5 7 10 7a9.7 9.7 0 0 0 4.4-1M9.9 9.9a3 3 0 0 0 4.2 4.2"/>',
  chev: '<path d="m9 6 6 6-6 6"/>',
  blocks: '<rect x="3" y="3" width="18" height="18" rx="4"/><path d="M12 8v8M8 12h8"/>',
  rows: '<rect x="3" y="4" width="18" height="6.5" rx="1.5"/><rect x="3" y="13.5" width="18" height="6.5" rx="1.5"/>',
  heading: '<path d="M6 4v16M18 4v16M6 12h12"/>',
  textlines: '<path d="M4 6h16M4 10.5h16M4 15h16M4 19.5h9"/>',
  button: '<rect x="3" y="8" width="18" height="8" rx="4"/><path d="M9 12h6"/>',
  spacer: '<path d="M12 3v5M9.5 5.5 12 8l2.5-2.5M12 21v-5M9.5 18.5 12 16l2.5 2.5M4 12h3M10.5 12h3M17 12h3"/>',
  minus: '<path d="M4 12h16"/>',
  columns: '<rect x="3" y="4" width="8" height="16" rx="1.5"/><rect x="13" y="4" width="8" height="16" rx="1.5"/>',
  sliders: '<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>',
  width: '<path d="M4 12h16M8 8l-4 4 4 4M16 8l4 4-4 4"/>',
  bold: '<path d="M7 5h6a3.5 3.5 0 0 1 0 7H7zM7 12h7a3.5 3.5 0 0 1 0 7H7z"/>',
  italic: '<path d="M10 5h8M6 19h8M14 5l-4 14"/>',
  listul: '<path d="M9 6h11M9 12h11M9 18h11"/><circle cx="4.5" cy="6" r="1"/><circle cx="4.5" cy="12" r="1"/><circle cx="4.5" cy="18" r="1"/>',
  listol: '<path d="M10 6h10M10 12h10M10 18h10M4 4.8l1.2-.8v4M3.6 13.2c.3-.6 2.2-.9 2.2.3 0 .9-2.2 1.6-2.2 2.5h2.5M3.7 17.4c.4-.3 2-.5 2 .5s-1 1-1 1 1.3-.1 1.3 1-1.9 1.2-2.4.5"/>',
  star: '<path d="m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z"/>',
  tasks: '<path d="m4 6 1.5 1.5L8 5M4 12l1.5 1.5L8 11M4 18l1.5 1.5L8 17M11 6h9M11 12h9M11 18h9"/>',
};
export function icon(name, cls = 'ic') {
  return raw(`<svg class="${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${PATHS[name] || ''}</svg>`);
}

// ---------------------------------------------------------------- people helpers
// Households are called families in the interface; stored names like "Diaz Household" read "Diaz family".
export const familyName = (n) => String(n || '').replace(/\s+household$/i, ' family');
// What this church calls small groups (set in Settings → Church). `s` is the settings (hub) or the
// app config (member app); the defaults are plain "Small group(s)". lowerLabel is for mid-sentence.
export const groupLabels = (s = {}) => ({ one: s.group_label || 'Small group', many: s.group_label_plural || 'Small groups' });
export const lowerLabel = (t) => (/^[A-Z][a-z\s]*$/.test(t) ? t.toLowerCase() : t);
export const displayName = (p) => `${p.nickname || p.first_name || ''} ${p.last_name || ''}`.trim();
export function avatar(p, cls = '') {
  const initials = `${(p.nickname || p.first_name || '?')[0]}${(p.last_name || '')[0] || ''}`.toUpperCase();
  return p.photo
    ? html`<span class="avatar ${cls}"><img src="${p.photo}" alt="" loading="lazy"></span>`
    : html`<span class="avatar ${cls}">${initials}</span>`;
}

// ---------------------------------------------------------------- dates
// Services store campus-local "YYYY-MM-DDTHH:MM"; format them without time-zone shifts.
const asLocal = (s) => new Date(`${s.length === 10 ? `${s}T12:00` : s}:00`);
export const fmtDate = (s, opts = { weekday: 'short', month: 'short', day: 'numeric' }) => (s ? asLocal(s).toLocaleDateString(undefined, opts) : '');
// A UTC timestamp (SQLite "YYYY-MM-DD HH:MM:SS" or ISO) shown as the viewer's local date, in the same format as every other date.
export const fmtUtcDate = (s, opts) => {
  if (!s) return '';
  const d = new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(s) ? s : `${s.replace(' ', 'T')}Z`);
  return Number.isNaN(d.getTime()) ? '' : fmtDate(d.toLocaleDateString('en-CA'), opts);
};
export const fmtTime = (s) => (s ? asLocal(s).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }) : '');
export const fmtDateTime = (s) => `${fmtDate(s)} · ${fmtTime(s)}`;
export const today = () => new Date().toLocaleDateString('en-CA');
export function addDays(dateStr, n) {
  const d = new Date(`${dateStr}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
export const fmtLength = (sec) => (sec ? `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}` : '');
export function parseLength(s) {
  s = String(s || '').trim();
  if (!s) return 0;
  const m = s.match(/^(\d+)(?::(\d{1,2}))?$/);
  return m ? Number(m[1]) * 60 + Number(m[2] || 0) : 0;
}
// Words for a person's status, everywhere it is shown.
export const STATUS_LABEL = { member: 'Member', regular: 'Regular', guest: 'Guest', inactive: 'Inactive' };
export const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

// ---------------------------------------------------------------- toasts
// The live region exists from start-up (empty), so screen readers are already listening when the
// first message arrives.
function toastBox() {
  let box = document.querySelector('.toasts');
  if (!box) {
    box = document.createElement('div');
    box.className = 'toasts';
    box.setAttribute('role', 'status');
    box.setAttribute('aria-live', 'polite');
    document.body.append(box);
  }
  return box;
}
if (typeof document !== 'undefined') {
  if (document.body) toastBox();
  else document.addEventListener('DOMContentLoaded', toastBox);
}
export function toast(msg, kind = '') {
  const box = toastBox();
  // The same message already on screen (several requests refused at once, a button tapped twice) shows once; its timer starts over.
  const same = [...box.children].find((n) => n.textContent === msg && n.dataset.kind === kind);
  const t = same || document.createElement('div');
  if (!same) {
    t.className = `toast ${kind}`;
    t.dataset.kind = kind;
    t.textContent = msg;
    box.append(t);
  }
  clearTimeout(t._timer);
  t._timer = setTimeout(() => t.remove(), kind === 'bad' ? 10000 : 3000);
}
export const fail = (e) => toast(e.message || String(e), 'bad');

// Smooth scrolling unless the person has asked their device for less motion.
export const scrollBehavior = () => (matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth');

// Inline form errors: the message sits under the field, the field is marked invalid and joined to
// the message (aria-describedby), and focus moves to it so everyone, including screen readers, lands there.
export function clearFieldErrors(form) {
  form.querySelectorAll('.field-error').forEach((n) => n.remove());
  form.querySelectorAll('[aria-invalid]').forEach((n) => { n.removeAttribute('aria-invalid'); n.removeAttribute('aria-describedby'); });
}
export function fieldError(input, message, { focus = true } = {}) {
  const host = input.closest('.field, fieldset, label') || input.parentElement;
  const note = document.createElement('p');
  note.className = 'field-error';
  note.id = `err-${Math.random().toString(36).slice(2, 8)}`;
  note.textContent = message;
  host.append(note);
  input.setAttribute('aria-invalid', 'true');
  input.setAttribute('aria-describedby', note.id);
  if (focus) {
    input.focus({ preventScroll: true });
    input.scrollIntoView({ behavior: scrollBehavior(), block: 'center' });
  }
  return note;
}
// A message from the server: under the name/email/phone field if it's about one, otherwise just above `before` (the button).
export function formError(form, message, before, map = [['name', /name/i], ['email', /email/i], ['phone', /phone/i]]) {
  const field = map.map(([n, re]) => (re.test(message) ? form.elements[n] : null)).find(Boolean);
  if (field) return fieldError(field, message);
  const note = document.createElement('p');
  note.className = 'field-error';
  note.setAttribute('role', 'alert');
  note.tabIndex = -1;
  note.textContent = message;
  before.before(note);
  note.focus({ preventScroll: true });
  note.scrollIntoView({ behavior: scrollBehavior(), block: 'center' });
  return note;
}

// ---------------------------------------------------------------- dialogs
// Keeps Tab and Shift+Tab inside a modal <dialog> (the browser would otherwise hand focus to its own
// toolbar). The browser still returns focus to the button that opened it when the dialog closes.
export function trapTab(d) {
  d.addEventListener('keydown', (e) => {
    if (e.key !== 'Tab') return;
    const items = [...d.querySelectorAll('a[href], button:not([disabled]), input:not([disabled]):not([type=hidden]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])')].filter((n) => n.offsetParent !== null);
    if (!items.length) return;
    const first = items[0], last = items[items.length - 1];
    if (e.shiftKey && (document.activeElement === first || !d.contains(document.activeElement))) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  });
}

// A page change (a link, the bottom bar, the back button, a typed address) closes every open dialog, so a dialog can never sit
// on top of a page it wasn't opened from. The browser hands focus back to the button that opened it when that button is
// still there; otherwise the router moves focus to the new page's title (see `focusTitleNext` in app.js and member/main.js).
export function closeOpenDialogs() {
  document.querySelectorAll('dialog[open]').forEach((d) => d.close());
}
if (typeof window !== 'undefined') window.addEventListener('hashchange', closeOpenDialogs);

// Opens a dialog. `body` is html``; `onSubmit(form, dialog)` may return false to keep it open.
export function dialog({ title, body, submit = 'Save', cancel = 'Cancel', danger = false, onSubmit, wide = false, onOpen }) {
  return new Promise((resolve) => {
    const d = document.createElement('dialog');
    const titleId = `dlg-${Math.random().toString(36).slice(2, 8)}`;
    d.setAttribute('aria-labelledby', titleId);
    if (wide) d.style.width = 'min(820px, calc(100vw - 24px))';
    mount(d, html`<form method="dialog">
      <div class="dlg-head"><h2 id="${titleId}">${title}</h2><button type="button" class="icon-btn" data-close aria-label="Close">${icon('x')}</button></div>
      <div class="dlg-body">${body}</div>
      ${submit || cancel ? html`<div class="dlg-foot">
        ${cancel ? html`<button type="button" class="btn" data-close>${cancel}</button>` : ''}
        ${submit ? html`<button type="submit" class="btn ${danger ? 'danger' : 'primary'}">${submit}</button>` : ''}
      </div>` : ''}
    </form>`);
    document.body.append(d);
    const form = $('form', d);
    let result;
    const close = (v) => { result = v; d.close(); };
    d.addEventListener('close', () => { d.remove(); resolve(result); });
    $$('[data-close]', d).forEach((b) => b.addEventListener('click', () => close(undefined)));
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = $('button[type=submit]', d);
      if (btn) btn.disabled = true;
      try {
        const out = onSubmit ? await onSubmit(form, d) : true;
        if (out !== false) close(out ?? true);
      } catch (err) {
        fail(err);
      } finally {
        if (btn) btn.disabled = false;
      }
    });
    trapTab(d);
    d.showModal();
    onOpen?.(d, close);
    $('input:not([type=hidden]), select, textarea', d)?.focus();
  });
}

// danger: false for a confirm that isn't destructive (e.g. sending a reminder), so it isn't red.
export const confirm = (title, message, submit = 'Delete', { danger = true } = {}) => dialog({ title, body: html`<p>${message}</p>`, submit, danger });

// Campus choices in the access dialogs: "All campuses" and specific campuses exclude each other,
// so what's ticked is exactly what's saved.
export function exclusiveCampusBoxes(d, onChange = () => {}) {
  const all = d.querySelector('input[name="all"]');
  const boxes = [...d.querySelectorAll('[data-campus]')];
  all?.addEventListener('change', () => { if (all.checked) boxes.forEach((c) => { if (!c.disabled) c.checked = false; }); onChange(); });
  boxes.forEach((c) => c.addEventListener('change', () => { if (c.checked && all && !all.disabled) all.checked = false; onChange(); }));
}

export function formData(form) {
  const out = {};
  for (const el of form.elements) {
    if (!el.name || el.disabled) continue;
    if (el.type === 'checkbox') out[el.name] = el.checked;
    else if (el.type === 'radio') { if (el.checked) out[el.name] = el.value; }
    else if (el.multiple) out[el.name] = [...el.selectedOptions].map((o) => o.value);
    else out[el.name] = el.value;
  }
  return out;
}

export const options = (list, selected, { blank } = {}) => html`${blank !== undefined ? html`<option value="">${blank}</option>` : ''}${list.map((o) => html`<option value="${o.value}" ${String(o.value) === String(selected ?? '') ? raw('selected') : ''}>${o.label}</option>`)}`;

export function debounce(fn, ms = 250) {
  let t;
  return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
}

// Search-as-you-type person picker. Resolves to the chosen person or undefined.
// `endpoint` swaps the search URL (the giving pages use /finance/people, which a Finance-only account can reach).
export function pickPerson(title = 'Choose a person', { filter, endpoint = '/people' } = {}) {
  let chosen;
  return dialog({
    title,
    submit: null,
    body: html`<input type="search" aria-label="Search by name, email or phone" placeholder="Search by name, email or phone" data-q><div class="picker-list" data-list><div class="muted small">Start typing…</div></div>`,
    onOpen: (d, close) => {
      const list = $('[data-list]', d);
      let rows = [];
      const run = debounce(async (q) => {
        if (q.trim().length < 2) return;
        try {
          rows = (await get(`${endpoint}?q=${encodeURIComponent(q)}&limit=25`)).rows.filter((p) => !filter || filter(p));
        } catch (err) {
          rows = [];
          return mount(list, html`<div class="muted small">${err.message || 'Couldn’t search just now.'}</div>`);
        }
        mount(list, rows.length ? rows.map((p, i) => html`<button type="button" data-i="${i}">${avatar(p)}<span>${displayName(p)}<br><small class="muted">${p.email || p.phone || familyName(p.household_name)}</small></span></button>`) : html`<div class="muted small">No one found.</div>`);
      });
      $('[data-q]', d).addEventListener('input', (e) => run(e.target.value));
      list.addEventListener('click', (e) => {
        const b = e.target.closest('button[data-i]');
        if (b) { chosen = rows[b.dataset.i]; close(chosen); }
      });
    },
  }).then(() => chosen);
}

// Search-as-you-type family picker: matches the family's name or anyone in it, and shows who's in
// each one. Resolves to the chosen family ({ id, name, people: [{ name, role }] }) or undefined.
export function pickFamily(title = 'Choose a family', { exclude } = {}) {
  let chosen;
  const label = familyName;
  return dialog({
    title,
    submit: null,
    body: html`<input type="search" aria-label="Search by family name or anyone in it" placeholder="Search by family name or anyone in it" data-q><div class="picker-list" data-list><div class="muted small">Start typing…</div></div>`,
    onOpen: (d, close) => {
      const list = $('[data-list]', d);
      let rows = [];
      const run = debounce(async (q) => {
        if (q.trim().length < 2) return;
        rows = (await get(`/households?q=${encodeURIComponent(q)}`)).filter((h) => h.id !== exclude);
        mount(list, rows.length ? rows.map((h, i) => html`<button type="button" data-i="${i}"><span class="avatar">${icon('users')}</span><span>${label(h.name)}<br><small class="muted">${h.people.length ? h.people.map((m) => m.name).join(', ') : 'No one yet'}</small></span></button>`) : html`<div class="muted small">No family found.</div>`);
      });
      $('[data-q]', d).addEventListener('input', (e) => run(e.target.value));
      list.addEventListener('click', (e) => {
        const b = e.target.closest('button[data-i]');
        if (b) { chosen = { ...rows[b.dataset.i], name: label(rows[b.dataset.i].name) }; close(chosen); }
      });
    },
  }).then(() => chosen);
}

// Resizes an image file in the browser before upload (photos from phones are huge).
export function shrinkImage(file, max = 640) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = Math.round(img.width * scale);
      c.height = Math.round(img.height * scale);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      c.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not read that image.'))), 'image/jpeg', 0.85);
      URL.revokeObjectURL(img.src);
    };
    img.onerror = () => reject(new Error('Could not read that image.'));
    img.src = URL.createObjectURL(file);
  });
}

// An editable list of chips: type and press Enter (or click Add) to add, × to remove,
// drag to reorder. Calls onChange(list) after every change.
export function chips(el, list, onChange, { placeholder = 'Add…', addLabel = 'Add' } = {}) {
  let items = [...list];
  let dragFrom = null;
  const draw = () => {
    mount(el, html`<div class="chips">${items.map((v, i) => html`<span class="chip" draggable="true" data-i="${i}">${v}<button type="button" class="chip-x" data-x="${i}" aria-label="Remove ${v}">${icon('x')}</button></span>`)}
      <span class="chip-add"><input type="text" placeholder="${placeholder}" aria-label="${placeholder}" data-new><button type="button" class="btn small" data-add>${icon('plus')} ${addLabel}</button></span></div>`);
    const input = el.querySelector('[data-new]');
    const add = () => {
      const v = input.value.trim();
      if (!v || items.includes(v)) { input.value = ''; return; }
      items.push(v);
      onChange(items);
      draw();
      el.querySelector('[data-new]').focus();
    };
    input.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); add(); } };
    el.querySelector('[data-add]').onclick = add;
  };
  el.onclick = (e) => {
    const x = e.target.closest('[data-x]');
    if (!x) return;
    items.splice(Number(x.dataset.x), 1);
    onChange(items);
    draw();
  };
  el.ondragstart = (e) => { dragFrom = Number(e.target.closest('.chip')?.dataset.i); };
  el.ondragover = (e) => e.preventDefault();
  el.ondrop = (e) => {
    const to = Number(e.target.closest('.chip')?.dataset.i);
    if (Number.isNaN(to) || dragFrom == null || to === dragFrom) return;
    const [moved] = items.splice(dragFrom, 1);
    items.splice(to, 0, moved);
    dragFrom = null;
    onChange(items);
    draw();
  };
  draw();
  return { get: () => items };
}

// Search and tick several people at once. Resolves to the chosen people ([] if cancelled).
export function pickPeople(title = 'Choose people', { exclude = new Set(), submit = 'Add', extra = '', already = 'Already on this team' } = {}) {
  const chosen = new Map();
  return dialog({
    title, wide: true, submit,
    body: html`<input type="search" aria-label="Search by name, email or phone" placeholder="Search by name, email or phone" data-q>
      <div class="row small" style="margin-top:8px"><span class="muted" data-count>No one selected</span></div>
      <div class="picker-list multi" data-list><div class="muted small">Start typing a name…</div></div>${extra}`,
    onOpen: (d) => {
      const list = d.querySelector('[data-list]');
      let rows = [];
      const count = () => { d.querySelector('[data-count]').textContent = chosen.size ? `${chosen.size} selected: ${[...chosen.values()].map(displayName).join(', ')}` : 'No one selected'; };
      const draw = () => mount(list, rows.length ? rows.map((p, i) => html`<label class="pick ${exclude.has(p.id) ? 'already' : ''}">
          <input type="checkbox" data-i="${i}" ${chosen.has(p.id) ? 'checked' : ''} ${exclude.has(p.id) ? 'disabled' : ''}>${avatar(p)}
          <span>${displayName(p)}<br><small class="muted">${exclude.has(p.id) ? already : p.email || p.phone || p.household_name || ''}</small></span></label>`)
        : html`<div class="muted small">No one found.</div>`);
      const run = debounce(async (q) => {
        if (q.trim().length < 2) return;
        rows = (await get(`/people?q=${encodeURIComponent(q)}&limit=30`)).rows;
        draw();
      });
      d.querySelector('[data-q]').addEventListener('input', (e) => run(e.target.value));
      list.addEventListener('change', (e) => {
        const p = rows[e.target.dataset.i];
        if (!p) return;
        if (e.target.checked) chosen.set(p.id, p); else chosen.delete(p.id);
        count();
      });
    },
    onSubmit: (form) => {
      if (!chosen.size) { toast('Tick at least one person.'); return false; }
      return { people: [...chosen.values()], form };
    },
  }).then((r) => r || { people: [] });
}

// A toast with one action button (e.g. Undo). The action runs at most once.
export function toastAction(msg, label, action, ms = 6000) {
  const box = toastBox();
  const t = document.createElement('div');
  t.className = 'toast';
  t.textContent = msg + ' ';
  const b = document.createElement('button');
  b.className = 'toast-btn';
  b.textContent = label;
  b.onclick = () => { t.remove(); action(); };
  t.append(b);
  box.append(t);
  setTimeout(() => t.remove(), ms);
  return t; // so a caller can close it early
}

// Button groups drawn as segmented controls or tab bars (.seg, .tabs) show the chosen one with a
// class (`on`). Mirror that to aria-pressed so a screen reader hears which one is selected too.
export function syncPressed(root = document) {
  root.querySelectorAll('.seg > button, .tabs > button, button.md-fchip, .people-quick button.chip, .team-filter button.chip').forEach((b) => {
    const v = String(b.classList.contains('on'));
    if (b.getAttribute('aria-pressed') !== v) b.setAttribute('aria-pressed', v);
  });
  // Safety net: an icon-only button or link that has a tooltip (title) but no accessible name gets
  // the tooltip as its name. New icon buttons should still carry their own aria-label.
  root.querySelectorAll('button[title]:not([aria-label]):not([aria-labelledby]), a[title]:not([aria-label]):not([aria-labelledby])').forEach((b) => {
    if (!b.textContent.trim()) b.setAttribute('aria-label', b.title);
  });
}
export function watchPressed() {
  let queued = false;
  new MutationObserver(() => {
    if (queued) return;
    queued = true;
    queueMicrotask(() => { queued = false; syncPressed(); });
  }).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['class'] });
  syncPressed();
}
