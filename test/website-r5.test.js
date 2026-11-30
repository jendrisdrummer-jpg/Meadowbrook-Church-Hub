// Website rework R5: moving things (the rules, where a drop lands, what is said), the "+" points, and typing in place (what the
// canvas frame may send, what the editor accepts, paste, and one undo step per pause). Pure functions are tested without a
// browser, with hostile input where the input comes from the frame. Fixed ids and a fake clock: nothing depends on today's date.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import * as ops from '../public/js/site/ops.js';
import { cleanDoc, cleanRich, cleanText, LIMITS } from '../public/js/site/registry.js';
import { createHistory } from '../public/js/website/history.js';
import { cleanRects, MAX_ALL, placeBar } from '../public/js/website/rects.js';
import { dropTarget, autoScroll, plusPoints, nearestPlus, movedWords, placeWords, nameOf } from '../public/js/website/drag.js';
import { cleanTextMessage, cleanEditMessage, cleanPointer, runsFrom, inPlaceFields, IN_PLACE, isTypingIn } from '../public/js/website/text-msg.js';
import { blockBar, linkBar, shortcutsBody } from '../public/js/website/shell.js';
import { LINK_ERR } from '../public/js/website/panel.js';

const read = (p) => fs.readFileSync(new URL(`../public/${p}`, import.meta.url), 'utf8');
const H = (id, text) => ({ id, type: 'heading', props: { text, eyebrow: '' }, style: {} });
const T = (id, words = 'Some words') => ({ id, type: 'text', props: { body: [{ k: 'p', runs: [{ t: words }] }] }, style: {} });
const B = (id, label = 'Go') => ({ id, type: 'button', props: { label, link: '' }, style: {} });
const SP = (id) => ({ id, type: 'spacer', props: {}, style: { size: 'm' } });
const COLS = (id, ...cols) => ({ id, type: 'columns', props: { ratio: '1-1', cols }, style: {} });
const S = (id, ...blocks) => ({ id, variant: 'stack', scheme: 'light', space: 'm', width: 'normal', anchor: '', blocks });
// Three sections: aaaaaa [h1 head, t1 text], bbbbbb [columns cols1 with a heading in one column and a text in the other, btn1], cccccc (empty).
const doc = () => ({
  v: 1,
  sections: [
    S('aaaaaa', H('hhhhh1', 'Welcome'), T('tttttt')),
    S('bbbbbb', COLS('cols01', [H('hhhhh2', 'Left')], [T('tttt02')]), B('bbbbb1', 'Join')),
    S('cccccc'),
  ],
});
const ids = (d) => ops.order(d).join(',');

// ---------------------------------------------------------------- moving: the rules

test('moveSectionAt: gap numbers count the page as it is now; landing where it already is changes nothing', () => {
  const d = doc();
  assert.equal(ops.moveSectionAt(d, 'aaaaaa', 0), null, 'the gap above itself');
  assert.equal(ops.moveSectionAt(d, 'aaaaaa', 1), null, 'the gap below itself');
  assert.deepEqual(ops.moveSectionAt(d, 'aaaaaa', 3).doc.sections.map((s) => s.id), ['bbbbbb', 'cccccc', 'aaaaaa']);
  assert.deepEqual(ops.moveSectionAt(d, 'aaaaaa', 2).doc.sections.map((s) => s.id), ['bbbbbb', 'aaaaaa', 'cccccc']);
  assert.deepEqual(ops.moveSectionAt(d, 'cccccc', 0).doc.sections.map((s) => s.id), ['cccccc', 'aaaaaa', 'bbbbbb']);
  assert.deepEqual(ops.moveSectionAt(d, 'cccccc', 1).doc.sections.map((s) => s.id), ['aaaaaa', 'cccccc', 'bbbbbb']);
  assert.equal(d.sections.length, 3, 'the old page is never touched (undo is keeping it)');
  for (const bad of [-1, 4, 1.5, '1', null, NaN]) assert.throws(() => ops.moveSectionAt(d, 'aaaaaa', bad), ops.OpError, String(bad));
  assert.throws(() => ops.moveSectionAt(d, 'hhhhh1', 0), ops.OpError, 'a block is not a section');
  assert.throws(() => ops.moveSectionAt(d, 'nothere', 0), ops.OpError);
});

test('moveBlockAt: within a section, to another section, into a column and out of one; the page keeps every block', () => {
  const d = doc();
  assert.equal(ops.moveBlockAt(d, 'hhhhh1', 'aaaaaa', null, 0), null);
  assert.equal(ops.moveBlockAt(d, 'hhhhh1', 'aaaaaa', null, 1), null);
  assert.equal(ids(ops.moveBlockAt(d, 'hhhhh1', 'aaaaaa', null, 2).doc), 'aaaaaa,tttttt,hhhhh1,bbbbbb,cols01,hhhhh2,tttt02,bbbbb1,cccccc');
  assert.equal(ids(ops.moveBlockAt(d, 'tttttt', 'aaaaaa', null, 0).doc), 'aaaaaa,tttttt,hhhhh1,bbbbbb,cols01,hhhhh2,tttt02,bbbbb1,cccccc');
  // To another section (an empty one, and the middle of one).
  const toEmpty = ops.moveBlockAt(d, 'hhhhh1', 'cccccc', null, 0).doc;
  assert.deepEqual(toEmpty.sections[2].blocks.map((b) => b.id), ['hhhhh1']);
  assert.deepEqual(toEmpty.sections[0].blocks.map((b) => b.id), ['tttttt']);
  assert.deepEqual(ops.moveBlockAt(d, 'hhhhh1', 'bbbbbb', null, 1).doc.sections[1].blocks.map((b) => b.id), ['cols01', 'hhhhh1', 'bbbbb1']);
  // Into a column, and from one column to the other.
  const inCol = ops.moveBlockAt(d, 'hhhhh1', 'cols01', 1, 0).doc;
  assert.deepEqual(inCol.sections[1].blocks[0].props.cols[1].map((b) => b.id), ['hhhhh1', 'tttt02']);
  const across = ops.moveBlockAt(d, 'hhhhh2', 'cols01', 1, 1).doc;
  assert.deepEqual(across.sections[1].blocks[0].props.cols.map((c) => c.map((b) => b.id)), [[], ['tttt02', 'hhhhh2']]);
  assert.equal(ops.moveBlockAt(d, 'hhhhh2', 'cols01', 0, 1), null, 'its own column, same place');
  // Out of a column into the section, and the whole page still holds the same blocks.
  const out = ops.moveBlockAt(d, 'tttt02', 'bbbbbb', null, 0).doc;
  assert.deepEqual(out.sections[1].blocks.map((b) => b.id), ['tttt02', 'cols01', 'bbbbb1']);
  for (const next of [toEmpty, inCol, across, out]) assert.deepEqual([...ops.collectIds(next)].sort(), [...ops.collectIds(d)].sort());
  assert.equal(cleanDoc(out, { keepAssetNames: true }).problems.length, 0, 'what a drop makes is a page cleanDoc accepts as it is');
});

