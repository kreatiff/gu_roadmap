import { v4 as uuidv4 } from 'uuid';
import { requireSuperAdmin } from '../auth.js';
import { config } from '../config.js';
import { digestsContainer, featuresContainer, featureNotesContainer, revisionsContainer, stagesContainer } from '../db.js';
import { callAzureOpenAI } from '../lib/azureOpenAI.js';
import { collectDigestFacts, countFacts, isEmptyFacts, limitFacts } from '../lib/digestChanges.js';
import { DIGEST_OPTIONS, DIGEST_SYSTEM_PROMPT, buildDigestDoc, buildDigestMessage, formatDay } from '../lib/digestWriter.js';

const optionsSchema = {
  type: 'object',
  required: ['tone', 'length', 'layout'],
  additionalProperties: false,
  properties: {
    tone: { type: 'string', enum: DIGEST_OPTIONS.tone },
    length: { type: 'string', enum: DIGEST_OPTIONS.length },
    layout: { type: 'string', enum: DIGEST_OPTIONS.layout },
    instructions: { type: 'string', maxLength: 1000 },
  },
};
const fromSchema = { type: 'string', maxLength: 40 };
const aiRateLimit = { rateLimit: { max: 5, timeWindow: '1 minute' } };

const isTiptapDoc = (content) => {
  try {
    return JSON.parse(content)?.type === 'doc';
  } catch {
    return false;
  }
};

/**
 * Meeting digests. Each belongs to the super admin who made it: the container is
 * partitioned by userId, which always comes from the session, so another person's
 * digest is simply not found.
 */
