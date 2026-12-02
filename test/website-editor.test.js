// The page editor's logic (W3), with no browser: every change as a pure function (ops), the typing-burst undo
// history, the autosave rules (409, retry, the browser copy), the text box form of the Text block, and the words
// the panel is drawn from. Nothing here reads a clock or a random number.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  BLOCKS, FIELDS, SECTION_FIELDS, SECTION_TEMPLATES, SECTION_VARIANTS, SCHEMES, LIMITS, cleanDoc, buildTemplate, COLUMN_RATIOS,
} from '../public/js/site/registry.js';
import * as ops from '../public/js/site/ops.js';
import { richToText, textToRich, parseInline } from '../public/js/site/richtext.js';
import { createHistory } from '../public/js/website/history.js';
import { createSaver } from '../public/js/website/saver.js';

const empty = () => ({ v: 1, sections: [] });
const clean = (d) => cleanDoc(d).doc;
const home = () => buildTemplate('home', { church: 'X' });

// ---------------------------------------------------------------- the words the panel uses

test('every field of every block, and every choice, has a plain-English name', () => {
  for (const [type, def] of Object.entries(BLOCKS)) {
    for (const [name, kind] of [...Object.entries(def.props), ...Object.entries(def.styles)]) {
      if (kind.k === 'cols') continue;
      assert.ok(FIELDS[type]?.[name]?.label, `${type}.${name} has a label`);
      if (kind.k === 'enum') for (const v of kind.values) assert.ok(FIELDS[type][name].values?.[v], `${type}.${name}=${v} has a name`);
    }
  }
  for (const k of ['variant', 'scheme', 'space', 'width', 'anchor']) assert.ok(SECTION_FIELDS[k].label);
  for (const v of Object.keys(SECTION_VARIANTS)) assert.ok(SECTION_FIELDS.variant.values[v]);
  for (const s of Object.keys(SCHEMES)) assert.ok(SECTION_FIELDS.scheme.values[s]);
});

test('the ready-made sections are valid, keep their ids once added, and use plain wording', () => {
  let d = empty();
  for (const id of Object.keys(SECTION_TEMPLATES)) d = ops.addSection(d, 99, id).doc;
  assert.deepEqual(clean(d), d, 'cleanDoc changes nothing about a document built from them');
  const ids = ops.order(d);
  assert.equal(new Set(ids).size, ids.length);
  const words = JSON.stringify(SECTION_TEMPLATES);
  for (const stock of ['Come as you are', 'A place to belong', 'journey', 'Experience community']) assert.ok(!words.includes(stock), stock);
  assert.throws(() => ops.addSection(d, 0, 'constructor'), ops.OpError);
  assert.throws(() => ops.addSection(d, 0, '__proto__'), ops.OpError);
});

// ---------------------------------------------------------------- ops

test('sections: add at a place, move, duplicate with new ids, remove; the old document is never changed', () => {
  const d0 = home();
  const frozen = JSON.stringify(d0);
  const a = ops.addSection(d0, 1, 'heading-text');
  assert.equal(JSON.stringify(d0), frozen);
  assert.equal(a.doc.sections.length, d0.sections.length + 1);
  assert.equal(a.doc.sections[1].id, a.id);
  assert.deepEqual(clean(a.doc), a.doc);
  const up = ops.moveSection(a.doc, a.id, -1);
  assert.equal(up.doc.sections[0].id, a.id);
  assert.equal(ops.moveSection(up.doc, a.id, -1), null, 'already first: nothing to do');
  const last = a.doc.sections.at(-1).id;
  assert.equal(ops.moveSection(a.doc, last, 1), null);
  const dup = ops.duplicateSection(a.doc, a.id);
  assert.equal(dup.doc.sections[2].blocks.length, a.doc.sections[1].blocks.length);
  const all = ops.order(dup.doc);
  assert.equal(new Set(all).size, all.length, 'every id is still unique');
  assert.notEqual(dup.id, a.id);
  const gone = ops.removeSection(dup.doc, dup.id);
  assert.equal(gone.doc.sections.length, a.doc.sections.length);
  assert.throws(() => ops.removeSection(d0, 'nope'), ops.OpError);
  assert.throws(() => ops.moveSection(d0, d0.sections[0].blocks[0].id, 1), ops.OpError, 'a block is not a section');
});

test('a duplicated section drops its jump-to name (two can’t share one)', () => {
  let d = ops.addSection(empty(), 0, 'heading-text').doc;
  const id = d.sections[0].id;
  d = ops.setSection(d, id, 'anchor', 'Times & Places!').doc;
  assert.equal(d.sections[0].anchor, 'timesplaces', 'cleaned as typed');
  const dup = ops.duplicateSection(d, id).doc;
  assert.equal(dup.sections[1].anchor, '');
});

test('section settings accept only the registry’s choices', () => {
  const d = ops.addSection(empty(), 0, 'blank').doc;
  const id = d.sections[0].id;
  assert.equal(ops.setSection(d, id, 'scheme', 'dark').doc.sections[0].scheme, 'dark');
  for (const [k, v] of [['scheme', 'neon'], ['scheme', 'constructor'], ['variant', '__proto__'], ['space', 'huge'], ['width', 'toString'], ['bogus', 'x']]) assert.throws(() => ops.setSection(d, id, k, v), ops.OpError, `${k}=${v}`);
});

