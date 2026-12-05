const PREFIX = 'slidecraft/conversation/';

function result(response) {
  if (response?.ok === false) throw new Error(response.error?.message || response.error?.code || 'Anna 存储失败');
  return response?.result ?? response;
}

export function createSessionStore(storage) {
  if (!storage) throw new Error('需要连接 Anna 才能读取账号历史');
  const key = id => `${PREFIX}${id}`;

  async function get(id) {
    const response = await storage.get({ key: key(id) });
    if (response?.ok === false && response.error?.code === 'not_found') return null;
    const record = result(response);
    return record?.exists === false ? null : record?.value ?? null;
  }

  async function all() {
    const keys = [];
    let cursor;
    do {
      const page = result(await storage.list({ prefix: PREFIX, limit: 100, ...(cursor ? { cursor } : {}) }));
      keys.push(...(page.items || []).map(item => item.key));
      cursor = page.next_cursor;
    } while (cursor);
    const sessions = [];
    for (let i = 0; i < keys.length; i += 10) {
      const batch = await Promise.all(keys.slice(i, i + 10).map(async entry => {
        const record = result(await storage.get({ key: entry }));
        return record?.value;
      }));
      sessions.push(...batch.filter(session => session && typeof session.id === 'string'));
    }
    return sessions.sort((a, b) => b.updatedAt - a.updatedAt);
  }

  async function put(session) {
    result(await storage.set({ key: key(session.id), value: structuredClone(session) }));
  }

  async function remove(id) {
    result(await storage.delete({ key: key(id) }));
  }

  return { all, get, put, remove };
}

export async function migrateLegacyHistory(store, indexedDb = globalThis.indexedDB) {
  if (!indexedDb) return 0;
  const database = await new Promise((resolve, reject) => {
    const request = indexedDb.open('slidecraft-conversations-v1', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('conversations', { keyPath: 'id' });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  let old;
  try {
    old = await new Promise((resolve, reject) => {
      const request = database.transaction('conversations', 'readonly').objectStore('conversations').getAll();
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  } finally { database.close(); }
  for (const session of old) {
    const current = await store.get(session.id);
    if (!current || session.updatedAt > current.updatedAt) await store.put(session);
  }
  await new Promise((resolve, reject) => {
    const request = indexedDb.deleteDatabase('slidecraft-conversations-v1');
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error('请关闭其他已打开的旧版 SlideCraft 页面，再刷新以移除本地历史'));
  });
  return old.length;
}
