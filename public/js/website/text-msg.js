// What the editor will accept from the canvas frame about typing in place (R5). The frame is untrusted: these checks decide
// what, if anything, becomes part of the page. A message names a block that is on the page and one of the few fields that
// can be typed in, and carries plain lines with mark ranges. Never HTML. The result goes on through the same cleaners the
// server runs on save (cleanText, cleanRich, cleanLink), so a typed javascript: link, a script tag or a huge string can't
// get through. Pure: no page, no browser; tests give it hostile input.
import { LIMITS, cleanText, cleanRich, cleanLink, cutText, has, isId, BLOCKS } from '../site/registry.js';

// The only fields that can be typed in on the page: a heading's words, a text block's body and a button's label.
export const IN_PLACE = { heading: { text: 'plain' }, text: { body: 'rich' }, button: { label: 'plain' } };
export const inPlaceFields = (type) => (has(IN_PLACE, type) ? Object.keys(IN_PLACE[type]) : []);
export const isRichField = (type, field) => has(IN_PLACE, type) && has(IN_PLACE[type], field) && IN_PLACE[type][field] === 'rich';

const MAX_LINES = 400;
const MAX_LINE = 20000;
const MAX_ALL = 100000; // past this the message is plainly not typing: it is dropped, not trimmed
const MAX_MARKS = 400;
const KINDS = ['p', 'h3', 'h4', 'ul', 'ol'];

// The block a message is about, or null: the id must be on the page and the field must be typeable for that block's type.
function target(m, lookup) {
  if (!m || typeof m !== 'object' || Array.isArray(m)) return null;
  if (typeof m.id !== 'string' || !isId(m.id) || typeof m.field !== 'string') return null;
  const b = lookup(m.id);
  if (!b || typeof b !== 'object' || !has(IN_PLACE, b.type) || !has(IN_PLACE[b.type], m.field)) return null;
  return { id: m.id, field: m.field, type: b.type, rich: IN_PLACE[b.type][m.field] === 'rich' };
}

// Don't cut a character in two: a boundary inside a surrogate pair moves to after the pair.
const safeCut = (s, i) => (i > 0 && i < s.length && s.charCodeAt(i - 1) >= 0xd800 && s.charCodeAt(i - 1) <= 0xdbff && s.charCodeAt(i) >= 0xdc00 && s.charCodeAt(i) <= 0xdfff ? i + 1 : i);

// "words" and [[from, to, flags, href?]] → runs ({ t, b?, i?, href? }). Marks may overlap or lie about their size; each
// character gets the union of the marks over it. A link that isn't allowed is dropped (and counted), the words stay.
export function runsFrom(s, marks, bad = { links: 0 }) {
  const cuts = new Set([0, s.length]);
  const good = [];
  for (const mk of Array.isArray(marks) ? marks.slice(0, MAX_MARKS) : []) {
    if (!Array.isArray(mk)) continue;
    const [from, to, flags, href] = mk;
    if (!Number.isInteger(from) || !Number.isInteger(to) || from < 0 || to > s.length || from >= to) continue;
    const f = Number.isInteger(flags) && flags >= 0 && flags <= 3 ? flags : 0;
    let link = '';
    if (typeof href === 'string' && href) { link = cleanLink(href); if (!link) bad.links++; }
    if (!f && !link) continue;
    good.push({ from: safeCut(s, from), to: safeCut(s, to), f, link });
    cuts.add(safeCut(s, from));
    cuts.add(safeCut(s, to));
  }
  const at = [...cuts].sort((a, b) => a - b);
  const out = [];
  for (let n = 0; n + 1 < at.length; n++) {
    const [a, b] = [at[n], at[n + 1]];
    if (a >= b) continue;
    let flags = 0;
    let href = '';
    for (const g of good) if (g.from <= a && g.to >= b) { flags |= g.f; if (g.link) href = g.link; }
    const run = { t: s.slice(a, b) };
    if (flags & 1) run.b = true;
    if (flags & 2) run.i = true;
    if (href) run.href = href;
    const last = out[out.length - 1];
    if (last && !!last.b === !!run.b && !!last.i === !!run.i && last.href === run.href) last.t += run.t; else out.push(run);
  }
  return out.flatMap(splitRun);
}

