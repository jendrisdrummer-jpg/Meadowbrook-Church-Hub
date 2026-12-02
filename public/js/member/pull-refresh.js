// Pull down to refresh, on every member-app screen. Touch only: a mouse, a trackpad and the keyboard never start it.
// It starts only when the page is at the very top and the finger lands outside anything that scrolls on its own, a sheet,
// a field being typed in, or selected text; and it only takes over the touch once the finger is clearly moving down.
// Then the current screen is drawn again in place (main.js `refresh`), not a page reload. Screen reader and keyboard users
// get the same thing from the "Refresh" button (a visually hidden one at the top of every screen, and a row in More).
export const THRESHOLD = 70;   // the pulled distance (after resistance) that counts as "release to refresh"
export const RESISTANCE = 0.6; // the screen follows the finger at 60%, so a pull feels weighted
export const MAX_PULL = 110;
export const pullFor = (dy) => Math.max(0, Math.min(MAX_PULL, dy * RESISTANCE));
export const isReady = (pull) => pull >= THRESHOLD;
// Mostly vertical and downward: a sideways swipe (a carousel, the iPhone's back swipe) or an upward scroll is left alone.
export const isPull = (dx, dy) => dy > 6 && dy > Math.abs(dx) * 1.2;

const TYPING = 'input, textarea, select, [contenteditable=""], [contenteditable="true"]';

// True when `node` or something above it can scroll on its own (an inner list, a chat), so the finger is for that.
function inScroller(node) {
  for (let n = node; n && n !== document.body && n !== document.documentElement; n = n.parentElement) {
    if (n.nodeType !== 1) continue;
    const cs = getComputedStyle(n);
    const y = /(auto|scroll)/.test(cs.overflowY) && n.scrollHeight > n.clientHeight + 1;
    const x = /(auto|scroll)/.test(cs.overflowX) && n.scrollWidth > n.clientWidth + 1;
    if (y || x) return true;
  }
  return false;
}

// refresh: async () => void, redraws the screen. enabled: () => boolean (false while the screen can't be refreshed).
export function wirePullToRefresh({ refresh, enabled = () => true }) {
  if (!('ontouchstart' in window) && !(navigator.maxTouchPoints > 0)) return { run: refresh };
  const bar = document.createElement('div');
  bar.className = 'm-ptr';
  bar.setAttribute('aria-hidden', 'true');
  bar.innerHTML = '<span class="m-ptr-spin"></span><span class="m-ptr-text"></span>';
  document.body.append(bar);
  const text = bar.querySelector('.m-ptr-text');
  let busy = false;

  const top = () => document.querySelector('.m-top')?.getBoundingClientRect().bottom || 0;
  function show(pull, mode) {
    bar.style.top = `${top()}px`;
    bar.style.setProperty('--ptr-y', `${Math.max(0, pull) - 52}px`);
    bar.style.opacity = String(Math.min(1, pull / 30));
    bar.classList.toggle('ready', mode === 'ready');
    bar.classList.toggle('spinning', mode === 'busy');
    bar.style.setProperty('--ptr-turn', `${Math.min(1, pull / THRESHOLD) * 180}deg`);
    text.textContent = mode === 'busy' ? 'Refreshing…' : mode === 'ready' ? 'Release to refresh' : 'Pull down to refresh';
  }
  function hide() {
    bar.classList.add('settle');
    bar.style.opacity = '0';
    bar.style.setProperty('--ptr-y', '-52px');
    bar.classList.remove('ready', 'spinning');
    setTimeout(() => bar.classList.remove('settle'), 250);
  }

  async function run() {
    if (busy) return;
    busy = true;
    const started = Date.now();
    bar.classList.add('settle');
    show(56, 'busy');
    try { await refresh(); } catch { /* the screen shows its own message */ }
    // Long enough to be seen (and to not flash), then away.
    await new Promise((r) => setTimeout(r, Math.max(0, 600 - (Date.now() - started))));
    busy = false;
    hide();
  }

  let g = null; // the gesture in progress
  const end = () => {
    if (!g) return;
    const { pull, active } = g;
    g = null;
    document.removeEventListener('touchmove', move);
    document.removeEventListener('touchend', end);
    document.removeEventListener('touchcancel', cancel);
    if (!active) return;
    if (isReady(pull)) run(); else hide();
  };
  const cancel = () => { if (g) g.pull = 0; end(); };
  function move(e) {
    if (!g || e.touches.length !== 1) return cancel();
    const t = e.touches[0];
    const dx = t.clientX - g.x, dy = t.clientY - g.y;
    if (!g.active) {
      if (dy < -6 || Math.abs(dx) > 10 && !isPull(dx, dy)) return cancel(); // it's a scroll or a sideways swipe
      if (!isPull(dx, dy)) return;
      if ((document.scrollingElement?.scrollTop || 0) > 0) return cancel();
      g.active = true;
      bar.classList.remove('settle');
    }
    // From here the finger is pulling the page, so the browser's own overscroll or refresh must not also run.
    if (e.cancelable) e.preventDefault();
    g.pull = pullFor(dy);
    show(g.pull, isReady(g.pull) ? 'ready' : 'pull');
  }
  document.addEventListener('touchstart', (e) => {
    if (g || busy || e.touches.length !== 1 || !enabled()) return;
    if ((document.scrollingElement?.scrollTop || 0) > 0) return;
    const target = e.target;
    if (!(target instanceof Element)) return;
    // Not while a sheet or dialog is open, someone is typing, text is selected, or the finger is on an inner scroll area.
    if (document.querySelector('dialog[open], .file-viewer, .call-overlay')) return;
    if (document.activeElement?.matches?.(TYPING) || target.closest(TYPING)) return;
    const sel = getSelection();
    if (sel && !sel.isCollapsed && sel.toString().trim()) return;
    if (inScroller(target)) return;
    g = { x: e.touches[0].clientX, y: e.touches[0].clientY, pull: 0, active: false };
    // Added only for a touch that could become a pull, so every other touch scrolls as before.
    document.addEventListener('touchmove', move, { passive: false });
    document.addEventListener('touchend', end);
    document.addEventListener('touchcancel', cancel);
  }, { passive: true });
  return { run };
}
