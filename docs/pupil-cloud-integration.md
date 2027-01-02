# Pupil Cloud integration (Phases 9B, 9C, 10A, 18A and 18D)

Phase 9B added the recording management workspace and the integrations page.
Phase 9C added a **server-side connection test** (`pupil-connection-test`, a
Supabase Edge Function) and the live gateway that calls it. Phase 10A adds
**recording discovery** (`pupil-discover-recordings`) and **metadata
synchronisation** (`pupil-sync-recordings`), the four-step onboarding wizard,
and manual classification of recordings by condition. The browser still sends
no request to Pupil Cloud and holds no Pupil Labs token. Phase 18A adds an
administrator-only **data diagnostic** of one recording
(`pupil-data-diagnostics`).

> Since 19 December 2026 the live connection may be enabled and real data
> stored, under the approval recorded in `CLAUDE.md` ("Review status").
> Synchronisation still refuses a study whose `data_origin` is not `study`, on
> the server and in the interface; discovery (read only) is allowed in any
> study. **Binding: the system never deletes, modifies or otherwise harms the
> original recordings in Pupil Cloud.** Every Pupil Cloud request is a `GET`
> made by an Edge Function; there is no create, update, delete or upload
> request, and a bundle test fails if one appears.

Related documents: [`pupil-cloud-api.md`](pupil-cloud-api.md) (the official API
and the endpoints used), [`pupil-connection-test.md`](pupil-connection-test.md)
(the connection test, Hebrew),
[`pupil-edge-functions-setup.md`](pupil-edge-functions-setup.md) (secrets and
the connection test, Hebrew) and
[`pupil-recording-sync-setup.md`](pupil-recording-sync-setup.md) (Phase 10A
deployment and testing, Hebrew). Phase 18A:
[`phase-18a-findings.md`](phase-18a-findings.md),
[`phase-18a-deployment.md`](phase-18a-deployment.md) and
[`acceptance-phase18a.md`](acceptance-phase18a.md) (Hebrew).

## Research workflow (Phase 10A)

- The research participant code is stored in the Pupil Cloud **wearer name**
  (for example `8775`, `8282`, `9558a`, `9558b`). Templates, recording labels
  and recording-name conventions are not required.
- Recordings are **not** classified by book or language during the
  experiment. A recording is first linked to a verified participant and
  session, with `conditionId = null` ("ממתינה לסיווג ספר"), and classified
  manually afterwards in the recordings workspace. An unclassified recording is
  a valid research record; it is never labelled invalid.
- Nothing is classified automatically by duration or chronological order. A
  condition may have several recordings.

## 0. Research scope: the project, not a label

The study's recordings are organised in a dedicated Pupil Cloud **project**,
`daniel test`, inside a workspace shared with other research projects. They are
not identified by recording labels. Recording labels, AOI labels and projects
are different objects in Pupil Cloud.

- The authorised project is identified by its **UUID** (`PUPIL_PROJECT_ID`), and
  the workspace by its UUID (`PUPIL_WORKSPACE_ID`), both server-side secrets.
  Neither is in the source code, and the browser cannot send or override them.
- The project is read only through the configured workspace
  (`/workspaces/{ws}/projects/{pid}`). The response must carry the same project
  identifier and the exact name `daniel test` (a consistency check; identity is
  the UUID). The `Project` schema has no workspace field, so membership in the
  workspace rests on the workspace-scoped path; individual recordings, which do
  carry `workspace_id`, will be checked against it as well.
- The workspace recordings listing is never called: it would return every
  project's recordings. Discovery and synchronisation read the project's
  `recording_ids` and then individual recordings from that list only, each
  checked against the workspace (`recordingReader.ts`).
- Anything that cannot be verified fails closed: no state other than
  `connected` permits further work, and `connected` requires every check.
- `PUPIL_ALLOWED_LABEL_ID` and `PUPIL_ALLOWED_LABEL_NAME` from the first 9C
  draft are retired; the function ignores them.

## 1. Status

