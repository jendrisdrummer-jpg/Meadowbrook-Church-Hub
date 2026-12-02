// The site's own settings (R7): what the Settings screens hold, the limits, and the pure checks that both the server (on every
// save) and the browser (as you type) use, so they agree. Plain data and functions: no DOM, no clock, no church-specific values
// (the church's name, address and colours come from the church's own settings, never from here).
import { cleanText, cleanLink, ASSET_NAME } from './registry.js';

export const SITE_LIMITS = { name: 80, announce: 120, hours: 120, phone: 30, email: 254, url: 300, pattern: 80, description: 300 };
export const SOCIALS = { facebook: 'Facebook', instagram: 'Instagram', youtube: 'YouTube', x: 'X', tiktok: 'TikTok', vimeo: 'Vimeo' };
export const APPS = { ios: 'Apple App Store', android: 'Google Play' };
export const DEFAULT_PATTERN = '{page} · {church}';
// Search results show about this much before cutting; the counters aim a little under it.
export const DESC_GOOD = { min: 120, max: 160 };

export const DEFAULTS = Object.freeze({
  general: {
    name: '', logo: '', favicon: '',
    announce: { on: false, text: '', link: '', dismissible: true },
    contact: { phone: '', email: '', hours: '' },
    social: Object.fromEntries(Object.keys(SOCIALS).map((k) => [k, ''])),
    apps: { ios: '', android: '' },
    powered_by: true,
  },
  seo: { title_pattern: DEFAULT_PATTERN, description: '', share_image: '', noindex: false },
});

