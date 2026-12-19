# Pupil Cloud integration (Phases 9B and 9C)

Phase 9B added the recording management workspace and the integrations page.
Phase 9C adds a **server-side connection test** (`pupil-connection-test`, a
Supabase Edge Function) and the live gateway that calls it. The browser still
sends no request to Pupil Cloud and holds no Pupil Labs token. Recording
discovery and synchronisation against the live service are **not enabled**.

> The database may hold synthetic data only until the security and ethics
> review has approved real data. Entering a Pupil Labs token and enabling the
> live connection (Phase 9) require the same review.

Related documents: [`pupil-cloud-api.md`](pupil-cloud-api.md) (the official API
and its capability matrix), [`pupil-connection-test.md`](pupil-connection-test.md)
(the connection test, Hebrew) and
[`pupil-edge-functions-setup.md`](pupil-edge-functions-setup.md) (deployment
from the Supabase Dashboard, Hebrew).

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
  project's recordings. Later discovery reads the project's recording
  identifiers and then individual recordings from that list only
  (`supabase/functions/_shared/recordingScope.ts`, tested, not deployed).
- Anything that cannot be verified fails closed: no state other than
  `connected` permits further work, and `connected` requires every check.
- `PUPIL_ALLOWED_LABEL_ID` and `PUPIL_ALLOWED_LABEL_NAME` from the first 9C
  draft are retired; the function ignores them.

## 1. Status

| Workspace | Gateway | What the integrations page shows |
| --------- | ------- | -------------------------------- |
| Database (configured build) | `EdgeFunctionPupilCloudGateway` (one per study session) | "טרם נבדק" until an administrator runs the connection test; then the state the function returned. Discovery and synchronisation are disabled. |
| Demo (synthetic data) | `MockPupilCloudGateway` | "מצב הדגמה – ללא חיבור". Actions work on a synthetic listing built from the demo dataset. |
| – | `NotConfiguredPupilCloudGateway` | Kept for tests and as a safe default; sends no request. |

The application never reports a successful connection that did not happen.
`connected` is shown only when the Edge Function returned it with every check
passed; the frontend rejects any other combination
(`parseConnectionTestBody`). The demo gateway reports `simulated`, and the page
states that the listing is synthetic. The live integration is disabled by
default: until the secret `PUPIL_INTEGRATION_ENABLED` is exactly `true`, the
function reports "טרם הוגדר" and contacts nothing.

## 2. Architecture

```
IntegrationsPage → PupilCloudCard → usePupilCloud() → PupilCloudGateway
                                  ↘ SyncPreviewDialog → services/pupilCloudSync.ts
```

- **`PupilCloudGateway`** (`src/repositories/PupilCloudGateway.ts`):
  `mode` (`demo` | `live`), `features` (`connectionTest`, `discovery`),
  `getStatus()`, `checkConnection()`, `listRecordings()` and
  `recordSynchronization(linkedCloudIds)`. It returns
  metadata only (`PupilCloudRecordingCandidate`: Pupil Cloud identifier,
  participant label, recording date, condition, duration) and never writes
  research data. Failures are `PupilCloudError` with a reason code
  (`not_configured`, `unavailable`, `unauthorized`, `failed`, `not_enabled`);
  the interface shows a fixed Hebrew message and never quotes the server.
- **Where it is chosen.** Only in `src/App.tsx`, next to the choice of the
  study repository: the demo workspace gets a `MockPupilCloudGateway` (one per
  demo repository), the database workspace gets
  `DatabaseServices.createPupilCloudGateway(studyId)`, which
  `createSupabaseServices` implements with `EdgeFunctionPupilCloudGateway` over
  `supabase.functions.invoke` (one gateway per study repository).
  `ResearchApp` provides it through `PupilCloudContext`; components read it with
  `usePupilCloud()` and never construct one.
- **Saving.** Approved matches become new recording references through the
  study repository (`useStudyData().applyChanges`), like every other change.
  The gateway is told about the completed synchronisation afterwards.

### The live gateway (Phase 9C)

The live gateway calls **Supabase Edge Functions only**. The browser never calls
Pupil Cloud and never holds a Pupil Labs token.

1. The Edge Function holds the Pupil Labs token as a server-side secret of the
   Supabase project (`PUPIL_CLOUD_TOKEN`). It is never placed in the frontend,
   in a GitHub variable, in a table or in the repository, and users are never
   asked to paste one.
