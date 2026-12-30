import { v4 as uuidv4 } from 'uuid';

/**
 * Single place that defines the shape of a feature_revisions document, so every
 * writer produces records the history view (and anything reporting on changes) can read.
 *
 * Kept free of database imports so it can be unit tested with plain objects.
 */
export function buildRevision({ featureId, user, at, action = 'updated', fields, ...details }) {
  return {
    id: uuidv4(),
    featureId,
    changed_by: user?.email ?? 'System',
    changed_at: at ?? new Date().toISOString(),
    changes: { action, ...details, ...(fields ? { fields } : {}) },
  };
}

// Some older feature documents hold these lists as JSON strings.
function toList(value) {
  if (Array.isArray(value)) return value;
  if (typeof value !== 'string') return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function sameList(a, b, { ignoreOrder = false } = {}) {
  let left = toList(a);
  let right = toList(b);
  if (ignoreOrder) {
    left = [...left].sort();
    right = [...right].sort();
  }
  return left.length === right.length && left.every((v, i) => v === right[i]);
}

/** Jira link fields that actually differ, or null when nothing changed. */
export function jiraLinkChanges(feature, { issueKey, childKeys }) {
  const fields = {};
  const oldKey = feature.jira_issue_key || null;
  const newKey = issueKey || null;
  const oldChildren = toList(feature.jira_child_keys);
  if (oldKey !== newKey) fields.jira_issue_key = { old: oldKey, new: newKey };
  if (!sameList(oldChildren, childKeys, { ignoreOrder: true })) {
    fields.jira_child_keys = { old: oldChildren, new: childKeys };
  }
  return Object.keys(fields).length > 0 ? fields : null;
}

/**
 * Convert a revision written by the old Jira code (feature_id, created_at, user_id,
 * fields directly under `changes`) to the standard shape. Returns null for documents
 * that are not in the old shape.
 */
export function convertLegacyJiraRevision(doc) {
  if (doc.featureId || !doc.feature_id) return null;
  return {
    id: doc.id,
    featureId: doc.feature_id,
    changed_by: doc.user_id ?? 'System',
    changed_at: doc.created_at,
    changes: { action: doc.action ?? 'updated', fields: doc.changes ?? {} },
  };
}