test('moveBlockAt refuses what the page can’t hold, and says why in plain words', () => {
  const d = doc();
  assert.throws(() => ops.moveBlockAt(d, 'cols01', 'cols01', 0, 0), /Columns can’t go inside columns/);
  const two = { v: 1, sections: [S('aaaaaa', COLS('colsA', [], []), COLS('colsB', [], []))] };
  assert.throws(() => ops.moveBlockAt(two, 'colsA', 'colsB', 0, 0), /Columns can’t go inside columns/, 'columns into another columns block');
  assert.throws(() => ops.moveBlockAt(d, 'hhhhh1', 'tttttt', 0, 0), /only go in a section or a column/, 'a text block is not a place');
  assert.throws(() => ops.moveBlockAt(d, 'hhhhh1', 'cols01', 5, 0), /column isn’t there/);
  for (const bad of [-1, 99, 0.5, null, '0']) assert.throws(() => ops.moveBlockAt(d, 'hhhhh1', 'cccccc', null, bad), ops.OpError, String(bad));
  const full = { v: 1, sections: [S('aaaaaa', H('hhhhh1', 'x')), S('bbbbbb', ...Array.from({ length: LIMITS.blocksPerSection }, (_, i) => SP(`sp${String(i).padStart(4, '0')}`)))] };
  assert.throws(() => ops.moveBlockAt(full, 'hhhhh1', 'bbbbbb', null, 0), /A section can hold 30 blocks/);
  assert.ok(ops.moveBlockAt(full, 'sp0003', 'bbbbbb', null, 0), 'moving inside a full section is fine');
  const fullCol = { v: 1, sections: [S('aaaaaa', H('hhhhh1', 'x'), COLS('cols01', Array.from({ length: LIMITS.blocksPerSection }, (_, i) => SP(`sp${String(i).padStart(4, '0')}`)), []))] };
  assert.throws(() => ops.moveBlockAt(fullCol, 'hhhhh1', 'cols01', 0, 0), /A column can hold 30 blocks/);
});

// ---------------------------------------------------------------- where a drop lands

// Section a: y 0-200 (heading 20-60, text 80-160); section b: 200-500 (columns 220-400 with two columns, button 420-460); section c: 500-600 (empty).
const items = [
  { id: 'aaaaaa', x: 0, y: 0, w: 1000, h: 200 }, { id: 'hhhhh1', x: 100, y: 20, w: 800, h: 40 }, { id: 'tttttt', x: 100, y: 80, w: 800, h: 80 },
  { id: 'bbbbbb', x: 0, y: 200, w: 1000, h: 300 }, { id: 'cols01', x: 100, y: 220, w: 800, h: 180 },
  { id: 'cols01', col: 0, x: 100, y: 220, w: 390, h: 180 }, { id: 'cols01', col: 1, x: 510, y: 220, w: 390, h: 180 },
  { id: 'hhhhh2', x: 110, y: 230, w: 370, h: 40 }, { id: 'tttt02', x: 520, y: 230, w: 370, h: 80 },
  { id: 'bbbbb1', x: 100, y: 420, w: 200, h: 40 },
  { id: 'cccccc', x: 0, y: 500, w: 1000, h: 100 },
];

test('dropTarget for a section: the gap nearest the pointer, a line across the page, and "same" next to itself', () => {
  const d = doc();
  const at = (y) => dropTarget(d, 'aaaaaa', items, { x: 500, y });
  assert.equal(at(5).index, 0);
  assert.equal(at(5).same, true, 'the gap above itself');
  assert.equal(at(90).index, 0, 'a section is above or below by its middle');
  assert.equal(at(150).index, 1);
  assert.equal(at(250).index, 1);
  assert.equal(at(250).same, true, 'the gap below itself');
  assert.equal(at(399).index, 2, 'past the middle of the second section');
  assert.equal(at(399).same, false);
  assert.equal(at(580).index, 3);
  const t = at(399);
  assert.deepEqual([t.line.x1, t.line.x2, t.line.y], [0, 1000, 500], 'the line is on the boundary between sections');
  assert.equal(t.ok, true);
  assert.equal(dropTarget(d, 'aaaaaa', [], { x: 1, y: 1 }), null, 'no rectangles, nothing to aim at');
  assert.equal(dropTarget(d, 'nothere', items, { x: 1, y: 1 }), null);
  // Moving it there really does what the line showed.
  assert.deepEqual(ops.moveSectionAt(d, 'aaaaaa', at(399).index).doc.sections.map((s) => s.id), ['bbbbbb', 'aaaaaa', 'cccccc']);
});

test('dropTarget for a block: the list it would join, the gap in it, and a refusal with a reason', () => {
  const d = doc();
  // Between the heading and the text of section a.
  const mid = dropTarget(d, 'bbbbb1', items, { x: 300, y: 70 });
  assert.deepEqual([mid.ok, mid.container, mid.col, mid.index, mid.same], [true, 'aaaaaa', null, 1, false]);
  assert.deepEqual([mid.line.x1, mid.line.x2, mid.line.y], [100, 900, 70], 'a line between the two blocks, as wide as they are');
  // Top of a section, and the end of it.
  assert.equal(dropTarget(d, 'bbbbb1', items, { x: 300, y: 5 }).index, 0);
  assert.equal(dropTarget(d, 'bbbbb1', items, { x: 300, y: 190 }).index, 2);
  // Into the empty section.
  const empty = dropTarget(d, 'hhhhh1', items, { x: 500, y: 560 });
  assert.deepEqual([empty.ok, empty.container, empty.index], [true, 'cccccc', 0]);
  assert.ok(empty.line.y > 500 && empty.line.y < 600, 'the line sits inside the empty section');
  // Into the right-hand column, above its text; and the drop does what the line said.
  const col = dropTarget(d, 'hhhhh1', items, { x: 700, y: 225 });
  assert.deepEqual([col.ok, col.container, col.col, col.index], [true, 'cols01', 1, 0]);
  assert.equal(ops.moveBlockAt(d, 'hhhhh1', col.container, col.col, col.index).doc.sections[1].blocks[0].props.cols[1][0].id, 'hhhhh1');
  // The same place is "same"; leaving it is not.
  assert.equal(dropTarget(d, 'hhhhh1', items, { x: 300, y: 30 }).same, true);
  assert.equal(dropTarget(d, 'hhhhh1', items, { x: 300, y: 75 }).same, true, 'just below itself is the same place');
  assert.equal(dropTarget(d, 'hhhhh1', items, { x: 300, y: 150 }).same, false);
  // Columns into a column is refused, with the words to show; the same block over the section is fine.
  const d2 = doc();
  d2.sections[2].blocks.push(COLS('cols02', [], []));
  const refused = dropTarget(d2, 'cols02', items, { x: 700, y: 300 });
  assert.equal(refused.ok, false);
  assert.equal(refused.why, 'Columns can’t go inside columns.');
  assert.equal(dropTarget(d, 'cols01', items, { x: 300, y: 70 }).ok, true);
  // A columns block held over its own columns is just being moved in its section: it doesn't refuse itself.
  for (const x of [300, 700]) {
    const own = dropTarget(d, 'cols01', items, { x, y: 300 });
    assert.equal(own.ok, true, `over its own column at x ${x}`);
    assert.equal(own.container, 'bbbbbb');
    assert.equal(own.col, null);
    assert.equal(own.same, true, 'between nothing and the button, where it already is');
  }
  assert.equal(dropTarget(d, 'cols01', items, { x: 700, y: 440 }).ok, true);
  // A full section refuses a block from elsewhere, but not one already in it.
  const full = { v: 1, sections: [S('aaaaaa', H('hhhhh1', 'x')), S('bbbbbb', ...Array.from({ length: LIMITS.blocksPerSection }, (_, i) => SP(`sp${String(i).padStart(4, '0')}`)))] };
  const fullItems = [{ id: 'aaaaaa', x: 0, y: 0, w: 100, h: 100 }, { id: 'hhhhh1', x: 0, y: 10, w: 100, h: 20 }, { id: 'bbbbbb', x: 0, y: 100, w: 100, h: 100 }];
  const no = dropTarget(full, 'hhhhh1', fullItems, { x: 50, y: 150 });
  assert.equal(no.ok, false);
  assert.equal(no.why, 'This section is full (30 blocks).');
  assert.equal(dropTarget(full, 'hhhhh1', fullItems, { x: 50, y: 50 }).ok, true);
});

