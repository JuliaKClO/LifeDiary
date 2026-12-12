import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('local entry point uses an existing offline module', async () => {
  const page = await readFile(new URL('../web/index.html', import.meta.url), 'utf8');
  assert.match(page, /type="module" src="app.js"/);
  assert.doesNotMatch(page, /<script[^>]+src="https?:/);
  const entry = await readFile(new URL('../web/app.js', import.meta.url), 'utf8');
  assert.ok(entry.trim().length);
});
