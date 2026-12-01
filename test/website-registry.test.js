// The website builder's shared registry and renderer (W2): the validator that stands between a client's
// JSON and the database, the link rules, the starter pages, and a renderer that keeps every string inert.
// Pure functions only: no database, no clock, nothing that depends on today's date.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  LIMITS, BLOCKS, PAGE_TEMPLATES, has, byteLength, templateTitle, STARTER_SET, cleanDoc, cleanLink, cleanRich, buildTemplate, publishWarnings, slugProblem, slugify, isSlug, RESERVED_SLUGS,
} from '../public/js/site/registry.js';
import { renderPage } from '../public/js/site/render.js';
import { contrast } from '../public/js/contrast.js';

// Characters that are awkward to type in a test are built from code points.
const ch = (...codes) => String.fromCharCode(...codes);
const sec = (blocks, extra = {}) => ({ id: 'sec001', variant: 'stack', scheme: 'light', blocks, ...extra });
const heading = (text, extra = {}) => ({ id: 'blk001', type: 'heading', props: { text, ...extra }, style: {} });

test('cleanLink keeps https, mailto, tel, site paths and anchors, and nothing else', () => {
  const good = ['https://example.org', 'https://example.org/a?b=1#c', 'mailto:hello@example.org', 'tel:+15550102000', 'tel:555-010-2000', '/plan-your-visit', '/locations/north', '#times', '  https://example.org  '];
  for (const g of good) assert.equal(cleanLink(g), g.trim(), g);
  const bad = [
    'javascript:alert(1)', 'JaVaScRiPt:alert(1)', ' javascript:alert(1)', `java${ch(9)}script:alert(1)`, `java${ch(10)}script:alert(1)`, `${ch(1)}javascript:alert(1)`, `jav${ch(0)}ascript:alert(1)`,
    'data:text/html,<script>alert(1)</script>', 'vbscript:x', 'http://example.org', '//evil.example', '/\\evil.example', '\\\\evil.example', 'https:evil.example', 'https://',
    'https://user:pass@example.org', 'https://exa mple.org', 'ftp://example.org', 'file:///etc/passwd', '', '   ', null, undefined, 42, {}, [],
    'mailto:', 'mailto:no-at-sign', 'tel:abc', 'tel:', '#', '#has space', '/has space', '/x"onmouseover="y', "/x'y", '/x<y', 'https://example.org/"x', `https://example.org/a${ch(0x2028)}b`,
    `/${'a'.repeat(600)}`, `${ch(0x202e)}https://example.org`,
  ];
  for (const b of bad) assert.equal(cleanLink(b), '', JSON.stringify(b));
});

test('slugs: lower-case, one level, never a reserved first segment', () => {
  for (const s of ['kids', 'plan-your-visit', 'locations/north', 'a1', 'a-b-c/d']) assert.equal(isSlug(s), true, s);
  for (const s of ['', 'Kids', 'a b', '-a', 'a-', 'a--b', 'a/b/c', '/a', 'a/', 'a_b', 'a.b', `a${ch(0xe9)}`, 'x'.repeat(81)]) assert.equal(isSlug(s), false, s);
  assert.equal(slugProblem(''), '', 'the home page is the empty address');
  for (const r of RESERVED_SLUGS.filter((x) => isSlug(x.split('/')[0]))) assert.match(slugProblem(r), /reserved/, r);
  for (const r of ['api', 'api/x', 'site-api', 'site-preview', 'uploads', 'site', 'app', 'login']) assert.match(slugProblem(r), /reserved/, r);
  assert.equal(slugProblem('kids'), '');
  assert.equal(slugify('Youth & Teens!'), 'youth-teens');
  assert.equal(slugify(`Caf${ch(0xe9)} night`), 'cafe-night');
});