// A web address that must be https (social and app links). '' when it isn't one.
export const httpsUrl = (v) => { const s = cleanLink(v); return /^https:\/\//i.test(s) ? s : ''; };
export const PHONE = /^[0-9+().\-\sx]{3,30}$/i;
// No ? # & = % / before the @: in a mailto: link they would add a second recipient, a subject or a body.
export const EMAIL = /^[^\s@<>"'`\\,;:()[\]?#&=%/]{1,64}@[A-Za-z0-9](?:[A-Za-z0-9.-]{0,188}[A-Za-z0-9])?\.[A-Za-z]{2,}$/;

// The title pattern may use {page} and {church} and nothing else in braces; it must hold {page} so pages differ.
export function patternProblem(p) {
  if (typeof p !== 'string' || !p.trim()) return 'Please give a title pattern, like {page} · {church}.';
  if (p.trim().length > SITE_LIMITS.pattern) return `Keep the title pattern to ${SITE_LIMITS.pattern} characters or fewer.`;
  const tokens = p.match(/\{[^{}]*\}|[{}]/g) || [];
  if (tokens.some((t) => t !== '{page}' && t !== '{church}')) return 'Only {page} and {church} can go in braces. Anything else is shown as typed, so please take out stray { and }.';
  if (!p.includes('{page}')) return 'Please include {page}, so each page has its own title in search results and browser tabs.';
  return '';
}
// The title of a page. The home page is just the church's name (a pattern would only repeat it).
export function pageTitle(pattern, { page, church, home = false }) {
  const name = String(church || '').trim();
  if (home) return name || String(page || '');
  const p = patternProblem(pattern) ? DEFAULT_PATTERN : pattern;
  return p.replaceAll('{page}', String(page || '')).replaceAll('{church}', name).replace(/\s+/g, ' ').replace(/^[\s·|\-–—:]+|[\s·|\-–—:]+$/g, '').trim();
}

// What the announcement bar will say, or null when it shouldn't show (off, or no words).
export function announcement(general) {
  const a = general?.announce;
  if (!a || a.on !== true) return null;
  const text = cleanText(a.text, SITE_LIMITS.announce);
  if (!text) return null;
  return { text, link: cleanLink(a.link), dismissible: a.dismissible !== false };
}

// cleanSiteSettings(input, { assets }) → { value, errors }. `input` is { general?, seo? } (a missing part is left as `current`).
// `assets` is a function name -> { width, height } | null that says whether a photo exists. Errors are plain sentences, one per
// field, and when any exist the value must not be saved.
export function cleanSiteSettings(input, current, assets = () => null) {
  const errors = {};
  const out = structuredClone(current);
  const obj = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : null);
  const text = (v, max) => cleanText(v, max);
  const tooLong = (v, max) => typeof v === 'string' && v.trim().length > max;
  const photo = (field, v, label, { square = false } = {}) => {
    if (v === '' || v == null) return '';
    if (typeof v !== 'string' || !ASSET_NAME.test(v)) { errors[field] = `That ${label} isn’t one of your photos.`; return ''; }
    const a = assets(v);
    if (!a) { errors[field] = `That ${label} wasn’t found in your photos. Choose it again.`; return ''; }
    if (square && Math.abs(a.width / a.height - 1) > 0.15) { errors[field] = `The ${label} should be close to square, because it is shown very small. Choose a square photo.`; return ''; }
    return v;
  };
  const g = obj(input?.general);
  if (g) {
    const o = out.general;
    if (g.name !== undefined) { if (tooLong(g.name, SITE_LIMITS.name)) errors.name = `Keep the site name to ${SITE_LIMITS.name} characters or fewer.`; else o.name = text(g.name, SITE_LIMITS.name); }
    if (g.logo !== undefined) o.logo = photo('logo', g.logo, 'logo');
    if (g.favicon !== undefined) o.favicon = photo('favicon', g.favicon, 'favicon', { square: true });
    const an = obj(g.announce);
    if (g.announce !== undefined && !an) errors.announce = 'The announcement bar wasn’t in a form we could read.';
    if (an) {
      const a = o.announce;
      if (an.on !== undefined) a.on = an.on === true;
      if (an.dismissible !== undefined) a.dismissible = an.dismissible === true;
      if (an.text !== undefined) { if (tooLong(an.text, SITE_LIMITS.announce)) errors.announce_text = `Keep the announcement to ${SITE_LIMITS.announce} characters or fewer.`; else a.text = text(an.text, SITE_LIMITS.announce); }
      if (an.link !== undefined) {
        const raw = typeof an.link === 'string' ? an.link.trim() : '';
        const link = cleanLink(raw);
        if (raw && !link) errors.announce_link = 'That link won’t work. Use a page on this site, like /kids, or a full address starting with https://.';
        else a.link = link;
      }
      if (a.on && !a.text) errors.announce_text = 'Please write the message to show, or turn the announcement bar off.';
    }
    const c = obj(g.contact);
    if (c) {
      if (c.phone !== undefined) { const v = text(c.phone, SITE_LIMITS.phone); if (v && !PHONE.test(v)) errors.phone = 'A phone number can have digits, spaces and + ( ) - . only.'; else o.contact.phone = v; }
      if (c.email !== undefined) { const v = text(c.email, SITE_LIMITS.email); if (v && !EMAIL.test(v)) errors.email = 'That doesn’t look like an email address, like office@yourchurch.org.'; else o.contact.email = v; }
      if (c.hours !== undefined) { if (tooLong(c.hours, SITE_LIMITS.hours)) errors.hours = `Keep the office hours to ${SITE_LIMITS.hours} characters or fewer.`; else o.contact.hours = text(c.hours, SITE_LIMITS.hours); }
    }
    for (const [group, names, label] of [['social', SOCIALS, 'link'], ['apps', APPS, 'link']]) {
      const src = obj(g[group]);
      if (!src) continue;
      for (const k of Object.keys(names)) {
        if (src[k] === undefined) continue;
        const raw = typeof src[k] === 'string' ? src[k].trim() : '';
        const v = httpsUrl(raw);
        if (raw && (!v || raw.length > SITE_LIMITS.url)) errors[`${group}_${k}`] = `The ${names[k]} ${label} must be a full address starting with https://.`;
        else o[group][k] = v;
      }
    }
    if (g.powered_by !== undefined) o.powered_by = g.powered_by === true;
  }
  const s = obj(input?.seo);
  if (s) {
    const o = out.seo;
    if (s.title_pattern !== undefined) { const p = patternProblem(s.title_pattern); if (p) errors.title_pattern = p; else o.title_pattern = String(s.title_pattern).trim(); }
    if (s.description !== undefined) { if (tooLong(s.description, SITE_LIMITS.description)) errors.description = `Keep the description to ${SITE_LIMITS.description} characters or fewer.`; else o.description = text(s.description, SITE_LIMITS.description); }
    if (s.share_image !== undefined) o.share_image = photo('share_image', s.share_image, 'share picture');
    if (s.noindex !== undefined) o.noindex = s.noindex === true;
  }
  return { value: out, errors };
}
