// The small symbols the Icon block may show: a FIXED list, drawn from paths written here. A page document only ever
// stores one of these names; it never carries SVG, a URL or a path, so there is nothing to inject. Shared by the
// validator (registry.js) and the renderer (render.js), so it is plain data with no DOM. Same line style as the Hub's icons.
export const SITE_ICONS = {
  heart: { label: 'Heart', d: '<path d="M12 20s-7.5-4.6-9-9.3C1.9 7.4 4 4.5 7.2 4.5c2 0 3.6 1.1 4.8 2.8 1.2-1.7 2.8-2.8 4.8-2.8 3.2 0 5.3 2.9 4.2 6.2-1.5 4.7-9 9.3-9 9.3z"/>' },
  hand: { label: 'Helping hand', d: '<path d="M7 11V6a1.5 1.5 0 0 1 3 0v4M10 10V4.5a1.5 1.5 0 0 1 3 0V10M13 10V5.5a1.5 1.5 0 0 1 3 0V12M16 9a1.5 1.5 0 0 1 3 0v4.5a7.5 7.5 0 0 1-7.5 7.5h-.6a6 6 0 0 1-4.6-2.2L3.4 15a1.5 1.5 0 0 1 2.2-2L7 14.5V11"/>' },
  people: { label: 'People', d: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.8-3.6 3.3-5.5 6.5-5.5s5.7 1.9 6.5 5.5"/><circle cx="17" cy="9" r="2.5"/><path d="M16 14.6c2.7-.3 4.8 1.4 5.5 4.4"/>' },
  book: { label: 'Book', d: '<path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v15H6.5A2.5 2.5 0 0 0 4 20.5z"/><path d="M4 20.5A2.5 2.5 0 0 0 6.5 23H20v-5"/>' },
  music: { label: 'Music', d: '<path d="M9 18V5l11-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="17" cy="16" r="3"/>' },
  calendar: { label: 'Calendar', d: '<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M3 10h18M8 3v4M16 3v4"/>' },
  clock: { label: 'Clock', d: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>' },
  place: { label: 'Place', d: '<path d="M12 21s-6.5-6-6.5-11a6.5 6.5 0 0 1 13 0c0 5-6.5 11-6.5 11z"/><circle cx="12" cy="10" r="2.5"/>' },
  phone: { label: 'Phone', d: '<rect x="6" y="2" width="12" height="20" rx="2"/><path d="M11 18h2"/>' },
  mail: { label: 'Envelope', d: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/>' },
  gift: { label: 'Gift', d: '<rect x="3" y="8" width="18" height="5" rx="1"/><path d="M5 13v8h14v-8M12 8v13M12 8c-1.5-4-6-4-6-1.5S10 8 12 8zM12 8c1.5-4 6-4 6-1.5S14 8 12 8z"/>' },
  sprout: { label: 'Growing', d: '<path d="M7 20h10M12 20v-9"/><path d="M12 11C12 7 9 5 5 5c0 4 2 6 7 6zM12 13c0-3 2-5 6-5 0 4-2 6-6 6"/>' },
  cap: { label: 'Learning', d: '<path d="M21.42 10.922a1 1 0 0 0-.019-1.838L12.83 5.18a2 2 0 0 0-1.66 0L2.6 9.08a1 1 0 0 0 0 1.832l8.57 3.908a2 2 0 0 0 1.66 0z"/><path d="M22 10v6"/><path d="M6 12.5V16a6 3 0 0 0 12 0v-3.5"/>' },
  megaphone: { label: 'Megaphone', d: '<path d="m3 11 18-5v12L3 14v-3z"/><path d="M11.6 16.8a3 3 0 1 1-5.8-1.6"/>' },
  bulb: { label: 'Idea', d: '<path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.2 1 2.1h5c0-.9.4-1.6 1-2.1A6 6 0 0 0 12 3z"/>' },
  globe: { label: 'World', d: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18"/>' },
  chat: { label: 'Conversation', d: '<path d="M4 5h16v11H9l-5 4z"/>' },
  star: { label: 'Star', d: '<path d="m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z"/>' },
  cross: { label: 'Cross', d: '<path d="M12 3v18M6.5 9h11"/>' },
  coffee: { label: 'Coffee', d: '<path d="M6 2v2M10 2v2M14 2v2"/><path d="M16 8a1 1 0 0 1 1 1v8a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4V9a1 1 0 0 1 1-1h14a4 4 0 1 1 0 8h-1"/>' },
  home: { label: 'Home', d: '<path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V21h14V9.5"/>' },
  smile: { label: 'Smile', d: '<circle cx="12" cy="12" r="9"/><path d="M8.5 14.5a4.5 4.5 0 0 0 7 0M9 9.5v.5M15 9.5v.5"/>' },
  sun: { label: 'Sunshine', d: '<circle cx="12" cy="12" r="4"/><path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6 7 7M17 17l1.4 1.4M5.6 18.4 7 17M17 7l1.4-1.4"/>' },
  check: { label: 'Tick', d: '<circle cx="12" cy="12" r="9"/><path d="m8 12.5 3 3 5-6"/>' },
};
export const ICON_NAMES = Object.keys(SITE_ICONS);
// name → label, for the editor's choice list
export const ICON_CHOICES = Object.fromEntries(ICON_NAMES.map((n) => [n, SITE_ICONS[n].label]));
// The drawn symbol for a stored name, or '' for anything not on the list. The paths are written above, never taken from input.
export const iconSvg = (name) => (typeof name === 'string' && Object.hasOwn(SITE_ICONS, name)
  ? `<svg class="site-ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${SITE_ICONS[name].d}</svg>` : '');
