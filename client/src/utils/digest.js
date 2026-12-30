const TIME_ZONE = 'Australia/Brisbane';

export const TONES = [['neutral', 'Neutral'], ['conversational', 'Conversational'], ['direct', 'Direct']];
export const LENGTHS = [['brief', 'Brief'], ['standard', 'Standard'], ['detailed', 'Detailed']];
export const LAYOUTS = [
  ['by_change', 'By type of change'],
  ['by_item', 'By roadmap item'],
  ['discussion_first', 'Discussion points first'],
];

export const DEFAULT_OPTIONS = { tone: 'neutral', length: 'standard', layout: 'by_change', instructions: '' };

const COUNT_LABELS = [
  ['openDiscussions', 'open discussion point', 'open discussion points'],
  ['resolvedDiscussions', 'resolved discussion point', 'resolved discussion points'],
  ['stageMoves', 'stage move', 'stage moves'],
  ['notProceeding', 'item not proceeding', 'items not proceeding'],
  ['added', 'new item', 'new items'],
  ['removed', 'removed item', 'removed items'],
  ['notes', 'note', 'notes'],
];

/** The non-zero counts as [number, label] pairs. */
export const describeCounts = (counts) =>
  COUNT_LABELS.filter(([key]) => counts[key] > 0)
    .map(([key, one, many]) => [counts[key], counts[key] === 1 ? one : many]);

export const formatDay = (iso) =>
  new Intl.DateTimeFormat('en-AU', { timeZone: TIME_ZONE, day: 'numeric', month: 'short', year: 'numeric' })
    .format(new Date(iso));

/** YYYY-MM-DD in Brisbane, for a date input. */
export const toDateInput = (date) => new Intl.DateTimeFormat('en-CA', { timeZone: TIME_ZONE }).format(date);

/** Start of a YYYY-MM-DD day in Brisbane, which has no daylight saving. */
export const startOfDay = (day) => new Date(`${day}T00:00:00+10:00`).toISOString();

/** Routes send a readable `error`; the shared error handler sends `error: true` with a `message`. */
export const digestError = (err, fallback) => {
  if (err instanceof TypeError) return 'Could not reach the server. Check your connection and try again.';
  return (typeof err?.error === 'string' && err.error) || err?.message || fallback;
};