test('auto-scroll: nothing in the middle, faster the nearer the edge, and never in a tiny window', () => {
  assert.equal(autoScroll(400, 800), 0);
  assert.ok(autoScroll(10, 800) < 0 && autoScroll(790, 800) > 0);
  assert.ok(Math.abs(autoScroll(5, 800)) > Math.abs(autoScroll(60, 800)), 'faster at the very edge');
  assert.ok(Math.abs(autoScroll(-50, 800)) <= 24 && Math.abs(autoScroll(900, 800)) <= 24, 'capped');
  assert.ok(Math.abs(autoScroll(0, 800, 72, 8)) <= 8 && Math.abs(autoScroll(800, 800, 72, 8)) <= 8, 'a slower cap for people who asked for less motion');
  assert.equal(autoScroll(10, 100), 0, 'a frame this small would scroll on every touch');
  assert.equal(autoScroll(NaN, 800), 0, 'a bad number is not a crash');
});

// ---------------------------------------------------------------- the "+" points

test('"+" points: a gap between sections, a gap between two blocks, only near the pointer', () => {
  const d = doc();
  const pts = plusPoints(d, items);
  assert.equal(pts.filter((p) => p.kind === 'section').length, 4, 'before the first, between, and after the last');
  assert.deepEqual(pts.filter((p) => p.kind === 'section').map((p) => [p.index, p.y]), [[0, 0], [1, 200], [2, 500], [3, 600]]);
  const blocks = pts.filter((p) => p.kind === 'block');
  assert.deepEqual(blocks.map((p) => [p.container, p.col, p.index]), [['aaaaaa', null, 1], ['bbbbbb', null, 1]], 'only between two blocks (the columns hold one block each)');
  // The pointer 6 px from the boundary of two sections finds the section gap; in the middle of a section it finds nothing.
  assert.deepEqual(nearestPlus(pts, { x: 500, y: 206 }) && { k: nearestPlus(pts, { x: 500, y: 206 }).kind, i: nearestPlus(pts, { x: 500, y: 206 }).index }, { k: 'section', i: 1 });
  const between = nearestPlus(pts, { x: 300, y: 72 });
  assert.deepEqual([between.kind, between.container, between.index], ['block', 'aaaaaa', 1]);
  assert.equal(nearestPlus(pts, { x: 300, y: 110 }), null, 'in the middle of a block');
  assert.equal(nearestPlus(pts, { x: 5000, y: 72 }), null, 'off to the side');
  assert.equal(nearestPlus(pts, null), null);
  assert.deepEqual(plusPoints({ v: 1, sections: [] }, []), [], 'an empty page has no gaps (the rail’s Sections button is the way in)');
});

// ---------------------------------------------------------------- what is said

test('announcements name what moved and what it moved past', () => {
  const d = doc();
  assert.equal(nameOf(d, 'aaaaaa'), 'Welcome', 'a section by its first heading');
  assert.equal(movedWords(d, 'aaaaaa'), 'Moved Welcome above Left.');
  const moved = ops.moveSectionAt(d, 'aaaaaa', 3).doc;
  assert.equal(movedWords(moved, 'aaaaaa'), 'Moved Welcome below Section 2.');
  const blockMoved = ops.moveBlockAt(d, 'hhhhh1', 'cccccc', null, 0).doc;
  assert.equal(movedWords(blockMoved, 'hhhhh1'), 'Moved Heading “Welcome” in section 3.');
  const inCol = ops.moveBlockAt(d, 'hhhhh1', 'cols01', 1, 0).doc;
  assert.equal(movedWords(inCol, 'hhhhh1'), 'Moved Heading “Welcome” above Text in column 2 of the columns in section 2.');
  assert.equal(movedWords(d, 'nothere'), '');
  assert.equal(placeWords(d, 'aaaaaa', null, 1), 'between Heading “Welcome” and Text');
  assert.equal(placeWords(d, 'aaaaaa', null, 0), 'at the start of section 1');
  assert.equal(placeWords(d, 'aaaaaa', null, 2), 'after Text');
  assert.equal(placeWords(d, 'cccccc', null, 0), 'in section 3');
  assert.equal(placeWords(d, 'cols01', 1, 0), 'at the start of column 2 of the columns in section 2');
});

// ---------------------------------------------------------------- the frame's rectangles, now for everything

test('rectangles for every item: columns carry a number, duplicates and strangers are dropped, and the list is capped', () => {
  const exists = (id) => ['aaaaaa', 'cols01'].includes(id);
  const m = { view: { w: 1000, h: 800 }, items: [
    { id: 'aaaaaa', x: 0, y: 0, w: 10, h: 10 }, { id: 'aaaaaa', x: 5, y: 5, w: 10, h: 10 },
    { id: 'cols01', col: 0, x: 0, y: 0, w: 5, h: 5 }, { id: 'cols01', col: 1, x: 0, y: 0, w: 5, h: 5 }, { id: 'cols01', col: 1, x: 9, y: 9, w: 5, h: 5 },
    { id: 'cols01', col: 7, x: 0, y: 0, w: 5, h: 5 }, { id: 'cols01', col: -1, x: 0, y: 0, w: 5, h: 5 }, { id: 'cols01', col: '1', x: 0, y: 0, w: 5, h: 5 }, { id: 'cols01', col: 1.5, x: 0, y: 0, w: 5, h: 5 },
    { id: 'strang', x: 0, y: 0, w: 5, h: 5 },
  ] };
  const r = cleanRects(m, exists, MAX_ALL);
  assert.deepEqual(r.items.map((i) => (Object.hasOwn(i, 'col') ? `${i.id}#${i.col}` : i.id)), ['aaaaaa', 'cols01#0', 'cols01#1']);
  assert.equal(cleanRects({ view: m.view, items: Array.from({ length: 3000 }, (_, i) => ({ id: 'aaaaaa', col: i % 4, x: 0, y: i, w: 1, h: 1 })) }, () => true, MAX_ALL).items.length, 4, 'one per column');
  const many = { view: m.view, items: Array.from({ length: 5000 }, (_, i) => ({ id: `z${String(i).padStart(5, '0')}`, x: 0, y: i, w: 1, h: 1 })) };
  assert.equal(cleanRects(many, () => true, MAX_ALL).items.length, MAX_ALL, 'capped');
  assert.ok(cleanRects(many, () => true).items.length <= 4, 'the old cap still applies where nothing asks for more');
  assert.ok(cleanRects({ view: m.view, items: [{ id: 'aaaaaa', x: Infinity, y: 0, w: 1, h: 1 }] }, () => true, MAX_ALL).items.length === 0);
});

