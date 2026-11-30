// Customise Home: how a saved layout is applied to the cards a person can see. No server, no dates.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { arrange, isStandard, hiddenByDefault, DEFAULT_ORDER, orderFor, blocks, ORDER_FOR, shortRange } from '../public/js/home-layout.js';
import { HOME_CARDS } from '../server/routes/me.js';

const ids = (cards) => cards.map((c) => c.id);

test('the front end and the server know the same cards', () => {
  assert.deepEqual(DEFAULT_ORDER, HOME_CARDS);
});

test('no saved layout is the standard Home', () => {
  const a = arrange(DEFAULT_ORDER, { hidden: hiddenByDefault(DEFAULT_ORDER) });
  assert.deepEqual(ids(a), DEFAULT_ORDER);
  assert.ok(isStandard(a, DEFAULT_ORDER));
});

test('order and hidden are applied; ids the role can’t see are ignored', () => {
  const leaderCards = ['attention', 'services', 'serving', 'away'];
  const a = arrange(leaderCards, { order: ['totals', 'away', 'attendance', 'attention'], hidden: ['attendance', 'serving'] });
  assert.deepEqual(ids(a), ['away', 'attention', 'services', 'serving']);
  assert.deepEqual(a.filter((c) => c.hidden).map((c) => c.id), ['serving']);
  assert.ok(!isStandard(a, leaderCards));
});

test('a card missing from the saved order lands in its default place', () => {
  assert.deepEqual(ids(arrange(DEFAULT_ORDER, { order: ['away', 'services', 'attention'], hidden: [] })), ['away', 'totals', 'glance', 'services', 'serving', 'attendance', 'studies', 'attention']);
  // Its default neighbour was moved: it follows that neighbour.
  assert.deepEqual(ids(arrange(DEFAULT_ORDER, { order: ['services', 'attention', 'serving', 'attendance', 'totals'], hidden: [] })), ['services', 'attention', 'serving', 'attendance', 'studies', 'away', 'totals', 'glance']);
  // With nothing before it in the saved order, a new first card goes to the top.
  assert.equal(ids(arrange(DEFAULT_ORDER, { order: ['services', 'serving'], hidden: [] }))[0], 'attention');
});

test('hidden names only what it lists: new cards stay visible', () => {
  const a = arrange(DEFAULT_ORDER, { order: ['attention'], hidden: ['away'] });
  assert.deepEqual(a.filter((c) => c.hidden).map((c) => c.id), ['away']);
});

test('duplicates in a saved order are shown once', () => {
  assert.deepEqual(ids(arrange(['attention', 'services'], { order: ['services', 'services', 'attention'], hidden: [] })), ['services', 'attention']);
});

test('the standard Home leaves out attendance and totals when glance is there, but a saved layout still shows them', () => {
  assert.deepEqual(hiddenByDefault(DEFAULT_ORDER), ['attendance', 'totals']);
  assert.deepEqual(hiddenByDefault(['attention', 'services', 'attendance']), []);
  assert.ok(!isStandard(arrange(DEFAULT_ORDER, null), DEFAULT_ORDER));
  const saved = arrange(DEFAULT_ORDER, { order: DEFAULT_ORDER, hidden: [] });
  assert.ok(saved.every((c) => !c.hidden));
});

test('standard order per role: staff see the church first, leaders their week first, volunteers their serving', () => {
  assert.deepEqual(orderFor('admin').slice(0, 5), ['attention', 'glance', 'serving', 'services', 'away']);
  assert.deepEqual(orderFor('staff'), orderFor('admin'));
  assert.deepEqual(orderFor('leader'), ['attention', 'serving', 'services', 'away', 'glance']);
  assert.deepEqual(orderFor('volunteer'), ['serving', 'glance']);
  for (const list of Object.values(ORDER_FOR)) assert.ok(list.every((id) => HOME_CARDS.includes(id)), 'every id is one the server accepts');
});

test('blocks: neighbouring cards share a row, wide sections stand alone, and moving a card splits the row', () => {
  assert.deepEqual(blocks(orderFor('staff').filter((id) => !['attendance', 'totals'].includes(id))),
    [{ wide: true, ids: ['attention'] }, { wide: true, ids: ['glance'] }, { wide: false, ids: ['serving', 'services', 'away'] }]);
  assert.deepEqual(blocks(['serving', 'attention', 'services', 'away']).map((b) => b.ids), [['serving'], ['attention'], ['services', 'away']]);
  assert.deepEqual(blocks([]), []);
});

test('shortRange: a compact away range for the Home card', () => {
  assert.equal(shortRange('2026-12-02', '2026-12-09'), 'Dec 2–9');
  assert.equal(shortRange('2026-12-05', '2026-12-05'), 'Dec 5');
  assert.equal(shortRange('2026-12-30', '2027-01-02'), 'Dec 30 – Jan 2');
  assert.equal(shortRange('2026-03-04'), 'Mar 4');
});
