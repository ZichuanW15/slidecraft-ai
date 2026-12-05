const DATABASE = 'slidecraft-conversations-v1';
const STORE = 'conversations';
const MAX_SESSIONS = 20;

export function createSessionStore(indexedDb = globalThis.indexedDB) {
  const memory = new Map();
  let databasePromise;
  let persistent = !!indexedDb;

  async function database() {
    if (!indexedDb || !persistent) return null;
    if (!databasePromise) databasePromise = new Promise((resolve, reject) => {
      const request = indexedDb.open(DATABASE, 1);
      request.onupgradeneeded = () => request.result.createObjectStore(STORE, { keyPath: 'id' });
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    }).catch(() => { persistent = false; return null; });
    return databasePromise;
  }

  async function all() {
    const db = await database();
    if (!db) return [...memory.values()].sort((a, b) => b.updatedAt - a.updatedAt);
    return new Promise((resolve, reject) => {
      const request = db.transaction(STORE, 'readonly').objectStore(STORE).getAll();
      request.onsuccess = () => resolve(request.result.sort((a, b) => b.updatedAt - a.updatedAt));
      request.onerror = () => reject(request.error);
    });
  }

  async function put(session) {
    const db = await database();
    if (!db) { memory.set(session.id, structuredClone(session)); return; }
    await new Promise((resolve, reject) => {
      const transaction = db.transaction(STORE, 'readwrite');
      transaction.objectStore(STORE).put(session);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
    });
    const sessions = await all();
    for (const old of sessions.slice(MAX_SESSIONS)) await remove(old.id);
  }

  async function remove(id) {
    const db = await database();
    if (!db) { memory.delete(id); return; }
    await new Promise((resolve, reject) => {
      const transaction = db.transaction(STORE, 'readwrite');
      transaction.objectStore(STORE).delete(id);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
    });
  }

  return { all, put, remove, get persistent() { return persistent; } };
}