test('blocks: add to a section or a column, move, duplicate, remove, move elsewhere', () => {
  let d = ops.addSection(empty(), 0, 'blank').doc;
  const sid = d.sections[0].id;
  let r = ops.addBlock(d, sid, 'heading'); d = r.doc; const h = r.id;
  r = ops.addBlock(d, sid, 'text'); d = r.doc; const t = r.id;
  r = ops.addBlock(d, sid, 'button', { index: 0 }); d = r.doc; const b = r.id;
  assert.deepEqual(d.sections[0].blocks.map((x) => x.id), [b, h, t]);
  assert.equal(ops.moveBlock(d, b, -1), null);
  d = ops.moveBlock(d, b, 1).doc;
  assert.deepEqual(d.sections[0].blocks.map((x) => x.id), [h, b, t]);
  const dup = ops.duplicateBlock(d, h);
  assert.deepEqual(dup.doc.sections[0].blocks.map((x) => x.type), ['heading', 'heading', 'button', 'text']);
  assert.notEqual(dup.id, h);
  // columns: a block goes into one column; no columns inside columns
  r = ops.addBlock(d, sid, 'columns'); d = r.doc; const cols = r.id;
  assert.equal(d.sections[0].blocks.at(-1).props.cols.length, 2);
  r = ops.addBlock(d, cols, 'heading', { col: 1 }); d = r.doc; const inCol = r.id;
  assert.equal(ops.locate(d, inCol).col, 1);
  assert.equal(ops.parentId(d, inCol), cols);
  assert.equal(ops.parentId(d, cols), sid);
  assert.equal(ops.parentId(d, sid), null);
  assert.throws(() => ops.addBlock(d, cols, 'columns', { col: 0 }), ops.OpError);
  assert.throws(() => ops.addBlock(d, cols, 'heading', { col: 9 }), ops.OpError);
  assert.throws(() => ops.addBlock(d, h, 'heading'), ops.OpError, 'a heading can’t hold blocks');
  assert.throws(() => ops.addBlock(d, sid, 'script'), ops.OpError);
  assert.throws(() => ops.addBlock(d, sid, 'constructor'), ops.OpError);
  // moving into another section and into a column
  d = ops.addSection(d, 1, 'blank').doc;
  const sid2 = d.sections[1].id;
  d = ops.moveBlockTo(d, t, sid2).doc;
  assert.equal(ops.locate(d, t).section.id, sid2);
  d = ops.moveBlockTo(d, h, cols, 0).doc;
  assert.equal(ops.locate(d, h).parent.id, cols);
  assert.throws(() => ops.moveBlockTo(d, cols, cols, 0), ops.OpError, 'columns can’t go into themselves');
  assert.throws(() => ops.moveBlockTo(d, b, t), ops.OpError, 'a text block isn’t a place');
  // remove: undoable by keeping the old document; selection goes to the container
  const rm = ops.removeBlock(d, inCol);
  assert.equal(rm.parent, cols);
  assert.equal(ops.locate(rm.doc, inCol), null);
  assert.deepEqual(clean(rm.doc), rm.doc);
});

test('changing the column layout never loses what is in the columns', () => {
  let d = ops.addSection(empty(), 0, 'blank').doc;
  const sid = d.sections[0].id;
  let r = ops.addBlock(d, sid, 'columns'); d = r.doc; const cols = r.id;
  const put = (col) => { r = ops.addBlock(d, cols, 'heading', { col }); d = r.doc; return r.id; };
  const a = put(0); const b = put(1);
  d = ops.setProp(d, cols, 'ratio', '1-1-1-1').doc;
  assert.equal(ops.locate(d, cols).block.props.cols.length, 4);
  const c = put(3);
  d = ops.setProp(d, cols, 'ratio', '1-1').doc;
  const kept = ops.locate(d, cols).block.props.cols;
  assert.equal(kept.length, 2);
  assert.deepEqual(kept.flat().map((x) => x.id).sort(), [a, b, c].sort(), 'the extra columns’ blocks joined the last one');
  assert.deepEqual(clean(d), d);
  for (const ratio of Object.keys(COLUMN_RATIOS)) assert.equal(ops.locate(ops.setProp(d, cols, 'ratio', ratio).doc, cols).block.props.cols.length, COLUMN_RATIOS[ratio]);
});

test('props and styles: only real ones, only the registry’s choices', () => {
  let d = ops.addSection(empty(), 0, 'blank').doc;
  const r = ops.addBlock(d, d.sections[0].id, 'heading'); d = r.doc;
  d = ops.setProp(d, r.id, 'text', 'Hello').doc;
  assert.equal(ops.locate(d, r.id).block.props.text, 'Hello');
  assert.equal(ops.setStyle(d, r.id, 'size', 'xl').doc.sections[0].blocks[0].style.size, 'xl');
  for (const [name, v] of [['size', 'gigantic'], ['size', 'constructor'], ['color', 'red'], ['__proto__', 'x']]) assert.throws(() => ops.setStyle(d, r.id, name, v), ops.OpError, `${name}=${v}`);
  for (const name of ['cols', 'nope', '__proto__', 'constructor']) assert.throws(() => ops.setProp(d, r.id, name, 'x'), ops.OpError, name);
  assert.throws(() => ops.setProp(d, 'missing', 'text', 'x'), ops.OpError);
});

test('limits are explained in plain words, not silently refused', () => {
  let d = empty();
  for (let i = 0; i < LIMITS.sections; i++) d = ops.addSection(d, 99, 'blank').doc;
  assert.throws(() => ops.addSection(d, 0, 'blank'), /40 sections/);
  assert.throws(() => ops.duplicateSection(d, d.sections[0].id), /40 sections/);
  let one = ops.addSection(empty(), 0, 'blank').doc;
  const sid = one.sections[0].id;
  for (let i = 0; i < LIMITS.blocksPerSection; i++) one = ops.addBlock(one, sid, 'divider').doc;
  assert.throws(() => ops.addBlock(one, sid, 'divider'), /30 blocks/);
  assert.throws(() => ops.duplicateBlock(one, one.sections[0].blocks[0].id), /30 blocks/);
});