| Workspace | Gateway | Features |
| --------- | ------- | -------- |
| Database (configured build) | `EdgeFunctionPupilCloudGateway` (one per study session) | Connection test (administrators), discovery and synchronisation (researchers and administrators) through the Edge Functions; the data diagnostic (administrators). Synchronisation saves only in a study classified `study`. |
| Demo (synthetic data) | `MockPupilCloudGateway` | A synthetic listing built from the demo dataset; the import is one local save. Reports `simulated`, never `connected`. |
| – | `NotConfiguredPupilCloudGateway` | Safe default for tests; sends no request, every action rejects with `not_configured`. |

The application never reports a successful connection or discovery that did
not happen. `connected` is shown only when the Edge Function returned it with
every check passed; every response is parsed strictly
(`parseConnectionTestBody`, `parseDiscoveryBody`, `parseSyncBody` in
`repositories/pupilServiceResponses.ts`), and one unexpected key, code or
pattern rejects the whole response.

## 2. Architecture

```
IntegrationsPage → PupilCloudCard → usePupilCloud() → PupilCloudGateway
                                  ↘ SyncPreviewDialog (wizard) → services/pupilCloudSync.ts
                                                                → services/recordingSyncRun.ts
```

- **`PupilCloudGateway`** (`src/repositories/PupilCloudGateway.ts`): `mode`
  (`demo` | `live`), `features` (`connectionTest`, `discovery`, `serverSync`, `diagnostics`),
  `getStatus()`, `checkConnection()`, `discoverRecordings({ onProgress, signal })`,
  `synchronize(request)`, `recordSynchronization()` and
  `diagnoseRecording(request)`. Failures are
  `PupilCloudError` with a failure kind and, for the live services, the
  server's reason code; the interface shows a fixed Hebrew message
  (`PUPIL_SERVICE_REASON_MESSAGES`) and never quotes the server.
- **Where it is chosen.** Only in `src/App.tsx`: `MockPupilCloudGateway` for the
  demo, `DatabaseServices.createPupilCloudGateway(studyId)` for the database.
- **Discovery loop.** The live gateway calls `pupil-discover-recordings` with
  `{ studyId, offset }` until the listing is complete, reports progress after
  each batch, keeps the fingerprint and count of the first batch and stops
  with `listing_changed` if either changes. A stopped batch (`partial`) is
  resumed once at the offset the server gave; otherwise the result is returned
  as incomplete, with the recordings not read marked `not_attempted`. Nothing
  is truncated silently.
- **Synchronisation.** `buildSyncBatches` splits the approved selection into
  requests of at most 25 recordings, participants and sessions, by participant,
  session and start time. `runServerSync` sends them one after another; each
  is one transaction on the server; a refusal, conflict or failure stops the
  run, and what was saved stays saved. The study is refreshed once at the end.
  In the demo, `buildOnboardingChanges` produces the same records as one local
  save.

### The Edge Functions

All four verify the caller with their own JWT, then an active membership in a
non-archived study under Row Level Security (publishable key only, never a
secret or service-role key), the server settings, the configured study and the
configured project (`integrationScope.ts`). The connection test and the
data diagnostic require an administrator; discovery and synchronisation require a researcher or an
administrator. Details of the Pupil requests: [`pupil-cloud-api.md`](pupil-cloud-api.md),
section 5.

| Function | Accepts | Returns | Writes |
| -------- | ------- | ------- | ------ |
| `pupil-connection-test` | `{ studyId }` | State, reason, six check outcomes, recording count | Nothing |
| `pupil-discover-recordings` | `{ studyId, offset }` | One batch of up to 20 recordings: identifier, status and issue codes, participant code (wearer name, only when it is a valid code), opaque wearer reference (16 hex characters of SHA-256 over project and wearer UUIDs), `recordedAt`, local date and time (Asia/Jerusalem), duration in seconds, processing, availability | Nothing |
| `pupil-data-diagnostics` | `{ studyId, recordingId, enrichmentId, includeExampleEndpoints }` | Per capability: status, evidence, note code and count; file categories; column names, units and row counts of an enrichment export; enrichment identifiers on request ([`pupil-cloud-api.md`](pupil-cloud-api.md), section 7) | Nothing |
| `pupil-sync-recordings` | `{ studyId, participants, sessions, recordings }` – only which recordings go where | Per-recording outcome (`created`, `already_synced`, `archived_reference`, `refused`, `not_saved`) and created counts | One `save_study_changes` call with the caller's JWT |

