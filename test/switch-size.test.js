// On/off switches keep their own size: a broader tick-box rule once shrank every switch in a .toggle-row to 22px,
// so the knob slid out past the track. Read the stylesheet and check every rule that sizes checkboxes leaves .switch alone.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const css = fs.readFileSync(new URL('../public/css/app.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

test('tick-box size rules for rows that hold switches exclude .switch', () => {
  const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(([, , body]) => /(^|;|\s)width\s*:/.test(body));
  for (const [, sel] of rules) {
    for (const part of sel.split(',').map((s) => s.trim())) {
      if (!/(toggle-row|label\.check|cust-main)\b.*input\[type=checkbox\]$/.test(part)) continue;
      assert.fail(`"${part}" sizes every checkbox, switches included; add :not(.switch)`);
    }
  }
});

test('the switch itself is 46 by 28', () => {
  assert.match(css, /\.switch\s*\{[^}]*width:\s*46px;[^}]*height:\s*28px;/);
});