2. The function verifies the caller's session and an active **administrator**
   membership in the study with the caller's own JWT, under Row Level Security,
   and decides the role itself. It uses no secret or service-role key.
3. It binds access to one study (`PUPIL_AUTHORIZED_STUDY_ID`), one workspace
   and one project, all server-side secrets.
4. In 9C it validates the connection only and returns fixed codes and a count –
   no names, identifiers, video, gaze data or upstream responses.
5. Writing references will stay in `save_study_changes`, so the version checks,
   policies and audit log apply unchanged.

The Content-Security-Policy did not change: the browser talks to the Supabase
origin only, and `validate-dist.mjs` still rejects any Pupil Labs address in the
published files. The API was reviewed against the official specification in
9C; see [`pupil-cloud-api.md`](pupil-cloud-api.md).

## 3. Matching rules

`buildSyncPreview(dataset, candidates)` (`services/pupilCloudSync.ts`) is a
pure function: it classifies each candidate and changes nothing. Archived
records are excluded.

| Category | Meaning | Can be approved |
| -------- | ------- | --------------- |
| `new` | Exactly one child, session and condition match, and no reference to this condition has the same duration | Yes |
| `ambiguous` | The participant code is similar to more than one code, or the date, session or condition cannot be decided | No – reject only |
| `unmatched_participant` | No label, or no child with this code | No |
| `metadata_conflict` | Already linked, but the participant, date, condition or duration in Pupil Cloud differs from the study | No |
| `duplicate` | The identifier appears twice in the listing or is linked twice (compared without regard to letter case, like migration 0006), or an unlinked recording matches an existing reference of the same condition and duration | No |
| `linked` | Already linked and consistent | No (shown collapsed) |

Rules that follow from the data model:

- **Exact codes only.** A participant label matches a child only when the codes
  are identical, character for character, and no other code in the study is
  similar. Similar means: differs only in letter case (`007a` / `007A`), only in
  leading zeros (`7` / `007`), or lacks a twin suffix (`007` when the study has
  `007A` and `007B`). Similar codes make the item ambiguous and are listed as
  possible codes; none is ever chosen automatically. Codes are never parsed,
  padded or trimmed, so `007A` and `007B` remain two children.
- **Date, session and condition.** The recording date must equal the
  experiment date of exactly one session of that child, and the condition type
  must be one of that session's three conditions. A missing date, no session or
  several sessions on that date, or an untagged condition make the item
  ambiguous.
- **Duplicates.** Two durations are treated as equal within
  `DURATION_TOLERANCE_SECONDS` (1 second). A condition may legitimately have
  several recordings (a restarted recording), so another reference with a
  different duration does not block a match; it is shown as a note.
- **No automatic correction.** A conflict between Pupil Cloud and the study is
  reported. Nothing in the study is changed to agree with Pupil Cloud.

## 4. Approval and saving

1. **Search** (`חיפוש הקלטות חדשות`) lists the recordings and shows a count per
   category. **Preview** (`תצוגה מקדימה`) opens the dialog.
2. Researchers and administrators approve or reject each `new` item
   individually; ambiguous items can only be rejected. Viewers see the preview
   read-only. Decisions live in component state and are lost when the page is
   left.
3. **Sync** (`סנכרון הקלטות`) asks for confirmation, then
   `buildSyncChanges(dataset, candidates, approvedKeys)` recomputes the preview
   against the current data. If any approved item is no longer `new` – for
   example another researcher linked it in the meantime – nothing is saved and
   the user is asked to search again.
4. The approved items are saved in one all-or-nothing save. Each becomes a new
   recording reference: the Pupil Cloud identifier and duration from the
   listing, the matched session and condition, availability `available`,
   quality review `not_reviewed`, mapping and AOI annotation `not_started`, no
   flags. Nothing else is inferred.
5. Success is shown only after the repository confirmed the save; then the
   gateway records the synchronisation time.

## 5. The demo listing

`buildDemoCloudListing(dataset)` (`services/pupilCloudDemoListing.ts`) derives a
synthetic listing from the demo dataset so that every category appears: the
linked demo recordings (one with a duration that differs, a metadata conflict),
a new candidate for each missing expected recording that has a session date, an
identifier repeated in the listing, a candidate that duplicates an existing
reference, a code that does not exist, a twin code without its suffix, a code
in lower case, a code without its leading zeros and a date with no session. All
identifiers start with `demo-`. An empty dataset yields an empty listing.

