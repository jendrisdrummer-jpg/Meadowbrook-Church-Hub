// The Text block's words as something a person can type in a box: paragraphs separated by a blank line,
// "- " for bullets, "1. " for numbers, "### " for a small heading, **bold**, *italic* and [a link](https://...).
// textToRich() turns that into the rich-text model (never HTML); richToText() turns the model back. Pure.
// Links are filtered again by cleanDoc on save, so a typed javascript: link never survives.

// Backslash and star always need a backslash. A bracket only does where it would start a link ("[a](b)") in plain
// words, so "[Say which ages]" shows as typed; inside a link's own words every bracket is escaped.
const esc = (s, inLink = false) => s.replace(/[\\*]/g, (c) => `\\${c}`).replace(inLink ? /[[\]]/g : /\[(?=[^\]]*\]\()/g, (c) => `\\${c}`);
const mark = (t, run) => (run.b && run.i ? `***${t}***` : run.b ? `**${t}**` : run.i ? `*${t}*` : t);

const runText = (r) => {
  const t = mark(esc(String(r.t).replace(/\n/g, ' '), !!r.href), r);
  return r.href ? `[${t}](${r.href.replace(/\)/g, '%29')})` : t;
};
const runsText = (runs) => runs.map(runText).join('');

export function richToText(nodes) {
  const blocks = [];
  for (const n of Array.isArray(nodes) ? nodes : []) {
    if (n.k === 'ul') blocks.push(n.items.map((it) => `- ${runsText(it)}`).join('\n'));
    else if (n.k === 'ol') blocks.push(n.items.map((it, i) => `${i + 1}. ${runsText(it)}`).join('\n'));
    else if (n.k === 'h3') blocks.push(`### ${runsText(n.runs)}`);
    else if (n.k === 'h4') blocks.push(`#### ${runsText(n.runs)}`);
    else blocks.push(runsText(n.runs || []));
  }
  return blocks.join('\n\n');
}

const LINK = /^\[((?:\\.|[^\]\\])*)\]\(([^)\s]*)\)/;

// "Some **bold** and a [link](https://example.org)" → runs.
export function parseInline(text, flags = { b: false, i: false }, href = '') {
  const out = [];
  let buf = '';
  let b = flags.b;
  let i = flags.i;
  const flush = () => {
    if (!buf) return;
    const run = { t: buf };
    if (b) run.b = true;
    if (i) run.i = true;
    if (href) run.href = href;
    out.push(run);
    buf = '';
  };
  for (let p = 0; p < text.length;) {
    const c = text[p];
    if (c === '\\' && p + 1 < text.length) { buf += text[p + 1]; p += 2; continue; }
    if (c === '[' && !href) {
      const m = LINK.exec(text.slice(p));
      if (m) { flush(); out.push(...parseInline(m[1], { b, i }, m[2])); p += m[0].length; continue; }
    }
    if (c === '*') {
      flush();
      if (text.startsWith('***', p)) { b = !b; i = !i; p += 3; } else if (text.startsWith('**', p)) { b = !b; p += 2; } else { i = !i; p += 1; }
      continue;
    }
    buf += c;
    p++;
  }
  flush();
  // Join neighbours that look the same, so a round trip doesn't split words.
  return out.reduce((acc, r) => {
    const last = acc[acc.length - 1];
    if (last && !!last.b === !!r.b && !!last.i === !!r.i && last.href === r.href) last.t += r.t; else acc.push(r);
    return acc;
  }, []);
}

export function textToRich(text) {
  const nodes = [];
  let para = [];
  let list = null;
  const flushPara = () => { if (para.length) { const runs = parseInline(para.join(' ')); if (runs.length) nodes.push({ k: 'p', runs }); para = []; } };
  const flushList = () => { if (list) { if (list.items.length) nodes.push(list); list = null; } };
  for (const raw of String(text ?? '').split(/\r?\n/)) {
    const line = raw.trim();
    let m;
    if (!line) { flushPara(); flushList(); continue; }
    if ((m = /^(#{3,4})\s+(.*)$/.exec(line))) {
      flushPara(); flushList();
      const runs = parseInline(m[2]);
      if (runs.length) nodes.push({ k: m[1].length === 3 ? 'h3' : 'h4', runs });
    } else if ((m = /^-\s+(.*)$/.exec(line)) || (m = /^\d+[.)]\s+(.*)$/.exec(line))) {
      const kind = /^-/.test(line) ? 'ul' : 'ol';
      flushPara();
      if (list && list.k !== kind) flushList();
      list ||= { k: kind, items: [] };
      const runs = parseInline(m[1]);
      if (runs.length) list.items.push(runs);
    } else { flushList(); para.push(line); }
  }
  flushPara(); flushList();
  return nodes;
}
