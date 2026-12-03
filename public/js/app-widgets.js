// The member app's home screen widgets: what each kind is, the sizes it comes in and how it can
// be styled. Shared by the server (to check App Builder saves) and the browser (to draw them).
// The home screen is a grid four columns wide; a size is columns × rows (rows: 0 = as tall as
// its content).

// plain: what a size means in everyday words (the App Builder shows it under the size choices).
export const SIZES = {
  S: { w: 1, h: 1, label: 'Small', plain: 'Small — a quarter of the width' },
  M: { w: 2, h: 1, label: 'Medium', plain: 'Medium — half the width, one row' },
  T: { w: 2, h: 2, label: 'Square', plain: 'Square — half the width, two rows tall' },
  W: { w: 4, h: 1, label: 'Wide', plain: 'Wide — the full width, one row' },
  L: { w: 4, h: 2, label: 'Large', plain: 'Large — the full width, two rows tall' },
  F: { w: 4, h: 0, label: 'Full', plain: 'Full width — as tall as it needs to be' },
};

export const STYLES = { card: 'White', soft: 'Tinted', accent: 'Brand color', color: 'Custom color' };

// Who a card is for. "everyone" cards can be narrowed in the App Builder (Visitors or Signed in);
// the rest are fixed by what the card is.
export const AUDIENCES = { everyone: 'Everyone', visitors: 'Visitors', members: 'Signed in', leaders: 'Leaders', staff: 'Staff' };
export const NARROWABLE = ['visitors', 'members'];

// Levels: who is looking, from the least signed-in to the most. A card (and one Quick links tile or Link list link) can be
// shown to any set of them. `who` is what the App Builder says next to each box.
export const LEVELS = [
  { id: 'visitor', label: 'Visitors', short: 'Visitors', who: 'Not signed in' },
  { id: 'waiting', label: 'Waiting accounts', short: 'Waiting', who: 'Signed in, not yet connected to a person' },
  { id: 'volunteer', label: 'Volunteers and members', short: 'Members', who: 'Signed in, no leader role' },
  { id: 'leader', label: 'Team leaders', short: 'Leaders', who: 'Team leaders' },
  { id: 'staff', label: 'Staff', short: 'Staff', who: 'Staff' },
  { id: 'admin', label: 'Admins', short: 'Admins', who: 'Admins' },
];
export const LEVEL_IDS = LEVELS.map((l) => l.id);
// The older single audiences, as sets of levels. Layouts saved with one of them keep working: it is read as its set.
export const AUDIENCE_LEVELS = {
  everyone: LEVEL_IDS,
  visitors: ['visitor', 'waiting'],
  members: ['volunteer', 'leader', 'staff', 'admin'],
  leaders: ['leader', 'staff', 'admin'],
  staff: ['staff', 'admin'],
};
export const levelsForAudience = (a) => AUDIENCE_LEVELS[a] || LEVEL_IDS;
// The most a card of this kind can ever be shown to: its built-in audience. A church can narrow it, never widen it.
export const ceilingOf = (type) => levelsForAudience(WIDGETS[type]?.audience);
const sameSet = (a, b) => a.length === b.length && a.every((x) => b.includes(x));

// Cards are grouped by purpose in the App Builder's "Add a card" sheet.
export const GROUPS = [
  ['week', 'Their week'],
  ['church', 'From the church'],
  ['links', 'Links and buttons'],
  ['leaders', 'For leaders'],
  ['staff', 'For staff'],
  ['words', 'Your own words and pictures'],
];

