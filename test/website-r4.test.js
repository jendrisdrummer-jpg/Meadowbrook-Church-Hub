// Website rework R4: the Spacer and Icon blocks (cleaning and drawing), the frame's rectangle message (strict checks on
// the editor's side, and where a toolbar may sit), the Blocks drawer, the Sections gallery's thumbnails, and what the
// Page settings drawer sends. Pure functions are tested without a browser; the server tests use their own database.
// Fixed names only: nothing depends on today's date.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { openDb } from '../server/db.js';
import { createApp } from '../server/index.js';
import { startSession } from '../server/auth.js';
import { BLOCKS, FIELDS, cleanDoc, SECTION_TEMPLATES } from '../public/js/site/registry.js';
import { SITE_ICONS, ICON_NAMES, iconSvg } from '../public/js/site/icons.js';
import { renderPage } from '../public/js/site/render.js';
import * as ops from '../public/js/site/ops.js';
import { cleanRects, placeBar, placeGutter, mostlyHidden } from '../public/js/website/rects.js';

const read = (p) => fs.readFileSync(new URL(`../public/${p}`, import.meta.url), 'utf8');
const sec = (blocks) => ({ v: 1, sections: [{ variant: 'stack', scheme: 'light', blocks }] });

// ---------------------------------------------------------------- Spacer and Icon

test('the Spacer and Icon blocks are in the Basics group, with plain names for every field and choice', () => {
  assert.equal(BLOCKS.spacer.group, 'basic');
  assert.equal(BLOCKS.icon.group, 'basic');
  assert.deepEqual(BLOCKS.spacer.styles.size.values, ['s', 'm', 'l'], 'Spacer is small, medium or large and nothing else');
  assert.deepEqual(Object.keys(BLOCKS.spacer.props), [], 'a spacer holds nothing');
  assert.equal(FIELDS.icon.name.label, 'Symbol');
  for (const n of ICON_NAMES) assert.ok(FIELDS.icon.name.values[n], `${n} has a name in the list`);
});

test('Spacer: only its three sizes survive cleaning; it draws as hidden empty space', () => {
  const d = cleanDoc(sec([{ type: 'spacer', props: { evil: '<b>x</b>' }, style: { size: 'xl' } }, { type: 'spacer', style: { size: 'l' } }])).doc;
  const [a, b] = d.sections[0].blocks;
  assert.deepEqual(a.props, {}, 'unknown props are dropped');
  assert.deepEqual(a.style, {}, 'a size that isn’t offered is dropped');
  assert.equal(b.style.size, 'l');
  const html = renderPage(d).html;
  assert.match(html, /<div class="b b-spacer sz-m" aria-hidden="true"><\/div>/, 'an unknown size draws as medium');
  assert.match(html, /<div class="b b-spacer sz-l" aria-hidden="true"><\/div>/);
  assert.ok(!/b-spacer[^>]*tabindex/.test(html), 'nothing to focus');
});

test('Icon: only names on the fixed list are kept; nothing from the document becomes markup', () => {
  const hostile = ['<script>alert(1)</script>', '"><svg onload=alert(1)>', 'javascript:alert(1)', 'https://evil.example/x.svg', 'M0 0h24', '__proto__', 'constructor', 'toString', '', null, 7, {}, ['heart']];
  for (const name of hostile) {
    const d = cleanDoc(sec([{ type: 'icon', props: { name, caption: 'Hi' } }])).doc;
    assert.equal(d.sections[0].blocks[0].props.name, 'heart', `“${String(name)}” falls back to the default`);
    const html = renderPage(d).html;
    assert.equal((html.match(/<svg/g) || []).length, 1, 'one symbol, ours');
    assert.ok(!/onload|<script|evil\.example/.test(html));
  }
  // The renderer checks again, in case something that skipped cleanDoc reaches it.
  const raw = { v: 1, sections: [{ id: 'aaaaaa', blocks: [{ id: 'bbbbbb', type: 'icon', props: { name: '<img src=x onerror=alert(1)>', caption: '<b>x</b>' }, style: { size: 'huge' } }] }] };
  const out = renderPage(raw).html;
  assert.ok(!/<img|<b>/.test(out), 'an unknown symbol draws nothing and a caption is only text');
  assert.equal(iconSvg('nope'), '');
  assert.equal(iconSvg('constructor'), '');
  assert.equal(iconSvg(undefined), '');
});

test('Icon: the caption is plain text, cut to its limit; the symbol is hidden from screen readers either way', () => {
  const d = cleanDoc(sec([{ type: 'icon', props: { name: 'heart', caption: `<i>${'x'.repeat(100)}</i>\n‮` }, style: { size: 's', align: 'center' } }, { type: 'icon', props: { name: 'book' }, style: {} }])).doc;
  const [a, b] = d.sections[0].blocks;
  assert.equal(a.props.caption.length, 60);
  assert.ok(!/[‮\n]/.test(a.props.caption));
  const html = renderPage(d).html;
  assert.match(html, /&lt;i&gt;/, 'the caption is escaped');
  assert.equal((html.match(/aria-hidden="true" focusable="false"/g) || []).length, 2, 'both symbols are decoration');
  assert.equal((html.match(/icon-cap/g) || []).length, 1, 'no caption, no caption line');
  assert.match(html, /al-center/);
  assert.equal(b.props.caption, '');
});