test('cleanDoc drops what it does not know and keeps what it does', () => {
  const { doc, problems } = cleanDoc({
    v: 99, evil: '<script>', sections: [
      sec([
        heading('Hello', { eyebrow: 'Welcome', junk: 1 }),
        { id: 'blk002', type: 'script', props: { src: 'x' } },
        { id: 'blk003', type: 'button', props: { label: 'Go', link: 'javascript:alert(1)', onclick: 'x()' }, style: { kind: 'secondary', color: 'red' } },
        null, 'string', 5,
      ], { scheme: 'neon', space: 'huge', width: 'giant', variant: 'nope', anchor: 'Bad Anchor!', bg: { asset: 'nothing', focal: [999, -1] }, onclick: 'x' }),
      'junk', null,
    ],
  });
  assert.equal(doc.v, 1);
  assert.deepEqual(Object.keys(doc), ['v', 'sections']);
  assert.equal(doc.sections.length, 1);
  const s = doc.sections[0];
  assert.deepEqual([s.scheme, s.space, s.width, s.variant, s.anchor], ['light', 'm', 'normal', 'stack', '']);
  assert.equal('bg' in s, false, 'no background without a real picture');
  assert.equal('onclick' in s, false);
  assert.equal(s.blocks.length, 2);
  assert.deepEqual(s.blocks[0].props, { text: 'Hello', eyebrow: 'Welcome' });
  assert.deepEqual(s.blocks[1].props, { label: 'Go', link: '' });
  assert.deepEqual(s.blocks[1].style, { kind: 'secondary' });
  assert.ok(problems.some((p) => /recognise/.test(p)));
  assert.ok(problems.some((p) => /link/.test(p)));
});

test('cleanDoc is idempotent and never throws on junk', () => {
  for (const junk of [null, undefined, 1, 'x', [], {}, { sections: 'x' }, { sections: [{ blocks: 'x' }] }, { sections: [{ blocks: [{ type: 'columns', props: { cols: 'x' } }] }] }]) {
    const { doc } = cleanDoc(junk);
    assert.equal(doc.v, 1);
    assert.ok(Array.isArray(doc.sections));
    assert.deepEqual(cleanDoc(doc).doc, doc);
  }
  for (const id of Object.keys(PAGE_TEMPLATES)) {
    const d = buildTemplate(id, { church: 'X', campus: 'Y' });
    assert.deepEqual(cleanDoc(d).doc, d, `${id} survives a second clean unchanged`);
  }
});

test('ids: bad, missing and repeated ids are replaced, so every id on a page is valid and unique', () => {
  const { doc } = cleanDoc({ sections: [
    sec([heading('a'), { ...heading('b'), id: 'blk001' }, { ...heading('c'), id: '<b>' }, { ...heading('d'), id: undefined }]),
    sec([heading('e')], { id: 'sec001' }), sec([], { id: 'UPPER' }),
  ] });
  const ids = [];
  for (const s of doc.sections) { ids.push(s.id); for (const b of s.blocks) ids.push(b.id); }
  assert.equal(new Set(ids).size, ids.length);
  for (const id of ids) assert.match(id, /^[a-z0-9]{6,12}$/);
  assert.deepEqual(cleanDoc(doc).doc, doc, 'cleaning again keeps the ids it gave');
});

test('limits: text cut, sections, blocks and the page total capped', () => {
  const long = cleanDoc({ sections: [sec([heading('x'.repeat(500), { eyebrow: 'y'.repeat(500) })])] }).doc.sections[0].blocks[0].props;
  assert.equal(long.text.length, 120);
  assert.equal(long.eyebrow.length, 60);
  const many = cleanDoc({ sections: Array.from({ length: LIMITS.sections + 5 }, (_, i) => sec([], { id: `s${String(i).padStart(5, '0')}` })) });
  assert.equal(many.doc.sections.length, LIMITS.sections);
  assert.ok(many.problems.some((p) => /sections/.test(p)));
  const blocks = cleanDoc({ sections: [sec(Array.from({ length: LIMITS.blocksPerSection + 9 }, (_, i) => heading(`h${i}`)))] });
  assert.equal(blocks.doc.sections[0].blocks.length, LIMITS.blocksPerSection);
  // 40 sections of 30 blocks is 1200: the page total (300) wins.
  const huge = cleanDoc({ sections: Array.from({ length: 40 }, () => sec(Array.from({ length: 30 }, (_, i) => heading(`h${i}`)))) });
  const total = huge.doc.sections.reduce((n, s) => n + s.blocks.length, 0);
  assert.equal(total, LIMITS.blocksPerPage);
  assert.ok(huge.problems.some((p) => /blocks/.test(p)));
});

