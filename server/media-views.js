// Media stats: the Hub counts video plays itself, anonymously (no Mux Data, no outside service).
//
// A view is counted when a video actually starts playing: the player's first "playing" event for that
// video on that page load (public/js/video.js). Pausing and resuming, or seeking, counts nothing more;
// opening the same video again on a new page load is a new view.
//
// Only a daily total is stored, per video, place and live-or-recorded (table media_views). Nothing about
// the viewer is kept: no person, address or device. So a member's viewing can't be looked up, by anyone.
import { liveNow } from './media.js';

export const VIEW_SOURCES = ['app', 'website', 'hub'];
export const RANGES = [7, 30, 90];

export const addDays = (day, n) => new Date(Date.parse(`${day}T12:00:00Z`) + n * 864e5).toISOString().slice(0, 10);

// What the app may play: published, and a Mux video needs its playback id (same rule as the Watch tab).
const SHOWN = "status = 'published' AND (source != 'mux' OR playback_id IS NOT NULL)";

// Counts one view for `today` (the church's date). `body` is whatever the browser sent: it must be exactly
// { source, id } for a library video or { source, live: true } for the live stream, and nothing else.
// Returns true when counted. Anything else is quietly ignored (the route answers the same either way).
export function recordView(db, body, today) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return false;
  if (Object.keys(body).some((k) => !['id', 'live', 'source'].includes(k))) return false;
  if (!VIEW_SOURCES.includes(body.source)) return false;
  if (body.live !== undefined && typeof body.live !== 'boolean') return false;
  const live = body.live === true;
  let mediaId = 0;
  if (live) {
    // Only while a stream is on and shown to the public.
    const now = liveNow(db);
    if (!now || now.public === false || body.id !== undefined) return false;
  } else {
    if (!Number.isInteger(body.id) || body.id < 1) return false;
    if (!db.prepare(`SELECT 1 FROM media WHERE id = ? AND ${SHOWN}`).get(body.id)) return false;
    mediaId = body.id;
  }
  db.prepare(`INSERT INTO media_views (media_id, day, source, live, count) VALUES (?, ?, ?, ?, 1)
    ON CONFLICT (media_id, day, source, live) DO UPDATE SET count = count + 1`).run(mediaId, today, body.source, live ? 1 : 0);
  return true;
}

// The day counting began (so an empty page can say so): the setting the migration made.
export function viewsSince(db) {
  const v = db.prepare("SELECT value FROM settings WHERE key = 'media_views_since'").get();
  try { return v ? JSON.parse(v.value) : null; } catch { return null; }
}

// Views per day for the `days` days ending `today`, oldest first, zero where nothing was counted.
export function dailyViews(db, today, days) {
  const from = addDays(today, 1 - days);
  const by = new Map(db.prepare('SELECT day, SUM(count) n FROM media_views WHERE day BETWEEN ? AND ? GROUP BY day').all(from, today).map((r) => [r.day, r.n]));
  return Array.from({ length: days }, (_, i) => { const day = addDays(from, i); return { day, n: by.get(day) || 0 }; });
}

export const totalViews = (db, from, to) => db.prepare('SELECT COALESCE(SUM(count), 0) n FROM media_views WHERE day BETWEEN ? AND ?').get(from, to).n;

// Everything the Media stats page draws, for the last `days` days ending `today`.
export function viewStats(db, today, days) {
  const from = addDays(today, 1 - days);
  const sum = (where, ...args) => db.prepare(`SELECT COALESCE(SUM(count), 0) n FROM media_views WHERE day BETWEEN ? AND ? ${where}`).get(from, today, ...args).n;
  const totals = Object.fromEntries(RANGES.map((d) => [d, totalViews(db, addDays(today, 1 - d), today)]));
  const bySource = db.prepare('SELECT source, SUM(count) n FROM media_views WHERE day BETWEEN ? AND ? GROUP BY source').all(from, today);
  const top = db.prepare(`SELECT v.media_id id, SUM(v.count) views, MAX(v.day) last_day, m.title
      FROM media_views v LEFT JOIN media m ON m.id = v.media_id
      WHERE v.day BETWEEN ? AND ? AND v.live = 0 GROUP BY v.media_id ORDER BY views DESC, last_day DESC LIMIT 20`).all(from, today)
    .map((r) => ({ id: r.id, title: r.title || 'A video that was removed', views: r.views, last_day: r.last_day }));
  return {
    today, days, since: viewsSince(db), totals,
    views: sum(''), live: sum('AND live = 1'), recorded: sum('AND live = 0'),
    by_source: VIEW_SOURCES.map((s) => ({ source: s, n: bySource.find((r) => r.source === s)?.n || 0 })),
    daily: dailyViews(db, today, days),
    top,
    ever: db.prepare('SELECT COALESCE(SUM(count), 0) n FROM media_views').get().n,
  };
}

// One video's own numbers, for its page in Media.
export function videoViews(db, id, today) {
  const r = db.prepare(`SELECT COALESCE(SUM(count), 0) total, COALESCE(SUM(CASE WHEN day BETWEEN ? AND ? THEN count END), 0) last_30, MAX(day) last_day
    FROM media_views WHERE media_id = ?`).get(addDays(today, -29), today, id);
  return { total: r.total, last_30: r.last_30, last_day: r.last_day || null };
}
