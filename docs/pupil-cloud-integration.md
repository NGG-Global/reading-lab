# Pupil Cloud integration (Phase 9B)

Phase 9B adds the recording management workspace and the integrations page. It
prepares the connection to Pupil Cloud without making one. The page is complete
and testable, but the application has **no live connection to Pupil Cloud**,
sends no request to it, and holds no Pupil Labs token.

> The database may hold synthetic data only until the security and ethics
> review has approved real data. Building the server-side connection (Phase 9)
> requires the same review.

## 1. Status

| Workspace | Gateway | What the integrations page shows |
| --------- | ------- | -------------------------------- |
| Database (configured build) | `NotConfiguredPupilCloudGateway` | "לא הוגדר". Every action is disabled; no request is sent. |
| Demo (synthetic data) | `MockPupilCloudGateway` | "מצב הדגמה – ללא חיבור". Actions work on a synthetic listing built from the demo dataset. |

The application never reports a successful connection that did not happen. The
`connected` status exists in the model for the future server-side
implementation only; neither current gateway can return it. The demo gateway
reports `simulated`, and the page states that the listing is synthetic.

## 2. Architecture

```
IntegrationsPage → PupilCloudCard → usePupilCloud() → PupilCloudGateway
                                  ↘ SyncPreviewDialog → services/pupilCloudSync.ts
```

- **`PupilCloudGateway`** (`src/repositories/PupilCloudGateway.ts`):
  `mode` (`demo` | `live`), `getStatus()`, `checkConnection()`,
  `listRecordings()` and `recordSynchronization(linkedCloudIds)`. It returns
  metadata only (`PupilCloudRecordingCandidate`: Pupil Cloud identifier,
  participant label, recording date, condition, duration) and never writes
  research data. Failures are `PupilCloudError` with a reason code
  (`not_configured`, `unavailable`, `unauthorized`, `failed`); the interface
  shows a fixed Hebrew message and never quotes the server.
- **Where it is chosen.** Only in `src/App.tsx`, next to the choice of the
  study repository: the demo workspace gets a `MockPupilCloudGateway` (one per
  demo repository), the database workspace gets `DatabaseServices.pupilCloud`,
  which `createSupabaseServices` sets to `NotConfiguredPupilCloudGateway`.
  `ResearchApp` provides it through `PupilCloudContext`; components read it with
  `usePupilCloud()` and never construct one.
- **Saving.** Approved matches become new recording references through the
  study repository (`useStudyData().applyChanges`), like every other change.
  The gateway is told about the completed synchronisation afterwards.

### The future live implementation

The live gateway will call **Supabase Edge Functions only**. The browser will
never call Pupil Cloud and will never hold a Pupil Labs token. The intended
division of responsibility, to be designed and reviewed in Phase 9:

1. The Edge Function holds the Pupil Labs token as a server-side secret of the
   Supabase project. It is never placed in the frontend, in a GitHub variable,
   in a table or in the repository, and users are never asked to paste one.
2. The function verifies the caller's session and an active membership in the
   study (the same rule as Row Level Security), and decides the role itself.
3. It returns the metadata fields of `PupilCloudRecordingCandidate` only – no
   video, no gaze data, no names.
4. Writing references stays in `save_study_changes`, so the version checks,
   policies and audit log apply unchanged.

The Pupil Cloud API itself (endpoints, authentication, the fields that carry
the participant label, date and condition, rate limits) was **not reviewed** in
this phase. It must be checked against the official Pupil Labs documentation
when the Edge Function is designed. The Content-Security-Policy does not need
to change for this design, because the browser talks to the Supabase origin
only.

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
| `duplicate` | The identifier appears twice in the listing or is linked twice, or an unlinked recording matches an existing reference of the same condition and duration | No |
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
| מצב החיבור | Gateway status (never "connected" in this phase) |
| מחקר מורשה | `PUPIL_CLOUD_STUDY_LABEL` – `daniel test` |
| הגדרת סביבת העבודה | Gateway status |
| סנכרון אחרון | Gateway status; "לא בוצע" until a synchronisation was saved |
| הקלטות מקושרות / לא מקושרות | `countCloudLinks(dataset)`: references with and without a Pupil Cloud identifier, archived excluded |

Actions: `בדיקת חיבור`, `חיפוש הקלטות חדשות`, `תצוגה מקדימה` (every role) and
`סנכרון הקלטות` (researchers and administrators). In the database workspace all
four are disabled and the card explains that the server-side service has not
been configured, and that tokens are never entered in the browser.

The page has loading, empty ("לא נמצאו הקלטות"), not-configured, unavailable,
unauthorised and error states. The mock gateway can produce each failure in
tests (`failNext`).

## 7. Tests

| File | Covers |
| ---- | ------ |
| `pupilCloudSync.test.ts` | Exact matching, case, leading zeros and twin suffixes, date/session/condition ambiguity, duplicates, conflicts, approval rules, re-validation before saving (a preview that became outdated saves nothing), link counts, the demo listing, both gateways and an unavailable service |
| `integrationsPage.test.tsx` | Not-configured state in the database workspace (no request), simulated demo status, search summary, every preview category, ambiguous items that cannot be approved, saving only approved matches after confirmation, rejecting everything, an unavailable service, a viewer's read-only preview, demo versus live separation |
| `recordingTable.test.ts`, `recordingsPage.test.tsx` | The recordings workspace: filters, grouping, missing expected recordings, summary cards, export, drawer and roles |

## 8. Open decisions

1. **Uniqueness of the Pupil Cloud identifier.** The database has a
   non-unique index on `recordings.pupil_cloud_recording_id` (decision 6 in
   [`database-schema.md`](database-schema.md)), so that a duplicate can be
   stored and reported. The preview detects duplicates, but two researchers
   synchronising at the same moment could both save the same identifier.
   Decide whether the Edge Function or a new migration should enforce
   uniqueness per study.
2. **Status of a synchronised reference.** References created from Pupil Cloud
   are marked `available`, on the assumption that a recording listed in the
   study's workspace is a usable file. Confirm.
3. **Duration tolerance** of 1 second for duplicates and conflicts. Confirm.
4. **Study label.** `daniel test` is a constant. The future service should
   derive the authorised workspace from server-side configuration, not from a
   label in the browser.
5. **Participant label and condition in Pupil Cloud.** Where the lab records
   the participant code and the condition in Pupil Cloud (recording name,
   wearer, template, event) is not known and decides how the Edge Function
   builds a candidate.
6. **Synchronisation history.** The last synchronisation time is kept by the
   gateway in memory. A persistent record needs a server-side design.