The mock gateway waits 300 ms per call so that loading states are visible, and
can be told to fail the next call (tests only).

## 6. The integrations page

`#/integrations` (`חיבורי מערכת`) shows one card, "Pupil Labs · Pupil Cloud":

| Item | Source |
| ---- | ------ |
| מצב החיבור | Gateway status: טרם נבדק, טרם הוגדר, בודק חיבור, מחובר, חיבור חלקי, הרשאה חסרה, פרויקט המחקר לא אומת, שגיאת חיבור; in the demo מצב הדגמה – ללא חיבור |
| פרויקט מחקר | `PUPIL_CLOUD_PROJECT_NAME` – `daniel test` |
| אימות הפרויקט | Whether the server verified the project; in the demo, a statement that nothing is checked against Pupil Cloud |
| הקלטות בפרויקט | Live only: the number of recordings in the project, after verification |
| שלבי הבדיקה האחרונה | Live only: the six checks with the shared stage markers |
| סנכרון אחרון | Gateway status; "לא בוצע" until a synchronisation was saved |
| הקלטות מקושרות / לא מקושרות | `countCloudLinks(dataset)`: references with and without a Pupil Cloud identifier, archived excluded |

Actions: `בדיקת חיבור` – enabled for administrators in the database workspace
(`canTestIntegrations`) and for everyone in the demo; for other roles it is
disabled and the card says "בדיקת החיבור זמינה למנהלי המחקר בלבד".
`חיפוש הקלטות חדשות`, `תצוגה מקדימה` (every role) and `סנכרון הקלטות`
(researchers and administrators) are enabled only when the gateway offers
discovery, which in 9C is the demo only; in the database workspace they are
disabled, and the card says that discovery and synchronisation are not active
in this phase.

The page has loading, empty ("לא נמצאו הקלטות"), not-configured, unavailable,
unauthorised and error states. The mock gateway can produce each failure in
tests (`failNext`).

## 7. Tests

| File | Covers |
| ---- | ------ |
| `pupilCloudSync.test.ts` | Exact matching, case, leading zeros and twin suffixes, date/session/condition ambiguity, duplicates, conflicts, approval rules, re-validation before saving (a preview that became outdated saves nothing), link counts, the demo listing, both gateways and an unavailable service |
| `integrationsPage.test.tsx` | Not-configured state, simulated demo status, search summary, every preview category, ambiguous items that cannot be approved, saving only approved matches after confirmation, rejecting everything, an unavailable service, a viewer's read-only preview, demo versus live separation, and the live connection test (states, roles, no discovery) |
| `pupilConnection.test.ts` | The contract between the Edge Function and the frontend, strict parsing of its response, the gateway and the invoker |
| `supabase/functions/_tests/*.test.ts`, `scripts/edge-functions.test.mjs` | The Edge Function: every security case of Phase 9C, against mocked upstream services (see `pupil-connection-test.md`) |
| `recordingTable.test.ts`, `recordingsPage.test.tsx` | The recordings workspace: filters, grouping, missing expected recordings, summary cards, export, drawer and roles |

## 8. Open decisions

1. **Uniqueness of the Pupil Cloud identifier.** Proposed migration 0006 makes
   a non-null identifier unique per study among non-archived references,
   ignoring letter case, after a read-only preflight
   (`supabase/preflight/0006_duplicate_pupil_recording_ids.sql`). Confirm that
   archived references should not count, and that the workspace need not be
   part of the key (the identifiers are UUIDs).
2. **Status of a synchronised reference.** References created from Pupil Cloud
   are marked `available`, on the assumption that a recording listed in the
   study's workspace is a usable file. Confirm.
3. **Duration tolerance** of 1 second for duplicates and conflicts. Confirm.
4. **Research project.** Decided in 9C: the study is the Pupil Cloud project
   `daniel test`, identified by its UUID in a server-side secret. The name is a
   consistency check; renaming the project in Pupil Cloud stops the connection
   until the constant is updated. Confirm this behaviour.
5. **Participant label and condition in Pupil Cloud.** Where the lab records
   the participant code and the condition in Pupil Cloud (recording name,
   wearer, template, event) is not known and decides how the Edge Function
   builds a candidate.
6. **Synchronisation history.** The last synchronisation time is kept by the
   gateway in memory. A persistent record needs a server-side design.