test('the formatting bar covers no words: beside them when there is room, else below (left-aligned), else above', () => {
  const bounds = { l: 0, t: 0, r: 1000, b: 800 };
  const size = { w: 220, h: 44 };
  const narrow = { x: 300, y: 200, w: 400, h: 100 };
  const p = placeBar(narrow, size, bounds, 'format');
  assert.deepEqual([p.side, p.left, p.top], ['beside', 708, 200], 'in the empty space to the right, level with the first line');
  const wide = { x: 100, y: 200, w: 800, h: 100 };
  const a = placeBar(wide, size, bounds, 'format');
  assert.equal(a.side, 'below', 'below is preferred: above is where the eye crosses first');
  assert.equal(a.left, 100, 'lines up with the words');
  assert.ok(a.top >= wide.y + wide.h, 'wholly below the block');
  assert.equal(placeBar({ x: 100, y: 700, w: 800, h: 60 }, size, bounds, 'format').side, 'above', 'no room below: above, never over the words');
  assert.equal(placeBar({ x: 100, y: 10, w: 800, h: 100 }, size, bounds, 'format').side, 'below');
  assert.equal(placeBar({ x: 100, y: 2000, w: 800, h: 100 }, size, bounds, 'format'), null, 'a block that is off screen gets none');
  assert.equal(placeBar(narrow, size, bounds, 'block').side, 'above', 'a block’s own toolbar is unchanged');
  const inside = placeBar({ ...narrow, y: 700, h: 90 }, size, bounds, 'format');
  assert.ok(inside.top >= 8 && inside.top + 44 <= 792, 'always inside the canvas');
});

// ---------------------------------------------------------------- typing in place: what the frame may send

const lookup = (d) => (id) => ops.locate(d, id)?.block || null;
const msg = (over = {}) => ({ type: 'text', id: 'tttttt', field: 'body', lines: [{ k: 'p', s: 'Hello world', m: [] }], ...over });

test('a good message becomes rich text; marks, lists and links come through the same cleaners as a save', () => {
  const d = doc();
  const r = cleanTextMessage(msg({ lines: [
    { k: 'p', s: 'Hello bold world', m: [[6, 10, 1], [11, 16, 2, 'https://example.org/a']] },
    { k: 'ul', s: 'one', m: [] }, { k: 'ul', s: 'two', m: [[0, 3, 3]] }, { k: 'ol', s: 'first', m: [] }, { k: 'h3', s: 'A title', m: [] },
  ] }), lookup(d));
  assert.deepEqual(r.value, [
    { k: 'p', runs: [{ t: 'Hello ' }, { t: 'bold', b: true }, { t: ' ' }, { t: 'world', i: true, href: 'https://example.org/a' }] },
    { k: 'ul', items: [[{ t: 'one' }], [{ t: 'two', b: true, i: true }]] },
    { k: 'ol', items: [[{ t: 'first' }]] },
    { k: 'h3', runs: [{ t: 'A title' }] },
  ]);
  assert.deepEqual(cleanRich(r.value), r.value, 'cleaning it again changes nothing: it already is what the server would keep');
  const set = ops.setProp(d, 'tttttt', 'body', r.value).doc;
  assert.deepEqual(cleanDoc(set, { keepAssetNames: true }).doc.sections[0].blocks[1].props.body, r.value);
  // Plain fields: one line of words; any marks are ignored.
  const head = cleanTextMessage({ type: 'text', id: 'hhhhh1', field: 'text', lines: [{ k: 'p', s: '  A new  heading ', m: [[0, 3, 1]] }] }, lookup(d));
  assert.equal(head.value, 'A new  heading', 'trimmed like every other text field');
  const btn = cleanTextMessage({ type: 'text', id: 'bbbbb1', field: 'label', lines: [{ k: 'p', s: 'Join us today and see everything we do on a Sunday', m: [] }] }, lookup(d));
  assert.equal(btn.value.length, 32, 'a button label keeps to its length');
  // Overlapping and odd marks: the union, never a crash.
  assert.deepEqual(runsFrom('abcdef', [[0, 4, 1], [2, 6, 2]]), [{ t: 'ab', b: true }, { t: 'cd', b: true, i: true }, { t: 'ef', i: true }]);
  assert.deepEqual(runsFrom('abc', [[2, 1, 1], [0, 9, 1], [-1, 2, 1], [0.5, 2, 1], ['0', 2, 1], null, 'x', [0, 2, 7], [0, 2, 0]]), [{ t: 'abc' }], 'marks that don’t make sense are ignored, and the words stay');
  assert.deepEqual(runsFrom('a😀b', [[2, 3, 1]]).map((r) => r.t).join(''), 'a😀b', 'a mark never cuts a character in two');
});

