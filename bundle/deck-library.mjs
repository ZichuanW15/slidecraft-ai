const PREFIX = 'slidecraft/deck-template/';

function unwrap(response) {
  if (response?.ok === false) throw new Error(response.error?.message || response.error?.code || '模板库操作失败');
  return response?.result ?? response;
}

export function createDeckLibrary(storage) {
  return {
    async list() {
      const entries = [];
      let cursor;
      do {
        const page = unwrap(await storage.list({ prefix: PREFIX, limit: 100, ...(cursor ? { cursor } : {}) }));
        for (const item of page.items || []) {
          const record = unwrap(await storage.get({ key: item.key }));
          if (record?.exists !== false && record?.value?.r2Key) entries.push(record.value);
        }
        cursor = page.next_cursor;
      } while (cursor);
      return entries.sort((a, b) => b.createdAt - a.createdAt);
    },
    async put(template) { unwrap(await storage.set({ key: PREFIX + template.id, value: template })); },
    async remove(id) { unwrap(await storage.delete({ key: PREFIX + id })); }
  };
}

export function referencedDeckTemplate(text, templates) {
  return [...templates].sort((a, b) => b.name.length - a.name.length).find(template => text.includes(template.name)) || null;
}
