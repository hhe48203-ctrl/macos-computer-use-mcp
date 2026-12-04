import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { actionNames, e2eCatalog, hostNames, selectCases } from '../scripts/bench-compat/matrix.mjs';
import { serveFixture } from '../scripts/bench-compat/fixture-server.mjs';
import { runE2e } from '../scripts/bench-compat/driver.mjs';

test('compatibility matrix enumerates the full 40-cell macOS catalog per shared host', () => {
  const catalog = e2eCatalog();
  assert.equal(catalog.length, 120);
  assert.equal(new Set(catalog.map(entry => entry.id)).size, 120);
  for (const host of hostNames) {
    const rows = selectCases(catalog, { hosts: new Set([host]) });
    assert.equal(rows.length, 40);
    for (const delivery of ['background', 'foreground']) {
      const selected = selectCases(rows, { delivery });
      assert.equal(selected.length, 20);
      for (const action of actionNames) {
        const addressing = selected.filter(row => row.action === action).map(row => row.addressing);
        assert.deepEqual(addressing, action === 'drag' ? ['px'] : action === 'editor-save' ? ['ax'] : ['ax', 'px']);
      }
    }
  }
  assert.throws(() => selectCases(catalog, { match: /^does-not-exist$/ }), /No benchmark cases/);
});

test('the shared fixture reports state over its own loopback journal', async () => {
  const html = await readFile(new URL('./fixtures/cua-compat/e2e.html', import.meta.url), 'utf8');
  const fixture = await serveFixture(html);
  try {
    const page = await fetch(fixture.url).then(response => response.text());
    const journal = page.match(/__CUA_E2E_FIXTURE_JOURNAL_URL="([^"]+)"/)?.[1];
    assert.ok(journal);
    assert.equal(await fetch(new URL('/journal', fixture.url), { method: 'POST', body: '{}' })
      .then(response => response.status), 404);
    const state = { 'lbl-last-action': { text: 'last_action=left_click' } };
    assert.equal(await fetch(new URL(journal, fixture.url), { method: 'POST', body: JSON.stringify(state) })
      .then(response => response.status), 200);
    await fixture.ready();
    assert.deepEqual(fixture.journal(), state);
  } finally {
    await fixture.close();
  }
});

test('background AX typing focuses the field and uses a fresh observed index', async () => {
  const calls = [];
  const journal = { 'number-input': { value: '42' } };
  const driver = {
    async element(name) {
      assert.equal(name, 'txt-input');
      calls.push('observe');
      return calls.length === 1 ? { index: 4 } : { index: 8, focused: true };
    },
    async evaluate(code) { calls.push(code); },
    async type(text, options) {
      assert.deepEqual(options, { target: 8 });
      calls.push('type');
      journal['lbl-input-mirror'] = { text: 'mirror=' + text };
    }
  };
  const testCase = e2eCatalog().find(entry => entry.id === 'electron-type-text-ax-background');
  assert.equal(await runE2e(testCase, driver, { journal: () => journal }), true);
  assert.deepEqual(calls, ['observe', "app.performSecondaryAction(4, 'focus')", 'observe', 'type']);
});