// half / full: the two widths a card can have (each is one of the SIZES above; `sizes` lists them).
// size: the width a new card starts at. fields: what the App Builder lets you fill in.
// image: can show a picture behind it. group, blurb, audience: how the card is described and who sees it.
// add: false keeps a card that older layouts use working, without offering it for new ones.
export const WIDGETS = {
  button: { label: 'Button', blurb: 'A tile that opens a tab, a page or a website.', group: 'links', audience: 'everyone', hint: 'A tile that opens a tab, page or website.', half: 'M', full: 'W', size: 'M', style: 'soft', fields: ['label', 'icon', 'link'], image: true },
  image: { label: 'Picture', blurb: 'A photo or graphic for an event or series. Can open a link.', group: 'words', audience: 'everyone', hint: 'A photo or graphic, for an event or series. Can open a link.', half: 'T', full: 'L', size: 'L', style: 'card', fields: ['title', 'link'], image: true },
  welcome: { label: 'Welcome for visitors', blurb: 'The next service, an “I’m new here” button and directions. Never shown to members.', group: 'church', audience: 'visitors', hint: 'Shows the next service, “I’m new here” and Directions to visitors and people waiting to be connected. Members never see it.', full: 'F', size: 'F', style: 'card', fields: ['title', 'text'], image: true },
  countdown: { label: 'Next service countdown', blurb: 'Counts down to the next service, then says “We’re live”.', group: 'church', audience: 'everyone', hint: 'Counts down to the next service from your repeating services, then says “We’re live” and opens Watch while it’s on.', half: 'T', full: 'W', size: 'W', style: 'accent', fields: ['title', 'campus'] },
  events: { label: 'Coming up (events)', blurb: 'The next events from Events in the hub.', group: 'church', audience: 'everyone', hint: 'The next events from Events in the hub. Half width shows the next one with its picture.', half: 'T', full: 'F', size: 'F', style: 'card', fields: ['title'] },
  thisweek: { label: 'Your week', blurb: 'What each person is serving, events they’re going to, and service times.', group: 'week', audience: 'members', hint: 'One card for each signed-in person: what they’re serving, events they’re going to, and the service times at their campus.', full: 'F', size: 'F', style: 'card', fields: ['title'] },
  serving: { label: 'My serving', blurb: 'When a volunteer serves next.', group: 'week', audience: 'members', hint: 'Signed-in volunteers see when they serve next. Requests waiting for a reply are on the Please reply card instead.', half: 'T', full: 'F', size: 'F', style: 'card', fields: [], add: false },
  tasks: { label: 'My tasks', blurb: 'Open tasks for whoever is signed in.', group: 'week', audience: 'members', hint: 'Open tasks for whoever is signed in. Hidden for guests.', half: 'T', full: 'F', size: 'F', style: 'card', fields: [] },
  times: { label: 'Service times', blurb: 'Every campus’s times and address, the person’s own campus first.', group: 'church', audience: 'everyone', hint: 'From your repeating services, with each campus address. A person’s own campus comes first.', half: 'T', full: 'F', size: 'F', style: 'card', fields: ['title'] },
  sermon: { label: 'Latest message', blurb: 'The newest message from Media. Says “Live now” while you’re live.', group: 'church', audience: 'everyone', hint: 'The newest message from Media in the hub, with its picture. Says “Live now” while you’re live.', half: 'T', full: 'L', size: 'L', style: 'card', fields: ['title'] },
  watch: { label: 'Livestream', blurb: 'The player, or a tile that opens Watch.', group: 'church', audience: 'everyone', hint: 'The player (full width), or a tile that opens Watch.', half: 'T', full: 'F', size: 'F', style: 'card', fields: ['title'] },
  text: { label: 'Text', blurb: 'A heading and a few lines.', group: 'words', audience: 'everyone', hint: 'A heading and a few lines.', half: 'T', full: 'F', size: 'F', style: 'card', fields: ['title', 'text'] },
  announcement: { label: 'Announcement', blurb: 'News people shouldn’t miss. Can’t be hidden in Customise Home.', group: 'church', audience: 'everyone', hint: 'A short banner for news people shouldn’t miss. It can open a tab or website, and hides itself after the date you choose. People can’t hide it in Customise Home.', full: 'F', size: 'F', style: 'soft', fields: ['title', 'text', 'link', 'ends'] },
  linklist: { label: 'Link list', blurb: 'A tidy list of up to 8 links.', group: 'links', audience: 'everyone', hint: 'A tidy list of links (up to 8), each opening a tab or a website.', half: 'T', full: 'F', size: 'F', style: 'card', fields: ['title', 'links'] },
  quicklinks: { label: 'Quick links', blurb: 'Two to six tiles. Starts as Give, Events, Watch live and Connect.', group: 'links', audience: 'everyone', hint: 'Choose and order two to six tiles, each opening a part of the app or a website. It starts as Give, Events, Watch live and Connect. A tile is left out when that part of the app isn’t set up.', full: 'F', size: 'F', style: 'card', fields: ['tiles'] },
  attention: { label: 'Needs your attention', blurb: 'Open spots, replies and follow-ups for the week. Read only.', group: 'leaders', audience: 'leaders', hint: 'Counts of what needs a leader this week: open spots, people who haven’t replied, declined spots and follow-ups. It shows only what that person’s role already lets them see in the hub.', full: 'F', size: 'F', style: 'card', fields: [] },
  weekservices: { label: 'This week’s services', blurb: 'Each service this week with filled and open spots.', group: 'leaders', audience: 'leaders', hint: 'Each service this week and how full its teams are, for the leader’s own campuses and teams.', full: 'F', size: 'F', style: 'card', fields: [] },
  quickactions: { label: 'Quick actions', blurb: 'Take attendance, Schedule and People, each opening in the app.', group: 'leaders', audience: 'leaders', hint: 'Shortcuts for leaders, each opening a screen in the app: Take attendance (for anyone with the Attendance switch), Schedule (My teams) and People (a lookup). Nobody gets a shortcut to something they can’t open.', full: 'F', size: 'F', style: 'card', fields: [] },
  lastsunday: { label: 'Last Sunday', blurb: 'Attendance at each campus on the latest Sunday with a count.', group: 'staff', audience: 'staff', hint: 'Attendance for the latest Sunday that has a count, at each campus the account covers. The same numbers as Attendance in the hub. Staff and admins only.', full: 'F', size: 'F', style: 'card', fields: [] },
  biblestudies: { label: 'Bible studies', blurb: 'Last week’s sessions and how many people came.', group: 'staff', audience: 'staff', hint: 'Last week’s Bible study sessions and how many people took part, the same numbers as the Bible studies page. Staff and admins only.', full: 'F', size: 'F', style: 'card', fields: [] },
  lifegroups: { label: 'Life groups', blurb: 'How many groups there are and how many people are in one.', group: 'staff', audience: 'staff', hint: 'How many groups there are and how many people are in a group, the same numbers as the Groups page, in your church’s own word for groups. Staff and admins only.', full: 'F', size: 'F', style: 'card', fields: [] },
};
for (const d of Object.values(WIDGETS)) d.sizes = [d.half, d.full].filter(Boolean);