Synchronisation re-reads every requested recording from the verified project
and takes the identifier, start time, duration, availability and participant
code from Pupil Cloud, never from the browser. It refuses the whole request if
a recording is not in the project, a wearer code differs from the participant,
a local date differs from the session, or a stale dyad number collides
(`code_conflict`). A recording already referenced in the study is reported as
`already_synced` and left unchanged, so repeating a request creates nothing
twice; a concurrent save is reported as `concurrent_change` and saves nothing.

## 3. Matching rules

`buildOnboardingPlan(dataset, discovery, decisions)` (`services/pupilCloudSync.ts`)
is a pure function: it groups the discovered recordings by participant code and
by local date, and changes nothing. Archived records are excluded.

- **Exact codes only.** A wearer code matches a child only when the codes are
  identical, character for character. Codes are never parsed, padded, trimmed
  or case-folded: `007` and `7`, `9558a` and `9558A`, `9558a` and `9558b` are
  different children. A code that differs from a registered code only in
  letter case, leading zeros or a twin suffix, or a code carried by more than
  one wearer, is marked for manual review and is never chosen automatically.
- **Participants.** `existing` (exact match), `new` (no child with this code:
  "נבדק לא נמצא" until creation is approved), `archived` (blocked) or `unknown`
  (no valid wearer code). A new participant is created only after explicit
  approval, with the code alone: sex unknown, no language exposure, no
  registration date, plus a caregiver companion record for the new dyad. The
  user may instead assign the recordings manually to an existing child.
