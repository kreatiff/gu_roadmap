import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildDigestDoc, buildDigestMessage } from './digestWriter.js';

const period = { from: '2026-12-01T00:00:00Z', to: '2026-12-15T00:00:00Z' };
const facts = {
  openDiscussions: [], resolvedDiscussions: [], notProceeding: [], added: [], removed: [],
  stageMoves: [{ item: 'Search', from: 'Idea', to: 'Planned' }],
  notes: [{ item: 'Search', text: 'A', date: '2026-12-02T20:00:00Z' }],
  shortened: 0, omittedNotes: 0,
};
const reply = { sections: [{ heading: 'Moves', items: ['**Search** moved', '  ', 4] }, { heading: 'Empty', items: [] }] };
const texts = (node) => (node.text ? [node.text] : (node.content ?? []).flatMap(texts));

describe('buildDigestDoc', () => {
  it('starts with counts from the facts, then the usable sections as headings and bullets', () => {
    const doc = buildDigestDoc(reply, facts, period);
    assert.deepEqual(texts(doc), ['1 Dec 2026 to 15 Dec 2026: 1 stage move, 1 note.', 'Moves', 'Search moved']);
    assert.deepEqual(doc.content.map((n) => n.type), ['paragraph', 'heading', 'bulletList']);
  });
  it('says when content was cut, and still counts the notes left out', () => {
    const [counts, notice] = texts(buildDigestDoc(reply, { ...facts, omittedNotes: 2, shortened: 1 }, period));
    assert.match(counts, /3 notes/);
    assert.match(notice, /2 oldest notes were left out and some long text was shortened/);
  });
  it('returns null for a reply with nothing usable', () => {
    for (const bad of [null, {}, { sections: 'x' }, { sections: [{ heading: 'A', items: [] }] }]) {
      assert.equal(buildDigestDoc(bad, facts, period), null);
    }
  });
});

describe('buildDigestMessage', () => {
  it('sends the chosen format, requests and Brisbane dates, without empty sections', () => {
    const msg = JSON.parse(buildDigestMessage(facts, { tone: 'direct', length: 'brief', layout: 'by_item', instructions: 'Use questions' }));
    assert.equal(msg.requests, 'Use questions');
    assert.match(msg.format.layout, /roadmap item/);
    assert.deepEqual(Object.keys(msg.facts), ['stageMoves', 'notes']);
    assert.equal(msg.facts.notes[0].date, '3 Dec 2026');
  });
});