export default async function digestRoutes(fastify, options) {
  fastify.addHook('preHandler', requireSuperAdmin);

  const sendError = (reply, code, error) => reply.code(code).send({ error });
  const aiNotConfigured = (reply) => sendError(reply, 503, 'Azure OpenAI completions are not configured on the server.');
  const aiFailed = (reply) => sendError(reply, 502, 'The AI could not write the digest. Nothing was saved. Please try again.');

  // The stored facts are only needed on the server, for regenerating
  const toClient = ({ facts, _rid, _self, _etag, _attachments, _ts, ...digest }) => digest;

  const fetchAll = async (container, query, parameters = [], queryOptions = { enableCrossPartitionQuery: true }) =>
    (await container.items.query({ query, parameters }, queryOptions).fetchAll()).resources;

  const listDigests = (userId) =>
    fetchAll(
      digestsContainer,
      'SELECT c.id, c.title, c.status, c.periodFrom, c.periodTo, c.options, c.createdAt, c.updatedAt FROM c WHERE c.userId = @userId ORDER BY c.createdAt DESC',
      [{ name: '@userId', value: userId }],
      { partitionKey: userId }
    );

  // Where the next digest starts. Derived from final digests, so it cannot drift.
  const lastPeriodTo = (digests) =>
    digests.filter((d) => d.status === 'final').reduce((max, d) => (!max || d.periodTo > max ? d.periodTo : max), null);

  async function readOr404(request, reply) {
    try {
      const { resource } = await digestsContainer.item(request.params.id, request.user.sub).read();
      if (resource) return resource;
    } catch (err) {
      if (err.code !== 404) throw err;
    }
    sendError(reply, 404, 'Digest not found');
    return null;
  }

  async function patchDigest(digest, values, requestOptions) {
    const ops = Object.entries({ ...values, updatedAt: new Date().toISOString() })
      .map(([key, value]) => ({ op: 'set', path: `/${key}`, value }));
    const { resource } = await digestsContainer.item(digest.id, digest.userId).patch(ops, requestOptions);
    return toClient(resource);
  }

  // Returns { from, to }, or sends a 400 and returns null. Without `from`, continues from the last final digest.
  async function resolvePeriod(request, reply) {
    const to = new Date();
    const requested = request.body.from ?? lastPeriodTo(await listDigests(request.user.sub));
    if (!requested) {
      sendError(reply, 400, 'You have no finalised digest yet, so choose a start date.');
      return null;
    }
    const from = new Date(requested);
    if (Number.isNaN(from.getTime()) || from >= to) {
      sendError(reply, 400, 'The start date must be a valid date in the past.');
      return null;
    }
    return { from: from.toISOString(), to: to.toISOString() };
  }

  async function collect({ from, to }) {
    const start = [{ name: '@from', value: from }];
    const [features, stages, revisions, notes] = await Promise.all([
      fetchAll(featuresContainer, 'SELECT c.id, c.title, c.stage_name, c.rejection_reason FROM c'),
      fetchAll(stagesContainer, 'SELECT c.id, c.name, c.slug, c.is_rejection_stage FROM c'),
      fetchAll(revisionsContainer, 'SELECT * FROM c WHERE c.changed_at > @from', start),
      fetchAll(
        featureNotesContainer,
        "SELECT * FROM c WHERE c.createdAt > @from OR c.updatedAt > @from OR c.discussion.status = 'open'",
        start
      ),
    ]);
    return collectDigestFacts({ features, stages, revisions, notes, from, to });
  }

  // Returns the document as a JSON string, or null if the AI failed
  async function write(facts, digestOptions, period, request) {
    try {
      const reply = await callAzureOpenAI(DIGEST_SYSTEM_PROMPT, buildDigestMessage(facts, digestOptions), request);
      const doc = buildDigestDoc(reply, facts, period);
      if (doc) return JSON.stringify(doc);
      request.log.error('Azure OpenAI digest response had no usable sections');
    } catch (err) {
      request.log.error(err, 'Error generating digest');
    }
    return null;
  }

  // ── GET / : my digests, newest first ──────────────────────────────────────────
  fastify.get('/', async (request) => {
    const digests = await listDigests(request.user.sub);
    return { digests, lastPeriodTo: lastPeriodTo(digests), aiConfigured: config.ai.configured };
  });

  // ── POST /preview : what a period contains, without calling the AI ────────────
  fastify.post('/preview', {
    schema: { body: { type: 'object', properties: { from: fromSchema } } },
  }, async (request, reply) => {
    const period = await resolvePeriod(request, reply);
    if (!period) return reply;
    return { ...period, counts: countFacts(await collect(period)) };
  });

  // ── POST / : generate and save a draft ────────────────────────────────────────
  fastify.post('/', {
    config: aiRateLimit,
    schema: { body: { type: 'object', required: ['options'], properties: { from: fromSchema, options: optionsSchema } } },
  }, async (request, reply) => {
    if (!config.ai.configured) return aiNotConfigured(reply);
    const period = await resolvePeriod(request, reply);
    if (!period) return reply;

    const collected = await collect(period);
    if (isEmptyFacts(collected)) {
      return sendError(reply, 422, 'Nothing has changed in this period and there are no open discussion points.');
    }
    const facts = limitFacts(collected);
    const content = await write(facts, request.body.options, period, request);
    if (!content) return aiFailed(reply);

    const { resource } = await digestsContainer.items.create({
      id: uuidv4(),
      userId: request.user.sub,
      title: `Digest ${formatDay(period.to)}`,
      status: 'draft',
      periodFrom: period.from,
      periodTo: period.to,
      options: request.body.options,
      content,
      facts,
      createdAt: period.to,
      updatedAt: period.to,
      finalisedAt: null,
    });
    return reply.code(201).send(toClient(resource));
  });

  // ── GET /:id ──────────────────────────────────────────────────────────────────
  fastify.get('/:id', async (request, reply) => {
    const digest = await readOr404(request, reply);
    return digest ? toClient(digest) : reply;
  });

  // ── PUT /:id : save edits ─────────────────────────────────────────────────────
  fastify.put('/:id', {
    schema: {
      body: {
        type: 'object',
        required: ['title', 'content'],
        properties: {
          title: { type: 'string', maxLength: 200, pattern: '\\S' },
          content: { type: 'string', maxLength: 500_000 },
        },
      },
    },
  }, async (request, reply) => {
    const { title, content } = request.body;
    if (!isTiptapDoc(content)) return sendError(reply, 400, 'The digest content is not in the expected format.');
    const digest = await readOr404(request, reply);
    if (!digest) return reply;
    return patchDigest(digest, { title: title.trim(), content });
  });

  // ── POST /:id/regenerate : rewrite a draft from the same facts ────────────────
  fastify.post('/:id/regenerate', {
    config: aiRateLimit,
    schema: { body: { type: 'object', required: ['options'], properties: { options: optionsSchema } } },
  }, async (request, reply) => {
    if (!config.ai.configured) return aiNotConfigured(reply);
    const digest = await readOr404(request, reply);
    if (!digest) return reply;
    if (digest.status === 'final') return sendError(reply, 409, 'A final digest cannot be regenerated.');

    const period = { from: digest.periodFrom, to: digest.periodTo };
    const content = await write(digest.facts, request.body.options, period, request);
    if (!content) return aiFailed(reply);

    try {
      // The AI call is slow: do not overwrite edits saved elsewhere in the meantime
      return await patchDigest(digest, { content, options: request.body.options }, {
        accessCondition: { type: 'IfMatch', condition: digest._etag },
      });
    } catch (err) {
      if (err.code === 412) return sendError(reply, 409, 'This digest was changed somewhere else while it was being rewritten. Reload the page to see it.');
      throw err;
    }
  });

  // ── POST /:id/finalise : the next digest starts where this one ends ───────────
  fastify.post('/:id/finalise', async (request, reply) => {
    const digest = await readOr404(request, reply);
    if (!digest) return reply;
    if (digest.status === 'final') return toClient(digest);
    return patchDigest(digest, { status: 'final', finalisedAt: new Date().toISOString() });
  });

  // ── DELETE /:id ───────────────────────────────────────────────────────────────
  fastify.delete('/:id', async (request, reply) => {
    const digest = await readOr404(request, reply);
    if (!digest) return reply;
    await digestsContainer.item(digest.id, digest.userId).delete();
    return { ok: true };
  });
}