test('the fixed icon list is plain data: every entry is a few drawing paths, with no script, no links and no styles', () => {
  assert.equal(ICON_NAMES.length, 24, 'the docs say 24');
  for (const [name, i] of Object.entries(SITE_ICONS)) {
    assert.match(name, /^[a-z]+$/);
    assert.ok(i.label && i.label.length < 24, name);
    assert.ok(/^(<(path|circle|rect)\b[^<>]*\/>)+$/.test(i.d), `${name} is only path, circle and rect elements`);
    assert.ok(!/script|href|style|on\w+=|javascript|data:/i.test(i.d), name);
  }
  const svg = iconSvg('heart');
  assert.match(svg, /^<svg class="site-ic" viewBox="0 0 24 24"/);
  assert.ok(!/href|xlink/.test(svg));
});

test('the Spacer and Icon go through the editor’s operations and keep the document valid', () => {
  let d = ops.addSection({ v: 1, sections: [] }, 0, 'heading-text').doc;
  const sid = d.sections[0].id;
  const s = ops.addBlock(d, sid, 'spacer', { index: 1 });
  const i = ops.addBlock(s.doc, sid, 'icon', { index: 0 });
  d = i.doc;
  assert.deepEqual(d.sections[0].blocks.map((b) => b.type), ['icon', 'heading', 'spacer', 'text']);
  assert.deepEqual(cleanDoc(d).doc, d, 'cleanDoc changes nothing about what the editor made');
  d = ops.setProp(d, i.id, 'name', 'cross').doc;
  d = ops.setStyle(d, s.id, 'size', 'l').doc;
  assert.equal(ops.locate(d, i.id).block.props.name, 'cross');
  assert.throws(() => ops.setStyle(d, s.id, 'size', 'xl'), ops.OpError);
  assert.equal(ops.describe(d, s.id), 'Spacer');
  // inside a column, too
  const c = ops.addBlock(d, sid, 'columns');
  const inCol = ops.addBlock(c.doc, c.id, 'icon', { col: 1 });
  assert.equal(ops.locate(inCol.doc, inCol.id).col, 1);
});

