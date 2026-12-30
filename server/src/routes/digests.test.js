import { describe, it, before, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { useMemory } from '../testing/memoryContainers.js';

process.env.AI_PROJECT_ENDPOINT = 'https://ai.test';
process.env.AI_PROJECT_API_KEY = 'key';

describe('digest routes', () => {
  const options = { tone: 'neutral', length: 'brief', layout: 'by_change', instructions: '' };
  const from = new Date(Date.now() - 86_400_000).toISOString();
  const doc = (text) => JSON.stringify({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] });
  const realFetch = globalThis.fetch;
  let app, db, digests, revisions, user, ai;

  const inject = (method, url, payload) => app.inject({ method, url: `/digests${url}`, payload });
  const create = () => inject('POST', '', { from, options });
  const marker = async () => (await inject('GET', '')).json().lastPeriodTo;

  before(async () => {
    db = await import('../db.js');
    const { default: Fastify } = await import('fastify');
    app = Fastify();
    app.decorateRequest('jwtVerify', async () => user);
    await app.register((await import('./digests.js')).default, { prefix: '/digests' });
  });
  after(async () => { globalThis.fetch = realFetch; await app.close(); });

  beforeEach(() => {
    user = { sub: 'u1', role: 'super_admin' };
    ai = { calls: 0, content: JSON.stringify({ sections: [{ heading: 'New', items: ['Search was added'] }] }) };
    globalThis.fetch = async () => {
      ai.calls++;
      await ai.during?.();
      return new Response(JSON.stringify({ choices: [{ message: { content: ai.content } }] }), { status: ai.status ?? 200 });
    };
    digests = useMemory(db.digestsContainer, (rows, { parameters }) => rows.filter((d) => d.userId === parameters[0].value));
    revisions = useMemory(db.revisionsContainer, (rows) => rows);
    const features = useMemory(db.featuresContainer, (rows) => rows);
    useMemory(db.stagesContainer, (rows) => rows);
    useMemory(db.featureNotesContainer, (rows) => rows);
    features.set('f1', { id: 'f1', title: 'Search', stage_name: 'Idea' });
    revisions.set('r1', { id: 'r1', featureId: 'f1', changed_at: new Date(Date.now() - 1000).toISOString(), changes: { action: 'created' } });

    // Cosmos items are addressed by partition as well as id
    const { item } = db.digestsContainer;
    db.digestsContainer.item = (id, partition) => item(digests.get(id)?.userId === partition ? id : 'missing');
  });

  it('is for super admins only', async () => {
    user.role = 'admin';
    for (const [method, url] of [['GET', ''], ['POST', ''], ['POST', '/preview'], ['GET', '/x'], ['DELETE', '/x']]) {
      assert.equal((await inject(method, url, method === 'POST' ? { options } : undefined)).statusCode, 403, `${method} ${url}`);
    }
  });

  it('previews counts without calling the AI', async () => {
    const res = await inject('POST', '/preview', { from });
    assert.equal(res.json().counts.added, 1);
    assert.equal(ai.calls, 0);
  });

  it('saves a draft that does not move the marker, and keeps stored facts on the server', async () => {
    const res = await create();
    assert.equal(res.statusCode, 201);
    assert.equal(res.json().status, 'draft');
    assert.match(res.json().content, /Search was added/);
    assert.equal(res.json().facts, undefined);
    assert.equal(digests.size, 1);
    assert.equal(await marker(), null);
  });

  it('starts the next digest where the last final one ended', async () => {
    assert.equal((await inject('POST', '/preview', {})).statusCode, 400);
    const first = (await create()).json();
    await inject('POST', `/${first.id}/finalise`);
    assert.equal(await marker(), first.periodTo);
    const next = (await inject('POST', '/preview', {})).json();
    assert.equal(next.from, first.periodTo);
    assert.equal(next.counts.added, 0);
    await inject('DELETE', `/${first.id}`);
    assert.equal(await marker(), null);
  });

  it("does not reveal or change another user's digest", async () => {
    const { id } = (await create()).json();
    const before = digests.get(id);
    user = { sub: 'u2', role: 'super_admin' };
    assert.deepEqual((await inject('GET', '')).json().digests, []);
    for (const [method, url, body] of [
      ['GET', `/${id}`], ['PUT', `/${id}`, { title: 'x', content: doc('x') }], ['POST', `/${id}/regenerate`, { options }],
      ['POST', `/${id}/finalise`], ['DELETE', `/${id}`],
    ]) {
      assert.equal((await inject(method, url, body)).statusCode, 404, `${method} ${url}`);
    }
    assert.equal(digests.get(id), before);
  });

  it('saves nothing when the AI fails or replies with something unusable', async () => {
    ai.status = 500;
    assert.equal((await create()).statusCode, 502);
    Object.assign(ai, { status: 200, content: '{"sections":[]}' });
    assert.equal((await create()).statusCode, 502);
    assert.equal(digests.size, 0);
  });

  it('does not call the AI when nothing happened', async () => {
    revisions.clear();
    assert.equal((await create()).statusCode, 422);
    assert.equal(ai.calls, 0);
  });

  it('rejects bad dates and unknown options', async () => {
    for (const bad of ['nonsense', new Date(Date.now() + 86_400_000).toISOString()]) {
      assert.equal((await inject('POST', '/preview', { from: bad })).statusCode, 400);
    }
    assert.equal((await inject('POST', '', { from, options: { ...options, tone: 'rude' } })).statusCode, 400);
  });

  it('saves edits, and rejects content that is not a document', async () => {
    const { id } = (await create()).json();
    const saved = (await inject('PUT', `/${id}`, { title: ' Weekly ', content: doc('Mine') })).json();
    assert.equal(saved.title, 'Weekly');
    assert.equal(saved.content, doc('Mine'));
    assert.equal((await inject('PUT', `/${id}`, { title: 'x', content: '<p>hi</p>' })).statusCode, 400);
  });

  it('regenerates a draft from its original facts, but never a final digest', async () => {
    const { id } = (await create()).json();
    revisions.clear();
    ai.content = JSON.stringify({ sections: [{ heading: 'Again', items: ['Rewritten'] }] });
    const rewritten = (await inject('POST', `/${id}/regenerate`, { options: { ...options, tone: 'direct' } })).json();
    assert.match(rewritten.content, /1 new item.*Rewritten/);
    assert.equal(rewritten.options.tone, 'direct');
    await inject('POST', `/${id}/finalise`);
    assert.equal((await inject('POST', `/${id}/regenerate`, { options })).statusCode, 409);
  });

  it('does not overwrite edits saved while the AI was rewriting', async () => {
    const { id } = (await create()).json();
    ai.during = () => inject('PUT', `/${id}`, { title: 'Edited', content: doc('Edited') });
    assert.equal((await inject('POST', `/${id}/regenerate`, { options })).statusCode, 409);
    assert.equal(digests.get(id).content, doc('Edited'));
  });
});