// A card's width as the App Builder says it: full or half.
export const widthOf = (w) => ((SIZES[w.size] || SIZES.F).w <= 2 ? 'half' : 'full');

// Cards saved before there were two widths keep working: a size the type still has stays, a
// narrower old size (Small, Medium, Square) becomes half width and a wider one (Wide, Large, Full) full width.
export function normaliseSize(type, size) {
  const d = WIDGETS[type];
  if (!d) return size;
  if (d.sizes.includes(size)) return size;
  if (!SIZES[size]) return d.size;
  return SIZES[size].w <= 2 && d.half ? d.half : d.full;
}

// Cards some accounts must always see: a person can't hide them in Customise Home. The Please reply card
// is also locked on, but it isn't a layout card (it appears by itself, first, when someone is waiting on you).
export const isLocked = (w) => w.type === 'announcement';

// Who is looking: { signedIn, level, leader, staff, attendance }. A visitor, or an account still waiting to be connected, is not signed in
// as far as the app's cards go. `level` is one of LEVELS. Accepts the server's user (role, limited, attendance) or the app's (role, switches).
const RANK = ['volunteer', 'leader', 'staff', 'admin'];
export const levelOf = (u) => (!u ? 'visitor' : u.limited ? 'waiting' : RANK.includes(u.role) ? u.role : 'volunteer');
export const whoIs = (u) => (!u || u.limited ? { signedIn: false, level: levelOf(u), leader: false, staff: false, attendance: false }
  : { signedIn: true, level: levelOf(u), leader: RANK.indexOf(u.role) >= 1, staff: RANK.indexOf(u.role) >= 2, attendance: Boolean(u.attendance ?? u.switches?.attendance) });

// Which audience a card has: its kind's, or the one the church narrowed an "everyone" card to (the older way of saying it).
export const audienceOf = (w) => {
  const d = WIDGETS[w.type];
  return d && d.audience === 'everyone' && NARROWABLE.includes(w.audience) ? w.audience : d?.audience;
};

// The levels a card is shown to: the ones saved on it (never more than its kind allows), else its older audience as a set.
export function levelsOf(w) {
  if (!WIDGETS[w.type]) return [];
  if (!Array.isArray(w.levels)) return levelsForAudience(audienceOf(w));
  const max = ceilingOf(w.type);
  return LEVEL_IDS.filter((l) => w.levels.includes(l) && max.includes(l));
}

// The levels one Quick links tile or Link list link is shown to: its own, within its card's. No `levels` means as wide as the card.
export const itemLevelsOf = (item, card) => {
  const base = levelsOf(card);
  return Array.isArray(item?.levels) ? base.filter((l) => item.levels.includes(l)) : base;
};
export const canSeeItem = (item, card, who) => itemLevelsOf(item, card).includes(who.level);