- **Sessions: one experiment per child (Phase 17).** Recordings are grouped by
  local date (Asia/Jerusalem). Every experiment takes place in one session, and
  its date is the date of its recording:
  - a child with no session: a new experiment is proposed on the earliest
    recording date of that child only (completed, participation unknown, three
    empty conditions, the recording's local date as the stored date), created
    only after explicit approval. Recordings of the same child from a later
    date are blocked (`other_date`) until the experiment exists, and join it at
    the next discovery;
  - a child with exactly one session: the recordings join that session
    whatever its stored date (`existing`, with `storedDate` `same`, `none` or
    `other`). A different date is flagged ("תאריך שונה מתאריך הניסוי") and is
    **not safe**: it is never preselected and is sent as a manual association
    (`manual: true`), so the unchanged server does not require the dates to
    match. Nothing is redated;
  - a child with several sessions (older records): the one session on that
    date is matched; otherwise the user chooses;
  - a recording without a known start time cannot be placed automatically
    (`date_unknown` for a new experiment).
  An existing session can always be chosen manually instead.
- **Recordings.** Every new recording is linked with `conditionId = null`.
  Within a session, recordings are listed in chronological order of
  `recordedAt`, with its duration. Duration is never used to exclude,
  classify or merge a recording: a short (possibly interrupted) recording is
  imported like any other, and a condition may have several recordings.
- **Not importable** ("הקלטות שאינן לייבוא"): already synchronised, archived
  reference, in the Pupil Cloud trash, or not readable (with the issue code).

A recording is **safe** when its code matches exactly with no similar code and
one wearer, its date is known, and its session is a single match with the same
stored date or without a stored date, or a new experiment on the earliest
date. `selectAllSafe` selects every safe recording that is not yet
synchronised, together with the approval of the new participants and sessions
it needs; every item can be deselected.

## 4. The onboarding wizard

`SyncPreviewDialog` has four steps: **גילוי הקלטות**, **זיהוי נבדקים**,
**שיוך לניסוי** (until Phase 17 "שיוך למפגשים"), **אישור וייבוא**. Its counters are: הקלטות בפרויקט, נבדקים
ייחודיים שזוהו, נבדקים חדשים, נבדקים קיימים, ניסויים מוצעים, הקלטות ללא שיוך,
הקלטות הממתינות לסיווג (recordings in the study without a condition) and
כפילויות אפשריות (codes under review).

1. Researchers and administrators decide; viewers see the wizard read-only.
   Decisions live in component state and are lost when the page is left.
2. The last step lists exactly what will be created – recordings, new
   participants and new sessions – and requires an explicit confirmation
   checkbox before the import button (`ייבוא N הקלטות`) is enabled.
3. In the database workspace the import is refused before any request when the
   study is not classified `study`, with the reason shown in the wizard.
4. Success is shown only after the server confirmed it:
   "הייבוא הושלם. נוצרו N הפניות להקלטות, P נבדקים חדשים ו-S מפגשים חדשים."
   A partial run states what was saved and why it stopped.

Each new reference: Pupil Cloud identifier, original `recorded_at`, duration,
availability `available` (or `pending_transfer` when the upload is
incomplete), quality review `not_reviewed`, mapping and AOI annotation
`not_started`, no flags, no condition. Existing references, classifications,
quality flags, mapping and AOI status are never changed by synchronisation.

## 5. Manual classification

The recordings workspace has an "awaiting classification" counter and filter,
a start-time column (local date and time) and a classification column.
Migration 0007 makes `save_study_changes` write `condition_id` on every
recording update and requires the key; the composite foreign key keeps the
condition in the recording's session.

Phase 10B.1 replaced the 10A drawer section with a classification review
(migration 0009, `classificationStatus`, observed book and printed language),
used both in the drawer and in the queue "ממתינות לסיווג", where the reviewer
can watch a scene video selected on their own device. Synchronised references
are created `pending`. Nothing is streamed or downloaded from Pupil Cloud; see
[`data-model.md`](data-model.md) ("Classification review") and, for remote
playback, the design note [`phase-10b2-remote-playback.md`](phase-10b2-remote-playback.md).

## 6. The demo listing

`buildDemoCloudListing(dataset)` (`services/pupilCloudDemoListing.ts`) derives a
synthetic listing from the demo dataset: the linked demo recordings, new
recordings for existing children, four codes that are not registered
(`9901`, `09902`, `9903a`, `9903b` – including a leading zero and twins), one
code carried by two wearers (`9904`), an invalid wearer name, an unreadable
recording and a recording in the trash. Every identifier starts with
`demo-cloud-`. An empty dataset yields an empty listing. The mock gateway
waits briefly per call so that loading states are visible, and can be told to
fail the next call (tests only).

## 7. The integrations page

`#/integrations` (`חיבורי מערכת`) shows two cards. The first is "Pupil Labs · Pupil
Cloud". It distinguishes four things: **חיבור למסד הנתונים** (the study repository's
synchronisation state; in the demo, that data lives in the browser's memory),
**חיבור ל-Pupil Cloud** (the connection test), **גילוי הקלטות ב-Pupil Cloud**
(טרם בוצע, מחפש הקלטות…, הושלם, הושלם חלקית, שליפת הנתונים נכשלה) and **סנכרון
אחרון שהצליח** (טרם בוצע סנכרון until one succeeded), plus the last completed
discovery time, the project name and its verification.

Actions: **בדיקת חיבור** (administrators), **חיפוש הקלטות** and **סנכרון
הקלטות** (researchers and administrators; the latter opens the wizard,
discovering first when needed), **רענון נתונים** (everyone). A progress bar is
shown during discovery.

Counters: הקלטות בפרויקט, הקלטות חדשות, הקלטות שכבר סונכרנו, הקלטות הממתינות
לסיווג, נבדקים ללא התאמה (participant groups without an existing child: new
codes and wearers without a valid code), הקלטות הדורשות בירור, שגיאות בשליפה.
A counter that is not known is shown as "–", never as 0: before discovery, while
it runs and after it failed. The page distinguishes "טרם בוצע סנכרון", "אין
הקלטות בפרויקט המחקר" and "שליפת הנתונים נכשלה". The discovery and
synchronisation times are kept in memory for the session only.

The header label of the connected database state is "מסד הנתונים מחובר".

**אבחון נתוני מעקב העיניים** (Phase 18A, administrators only) diagnoses one
explicitly selected recording that has a Pupil Cloud UUID. It shows five
statuses: זמין, לא קיים, לא נתמך, טרם אומת, נדרש ייצוא ידני. A missing address, a
refused request or a timeout is "טרם אומת", never "no data". The addresses that
are outside the specification are asked only when their box is ticked. The
report is component state, is cleared when the selection changes, and is
parsed strictly (`parseDiagnosticsBody`). The demo shows a simulated report.

## 7a. Research data acquisition (Phase 18D)

Addresses, evidence and limits: [`pupil-cloud-api.md`](pupil-cloud-api.md), section 8;
deployment (Hebrew): [`phase-18d-deployment.md`](phase-18d-deployment.md).

```
Pupil Cloud ──GET──► Edge Function ──bounded stream──► browser ──18C path──► private Storage
             token        scope checks                 reads the ZIP,         under the user's
             stays here   keeps nothing                researcher selects     own permissions
```

- **The gateway** (`features.acquisition`) offers `checkRecordingAssets`,
  `downloadRecordingData`, `listEnrichments` and `downloadEnrichment`. The demo serves
  synthetic archives built in the browser.
- **One recording** is pulled by `services/recordingAcquisition.ts`: skip what is stored,
  download, read the archive with the readers of 18C, refuse it whole when one file names
  another recording, store the chosen files. The archive itself is never stored.
- **The queue** (`DataAcquisitionProvider`) runs one recording at a time and keeps running
  while the user moves between pages. It stops, and continues only on request, after a
  failure that the next recording would meet too (rate limit, expired session, quota,
  network). Closing the tab loses the queue, not the files stored so far; "pull missing
  data" continues from there.
- **Source and storage are separate states** (`services/dataAcquisition.ts`). A refusal, a
  timeout or an unread answer is "unknown" or "failed", never "missing".
- **Enrichments** (`services/enrichmentImport.ts`, `EnrichmentImportCard`) come from the
  cloud, behind the experimental switch, or from several folders and ZIP files at once. One
  review shows the recordings, the reference image match and what blocks each export.
- **Nothing is approved automatically.** The follow-up panel shows the child, book,
  language, image and approved AOI version, and opens the fixations; association,
  coordinate verification and approval stay explicit steps on `#/analysis`.
- **History** (`research_acquisitions`, migration 0016): one row per pull with codes, counts
  and the archive hash. No enrichment name, address or content.

### Centralised collection (Phase 22A)

The "ניהול העשרות" page (`#/enrichments`) collects many enrichments in one batch. It uses the same function
(`pupil-enrichment-import`), one archive per request, two at a time. The browser does the work and the database keeps
the state, so an open signed-in tab is required and a closed one loses no finished item. Since 22A the function exports
only an enrichment that the verified project lists. See `phase-22a-enrichment-collection.md`.

## 7b. Private copies of scene videos (Phase 18F)

Separate from the acquisition above: one recording per action, copied from server to private
storage without passing through the browser, off by default
([`scene-video-storage.md`](scene-video-storage.md)).

## 7c. Watching in Pupil Cloud

The Free Supabase plan does not fit scene videos (section 7b stays unused), so a recording is
watched in Pupil Cloud's own player. "צפייה ב-Pupil Cloud" (recording drawer and classification
queue, database workspace, linked recordings only) is a plain link that opens
`https://cloud.pupil-labs.com/` in a new tab, with no referrer and nothing about the study in the
address. The interface shows the participant code, start time (Israel) and duration to find the
recording by.

