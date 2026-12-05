import test from 'node:test';
import assert from 'node:assert/strict';
import { indexedDB } from 'fake-indexeddb';
import { createSessionStore } from '../bundle/session-store.mjs';

test('conversation history keeps independent snapshots and restores newest first', async () => {
  const store = createSessionStore(null);
  const older = { id: 'a', title: '论文汇报', updatedAt: 1, deck: [{ title: '原标题' }], messages: [{ who: 'user', text: '制作汇报' }] };
  await store.put(older);
  older.deck[0].title = '被修改';
  await store.put({ id: 'b', title: '新项目', updatedAt: 2, deck: [], messages: [] });
  const sessions = await store.all();
  assert.deepEqual(sessions.map(session => session.id), ['b', 'a']);
  assert.equal(sessions[1].deck[0].title, '原标题');
  await store.remove('a');
  assert.deepEqual((await store.all()).map(session => session.id), ['b']);
});

test('IndexedDB history survives a new store instance', async () => {
  const first = createSessionStore(indexedDB);
  await first.put({ id: 'persistent', title: '论文幻灯片', updatedAt: 3, deck: [{ title: '研究方法' }], messages: [] });
  const second = createSessionStore(indexedDB);
  const restored = await second.all();
  assert.equal(restored.find(session => session.id === 'persistent')?.deck[0].title, '研究方法');
  assert.equal(second.persistent, true);
  await second.remove('persistent');
  assert.equal((await first.all()).length, 0);
});
