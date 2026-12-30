import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { sameList, jiraLinkChanges, convertLegacyJiraRevision } from './revisions.js';

describe('sameList', () => {
  it('compares contents, reading missing values as empty and legacy JSON strings as lists', () => {
    assert.equal(sameList(undefined, []), true);
    assert.equal(sameList('["a","b"]', ['a', 'b']), true);
    assert.equal(sameList(['a'], ['a', 'b']), false);
  });
  it('only ignores order when asked to', () => {
    assert.equal(sameList(['a', 'b'], ['b', 'a']), false);
    assert.equal(sameList(['a', 'b'], ['b', 'a'], { ignoreOrder: true }), true);
  });
});

describe('jiraLinkChanges', () => {
  it('returns only the fields that changed', () => {
    const feature = { jira_issue_key: 'GU-1', jira_child_keys: ['GU-2'] };
    assert.deepEqual(jiraLinkChanges(feature, { issueKey: 'GU-1', childKeys: [] }), {
      jira_child_keys: { old: ['GU-2'], new: [] },
    });
  });
  it('returns null when nothing changed, treating empty string and missing alike', () => {
    assert.equal(jiraLinkChanges({ jira_issue_key: '' }, { issueKey: undefined, childKeys: [] }), null);
  });
});

describe('convertLegacyJiraRevision', () => {
  const legacy = {
    id: 'r1', feature_id: 'f1', action: 'updated', user_id: 'a@b.c', created_at: '2026-01-01T00:00:00Z',
    changes: { jira_issue_key: { old: null, new: 'GU-1' } }, _etag: 'x',
  };
  it('rewrites the old shape', () => {
    assert.deepEqual(convertLegacyJiraRevision(legacy), {
      id: 'r1', featureId: 'f1', changed_by: 'a@b.c', changed_at: '2026-01-01T00:00:00Z',
      changes: { action: 'updated', fields: { jira_issue_key: { old: null, new: 'GU-1' } } },
    });
  });
  it('leaves standard revisions alone, so the migration can be re-run', () => {
    assert.equal(convertLegacyJiraRevision(convertLegacyJiraRevision(legacy)), null);
  });
});
