import test from 'node:test';
import assert from 'node:assert/strict';
import { installBrowserStorage } from './helpers';

test('storage persists JSON and survives corruption', async () => {
  const storage = installBrowserStorage();
  const storageModule = await import('../src/core/storage');

  assert.equal(storageModule.isPersistent(), true);
  assert.equal(storageModule.writeJson('test.json', { hello: 'world' }), true);
  assert.deepEqual(storageModule.readJson('test.json', {}), { hello: 'world' });

  storage.setItem('broken.json', '{not json');
  assert.deepEqual(storageModule.readJson('broken.json', { safe: true }), { safe: true });

  storageModule.storageRemove('test.json');
  assert.equal(storage.getItem('test.json'), null);
  assert.equal(storageModule.readJson('test.json', { fallback: true }).fallback, true);
});
