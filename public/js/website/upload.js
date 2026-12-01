// Adding photos (R6): the browser makes the two sizes the site keeps (so the original never leaves the device and a phone
// photo's location is dropped by the re-draw), then sends each to the server, which checks them again. The pure parts (the
// sizes, what a chosen file may be) are exported so they can be tested without a browser.
import { api } from '../lib.js';

export const MAX_PICK = 10 * 1024 * 1024; // the largest file someone may choose
export const EDGES = { large: 1920, small: 800 }; // longest side of the two kept sizes
export const MAX_SOURCE_PIXELS = 120e6; // a picture bigger than this could use up the browser's memory
export const ACCEPT = 'image/jpeg,image/png,image/webp,image/heic,image/heif,.jpg,.jpeg,.png,.webp,.heic,.heif';

// Never bigger than it was, longest side at most `edge`.
export function targetSize(w, h, edge) {
  const s = Math.min(1, edge / Math.max(w, h));
  return { w: Math.max(1, Math.round(w * s)), h: Math.max(1, Math.round(h * s)) };
}

// '' when the chosen file is fine to try, otherwise a plain sentence.
export function pickProblem(file) {
  const name = file?.name || 'That file';
  if (!file || !file.size) return `“${name}” is empty, so we couldn’t use it.`;
  if (file.size > MAX_PICK) return `“${name}” is bigger than ${MAX_PICK / 1048576} MB. Please choose a smaller photo, or save it at a lower size first.`;
  const okType = /^image\/(jpeg|png|webp|heic|heif)$/i.test(file.type || '');
  const okName = /\.(jpe?g|png|webp|heic|heif)$/i.test(file.name || '');
  if (file.type ? !okType && !(file.type === 'application/octet-stream' && okName) : !okName) return `“${name}” isn’t a photo we can use. Please choose a JPEG, PNG, WebP or iPhone (HEIC) photo.`;
  return '';
}

async function decode(file) {
  try { return await createImageBitmap(file, { imageOrientation: 'from-image' }); } catch { /* an older browser: try an image element */ }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return img;
  } finally { URL.revokeObjectURL(url); }
}
const toBlob = (c, type, q) => new Promise((resolve) => c.toBlob(resolve, type, q));
async function encode(src, edge) {
  const { w, h } = targetSize(src.width, src.height, edge);
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const ctx = c.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(src, 0, 0, w, h);
  let blob = await toBlob(c, 'image/webp', 0.8);
  // Some browsers can't make WebP and hand back a PNG: use JPEG, on white, so see-through parts don't turn black.
  if (!blob || blob.type !== 'image/webp') {
    ctx.globalCompositeOperation = 'destination-over';
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, w, h);
    blob = await toBlob(c, 'image/jpeg', 0.82);
  }
  if (!blob) throw new Error('This browser couldn’t shrink that photo. Please try another.');
  return blob;
}

// One photo: shrink, send the big copy (a new photo, or a replacement with `replace`), then the small one. Resolves with the
// photo as the server describes it; rejects with a plain sentence.
export async function uploadPhoto(file, { replace = null } = {}) {
  const problem = pickProblem(file);
  if (problem) throw new Error(problem);
  let src;
  try { src = await decode(file); } catch {
    throw new Error(/\.hei[cf]$/i.test(file.name) || /hei[cf]/i.test(file.type)
      ? `“${file.name}” is an iPhone (HEIC) photo and this browser can’t open it. On the phone, choose it from Photos (it is converted for you), or export it as a JPEG.`
      : `“${file.name}” couldn’t be read as a picture. Is it damaged? Please try another.`);
  }
  if (src.width * src.height > MAX_SOURCE_PIXELS) throw new Error(`“${file.name}” is a huge picture (over ${MAX_SOURCE_PIXELS / 1e6} megapixels). Please save a smaller copy first.`);
  const large = await encode(src, EDGES.large);
  const small = Math.max(src.width, src.height) > EDGES.small ? await encode(src, EDGES.small) : null;
  src.close?.();
  const q = `size=1920&name=${encodeURIComponent(String(file.name || '').slice(0, 120))}${replace != null ? `&replace=${replace}` : ''}`;
  let asset = await api('POST', `/site/images?${q}`, large);
  if (small) asset = await api('POST', `/site/images?size=800&asset=${asset.id}`, small);
  return asset;
}

// Several photos, one after another. Stops early when the library is full. { added, failed: [{ name, message }] }.
export async function uploadMany(files, { onProgress = () => {} } = {}) {
  const added = [];
  const failed = [];
  const list = [...files];
  for (let i = 0; i < list.length; i++) {
    onProgress(i + 1, list.length, list[i].name);
    try { added.push(await uploadPhoto(list[i])); } catch (e) {
      failed.push({ name: list[i].name, message: e.message });
      if (/library is full/i.test(e.message)) { for (const f of list.slice(i + 1)) failed.push({ name: f.name, message: 'Not added: the library is full.' }); break; }
    }
  }
  return { added, failed };
}
