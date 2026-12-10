// The builder's static checks on a new app's files, before it is ever opened in Chrome.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isolate } from './helpers/env.mjs';

isolate('harness');
const { staticChecks } = await import('../server/harness.js');

const ui = '<!DOCTYPE html><html><head><meta name="viewport" content="width=device-width"></head><body><main>Hi</main></body></html>';
const files = (manifest) => ({ 'manifest.json': JSON.stringify(manifest), 'ui.html': ui });

test('a manifest with an icon (and no emoji) passes the manifest checks', () => {
  const { problems } = staticChecks(files({ name: 'Star Log', icon: 'star', description: 'Logs stars', kind: 'app' }));
  assert.deepEqual(problems.filter((p) => p.includes('manifest')), []);
});

test('older manifests with an emoji still pass; one with neither is told to add an icon', () => {
  assert.deepEqual(staticChecks(files({ name: 'Old', emoji: 'x', description: 'd', kind: 'app' })).problems.filter((p) => p.includes('manifest')), []);
  const { problems } = staticChecks(files({ name: 'Bare', description: 'd', kind: 'app' }));
  assert.ok(problems.includes('manifest.json is missing "icon"'), problems.join('; '));
});
