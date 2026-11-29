// Runs inside the editor's canvas frame (/site-preview/<address>?edit=1) and nowhere else. It draws the page
// the editor sends with the same renderer the site uses, outlines what is selected, and reports clicks and
// key presses back to the editor. Messages are accepted only from the editor window on this same origin.
import { renderPage } from './render.js';
import { BLOCKS } from './registry.js';

const main = document.getElementById('main');
const editor = window.parent;
let selected = null;
let sectionNo = 0;

const post = (msg) => editor.postMessage(msg, location.origin);
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;

function label() {
  sectionNo = 0;
  main.querySelectorAll('[data-sid]').forEach((s) => { s.dataset.label = `Section ${++sectionNo}`; });
  main.querySelectorAll('[data-bid]').forEach((b) => {
    const type = [...b.classList].find((c) => c.startsWith('b-'))?.slice(2);
    b.dataset.label = BLOCKS[type]?.label || 'Block';
  });
}

function mark(reveal) {
  main.querySelectorAll('.is-selected').forEach((e) => e.classList.remove('is-selected'));
  if (!selected) return;
  const el = [...main.querySelectorAll('[data-sid], [data-bid]')].find((e) => e.dataset.sid === selected || e.dataset.bid === selected);
  if (!el) return;
  el.classList.add('is-selected');
  if (reveal) {
    const r = el.getBoundingClientRect();
    if (r.top < 0 || r.bottom > innerHeight) el.scrollIntoView({ block: 'nearest', behavior: reduced ? 'auto' : 'smooth' });
  }
}

function paint(doc) {
  const y = scrollY;
  main.innerHTML = renderPage(doc, {}, {}, { edit: true, base: '/site-preview' }).html;
  label();
  mark(false);
  scrollTo(0, y);
}

addEventListener('message', (e) => {
  if (e.origin !== location.origin || e.source !== editor) return;
  const m = e.data;
  if (!m || typeof m !== 'object') return;
  if (m.type === 'doc' && m.doc && typeof m.doc === 'object') { selected = typeof m.selected === 'string' ? m.selected : null; paint(m.doc); }
  else if (m.type === 'select') { selected = typeof m.id === 'string' ? m.id : null; mark(true); }
});

// A click selects; it never follows a link or presses a button.
main.addEventListener('click', (e) => {
  e.preventDefault();
  const block = e.target.closest('[data-bid]');
  const section = e.target.closest('[data-sid]');
  post({ type: 'select', id: block ? block.dataset.bid : section ? section.dataset.sid : null });
});
// Nothing inside the page should take the keyboard: Tab belongs to the editor.
main.addEventListener('focusin', (e) => e.target.blur?.());

const KEYS = new Set(['ArrowUp', 'ArrowDown', 'Delete', 'Backspace', 'Escape', 'Tab', 'd', 'D', 'z', 'Z', 'y', 'Y']);
addEventListener('keydown', (e) => {
  if (!KEYS.has(e.key)) return;
  const mod = e.ctrlKey || e.metaKey;
  const ok = e.key === 'Tab' || e.key === 'Escape' || e.key === 'Delete' || e.key === 'Backspace' || (e.key.startsWith('Arrow') && e.altKey) || (mod && 'dDzZyY'.includes(e.key));
  if (!ok) return;
  e.preventDefault();
  post({ type: 'key', key: e.key, alt: e.altKey, mod, shift: e.shiftKey });
});

post({ type: 'ready' });
