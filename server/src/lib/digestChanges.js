import { toSnippet } from './discussions.js';

/**
 * Works out what happened on the roadmap during a period, for the meeting digest.
 * The AI only words these facts; it never decides what changed.
 *
 * Kept free of database imports so it can be unit tested with plain objects.
 */

export const TEXT_MAX = 1500;
export const FACTS_MAX = 60_000;

export const SECTIONS = [
  'openDiscussions',
  'resolvedDiscussions',
  'stageMoves',
  'notProceeding',
  'added',
  'removed',
  'notes',
];

const time = (iso) => new Date(iso).getTime();

/** Collapse a feature's moves in the period to its first and last stage. Null for a round trip. */
function netMove(revisions, stages) {
  const bySlug = (slug) => stages.find((s) => s.slug === slug);
  const moves = [];
  for (const { changes } of revisions) {
    const { stage_id: stage, status } = changes.fields ?? {};
    if (stage) {
      moves.push(stage);
    } else if (status && bySlug(status.new)) {
      // Changing status alone also moves the item to the stage with that slug
      const from = bySlug(status.old);
      const to = bySlug(status.new);
      moves.push({ old: from?.id, new: to.id, old_name: from?.name, new_name: to.name });
    }
  }
  if (moves.length === 0) return null;

  const first = moves[0];
  const last = moves.at(-1);
  if ((first.old || null) === (last.new || null)) return null;

  const nameOf = (id, recorded) => {
    if (recorded) return recorded;
    if (!id) return 'No stage';
    return stages.find((s) => s.id === id)?.name ?? 'a deleted stage';
  };
  return {
    from: nameOf(first.old, first.old_name),
    to: nameOf(last.new, last.new_name),
    isRejection: Boolean(stages.find((s) => s.id === last.new)?.is_rejection_stage),
  };
}

/**
 * The period excludes `from` and includes `to`, so consecutive digests neither
 * overlap nor leave a gap.
 */
export function collectDigestFacts({ features, revisions, notes, stages, from, to }) {
  const inPeriod = (iso) => Boolean(iso) && time(iso) > time(from) && time(iso) <= time(to);
  const facts = Object.fromEntries(SECTIONS.map((s) => [s, []]));
  let shortened = 0;
  const text = (content) => {
    const full = toSnippet(content, Infinity);
    if (full.length <= TEXT_MAX) return full;
    shortened++;
    return toSnippet(full, TEXT_MAX);
  };

  const featureById = new Map(features.map((f) => [f.id, f]));
  const revisionsByFeature = new Map();
  for (const r of revisions.filter((rev) => inPeriod(rev.changed_at)).sort((a, b) => time(a.changed_at) - time(b.changed_at))) {
    if (!revisionsByFeature.has(r.featureId)) revisionsByFeature.set(r.featureId, []);
    revisionsByFeature.get(r.featureId).push(r);
  }

  for (const [featureId, list] of revisionsByFeature) {
    const feature = featureById.get(featureId);
    const created = list.find((r) => r.changes?.action === 'created');

    if (!feature) {
      const deleted = list.findLast((r) => r.changes?.action === 'deleted');
      if (deleted && !created) {
        facts.removed.push({ item: deleted.changes.title, stage: deleted.changes.stage_name, date: deleted.changed_at });
      }
      continue;
    }

    if (created) facts.added.push({ item: feature.title, stage: feature.stage_name ?? null, date: created.changed_at });

    const move = netMove(list.filter((r) => r.changes), stages);
    if (move?.isRejection) {
      facts.notProceeding.push({ item: feature.title, from: move.from, stage: move.to, reason: text(feature.rejection_reason) || null });
    } else if (move && !created) {
      // A new item is already reported with its current stage
      facts.stageMoves.push({ item: feature.title, from: move.from, to: move.to });
    }
  }

  for (const note of [...notes].sort((a, b) => time(a.createdAt) - time(b.createdAt))) {
    const feature = featureById.get(note.featureId);
    if (!feature) continue;
    const base = { item: feature.title };
    const { discussion } = note;

    if (discussion?.status === 'open') {
      // Included whatever its age, so an unresolved point is never dropped
      if (time(note.createdAt) > time(to)) continue;
      facts.openDiscussions.push({
        ...base,
        stage: feature.stage_name ?? null,
        text: text(note.content),
        raisedBy: note.authorName,
        date: note.createdAt,
        carriedOver: !inPeriod(note.createdAt),
      });
    } else if (discussion) {
      if (!inPeriod(discussion.resolvedAt)) continue;
      facts.resolvedDiscussions.push({
        ...base,
        text: text(note.content),
        resolution: text(discussion.resolution) || null,
        resolvedBy: discussion.resolvedByName,
        date: discussion.resolvedAt,
      });
    } else if (inPeriod(note.createdAt) || (note.edited && inPeriod(note.updatedAt))) {
      const isNew = inPeriod(note.createdAt);
      facts.notes.push({
        ...base,
        text: text(note.content),
        author: note.authorName,
        date: isNew ? note.createdAt : note.updatedAt,
        ...(isNew ? {} : { edited: true }),
      });
    }
  }

  return { ...facts, shortened, omittedNotes: 0 };
}

export function countFacts(facts) {
  return Object.fromEntries(SECTIONS.map((s) => [s, facts[s].length]));
}

export function isEmptyFacts(facts) {
  return SECTIONS.every((s) => facts[s].length === 0);
}

/** Drop the oldest notes until the facts fit in one AI request, counting what was left out. */
export function limitFacts(facts, max = FACTS_MAX) {
  const notes = [...facts.notes].sort((a, b) => time(a.date) - time(b.date));
  let size = JSON.stringify(facts).length;
  let omittedNotes = 0;
  while (size > max && notes.length > 0) {
    size -= JSON.stringify(notes.shift()).length + 1;
    omittedNotes++;
  }
  return omittedNotes === 0 ? facts : { ...facts, notes, omittedNotes };
}
