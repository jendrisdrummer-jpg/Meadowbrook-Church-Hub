// Runs inside the editor's canvas frame (/site-preview/<address>?edit=1) and nowhere else. The frame is
// sandboxed (scripts, but no same-origin), so this is a plain script: the editor sends it the page's HTML
// (already escaped by the shared renderer) and it outlines what is selected, and reports clicks and key presses
// back. It accepts messages only from the editor window and only the types below; the editor, in turn,
// treats everything from here as untrusted (the server's cleanDoc is the only gate on what is stored).
(function () {
  var main = document.getElementById('main');
  var editor = window.parent;
  var selected = null;
  var reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  // A sandboxed frame has no origin of its own to compare with (location.origin is "null"), so the editor's origin is
  // taken from the page that embedded this one (document.referrer). If a browser hides it, fall back to "*": the
  // only window that can embed this page is the Hub's (frame-ancestors 'self'), and nothing secret is sent.
  var editorOrigin = (function () {
    try { var o = new URL(document.referrer).origin; return o && o !== 'null' ? o : '*'; } catch (err) { return '*'; }
  })();
  // The editor puts a one-use token in this frame's address (#t=...). It is read once, taken out of the address, and
  // sent back on every message, so the editor knows these messages come from the frame it opened.
  var token = (function () {
    var m = /^#t=([0-9a-f-]{36})$/.exec(location.hash);
    try { history.replaceState(null, '', location.pathname + location.search); } catch (err) { /* no matter */ }
    return m ? m[1] : '';
  })();
  function post(msg) { msg.t = token; editor.postMessage(msg, editorOrigin); }

  function find(id) {
    var all = main.querySelectorAll('[data-sid], [data-bid]');
    for (var i = 0; i < all.length; i++) if (all[i].dataset.sid === id || all[i].dataset.bid === id) return all[i];
    return null;
  }
  // Where the selected item is, in this frame's own pixels, for the editor's floating toolbars. Numbers only (no text,
  // no markup), sent at most once a frame, on a scroll, a resize, a repaint or a change of selection.
  var queued = false;
  function report() {
    queued = false;
    var el = selected ? find(selected) : null;
    var items = [];
    if (el) {
      var r = el.getBoundingClientRect();
      items.push({ id: selected, x: r.left, y: r.top, w: r.width, h: r.height });
    }
    post({ type: 'rects', view: { w: window.innerWidth, h: window.innerHeight }, items: items });
  }
  function queue() { if (!queued) { queued = true; window.requestAnimationFrame(report); } }
  window.addEventListener('scroll', queue, { passive: true });
  window.addEventListener('resize', queue);
  if (window.ResizeObserver) new ResizeObserver(queue).observe(main);

  function mark(reveal) {
    var old = main.querySelectorAll('.is-selected');
    for (var i = 0; i < old.length; i++) old[i].classList.remove('is-selected');
    queue();
    if (!selected) return;
    var el = find(selected);
    if (!el) return;
    el.classList.add('is-selected');
    if (reveal) {
      var r = el.getBoundingClientRect();
      // Scroll this frame only (scrollIntoView would also scroll the editor's own boxes around the frame).
      var by = r.top < 0 ? r.top - 64 : r.bottom > window.innerHeight ? Math.min(r.bottom - window.innerHeight + 24, r.top - 64) : 0;
      if (by) window.scrollBy({ top: by, left: 0, behavior: reduced ? 'auto' : 'smooth' });
    }
  }
  function paint(markup) {
    var y = window.scrollY;
    main.innerHTML = markup;
    mark(false);
    window.scrollTo(0, y);
    queue();
  }

  window.addEventListener('message', function (e) {
    if (e.source !== editor || (editorOrigin !== '*' && e.origin !== editorOrigin)) return;
    var m = e.data;
    if (!m || typeof m !== 'object') return;
    if (m.type === 'html' && typeof m.html === 'string' && m.html.length < 3000000) {
      selected = typeof m.selected === 'string' ? m.selected : null;
      paint(m.html);
    } else if (m.type === 'select') {
      selected = typeof m.id === 'string' ? m.id : null;
      mark(true);
    }
  });

  // A click selects; it never follows a link or presses a button.
  main.addEventListener('click', function (e) {
    e.preventDefault();
    var block = e.target.closest('[data-bid]');
    var section = e.target.closest('[data-sid]');
    post({ type: 'select', id: block ? block.dataset.bid : section ? section.dataset.sid : null });
  });
  // Hover outlines show only while the pointer is in the frame.
  document.addEventListener('pointerover', function () { document.body.classList.add('ptr'); });
  document.documentElement.addEventListener('pointerleave', function () { document.body.classList.remove('ptr'); });
  // Nothing inside the page takes the keyboard: Tab belongs to the editor.
  main.addEventListener('focusin', function (e) { if (e.target.blur) e.target.blur(); });

  window.addEventListener('keydown', function (e) {
    var mod = e.ctrlKey || e.metaKey;
    var ok = e.key === 'Tab' || e.key === 'Escape' || e.key === 'Delete' || e.key === 'Backspace' || e.key === 'Enter' || e.key === 'F6'
      || ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && e.altKey) || (mod && ('dDzZyY/'.indexOf(e.key) >= 0 && e.key.length === 1));
    if (!ok) return;
    e.preventDefault();
    // A held-down key acts once: Delete must never remove a whole row of things.
    if (e.repeat && (e.key === 'Delete' || e.key === 'Backspace' || (mod && (e.key === 'd' || e.key === 'D')))) return;
    post({ type: 'key', key: e.key, alt: e.altKey, mod: mod, shift: e.shiftKey });
  });

  post({ type: 'ready' });
})();
