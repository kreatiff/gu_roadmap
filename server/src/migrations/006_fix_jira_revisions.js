import { revisionsContainer } from '../db.js';
import { convertLegacyJiraRevision } from '../lib/revisions.js';

/**
 * One-time migration: Jira link/unlink revisions were stored with feature_id,
 * created_at and user_id instead of featureId, changed_at and changed_by, so they
 * never appeared in revision history. Rewrites them in the standard shape.
 *
 * The container is partitioned by /featureId, which cannot be changed in place, so
 * each record is copied to its correct partition before the original is deleted.
 *
 * Idempotent: a copy that already exists is kept and only the original is removed.
 *
 * Usage:
 *   npm run migrate:006
 */
async function run() {
  const { resources } = await revisionsContainer.items.readAll().fetchAll();
  const legacy = resources.map((doc) => [doc, convertLegacyJiraRevision(doc)]).filter(([, fixed]) => fixed);

  let fixedCount = 0;
  let failedCount = 0;
  for (const [doc, fixed] of legacy) {
    try {
      try {
        await revisionsContainer.items.create(fixed);
      } catch (err) {
        if (err.code !== 409) throw err;
      }
      // The original has no partition key value; undefined addresses that partition.
      await revisionsContainer.item(doc.id, undefined).delete();
      fixedCount++;
    } catch (err) {
      failedCount++;
      console.error(`Failed to fix revision ${doc.id}:`, err.message);
    }
  }

  console.log(`Fixed ${fixedCount} of ${legacy.length} Jira revisions.`);
  if (failedCount > 0) process.exitCode = 1;
}

run().catch((err) => {
  console.error('Migration failed:', err);
  process.exit(1);
});
