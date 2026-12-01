// Small pure helpers for photos in the Website space (R6): addresses, sizes, the words for each state, and the map the page
// renderer is given. No DOM, so they are tested directly.
export const LIMIT = 500;
export const photoUrl = (a, size = 800) => `/uploads/site/${a.name}-${size}${Number.isInteger(a.rev) ? `?v=${a.rev}` : ''}`;
export const CROP_CHOICES = { '': 'As it is', square: 'Square', '4-3': 'Landscape (4:3)', '16-9': 'Wide (16:9)', '3-4': 'Portrait (3:4)' };
export const cropRatio = (crop, a) => ({ square: '1 / 1', '4-3': '4 / 3', '16-9': '16 / 9', '3-4': '3 / 4' }[crop] || `${a?.width || 3} / ${a?.height || 2}`);

export function fileSize(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return '';
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / 1048576).toFixed(1)} MB`;
}
// "Needs a description" (amber, with the words), "Decoration only", or "Described".
export const descriptionState = (a) => (a.decorative ? 'decoration' : a.needs_description ?? !String(a.description || '').trim() ? 'needs' : 'ok');
export const DESCRIPTION_WORDS = { needs: 'Needs a description', decoration: 'Decoration only', ok: 'Described' };
export const usedWords = (a) => {
  const n = (a.used_on || []).length;
  return n === 0 ? 'Not used' : `Used ${n === 1 ? 'once' : `${n} times`}`;
};
// A photo that is small for a wide screen: said kindly, not a refusal.
export const sizeNote = (a) => (Math.max(a.width || 0, a.height || 0) < 1200 ? `This photo is small (${a.width} × ${a.height}). It may look soft when it is shown large, so it works best in a small spot.` : '');

// What renderPage is given to draw photos: name -> what it needs.
export const rendererAssets = (items) => Object.fromEntries((items || []).map((a) => [a.name, {
  width: a.width, height: a.height, small: a.small, description: a.description, decorative: a.decorative, focal: a.focal, crop: a.crop, rev: a.rev, token: a.token,
}]));

// "“Kids” and “Home”" for a list of { title, note }. A photo only in the published copy, or only in a deleted page, says so.
const NOTE = { published: ' (the published page)', deleted: ' (a deleted page)' };
export function whereUsed(list) {
  const names = (list || []).map((p) => `“${p.title}”${NOTE[p.note] || ''}`);
  if (!names.length) return '';
  const shown = names.slice(0, 3);
  const more = names.length - shown.length;
  const text = shown.length === 1 ? shown[0] : `${shown.slice(0, -1).join(', ')} and ${shown.at(-1)}`;
  return `${text}${more > 0 ? ` and ${more} more` : ''}`;
}

// The meter's words: "212 of 500 photos".
export const meterWords = (count, limit = LIMIT) => `${count} of ${limit} photos`;
