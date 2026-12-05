import test from 'node:test';
import assert from 'node:assert/strict';
import { IDBFactory } from 'fake-indexeddb';
import { createSessionStore, migrateLegacyHistory } from '../bundle/session-store.mjs';

function annaStorage() {
  const records = new Map();
  return {
    async get({ key }) { return { ok: true, result: { value: structuredClone(records.get(key)), exists: records.has(key) } }; },
    async set({ key, value }) { records.set(key, structuredClone(value)); return { ok: true, result: { ok: true } }; },
    async delete({ key }) { records.delete(key); return { ok: true, result: { deleted: true } }; },
    async list({ prefix, cursor, limit }) {
      const keys = [...records.keys()].filter(key => key.startsWith(prefix)).sort();
      const start = Number(cursor || 0);
      return { ok: true, result: { items: keys.slice(start, start + limit).map(key => ({ key })), next_cursor: start + limit < keys.length ? String(start + limit) : null } };
    }
  };
}

test('Anna account storage retains independent conversations and rename', async () => {
  const host = annaStorage();
  const first = createSessionStore(host);
  const older = { id: 'a', title: '论文汇报', updatedAt: 1, deck: [{ title: '原标题' }] };
  await first.put(older);
  older.deck[0].title = '被修改';
  await first.put({ id: 'b', title: '新项目', updatedAt: 2, deck: [] });
  const reopened = createSessionStore(host);
  assert.deepEqual((await reopened.all()).map(session => session.id), ['b', 'a']);
  assert.equal((await reopened.get('a')).deck[0].title, '原标题');
  await reopened.put({ ...await reopened.get('a'), title: '新的名称', updatedAt: 3 });
  assert.deepEqual((await first.all()).map(session => session.title), ['新的名称', '新项目']);
  await reopened.remove('b');
  assert.equal((await first.all()).length, 1);
});

test('Anna storage list loads more than one page of history', async () => {
  const store = createSessionStore(annaStorage());
  await Promise.all(Array.from({ length: 105 }, (_, index) => store.put({ id: String(index), title: `对话 ${index}`, updatedAt: index })));
  assert.equal((await store.all()).length, 105);
});

test('Anna storage errors are reported instead of silently falling back to local storage', async () => {
  const store = createSessionStore({ set: async () => ({ ok: false, error: { code: 'state_too_large', message: '空间不足' } }) });
  await assert.rejects(store.put({ id: 'a' }), /空间不足/);
  const missing = createSessionStore({ get: async () => ({ ok: false, error: { code: 'not_found' } }) });
  assert.equal(await missing.get('absent'), null);
});

test('legacy browser conversations migrate into Anna storage and local database is removed', async () => {
  const indexedDb = new IDBFactory();
  const database = await new Promise((resolve, reject) => {
    const request = indexedDb.open('slidecraft-conversations-v1', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('conversations', { keyPath: 'id' });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  await new Promise((resolve, reject) => {
    const transaction = database.transaction('conversations', 'readwrite');
    transaction.objectStore('conversations').put({ id: 'old', title: '旧版作品', updatedAt: 1, deck: [] });
    transaction.oncomplete = resolve;
    transaction.onerror = () => reject(transaction.error);
  });
  database.close();
  const store = createSessionStore(annaStorage());
  assert.equal(await migrateLegacyHistory(store, indexedDb), 1);
  assert.equal((await store.get('old')).title, '旧版作品');
  let recreated = false;
  await new Promise((resolve, reject) => {
    const reopened = indexedDb.open('slidecraft-conversations-v1', 1);
    reopened.onupgradeneeded = () => { recreated = true; };
    reopened.onsuccess = () => { reopened.result.close(); resolve(); };
    reopened.onerror = () => reject(reopened.error);
  });
  assert.equal(recreated, true);
});
