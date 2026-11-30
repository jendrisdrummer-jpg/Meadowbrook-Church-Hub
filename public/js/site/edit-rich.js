// Runs inside the editor's canvas frame, beside edit.js, and nowhere else. Two small jobs for typing in place:
//   serialize(node)  turns what a person typed (a contenteditable's DOM) into plain lines with mark ranges, never HTML:
//                    [{ k: 'p' | 'h3' | 'h4' | 'ul' | 'ol', s: 'the words', m: [[from, to, flags, href?]] }]
//                    where flags is 1 for bold and 2 for italic.
//   cleanPaste(text) tidies pasted words (the frame only ever pastes plain text, never the clipboard's HTML).
// It reads text, tag names, an <a>'s href and a <span>'s bold or italic style, and nothing else, so odd markup can't carry
// anything through. The editor checks every line again (website/text-msg.js) and the server's cleanDoc is the final gate.
// A classic script (the canvas allows no inline script); the same file is loaded by the tests in a bare context.
(function (root) {
  var MAX_LINES = 400;
  var MAX_CHARS = 60000;
  var MAX_HREF = 500;
  var SKIP = { script: 1, style: 1, template: 1, noscript: 1, iframe: 1, object: 1, embed: 1, svg: 1, math: 1, textarea: 1, select: 1 };
  var CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f​-‏‪-‮⁦-⁩﻿]/g;

  // Words from the clipboard: no control characters, tabs as spaces, and (for a one-line field) no line breaks.
  function cleanPaste(text, multiline) {
    var t = String(text == null ? '' : text).replace(/\r\n?/g, '\n').replace(/\t/g, ' ').replace(CONTROL, '');
    t = multiline ? t.replace(/\n{3,}/g, '\n\n') : t.replace(/\s*\n\s*/g, ' ');
    return t.slice(0, 20000);
  }

  function serialize(rootNode) {
    var lines = [];
    var cur = null;
    var chars = 0;
    function open(kind) { if (lines.length >= MAX_LINES) return false; cur = { k: kind, s: '', m: [] }; lines.push(cur); return true; }
    function text(str, f) {
      if (!str || chars >= MAX_CHARS) return;
      if (!cur && !open(f.kind)) return;
      str = str.slice(0, MAX_CHARS - chars);
      var from = cur.s.length;
      cur.s += str;
      chars += str.length;
      var flags = (f.b ? 1 : 0) | (f.i ? 2 : 0);
      if ((flags || f.href) && cur.m.length < 400) {
        var mark = [from, cur.s.length, flags];
        if (f.href) mark.push(f.href);
        cur.m.push(mark);
      }
    }
    function copy(f, extra) { var o = { b: f.b, i: f.i, href: f.href, kind: f.kind }; for (var k in extra) o[k] = extra[k]; return o; }
    function walk(node, f) {
      var kids = node.childNodes || [];
      for (var n = 0; n < kids.length; n++) {
        var c = kids[n];
        if (c.nodeType === 3) { text(String(c.data || '').replace(/ /g, ' ').replace(/[\r\n]+/g, ' '), f); continue; }
        if (c.nodeType !== 1) continue;
        var tag = String(c.nodeName || '').toLowerCase();
        if (SKIP[tag]) continue;
        if (tag === 'br') { cur = null; continue; }
        if (tag === 'b' || tag === 'strong') { walk(c, copy(f, { b: true })); continue; }
        if (tag === 'i' || tag === 'em') { walk(c, copy(f, { i: true })); continue; }
        if (tag === 'a') {
          var href = c.getAttribute ? c.getAttribute('href') : null;
          walk(c, copy(f, { href: typeof href === 'string' && href.length <= MAX_HREF ? href : f.href }));
          continue;
        }
        if (tag === 'span') {
          var st = (c.getAttribute && c.getAttribute('style')) || '';
          walk(c, copy(f, { b: f.b || /font-weight\s*:\s*(bold|[6-9]00)/i.test(st), i: f.i || /font-style\s*:\s*italic/i.test(st) }));
          continue;
        }
        if (tag === 'ul' || tag === 'ol') {
          cur = null;
          var items = c.childNodes || [];
          for (var j = 0; j < items.length; j++) {
            var li = items[j];
            if (li.nodeType !== 1) continue;
            cur = null;
            walk(li, copy(f, { kind: tag }));
            cur = null;
          }
          continue;
        }
        if (tag === 'p' || tag === 'div' || tag === 'li' || tag === 'h1' || tag === 'h2' || tag === 'h3' || tag === 'h4' || tag === 'h5' || tag === 'h6') {
          cur = null;
          var inList = f.kind === 'ul' || f.kind === 'ol';
          walk(c, copy(f, { kind: inList ? f.kind : tag === 'h3' ? 'h3' : tag === 'h4' ? 'h4' : 'p' }));
          cur = null;
          continue;
        }
        walk(c, f); // anything else: only its words
      }
    }
    walk(rootNode, { b: false, i: false, href: '', kind: 'p' });
    return lines.filter(function (l) { return l.s.length > 0; });
  }

  var api = { serialize: serialize, cleanPaste: cleanPaste };
  root.MBEditRich = api;
})(typeof self !== 'undefined' ? self : this);