test('order and describe: reading order for Tab, and short names for announcements', () => {
  const d = home();
  const ids = ops.order(d);
  assert.equal(ids[0], d.sections[0].id);
  assert.equal(ids[1], d.sections[0].blocks[0].id);
  assert.equal(ids.length, new Set(ids).size);
  assert.equal(ops.describe(d, d.sections[1].id), 'Section 2');
  assert.match(ops.describe(d, d.sections[0].blocks[0].id), /^Heading “Welcome to X”$/);
  assert.equal(ops.describe(d, 'nope'), '');
  assert.equal(ops.parentId(d, 'nope'), null);
});

// ---------------------------------------------------------------- the text box form of the Text block

test('text box form: paragraphs, lists, small headings, bold, italic and links round-trip', () => {
  const nodes = [
    { k: 'p', runs: [{ t: 'Plain, ' }, { t: 'bold', b: true }, { t: ' and ' }, { t: 'both', b: true, i: true }, { t: ' and a ' }, { t: 'link', href: 'https://example.org/a_b' }] },
    { k: 'h3', runs: [{ t: 'Small heading' }] }, { k: 'ul', items: [[{ t: 'one' }], [{ t: 'two', i: true }]] }, { k: 'ol', items: [[{ t: 'a' }], [{ t: 'b' }]] },
    { k: 'p', runs: [{ t: 'Stars * and [brackets] and \\ backslash stay as typed' }] },
  ];
  assert.deepEqual(textToRich(richToText(nodes)), nodes);
  for (const id of ['home', 'plan-your-visit', 'give', 'kids', 'about']) {
    const walk = (blocks) => blocks.forEach((b) => { if (b.type === 'text') assert.deepEqual(textToRich(richToText(b.props.body)), b.props.body, id); if (b.type === 'columns') b.props.cols.forEach(walk); });
    buildTemplate(id, { church: 'X', campus: 'Y' }).sections.forEach((s) => walk(s.blocks));
  }
});

test('text box form: typed markup becomes the model, never HTML; a bad link is dropped by cleanDoc', () => {
  const rich = textToRich('<script>alert(1)</script> **bold**\n\n[x](javascript:alert(1))');
  assert.equal(rich[0].runs[0].t, '<script>alert(1)</script> ', 'angle brackets are just characters (escaped when drawn)');
  const d = ops.addSection(empty(), 0, 'blank').doc;
  const r = ops.addBlock(d, d.sections[0].id, 'text');
  const set = ops.setProp(r.doc, r.id, 'body', rich).doc;
  const cleaned = clean(set).sections[0].blocks[0].props.body;
  assert.ok(!JSON.stringify(cleaned).includes('javascript:'));
  assert.deepEqual(textToRich(''), []);
  assert.deepEqual(textToRich(null), []);
  assert.deepEqual(parseInline('a *b* c'), [{ t: 'a ' }, { t: 'b', i: true }, { t: ' c' }]);
  assert.deepEqual(textToRich('  \n\n  \n'), []);
  assert.deepEqual(textToRich('- one\n- two\n\ntext\n1. a'), [{ k: 'ul', items: [[{ t: 'one' }], [{ t: 'two' }]] }, { k: 'p', runs: [{ t: 'text' }] }, { k: 'ol', items: [[{ t: 'a' }]] }]);
});

// ---------------------------------------------------------------- undo and redo

test('undo history: each change is a step; one burst of typing in one field is a single step', () => {
  let t = 0;
  const h = createHistory({ limit: 3, idle: 800, now: () => t });
  assert.equal(h.canUndo, false);
  h.record('A'); h.record('B');
  assert.equal(h.undo('C'), 'B');
  assert.equal(h.canRedo, true);
  assert.equal(h.redo('B'), 'C');
  h.record('C'); // a new change clears redo
  assert.equal(h.canRedo, false);
  // typing in one field: only the first record keeps its starting copy
  h.clear();
  h.record('t0', 'f'); t += 100; h.record('t1', 'f'); t += 100; h.record('t2', 'f');
  assert.equal(h.undo('t3'), 't0', 'all three keystrokes undo together');
  assert.equal(h.undo('t0'), null);
  // a pause, another field, or a click ends the burst
  h.clear(); h.record('x0', 'f'); t += 900; h.record('x1', 'f');
  assert.equal(h.undo('x2'), 'x1'); assert.equal(h.undo('x1'), 'x0');
  h.clear(); h.record('y0', 'f'); h.record('y1', 'g'); assert.equal(h.undo('y2'), 'y1');
  h.clear(); h.record('z0', 'f'); h.breakRun(); h.record('z1', 'f'); assert.equal(h.undo('z2'), 'z1');
  // the list never grows past its limit
  h.clear(); for (let i = 0; i < 10; i++) h.record(`s${i}`);
  let n = 0; let cur = 'now'; for (let p = h.undo(cur); p; p = h.undo(cur)) { cur = p; n++; }
  assert.equal(n, 3);
});

// ---------------------------------------------------------------- autosave

function rig({ rev = 5, sendImpl, stored = null } = {}) {
  const timers = []; const states = []; const saved = []; const sent = [];
  let store = stored;
  const storage = { setItem: (_k, v) => { store = v; }, removeItem: () => { store = null; }, getItem: () => store };
  const saver = createSaver({
    pageId: 7, rev, storage,
    send: async (doc, r) => { sent.push([doc, r]); return sendImpl ? sendImpl(doc, r, sent.length) : { rev: r + 1, doc }; },
    timers: { set: (f, ms) => { const t = { f, ms, live: true }; timers.push(t); return t; }, clear: (t) => { if (t) t.live = false; } },
    onState: (s) => states.push(s), onSaved: (x) => saved.push(x),
  });
  const fire = async () => { const t = [...timers].reverse().find((x) => x.live); if (t) { t.live = false; await t.f(); } };
  return { saver, states, saved, sent, fire, timers, get store() { return store; } };
}

