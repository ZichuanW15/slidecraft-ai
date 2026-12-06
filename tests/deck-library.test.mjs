import test from 'node:test';
import assert from 'node:assert/strict';
import { createDeckLibrary, referencedDeckTemplate } from '../bundle/deck-library.mjs';

test('full PPTX template metadata is stored in the Anna account and found by name', async () => {
  const rows = new Map();
  const storage = {
    list: async ({ prefix }) => ({ items: [...rows.keys()].filter(key => key.startsWith(prefix)).map(key => ({ key })) }),
    get: async ({ key }) => ({ exists: rows.has(key), value: rows.get(key) }),
    set: async ({ key, value }) => { rows.set(key, value); return {}; },
    delete: async ({ key }) => { rows.delete(key); return {}; }
  };
  const library = createDeckLibrary(storage);
  const template = { id: 'deck-1', name: '项目汇报', r2Key: 'pptx-key', slideCount: 5, createdAt: 1 };
  await library.put(template);
  assert.deepEqual(await library.list(), [template]);
  assert.equal(referencedDeckTemplate('请以项目汇报为模板做新PPT', await library.list()), template);
  await library.remove(template.id);
  assert.deepEqual(await library.list(), []);
});
