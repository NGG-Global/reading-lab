# Shared research data (Phase 8)

Phase 8 turns the database workspace from read-only into a shared, persistent
workspace: researchers and administrators create and update research records in
the Supabase database, and every member of the study sees the same data. The
in-memory repository remains for the explicit demo mode only.

This document describes the write path, synchronisation, concurrent editing and
the role model as the application implements them. The database side is
described in [`database-schema.md`](database-schema.md); sign-in and access in
[`authentication.md`](authentication.md). The Hebrew manual acceptance checklist
is [`acceptance-phase8.md`](acceptance-phase8.md).

> Since 19 December 2026 the database may hold real research data in a study
> classified `study`, under the approval recorded in `CLAUDE.md` ("Review
> status"). Development and tests still use synthetic data only.

## 1. What changed

| Area | Before (Phase 7) | Phase 8 |
| ---- | ---------------- | ------- |
| Database mode | Read-only for every role | Viewer reads; researcher creates and updates; admin also archives |
| Writes | Rejected by the repository | One transaction per user action through `public.save_study_changes` |
| Concurrency | – | Optimistic locking on the existing `version` column of every record |
| Synchronisation | Load once | Manual refresh, targeted re-read after saves, refresh when the browser is back online, status in the header |
| Import | Demo only | Also into the database, for researchers and admins, with an extra confirmation: create new participants, or (Phase 10A) complete missing information of existing participants with versioned updates |
| Tasks | Read-only list | Create, edit, assign to a researcher code, link to a child and a recording |
| Export / backup | Demo only | Unchanged: demo only (open decision) |

## 2. Repository contract

`src/repositories/StudyRepository.ts` defines three interfaces:

- **`StudyRepository`** – what every page uses: `storage` (`local` or `shared`),
  `getSnapshot()`, `getDataset()`, the `list*` readers, `refresh()`,
  `save(operations)`, `getRecordHistory(entity, id)` (Phase 9B, see section 12)
  and `subscribe()`.
- **`LocalStudyRepository`** – adds `replaceDataset`, `applyChanges` and `clear`.
  Only the in-memory repository implements it; `isLocalRepository()` guards every
  call. The Supabase repository has **no** method that replaces or empties the
  dataset.
- **`SessionScopedStudyRepository`** – adds `dispose()`.

A snapshot (`StudySnapshot`, `src/models/sync.ts`) carries the dataset, the
version of every record, the active researcher codes of the study (`null` in
local mode) and the time it was read.

### Write operations

`save()` takes a list of `WriteOperation`s:

| Kind | Meaning |
| ---- | ------- |
| `create` | A new record. In the database it receives a new UUID; references to it inside the same batch are translated. |
| `update` | An existing record, **with the version the edit was based on**. |
| `archive` | Archiving a recording reference (admin only in the database). |

There is no delete operation and no operation that replaces or clears the
dataset. `planWriteOperations()` (`src/services/writePlan.ts`) turns the
`DatasetChanges` a form builds into operations: a record with an entry in
`DatasetChanges.expectedVersions` becomes an update, any other record a create.
A record that exists but is sent without a version is therefore sent as a create,
which both repositories reject – so a form that forgets the version fails loudly
instead of overwriting.

One save carries at most 2,000 operations (`MAX_OPERATIONS_PER_SAVE`, the same
limit as the database function). A larger import is refused before anything is
sent, with a message asking to split the file.

## 3. The database write path

`SupabaseStudyRepository.save()`:

1. Loads the study if it was not loaded yet.
2. Translates the operations locally (`buildRpcChangeSet`,
   `src/repositories/supabaseWrites.ts`): explicit columns only; new records get
   `crypto.randomUUID()`; story codes and researcher codes are mapped to the row
   identifiers of the study; an unknown code fails with `unknown_reference`
   before anything is sent. Columns the server manages (`study_id`, `version`,
   `created_*`, `updated_*`, `archived_*`) are never sent.
3. Verifies that the membership is still active and the role unchanged.
4. Calls `client.rpc('save_study_changes', { p_study_id, p_operations })` with
   the user's own session and the publishable key – under Row Level Security.
5. Classifies a rejection by its code only (`classifySaveError`); the server
   message is never shown, logged or stored.
6. After success, re-reads **only the affected records** (by id, in chunks of
   50, filtered by `study_id`); more than 150 affected records trigger a full
   reload. A failed re-read does not turn a confirmed save into a failure.

Loads and saves run one after another (a promise queue), so an older read can
never overwrite the result of a newer save.

### The database function

`public.save_study_changes(p_study_id uuid, p_operations jsonb)` is defined in
`supabase/migrations/0004_transactional_writes.sql`:

- `SECURITY INVOKER` and `set search_path = ''`: it runs with the caller's
  rights, so every statement inside it is subject to the same RLS policies,
  column grants and triggers as a direct request. It grants no privilege.
- `EXECUTE` is revoked from `PUBLIC`, `anon` and `service_role` and granted to
  `authenticated` only.
- It checks first that the study is writable for the caller
  (`private.writable_study_ids()`); the role is read from `study_members` in the
  database and never from the request.
- Static SQL only (no dynamic SQL), explicit column lists, values read through
  `jsonb_populate_record`.
- Every update and archive names the expected version. A row whose version
  differs raises `RLC01` (conflict); a row that is not in the study raises
  `RLN01`. One failing operation rolls back the whole call.
- The three condition rows of a new session are created by the existing trigger;
  the function updates them in the same call (`initialize`), so clients still
  have no `INSERT` on `experimental_conditions`.
- Archiving and restoring still go through the `guard_archive` trigger: admin
  only, with the server's time and actor.
- Migration 0008 adds the entity `page_turn_coding` (Phase 11). Its updates,
  like participant updates, must state `archived`; the condition and the coding
  version are written on creation only. The application's `pageTurnCoding`
  entity is sent under that name (`RpcEntity`).

It is the one function in the `public` schema. That is a deliberate exception to
the rule that functions live in `private`: a function must be in an exposed
schema to be callable through the Data API, and it is safe because it runs with
the caller's rights. `scripts/supabase-setup.test.mjs` fails if any other
function appears outside `private`, or if this one loses `SECURITY INVOKER`,
its grants or its empty `search_path`.

## 4. Synchronisation and connection states

`StudyDataProvider` keeps the latest snapshot and a sync state, shown in the
header (`SyncIndicator`) in Hebrew, each with its own icon shape:

| State | Label | When |
| ----- | ----- | ---- |
| `connected` | מחובר | Data loaded and no operation running |
| `syncing` | מסנכרן | Loading, refreshing or saving |
| `saved` | נשמר בהצלחה | Shown for four seconds **after the database confirmed** a save |
| `save_error` | שגיאה בשמירה | The database rejected a save |
| `offline` | אין חיבור | A request could not reach the server, or the browser reports offline |

The header also shows the time of the last successful read and a manual refresh
button. The data is re-read:

- after every confirmed save (affected records only);
- after a conflict, a duplicate or a missing record (full reload, so the latest
  version can be shown);
- when the user presses refresh;
- when the browser reports that the connection is back.

There is no background polling. A change by another researcher appears after a
refresh, after one's own next save, or when a save conflicts with it.

## 5. Concurrent editing

Every form keeps the versions of the records it edits from the moment editing
started (`useDraft(source, versions)`, `src/hooks/useDraft.ts`):

- If the record changes in the source while the form has no unsaved changes, the
  form follows it.
- If the form has unsaved changes, they are **kept**, together with the original
  versions, and `isOutdated` is set. The form shows a Hebrew explanation, disables
  saving and offers **"טעינת הגרסה העדכנית"**, which discards the edit and loads
  the latest version.
- If two researchers save the same record, the second save is rejected by the
  database (`RLC01`) and shown the same way. Nothing is overwritten silently.
- After a confirmed save the form takes the stored version (`markSaved`).

Forms send the versions of every record their batch touches: a child and its
caregiver; a session and its three conditions; a recording; a questionnaire; a
task. Archiving uses the version currently displayed.

## 6. Errors and feedback

- A failed save leaves the form content in place; dialogs stay open.
- While a save runs, save buttons are disabled; a second save request is refused
  without being sent (`busy`), so a double click or a repeated Enter sends one
  request.
- While the browser reports that it is offline, a save is not sent at all; the
  form shows the "no connection" message at once and keeps its content.
- Reads (load, refresh, the membership check) are retried by the Supabase client
  library on network errors – three times, after 1, 2 and 4 seconds – before
  "אין חיבור" is shown. The save call itself is a `POST` and is never retried
  by the library, so a save cannot be applied twice.
- Messages are in Hebrew (`SAVE_FAILURE_MESSAGES`, `src/utils/labels.ts`), are
  announced with `role="alert"`, never quote a value or a server message, and
  state that the changes were not saved.
- The browser warns before closing the tab while a form has unsaved changes or a
  save is running. Signing out or switching study asks for confirmation in the
  same case.
- `no-console` still applies; nothing is logged.

## 7. Roles

Capabilities are computed from the membership the database returned
(`src/services/capabilities.ts`). They decide what the interface offers; the
database enforces the same rules independently.

| | Viewer | Researcher | Admin | Archived study |
| - | - | - | - | - |
| Read | ✓ | ✓ | ✓ | ✓ |
| Create and update participants, sessions, conditions, recordings, CDI-III, tasks | – | ✓ | ✓ | – |
| Quality review and quality flags in the recording drawer (Phase 9B) | – | ✓ | ✓ | – |
| Classify a recording by condition in the recording drawer (Phase 10A) | – | ✓ | ✓ | – |
| Add and correct page-turn codings in the participant card (Phase 11) | – | ✓ | ✓ | – |
| Discover Pupil Cloud recordings and import references (Phase 10A; import only in a study classified `study`) | – | ✓ | ✓ | – |
| Run the Pupil Cloud connection test (Phase 9C, `canTestIntegrations`) | – | – | ✓ | – |
| Read a record's audit history | – | – | ✓ | – |
| Import new records from CSV | – | ✓ | ✓ | – |
| Archive / restore participants, archive recording references and page-turn codings | – | – | ✓ | – |
| Save analysis runs and section decisions (Phase 14) | – | ✓ | ✓ | – |
| Archive an analysis run (Phase 14) | – | – | ✓ | – |
| Controlled analysis export (Phase 14, `canExportAnalysis`; only while the study's `analysis_exports_enabled` switch is on, off by default) | – | – | ✓ | – |
| Export, backup, restore, undo, demo data | – | – | – | – |

Export, backup, restore and undo exist in the demo workspace only. In the
database a change is undone by another, explicit change. The one exception is
the controlled analysis export of Phase 14: an administrator may export the
JASP files of a saved analysis run, only after the team turned the study's
switch on by hand in the SQL Editor; the server records every export before
the download ([`supabase-setup.md`](supabase-setup.md), section 19).

## 8. Import into the database

The CSV import keeps its four steps (file, mapping, validation, confirmation).
In the database workspace:

- it is offered to researchers and admins only;
- the preview is computed against the data loaded in the browser (refresh before
  importing to include the latest changes of other researchers); duplicates
  within the file and ambiguous codes are reported and skipped;
- the researcher chooses the import mode. By default existing codes are skipped;
  in the completion modes (Phase 10A) empty fields of existing participants are
  filled and a differing stored value is replaced only where the researcher
  ticked that conflict (`docs/data-model.md`, "Import rules");
- confirming opens a second dialog that states the records are written to the
  shared database, all or nothing, without undo, and – when completions are
  included – that stored values are replaced only where chosen;
- the whole import is one call to the database function. Every updated record is
  sent with the version it was read at. If another researcher added the same
  code or changed one of the records in the meantime, the database rejects the
  call, nothing is saved and the data is re-read; a version conflict returns the
  wizard to validation with the replacement choices reset;
- demo data is never uploaded: the demo repository and the database repository
  are separate objects, and there is no action that copies one into the other.

## 9. Privacy

- Records live only in React state under `ResearchApp` and in the repository's
  memory. Nothing is written to `localStorage`, `sessionStorage`, IndexedDB or
  cookies (unchanged ESLint rules and tests).
- Sign-out, an expired session, revoked access and **switching study** dispose
  the repository and unmount the research interface before anything else.
- No Pupil Labs connection. The integrations page reports the connection as
  not configured in the database workspace and sends no request; see
  [`pupil-cloud-integration.md`](pupil-cloud-integration.md).
- The recordings filters, grouping and the selected recording are component and
  context state, like the participant filters; none of them appears in the URL.

## 10. Remaining manual configuration

1. Run `supabase/migrations/0004_transactional_writes.sql` and then
   `0005_recording_quality_flags.sql` in the Supabase SQL Editor of the project,
   after 0001–0003 (or run the regenerated `supabase/setup.sql` on a new
   project). Steps in Hebrew: [`supabase-setup.md`](supabase-setup.md),
   sections 11 and 12.
2. Re-run the RLS test suite locally (`npm run test:db`) and the manual checks of
   `supabase-setup.md` on the project.
3. Create two test accounts with active memberships in the same synthetic study
   (one `researcher`, one `admin`; optionally a `viewer`) and go through
   [`acceptance-phase8.md`](acceptance-phase8.md).
4. The repository variables for the published site may be set since the
   approval recorded in `CLAUDE.md` ("Review status", 19 December 2026).

## 11. Open decisions

- Whether a CDI-III questionnaire should be unique per child (the database has no
  such constraint; the interface edits the first one).
- Archiving of tasks, sessions and questionnaires from the interface (the
  database supports it for admins; the interface does not offer it yet).
- Whether a periodic background refresh is wanted, and at what interval.
- Export and backup of database data (requires an approved procedure). Phase
  14 adds only the controlled analysis export described in section 7, off by
  default.
- The maximum import size per call (2,000 operations). The Data API's request
  size limit on the hosted project was not verified.
- Whether researchers should also see a record's change history. The audit log
  is readable by administrators only (Phase 6 rule); widening it is a database
  policy change that needs a migration and the review.

## 12. Recordings workspace (Phase 9B)

- **Quality review.** The recording drawer edits the quality review status and
  the quality flags of one recording as one versioned update
  (`buildQualityReviewChanges`, `services/recordingEditing.ts`). It uses the
  same form hooks as every other form: `useDraft` with the version the edit
  started from, `useSaveAction`, `SaveFeedback` on conflict or network
  failure, and an unsaved-changes guard on closing the drawer. A flag never
  changes the status by itself and never excludes the recording.
- **History.** `StudyRepository.getRecordHistory(entity, id)` returns
  `{ status: 'available', source, entries }` or `{ status: 'restricted' }`.
  - In-memory repository: the changes saved during the current visit (source
    `session`), with action, time, version and field names.
  - Supabase repository: for an administrator, up to 50 `audit_log` entries of
    the record, newest first (source `audit_log`); the actor is shown as the
    researcher code of the study member, never a name or address, and only
    column names are read. For every other role the method returns
    `restricted` without sending a request, and the drawer shows the version.
    A `delete` entry is never shown, because the application performs none.
- **Synchronisation.** A save in the drawer goes through the provider like any
  other save; the table, the summary cards and the dashboard are recomputed from
  the confirmed snapshot. The history is re-read when the version changes.
- **Manual classification (Phase 10A, revised in 10B.1).** The drawer and the
  queue "ממתינות לסיווג" save the review status, the observed book and printed
  language and the condition (in the queue also the quality flags) as one
  versioned update (`buildClassificationChanges`). Migration 0007 requires the
  condition key on every recording update, so a client cannot clear a
  classification by leaving it out; `buildRpcChangeSet` always sends it, sends
  the three review columns together, and never sends `recorded_at` or
  `session_id` on an update. In the queue, "שמירה ומעבר לבאה" moves on only
  after the save was confirmed; a conflict or a failure keeps the draft on the
  same clip.
- **Pupil Cloud references (Phase 10A).** In the database workspace, the
  references approved in the onboarding wizard are saved by the Edge Function
  `pupil-sync-recordings`, not by the browser: it re-reads each recording from
  the verified project and calls `save_study_changes` with the caller's JWT, in
  requests of at most 25 recordings, each all or nothing. The study is refreshed
  once afterwards. In the demo, the same records are one local save. See
  [`pupil-cloud-integration.md`](pupil-cloud-integration.md).
- **Unique Pupil Cloud identifiers (Phase 9C).** Once migration 0006 has run, a
  save that would give two non-archived references of the study the same Pupil
  Cloud identifier fails with `duplicate`; nothing is saved and the form keeps
  its content (`SAVE_FAILURE_MESSAGES.duplicate`).
