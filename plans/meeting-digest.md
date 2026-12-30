# Plan: Meeting digest

Status: built. Not yet run against a real Cosmos database or the real AI service.

## Goal

A super admin generates an internal, AI-written set of talking points covering what changed on the roadmap since their last digest, or since a chosen date. They edit it in a rich text editor, save it, and can reopen their own past digests. Digests are a memory aid for meetings and are never published.

## Decisions

| Topic | Decision |
|---|---|
| Audience | Internal only. No sharing, export or email |
| Style and format | Presets for tone, length and layout, plus optional free-text instructions |
| Content | Stage moves, internal notes, discussion points; also new, removed and rejected items |
| Internal notes | Included |
| Ownership | Per user. Each person has their own digests and their own "last digest" |
| Marker | Digests start as drafts. Only finalising one moves "last digest" |
| Editing | Existing rich text editor, saved in the app |
| Filters by category, stage or owner | Not in this version |

"Comments" means internal notes and discussion point resolutions. The app has no separate comments feature.

## Phase 1: Change log fixes (done)

- Deleting an item keeps its history and records its title and stage.
- Unchanged tags, dependencies and review state are no longer logged as changes.
- Jira link changes are stored in the standard format. `npm run migrate:006` repairs existing ones.
- Deleting a stage or category logs the move of each reassigned item.
- Stage moves store stage names, so they stay readable after a stage is deleted.

Items deleted before this fix cannot be recovered from the log.

## Phase 2: Collecting changes

`server/src/lib/digestChanges.js`: pure functions, no database imports, unit tested.

Input is a period `(from, to]`, where `to` is fixed when generation starts, so consecutive digests neither overlap nor leave gaps.

| Section | Source |
|---|---|
| Open discussion points | Every note with an open discussion, **whatever its age**, marked new or carried over |
| Resolved discussion points | `discussion.resolvedAt` in the period, with the resolution |
| Stage moves | `feature_revisions`, collapsed to first and last stage; round trips dropped |
| Not proceeding | Moves into a rejection stage, with the current reason |
| New and removed items | `created` and `deleted` revisions; an item both created and deleted in the period is dropped |
| Internal notes | `feature_notes` created or edited in the period, with author and date |

- Older revisions have no stage names, so look those up by ID and fall back to "a deleted stage".
- A deleted item's notes are deleted with it, so the digest reports only its removal.
- Dates are shown in Australia/Brisbane time, as the backup schedule uses.

## Phase 3: Storage and API

New `digests` container, partitioned by `/userId`:

```
id, userId, title, status: 'draft' | 'final',
periodFrom, periodTo,
options: { tone, length, layout, instructions },
content,        // Tiptap JSON, edited by the user
facts,          // the collected changes the text was written from
createdAt, updatedAt, finalisedAt
```

All routes use `requireSuperAdmin`, and `userId` always comes from the session, so nobody can request another person's digest.

| Route | Purpose |
|---|---|
| `GET /api/digests` | My digests, newest first, plus my last finalised `periodTo` |
| `POST /api/digests/preview` | Counts per section for a period, without calling the AI |
| `POST /api/digests` | Collect, generate and save a draft (rate limited) |
| `GET /api/digests/:id` | Open one |
| `PUT /api/digests/:id` | Save edits to title and content |
| `POST /api/digests/:id/regenerate` | Rewrite a draft from its stored facts with new options |
| `POST /api/digests/:id/finalise` | Finalise and move the marker |
| `DELETE /api/digests/:id` | Delete |

- The marker is the latest `periodTo` among my final digests. It is derived, so it cannot drift. Deleting the latest final digest moves it back, and the confirmation says so.
- Final digests stay editable, but their period is fixed and they cannot be regenerated.
- Add `digests` to both container maps and partition key lookups (`backupService.js`, `routes/data.js`). Backups are visible to all super admins, so "per user" is separation, not secrecy.

### AI generation

- Reuse `callAzureOpenAI`. It returns JSON, so ask for `{ sections: [{ heading, items: [] }] }` and build the Tiptap document on the server. Model output is never treated as HTML.
- Counts and names come from the collected facts. The prompt forbids adding facts and treats note text as data, not instructions.
- User instructions can change style and emphasis, not the output shape.
- Limit each note's length and the total input. If anything is cut, the digest says so.
- If nothing changed and no discussion points are open, say so without calling the AI.
- If the AI fails, return an error and save nothing.

## Phase 4: Digests page

`/admin/digests`, a super-admin-only sidebar item.

- **List:** my digests with period and draft or final status.
- **New digest:** "Since my last digest" (default) or a date, then live counts, then options. A first digest has no marker, so it defaults to the last 14 days.
- **Digest:** rich text editor with Save, Regenerate (drafts only, warns before overwriting edits), Finalise and Delete. Warns about unsaved changes when closing the tab or following a link, but not on the browser's back button.
- The last used options are preselected.

Presets:

| Option | Values |
|---|---|
| Tone | Neutral, Conversational, Direct |
| Length | Brief, Standard, Detailed |
| Layout | By type of change, By roadmap item, Discussion first |

## Testing

- Unit: collapsing moves, period boundaries, carried-over discussions, missing stage names, truncation.
- Routes: role checks, another user's digest returns 404, the marker moves only on finalise, an AI failure saves nothing.
- Client: create, edit, regenerate warning, finalise.

## Not included

- Owner or tag changes made in bulk from the Metadata page are not logged. They are outside the digest's content, so this is left as is.
