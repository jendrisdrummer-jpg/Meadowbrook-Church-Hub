// Runs inside the editor's canvas frame (/site-preview/<address>?edit=1) and nowhere else. The frame is
// sandboxed (scripts, but no same-origin), so this is a plain script: the editor sends it the page's HTML
// (already escaped by the shared renderer) and it outlines what is selected, and reports clicks and key presses
// back. It accepts messages only from the editor window and only the two types below; the editor, in turn,
// treats everything from here as untrusted (the server's cleanDoc is the only gate on what is stored).
(function () {
  var main = document.getElementById('main');
  var editor = window.parent;
  var selected = null;
  var reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  // The editor's origin isn't visible from a sandboxed frame; it is the only window that can embed this page.
  function post(msg) { editor.postMessage(msg, '*'); }

  function find(id) {
    var all = main.querySelectorAll('[data-sid], [data-bid]');
    for (var i = 0; i < all.length; i++) if (all[i].dataset.sid === id || all[i].dataset.bid === id) return all[i];
    return null;
  }
  function mark(reveal) {
    var old = main.querySelectorAll('.is-selected');
    for (var i = 0; i < old.length; i++) old[i].classList.remove('is-selected');
    if (!selected) return;
    var el = find(selected);
    if (!el) return;
    el.classList.add('is-selected');
    if (reveal) {
      var r = el.getBoundingClientRect();
      // Scroll this frame only (scrollIntoView would also scroll the editor's own boxes around the frame).
      var by = r.top < 0 ? r.top - 24 : r.bottom > window.innerHeight ? Math.min(r.bottom - window.innerHeight + 24, r.top - 24) : 0;
      if (by) window.scrollBy({ top: by, left: 0, behavior: reduced ? 'auto' : 'smooth' });
    }
  }
  function paint(markup) {
    var y = window.scrollY;
    main.innerHTML = markup;
    mark(false);
    window.scrollTo(0, y);
  }

  window.addEventListener('message', function (e) {
    if (e.source !== editor) return;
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
  // Nothing inside the page takes the keyboard: Tab belongs to the editor.
  main.addEventListener('focusin', function (e) { if (e.target.blur) e.target.blur(); });

  window.addEventListener('keydown', function (e) {
    var mod = e.ctrlKey || e.metaKey;
    var ok = e.key === 'Tab' || e.key === 'Escape' || e.key === 'Delete' || e.key === 'Backspace'
      || ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && e.altKey) || (mod && 'dDzZyY'.indexOf(e.key) >= 0);
    if (!ok) return;
    e.preventDefault();
    post({ type: 'key', key: e.key, alt: e.altKey, mod: mod, shift: e.shiftKey });
  });

  post({ type: 'ready' });
})();