test('control and direction characters are stripped from text', () => {
  const t = cleanDoc({ sections: [sec([heading(`Hi${ch(0)}${ch(7)}${ch(0x202e)}${ch(0x200b)} there${ch(10)}friend`)])] }).doc.sections[0].blocks[0].props.text;
  assert.equal(t, 'Hi there friend');
});

test('columns: 2 to 4, ratio decides the count, one level only, blocks inside are cleaned too', () => {
  const col = (ratio, cols) => ({ id: 'col001', type: 'columns', props: { ratio, cols } });
  const run = (b) => cleanDoc({ sections: [sec([b])] }).doc.sections[0].blocks[0];
  const a = run(col('1-1-1', [[heading('one')], [heading('two')]]));
  assert.equal(a.props.cols.length, 3, 'padded to the ratio');
  assert.equal(a.props.cols[2].length, 0);
  const b = run(col('1-1', [[heading('one')], [heading('two')], [heading('three')], [heading('four')]]));
  assert.equal(b.props.cols.length, 2, 'extras are kept in the last column, not lost');
  assert.deepEqual(b.props.cols.map((c) => c.length), [1, 3]);
  const nested = run(col('1-1', [[col('1-1', [[heading('deep')], []])], []]));
  assert.equal(nested.props.cols[0].length, 0, 'columns inside columns are removed');
  assert.equal(run(col('9-9', [[], []])).props.ratio, '1-1');
  const evil = run(col('1-1', [[{ type: 'heading', props: { text: '<img src=x onerror=alert(1)>' } }], []]));
  assert.equal(evil.props.cols[0][0].props.text, '<img src=x onerror=alert(1)>', 'stored as plain text, escaped when drawn');
});

test('rich text: only the small model survives, links are filtered, never HTML', () => {
  const out = cleanRich([
    { k: 'p', runs: [{ t: 'Hi ', b: true }, { t: 'link', href: 'javascript:alert(1)' }, { t: 'ok', href: 'https://example.org', i: true }] },
    { k: 'script', runs: [{ t: 'x' }] }, { k: 'h3', runs: [{ t: 'Sub' }] }, { k: 'p', runs: [] }, { k: 'ul', items: [[{ t: 'a' }], [], [{ t: 'b' }]] },
    'junk', { k: 'ol', items: 'x' },
  ]);
  assert.deepEqual(out, [
    { k: 'p', runs: [{ t: 'Hi ', b: true }, { t: 'link' }, { t: 'ok', i: true, href: 'https://example.org' }] },
    { k: 'h3', runs: [{ t: 'Sub' }] }, { k: 'ul', items: [[{ t: 'a' }], [{ t: 'b' }]] },
  ]);
  assert.deepEqual(cleanRich('x'), []);
  const big = cleanRich(Array.from({ length: 200 }, () => ({ k: 'p', runs: [{ t: 'x'.repeat(2000) }] })));
  assert.ok(big.length <= LIMITS.richNodes);
  assert.ok(big.reduce((n, p) => n + p.runs.reduce((m, r) => m + r.t.length, 0), 0) <= LIMITS.richText);
});

test('own properties only: constructor, toString and __proto__ are unknown, never a crash', () => {
  for (const name of ['constructor', 'toString', '__proto__', 'hasOwnProperty', 'valueOf']) {
    const { doc } = cleanDoc({ sections: [{ variant: name, scheme: name, blocks: [{ type: name, props: {} }, { type: 'columns', props: { ratio: name, cols: [] } }] }] });
    assert.equal(doc.sections[0].variant, 'stack', name);
    assert.equal(doc.sections[0].scheme, 'light', name);
    assert.deepEqual(doc.sections[0].blocks.map((b) => b.type), ['columns'], name);
    assert.equal(doc.sections[0].blocks[0].props.cols.length, 2, name);
    assert.equal(buildTemplate(name), null, name);
    assert.equal(templateTitle(name), '', name);
    assert.equal(has(BLOCKS, name), false, name);
  }
  assert.equal(has(BLOCKS, 'heading'), true);
  assert.equal(has(BLOCKS, 42), false);
});

test('bytes are counted as stored', () => {
  assert.equal(byteLength('abc'), 3);
  assert.equal(byteLength(String.fromCharCode(0x4e2d)), 3);
  assert.equal(byteLength(String.fromCodePoint(0x1f600)), 4);
});

