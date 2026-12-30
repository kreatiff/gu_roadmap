/**
 * Test helper: lets route tests run the real handlers without a database.
 * Import it before db.js, because it sets the environment config.js requires.
 */
import { randomUUID } from 'node:crypto';

Object.assign(process.env, {
  JWT_SECRET: 'x'.repeat(32),
  COOKIE_SECRET: 'x'.repeat(32),
  COSMOS_ENDPOINT: 'https://localhost:1/',
  COSMOS_KEY: Buffer.from('test').toString('base64'),
  COSMOS_DATABASE_ID: 'test',
});

const notFound = () => Object.assign(new Error('Not found'), { code: 404, statusCode: 404 });

// Replaces a Cosmos container's methods with a Map-backed store. Queries are not
// interpreted: `runQuery(docs, spec)` returns the rows a query should produce.
export function useMemory(container, runQuery = () => []) {
  const docs = new Map();
  const result = (rows) => ({ fetchAll: async () => ({ resources: rows }) });
  Object.defineProperty(container, 'items', {
    configurable: true,
    value: {
      create: async (doc) => { docs.set(doc.id, doc); return { resource: doc }; },
      readAll: () => result([...docs.values()]),
      query: (spec) => result(runQuery([...docs.values()], spec)),
    },
  });
  container.item = (id) => ({
    read: async () => { if (!docs.has(id)) throw notFound(); return { resource: docs.get(id) }; },
    replace: async (doc) => { docs.set(id, doc); return { resource: doc }; },
    delete: async () => { if (!docs.delete(id)) throw notFound(); },
    patch: async (ops, { accessCondition } = {}) => {
      const current = docs.get(id);
      if (accessCondition && accessCondition.condition !== current._etag) {
        throw Object.assign(new Error('Precondition failed'), { code: 412 });
      }
      const next = { ...current, _etag: randomUUID() };
      for (const { path, value } of ops) next[path.slice(1)] = value;
      docs.set(id, next);
      return { resource: next };
    },
  });
  return docs;
}