- The documentation describes no address of a single recording, so the link does not open one.
  This was not checked on a live account.
- Watching needs an account invited to the workspace. The Viewer role can play and download
  recordings and can not edit or delete them (Pupil Labs documentation, read on 25 December 2026).
- The application sends no request to Pupil Cloud, and the Content-Security-Policy is unchanged.
  `scripts/validate-dist.mjs` permits this exact address as the target of a link only.
- A time read in Pupil Cloud's player can be typed into the H3 form. That it equals the time of the
  local player has not been verified.

## 8. Tests

| File | Covers |
| ---- | ------ |
| `pupilCloudSync.test.ts` | Exact matching, leading zeros, case, twin suffixes, unknown wearers, manual assignment, a code under several wearers, archived participants, sessions (single, several, none, unknown date), interrupted and multiple recordings, approvals, safe selection, batches, the demo changes, the demo listing and the gateways |
| `pupilDiscovery.test.ts` | Strict parsing of discovery and sync responses, the discovery loop (batches, resume, rate limit, changed listing, partial and failed batches, abort) and the sync run (progress, already synchronised, stop on failure, conflict) |
| `pupilServiceContract.test.ts` | The real server handlers wired to the live gateway: metadata, 45 recordings in three batches, failed details, an empty project, a disabled integration, a wrong workspace or project, viewers and outsiders, another study, repeated synchronisation (idempotent), stale data and a synthetic study |
| `dataDiagnosticsCard.test.tsx`, `supabase/functions/_tests/dataDiagnostics.test.ts` | The data diagnostic: roles, scope, statuses, limits, no leakage, strict parsing, the card |
| `researchTime.test.ts` | Local date and time in Asia/Jerusalem (winter and summer offsets, after midnight), millisecond precision, invalid timestamps (calendar, ranges), chronological order |
| `integrationsPage.test.tsx` | The card states and counters, roles, the wizard, the demo import, the live connection test |
| `recordingTable.test.ts`, `recordingsPage.test.tsx` | The awaiting filter and counter, start time, manual classification and roles |
| `supabase/functions/_tests/*.test.ts`, `scripts/edge-functions.test.mjs` | The Edge Functions against mocked upstream services: every security case, limits, timeouts, partial failures, no leakage, no console output; the dashboard bundles |
| `supabase/tests/rls-tests.sql` (1100–1112) | Migration 0007: `recorded_at`, classification within the session, the required `condition_id` key |