test('rich text keeps a line break inside a run; other control characters go', () => {
  const t = cleanRich([{ k: 'p', runs: [{ t: `one${ch(13, 10)}two${ch(10)}three${ch(7)}${ch(0)}four` }] }]);
  assert.equal(t[0].runs[0].t, 'one\ntwo\nthreefour');
});

test('pictures: only a name the site knows is kept', () => {
  const img = (asset) => ({ id: 'img001', type: 'image', props: { asset, alt: 'A' } });
  assert.equal(cleanDoc({ sections: [sec([img('../../etc/passwd')])] }, { assets: ['real-one'] }).doc.sections[0].blocks[0].props.asset, '');
  assert.equal(cleanDoc({ sections: [sec([img('real-one')])] }, { assets: ['real-one'] }).doc.sections[0].blocks[0].props.asset, 'real-one');
  assert.equal(cleanDoc({ sections: [sec([img('real-one')])] }).doc.sections[0].blocks[0].props.asset, '', 'nothing known, nothing kept');
});

test('publishWarnings: empty buttons, bracket placeholders, pictures with no description', () => {
  const doc = cleanDoc({ sections: [sec([
    heading('Plain'),
    { id: 'btn001', type: 'button', props: { label: 'Go', link: '' } },
    { id: 'txt001', type: 'text', props: { body: [{ k: 'p', runs: [{ t: 'Fill in [your times] here' }] }] } },
    { id: 'img001', type: 'image', props: { asset: 'pic', alt: '' } },
  ])] }, { assets: ['pic'] }).doc;
  const w = publishWarnings(doc);
  assert.equal(w.length, 3);
  assert.ok(w.some((x) => /nowhere to go/.test(x)));
  assert.ok(w.some((x) => /square brackets/.test(x)));
  assert.ok(w.some((x) => /description/.test(x)));
  assert.deepEqual(publishWarnings({ sections: [] }), []);
  assert.ok(publishWarnings(buildTemplate('home', { church: 'X' })).length > 0, 'the starter pages are not publishable until the placeholders are replaced');
});