test('hostile messages: HTML and scripts stay words, bad links go, huge or odd messages are refused', () => {
  const d = doc();
  const ok = (m, who = 'tttttt', field = 'body') => cleanTextMessage({ ...msg(), id: who, field, ...m }, lookup(d));
  // Markup is just words; the renderer escapes them later.
  const script = ok({ lines: [{ k: 'p', s: '<script>alert(1)</script><img src=x onerror=alert(2)>', m: [] }] });
  assert.equal(script.value[0].runs[0].t, '<script>alert(1)</script><img src=x onerror=alert(2)>');
  // Links: only what cleanLink allows; the words stay and the refusal is counted.
  for (const href of ['javascript:alert(1)', 'JaVaScRiPt:alert(1)', ' javascript:alert(1)', 'data:text/html,<script>', 'vbscript:x', '//evil.example', 'http://insecure.example', 'https://user:pw@evil.example', 'https://a b.example', 'file:///etc/passwd', '\u0000javascript:alert(1)', 'https://x.example/"onmouseover="x', 7, {}, ['https://a.example']]) {
    const r = ok({ lines: [{ k: 'p', s: 'click me', m: [[0, 5, 0, href]] }] });
    assert.ok(!JSON.stringify(r.value).includes('href'), `${String(href)} is not kept`);
    assert.equal(r.value[0].runs.map((x) => x.t).join(''), 'click me');
    if (typeof href === 'string') assert.equal(r.links, 1, `${href} is counted`);
  }
  for (const href of ['https://example.org/visit', '/kids', '#times', 'mailto:hello@example.org', 'tel:+15555550100']) assert.equal(ok({ lines: [{ k: 'p', s: 'ok', m: [[0, 2, 0, href]] }] }).value[0].runs[0].href, href);
  // A message about something that isn't typeable, or isn't there, is refused whole.
  for (const m of [{ id: 'nothere' }, { id: 'aaaaaa' }, { id: 'cols01' }, { id: 'tttttt', field: 'label' }, { id: 'hhhhh1', field: 'eyebrow' }, { id: 'hhhhh1', field: 'body' }, { id: 'bbbbb1', field: 'link' }, { id: 'tttttt', field: '__proto__' }, { id: 'tttttt', field: 'constructor' }, { id: 'tttttt', field: 7 }, { id: 7 }, { id: 'ab' }, { id: '<b>' }, { id: '' }]) {
    assert.equal(cleanTextMessage({ ...msg(), ...m }, lookup(d)), null, JSON.stringify(m));
  }
  for (const bad of [null, undefined, 'x', 5, [], () => 1, { lines: 'x' }, { lines: {} }, { lines: null }, { lines: [] }.lines]) assert.equal(cleanTextMessage(bad, lookup(d)), null, String(bad));
  // Lines that aren't lines are skipped; a kind that isn't one of ours is skipped; nothing throws.
  const odd = ok({ lines: [null, 5, 'x', [], { k: 'script', s: 'no' }, { k: 'p' }, { k: 'p', s: 7 }, { k: 'p', s: 'kept', m: 'nope' }, { k: 'div', s: 'no' }] });
  assert.deepEqual(odd.value, [{ k: 'p', runs: [{ t: 'kept' }] }]);
  // Too big: the cleaners trim what is merely long, and a message that is plainly not typing is refused.
  const long = ok({ lines: [{ k: 'p', s: 'x'.repeat(50000), m: [] }] });
  assert.ok(long.value[0].runs[0].t.length <= LIMITS.runText, 'a long run is cut like a saved one');
  assert.equal(ok({ lines: Array.from({ length: 10 }, () => ({ k: 'p', s: 'y'.repeat(20000), m: [] })) }), null, 'a megabyte-scale message is refused');
  assert.ok(ok({ lines: Array.from({ length: 1000 }, (_, i) => ({ k: 'p', s: `l${i}`, m: [] })) }).value.length <= LIMITS.richNodes, 'a thousand lines are cut to what a block holds');
  assert.equal(ok({ lines: Array.from({ length: 5000 }, (_, i) => ({ k: 'p', s: `l${i}`, m: [] })) }), null, 'five thousand are not typing');
  assert.ok(ok({ lines: [{ k: 'p', s: 'a', m: Array.from({ length: 100000 }, () => [0, 1, 1]) }] }).value.length === 1, 'a flood of marks is cut, not followed');
  // Control and direction characters are removed.
  assert.equal(ok({ lines: [{ k: 'p', s: 'a\u0000b‮c​d\u0007e', m: [] }] }).value[0].runs[0].t, 'abcde');
  assert.equal(cleanTextMessage({ type: 'text', id: 'hhhhh1', field: 'text', lines: [{ k: 'p', s: 'a\nb\tc\u0000', m: [] }, { k: 'p', s: 'd', m: [] }] }, lookup(d)).value, 'a b c d', 'a heading is one line');
});

test('the edit message: booleans are booleans, the link address is checked, and only typeable fields can be typed in', () => {
  const d = doc();
  const good = cleanEditMessage({ type: 'edit', on: true, id: 'tttttt', field: 'body', fmt: { b: true, i: false, ul: true, ol: 'yes', link: true, href: 'https://example.org', range: true, cmd: true } }, lookup(d));
  assert.deepEqual(good, { on: true, id: 'tttttt', field: 'body', rich: true, fmt: { b: true, i: false, ul: true, ol: false, link: true, href: 'https://example.org', range: true, cmd: true } });
  assert.equal(cleanEditMessage({ on: true, id: 'tttttt', field: 'body', fmt: { href: 'javascript:alert(1)' } }, lookup(d)).fmt.href, '');
  assert.deepEqual(cleanEditMessage({ on: false, id: 'zzzzzz' }, lookup(d)), { on: false });
  const head = cleanEditMessage({ on: true, id: 'hhhhh1', field: 'text', fmt: { b: true, ul: true } }, lookup(d));
  assert.equal(head.rich, false);
  assert.deepEqual(head.fmt, { b: false, i: false, ul: false, ol: false, link: false, href: '', range: false, cmd: false }, 'a heading never shows marks');
  for (const bad of [null, 'x', [], { on: 'true' }, { on: 1 }, {}, { on: true }, { on: true, id: 'aaaaaa', field: 'text' }, { on: true, id: 'tttttt', field: 'eyebrow' }]) assert.equal(cleanEditMessage(bad, lookup(d)), null, JSON.stringify(bad));
  assert.deepEqual(IN_PLACE, { heading: { text: 'plain' }, text: { body: 'rich' }, button: { label: 'plain' } }, 'the few fields that can be typed in, nothing else');
  assert.deepEqual(inPlaceFields('image'), []);
  assert.deepEqual(inPlaceFields('constructor'), []);
  assert.deepEqual(cleanPointer({ x: 10.4, y: 20.6 }), { x: 10, y: 21 });
  assert.equal(cleanPointer({ x: null, y: null }), null);
  for (const bad of [{ x: NaN, y: 1 }, { x: 'a', y: 1 }, { x: 1e12, y: 1 }, { x: 1 }, 'x', [], undefined]) assert.equal(cleanPointer(bad), undefined, JSON.stringify(bad));
});

// ---------------------------------------------------------------- the frame's typing helper, run in a bare context

const helper = () => { const ctx = { self: {} }; vm.runInNewContext(read('js/site/edit-rich.js'), ctx); return ctx.self.MBEditRich; };
const txt = (data) => ({ nodeType: 3, data });
const plain = (v) => JSON.parse(JSON.stringify(v)); // the helper runs in its own context: compare plain copies
const el = (tag, attrs, ...kids) => ({ nodeType: 1, nodeName: tag.toUpperCase(), childNodes: kids, getAttribute: (n) => (attrs && Object.hasOwn(attrs, n) ? attrs[n] : null) });

