import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { collectDigestFacts, countFacts, isEmptyFacts, limitFacts, TEXT_MAX } from './digestChanges.js';

const FROM = '2026-12-01T00:00:00.000Z';
const TO = '2026-12-15T00:00:00.000Z';
const BEFORE = '2026-11-20T00:00:00.000Z';
const D1 = '2026-12-02T00:00:00.000Z';
const D2 = '2026-12-03T00:00:00.000Z';

const stages = [
  { id: 's1', name: 'Idea', slug: 'idea' },
  { id: 's2', name: 'Planned', slug: 'planned' },
  { id: 's3', name: 'Building', slug: 'building' },
  { id: 'sx', name: 'Declined', slug: 'declined', is_rejection_stage: true },
];
const feature = { id: 'f1', title: 'Search', stage_name: 'Building' };
const rev = (at, changes, featureId = 'f1') => ({ featureId, changed_at: at, changes });
const move = (at, from, to, names = {}) => rev(at, { action: 'updated', fields: { stage_id: { old: from, new: to, ...names } } });
const note = (extra) => ({ id: 'n', featureId: 'f1', content: 'Text', authorName: 'Jo', createdAt: D1, updatedAt: null, edited: false, ...extra });
const collect = (input) => collectDigestFacts({ features: [feature], revisions: [], notes: [], stages, from: FROM, to: TO, ...input });

describe('stage moves', () => {
  it('collapses several moves into one, whatever order they arrive in', () => {
    const facts = collect({ revisions: [move(D2, 's2', 's3'), move(D1, 's1', 's2')] });
    assert.deepEqual(facts.stageMoves, [{ item: 'Search', from: 'Idea', to: 'Building' }]);
  });
  it('drops a move that was reversed', () => {
    assert.ok(isEmptyFacts(collect({ revisions: [move(D1, 's1', 's2'), move(D2, 's2', 's1')] })));
  });
  it('excludes the start of the period and includes the end, so digests never overlap', () => {
    assert.equal(collect({ revisions: [move(FROM, 's1', 's2')] }).stageMoves.length, 0);
    assert.equal(collect({ revisions: [move(TO, 's1', 's2')] }).stageMoves.length, 1);
  });
  it('uses recorded names, then current stages, then says the stage was deleted', () => {
    assert.equal(collect({ revisions: [move(D1, 'gone', 's2', { old_name: 'Backlog' })] }).stageMoves[0].from, 'Backlog');
    assert.equal(collect({ revisions: [move(D1, 'gone', 's2')] }).stageMoves[0].from, 'a deleted stage');
  });
  it('understands moves made by changing the status', () => {
    const facts = collect({ revisions: [rev(D1, { action: 'updated', fields: { status: { old: 'idea', new: 'planned' } } })] });
    assert.deepEqual(facts.stageMoves, [{ item: 'Search', from: 'Idea', to: 'Planned' }]);
  });
  it('reports a move into a rejection stage as not proceeding, with the reason', () => {
    const facts = collect({
      features: [{ ...feature, stage_name: 'Declined', rejection_reason: '<p>Too costly</p>' }],
      revisions: [move(D1, 's1', 'sx')],
    });
    assert.deepEqual(facts.notProceeding, [{ item: 'Search', from: 'Idea', stage: 'Declined', reason: 'Too costly' }]);
    assert.equal(facts.stageMoves.length, 0);
  });
});

describe('new and removed items', () => {
  const created = rev(D1, { action: 'created', title: 'Search' });
  const deleted = rev(D2, { action: 'deleted', title: 'Search', stage_name: 'Idea' });
  it('reports a new item once, with its current stage', () => {
    const facts = collect({ revisions: [created, move(D2, 's1', 's3')] });
    assert.deepEqual(facts.added, [{ item: 'Search', stage: 'Building', date: D1 }]);
    assert.equal(facts.stageMoves.length, 0);
  });
  it('reports a removed item from its final log entry', () => {
    assert.deepEqual(collect({ features: [], revisions: [deleted] }).removed, [{ item: 'Search', stage: 'Idea', date: D2 }]);
  });
  it('ignores an item created and deleted within the period', () => {
    assert.ok(isEmptyFacts(collect({ features: [], revisions: [created, deleted] })));
  });
});

describe('notes and discussion points', () => {
  it('keeps open discussion points from before the period, marked as carried over', () => {
    const discussion = { status: 'open' };
    const facts = collect({ notes: [note({ createdAt: BEFORE, discussion }), note({ discussion })] });
    assert.deepEqual(facts.openDiscussions.map((d) => d.carriedOver), [true, false]);
    assert.equal(facts.notes.length, 0);
  });
  it('reports resolutions by when they were resolved', () => {
    const resolved = (resolvedAt) => note({ createdAt: BEFORE, discussion: { status: 'resolved', resolution: 'Agreed', resolvedByName: 'Sam', resolvedAt } });
    const facts = collect({ notes: [resolved(D1), resolved(BEFORE)] });
    assert.equal(facts.resolvedDiscussions.length, 1);
    assert.equal(facts.resolvedDiscussions[0].resolution, 'Agreed');
  });
  it('includes notes written or edited in the period only', () => {
    const facts = collect({ notes: [note(), note({ createdAt: BEFORE, updatedAt: D2, edited: true }), note({ createdAt: BEFORE })] });
    assert.deepEqual(facts.notes.map((n) => [n.date, n.edited]), [[D2, true], [D1, undefined]]);
  });
});

describe('limits', () => {
  it('shortens long text and says so', () => {
    const facts = collect({ notes: [note({ content: 'x'.repeat(TEXT_MAX + 10) })] });
    assert.equal(facts.notes[0].text.length, TEXT_MAX);
    assert.equal(facts.shortened, 1);
  });
  it('drops the oldest notes first, and nothing else, until the facts fit', () => {
    const facts = collect({
      revisions: [move(D1, 's1', 's2')],
      notes: [note({ content: 'new'.repeat(200), createdAt: D2 }), note({ content: 'old'.repeat(200) })],
    });
    const limited = limitFacts(facts, JSON.stringify(facts).length - 100);
    assert.equal(limited.omittedNotes, 1);
    assert.ok(limited.notes[0].text.startsWith('new'));
    assert.equal(countFacts(limited).stageMoves, 1);
    assert.equal(limitFacts(facts), facts);
  });
});