test('starter pages: all build, stay small, carry no doctrine and use only real blocks and links', () => {
  assert.ok(STARTER_SET.every((id) => PAGE_TEMPLATES[id]));
  for (const id of Object.keys(PAGE_TEMPLATES)) {
    const doc = buildTemplate(id, { church: 'Test Church', campus: 'North' });
    const json = JSON.stringify(doc);
    assert.ok(json.length < LIMITS.docBytes / 10, id);
    const walk = (blocks) => blocks.forEach((b) => {
      assert.ok(BLOCKS[b.type], `${id}: ${b.type}`);
      if (b.type === 'columns') b.props.cols.forEach(walk);
      if (b.type === 'button' && b.props.link) assert.ok(/^\/[a-z-]+$/.test(b.props.link), `${id}: ${b.props.link}`);
    });
    doc.sections.forEach((s) => walk(s.blocks));
    assert.ok(!/\{church\}|\{campus\}/.test(json), `${id}: every {token} is filled`);
  }
  const believe = JSON.stringify(buildTemplate('what-we-believe', { church: 'X' }));
  assert.match(believe, /\[Paste or write what your church believes here/, 'the beliefs page waits for the church’s own words');
  assert.ok(!/we believe in|trinity|inerrant/i.test(believe));
  // A church name with replacement-pattern characters is inserted literally.
  assert.match(JSON.stringify(buildTemplate('home', { church: 'A$&B$1' })), /A\$&B\$1/);
  assert.equal(buildTemplate('nope'), null);
});

// ---------------------------------------------------------------- the renderer

const ALLOWED_ATTRS = ['data-label', 'class', 'href', 'target', 'rel', 'src', 'srcset', 'sizes', 'alt', 'loading', 'role', 'aria-label', 'aria-hidden', 'id', 'data-sid', 'data-bid', 'data-field', 'data-col'];
const XSS = ['<script>alert(1)</script>', '"><img src=x onerror=alert(1)>', "'; alert(1); //", '</h1><script>x</script>', '<svg onload=alert(1)>', '&lt;b&gt;', '${7*7}', '{{7*7}}'];

test('renderer: every kind of text comes out inert', () => {
  for (const x of XSS) {
    const doc = cleanDoc({ sections: [sec([
      heading(x, { eyebrow: x }),
      { id: 'txt001', type: 'text', props: { body: [{ k: 'p', runs: [{ t: x, b: true }] }, { k: 'h3', runs: [{ t: x }] }, { k: 'ul', items: [[{ t: x }]] }] } },
      { id: 'img001', type: 'image', props: { alt: x, caption: x } },
      { id: 'btn001', type: 'button', props: { label: x, link: '/ok' } },
      { id: 'col001', type: 'columns', props: { ratio: '1-1', cols: [[heading(x)], [{ id: 'txt002', type: 'text', props: { body: [{ k: 'p', runs: [{ t: x }] }] } }]] } },
    ], { anchor: 'safe-anchor' })] }).doc;
    const { html } = renderPage(doc, { name: x }, {}, { edit: true });
    assert.ok(!/<script/i.test(html), x);
    assert.ok(!/<img[^>]+onerror/i.test(html), x);
    assert.ok(!/<svg/i.test(html), x);
    // Every real tag carries only attributes the renderer itself writes (escaped text can't make a tag or an attribute).
    for (const tag of html.matchAll(/<([a-z0-9]+)((?:\s[^>]*)?)>/g)) {
      for (const a of tag[2].replace(/="[^"]*"/g, '=""').matchAll(/\s([a-z-]+)(?==)/g)) assert.ok(ALLOWED_ATTRS.includes(a[1]), `${x}: ${tag[0]}`);
    }
    if (x.includes('<')) assert.ok(html.includes('&lt;'), x);
  }
});

test('renderer: a stored link that is not allowed is not drawn, even if the validator was skipped', () => {
  const doc = { v: 1, sections: [{ id: 'sec001', variant: 'stack', scheme: 'light', blocks: [
    { id: 'btn001', type: 'button', props: { label: 'Evil', link: 'javascript:alert(1)' }, style: {} },
    { id: 'txt001', type: 'text', props: { body: [{ k: 'p', runs: [{ t: 'click', href: 'data:text/html,x' }] }] }, style: {} },
    { id: 'img001', type: 'image', props: { link: 'JaVaScRiPt:x', asset: '"><x' }, style: {} },
  ] }] };
  const { html } = renderPage(doc);
  assert.ok(!/javascript|data:text|<x/i.test(html), html);
  assert.match(html, /btn-off/, 'a button with no good link is drawn but not clickable');
  // Unknown enums fall back to defaults instead of reaching a class attribute.
  const odd = renderPage({ sections: [{ id: 'sec001', variant: '"><b>', scheme: 'x y', space: 'z', width: '"', blocks: [{ id: 'h00001', type: 'heading', props: { text: 'x' }, style: { size: '"><i>', align: 'x" y' } }] }] }).html;
  assert.ok(!/<b>|<i>/.test(odd));
  assert.match(odd, /scheme-light v-stack sp-m w-normal/);
});

test('renderer: external links open a new tab safely and say so; site links keep the base', () => {
  const doc = cleanDoc({ sections: [sec([
    { id: 'b00001', type: 'button', props: { label: 'Out', link: 'https://example.org/x' } },
    { id: 'b00002', type: 'button', props: { label: 'In', link: '/kids' } },
    { id: 'b00003', type: 'button', props: { label: 'Mail', link: 'mailto:a@example.org' } },
  ])] }).doc;
  const { html } = renderPage(doc, {}, {}, { base: '/site-preview' });
  assert.match(html, /href="https:\/\/example\.org\/x" target="_blank" rel="noopener"/);
  assert.match(html, /\(opens in a new tab\)/);
  assert.match(html, /href="\/site-preview\/kids"/);
  assert.ok(!/mailto:[^"]*"[^>]*target/.test(html));
  assert.match(renderPage(doc).html, /href="\/kids"/, 'no base: the public site’s own paths');
  assert.match(renderPage(doc, {}, {}, { base: '"><x' }).html, /href="\/kids"/, 'a bad base is ignored');
});

test('renderer: edit attributes appear only in edit mode', () => {
  const doc = buildTemplate('home', { church: 'X' });
  const plain = renderPage(doc).html;
  const edit = renderPage(doc, {}, {}, { edit: true }).html;
  assert.ok(!/data-(sid|bid|field|label)/.test(plain));
  assert.match(edit, /data-sid="[a-z0-9]+"/);
  assert.match(edit, /data-bid="[a-z0-9]+"/);
  assert.match(edit, /data-field="text"/);
  assert.match(edit, /data-label="Big welcome · Welcome to X"/);
  assert.match(renderPage(cleanDoc({ sections: [{ blocks: [] }, { blocks: [] }] }).doc, {}, {}, { edit: true }).html, /data-label="Section 2"/, 'no heading and no kind: “Section N”');
  assert.match(renderPage(buildTemplate('kids', { church: 'X' }), {}, {}, { edit: true }).html, /data-label="Classes for every age"/, 'a section is named by its first heading');
  assert.match(edit, /data-label="Heading"/);
  // (Editing also draws a labelled spot where a picture block has no photo; the published page draws nothing there.)
  const noSpots = edit.replace(/<figure class="b b-image shape-[a-z0-9-]+" data-bid="[^"]*" data-label="[^"]*"><div class="img-spot"[^>]*>.*?<\/div><\/figure>/g, '');
  assert.equal(noSpots.replace(/ data-(sid|bid|field|label|col)="[^"]*"/g, ''), plain.replace(/<figure class="b b-image shape-[a-z0-9-]+"><\/figure>/g, ''), 'edit mode adds those attributes and nothing else');
});

test('renderer: heading levels never skip, with one H1 per page', () => {
  for (const id of Object.keys(PAGE_TEMPLATES)) {
    const { html } = renderPage(buildTemplate(id, { church: 'X', campus: 'Y' }));
    const levels = [...html.matchAll(/<h([1-6])[ >]/g)].map((m) => Number(m[1]));
    assert.equal(levels.filter((l) => l === 1).length, 1, `${id}: one H1`);
    assert.equal(levels[0], 1, `${id}: the page starts with it`);
    for (let i = 1; i < levels.length; i++) assert.ok(levels[i] <= levels[i - 1] + 1, `${id}: ${levels.join(',')}`);
  }
});

test('renderer: the same document gives the same HTML, with no clock or randomness', () => {
  const doc = buildTemplate('plan-your-visit', { church: 'X' });
  assert.equal(renderPage(doc).html, renderPage(structuredClone(doc)).html);
  assert.deepEqual(renderPage(null), { html: '', css: '' });
});

// ---------------------------------------------------------------- the default theme

test('site.css: every colour scheme passes WCAG AA for text, links, buttons and borders', () => {
  const css = fs.readFileSync(fileURLToPath(new URL('../public/site/site.css', import.meta.url)), 'utf8');
  const schemes = [...css.matchAll(/\.scheme-(\w+)\s*\{([^}]*)\}/g)];
  assert.deepEqual(schemes.map((m) => m[1]).sort(), ['accent', 'alt', 'brand', 'dark', 'light']);
  for (const m of schemes) {
    const t = Object.fromEntries([...m[2].matchAll(/--c-([\w-]+):\s*(#[0-9a-f]{6})/gi)].map((x) => [x[1], x[2]]));
    const need = [['text', 'bg', 4.5], ['muted', 'bg', 4.5], ['muted', 'surface', 4.5], ['text', 'surface', 4.5], ['link', 'bg', 4.5], ['on-primary', 'primary', 4.5], ['primary', 'bg', 3], ['line', 'bg', 3]];
    for (const [a, b, min] of need) assert.ok(contrast(t[a], t[b]) >= min, `${m[1]}: ${a} on ${b} is ${contrast(t[a], t[b]).toFixed(2)}`);
  }
  assert.ok(!/@import|url\(\s*['"]?https?:|expression\(/i.test(css), 'no outside requests from the stylesheet');
  // A cover over a background photo reuses the dark and light colours; the copies must not drift from the schemes.
  const body = (sel) => css.match(new RegExp(`${sel.replace(/[.]/g, '\\.')}\\s*\\{([^}]*)\\}`))[1].replace(/\s+/g, ' ').trim();
  assert.equal(body('.sec.bg-black'), body('.scheme-dark'));
  assert.equal(body('.sec.bg-white'), body('.scheme-light'));
});