test('the frame reads typed words as plain lines with mark ranges, and nothing else from the markup', () => {
  const { serialize } = helper();
  const root = el('div', {},
    txt('Hello '), el('b', {}, txt('bold '), el('i', {}, txt('both'))), txt(' and '), el('a', { href: 'https://example.org' }, txt('a link')),
    el('div', {}, txt('Second line'), el('br'), txt('after break')),
    el('ul', {}, el('li', {}, txt('one')), el('li', {}, el('strong', {}, txt('two')))),
    el('ol', {}, el('li', {}, txt('first'))),
    el('h3', {}, txt('Title')),
    el('span', { style: 'font-weight: 700; color: red' }, txt('heavy')),
  );
  assert.deepEqual(plain(serialize(root)), [
    { k: 'p', s: 'Hello bold both and a link', m: [[6, 11, 1], [11, 15, 3], [20, 26, 0, 'https://example.org']] },
    { k: 'p', s: 'Second line', m: [] }, { k: 'p', s: 'after break', m: [] },
    { k: 'ul', s: 'one', m: [] }, { k: 'ul', s: 'two', m: [[0, 3, 1]] },
    { k: 'ol', s: 'first', m: [] }, { k: 'h3', s: 'Title', m: [] }, { k: 'p', s: 'heavy', m: [[0, 5, 1]] },
  ]);
  // Hostile markup: scripts and styles vanish, attributes other than an href are never read, unknown tags give only their words.
  const hostile = plain(serialize(el('div', {}, el('script', {}, txt('alert(1)')), el('img', { src: 'x', onerror: 'alert(1)' }), el('style', {}, txt('a{}')),
    el('p', { onclick: 'alert(2)', style: 'background:url(javascript:1)' }, txt('safe')), el('font', { color: 'red' }, txt(' words')), el('iframe', {}, txt('no')), el('svg', {}, txt('no')),
    el('a', { href: 'javascript:alert(3)' }, txt('bad link')))));
  assert.deepEqual(hostile.map((l) => l.s), ['safe', ' wordsbad link']);
  assert.ok(JSON.stringify(hostile).includes('javascript:alert(3)'), 'the frame passes the address along; refusing it is the editor’s job (above)');
  assert.equal(cleanTextMessage({ type: 'text', id: 'tttttt', field: 'body', lines: hostile }, lookup(doc())).value.some((n) => JSON.stringify(n).includes('javascript')), false, 'and the editor refuses it');
  // Limits in the frame itself.
  assert.ok(serialize(el('div', {}, ...Array.from({ length: 2000 }, (_, i) => el('p', {}, txt(`line ${i}`))))).length <= 400);
  assert.ok(serialize(el('div', {}, txt('x'.repeat(500000)))).every((l) => l.s.length <= 60000));
  assert.deepEqual(plain(serialize(el('div', {}, txt('\u00a0'), el('br')))), [{ k: 'p', s: ' ', m: [] }], 'a typed space is a space');
});

test('paste is plain text only: no markup survives and a one-line field gets one line', () => {
  const { cleanPaste } = helper();
  assert.equal(cleanPaste('<b onclick=x>Hi</b>\r\nthere', true), '<b onclick=x>Hi</b>\nthere', 'markup is kept as words (shown, never drawn)');
  assert.equal(cleanPaste('Line one\nLine two\n\n\n\nLine three', true), 'Line one\nLine two\n\nLine three');
  assert.equal(cleanPaste('Line one\n  Line two\r\n\r\nLine three', false), 'Line one Line two Line three');
  assert.equal(cleanPaste('a\u0000b\u0007c‮d​e\tf', true), 'abcde f');
  assert.equal(cleanPaste('x'.repeat(100000), true).length, 20000);
  assert.equal(cleanPaste(null, true), '');
  assert.equal(cleanPaste(undefined, false), '');
  // The frame never reads the clipboard's HTML at all.
  const frame = read('js/site/edit.js');
  assert.match(frame, /getData\('text\/plain'\)/);
  assert.ok(!/getData\('text\/html'\)|getData\("text\/html"\)|text\/html|\.files\b/.test(frame));
});

// ---------------------------------------------------------------- undo: one step per pause

test('typing in place is one undo step per pause, and a move or a format change is its own step', () => {
  let t = 0;
  const hist = createHistory({ idle: 800, now: () => t });
  const key = 'tttttt:type:body';
  const docs = ['d0'];
  const typeLetter = (n) => { hist.record(docs.at(-1), key); docs.push(`d${docs.length}`); t += 120; return n; };
  ['H', 'e', 'l', 'l', 'o'].forEach(typeLetter); // one burst
  t += 2000; // a pause
  ['w', 'o', 'r', 'l', 'd'].forEach(typeLetter); // another
  assert.equal(hist.undo(docs.at(-1)), 'd5', 'the first undo goes back to before the second burst');
  assert.equal(hist.undo('d5'), 'd0', 'the second goes back to before the first');
  assert.equal(hist.undo('d0'), null);
  // A different thing in between (a move has no key) ends the burst.
  const h2 = createHistory({ idle: 800, now: () => t });
  h2.record('a', key); t += 100; h2.record('b', key); t += 100; h2.record('c'); t += 100; h2.record('d', key);
  assert.equal(h2.undo('e'), 'd'); assert.equal(h2.undo('d'), 'c'); assert.equal(h2.undo('c'), 'a');
  h2.breakRun();
});

// ---------------------------------------------------------------- the protocol stays tight

