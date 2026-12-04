import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { actionNames, e2eCatalog, hostNames, selectCases } from '../scripts/bench-compat/matrix.mjs';
import { serveFixture } from '../scripts/bench-compat/fixture-server.mjs';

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