test('autosave: sent 1.5 s after the last edit, with the version it started from, then cleared from the browser', async () => {
  const r = rig();
  r.saver.change({ n: 1 }); r.saver.change({ n: 2 });
  assert.equal(r.saver.state, 'waiting');
  assert.equal(r.timers.filter((t) => t.live).length, 1, 'one pending send, however many edits');
  assert.equal(r.timers.at(-1).ms, 1500);
  await r.fire();
  assert.deepEqual(r.sent, [[{ n: 2 }, 5]]);
  assert.equal(r.saver.state, 'saved');
  assert.equal(r.saver.rev, 6);
  assert.equal(r.store, null, 'the copy kept in the browser is cleared once saved');
  r.saver.change({ n: 3 }); await r.fire();
  assert.deepEqual(r.sent[1], [{ n: 3 }, 6], 'the next save starts from the new version');
});

test('autosave keeps a copy in the browser before sending, and offers it back later', async () => {
  const r = rig({ sendImpl: async () => { throw Object.assign(new Error('offline'), { status: undefined }); } });
  r.saver.change({ n: 1 }); await r.fire();
  assert.deepEqual(JSON.parse(r.store), { rev: 5, doc: { n: 1 } });
  assert.deepEqual(r.saver.pending(), { rev: 5, doc: { n: 1 } });
  r.saver.discardPending();
  assert.equal(r.saver.pending(), null);
  // storage that throws never breaks saving
  const bad = createSaver({ pageId: 1, rev: 1, storage: { setItem() { throw new Error('full'); }, getItem() { throw new Error('blocked'); }, removeItem() { throw new Error('x'); } }, send: async (d, rv) => ({ rev: rv + 1, doc: d }), timers: { set: (f) => { Promise.resolve().then(f); return 1; }, clear() {} } });
  assert.equal(bad.pending(), null);
  bad.change({}); await new Promise((res) => setTimeout(res, 5));
  assert.equal(bad.state, 'saved');
});

test('autosave: a lost connection retries with growing waits and loses nothing', async () => {
  let fail = 3;
  const r = rig({ sendImpl: async (doc, rv) => { if (fail-- > 0) throw Object.assign(new Error('Failed to fetch'), {}); return { rev: rv + 1, doc }; } });
  r.saver.change({ n: 1 }); await r.fire();
  assert.equal(r.saver.state, 'retrying');
  assert.equal(r.timers.at(-1).ms, 2000);
  await r.fire(); assert.equal(r.timers.at(-1).ms, 5000);
  await r.fire(); assert.equal(r.timers.at(-1).ms, 15000);
  await r.fire();
  assert.equal(r.saver.state, 'saved');
  assert.equal(r.saver.rev, 6);
  assert.equal(r.sent.length, 4);
  assert.equal(r.store, null);
  assert.deepEqual(r.sent.map((s) => s[1]), [5, 5, 5, 5], 'every try carried the same starting version');
});

test('autosave: someone else saved first (409) stops sending and keeps your copy', async () => {
  const r = rig({ sendImpl: async () => { throw Object.assign(new Error('Someone else changed this page.'), { status: 409, data: { rev: 9 } }); } });
  r.saver.change({ n: 1 }); await r.fire();
  assert.equal(r.saver.state, 'conflict');
  assert.equal(r.saver.info.rev, 9);
  const before = r.sent.length;
  r.saver.change({ n: 2 });
  assert.equal(r.timers.filter((t) => t.live).length, 0, 'nothing more is scheduled');
  assert.equal(r.sent.length, before);
  assert.deepEqual(JSON.parse(r.store).doc, { n: 2 }, 'your latest copy is kept on this computer');
});

test('autosave: a refusal (too big, bad request) is shown, not retried forever; retry works', async () => {
  let refuse = true;
  const r = rig({ sendImpl: async (doc, rv) => { if (refuse) throw Object.assign(new Error('That page is too big.'), { status: 413 }); return { rev: rv + 1, doc }; } });
  r.saver.change({ n: 1 }); await r.fire();
  assert.equal(r.saver.state, 'rejected');
  assert.equal(r.saver.info.message, 'That page is too big.');
  assert.equal(r.timers.filter((t) => t.live).length, 0);
  refuse = false;
  r.saver.retry(); await r.fire();
  assert.equal(r.saver.state, 'saved');
});

test('autosave: edits made while a save is in flight are saved next, not lost', async () => {
  let release;
  const r = rig({ sendImpl: (doc, rv) => new Promise((res) => { release = () => res({ rev: rv + 1, doc }); }) });
  r.saver.change({ n: 1 });
  const inFlight = r.fire();
  r.saver.change({ n: 2 });
  assert.equal(r.saver.state, 'saving');
  release(); await inFlight;
  assert.equal(r.saved.at(-1).newer, true);
  assert.equal(r.saver.state, 'waiting');
  assert.ok(r.store, 'still kept in the browser');
  const second = r.fire();
  release(); await second;
  assert.deepEqual(r.sent.map((s) => s[0]), [{ n: 1 }, { n: 2 }]);
  assert.deepEqual(r.sent.map((s) => s[1]), [5, 6]);
  assert.equal(r.saver.state, 'saved');
  assert.equal(r.store, null);
});

test('autosave: flush sends now', async () => {
  const r = rig();
  r.saver.change({ n: 1 });
  await r.saver.flush();
  assert.equal(r.sent.length, 1);
  assert.equal(r.saver.unsaved, false);
});

// ---------------------------------------------------------------- the editor trusts nothing from its canvas

