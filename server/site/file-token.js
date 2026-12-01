// Short-lived, per-photo links for the website team's pictures (R6). The preview page and the editor's canvas are sandboxed
// documents with no origin of their own, so the browser never sends them the Hub's cookie and a picture fetched by one can't be
// checked against a sign-in. Instead, a signed-in website editor is handed an address for each photo that carries a signature
// (HMAC-SHA256 over the photo's name and an expiry, with a key kept in the church's own settings), and the file route accepts
// either a signed-in website editor or a valid, unexpired signature for that one photo. No editor, no signature: the file is
// refused. A signature opens one photo for a few hours and can't be changed to open another.
import crypto from 'node:crypto';
import { getSetting, setSetting } from '../db.js';

export const TOKEN_SECONDS = 6 * 3600;
const KEY = 'site_file_key';
const SHAPE = /^(\d{9,12})-([0-9a-f]{32})$/;

function key(db) {
  let k = getSetting(db, KEY, null);
  if (typeof k !== 'string' || !/^[0-9a-f]{64}$/.test(k)) { k = crypto.randomBytes(32).toString('hex'); setSetting(db, KEY, k); }
  return Buffer.from(k, 'hex');
}
const mac = (db, name, exp) => crypto.createHmac('sha256', key(db)).update(`site-file:${name}:${exp}`).digest('hex').slice(0, 32);

export function signFile(db, name, nowMs = Date.now()) {
  const exp = Math.floor(nowMs / 1000) + TOKEN_SECONDS;
  return `${exp}-${mac(db, name, exp)}`;
}
export function verifyFile(db, name, token, nowMs = Date.now()) {
  const m = SHAPE.exec(typeof token === 'string' ? token : '');
  if (!m || typeof name !== 'string') return false;
  if (Number(m[1]) < Math.floor(nowMs / 1000)) return false;
  const want = Buffer.from(mac(db, name, m[1]), 'hex');
  const got = Buffer.from(m[2], 'hex');
  return want.length === got.length && crypto.timingSafeEqual(want, got);
}
export const isToken = (t) => typeof t === 'string' && SHAPE.test(t);