test('the frame protocol: the token, the origin and source checks, the key list and the held-key guard are all still there, and the new messages are the only additions', () => {
  const edit = read('js/site/edit.js');
  const ed = read('js/website/editor.js');
  assert.match(edit, /function post\(msg\) \{ msg\.t = token;/);
  assert.match(edit, /e\.source !== editor \|\| \(editorOrigin !== '\*' && e\.origin !== editorOrigin\)/);
  assert.match(ed, /e\.source !== frame\.contentWindow \|\| e\.origin !== 'null'/);
  assert.ok(ed.indexOf('m.t !== token') < ed.indexOf("m.type === 'edit'"), 'the token comes before any of the new messages');
  assert.match(ed, /const KEY_NAMES = new Set\(\['Tab', 'Escape', 'Delete', 'Backspace', 'ArrowUp', 'ArrowDown', 'Enter', 'F6', 'F2', '\/', 'd', 'D', 'z', 'Z', 'y', 'Y', 'k', 'K'\]\)/);
  assert.match(edit, /e\.repeat && \(e\.key === 'Delete'/);
  // Every message type the frame can send, and the editor's answer to each one.
  const sent = [...edit.matchAll(/post\(\{ type: '([a-z]+)'/g)].map((m) => m[1]);
  assert.deepEqual([...new Set(sent)].sort(), ['edit', 'key', 'ptr', 'ready', 'rects', 'select', 'text']);
  for (const type of ['ready', 'select', 'rects', 'key', 'edit', 'text', 'ptr']) assert.match(ed, new RegExp(`m\\.type === '${type}'`), type);
  // The editor to the frame: everything the frame acts on is a type it checks and a string or number it checks.
  for (const type of ['html', 'select', 'edit', 'format', 'drag', 'scroll']) assert.match(edit, new RegExp(`m\\.type === '${type}'`), type);
  assert.match(edit, /\['bold', 'italic', 'ul', 'ol', 'link', 'unlink', 'focus'\]\.indexOf\(m\.cmd\) >= 0/);
  // Typing never sends HTML, and the editor reads no HTML from the frame.
  const typing = edit.slice(edit.indexOf('function lines()'), edit.indexOf('function ancestorLink'));
  assert.ok(!/innerHTML|outerHTML|insertAdjacentHTML/.test(typing));
  assert.equal((edit.match(/innerHTML/g) || []).length, 1, 'the one place markup is set is still the page the editor draws');
  assert.ok(!/innerHTML|outerHTML|insertAdjacentHTML|document\.write|\beval\(|new Function/.test(read('js/website/text-msg.js') + read('js/website/drag.js') + read('js/site/edit-rich.js')));
  // Keys while typing: nothing is forwarded except the few that leave or undo (so Delete and Backspace can't remove the block).
  const typingKeys = edit.slice(edit.indexOf('if (e.isComposing)'), edit.indexOf('var ok = e.key'));
  const forwarded = [...typingKeys.matchAll(/post\(\{ type: 'key', key: ([^,]+)/g)].map((m) => m[1]);
  assert.deepEqual(forwarded, ["'k'", 'k', "'Tab'", 'k'], 'Ctrl+K, undo and redo, Tab, and F6 or Ctrl+/ only');
  assert.match(ed, /S\.editing && fromFrame && \(name === 'Delete' \|\| name === 'Backspace' \|\| name === 'Enter' \|\| name === 'Escape'\)\) return true/, 'and if one arrives anyway the editor ignores it');
  assert.match(ed, /function remove\(\) \{\n    const a = at\(\);\n    if \(!a \|\| S\.editing/);
});

test('the canvas’s own security headers are unchanged: the sandbox, the script source and the stylesheet source', () => {
  const src = read('../server/site/preview.js').replace(/^\/\/.*$/gm, '');
  assert.match(src, /const CSP_EDIT = `default-src 'none'; script-src 'self'; \$\{BASE\}; sandbox allow-scripts`;/);
  assert.match(src, /const BASE = "style-src 'self'; img-src 'self'; font-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'";/);
  assert.match(read('js/website/editor.js'), /sandbox="allow-scripts"/);
});

// ---------------------------------------------------------------- review fixes: what the editor takes, and nothing split in two

const lone = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/;
const allText = (value) => value.flatMap((n) => (n.runs ? n.runs : n.items.flat())).map((r) => r.t).join('');

test('words are taken only for the field the frame said it is typing in (S-L1)', () => {
  const ed = read('js/website/editor.js');
  const on = { id: 'tttttt', field: 'body' };
  assert.equal(isTypingIn(on, { id: 'tttttt', field: 'body' }), true);
  for (const c of [{ id: 'hhhhh1', field: 'text' }, { id: 'tttttt', field: 'other' }, { id: 'tttt02', field: 'body' }, null, undefined]) assert.equal(isTypingIn(on, c), false, JSON.stringify(c));
  assert.equal(isTypingIn(null, { id: 'tttttt', field: 'body' }), false, 'nobody is typing: no words are taken');
  // Wiring: set when the frame says it started (or moved), cleared only when it says it stopped, checked first in onFrameText.
  const start = ed.slice(ed.indexOf('function onFrameEdit'), ed.indexOf('function onFrameText'));
  assert.match(start, /if \(!c\.on\) \{\n      S\.typingIn = null;/, 'cleared when the frame says it stopped');
  assert.match(start, /S\.typingIn = \{ id: c\.id, field: c\.field \};/, 'set from what the frame reports it is typing in');
  assert.ok(start.indexOf('S.typingIn = null') < start.indexOf('if (!S.editing) return;'), 'cleared even when the editor had already stopped (Done sends the last words, then this)');
  const text = ed.slice(ed.indexOf('function onFrameText'), ed.indexOf('// The formatting bar mirrors'));
  assert.match(text, /^function onFrameText\(c\) \{\n    if \(!isTypingIn\(S\.typingIn, c\)\) return;/, 'the very first thing it does');
  const end = ed.slice(ed.indexOf('function endEditing'), ed.indexOf('const finishedWords'));
  assert.ok(!/typingIn/.test(end), 'finishing does not clear it: the frame’s last words still arrive after Done');
});

test('a length cut never leaves half a character (S-L2)', () => {
  const d = doc();
  const ok = (s, field = 'body', id = 'tttttt') => cleanTextMessage({ ...msg(), id, field, lines: [{ k: 'p', s, m: [] }] }, lookup(d));
  // 20,000 is the most one line can carry: an emoji across that boundary is left out whole, not cut into a lone half.
  const edge = ok(`${'x'.repeat(19999)}😀`);
  assert.ok(!lone.test(allText(edge.value)), 'no lone surrogate at the line limit');
  assert.equal(allText(edge.value), 'x'.repeat(19999));
  const fits = ok(`${'x'.repeat(19998)}😀`);
  assert.equal(allText(fits.value), `${'x'.repeat(19998)}😀`, 'an emoji that fits stays');
  // The run limit, in the shared cleaner (the server runs it too).
  const run = cleanRich([{ k: 'p', runs: [{ t: `${'y'.repeat(LIMITS.runText - 1)}😀` }] }]);
  assert.ok(!lone.test(run[0].runs[0].t));
  assert.equal(run[0].runs[0].t.length, LIMITS.runText - 1);
  assert.equal(cleanText(`${'h'.repeat(119)}😀`, 120), 'h'.repeat(119), 'a heading cut at its limit');
  assert.equal(cleanText(`${'h'.repeat(118)}😀`, 120), `${'h'.repeat(118)}😀`);
  const head = ok(`${'h'.repeat(119)}😀`, 'text', 'hhhhh1');
  assert.ok(!lone.test(head.value));
});

test('a long paragraph typed in place is several runs, so nothing is cut on the next redraw (S-I1)', () => {
  const d = doc();
  const words = Array.from({ length: 700 }, (_, i) => `word${i}`).join(' '); // about 4,700 characters
  const r = cleanTextMessage({ ...msg(), lines: [{ k: 'p', s: words, m: [] }] }, lookup(d));
  const runs = r.value[0].runs;
  assert.ok(runs.length >= 3 && runs.every((x) => x.t.length <= LIMITS.runText), 'split at the run limit');
  assert.equal(allText(r.value), words, 'every character is still there');
  // Through the same path a real edit takes, and a save's own cleaning: still every character.
  const set = ops.setProp(d, 'tttttt', 'body', r.value).doc;
  assert.equal(allText(cleanDoc(set).doc.sections[0].blocks[1].props.body), words);
  // Marks still land on the right characters across a split, and an emoji on the boundary stays whole.
  const marked = runsFrom(`${'a'.repeat(1999)}😀${'b'.repeat(10)}`, [[0, 5, 1]]);
  assert.equal(marked.map((x) => x.t).join(''), `${'a'.repeat(1999)}😀${'b'.repeat(10)}`);
  assert.ok(marked.every((x) => x.t.length <= LIMITS.runText && !lone.test(x.t)));
  assert.deepEqual([marked[0].b, marked[0].t.length], [true, 5]);
  assert.equal(marked.some((x, i) => i > 0 && x.b), false);
  assert.equal(runsFrom('short', []).length, 1, 'a short paragraph is one run');
});

test('the review fixes in the markup and styles: toolbar routes, the link box, the refused line, the plus pill (M1 to M4, L1, L2, art 4 to 9)', () => {
  const css = read('css/app.css');
  const shell = read('js/website/shell.js');
  const ed = read('js/website/editor.js');
  // M1: a block's toolbar has Move up and Move down, and the hint names them.
  const bar = blockBar(false).toString();
  assert.match(bar, /data-act="up"[^>]*aria-label="Move this block up"/);
  assert.match(bar, /data-act="down"[^>]*aria-label="Move this block down"/);
  assert.match(bar, /use the Move up and Move down buttons, or press Alt/);
  assert.match(ed, /use the Move up and Move down buttons, or press Alt and the up or down arrow/);
  // M3: a visible label, an error that names the fix, aria-invalid set and cleared.
  const link = linkBar('').toString();
  assert.match(link, /<span class="se-linkl">Web address<\/span>/);
  assert.ok(!/sr-only">Web address/.test(link));
  assert.match(link, /That link won’t work\. Use a page on this site, like \/kids, or a full web address starting with https:\/\/\. Email and phone links work too\./);
  assert.match(LINK_ERR, /^That link won’t work\. Use a page on this site, like \/kids/);
  assert.match(ed, /input\?\.setAttribute\('aria-invalid', 'true'\)/);
  assert.match(ed, /e\.target\.removeAttribute\('aria-invalid'\)/);
  assert.match(css, /\.se-linkf input\[aria-invalid="true"\] \{ border-color: var\(--bad\); \}/);
  // M4: F6 is announced and listed.
  assert.match(ed, /F6 reaches the formatting buttons\. Escape finishes\./);
  assert.match(shortcutsBody().toString(), /F6 \(while typing\)/);
  // M2, art 3: a refused line keeps a fixed strong red and the white halo; art 4: end caps, none on a refused line.
  assert.match(css, /\.se-dropline\.no \{ background: repeating-linear-gradient\(90deg, #b3342a 0 8px, transparent 8px 14px\); box-shadow: 0 0 0 2px color-mix\(in srgb, #fff 75%, transparent\); \}/);
  assert.match(css, /\.se-dropline::before, \.se-dropline::after \{[^}]*top: -3\.5px;[^}]*width: 10px;[^}]*height: 10px;[^}]*background: inherit; box-shadow: inherit;/);
  assert.match(css, /\.se-dropline\.no::before, \.se-dropline\.no::after \{ display: none; \}/);
  // L1, L2.
  assert.match(css, /@media \(pointer: coarse\), \(max-width: 1099px\) \{\n  \.se-plusw\[data-kind="block"\] \.se-plus \{ width: 44px;/);
  assert.match(css, /\.se-fb\[aria-pressed="true"\] \{[^}]*box-shadow: inset 0 0 0 2px var\(--accent-text\);/);
  // Art 5: Done keeps its word on a bar stood on end. Art 9: the section "+" is a pill with words, the block's is not.
  assert.ok(!/\.se-fbar\.vert \.se-fb:not\(\.sq\) span \{ position: absolute/.test(css), 'the Done word is no longer hidden');
  assert.match(css, /\.se-fbar\.vert \.se-fb:not\(\.sq\) \{ flex-direction: column;[^}]*font-size: 0\.6875rem;/);
  assert.match(ed, /<span class="se-plus-w">Add section<\/span>/);
  assert.match(css, /\.se-plusw\[data-kind="section"\] \.se-plus-w \{ display: inline; \}/);
  assert.match(css, /\.se-plus-w \{ display: none;/);
  // L3: nothing says a thing twice (a toast is a live region too).
  assert.ok(!/toast\('Select the words/.test(ed) && !/toast\(t\.why/.test(ed) && !/toast\('A link that isn’t allowed/.test(ed));
  // L5 and L6, art 11 and 8.
  assert.match(ed, /autoScroll\(py, fr\.height, 72, reducedMotion\(\) \? 8 : 24\)/);
  assert.match(ed, /sy - ghost\.offsetHeight - 14, b\.b - ghost\.offsetHeight - 8/);
  assert.match(ed, /This \$\{c\.kind === 'section' \? 'section' : 'column'\} is full \(\$\{LIMITS\.blocksPerSection\} blocks\)\./);
  // The frame's own style: no name pill on what is being carried, and a selection tint that follows the words' colour.
  const fcss = read('site/edit.css');
  assert.match(fcss, /body\.editing \.is-dragging::before \{ display: none; \}/);
  assert.match(fcss, /\[data-typing\]::selection[^{]*\{ background: color-mix\(in srgb, currentColor 30%, transparent\); \}/);
  assert.ok(shell.includes("'F6 (while typing)'"));
});

test('the canvas script: the toolbar leaves the keyboard on the bar, the words are a text box while typing, the keyboard comes back to the block (H1 to H3, S-I2)', () => {
  const edit = read('js/site/edit.js');
  // H1: only Done, Esc, a closed link box and the keys inside the words take the keyboard back.
  assert.match(edit, /function restore\(focus\) \{\n    if \(!editing\) return;\n    if \(focus\) editing\.el\.focus/);
  assert.match(edit, /restore\(viaKey === true \|\| cmd === 'focus' \|\| cmd === 'link' \|\| cmd === 'unlink'\);/);
  assert.ok(!/restore\(\);/.test(edit), 'no formatting button refocuses the page');
  // H2: role, name and multiline while typing; gone after.
  const start = edit.slice(edit.indexOf('function startEdit'), edit.indexOf('function endEdit'));
  assert.match(start, /setAttribute\('role', 'textbox'\)/);
  for (const name of ['Text, press Escape to finish', 'Button label', 'Heading text']) assert.ok(start.includes(`'${name}'`), name);
  assert.match(start, /if \(isRich\) el\.setAttribute\('aria-multiline', 'true'\)/);
  const end = edit.slice(edit.indexOf('function endEdit'), edit.indexOf('// Only plain typing'));
  for (const a of ['role', 'aria-label', 'aria-multiline']) assert.ok(end.includes(`removeAttribute('${a}')`), a);
  // H3: a redraw after typing puts the keyboard on the selected block (and the focus guard lets it stay).
  const paint = edit.slice(edit.indexOf('function paint'), edit.indexOf('// ---------------------------------------------------------------- typing in place'));
  assert.match(paint, /if \(editing\) endEdit\(false\);/, 'S-I2: a redraw in the middle of typing sends the words and “stopped typing” first');
  assert.ok(!/endEdit\(true\)/.test(edit));
  assert.match(paint, /el\.setAttribute\('tabindex', '-1'\);[\s\S]*el\.focus\(\{ preventScroll: true \}\)/);
  assert.match(edit, /if \(e\.target === keep\) return;/);
});
