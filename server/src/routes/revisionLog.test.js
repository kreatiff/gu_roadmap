import { describe, it, before, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';

// Runs the real route handlers against in-memory containers, to check what each
// admin action writes to feature_revisions. No database or network is used.
Object.assign(process.env, {
  JWT_SECRET: 'x'.repeat(32),
  COOKIE_SECRET: 'x'.repeat(32),
  COSMOS_ENDPOINT: 'https://localhost:1/',
  COSMOS_KEY: Buffer.from('test').toString('base64'),
  COSMOS_DATABASE_ID: 'test',
});

const notFound = () => Object.assign(new Error('Not found'), { code: 404, statusCode: 404 });

// Replaces a Cosmos container's methods with a Map-backed store.
function useMemory(container, runQuery = () => []) {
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
    patch: async (ops) => {
      const next = { ...docs.get(id) };
      for (const { path, value } of ops) next[path.slice(1)] = value;
      docs.set(id, next);
      return { resource: next };
    },
  });
  return docs;
}

describe('revision log', () => {
  let app, db, features, revisions, stages, categories;
  const at = '2026-01-01T00:00:00Z';
  const inject = (method, url, payload) => app.inject({ method, url, payload });
  const logged = () => [...revisions.values()];

  before(async () => {
    db = await import('../db.js');
    const { default: Fastify } = await import('fastify');
    app = Fastify();
    app.decorateRequest('jwtVerify', async () => ({ sub: 'u1', email: 'admin@test', role: 'super_admin' }));
    await app.register((await import('./features.js')).default, { prefix: '/features' });
    await app.register((await import('./stages.js')).default, { prefix: '/stages' });
    await app.register((await import('./categories.js')).default, { prefix: '/categories' });
    await app.register((await import('./jira.js')).default, { prefix: '/jira' });
  });
  after(() => app.close());

  beforeEach(() => {
    const byReference = (rows, { query, parameters = [] }) => {
      const field = /WHERE c\.(stage_id|category_id) = /.exec(query)?.[1];
      const hits = field ? rows.filter((r) => r[field] === parameters[0].value) : [];
      return query.includes('COUNT(1)') ? [hits.length] : hits;
    };
    features = useMemory(db.featuresContainer, byReference);
    revisions = useMemory(db.revisionsContainer);
    stages = useMemory(db.stagesContainer);
    categories = useMemory(db.categoriesContainer);
    useMemory(db.featureNotesContainer);
    useMemory(db.votesContainer);
    useMemory(db.jiraDraftsContainer);
    stages.set('s1', { id: 's1', name: 'Idea', slug: 'idea' });
    stages.set('s2', { id: 's2', name: 'Planned', slug: 'planned' });
    categories.set('c1', { id: 'c1', name: 'Web' });
    categories.set('c2', { id: 'c2', name: 'Mobile' });
    for (const id of ['d1', 'd2']) features.set(id, { id, title: id });
    features.set('f1', {
      id: 'f1', title: 'Search', stage_id: 's1', stage_name: 'Idea', status: 'idea',
      category_id: 'c1', category_name: 'Web', tags: ['x'], dependencies: ['d1', 'd2'], created_at: at, updated_at: at,
    });
  });

  it('logs nothing when a save sends unchanged tags, dependencies and review state', async () => {
    const res = await inject('PUT', '/features/f1', { tags: ['x'], dependencies: ['d2', 'd1'], is_reviewed: false });
    assert.equal(res.statusCode, 200);
    assert.equal(logged().length, 0);
  });

  it('still saves and logs real tag and dependency changes', async () => {
    await inject('PUT', '/features/f1', { tags: ['x', 'y'], dependencies: ['d1'] });
    assert.deepEqual(logged()[0].changes.fields, { dependencies: { updated: true }, tags: { updated: true } });
    assert.deepEqual(features.get('f1').tags, ['x', 'y']);
    assert.deepEqual(features.get('f1').dependencies, ['d1']);
  });

  it('records stage names with a stage move', async () => {
    await inject('PUT', '/features/f1', { stage_id: 's2' });
    assert.deepEqual(logged()[0].changes.fields.stage_id, { old: 's1', new: 's2', old_name: 'Idea', new_name: 'Planned' });
  });

  it('keeps history and records the title when a feature is deleted', async () => {
    revisions.set('r0', { id: 'r0', featureId: 'f1', changes: { action: 'created' } });
    const res = await inject('DELETE', '/features/f1');
    assert.deepEqual(res.json(), { ok: true });
    assert.equal(features.has('f1'), false);
    assert.ok(revisions.has('r0'));
    const entry = logged().at(-1);
    assert.equal(entry.featureId, 'f1');
    assert.equal(entry.changed_by, 'admin@test');
    assert.deepEqual(entry.changes, { action: 'deleted', title: 'Search', stage_name: 'Idea' });
  });

  it('returns 404 and logs nothing when deleting a feature that does not exist', async () => {
    assert.equal((await inject('DELETE', '/features/nope')).statusCode, 404);
    assert.equal(logged().length, 0);
  });

  for (const [kind, from, to, names] of [['stage', 's1', 's2', ['Idea', 'Planned']], ['category', 'c1', 'c2', ['Web', 'Mobile']]]) {
    it(`logs the move when deleting a ${kind} reassigns its features`, async () => {
      const path = kind === 'stage' ? 'stages' : 'categories';
      const res = await inject('DELETE', `/${path}/${from}`, { reassignTo: to });
      assert.equal(res.statusCode, 200);
      assert.equal(features.get('f1')[`${kind}_id`], to);
      assert.equal(logged().length, 1);
      assert.equal(logged()[0].featureId, 'f1');
      assert.deepEqual(logged()[0].changes.fields, {
        [`${kind}_id`]: { old: from, new: to, old_name: names[0], new_name: names[1] },
      });
    });
  }

  it('logs Jira unlinking in the standard shape', async () => {
    Object.assign(features.get('f1'), { jira_issue_key: 'GU-1', jira_child_keys: ['GU-2'] });
    await inject('DELETE', '/jira/link/f1');
    const [entry] = logged();
    assert.equal(entry.featureId, 'f1');
    assert.equal(entry.changed_by, 'admin@test');
    assert.ok(entry.changed_at);
    assert.deepEqual(entry.changes.fields, {
      jira_issue_key: { old: 'GU-1', new: null },
      jira_child_keys: { old: ['GU-2'], new: [] },
    });
  });
});
