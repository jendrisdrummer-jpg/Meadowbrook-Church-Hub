// Runs inside the editor's canvas frame (/site-preview/<address>?edit=1) and nowhere else. The frame is
// sandboxed (scripts, but no same-origin), so this is a plain script: the editor sends it the page's HTML
// (already escaped by the shared renderer) and it outlines what is selected, and reports clicks and key presses
// back. It accepts messages only from the editor window and only the types below; the editor, in turn,
// treats everything from here as untrusted (the server's cleanDoc is the only gate on what is stored).
//
// Typing in place (R5): a second click (or F2 in the editor) turns one text field into a contenteditable. What the person
// types is read back as plain lines with mark ranges (edit-rich.js, never HTML) and sent as a `text` message; the editor
// checks it strictly and the page is not redrawn while typing, so the caret never jumps. Paste is plain text only.
(function () {
  var main = document.getElementById('main');
  var editor = window.parent;
  var rich = window.MBEditRich;
  var selected = null;
  var refocus = false; // typing just finished with the keyboard in the page: put it on the selected block when it is drawn again
  var keep = null; // the block that was given the keyboard on purpose (the focus guard below lets it be)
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
  // Where everything is, in this frame's own pixels, for the editor's floating toolbars, "+" points and drop lines. Numbers
  // only (no text, no markup), sent at most once a frame, on a scroll, a resize, a repaint or a change of selection.
  // A column of a columns block is reported as the block's id and the column's number.
  var queued = false;
  function report() {
    queued = false;
    var items = [];
    var all = main.querySelectorAll('[data-sid], [data-bid], [data-col]');
    for (var i = 0; i < all.length && items.length < 500; i++) {
      var el = all[i];
      var r = el.getBoundingClientRect();
      if (el.dataset.col !== undefined) {
        var own = el.closest('[data-bid]');
        if (own) items.push({ id: own.dataset.bid, col: Number(el.dataset.col), x: r.left, y: r.top, w: r.width, h: r.height });
      } else items.push({ id: el.dataset.sid || el.dataset.bid, x: r.left, y: r.top, w: r.width, h: r.height });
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
    keep = null;
    if (editing) endEdit(false); // the last words and "stopped typing" go to the editor first, so it isn't left thinking someone is typing
    var y = window.scrollY;
    main.innerHTML = markup;
    mark(false);
    window.scrollTo(0, y);
    // After finishing typing, the keyboard goes back to the block that was typed in (not to the page body, where Delete would remove it).
    if (refocus) {
      refocus = false;
      var el = selected ? find(selected) : null;
      if (el && document.hasFocus()) {
        el.setAttribute('tabindex', '-1');
        keep = el;
        el.focus({ preventScroll: true });
      }
    }
    queue();
  }

  // ---------------------------------------------------------------- typing in place
  // Only these fields can be typed in; the editor checks the same list against the block's type.
  var PLAIN = { text: 1, label: 1 };
  var editing = null; // { el, id, field, rich }
  var timer = 0;
  var lastSent = '';
  var lastRange = null;
  var lastFmt = '';
  var fmtQueued = false;

  function fieldOf(id, field) {
    var blk = find(id);
    if (!blk || !(field === 'body' || PLAIN[field] === 1)) return null;
    return blk.querySelector('[data-field="' + field + '"]') || (blk.getAttribute('data-field') === field ? blk : null);
  }
  function inside(node) { return Boolean(editing && node && editing.el.contains(node.nodeType === 3 ? node.parentNode : node)); }

  function lines() {
    var l = rich.serialize(editing.el);
    if (!editing.rich) return [{ k: 'p', s: l.map(function (x) { return x.s; }).join(' ').replace(/\s+/g, ' ').trim(), m: [] }];
    return l;
  }
  function sendText(force) {
    window.clearTimeout(timer);
    timer = 0;
    if (!editing) return;
    var l = lines();
    var json = JSON.stringify(l);
    if (!force && json === lastSent) return;
    lastSent = json;
    post({ type: 'text', id: editing.id, field: editing.field, lines: l });
  }
  function later() { if (!timer) timer = window.setTimeout(function () { sendText(false); }, 200); }

  function ancestorLink() {
    var s = window.getSelection();
    var n = s && s.anchorNode;
    while (n && n !== editing.el) { if (n.nodeType === 1 && n.nodeName.toLowerCase() === 'a') return n; n = n.parentNode; }
    return null;
  }
  // What the editor's small formatting bar should show: which marks are on, whether words are selected, and the link's address.
  function fmtState(cmd) {
    var s = window.getSelection();
    var a = editing.rich ? ancestorLink() : null;
    var st = function (c) { try { return document.queryCommandState(c) === true; } catch (err) { return false; } };
    return {
      b: editing.rich && st('bold'), i: editing.rich && st('italic'), ul: editing.rich && st('insertUnorderedList'), ol: editing.rich && st('insertOrderedList'),
      link: Boolean(a), href: a ? String(a.getAttribute('href') || '').slice(0, 500) : '', range: Boolean(s && !s.isCollapsed), cmd: cmd === true,
    };
  }
  function sendEdit(on, cmd) {
    if (!editing) return;
    var m = { type: 'edit', on: on, id: editing.id, field: editing.field };
    if (on) m.fmt = fmtState(cmd);
    var j = JSON.stringify(m);
    if (j === lastFmt && !cmd) return;
    lastFmt = j;
    post(m);
  }
  function queueFmt() {
    if (fmtQueued) return;
    fmtQueued = true;
    window.requestAnimationFrame(function () { fmtQueued = false; if (editing) { remember(); sendEdit(true, false); } });
  }
  function remember() {
    var s = window.getSelection();
    if (s && s.rangeCount && inside(s.anchorNode)) lastRange = s.getRangeAt(0).cloneRange();
  }
  // `focus`: take the keyboard back into the words. A formatting-bar button leaves it where it is (on the bar), so a keyboard
  // user can press Bold, then Italic; only Done, Esc and a closed link box go back to the text.
  function restore(focus) {
    if (!editing) return;
    if (focus) editing.el.focus({ preventScroll: true });
    var s = window.getSelection();
    if (lastRange && editing.el.contains(lastRange.commonAncestorContainer)) { s.removeAllRanges(); s.addRange(lastRange); }
  }
  document.addEventListener('selectionchange', function () { if (editing) queueFmt(); });

  function startEdit(id, field, x, y) {
    var el = fieldOf(id, field);
    if (!el || !rich) return;
    if (editing) endEdit(false);
    refocus = false;
    keep = null;
    var isRich = field === 'body';
    el.setAttribute('contenteditable', isRich ? 'true' : 'plaintext-only');
    if (!isRich && el.contentEditable !== 'plaintext-only') el.contentEditable = 'true'; // an older browser
    el.setAttribute('data-typing', '');
    // While typing, the words are a text box to a screen reader (a heading or a link keeps its own role the rest of the time).
    el.setAttribute('role', 'textbox');
    el.setAttribute('aria-label', field === 'body' ? 'Text, press Escape to finish' : field === 'label' ? 'Button label' : 'Heading text');
    if (isRich) el.setAttribute('aria-multiline', 'true');
    editing = { el: el, id: id, field: field, rich: isRich };
    lastSent = JSON.stringify(lines());
    lastFmt = '';
    lastRange = null;
    el.focus({ preventScroll: true });
    var s = window.getSelection();
    var r = null;
    try {
      if (typeof x === 'number' && document.caretRangeFromPoint) r = document.caretRangeFromPoint(x, y);
      else if (typeof x === 'number' && document.caretPositionFromPoint) { var p = document.caretPositionFromPoint(x, y); if (p) { r = document.createRange(); r.setStart(p.offsetNode, p.offset); r.collapse(true); } }
    } catch (err) { r = null; }
    if (!r || !el.contains(r.startContainer)) { r = document.createRange(); r.selectNodeContents(el); r.collapse(false); }
    s.removeAllRanges();
    s.addRange(r);
    remember();
    sendEdit(true, false);
  }
  function endEdit(silent, discard) {
    if (!editing) return;
    if (!silent && !discard) sendText(false);
    window.clearTimeout(timer);
    timer = 0;
    var e = editing;
    var hadFocus = !silent && document.hasFocus() && e.el.contains(document.activeElement); // read before the field stops being editable
    editing = null;
    e.el.removeAttribute('contenteditable');
    e.el.removeAttribute('data-typing');
    e.el.removeAttribute('role');
    e.el.removeAttribute('aria-label');
    e.el.removeAttribute('aria-multiline');
    if (hadFocus) refocus = true;
    var s = window.getSelection();
    if (s) s.removeAllRanges();
    if (!silent) post({ type: 'edit', on: false, id: e.id, field: e.field });
  }

  // Only plain typing, deleting, line breaks (in text) and the three marks get through; a paste or a drop is done by us, as words.
  var TYPING = { insertText: 1, insertCompositionText: 1, insertFromComposition: 1, deleteCompositionText: 1, insertReplacementText: 1, deleteContentBackward: 1, deleteContentForward: 1, deleteWordBackward: 1, deleteWordForward: 1, deleteSoftLineBackward: 1, deleteSoftLineForward: 1, deleteHardLineBackward: 1, deleteHardLineForward: 1, deleteByCut: 1, deleteContent: 1 };
  var RICHONLY = { insertParagraph: 1, insertLineBreak: 1, formatBold: 1, formatItalic: 1, insertUnorderedList: 1, insertOrderedList: 1, insertLink: 1 };
  main.addEventListener('beforeinput', function (e) {
    if (!editing) return;
    var t = e.inputType;
    if (TYPING[t] === 1 || (editing.rich && RICHONLY[t] === 1)) return;
    e.preventDefault(); // history (the editor undoes), formatting we don't offer, drops, yanks
  });
  main.addEventListener('input', function () { if (editing) { later(); queueFmt(); } });
  main.addEventListener('paste', function (e) {
    if (!editing) return;
    e.preventDefault();
    var raw = '';
    try { raw = e.clipboardData ? e.clipboardData.getData('text/plain') : ''; } catch (err) { raw = ''; }
    var t = rich.cleanPaste(raw, editing.rich);
    if (!t) return;
    var parts = t.split('\n');
    for (var i = 0; i < parts.length; i++) {
      if (i > 0) document.execCommand('insertParagraph');
      if (parts[i]) document.execCommand('insertText', false, parts[i]);
    }
  });
  main.addEventListener('drop', function (e) { e.preventDefault(); });
  main.addEventListener('dragstart', function (e) { e.preventDefault(); });

  // A command from the editor's formatting bar (or Ctrl+B / Ctrl+I here). The editor has already checked a link's address.
  function format(cmd, href, viaKey) {
    if (!editing) return;
    restore(viaKey === true || cmd === 'focus' || cmd === 'link' || cmd === 'unlink');
    try { document.execCommand('styleWithCSS', false, false); } catch (err) { /* fine */ }
    if (cmd === 'focus') { queueFmt(); return; }
    if (!editing.rich) return;
    if (cmd === 'bold') document.execCommand('bold');
    else if (cmd === 'italic') document.execCommand('italic');
    else if (cmd === 'ul') document.execCommand('insertUnorderedList');
    else if (cmd === 'ol') document.execCommand('insertOrderedList');
    else if (cmd === 'link' && typeof href === 'string' && href.length <= 500) {
      var a = ancestorLink();
      var s = window.getSelection();
      if (a && s.isCollapsed) a.setAttribute('href', href); else if (!s.isCollapsed) document.execCommand('createLink', false, href);
    } else if (cmd === 'unlink') {
      var l = ancestorLink();
      if (l) { var r = document.createRange(); r.selectNodeContents(l); var sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(r); document.execCommand('unlink'); }
    }
    remember();
    sendText(false);
    sendEdit(true, viaKey === true);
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
    } else if (m.type === 'edit') {
      if (m.off === true) endEdit(false, m.discard === true);
      else if (typeof m.id === 'string' && typeof m.field === 'string') startEdit(m.id, m.field);
    } else if (m.type === 'format' && typeof m.cmd === 'string' && ['bold', 'italic', 'ul', 'ol', 'link', 'unlink', 'focus'].indexOf(m.cmd) >= 0) {
      format(m.cmd, typeof m.href === 'string' ? m.href : '', false);
    } else if (m.type === 'drag') {
      var old = main.querySelectorAll('.is-dragging');
      for (var i = 0; i < old.length; i++) old[i].classList.remove('is-dragging');
      var el = m.on === true && typeof m.id === 'string' ? find(m.id) : null;
      if (el) el.classList.add('is-dragging');
    } else if (m.type === 'scroll' && typeof m.dy === 'number' && isFinite(m.dy)) {
      window.scrollBy({ top: Math.max(-80, Math.min(80, m.dy)), left: 0, behavior: 'auto' });
    }
  });

  // A click selects; it never follows a link or presses a button. A second click on the selected block's words starts typing.
  function fieldAt(target) {
    var f = target.closest ? target.closest('[data-field]') : null;
    return f && (f.getAttribute('data-field') === 'body' || PLAIN[f.getAttribute('data-field')] === 1) ? f : null;
  }
  main.addEventListener('click', function (e) {
    e.preventDefault();
    if (editing && editing.el.contains(e.target)) return; // moving the caret
    var block = e.target.closest('[data-bid]');
    var section = e.target.closest('[data-sid]');
    var f = fieldAt(e.target);
    if (block && f && selected === block.dataset.bid && block.contains(f)) { startEdit(block.dataset.bid, f.getAttribute('data-field'), e.clientX, e.clientY); return; }
    if (editing) endEdit(false);
    post({ type: 'select', id: block ? block.dataset.bid : section ? section.dataset.sid : null });
  });
  main.addEventListener('dblclick', function (e) {
    if (editing && editing.el.contains(e.target)) return; // a double click in text selects a word
    var block = e.target.closest('[data-bid]');
    var f = fieldAt(e.target);
    if (block && f && block.contains(f)) { if (selected !== block.dataset.bid) { selected = block.dataset.bid; post({ type: 'select', id: selected }); } startEdit(block.dataset.bid, f.getAttribute('data-field'), e.clientX, e.clientY); }
  });
  // Hover outlines show only while the pointer is in the frame; the editor also learns where the pointer is (numbers only),
  // so it can show a "+" at the gap nearest to it.
  var ptrQueued = false;
  var ptrAt = null;
  document.addEventListener('pointerover', function () { document.body.classList.add('ptr'); });
  document.addEventListener('pointermove', function (e) {
    ptrAt = { x: e.clientX, y: e.clientY };
    if (ptrQueued) return;
    ptrQueued = true;
    window.requestAnimationFrame(function () { ptrQueued = false; if (ptrAt) post({ type: 'ptr', x: ptrAt.x, y: ptrAt.y }); });
  }, { passive: true });
  document.documentElement.addEventListener('pointerleave', function () { document.body.classList.remove('ptr'); ptrAt = null; post({ type: 'ptr', x: null, y: null }); });
  // Nothing inside the page takes the keyboard but the field being typed in: Tab belongs to the editor.
  main.addEventListener('focusin', function (e) { if (editing && editing.el.contains(e.target)) return; if (e.target === keep) return; if (e.target.blur) e.target.blur(); });

  window.addEventListener('keydown', function (e) {
    var mod = e.ctrlKey || e.metaKey;
    var k = e.key;
    if (editing) {
      if (e.isComposing) return; // an IME is choosing a character
      // Typing: nothing is forwarded (so Delete and Backspace never remove the block) except the few keys that leave or undo.
      if (k === 'Escape') { e.preventDefault(); endEdit(false); return; }
      if (k === 'Enter' && !editing.rich) { e.preventDefault(); endEdit(false); return; }
      if (mod && (k === 'b' || k === 'B' || k === 'i' || k === 'I')) { e.preventDefault(); if (editing.rich) format(k === 'b' || k === 'B' ? 'bold' : 'italic', '', true); return; }
      if (mod && (k === 'k' || k === 'K')) { e.preventDefault(); if (editing.rich) { remember(); post({ type: 'key', key: 'k', alt: false, mod: true, shift: false }); } return; }
      if (mod && 'zZyY'.indexOf(k) >= 0 && k.length === 1) { e.preventDefault(); sendText(false); post({ type: 'key', key: k, alt: false, mod: true, shift: e.shiftKey }); return; }
      if (k === 'Tab') { e.preventDefault(); endEdit(false); post({ type: 'key', key: 'Tab', alt: false, mod: false, shift: e.shiftKey }); return; }
      if (k === 'F6' || (mod && k === '/')) { e.preventDefault(); remember(); post({ type: 'key', key: k, alt: false, mod: mod, shift: e.shiftKey }); return; }
      return;
    }
    var ok = e.key === 'Tab' || e.key === 'Escape' || e.key === 'Delete' || e.key === 'Backspace' || e.key === 'Enter' || e.key === 'F6' || e.key === 'F2'
      || ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && e.altKey) || (mod && ('dDzZyY/'.indexOf(e.key) >= 0 && e.key.length === 1));
    if (!ok) return;
    e.preventDefault();
    // A held-down key acts once: Delete must never remove a whole row of things.
    if (e.repeat && (e.key === 'Delete' || e.key === 'Backspace' || (mod && (e.key === 'd' || e.key === 'D')))) return;
    post({ type: 'key', key: e.key, alt: e.altKey, mod: mod, shift: e.shiftKey });
  });

  post({ type: 'ready' });
})();