test('the site stylesheet gives Spacer and Icon their sizes, and the symbol a modest size', () => {
  const css = read('site/site.css');
  assert.match(css, /\.b-spacer \{ align-self: stretch; \}/, 'full width, so a centred section still has something to select');
  assert.match(css, /\.b-spacer\.sz-s \{ height: 12px; \}/);
  assert.match(css, /\.b-icon \.site-ic \{[^}]*width: 40px/);
  assert.match(css, /\.b-icon\.sz-l \.site-ic \{ width: 56px/);
});

// ---------------------------------------------------------------- the frame's rectangle message

const ids = new Set(['abc123', 'def456']);
const exists = (id) => ids.has(id);
const good = { type: 'rects', view: { w: 1216, h: 700 }, items: [{ id: 'abc123', x: 0, y: 120.4, w: 1216, h: 340.6 }] };

test('rectangles: numbers for an id on the page are accepted and rounded', () => {
  const r = cleanRects(good, exists);
  assert.deepEqual(r, { view: { w: 1216, h: 700 }, items: [{ id: 'abc123', x: 0, y: 120, w: 1216, h: 341 }] });
  assert.deepEqual(cleanRects({ view: { w: 10, h: 10 }, items: [] }, exists), { view: { w: 10, h: 10 }, items: [] }, 'nothing selected is a fine thing to say');
});

test('rectangles: anything that is not a finite number is refused, and an id that is not on the page is dropped', () => {
  const bad = [NaN, Infinity, -Infinity, '12', '1e3', null, undefined, true, {}, [], [1], () => 1, 10n];
  for (const v of bad) {
    for (const key of ['x', 'y', 'w', 'h']) {
      const m = { view: good.view, items: [{ ...good.items[0], [key]: v }] };
      if (typeof v === 'bigint') continue; // JSON can't carry one; structured clone could, and it isn't a number
      assert.deepEqual(cleanRects(m, exists).items, [], `${key}=${String(v)} drops the item`);
    }
    if (typeof v !== 'bigint') assert.equal(cleanRects({ view: { w: v, h: 5 }, items: [] }, exists), null, 'a bad view refuses the whole message');
  }
  assert.deepEqual(cleanRects({ view: good.view, items: [{ ...good.items[0], id: 'zzzzzz' }] }, exists).items, [], 'not on this page');
  assert.deepEqual(cleanRects({ view: good.view, items: [{ ...good.items[0], id: 'constructor' }] }, exists).items, [], 'a word that looks like an id still has to be on the page');
  for (const id of ['__proto__', '<img>', 'ABC123', 'abc 123', 'a', 'abc123abc123abc', 5, null, ['abc123'], { toString: () => 'abc123' }]) {
    assert.deepEqual(cleanRects({ view: good.view, items: [{ ...good.items[0], id }] }, () => true).items, [], `id ${JSON.stringify(id)}`);
  }
  for (const m of [null, undefined, 'x', 5, [], {}, { view: good.view }, { items: [] }, { view: 'x', items: [] }, { view: good.view, items: 'x' }, { view: good.view, items: { length: 1 } }]) assert.equal(cleanRects(m, exists), null);
});

test('rectangles: numbers are clamped, repeats and extras are ignored, and nothing else is carried through', () => {
  const m = { view: { w: 1e9, h: -5 }, items: [
    { id: 'abc123', x: -1e12, y: 1e12, w: 1e12, h: -3, html: '<script>', label: 'x' },
    { id: 'abc123', x: 1, y: 1, w: 1, h: 1 },
    { id: 'def456', x: 5, y: 6, w: 7, h: 8 }, { id: 'def456', x: 5, y: 6, w: 7, h: 8 }, { id: 'abc123', x: 1, y: 1, w: 1, h: 1 }, { id: 'abc123', x: 1, y: 1, w: 1, h: 1 },
  ], html: '<img src=x onerror=alert(1)>' };
  const r = cleanRects(m, exists);
  assert.deepEqual(r.view, { w: 20000, h: 0 });
  assert.deepEqual(r.items[0], { id: 'abc123', x: -100000, y: 100000, w: 100000, h: 0 });
  assert.equal(r.items.length, 2, 'one of each id');
  assert.deepEqual(Object.keys(r.items[0]).sort(), ['h', 'id', 'w', 'x', 'y'], 'only the five fields come out');
  assert.deepEqual(Object.keys(r).sort(), ['items', 'view']);
  const many = { view: good.view, items: Array.from({ length: 500 }, (_, i) => ({ id: `a${String(i).padStart(5, '0')}`, x: 0, y: 0, w: 1, h: 1 })) };
  assert.ok(cleanRects(many, () => true).items.length <= 4, 'a long list is cut');
});

test('toolbars: wherever the page is, a toolbar is placed inside the visible canvas (or hidden when the item is out of sight)', () => {
  const bounds = { l: 0, t: 0, r: 1216, b: 700 };
  const size = { w: 300, h: 44 };
  let n = 0;
  for (const kind of ['section', 'block']) {
    for (let y = -2000; y <= 2000; y += 37) {
      for (const [x, w, h] of [[0, 1216, 500], [0, 1216, 30], [500, 120, 40], [1100, 116, 900], [-50, 200, 300], [1200, 400, 60], [10, 10, 10]]) {
        const rect = { x, y, w, h };
        const p = placeBar(rect, size, bounds, kind);
        if (!p) { assert.ok(y + h <= 0 || y >= 700 || x + w <= 0 || x >= 1216 || (kind === 'block' && mostlyHidden(rect, bounds)), 'only hidden when the item is not on screen'); continue; }
        n++;
        assert.ok(p.left >= 8 && p.left + size.w <= 1216 - 8, `${kind} left ${p.left}`);
        assert.ok(p.top >= 8 && p.top + size.h <= 700 - 8, `${kind} top ${p.top} for y=${y}`);
        assert.ok(['on', 'inside', 'above', 'below'].includes(p.side));
        const g = placeGutter(rect, { w: 46, h: 140 }, bounds);
        if (g) { assert.ok(g.left >= 8 && g.left + 46 <= 1208 && g.top >= 8 && g.top + 140 <= 692, `gutter ${JSON.stringify(g)}`); }
      }
    }
  }
  assert.ok(n > 300, `the sweep did place things (${n})`);
});

test('toolbars: a section’s sits on its top edge, flips inside at the top of the page; a block’s sits above, then below', () => {
  const bounds = { l: 0, t: 0, r: 1216, b: 700 };
  const size = { w: 280, h: 44 };
  assert.deepEqual(placeBar({ x: 0, y: 200, w: 1216, h: 300 }, size, bounds, 'section'), { left: 468, top: 178, side: 'on' });
  assert.equal(placeBar({ x: 0, y: 0, w: 1216, h: 300 }, size, bounds, 'section').side, 'inside', 'the first section has no room above');
  assert.equal(placeBar({ x: 0, y: -100, w: 1216, h: 300 }, size, bounds, 'section').top, 8, 'a section scrolled partly away keeps its toolbar in view');
  assert.equal(placeBar({ x: 100, y: 300, w: 300, h: 60 }, size, bounds, 'block').side, 'above');
  assert.equal(placeBar({ x: 100, y: 20, w: 300, h: 60 }, size, bounds, 'block').side, 'below');
  // an open drawer on the left moves the edge
  const withDrawer = { ...bounds, l: 340 };
  assert.ok(placeBar({ x: 200, y: 300, w: 300, h: 60 }, size, withDrawer, 'block').left >= 348);
  assert.equal(placeBar({ x: 0, y: 300, w: 300, h: 60 }, size, { l: 0, t: 0, r: 0, b: 0 }, 'block'), null, 'no room at all, nothing drawn');
});

test('the frame’s rectangle message: numbers only, token on it, and the editor treats it as untrusted', () => {
  const edit = read('js/site/edit.js');
  const ed = read('js/website/editor.js');
  assert.match(edit, /type: 'rects'/);
  assert.match(edit, /post\(\{ type: 'rects'/, 'it goes out through post(), which adds the one-use token');
  assert.match(edit, /function post\(msg\) \{ msg\.t = token;/);
  const report = edit.slice(edit.indexOf('function report()'), edit.indexOf('function queue()'));
  assert.ok(!/innerHTML|outerHTML|textContent|innerText|dataset\.label|getAttribute/.test(report), 'no text or markup is read into it');
  assert.match(report, /getBoundingClientRect\(\)/);
  assert.match(edit, /requestAnimationFrame\(report\)/, 'at most once a frame');
  // The editor: token first, then the strict checks, then only ids on the page.
  const at = ed.indexOf("m.type === 'rects'");
  assert.ok(at > ed.indexOf('m.t !== token'), 'the token check comes first');
  assert.match(ed, /cleanRects\(m, \(id\) => Boolean\(ops\.locate\(S\.doc, id\)\), MAX_ALL\)/);
  assert.match(ed, /e\.source !== frame\.contentWindow \|\| e\.origin !== 'null'/);
  assert.ok(!/\.innerHTML|insertAdjacentHTML|outerHTML|document\.write|\beval\(|new Function/.test(read('js/website/rects.js')));
  for (const f of ['js/website/gallery.js', 'js/website/settings.js', 'js/site/icons.js']) assert.ok(!/\.innerHTML|insertAdjacentHTML|outerHTML|document\.write|\beval\(|new Function/.test(read(f)), f);
  // The R3 protections are all still there.
  for (const kept of ['KEY_NAMES.has(m.key)', "if (m.t !== token) return;", 'const token = crypto.randomUUID()']) assert.ok(ed.includes(kept), kept);
  assert.match(edit, /e\.repeat && \(e\.key === 'Delete'/);
});

// ---------------------------------------------------------------- the Blocks drawer

test('the Blocks drawer: Spacer and Icon are tiles; a block that can’t go in is dimmed with its reason, not hidden', async () => {
  const { blockTiles, blocksDrawer, RAIL } = await import('../public/js/website/shell.js');
  const all = blockTiles('', () => '').toString();
  for (const label of ['Heading', 'Text', 'Picture', 'Button', 'Spacer', 'Icon', 'Divider', 'Columns']) assert.match(all, new RegExp(`<span>${label}</span>`));
  assert.equal((all.match(/class="se-tile /g) || []).length, Object.keys(BLOCKS).length, 'every block has a tile');
  assert.match(all, /Basics/);
  assert.match(all, /Extras/);
  assert.ok(!/aria-disabled/.test(all));
  const dim = blockTiles('', (t) => (t === 'columns' ? 'Columns can’t go inside columns.' : '')).toString();
  assert.match(dim, /data-type="columns"[^>]*aria-disabled="true"[^>]*aria-describedby="se-bt-columns"/);
  assert.match(dim, /id="se-bt-columns">Columns can’t go inside columns\./);
  assert.equal((dim.match(/aria-disabled/g) || []).length, 1);
  const found = blockTiles('space', () => '').toString();
  assert.match(found, /Spacer/);
  assert.ok(!/Heading/.test(found));
  assert.match(blockTiles('zzz', () => '').toString(), /No block called that/);
  assert.match(blocksDrawer().toString(), /data-heading tabindex="-1">Blocks</);
  assert.deepEqual(RAIL.page.map((b) => b.key), ['blocks', 'sections', 'pages', 'edit', 'settings']);
});

// ---------------------------------------------------------------- the Sections gallery

test('the gallery: today’s sections in their groups, searchable, each drawn in a frame that cannot run anything', async () => {
  const { galleryItems, thumbDoc } = await import('../public/js/website/gallery.js');
  assert.equal(galleryItems().length, Object.keys(SECTION_TEMPLATES).length);
  for (const cat of ['Start here', 'About', 'Next steps', 'Basics']) assert.ok(galleryItems(cat).length >= 1, cat);
  assert.deepEqual(galleryItems('All', 'picture').map((i) => i.id), ['text-picture']);
  assert.deepEqual(galleryItems('Basics', 'invitation'), []);
  assert.equal(galleryItems('constructor').length, 0);
  for (const id of Object.keys(SECTION_TEMPLATES)) {
    const doc = thumbDoc(id);
    assert.match(doc, /<link rel="stylesheet" href="\/site\/site\.css">/, 'drawn in the site’s own look');
    assert.ok(!/<script|onerror|onload/i.test(doc), id);
    assert.ok(doc.includes('<section class="sec'), id);
    assert.ok(!/data-sid|data-bid/.test(doc), 'the plain page, with no editor handles');
  }
  assert.equal(thumbDoc('__proto__'), '');
  const src = read('js/website/gallery.js');
  assert.match(src, /sandbox=""/, 'the pictures are frames with every permission off');
  assert.match(src, /inert tabindex="-1"/);
  assert.match(src, /aria-hidden="true"/);
});

// ---------------------------------------------------------------- Page settings

test('Page settings: the address is checked as you type, and only what changed is sent', async () => {
  const { addressProblem, settingsPlan } = await import('../public/js/website/settings.js');
  const pages = [{ id: 1, slug: '', title: 'Home', nav: {} }, { id: 2, slug: 'kids', title: 'Kids', nav: { label: '' } }, { id: 3, slug: 'old', title: 'Old', deleted: 1 }, { id: 4, slug: 'give', title: 'Give', nav: {} }];
  const kids = pages[1];
  assert.equal(addressProblem('kids', pages, kids), '');
  assert.equal(addressProblem('  /Kids-Club/ ', pages, kids), '', 'case and slashes are tidied, as the server does');
  assert.match(addressProblem('give', pages, kids), /Another page already uses/);
  assert.match(addressProblem('old', pages, kids), /deleted page/);
  assert.match(addressProblem('api', pages, kids), /reserved/);
  assert.match(addressProblem('site-preview/x', pages, kids), /reserved/);
  assert.match(addressProblem('Has Spaces', pages, kids), /lower-case letters/);
  assert.match(addressProblem('', pages, kids), /Only the home page/);
  assert.equal(addressProblem('', pages, pages[0]), '', 'the home page keeps the front address');

  const items = [{ type: 'page', id: 4 }, { type: 'folder', key: 'abc', label: 'About', children: [] }];
  const base = { page: kids, pages, items };
  const same = { title: 'Kids', slug: 'kids', label: '', inMenu: false, folder: '' };
  assert.deepEqual(settingsPlan(base, same), { patch: null, menu: null }, 'nothing changed, nothing sent');
  assert.deepEqual(settingsPlan(base, { ...same, title: ' Kids and teens ' }).patch, { title: 'Kids and teens' });
  assert.deepEqual(settingsPlan(base, { ...same, slug: 'kids-club', label: 'Kids' }).patch, { slug: 'kids-club', nav: { label: 'Kids' } });
  assert.match(settingsPlan(base, { ...same, title: '   ' }).error, /needs a title/);
  assert.match(settingsPlan(base, { ...same, slug: 'give' }).error, /Another page/);
  // the menu: in at the top, in a folder, out again
  assert.deepEqual(settingsPlan(base, { ...same, inMenu: true }).menu, [...items, { type: 'page', id: 2 }]);
  const inFolder = settingsPlan(base, { ...same, inMenu: true, folder: 'abc' }).menu;
  assert.deepEqual(inFolder[1].children, [2]);
  assert.equal(inFolder.length, 2);
  const now = { ...base, items: inFolder };
  assert.deepEqual(settingsPlan(now, { ...same, inMenu: true, folder: 'abc' }), { patch: null, menu: null });
  assert.deepEqual(settingsPlan(now, { ...same, inMenu: false }).menu[1].children, []);
  assert.deepEqual(settingsPlan(now, { ...same, inMenu: true, folder: '' }).menu.map((i) => i.type === 'page' ? i.id : i.key), [4, 'abc', 2], 'moved out of the folder to the top level');
  assert.match(settingsPlan(base, { ...same, inMenu: true, folder: 'nope' }).error, /folder wasn’t found/);
  // the menu has room for six at the top
  const full = Array.from({ length: 6 }, (_, i) => ({ type: 'page', id: 10 + i }));
  assert.match(settingsPlan({ ...base, items: full }, { ...same, inMenu: true }).error, /room for 7 items/);
  // the home page: no address, no menu changes
  const home = settingsPlan({ page: pages[0], pages, items }, { title: 'Home', slug: 'whatever', label: '', inMenu: true, folder: 'abc' });
  assert.deepEqual(home, { patch: null, menu: null });
});

test('Page settings is a native dialog in the side-panel pattern, closes only when asked or confirmed, and uses the one menu version', () => {
  const src = read('js/website/settings.js');
  assert.match(src, /className = 'md-panel se-settings'/);
  assert.match(src, /d\.showModal\(\)/);
  assert.match(src, /trapTab\(d\)/);
  assert.match(src, /put\('\/site\/menu', \{ items: plan\.menu, rev: menu\.rev \}\)/, 'the menu is saved with the version it started from');
  assert.match(src, /patch\(`\/site\/pages\/\$\{page\.id\}`, \{ \.\.\.plan\.patch, from: \{ title: page\.title, slug: page\.slug, nav_label/, 'it says what it started from');
  assert.match(src, /addEventListener\('cancel', \(e\) => \{ e\.preventDefault\(\); ask\(\); \}\)/, 'Escape asks first when something was changed');
  assert.match(src, /Throw away your changes\?/);
});

// ---------------------------------------------------------------- the editor's wiring

test('editor source: toolbars are drawn once and moved, the panel no longer opens by itself, and nothing runs off the canvas', () => {
  const ed = read('js/website/editor.js');
  const css = read('css/app.css');
  assert.ok(!/panelAuto|panelDismissed/.test(ed), 'selecting something does not throw a panel over the page and the toolbars');
  assert.match(ed, /if \(kind !== S\.barKind\)/, 'the buttons are only redrawn when the kind of selection changes');
  assert.match(ed, /placeBar\(R, size, bounds, k === 'link' \? 'format' : k === 'typeable' \? 'block' : k\)/);
  assert.match(ed, /if \(S\.drawer && left\.classList\.contains\('open'\)\) l = Math\.max\(l, left\.offsetWidth\)/, 'an open drawer is not drawn over');
  assert.match(ed, /if \(S\.panel\) r = Math\.min\(r, stage\.clientWidth - right\.offsetWidth\)/);
  assert.match(ed, /overlay\.contains\(active\) \? 4/, 'F6 reaches the item’s toolbar');
  assert.match(ed, /closest\?\.\('\[data-overlay\]'\)\) \{ frame\.focus\(\); if \(S\.editing\)/, 'Escape in a toolbar goes back to the page');
  assert.match(ed, /'add-block-tile'/);
  assert.match(ed, /openGallery\(/);
  assert.match(ed, /openSettings\(\{ page, pages \}\)/);
  assert.match(ed, /Added \$\{BLOCKS\[type\]\.label\} \$\{t\.words\}/);
  // One selected state: the outline in the frame; the toolbars carry no "selected" look of their own.
  assert.ok(!/\.se-fbar[^{]*is-selected|\.se-fbar[^{]*aria-current/.test(css));
  // 44 px under touch; a visible focus ring; drawers and toolbars do not animate.
  assert.match(css, /@media \(pointer: coarse\), \(max-width: 1099px\) \{ \.se-fb \{ min-height: 44px; min-width: 44px; \}/);
  assert.match(css, /\.se-fb:focus-visible[^{]*\{ outline: 2px solid var\(--accent-text\)/);
  const r4 = css.slice(css.indexOf('Website page editor (R4)'), css.indexOf('Website space (R1)'));
  assert.ok(!/animation|transition|@keyframes/.test(r4), 'nothing new in R4 moves on its own');
  assert.ok(!/#[0-9a-f]{3,6}\b/i.test(r4.replace('background: #fff;', '').replace('background: #fff', '')), 'colours come from the Hub’s tokens (the white of the site’s own page excepted)');
});

// ---------------------------------------------------------------- the server: drafts with the new blocks, and page settings

let server, base, db, upDir;
const cookies = {};
before(async () => {
  db = openDb(':memory:');
  upDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mb-siter4-'));
  server = createApp({ db, uploadDir: upDir }).listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  db.exec(`INSERT INTO settings (key, value) VALUES ('church_name', '"Test Church"');`);
  for (const [key, role, flag] of [['admin', 'admin', 0], ['vol', 'volunteer', 0], ['volFlag', 'volunteer', 1]]) {
    const id = Number(db.prepare('INSERT INTO users (email, role, campus_ids, site_editor) VALUES (?, ?, NULL, ?)').run(`${key}@mb.org`, role, flag).lastInsertRowid);
    startSession(db, { secure: false }, { setHeader: (_k, v) => { cookies[key] = v.split(';')[0]; } }, id);
  }
});
after(() => { server.close(); fs.rmSync(upDir, { recursive: true, force: true }); });
async function api(who, method, url, body) {
  const res = await fetch(base + '/api' + url, { method, headers: { 'content-type': 'application/json', 'x-mb': '1', ...(cookies[who] ? { cookie: cookies[who] } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, data: res.headers.get('content-type')?.includes('json') ? await res.json() : await res.text() };
}

test('the server keeps a Spacer and an Icon, drops hostile values, and the editor’s canvas draws them without any script from the page', async () => {
  const made = await api('admin', 'POST', '/site/pages', { title: 'Blocks page', slug: 'blocks-page' });
  const id = made.data.id;
  const draft = { v: 1, sections: [{ variant: 'stack', scheme: 'light', blocks: [
    { type: 'spacer', props: { x: 1 }, style: { size: 'l' } },
    { type: 'icon', props: { name: 'cross', caption: 'Join us' }, style: { size: 'l', align: 'center' } },
    { type: 'icon', props: { name: '"><script>alert(1)</script>', caption: '<img src=x onerror=alert(1)>' }, style: { size: '<b>' } },
  ] }] };
  const rev = (await api('admin', 'GET', `/site/pages/${id}`)).data.draft_rev;
  const saved = await api('admin', 'PUT', `/site/pages/${id}/draft`, { doc: draft, rev });
  assert.equal(saved.status, 200);
  const blocks = saved.data.doc.sections[0].blocks;
  assert.deepEqual(blocks.map((b) => b.type), ['spacer', 'icon', 'icon']);
  assert.deepEqual(blocks[0].props, {});
  assert.equal(blocks[0].style.size, 'l');
  assert.deepEqual(blocks[1].props, { name: 'cross', caption: 'Join us' });
  assert.equal(blocks[2].props.name, 'heart', 'an icon that isn’t on the list becomes the default');
  assert.deepEqual(blocks[2].style, {});
  const stored = JSON.parse(db.prepare('SELECT draft FROM site_pages WHERE id = ?').get(id).draft);
  assert.equal(JSON.stringify(stored).includes('<script'), false, 'nothing hostile was stored as a name');
  const page = await fetch(`${base}/site-preview/blocks-page?edit=1`, { headers: { cookie: cookies.admin } }).then((r) => r.text());
  assert.match(page, /class="b b-spacer sz-l"/);
  assert.match(page, /<svg class="site-ic"/);
  assert.equal((page.match(/<script/g) || []).length, 2, 'only the editor’s own two script tags');
  assert.ok(!/onerror=alert/.test(page.replace(/&lt;img[^]*?&gt;/g, '')), 'a caption is text');
  // who may: the same switch as the rest of the editor
  assert.equal((await api('vol', 'PUT', `/site/pages/${id}/draft`, { doc: draft, rev })).status, 403);
});

test('Page settings: title, address and menu are saved with the same rules as the Pages screen, and a stale menu version is refused', async () => {
  const a = (await api('admin', 'POST', '/site/pages', { title: 'Settings A', slug: 'settings-a' })).data.id;
  const b = (await api('admin', 'POST', '/site/pages', { title: 'Settings B', slug: 'settings-b' })).data.id;
  const patch = await api('admin', 'PATCH', `/site/pages/${a}`, { title: 'Settings Alpha', slug: 'settings-alpha', nav: { label: 'Alpha' } });
  assert.equal(patch.status, 200, JSON.stringify(patch.data));
  assert.deepEqual([patch.data.title, patch.data.slug, patch.data.nav.label], ['Settings Alpha', 'settings-alpha', 'Alpha']);
  assert.equal((await api('admin', 'PATCH', `/site/pages/${a}`, { slug: 'settings-b' })).status, 409, 'another page has that address');
  assert.equal((await api('admin', 'PATCH', `/site/pages/${a}`, { slug: 'api' })).status, 400, 'reserved');
  assert.equal((await api('admin', 'PATCH', `/site/pages/${a}`, { title: '  ' })).status, 400);
  assert.equal((await api('vol', 'PATCH', `/site/pages/${a}`, { title: 'No' })).status, 403);
  // the menu, with its version
  const m0 = (await api('admin', 'GET', '/site/menu')).data;
  const added = await api('admin', 'PUT', '/site/menu', { items: [{ type: 'page', id: a }], rev: m0.rev });
  assert.equal(added.status, 200);
  assert.equal(added.data.rev, m0.rev + 1);
  const stale = await api('admin', 'PUT', '/site/menu', { items: [{ type: 'page', id: b }], rev: m0.rev });
  assert.equal(stale.status, 409, 'someone saved the menu first');
  assert.match(stale.data.error, /Someone else changed the menu/);
  const now = (await api('admin', 'GET', '/site/menu')).data;
  assert.ok(now.items.some((i) => i.type === 'page' && i.id === a) && !now.items.some((i) => i.id === b), 'the stale save changed nothing');
  const audited = db.prepare("SELECT detail FROM audit_log WHERE action = 'site.page' ORDER BY id DESC LIMIT 1").get();
  assert.ok(audited);
});

// ---------------------------------------------------------------- review fixes

test('a block’s toolbar lines up with the block’s right edge; the gutter sits outside a Tablet or Phone page when there is room', () => {
  const bounds = { l: 0, t: 0, r: 1216, b: 700 };
  const size = { w: 200, h: 44 };
  assert.equal(placeBar({ x: 100, y: 300, w: 600, h: 60 }, size, bounds, 'block').left, 500, 'right edges line up');
  assert.equal(placeBar({ x: 100, y: 300, w: 100, h: 60 }, size, bounds, 'block').left, 8, 'a narrow block never pushes it off the left');
  assert.equal(placeBar({ x: 0, y: 200, w: 1216, h: 300 }, size, bounds, 'section').left, 508, 'a section’s stays centred');
  assert.equal(placeBar({ x: 100, y: 300, w: 600, h: 60 }, size, { ...bounds, l: 560 }, 'block'), null, 'under a drawer: nothing');
  assert.equal(mostlyHidden({ x: 0, y: 0, w: 100, h: 10 }, { l: 70, t: 0, r: 500, b: 500 }), true);
  assert.equal(mostlyHidden({ x: 0, y: 0, w: 100, h: 10 }, { l: 30, t: 0, r: 500, b: 500 }), false);
  const phone = { x: 413, y: 100, w: 390, h: 300 };
  const g = placeGutter(phone, { w: 46, h: 140 }, { l: 413, t: 0, r: 803, b: 700 }, 1216);
  assert.equal(g.left, 811, 'just outside the page’s right edge');
  assert.equal(placeGutter({ x: 0, y: 100, w: 1216, h: 300 }, { w: 46, h: 140 }, bounds, 1216).left, 1162, 'a full-width page has no outside: inside it, 8 px in');
});

test('the gallery’s pictures use sample words with the church’s name, search finds words and keywords, and an empty search is a card with a way out', async () => {
  const { galleryItems, thumbDoc } = await import('../public/js/website/gallery.js');
  for (const [id, t] of Object.entries(SECTION_TEMPLATES)) {
    assert.ok(t.sample, `${id} has sample words`);
    assert.ok(t.keywords, `${id} has search words`);
    const doc = thumbDoc(id, 'Grace Church');
    assert.ok(!/A heading|Write something here|\[|\{church\}/.test(doc.replace(/<style>[^]*?<\/style>/, '')) || id === 'blank', id);
  }
  assert.match(thumbDoc('welcome', 'Grace Church'), /Welcome to Grace Church/);
  assert.match(thumbDoc('welcome', '<b>X</b>'), /&lt;b&gt;X&lt;\/b&gt;/, 'the name is only text');
  assert.match(thumbDoc('blank'), /\.sec-in:empty::after/, 'an empty section shows its hint');
  assert.match(thumbDoc('blank'), /main>\.sec\{flex:1/, 'the section fills the picture');
  assert.deepEqual(galleryItems('All', 'photo').map((i) => i.id), ['text-picture'], 'a keyword');
  assert.ok(galleryItems('All', 'sundays').some((i) => i.id === 'three-columns'), 'a word from the sample');
  assert.deepEqual(galleryItems('All', 'zzzz'), []);
  const src = read('js/website/gallery.js');
  assert.match(src, /const FRAME_W = 640/);
  assert.match(src, /No sections match “\$\{query\.trim\(\)\}”\./);
  assert.match(src, /Show all sections/);
});

test('the Edit panel no longer repeats the toolbar for a section, and the Icon block picks its symbol from a grid of buttons', async () => {
  const { sectionPanel, blockPanel, iconPicker } = await import('../public/js/website/panel.js');
  let d = ops.addSection({ v: 1, sections: [] }, 0, 'heading-text').doc;
  const out = sectionPanel(d, d.sections[0].id).toString();
  assert.ok(!/data-act="(up|down|dup|del)"/.test(out), 'no Move, Duplicate or Remove buttons');
  assert.ok(!/<legend>Look<\/legend>/.test(out), 'no Look group');
  assert.match(out, /In this section/);
  const ic = ops.addBlock(d, d.sections[0].id, 'icon');
  const panel = blockPanel(ic.doc, ic.id, []).toString();
  assert.ok(!/<select data-f="prop:name"/.test(panel), 'not a list of words');
  assert.equal((panel.match(/data-act="pick-icon"/g) || []).length, 24);
  assert.equal((panel.match(/aria-pressed="true"/g) || []).length, 1, 'the chosen one is pressed');
  assert.match(iconPicker('cross').toString(), /data-value="cross"[^>]*aria-pressed="true"[^>]*aria-label="Cross"/);
  const css = read('css/app.css');
  assert.match(css, /\.se-icons \{ display: grid; grid-template-columns: repeat\(6, 44px\)/);
  assert.match(css, /\.site-ed:has\(\.se-drawer\.right\.open\) \.se-gutter \{ display: none; \}/);
  assert.match(css, /\.se-style \{[^}]*width: 300px; min-width: 0/);
  assert.match(css, /\.se-dt \{[^}]*var\(--serif\)/);
});

test('hover is a faint hint shown only while the pointer is in the frame; the selected block has air round its ring', () => {
  const css = read('site/edit.css');
  const edit = read('js/site/edit.js');
  assert.match(css, /body\.editing\.ptr \[data-bid\]:hover \{ box-shadow: 0 0 0 1px rgba\(26, 86, 196, 0\.45\); \}/);
  assert.match(css, /body\.editing\.ptr \[data-sid\]:hover \{ box-shadow: inset 0 0 0 1px rgba/);
  assert.ok(!/^body\.editing \[(data-bid|data-sid)\]:hover/m.test(css), 'no hover without the pointer class');
  assert.match(css, /0 0 0 4px #fff, 0 0 0 6px #1a56c4/);
  assert.match(css, /\.b-spacer \{ background: repeating-linear-gradient/, 'a Spacer can be seen in the editor');
  assert.match(edit, /classList\.add\('ptr'\)/);
  assert.match(edit, /pointerleave/);
});

test('a section’s name is cut on a word boundary with an ellipsis, and an icon with no caption is not in the Edit text list', async () => {
  const { sectionName } = await import('../public/js/site/registry.js');
  const { textItems } = await import('../public/js/website/text-items.js');
  const long = { variant: 'stack', blocks: [{ type: 'heading', props: { text: 'Welcome to the Meadowbrook family and everything we do together' } }] };
  const name = sectionName(long, 0);
  assert.equal(name, 'Welcome to the Meadowbrook family and…');
  assert.ok(name.length <= 41);
  assert.equal(sectionName({ variant: 'stack', blocks: [{ type: 'heading', props: { text: 'Sundays' } }] }, 0), 'Sundays');
  let d = ops.addSection({ v: 1, sections: [] }, 0, 'blank').doc;
  const sid = d.sections[0].id;
  d = ops.addBlock(d, sid, 'icon').doc;
  const withCap = ops.addBlock(d, sid, 'icon');
  d = ops.setProp(withCap.doc, withCap.id, 'caption', 'Kids').doc;
  assert.deepEqual(textItems(d).map((i) => i.type), ['icon'], 'only the one with words');
});

test('keyboard focus is never dropped on the page when the toolbar is redrawn (so a Delete can’t remove what an undo brought back)', () => {
  const ed = read('js/website/editor.js');
  assert.match(ed, /const hadFocus = overlay\.contains\(document\.activeElement\)/);
  assert.match(ed, /if \(!overlay\.contains\(document\.activeElement\)\) railBtn\('edit'\)\?\.focus\(\)/);
  assert.ok(ed.indexOf('const hadFocus') < ed.indexOf("mount(overlay, kind === 'section'"), 'noted before the buttons are replaced');
});

test('Page settings do not overwrite someone else’s change: a save says what it started from, and the second of two is refused with the current values', async () => {
  const id = (await api('admin', 'POST', '/site/pages', { title: 'Race', slug: 'race' })).data.id;
  const from = { title: 'Race', slug: 'race', nav_label: '' };
  const first = await api('admin', 'PATCH', `/site/pages/${id}`, { title: 'Race one', nav: { label: 'One' }, from });
  assert.equal(first.status, 200);
  const second = await api('admin', 'PATCH', `/site/pages/${id}`, { title: 'Race two', slug: 'race-two', from });
  assert.equal(second.status, 409);
  assert.match(second.data.error, /Someone else changed/);
  assert.deepEqual(second.data.current, { title: 'Race one', slug: 'race', nav_label: 'One' });
  const row = db.prepare('SELECT title, slug, nav FROM site_pages WHERE id = ?').get(id);
  assert.deepEqual([row.title, row.slug, JSON.parse(row.nav).label], ['Race one', 'race', 'One'], 'the first save stands');
  // from the newer values it works; a caller with no `from` still works; a malformed one is refused
  assert.equal((await api('admin', 'PATCH', `/site/pages/${id}`, { title: 'Race three', from: second.data.current })).status, 200);
  assert.equal((await api('admin', 'PATCH', `/site/pages/${id}`, { title: 'Race four' })).status, 200);
  assert.equal((await api('admin', 'PATCH', `/site/pages/${id}`, { title: 'x', from: { title: 'a' } })).status, 400);
  assert.equal((await api('admin', 'PATCH', `/site/pages/${id}`, { title: 'x', from: 'nope' })).status, 400);
  assert.equal(db.prepare('SELECT title FROM site_pages WHERE id = ?').get(id).title, 'Race four');
  assert.equal((await api('vol', 'PATCH', `/site/pages/${id}`, { title: 'No', from: { title: 'Race four', slug: 'race', nav_label: 'One' } })).status, 403);
});
