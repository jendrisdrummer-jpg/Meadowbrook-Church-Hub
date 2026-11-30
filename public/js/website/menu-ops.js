// The site menu as plain data, and the moves you can make on it (R2). Pure functions, no page needed, so the Pages
// screen and its tests share them. A menu is a list of items: { type: 'page', id } or
// { type: 'folder', key, label, children: [pageId, ...] }. Home is not in the list; it is always first.
// Every move returns { items, said } (a new list and a sentence for the live region) or { error } in plain words.
// The server checks the same limits again; this is only so the screen can say no kindly.
export const LIMITS = { top: 6, folder: 6, label: 40 };

const clone = (items) => items.map((i) => (i.type === 'folder' ? { ...i, children: [...i.children] } : { ...i }));
const folderOf = (items, id) => items.find((i) => i.type === 'folder' && i.children.includes(id)) || null;
export const inMenu = (items, id) => items.some((i) => (i.type === 'page' ? i.id === id : i.children.includes(id)));
export const flatIds = (items) => items.flatMap((i) => (i.type === 'folder' ? i.children : [i.id]));
const topFull = `The menu has room for ${LIMITS.top + 1} items, Home included. Put some pages in a folder first.`;
const folderFull = (f) => `“${f.label}” can hold ${LIMITS.folder} pages.`;
const take = (items, id) => {
  const f = folderOf(items, id);
  if (f) { f.children.splice(f.children.indexOf(id), 1); return; }
  const at = items.findIndex((i) => i.type === 'page' && i.id === id);
  if (at >= 0) items.splice(at, 1);
};

// Up or down by one inside the list the item is in (the top level, or its folder).
export function moveBy(items, ref, delta, names = {}) {
  const next = clone(items);
  const f = ref.type === 'page' ? folderOf(next, ref.id) : null;
  const list = f ? f.children : next;
  const at = list.findIndex((i) => (ref.type === 'folder' ? i.type === 'folder' && i.key === ref.key : (f ? i : i.type === 'page' && i.id) === ref.id));
  if (at < 0) return { error: 'That isn’t in the menu.' };
  const to = at + delta;
  if (to < 0 || to >= list.length) return { error: `It is already ${delta < 0 ? 'first' : 'last'}${f ? ` in “${f.label}”` : ''}.` };
  [list[at], list[to]] = [list[to], list[at]];
  const name = ref.type === 'folder' ? `Folder “${next.find((i) => i.key === ref.key).label}”` : names[ref.id] || 'The page';
  return { items: next, said: `${name} moved to position ${to + 1} of ${list.length}${f ? ` in “${f.label}”` : ''}.` };
}

// Drops a page or folder at an exact place: parent null is the top level, otherwise a folder's key.
export function place(items, ref, parentKey, index, names = {}) {
  const next = clone(items);
  let node;
  if (ref.type === 'folder') {
    if (parentKey) return { error: 'A folder can’t go inside another folder.' };
    const at = next.findIndex((i) => i.type === 'folder' && i.key === ref.key);
    if (at < 0) return { error: 'That folder wasn’t found.' };
    [node] = next.splice(at, 1);
    next.splice(Math.min(index, next.length), 0, node);
    return { items: next, said: `Folder “${node.label}” moved to position ${next.indexOf(node) + 1} of ${next.length}.` };
  }
  const was = folderOf(next, ref.id);
  const wasAt = was ? was.children.indexOf(ref.id) : next.findIndex((i) => i.type === 'page' && i.id === ref.id);
  take(next, ref.id);
  let i = index;
  // Taking it out of the same list shifts everything after it up by one.
  if ((parentKey || null) === (was ? was.key : null) && wasAt >= 0 && wasAt < index) i -= 1;
  const name = names[ref.id] || 'The page';
  if (parentKey) {
    const f = next.find((x) => x.type === 'folder' && x.key === parentKey);
    if (!f) return { error: 'That folder wasn’t found.' };
    if (f.children.length >= LIMITS.folder) return { error: folderFull(f) };
    f.children.splice(Math.max(0, Math.min(i, f.children.length)), 0, ref.id);
    return { items: next, said: `${name} moved into “${f.label}”, position ${f.children.indexOf(ref.id) + 1} of ${f.children.length}.` };
  }
  if (next.length >= LIMITS.top) return { error: topFull };
  next.splice(Math.max(0, Math.min(i, next.length)), 0, { type: 'page', id: ref.id });
  return { items: next, said: `${name} moved to position ${next.findIndex((x) => x.type === 'page' && x.id === ref.id) + 1} of ${next.length} in the menu.` };
}

export const addToMenu = (items, id, names = {}) => {
  const r = place(items, { type: 'page', id }, null, items.length, names);
  return r.error ? r : { items: r.items, said: `${names[id] || 'The page'} is now in the menu.` };
};

export function removeFromMenu(items, id, names = {}) {
  const next = clone(items);
  take(next, id);
  return { items: next, said: `${names[id] || 'The page'} is no longer in the menu.` };
}

export function addFolder(items, label) {
  const name = String(label || '').trim().replace(/\s+/g, ' ');
  if (!name) return { error: 'Please give the folder a name.' };
  if (name.length > LIMITS.label) return { error: `A folder name can be up to ${LIMITS.label} characters.` };
  if (items.length >= LIMITS.top) return { error: `The menu has room for ${LIMITS.top + 1} items, Home included. Hide a page from the menu to make room for a folder.` };
  const key = Math.random().toString(36).slice(2, 10);
  return { items: [...clone(items), { type: 'folder', key, label: name, children: [] }], key, said: `Folder “${name}” added to the menu.` };
}

export function renameFolder(items, key, label) {
  const name = String(label || '').trim().replace(/\s+/g, ' ');
  if (!name) return { error: 'Please give the folder a name.' };
  if (name.length > LIMITS.label) return { error: `A folder name can be up to ${LIMITS.label} characters.` };
  const next = clone(items);
  const f = next.find((i) => i.type === 'folder' && i.key === key);
  if (!f) return { error: 'That folder wasn’t found.' };
  f.label = name;
  return { items: next, said: `Folder renamed to “${name}”.` };
}

// The pages inside stay on the site; they just aren't in the menu any more.
export function removeFolder(items, key) {
  const f = items.find((i) => i.type === 'folder' && i.key === key);
  return { items: clone(items).filter((i) => !(i.type === 'folder' && i.key === key)), said: `Folder “${f ? f.label : ''}” deleted. Its pages are still on your site.` };
}
