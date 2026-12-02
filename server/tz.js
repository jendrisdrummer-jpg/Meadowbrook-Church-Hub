// Time zone helpers built on Intl (no dependency). The Google calendar copy keeps each event's own zone and shows
// everything in one display zone, so we need: is this a real zone name, what wall-clock time is it in a zone at an
// instant, and what instant is a wall-clock time in a zone. DST is handled by Intl, never by hand.

const formatters = new Map();
function formatter(zone) {
  let f = formatters.get(zone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
    formatters.set(zone, f);
  }
  return f;
}

// Plain zone names only ("America/Chicago", "UTC", "Etc/GMT+5"): a short allow-list of characters is checked before
// Intl sees the text, and a name Intl doesn't know ("Central Standard Time") is refused.
const known = new Map();
export function validZone(zone) {
  if (typeof zone !== 'string' || zone.length === 0 || zone.length > 64) return false;
  for (const ch of zone) if (!/[A-Za-z0-9_+\-/]/.test(ch)) return false;
  if (known.has(zone)) return known.get(zone);
  let ok = false;
  try { formatter(zone); ok = true; } catch { ok = false; }
  if (known.size < 500) known.set(zone, ok);
  return ok;
}

// The wall-clock parts in `zone` at the instant `ms`.
export function msToWall(ms, zone) {
  const p = {};
  for (const { type, value } of formatter(zone).formatToParts(new Date(ms))) p[type] = value;
  return { y: Number(p.year), mo: Number(p.month), d: Number(p.day), h: Number(p.hour) % 24, mi: Number(p.minute), s: Number(p.second) };
}

const wallAsUtc = (w) => Date.UTC(w.y, w.mo - 1, w.d, w.h, w.mi, w.s);
export const zoneOffsetMs = (ms, zone) => wallAsUtc(msToWall(ms, zone)) - Math.floor(ms / 1000) * 1000;

// The instant (ms) when the clocks in `zone` show y-mo-d h:mi:s. A time that happens twice (the autumn repeat) takes
// the first; a time that doesn't exist (the spring gap) is read with the offset from before the change, so it lands
// an hour later on the clock, as calendar programs do.
export function wallToMs(y, mo, d, h, mi, s, zone) {
  const guess = Date.UTC(y, mo - 1, d, h, mi, s);
  const before = guess - zoneOffsetMs(guess - 864e5, zone);
  const after = guess - zoneOffsetMs(guess + 864e5, zone);
  const fits = (ms) => wallAsUtc(msToWall(ms, zone)) === guess;
  const ok = [before, after].filter(fits);
  return ok.length ? Math.min(...ok) : before;
}

export const pad = (n, w = 2) => String(n).padStart(w, '0');
export const wallText = (w) => `${pad(w.y, 4)}-${pad(w.mo)}-${pad(w.d)}T${pad(w.h)}:${pad(w.mi)}:${pad(w.s)}`;
export const instantText = (ms) => new Date(ms).toISOString().slice(0, 19) + 'Z';