test('editor source: the canvas frame is sandboxed without same-origin, and its messages are checked and limited', async () => {
  const fs = await import('node:fs');
  const read = (p) => fs.readFileSync(new URL(`../public/js/${p}`, import.meta.url), 'utf8');
  const editor = read('website/editor.js');
  assert.match(editor, /sandbox="allow-scripts"/);
  assert.ok(!/allow-same-origin/.test(editor));
  assert.match(editor, /e\.source !== frame\.contentWindow \|\| e\.origin !== 'null'/);
  for (const type of ['ready', 'select', 'key']) assert.match(editor, new RegExp(`m\\.type === '${type}'`));
  assert.match(editor, /KEY_NAMES\.has\(m\.key\)/);
  assert.match(editor, /ops\.locate\(S\.doc, m\.id\)/, 'a selected id must exist in the page');
  for (const file of ['website/editor.js', 'website/shell.js', 'website/edit-text.js', 'website/text-items.js', 'website/panel.js', 'website/saver.js', 'website/history.js', 'site/ops.js', 'site/richtext.js']) {
    const src = read(file);
    assert.ok(!/\.innerHTML|insertAdjacentHTML|outerHTML|document\.write|\beval\(|new Function/.test(src), `${file} never writes markup from the DOM`);
  }
  assert.match(editor, /Object\.hasOwn\(actions, t\.dataset\.act\)/);
});

// ---------------------------------------------------------------- review fixes: pictures, local drafts, hostile live input

test('the editor’s cleanDoc keeps well-formed picture names and backgrounds; the server’s still drops unknown ones', async () => {
  const { ASSET_NAME } = await import('../public/js/site/registry.js');
  const doc = {
    v: 1, sections: [{ id: 'sec001', variant: 'hero', scheme: 'dark', bg: { asset: 'abc', focal: [30, 70], overlay: { tone: 'black', opacity: 55 } }, blocks: [
      { id: 'img001', type: 'image', props: { asset: 'abc', alt: 'A', decorative: false, caption: '', link: '' }, style: {} },
      { id: 'img002', type: 'image', props: { asset: '../../etc/passwd', alt: 'B', decorative: false, caption: '', link: '' }, style: {} },
      { id: 'img003', type: 'image', props: { asset: 'A_B.webp', alt: 'C', decorative: false, caption: '', link: '' }, style: {} },
    ] }],
  };
  const mine = cleanDoc(doc, { keepAssetNames: true }).doc;
  assert.equal(mine.sections[0].blocks[0].props.asset, 'abc', 'survives a load');
  assert.deepEqual(mine.sections[0].bg, { asset: 'abc', focal: [30, 70], overlay: { tone: 'black', opacity: 55 } }, 'the hero background survives too');
  assert.equal(mine.sections[0].blocks[1].props.asset, '', 'a malformed name never passes');
  assert.equal(mine.sections[0].blocks[2].props.asset, '');
  assert.deepEqual(cleanDoc(mine, { keepAssetNames: true }).doc, mine, 'restoring changes nothing more');
  assert.equal(ASSET_NAME.test('abc-123'), true);
  assert.equal(ASSET_NAME.test('x'.repeat(81)), false);
  const server = cleanDoc(doc, { assets: [] }).doc;
  assert.equal(server.sections[0].blocks[0].props.asset, '', 'the server decides what exists');
  assert.equal('bg' in server.sections[0], false);
  assert.equal(cleanDoc(doc, { assets: ['abc'] }).doc.sections[0].blocks[0].props.asset, 'abc');
});

test('local drafts are kept per account and page, and removed at sign-out', async () => {
  const { clearSiteDrafts, DRAFT_PREFIX } = await import('../public/js/website/saver.js');
  const data = new Map();
  const storage = { get length() { return data.size; }, key: (i) => [...data.keys()][i] ?? null, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => data.set(k, String(v)), removeItem: (k) => data.delete(k) };
  const make = (userId, pageId) => createSaver({ pageId, userId, rev: 1, storage, send: async () => { throw Object.assign(new Error('offline'), {}); }, timers: { set: () => 0, clear() {} } });
  const ann = make(11, 7);
  ann.change({ secret: 'annes unsaved page' });
  await ann.flush();
  assert.ok(data.has(`${DRAFT_PREFIX}11:7`));
  assert.deepEqual(ann.pending().doc, { secret: 'annes unsaved page' });
  assert.equal(make(22, 7).pending(), null, 'another account on the same computer sees nothing');
  assert.equal(make(11, 8).pending(), null, 'another page sees nothing');
  data.set('other-app-key', 'keep me');
  data.set(`${DRAFT_PREFIX}22:9`, '{}');
  clearSiteDrafts(storage);
  assert.deepEqual([...data.keys()], ['other-app-key'], 'every draft goes at sign-out, nothing else does');
  assert.equal(ann.pending(), null);
  clearSiteDrafts(null);
  clearSiteDrafts({ get length() { throw new Error('blocked'); } });
});

test('live editing of hostile, uncleaned input still draws inert HTML', async () => {
  const { renderPage } = await import('../public/js/site/render.js');
  let d = ops.addSection(empty(), 0, 'blank').doc;
  const sid = d.sections[0].id;
  const add = (type) => { const r = ops.addBlock(d, sid, type); d = r.doc; return r.id; };
  const h = add('heading'); const t = add('text'); const b = add('button'); const i = add('image');
  d = ops.setProp(d, h, 'text', '<img src=x onerror=alert(1)>').doc;
  d = ops.setProp(d, h, 'eyebrow', '"><script>alert(1)</script>').doc;
  d = ops.setProp(d, t, 'body', textToRich('[x](javascript:alert(1)) **<script>** <svg onload=alert(1)>')).doc;
  d = ops.setProp(d, b, 'label', '<b onmouseover=alert(1)>').doc;
  d = ops.setProp(d, b, 'link', 'javascript:alert(1)').doc;
  d = ops.setProp(d, i, 'alt', '" onerror="alert(1)').doc;
  d = ops.setProp(d, i, 'link', ' JaVaScRiPt:alert(1)').doc;
  d = ops.setProp(d, i, 'asset', '"><img src=x onerror=alert(1)>').doc;
  for (const edit of [true, false]) {
    const { html } = renderPage(d, {}, {}, { edit, base: '/site-preview' });
    assert.ok(!/<img|<script|<svg|<b /i.test(html.replace(/<img src="\/uploads/g, '')), 'no element the input tried to make');
    assert.ok(!/javascript:/i.test(html), 'no script link');
    for (const tag of html.matchAll(/<([a-z0-9]+)((?:\s[^>]*)?)>/g)) {
      for (const a of tag[2].replace(/="[^"]*"/g, '=""').matchAll(/\s([a-z-]+)(?==)/g)) assert.ok(!/^on/.test(a[1]), `${tag[0]} has an event attribute`);
    }
    assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/, 'shown as the plain words that were typed');
  }
});

test('the canvas script posts to the editor’s own origin when the browser says it, and listens only to it', async () => {
  const fs = await import('node:fs');
  const js = fs.readFileSync(new URL('../public/js/site/edit.js', import.meta.url), 'utf8');
  assert.match(js, /document\.referrer/);
  assert.match(js, /editor\.postMessage\(msg, editorOrigin\)/);
  assert.match(js, /e\.source !== editor \|\| \(editorOrigin !== '\*' && e\.origin !== editorOrigin\)/);
  assert.ok(!/postMessage\([^)]*'\*'\)/.test(js), 'no hard-coded * target');
});

test('editor source: restoring over someone else’s newer draft asks first and leaves things alone by default', async () => {
  const fs = await import('node:fs');
  const src = fs.readFileSync(new URL('../public/js/website/editor.js', import.meta.url), 'utf8');
  assert.match(src, /left\.rev === page\.draft_rev/, 'the quiet banner is only for a copy made from the version on the page');
  assert.match(src, /cancel: 'Keep what’s there'/);
  assert.match(src, /page\.draft_by_name/);
  assert.match(src, /querySelector\('\[data-close\]:not\(\.icon-btn\)'\)\?\.focus\(\)/, 'focus starts on “Keep what’s there”');
  assert.match(src, /if \(replace === true\) actions\.restore\(\); else saver\.discardPending\(\);/);
  assert.match(src, /keepAssetNames: true/);
  assert.match(src, /userId: state\.me\?\.id/);
});

test('editor source: the page is drawn at real size; undo selects what it brings back; the save state starts drawn', async () => {
  const fs = await import('node:fs');
  const src = fs.readFileSync(new URL('../public/js/website/editor.js', import.meta.url), 'utf8');
  assert.match(src, /layoutFor\(S\.want, \{ w: stage\.clientWidth - inset, h: stage\.clientHeight \}\)/, 'the frame is sized from the room beside the rail');
  assert.ok(!/scale\(|transform-origin|MIN_SCALE/.test(src), 'the page is never scaled');
  assert.match(src, /const back = ops\.order\(S\.doc\)\.filter\(\(id\) => !had\.has\(id\)\)/);
  assert.match(src, /drawSave\('saved'\);\n\}/);
  const css = fs.readFileSync(new URL('../public/site/edit.css', import.meta.url), 'utf8');
  assert.ok(!/\[data-bid\]\.is-selected::before/.test(css), 'blocks carry no name tag on the canvas');
});

// ---------------------------------------------------------------- R3: the full-screen shell

test('the Screen switch: Desktop is as wide as the room (never scaled, capped), Tablet 820, Phone 390, and a narrow window falls back to Tablet', async () => {
  const { layoutFor, SCREENS } = await import('../public/js/website/shell.js');
  assert.deepEqual(layoutFor('desktop', { w: 1216, h: 752 }), { device: 'desktop', canDesktop: true, framed: false, width: 1216, height: 752 });
  assert.equal(layoutFor('desktop', { w: 2400, h: 900 }).width, 1600, 'a very wide window shows the page no wider than 1600');
  const t = layoutFor('tablet', { w: 1216, h: 752 });
  assert.deepEqual([t.device, t.width, t.height, t.framed], ['tablet', 820, 720, true]);
  const p = layoutFor('phone', { w: 1216, h: 752 });
  assert.deepEqual([p.device, p.width], ['phone', 390]);
  // 1099 and under is the site's tablet layout, so Desktop isn't offered and the page is shown as Tablet.
  const n = layoutFor('desktop', { w: 1099, h: 700 });
  assert.deepEqual([n.device, n.canDesktop, n.width], ['tablet', false, 820]);
  assert.equal(layoutFor('desktop', { w: 1100, h: 700 }).device, 'desktop');
  assert.equal(layoutFor('tablet', { w: 600, h: 700 }).width, 568, 'a frame never outgrows its room');
  assert.equal(layoutFor('nonsense', { w: 1300, h: 700 }).device, 'desktop', 'an unknown value is not trusted');
  assert.equal(layoutFor('constructor', { w: 1300, h: 700 }).device, 'desktop');
  assert.deepEqual(Object.keys(SCREENS), ['desktop', 'tablet', 'phone']);
});

test('the Pages drawer: the page list marks the current page and escapes names; the outline has a select and Move buttons on every row', async () => {
  const { pageRows, pageOutline } = await import('../public/js/website/shell.js');
  const pages = [{ id: 1, title: 'Home', slug: '' }, { id: 2, title: '<img src=x onerror=alert(1)>', slug: 'kids' }, { id: 3, title: 'Gone', slug: 'gone', deleted: 1 }];
  const list = pageRows(pages, 2).toString();
  assert.match(list, /aria-current="page"/);
  assert.equal((list.match(/aria-current="page"/g) || []).length, 1, 'one current page');
  assert.ok(!/<img/.test(list) && /&lt;img/.test(list), 'a page name is text, never markup');
  assert.ok(!/Gone/.test(list), 'a deleted page is not offered');
  assert.match(pageRows(pages, 2, 'kid').toString(), /\/kids/);
  assert.match(pageRows(pages, 2, 'zzz').toString(), /No page called that/);
  const doc = home();
  doc.sections[0].blocks[0].props.text = '<script>alert(1)</script>';
  const out = pageOutline(doc, doc.sections[1].id).toString();
  assert.ok(!/<script/.test(out), 'headings are text in the outline');
  const rows = (out.match(/class="se-orow/g) || []).length;
  assert.equal((out.match(/data-act="select"/g) || []).length, rows, 'a select button on every row');
  assert.equal((out.match(/data-act="row-up"/g) || []).length, rows, 'Move up on every row');
  assert.equal((out.match(/data-act="row-down"/g) || []).length, rows, 'Move down on every row');
  assert.equal((out.match(/aria-current="true"/g) || []).length, 1, 'one selected row');
  assert.match(out, /aria-label="Move [^"]+ up"/);
  assert.match(pageOutline(empty(), null).toString(), /This page is empty/);
});

test('the rail and top bar: words under every icon, one toolbar, aria-expanded on what opens, and Theme swaps in its own five', async () => {
  const { railHtml, barHtml, RAIL } = await import('../public/js/website/shell.js');
  const S = { drawer: 'pages', panel: false, device: 'tablet', screenOpen: false };
  const rail = railHtml('page', S).toString();
  assert.match(rail, /role="toolbar"/);
  assert.match(rail, /aria-label="Editor tools"/);
  for (const w of ['Sections', 'Pages', 'Edit', 'Screen']) assert.match(rail, new RegExp(`<span>${w}</span>`));
  assert.match(rail, /data-drawer-btn="pages"[^>]*aria-expanded="true"/);
  assert.match(rail, /aria-label="Screen: Tablet"/);
  const theme = railHtml('theme', S).toString();
  assert.equal((theme.match(/class="se-rb/g) || []).length, 6, 'the Theme tab’s rail shows its five items and Screen');
  assert.ok(!/aria-disabled/.test(theme), 'the five are live since R8');
  for (const d of ['colours', 'fonts', 'shape', 'chrome', 'motion']) assert.match(theme, new RegExp(`data-drawer-btn="theme-${d}"[^>]*aria-expanded="false"`), `${d} opens its drawer`);
  for (const w of ['Colours', 'Fonts', 'Shape and buttons', 'Header and footer', 'Motion']) assert.match(theme, new RegExp(`<span>${w}</span>`));
  assert.equal(RAIL.theme.length, 5);
  assert.match(rail, /role="toolbar"[^>]*aria-label="Tools"/, 'the toolbar and its nav are not both called Editor tools');
  const bar = barHtml('Kids & <b>teens</b>').toString();
  assert.match(bar, /Kids &amp; &lt;b&gt;teens&lt;\/b&gt;/);
  assert.match(bar, /data-tab="theme" aria-pressed="false"/);
  assert.ok(!/role="tablist"/.test(bar), 'Page and Theme are a .seg group, not a tablist (design-system.md)');
  for (const label of ['Undo', 'Redo', 'Close the editor']) assert.match(bar, new RegExp(`aria-label="${label}"`));
});

test('the Edit text route lists every block that has words, in page order, nested columns included', async () => {
  const { textItems } = await import('../public/js/website/text-items.js');
  const doc = home();
  const items = textItems(doc);
  assert.ok(items.length >= 10);
  assert.equal(items[0].type, 'heading');
  assert.ok(items.every((i) => i.fields.length && i.fields.every((f) => ['text', 'rich'].includes(f.kind.k))));
  assert.ok(!items.some((i) => ['divider', 'columns'].includes(i.type)), 'blocks with no words are left out');
  assert.ok(items.some((i) => i.parentId !== doc.sections[i.si].id), 'a block inside columns is found');
  const ids = items.map((i) => i.id);
  assert.deepEqual(ids, ops.order(doc).filter((id) => ids.includes(id)), 'same order as the page');
  assert.equal(textItems(empty()).length, 0);
  // Changing the words goes through the same op as the full editor.
  const first = items[0];
  const next = ops.setProp(doc, first.id, 'text', 'A new heading').doc;
  assert.equal(textItems(next)[0].excerpt, 'A new heading');
  assert.equal(textItems(doc)[0].excerpt, 'Welcome to X', 'the old page is untouched');
});

test('editor source: the Hub steps aside while editing, the shortcuts and regions are wired, and Escape closes the innermost thing first', async () => {
  const fs = await import('node:fs');
  const read = (p) => fs.readFileSync(new URL(`../public/${p}`, import.meta.url), 'utf8');
  const app = read('js/app.js');
  assert.match(app, /if \(!path\.startsWith\('\/website\/edit\/'\)\) document\.body\.classList\.remove\('site-editing'\)/, 'moving between two pages inside the editor keeps the Hub away');
  const css = read('css/app.css');
  assert.match(css, /body\.site-editing \.side, body\.site-editing \.topbar, body\.site-editing \.bottomnav, body\.site-editing \.skip-link \{ display: none !important; \}/);
  assert.match(css, /\.site-ed \{ position: fixed; inset: 0;/);
  assert.match(css, /@media \(prefers-reduced-motion: no-preference\) \{\n  \.se-drawer \{ transition/, 'drawers slide only when motion is welcome');
  assert.ok(!/animation:[^;]*se-/.test(css.slice(css.indexOf('Website page editor (R3)'), css.indexOf('Website space (R1)'))), 'nothing in the editor replays an animation on a click');
  const ed = read('js/website/editor.js');
  assert.match(ed, /const KEY_NAMES = new Set\(\['Tab', 'Escape', 'Delete', 'Backspace', 'ArrowUp', 'ArrowDown', 'Enter', 'F6', 'F2', '\/'/);
  assert.match(ed, /function cycleRegions\(back\)/);
  assert.match(ed, /if \(S\.pop\) \{ closePop\(\{ back: true \}\); return true; \}/, 'a pop-up closes before a drawer, a drawer before the selection moves up');
  assert.match(ed, /k\.mod && name === '\/'/);
  assert.match(ed, /go\(closeTo\)/);
  assert.match(ed, /\['conflict', 'rejected', 'retrying'\]\.includes\(saver\.state\)/, 'Close asks first when saving is failing');
  assert.match(ed, /matchMedia\('\(max-width: 699px\)'\)\.matches\) return \(await import\('\.\/edit-text\.js'\)\)/, 'a narrow window gets the Edit text route');
  // Every key the canvas script forwards is one the editor knows (and everything else it ignores).
  const edit = read('js/site/edit.js');
  for (const k of ['Tab', 'Escape', 'Delete', 'Backspace', 'Enter', 'F6', 'ArrowUp', 'ArrowDown']) { assert.match(edit, new RegExp(`'${k}'`)); assert.match(ed, new RegExp(`'${k}'`)); }
  assert.ok(!/'scale'|setScale/.test(edit), 'the canvas is not scaled any more, so that message is gone');
  assert.match(read('js/search.js'), /site-editing/, 'the Hub’s own Ctrl+/ and Ctrl+K search steps aside in the editor');
});

// ---------------------------------------------------------------- review fixes (R3): brackets in words

test('words with square brackets show as typed: only text that would start a link is escaped, and it round-trips', () => {
  const rt = (rich) => textToRich(richToText(rich));
  const plain = [{ k: 'p', runs: [{ t: '[Say which ages] and [more] (here)' }] }];
  assert.equal(richToText(plain), '[Say which ages] and [more] (here)', 'no backslashes');
  assert.deepEqual(textToRich('[Say which ages]'), [{ k: 'p', runs: [{ t: '[Say which ages]' }] }], 'an unmatched bracket is just words');
  assert.deepEqual(rt(plain), plain);
  const looksLikeLink = [{ k: 'p', runs: [{ t: 'see [a](b) here' }] }];
  assert.match(richToText(looksLikeLink), /\\\[a\]\(b\)/);
  assert.deepEqual(rt(looksLikeLink), looksLikeLink, 'a link typed as words stays words');
  assert.deepEqual(textToRich('[a](b)')[0].runs[0].href, 'b', 'a real link is still a link');
  const linked = [{ k: 'p', runs: [{ t: '[Ages] 3-5', href: 'https://x.org' }] }];
  assert.deepEqual(rt(linked), linked, 'brackets inside a link’s words survive');
  const stars = [{ k: 'p', runs: [{ t: 'a * b \\ c' }] }];
  assert.deepEqual(rt(stars), stars);
});

// ---------------------------------------------------------------- review fixes (R3): frame token, repeats, Close target, keys

test('Close goes back only to a Website screen the router knows; anything else, stored or not, means the Overview', async () => {
  const { closeTarget, inSpace } = await import('../public/js/website/shell.js');
  const store = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: (k) => m.delete(k) }; };
  assert.equal(closeTarget('/website/pages', store()), '/website/pages');
  assert.equal(closeTarget('/website', store()), '/website');
  assert.equal(closeTarget('/website/settings/general', store()), '/website/settings/general');
  for (const bad of ['//evil', '/website/../x', '/website//edit/5', '/website/#x', 'javascript:alert(1)', '/website%2F..', '/website/edit/3', '/website/edit', '/website\n', '', null, undefined, 5]) {
    assert.equal(closeTarget(bad, store()), '/website', `${String(bad)} is not trusted`);
    assert.equal(inSpace(bad), false);
  }
  const seeded = store();
  seeded.setItem('mb-site-from', 'javascript:alert(1)');
  assert.equal(closeTarget('/website/edit/4', seeded), '/website', 'a bad stored value is ignored');
  const good = store();
  closeTarget('/website/pages', good);
  assert.equal(closeTarget('/website/edit/4', good), '/website/pages', 'a move between pages inside the editor keeps the origin');
});

test('the canvas frame carries a one-use token, both sides check it, a held Delete acts once, and Delete needs the right focus', async () => {
  const fs = await import('node:fs');
  const read = (p) => fs.readFileSync(new URL(`../public/js/${p}`, import.meta.url), 'utf8');
  const ed = read('website/editor.js');
  const edit = read('site/edit.js');
  assert.match(ed, /const token = crypto\.randomUUID\(\)/);
  assert.match(ed, /\?edit=1[^`]*#t=\$\{token\}/, 'the token rides in the fragment, which is never sent to the server');
  assert.match(ed, /if \(m\.t !== token\) return;\n    if \(m\.type === 'ready'\)/, 'nothing, not even ready, is believed without the token');
  assert.ok(ed.indexOf('m.t !== token') < ed.indexOf("m.type === 'ready'"));
  assert.match(edit, /history\.replaceState/, 'the token is taken out of the address once read');
  assert.match(edit, /msg\.t = token/);
  assert.match(edit, /\[0-9a-f-\]\{36\}/);
  assert.match(edit, /e\.repeat && \(e\.key === 'Delete'/);
  assert.match(ed, /e\.repeat && \(e\.key === 'Delete'/);
  assert.match(ed, /Date\.now\(\) - \(S\.removedAt \|\| 0\) < 400/);
  assert.match(ed, /\{ then: \(\) => null \}/, 'nothing is selected after a removal, so a second Delete can’t remove the parent');
  assert.match(ed, /f\.dataset\.id === S\.selected/, 'Delete on a focused button does nothing');
  assert.match(ed, /closePanel\(\{ back: true \}\); return true; \}\n      if \(S\.drawer/, 'Esc inside the panel closes it');
  assert.match(ed, /requestAnimationFrame\(\(\) => \{ live\.textContent = msg; \}\)/, 'the same words said twice are spoken twice');
  assert.ok(!/<main/.test(ed), 'the Hub already has the one main');
  const text = read('website/edit-text.js');
  assert.match(text, /saver\.pending\(\)/, 'the phone route offers back a copy kept on this phone');
  assert.match(text, /aria-describedby/);
});