// A short name for a set of levels: the older audience it matches, else the levels themselves.
export function levelsLabel(levels) {
  const hit = Object.keys(AUDIENCE_LEVELS).find((a) => sameSet(AUDIENCE_LEVELS[a], levels));
  if (hit) return AUDIENCES[hit];
  const names = LEVELS.filter((l) => levels.includes(l.id)).map((l) => l.short);
  return names.length > 3 ? `${names.length} levels` : names.join(', ') || 'Nobody';
}

// Is this card for that person? The same rule decides what the app draws and which cards a saved layout may name.
export function canSeeCard(w, who) {
  if (!WIDGETS[w.type]) return false;
  // The Attendance switch opens Quick actions (Take attendance) for a volunteer, while it is shown at its standard audience.
  if (w.type === 'quickactions' && !Array.isArray(w.levels) && who.signedIn && who.attendance) return true;
  return levelsOf(w).includes(who.level);
}

export const MAX_LINKS = 8;

// Quick links: two to six tiles, each a part of the app or a website. `member` places are for signed-in people (left out
// for visitors and accounts still waiting to be connected). A saved Home with no `tiles` shows the first four.
export const QUICK_MIN = 2;
export const QUICK_MAX = 6;
export const QUICK_LABEL_MAX = 20;
export const QUICK_DESTS = {
  give: { label: 'Give', icon: 'heart' },
  events: { label: 'Events', icon: 'calendar' },
  watch: { label: 'Watch live', icon: 'play' },
  connect: { label: 'Connect', icon: 'hand' },
  serve: { label: 'Serve', icon: 'calendar', member: true },
  groups: { label: 'Groups', icon: 'people', member: true },
  chat: { label: 'Chat', icon: 'chat', member: true },
  tasks: { label: 'Tasks', icon: 'check', member: true },
  giving: { label: 'My giving', icon: 'gift', member: true },
  myinfo: { label: 'My info', icon: 'user', member: true },
};
export const DEFAULT_QUICK = ['give', 'events', 'watch', 'connect'].map((dest) => ({ dest }));
export const quickTilesOf = (w) => (Array.isArray(w.tiles) ? w.tiles : DEFAULT_QUICK);

// A YYYY-MM-DD date that exists on the calendar.
export const isDay = (v) => { const d = new Date(`${v}T00:00:00Z`); return /^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) && !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v; };

// An announcement stays up through its end date and hides the day after. `today` is the church's
// own date (YYYY-MM-DD); it is passed in so nothing here reads the clock.
export const announcementLive = (w, today) => !w.ends || !today || w.ends >= today;

// Can a button or link open this tab? Link tabs go to a website instead of a screen, and a Page
// tab that is switched off isn't offered; the built-in tabs always open (from More when off).
// "giving" is My giving, which isn't a tab.
export const linkableTab = (tabs, tabId) => tabId === 'giving' || (tabs || []).some((t) => t.id === tabId && t.type !== 'link' && (t.on || t.type !== 'page'));

export const ICONS = ['home', 'calendar', 'user', 'people', 'play', 'video', 'heart', 'gift', 'hand', 'chat', 'bell', 'book', 'music', 'map', 'phone', 'clock', 'check', 'tasks', 'info', 'link', 'image', 'send', 'coffee', 'shirt', 'menu'];

export const isHex = (v) => /^#[0-9a-f]{6}$/i.test(String(v || ''));
export const isAppImage = (v) => /^\/uploads\/app\/[\w-]+\.(jpg|png|webp)$/.test(String(v || ''));

// Home screens saved before widgets: a "buttons" block becomes one Button widget per button,
// and everything else keeps its place. Sizes saved before there were two widths are brought to
// full or half width (see normaliseSize), and the "I’m new here" button every church started with
// is for visitors only now, as the Welcome card is.
export function upgradeHome(home = []) {
  return home.flatMap((b, i) => {
    if (b.type === 'buttons') {
      return (b.items || []).map((x, j) => ({
        id: `${b.id || `b${i}`}-${j}`, type: 'button', size: 'M', style: j === 0 ? 'accent' : 'soft',
        label: x.label, icon: guessIcon(x), ...(x.url ? { url: x.url } : { tab: x.tab }),
      }));
    }
    const w = { ...b, size: normaliseSize(b.type, b.size || WIDGETS[b.type]?.size || 'F') };
    if (w.type === 'button' && w.id === 'new' && w.tab === 'connect' && !w.audience) w.audience = 'visitors';
    return [w];
  });
}

