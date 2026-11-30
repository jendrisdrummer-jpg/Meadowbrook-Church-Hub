import test from 'node:test';
import assert from 'node:assert/strict';
import { safeNext } from '../server/auth.js';

// The sign-in "next" address must stay on this site (open-redirect guard).
test('safeNext falls back to / for off-site or tricky addresses', () => {
  for (const bad of ['/\t/x', '/\n/x', '/\r/x', decodeURIComponent('/%09/evil.example/'), '//x', '/\\x', 'https://evil', 'javascript:x', '', null, undefined, 42]) {
    assert.equal(safeNext(bad), '/', JSON.stringify(bad));
  }
});

test('safeNext keeps ordinary same-site paths', () => {
  assert.equal(safeNext('/people/3?tab=a'), '/people/3?tab=a');
  assert.equal(safeNext('/app/#/give'), '/app/#/give');
  assert.equal(safeNext('/'), '/');
});
