// Customise Home: which cards, in what order. Pure, so it can be tested without a browser.
// DEFAULT_ORDER must match HOME_CARDS in server/routes/me.js (the server only accepts these ids).
// 'studies' (the card #194 added) now lives in the glance section as the Bible studies card; the id stays valid so a saved layout never fails.
export const DEFAULT_ORDER = ['attention', 'services', 'serving', 'attendance', 'studies', 'away', 'totals', 'glance'];
// The standard Home, in order, for each kind of account: staff and admins see the church first, team leaders their
// week first, anyone else their own serving (plus a glance card if a switch gives them one).
export const ORDER_FOR = {
  staff: ['attention', 'glance', 'serving', 'services', 'away', 'attendance', 'totals'],
  leader: ['attention', 'serving', 'services', 'away', 'glance'],
  volunteer: ['serving', 'glance'],
};
export const orderFor = (role) => ORDER_FOR[role === 'admin' ? 'staff' : role] || ORDER_FOR.volunteer;
// Sections that run the full width of the page; the rest are same-size cards that share a row.
export const WIDE = ['attention', 'totals', 'glance'];
// Group the shown ids into blocks: a full-width section, or a run of neighbouring cards that sit in one row.
export function blocks(ids) {
  const out = [];
  for (const id of ids) {
    if (WIDE.includes(id)) out.push({ wide: true, ids: [id] });
    else if (out.length && !out[out.length - 1].wide) out[out.length - 1].ids.push(id);
    else out.push({ wide: false, ids: [id] });
  }
  return out;
}
export const CARD_NAMES = {
  attention: 'Needs your attention',
  services: 'This week’s services',
  serving: 'Your next time serving',
  attendance: 'Latest attendance',
  away: 'Away this week',
  totals: 'People totals',
  glance: 'Your church at a glance',
};

// `available` are the cards this person's role can see (in default order). Returns every available
// card in the order to show it, with `hidden: true` on the ones they turned off. Ids in the saved
// layout that this person can't see are ignored. A card the saved order doesn't know about (added
// since they saved) goes in its default place: right after the card that precedes it by default.
export function arrange(available, layout) {
  const known = (id) => available.includes(id);
  const order = [];
  for (const id of layout?.order || []) if (known(id) && !order.includes(id)) order.push(id);
  for (const id of available) {
    if (order.includes(id)) continue;
    const before = available.slice(0, available.indexOf(id)).reverse().find((x) => order.includes(x));
    order.splice(before ? order.indexOf(before) + 1 : 0, 0, id);
  }
  const hidden = new Set(layout?.hidden || []);
  return order.map((id) => ({ id, hidden: hidden.has(id) }));
}

// With the glance cards on Home, the old attendance and totals cards repeat their numbers, so the standard
// Home leaves them out. They stay in Customise, and a layout someone already saved is never changed.
export const hiddenByDefault = (available) => (available.includes('glance') ? ['attendance', 'totals'] : []);

// Does this arrangement equal the standard Home (default order, the default cards hidden)?
export const isStandard = (cards, available) => {
  const off = hiddenByDefault(available);
  return cards.length === available.length && cards.every((c, i) => c.id === available[i] && Boolean(c.hidden) === off.includes(c.id));
};

// "Dec 2–9", "Dec 30 – Jan 2" or "Dec 5": a short away range for a compact list. Pure (no clock, no locale).
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export function shortRange(start, end) {
  const [, m1, d1] = start.split('-').map(Number);
  const [, m2, d2] = (end || start).split('-').map(Number);
  if (start === (end || start)) return `${MONTHS[m1 - 1]} ${d1}`;
  return m1 === m2 ? `${MONTHS[m1 - 1]} ${d1}–${d2}` : `${MONTHS[m1 - 1]} ${d1} – ${MONTHS[m2 - 1]} ${d2}`;
}