// A run is cleaned to LIMITS.runText characters; a longer paragraph typed in place becomes several runs of that size (never
// cut inside a character) so nothing is lost on the next redraw. cleanRich shows them joined, as one paragraph.
function splitRun(run) {
  if (run.t.length <= LIMITS.runText) return [run];
  const parts = [];
  for (let p = 0; p < run.t.length;) {
    let e = Math.min(p + LIMITS.runText, run.t.length);
    const c = run.t.charCodeAt(e - 1);
    if (e < run.t.length && c >= 0xd800 && c <= 0xdbff) e--; // keep a surrogate pair together
    parts.push({ ...run, t: run.t.slice(p, e) });
    p = e;
  }
  return parts;
}

// Does this text message belong to the field the frame said it is typing in? (`typingIn` is { id, field } or null.)
export const isTypingIn = (typingIn, c) => Boolean(typingIn && c && c.id === typingIn.id && c.field === typingIn.field);

// message → { id, field, value, links } or null. value is a string (heading, button) or rich nodes (text), already cleaned.
// `links` counts links that were refused, so the editor can say so once.
export function cleanTextMessage(m, lookup) {
  const t = target(m, lookup);
  if (!t || !Array.isArray(m.lines) || m.lines.length > MAX_LINES * 4) return null;
  let total = 0;
  const lines = [];
  for (const l of m.lines.slice(0, MAX_LINES)) {
    if (!l || typeof l !== 'object' || typeof l.s !== 'string' || !KINDS.includes(l.k)) continue;
    total += l.s.length;
    if (total > MAX_ALL) return null;
    lines.push({ k: l.k, s: cutText(l.s, MAX_LINE), m: l.m });
  }
  if (!t.rich) {
    const max = BLOCKS[t.type].props[t.field].max;
    return { id: t.id, field: t.field, value: cleanText(lines.map((l) => l.s).join(' '), max), links: 0 };
  }
  const bad = { links: 0 };
  const nodes = [];
  for (const l of lines) {
    const runs = runsFrom(l.s, l.m, bad);
    if (!runs.length) continue;
    if (l.k === 'ul' || l.k === 'ol') {
      const last = nodes[nodes.length - 1];
      if (last && last.k === l.k) last.items.push(runs); else nodes.push({ k: l.k, items: [runs] });
    } else nodes.push({ k: l.k, runs });
  }
  return { id: t.id, field: t.field, value: cleanRich(nodes.slice(0, LIMITS.richNodes)), links: bad.links };
}

// The frame says it started or stopped typing in a field, and what the formatting bar should show. Booleans are only ever
// true or false; the link's address is only kept if it passes cleanLink.
export function cleanEditMessage(m, lookup) {
  if (!m || typeof m !== 'object' || Array.isArray(m) || typeof m.on !== 'boolean') return null;
  if (!m.on) return { on: false };
  const t = target(m, lookup);
  if (!t) return null;
  const f = m.fmt && typeof m.fmt === 'object' ? m.fmt : {};
  const href = typeof f.href === 'string' ? cleanLink(f.href) : '';
  return {
    on: true, id: t.id, field: t.field, rich: t.rich,
    fmt: t.rich ? { b: f.b === true, i: f.i === true, ul: f.ul === true, ol: f.ol === true, link: f.link === true, href, range: f.range === true, cmd: f.cmd === true } : { b: false, i: false, ul: false, ol: false, link: false, href: '', range: false, cmd: false },
  };
}

// Where the pointer is in the frame, for the "+" points: two finite numbers, or null for "left the frame".
export function cleanPointer(m) {
  if (!m || typeof m !== 'object' || Array.isArray(m)) return undefined;
  if (m.x === null && m.y === null) return null;
  const ok = (n) => typeof n === 'number' && Number.isFinite(n) && Math.abs(n) <= 100000;
  return ok(m.x) && ok(m.y) ? { x: Math.round(m.x), y: Math.round(m.y) } : undefined;
}
