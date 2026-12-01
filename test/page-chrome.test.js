// A page that is left while it is still loading must not write the Hub's shared header (title and buttons)
// afterwards: that would replace the header of the page the person moved to. Pages therefore check
// `el.isConnected` after their last `await` and before `setTitle(`. This scans the source for the pattern.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = path.join(import.meta.dirname, '..', 'public', 'js');
const files = [
  ...fs.readdirSync(path.join(root, 'pages')).map((f) => path.join('pages', f)),
  ...fs.readdirSync(path.join(root, 'website')).map((f) => path.join('website', f)),
  // Shared page code at the top of public/js (app.js defines setTitle; the member app has its own header).
  ...fs.readdirSync(path.join(root, 'member')).map((f) => path.join('member', f)),
  ...fs.readdirSync(root).filter((f) => f !== 'app.js'),
].filter((f) => f.endsWith('.js') && !fs.statSync(path.join(root, f)).isDirectory());

// Top-level blocks start in column 0 with a function declaration; within one, a setTitle after an await
// needs an isConnected check (or the member app's `seq` check) between the last await before it and the setTitle itself.
export function unguarded(src) {
  const bad = [];
  let lastAwait = -1;
  let guarded = false;
  src.split('\n').forEach((line, i) => {
    if (/^(export\s+)?(default\s+)?(async\s+)?function\b/.test(line)) { lastAwait = -1; guarded = false; }
    if (/\bisConnected\b|!==\s*seq\b/.test(line)) guarded = true;
    if (/\bsetTitle\(/.test(line) && !/^\s*(import|export)\b/.test(line) && lastAwait >= 0 && !guarded) bad.push(i + 1);
    if (/\breturn\b.*\bawait\b/.test(line)) lastAwait = -1; // leaves the function
    else if (/\bawait\b/.test(line)) { lastAwait = i; guarded = false; }
  });
  return bad;
}

test('pages check they are still on screen before writing the shared header after an await', () => {
  const found = [];
  for (const f of files) for (const n of unguarded(fs.readFileSync(path.join(root, f), 'utf8'))) found.push(`${f}:${n}`);
  assert.deepEqual(found, [], `setTitle after an await without an el.isConnected check: ${found.join(', ')}`);
});

test('the scan itself flags the bad pattern and accepts the guarded one', () => {
  assert.deepEqual(unguarded('async function a(el) {\n  const x = await get();\n  setTitle("A");\n}'), [3]);
  assert.deepEqual(unguarded('async function a(el) {\n  const x = await get();\n  if (!el.isConnected) return;\n  setTitle("A");\n}'), []);
  assert.deepEqual(unguarded('async function a(el) {\n  setTitle("A");\n  await get();\n}'), []);
});