## 9. Open decisions

1. **Uniqueness of the Pupil Cloud identifier.** Proposed migration 0006 makes
   a non-null identifier unique per study among non-archived references,
   ignoring letter case, after a read-only preflight
   (`supabase/preflight/0006_duplicate_pupil_recording_ids.sql`). Confirm that
   archived references should not count, and that the workspace need not be
   part of the key (the identifiers are UUIDs).
2. **Status of a synchronised reference.** References created from Pupil Cloud
   are marked `available`, on the assumption that a recording listed in the
   study's workspace is a usable file. Confirm.
3. **Duplicates.** Since 10A a recording is a duplicate only by its Pupil Cloud
   identifier (compared without letter case, as migration 0006); the 1-second
   duration tolerance of 9B is retired.
4. **Research project.** Decided in 9C: the study is the Pupil Cloud project
   `daniel test`, identified by its UUID in a server-side secret. The name is a
   consistency check; renaming the project in Pupil Cloud stops the connection
   until the constant is updated. Confirm this behaviour.
5. **Participant code and condition.** Decided in 10A: the code is the wearer
   name; the condition is classified manually after the experiment. Confirm
   that a wearer name must contain at least one digit to be read as a code.
6. **Synchronisation history.** The last discovery and synchronisation times
   are kept in memory. A persistent record needs a server-side design.
7. **Status of a new session.** A session created from recordings is
   `completed` with participation `unknown`. Confirm. Since Phase 17 a later
   recording joins the child's one experiment with a flag (see
   `docs/data-model.md`, open question 38).
8. **Size limit.** Discovery processes at most 2,000 recordings per project.
9. **Automatic retrieval of mapped fixations (Phase 18A).** Not built. It needs
   a successful live diagnostic, confirmation from Pupil Labs that the
   enrichment export address is supported, and an explicit decision of the
   project owner.