function guessIcon(x) {
  const t = `${x.tab || ''} ${x.label || ''}`.toLowerCase();
  if (/give|giving/.test(t)) return 'heart';
  if (/watch|live|stream/.test(t)) return 'play';
  if (/new|connect|visit/.test(t)) return 'hand';
  if (/serve|schedule/.test(t)) return 'calendar';
  if (/chat/.test(t)) return 'chat';
  return 'link';
}

// What a new church's app starts with (the App Builder's "Reset to starting layout" too).
export const DEFAULT_APP = {
  // Signed in: Home, Serve, Give (in the middle), Chat, More. Watch and Events are one tap from Home's Quick links and in More;
  // Chat is a tab, so Home's header doesn't repeat it. Visitors get Home, Events, Give, More (see tabs() in member/main.js).
  tabs: [
    { id: 'home', type: 'home', label: 'Home', icon: 'home', on: true },
    { id: 'serve', type: 'serve', label: 'Serve', icon: 'calendar', on: true },
    { id: 'give', type: 'give', label: 'Give', icon: 'heart', on: true },
    { id: 'chat', type: 'chat', label: 'Chat', icon: 'chat', on: true },
    { id: 'events', type: 'events', label: 'Events', icon: 'calendar', on: false },
    { id: 'watch', type: 'watch', label: 'Watch', icon: 'play', on: false },
    { id: 'connect', type: 'connect', label: 'Connect', icon: 'hand', on: false },
    { id: 'tasks', type: 'tasks', label: 'Tasks', icon: 'check', on: false },
    { id: 'more', type: 'more', label: 'More', icon: 'menu', on: true },
  ],
  // Leaders see Quick actions and This week’s services, staff and admins also Last Sunday, Bible studies and Life groups
  // (owner, 2 Dec, in place of Needs your attention), visitors the Welcome card, everyone else Your week,
  // Quick links, the latest message and what’s coming up. The audience of each is in WIDGETS. Needs your
  // attention is not on the standard Home (owner, 2 Dec: teams are scheduled a month or two ahead); a church
  // can still add it from Add a card.
  home: [
    { id: 'quickactions', type: 'quickactions', size: 'F', style: 'card' },
    { id: 'welcome', type: 'welcome', size: 'F', style: 'card', title: 'Welcome' },
    { id: 'thisweek', type: 'thisweek', size: 'F', style: 'card' },
    { id: 'weekservices', type: 'weekservices', size: 'F', style: 'card' },
    { id: 'lastsunday', type: 'lastsunday', size: 'F', style: 'card' },
    { id: 'biblestudies', type: 'biblestudies', size: 'F', style: 'card' },
    { id: 'lifegroups', type: 'lifegroups', size: 'F', style: 'card' },
    { id: 'quicklinks', type: 'quicklinks', size: 'F', style: 'card' },
    { id: 'sermon', type: 'sermon', size: 'L', style: 'card' },
    { id: 'events', type: 'events', size: 'F', style: 'card', title: 'Coming up' },
    { id: 'tasks', type: 'tasks', size: 'F', style: 'card' },
    { id: 'times', type: 'times', size: 'F', style: 'card', title: 'Service times', audience: 'visitors' },
  ],
  watch_url: '',
  give_url: '',
  connect: {
    title: 'We’d love to meet you',
    intro: 'Let us know you were here, and how we can help.',
    interests: ['Learning more about the church', 'Baptism', 'Joining a small group', 'Serving on a team', 'Talking with a pastor'],
  },
};

// How many things differ between what's published and what's being edited: cards and tabs added, removed or changed, a
// changed order, and each of the links and the connect card.
const stable = (v) => JSON.stringify(v, (_k, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([p], [q]) => (p < q ? -1 : 1))) : x));
export function countChanges(a, b) {
  let n = 0;
  for (const list of ['tabs', 'home']) {
    const ia = new Map(a[list].map((x) => [x.id, x]));
    const ib = new Map(b[list].map((x) => [x.id, x]));
    for (const [id, x] of ib) if (!ia.has(id) || stable(ia.get(id)) !== stable(x)) n++;
    for (const id of ia.keys()) if (!ib.has(id)) n++;
    const common = (m, o) => [...m.keys()].filter((id) => o.has(id));
    if (stable(common(ia, ib)) !== stable(common(ib, ia))) n++;
  }
  for (const k of ['watch_url', 'give_url', 'connect']) if (stable(a[k]) !== stable(b[k])) n++;
  return n;
}

