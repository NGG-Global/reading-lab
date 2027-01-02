# Reading Lab – data model

This document describes the research data model introduced in Phase 3. The
TypeScript definitions in `src/models/` are the source of truth; this document
explains them and records the decisions behind them.

All data in the application is held in memory, and only synthetic data may be
used in the current phase: the built-in demonstration data, or a synthetic file
imported in the browser (see "Import, export and backup"). The model contains
no names, birth dates, contact details or free-text notes.

## Study design in brief

Each child takes part in three experimental conditions in one session:

| Order | Condition type     | Activity                                          | Printed language  |
| ----- | ------------------ | ------------------------------------------------- | ----------------- |
| 1     | `fictional_script` | Independent exploration of a fictional-script book | Fictional script  |
| 2–3   | `hebrew`           | Shared reading, narrated in Hebrew                | Hebrew            |
| 2–3   | `english`          | Shared reading, narrated in Hebrew                | English           |

The fictional-script book always comes first, presented open at the middle.
The two storybooks ("לא משנה מה" / *No Matter What* and "החיבוק הכי שווה")
follow in a counterbalanced order: the second book is one storybook in Hebrew or
in English, and the third is always the other storybook in the other language.
After the session the child's mother completes a CDI-III questionnaire.

Since Phase 17 the application documents and analyses the study only.
Registration and scheduling of participants happen in another system, so the
interface has no registration date, no registration statuses and no planned
appointments. Every experiment takes place in one session, and the experiment
date is the date of its recording.

## Entity relationship diagram

```mermaid
erDiagram
    FAMILY ||--o{ CHILD : "familyId (optional)"
    DYAD ||--|| CHILD : "dyadId"
    DYAD ||--|| CAREGIVER : "dyadId"
    CHILD ||--o{ SESSION : "childId"
    CHILD ||--o{ QUESTIONNAIRE : "childId"
    SESSION ||--|{ CONDITION : "sessionId (three expected)"
    SESSION ||--o{ RECORDING : "sessionId"
    SESSION |o--o{ QUESTIONNAIRE : "sessionId (optional)"
    CONDITION |o--o{ RECORDING : "conditionId (optional)"
    STORY |o--o{ CONDITION : "storyId (optional)"
    CONDITION ||--o{ PAGE_TURN_CODING : "conditionId (fictional script only)"
    RECORDING |o--o{ PAGE_TURN_CODING : "recordingId (optional)"
    CHILD ||--o{ H3_DECISION : "childId (one active at most)"
    PAGE_TURN_CODING |o--o{ H3_DECISION : "codingId (approval only)"
    STORY |o--o{ STIMULUS_EDITION : "storyId (null for the fictional script)"
    STIMULUS_EDITION ||--|{ REFERENCE_IMAGE : "editionId (sequence + revision)"
    RECORDING ||--o{ SPREAD_SEGMENT : "recordingId"
    REFERENCE_IMAGE ||--o{ SPREAD_SEGMENT : "referenceImageId (a fixed revision)"

    CHILD {
        string id PK "internal identifier"
        string code "research participant code"
        string dyadId
        string familyId "nullable"
        enum sex "male, female, unknown"
        list languageExposure "language + nullable percent"
        enum status "registered, active, completed, withdrawn"
        date registeredOn "nullable"
        date archivedOn "nullable"
    }
    CAREGIVER {
        string id PK
        string dyadId
        string familyId "nullable"
        enum status
        date registeredOn "nullable"
        date archivedOn "nullable"
    }
    SESSION {
        string id PK
        string childId FK
        int sequence
        enum status "scheduled, completed, cancelled"
        date experimentDate "nullable"
        decimal ageMonths "nullable"
        string researcherId "nullable"
        string protocolVersion "nullable"
        enum assignedOrder "A-D, nullable"
        enum participation "unknown, none, partial, full"
        enum completionReason "nullable"
        list interruptionReasons
    }
    CONDITION {
        string id PK
        string sessionId FK
        enum type "fictional_script, hebrew, english"
        string storyId FK "nullable"
        enum printedLanguage "nullable"
        int presentationOrder "nullable"
        enum participation
        int spreadsPresented "nullable"
        enum interruptionReason "nullable"
    }
    RECORDING {
        string id PK "local recording identifier"
        string pupilCloudId "nullable"
        string sessionId FK
        string conditionId FK "nullable"
        decimal durationSeconds "nullable"
        string recordedAt "nullable"
        enum availability
        enum qualityReview
        enum mapping
        enum aoiAnnotation
        list qualityFlags
    }
    QUESTIONNAIRE {
        string id PK
        string childId FK
        string sessionId FK "nullable"
        string type "CDI-III"
        string version "nullable"
        enum status "not_sent, sent, completed"
        date completedOn "nullable"
        decimal vocabularyScore "nullable"
        decimal grammaticalComplexityScore "nullable"
        decimal languageUseScore "nullable"
    }
    STORY {
        string id PK
        string titleHe
        string titleEn "configurable"
    }
    PAGE_TURN_CODING {
        string id PK
        string conditionId FK "fictional-script condition"
        string recordingId FK "nullable"
        enum direction "left_to_right, right_to_left, no_turn, assisted, unclear"
        enum presentedOpenAtMiddle "yes, no, unknown"
        int firstTurnTimeMs "video time, nullable"
        enum startCaptured "yes, no, unknown; null in version 1"
        enum assistance "independent, assisted, unknown; null in version 1"
        string coderId "researcher code"
        string codingVersion
        date codedOn
        string reviewedAt "instant, nullable"
        date archivedOn "nullable"
    }
    H3_DECISION {
        string id PK
        string childId FK
        enum outcome "approved, excluded"
        string codingId FK "approved only"
        enum reason "nullable"
        string decidedBy "researcher code"
        string decidedAt "instant"
        date archivedOn "nullable"
    }
```

`FAMILY` and `DYAD` are identifiers shared between records, not stored entities.
Children and caregivers are stored together in `StudyDataset.participants` as a
discriminated union on `role`.

## Design decisions

### The child is the research participant

- `Participant` is a union of `ChildParticipant` and `CaregiverParticipant`.
  Research attributes (`code`, `sex`, `languageExposure`) exist only on the child
  type, so the compiler prevents them from being read from a caregiver.
- Sessions and questionnaires reference `childId`. The dyad is reached through
  the child, so the relationship is stored once.
- A caregiver record is a role within one dyad, not a person. A parent of twins
  appears once in each dyad; the link between the two is `familyId`. No summary
  metric counts caregivers.
- `services/participants.ts` provides `listChildren`, `isChild`, `getFamilyKey`
  and `findSiblings`. Use them instead of filtering on `role` by hand.

### Identifiers and participant codes

- `id` is the internal unique identifier (`RL-C-014`). `code` is the research
  participant code and is always a string, stored exactly as entered: `007`
  keeps its leading zeros and `012A` keeps its letter suffix.
- Codes are never parsed as numbers. For duplicate detection only,
  `normalizeParticipantCode` compares codes without leading zeros and without
  regard to letter case, so `007` and `7` are reported as ambiguous while `012A`
  and `012B` remain distinct. The stored values are not changed.

### Sessions: one experiment per child, dated by its recording (Phase 17)

- **A session record is the child's experiment.** Every experiment takes place
  in one session, so the interface creates a session only for a child who has
  none (from the participant card, together with a new participant, through
  the CSV import or through the Pupil Cloud synchronisation). A second session
  cannot be created. A child with more than one session (an older record) is
  left as it is and reported (`several_experiments`).
- **The experiment date is the recording date.** `deriveExperimentDate`
  (`services/experimentDate.ts`) returns the local date, in `Asia/Jerusalem`,
  of the earliest recording of the session with a known `recordedAt`
  (`source: 'recording'`). Without such a recording it shows a stored date only
  as `source: 'stored'`, and otherwise nothing (`'none'`, "טרם קושרה הקלטה").
  The date is never entered by hand and never changed automatically. Saving
  the experiment form – an explicit action, announced in the form beforehand –
  stores the recording date in `Session.experimentDate` in place of a
  different stored date; nothing else redates a record. A stored date that differs from the recording date
  (`experiment_date_differs`) and recordings of one session on several local
  dates (`recordings_on_several_dates`) are reported, not corrected. Every
  screen, table, export and the weekly chart of the dashboard use the derived
  date (`buildExperimentDates`).
- `participation` describes what the child actually did (`unknown`, `none`,
  `partial`, `full`). A documented experiment with `participation: 'none'` is a
  valid record – for example a child who refused to wear the glasses.
- `status` is kept in the model and the database for older records
  (`scheduled`, `completed`, `cancelled`). Every new session is `completed`,
  meaning that the experiment took place; the field is shown only on a record
  whose status is something else, so that it can be corrected
  (`session_not_completed` in the research status).
- `completionReason` holds one structured reason for how the experiment ended.
  New records are offered `protocol_completed`, `ended_early` and
  `not_started` only; a reason about an appointment that did not take place
  (`no_show`, `illness`, `family_cancelled`, `lab_cancelled`) is shown and kept
  on an older record. `interruptionReasons` lists everything that interrupted
  the experiment.
- `ageMonths` is recorded per session with decimal precision. No birth date is
  stored, so the age is entered, not calculated.
- `sequence` is 1 for every new session; older records keep their numbers.

### Withdrawal (Phase 17)

The interface records one fact about a child's place in the study: whether the
child withdrew ("פרש/ה מהמחקר", yes or no). The model and the database keep
`Participant.status` and `registeredOn`; `statusForWithdrawal`
(`services/participantEditing.ts`) maps the choice: withdrawn → `withdrawn`;
not withdrawn → `active` for a new child or a child whose withdrawal was
removed, and otherwise the stored value unchanged. Children created by the
Pupil Cloud synchronisation keep the status `registered` that the server sets.
New records get `registeredOn: null`. The participant filters group children by
withdrawal only, and the dashboard counts children in the study and withdrawn
children, with no registration or scheduling figures.

### Experimental conditions

- Every session has three condition records, one per `type`, whatever the
  session status. A condition that was not presented is recorded with
  `participation: 'none'`; a condition that has not been observed yet is
  recorded with `participation: 'unknown'` and `null` details. Missing conditions
  are therefore visible instead of absent.
- `type` identifies the expected condition. `storyId` and `printedLanguage`
  record what was observed and are separate variables: the same story is read in
  Hebrew by some children and in English by others.
- `presentationOrder` is the observed position (1–3), `null` when unknown or
  when the condition was not presented.
- `buildSessionConditionOverview` always returns three slots in a fixed order,
  including a placeholder when a record is missing altogether.

### Recordings

- A recording belongs to a session and, when known, to one condition. Several
  recordings may reference the same condition, because a recording can be
  interrupted and restarted.
- Four independent variables describe a recording and must not be merged:

  | Field           | Question it answers                  | Values                                                              |
  | --------------- | ------------------------------------ | ------------------------------------------------------------------- |
  | `availability`  | Do we have the file?                 | `available`, `pending_transfer`, `missing`, `corrupted`             |
  | `qualityReview` | Is the recording good enough to use? | `not_reviewed`, `approved`, `requires_review`, `unusable`           |
  | `mapping`       | Was gaze mapped onto the book?       | `not_started`, `in_progress`, `completed`, `failed`, `not_applicable` |
  | `aoiAnnotation` | Were areas of interest annotated?    | `not_started`, `in_progress`, `completed`, `not_applicable`         |

  An approved recording can still fail mapping. Mapping progress is measured
  against available, approved recordings for which mapping applies.
- `qualityFlags` holds structured observations (`short_duration`,
  `glasses_removed`, `book_partially_visible`, `tracking_interrupted`,
  `incomplete_reading`, `manual_review_required`, `poor_calibration`, …; 13 in
  all, listed in the data dictionary below). A flag is a finding for review. It
  does not exclude the recording from the research and does not change its
  quality review status; only a researcher's explicit decision does.
- `pupilCloudId` is an opaque optional string. It is never parsed or rewritten;
  for duplicate detection it is compared without regard to letter case, the
  rule of migration 0006 (unique per study among non-archived references).
  Discovery and synchronisation from Pupil Cloud (Phase 10A) and their
  matching rules are described in
  [`pupil-cloud-integration.md`](pupil-cloud-integration.md).
- `recordedAt` is the start of the recording exactly as Pupil Cloud reported it
  (RFC 3339 with an offset), or `null`. It is never rewritten. The local date and
  start time shown in the interface are derived from it in `Asia/Jerusalem`
  (`utils/researchTime.ts`); after midnight local time the local date is the next
  day even when the UTC date is not.
- **Classification is separate from participant matching.** A recording linked
  to a verified participant and session but to no condition (`conditionId =
  null`) is **awaiting book classification** ("ממתינה לסיווג ספר"). That is a
  valid research record, not an invalid or unusable one. The condition is chosen
  manually from the three conditions of the recording's own session; nothing
  assigns it automatically by duration or order, and a condition may have
  several recordings. A presented condition with no available recording is still
  reported as a missing expected recording; the row notes how many recordings of
  the session await classification, so a reviewer can tell an unclassified
  recording from a missing one.

### Classification review (Phase 10B.1)

Researchers have no time to classify clips during a session, so classification
happens afterwards, while watching the scene video. Three fields on the
recording keep the result (migration 0009):

| Field                     | Meaning                                                                 |
| ------------------------- | ----------------------------------------------------------------------- |
| `classificationStatus`    | `pending` (awaiting classification), `verified` (classified and confirmed by watching), `test_clip`, `cannot_determine` |
| `observedStoryId`         | The story seen in the clip; `null` for the fictional-script book or when nothing was observed |
| `observedPrintedLanguage` | The printed language seen (`fictional_script`, `hebrew`, `english`), or `null` |

Rules (`services/recordingClassification.ts`, enforced by
`recordings_classification_consistent` in the database):

- Only a `verified` clip has an observation and must have a condition. The
  fictional-script book has no story; a storybook edition has one. A `test_clip`
  or `cannot_determine` clip has no condition and no observation. A `pending`
  clip has no observation and may keep a condition set before Phase 10B.1.
- The observation is what the reviewer saw, kept as observed. The condition is
  linked automatically only when exactly one condition of the clip's own
  session documents the same story and printed language. Otherwise the
  reviewer chooses the condition explicitly. A difference between the
  observation and the documented condition (`story_differs`,
  `printed_language_differs`, `condition_not_documented`) is shown as a
  protocol deviation for review. It never changes the session's conditions.
  The spoken narration is Hebrew in both shared-reading conditions, so there is
  no spoken-language field.
- Returning a `verified` clip to `pending` removes its condition, so a reopened
  clip cannot keep a link nobody confirmed. A 10A classification that was
  never reviewed stays `pending` with its condition and is shown as "טרם אומת
  בצפייה".
- Classification and quality flags are saved together as one versioned update
  of the recording. Corrections are new versions, recorded in the audit log
  (column names only).
- Nothing is inferred from order, duration or the number of clips: not the
  book, the language, task completion or quality. An interruption is the
  quality flag `recording_interrupted`; it excludes nothing.

The queue "ממתינות לסיווג" on the recordings page groups clips by child and
session. Within a session, clips are ordered by the instant of `recordedAt`;
clips with an unknown start come last, in dataset order, and are marked as
such. Identifiers never decide the order. Archived records are not listed.
"שמירה ומעבר לבאה" moves to the next clip only after the repository confirmed
the save; "דילוג ללא שמירה" moves on and saves nothing.

The reviewer may open a scene video from their own device. The browser plays
it from an object URL held in memory and revokes the URL when the clip changes,
the file is removed, the tab is left, the user signs out or the page unmounts.
The file, its frames, name, path and URL are never saved or sent. The reviewer
confirms that the file belongs to the recording before saving, and a duration
difference of more than two seconds is shown as a warning. Player time is
video time, not an eye-tracker timestamp, and is not frame-accurate. Since
Phase 15 the video may also come from an export folder, with an association
verified by content (next section).

### Scene video from an export folder (Phase 15)

Remote playback from Pupil Cloud was found infeasible
(`phase-10b2-remote-playback.md`, section 8). Instead, a reviewer downloads
recordings from Pupil Cloud's own interface ("Timeseries Data + Scene Video"),
extracts the archive and selects the folder once in the classification queue
(`SceneVideoBatchCard`). Nothing is uploaded, saved or sent.

Reading (`services/sceneVideoBatch.ts`, `readSceneVideoBatch`):

- The selection is grouped by folder (the path without its last segment).
  Only `info.json` is read, at most 1 MiB, eight at a time; at most 50,000
  files and 2,000 folders are accepted, otherwise nothing is read. A folder
  with more than one `info.json` (for example in different letter case) is not
  read at all and its videos are never offered.
- `parseRecordingInfo` keeps exactly two fields: `recording_id` (a UUID,
  compared in lower case) and `duration` (non-negative integer nanoseconds,
  otherwise unknown – never 0). Wearer, workspace, template and device fields
  are discarded as soon as the JSON is parsed and never kept.
- A scene video is a file whose name matches the documented pattern
  `<hex>_<start>-<end>.mp4`, with whole or decimal times; other MP4 files are counted, never offered. Videos
  are ordered by their section start time (compared exactly, with or without decimals) and are never
  read until the reviewer plays one.
- Folder names, which contain the Pupil Cloud recording name, are never shown,
  compared or stored. The report on screen holds counts only.

Matching (`matchSceneVideos`): a folder belongs to a recording only when its
`recording_id` equals the `pupilCloudId` of exactly one non-archived recording
of the study shown. A folder of another study or project, an unsynchronised
recording or an archived child is counted as "not in the study" and never
offered. Two folders naming one recording, or one identifier on two
recordings, are ambiguous and match nothing. A difference of more than two
seconds between the `info.json` duration and the recorded duration is flagged.

Association (`LocalVideoPlayer`): a clip has one of four states – none,
unconfirmed, confirmed by hand, verified. **Verified** requires a video from
the matched folder, no `info.json` duration difference and no difference
between the video's own duration and the recorded one; the reviewer does not
tick the confirmation box then. A flagged difference or a manually chosen file
needs the manual confirmation of Phase 10B.1; so does one section of a
recording that Pupil Cloud split into several scene videos, because a section
is shorter than the recording.
The H3 observation panel and the spread timeline take player time only from a
confirmed or verified video of the clip shown; the player's state is keyed by
the recording, so a time from the previous clip is never used.

Lifetime: the folder lives in `SceneVideoBatchProvider` (memory only, under
`ResearchApp`), so removal, sign-out, session expiry, a study switch and a
reload forget it. A reading that finishes after the folder was removed or
replaced is discarded. Object URLs are created per clip and revoked as in
Phase 10B.1.

The player offers play and pause, ±5 s, a frame step of 1/30 s (the documented
scene-camera rate; nominal, not frame-accurate), speeds 0.25–2, a slider with
millisecond steps, the time as `mm:ss.mmm` and in milliseconds, keyboard
shortcuts (K, J, L, comma, period) when the player has focus, full screen
(where the browser allows it) and pinning the player above the forms while
scrolling. A bar above the video names the clip shown and its association
state, also in full screen.

### Missing expected recordings

A condition is *expected to have a recording* when it was presented
(participation `full` or `partial`) in a completed session. When no recording
with availability `available` belongs to it, the recordings workspace reports
a missing expected recording (`services/recordingTable.ts`). This is a finding
about a condition, not a recording: it has no identifier, duration or status,
is listed only when the user asks for it, and is never counted among the
recordings. A recording whose file is `missing`, `pending_transfer` or
`corrupted` is a recording reference and is counted as one; its condition is
also reported as missing an available recording.

### Recordings workspace

The recordings page (`#/recordings`) lists one row per recording reference,
with the child, session date, story, printed language, condition, duration and
the four statuses. Search, sorting, filters (multi-select, status, quality
flags, duration range), grouping by child or condition and the summary cards
are pure functions in `services/recordingTable.ts`. Each summary card opens the
table with the filter that reproduces its count. A status, flag or duration
filter never matches a missing expected recording, and a recording of unknown
duration is excluded once a duration range is set.

The detail drawer shows the recording, its child and session, the quality
review, the processing statuses and the change history. Researchers and
administrators edit the quality review status and the quality flags there, as
one versioned save. Mapping and annotation are edited in the participant card,
as before. No eye-tracking measure is computed or shown.

The change history comes from `StudyRepository.getRecordHistory`: in the demo
workspace, the changes made during the current visit; in the database, the
audit log, which only administrators may read (other roles see the record's
version). The audit log stores column names, never values.

### CDI-III questionnaire

- One record per child, optionally linked to a session.
- The three scores are **raw values as entered**. The application defines no
  scoring rules, no normative values, no percentiles and no maximum scores for
  the Hebrew questionnaire, and validation applies no upper limit.
- A score of `0` is a real result. A score that was not entered is `null`.
- `completedOn` is kept only for a completed questionnaire. A completed
  questionnaire without a date means the date is unknown; a date on a
  questionnaire that was not completed is reported as a data issue.

### Page-turn coding (H3, Phases 11 and 10C)

The raw observation of hypothesis H3
([`research-analysis-specification.md`](research-analysis-specification.md),
section 4): the first action with the fictional-script book, as a reviewer saw
it in a clip. Models in `models/pageTurn.ts`, rules in
`services/pageTurnCoding.ts`, the form in `services/pageTurnCodingEditing.ts`.

- **Coding version 2 (Phase 10C) is the observation scheme.** A
  `PageTurnCoding` of version 2 stores:
  - `direction`: the **physical** movement of the sheet from the child's
    viewpoint – `left_to_right` (from the child's left side to the child's
    right side), `right_to_left`, `no_turn` (no page was turned in the clip) or
    `unclear` (a page was turned, but the sides cannot be seen). The labels on
    screen name the side the sheet moved **from** and **to**;
  - `assistance`: `independent`, `assisted` or `unknown`. From version 2
    `assisted` is never a direction, so the direction of an assisted turn is
    kept as seen;
  - `startCaptured`: `yes`, `no` or `unknown` – whether the clip shows the
    start of the presentation, so that the action seen is the first one;
  - `presentedOpenAtMiddle` (`yes`/`no`/`unknown`), the clip watched
    (`recordingId`, optional), `firstTurnTimeMs` and the reviewer;
  - `reviewedAt`: the review instant, set by the database on every change of
    the observation (in the demo: the save time).
- **Video time, not eye-tracker time.** `firstTurnTimeMs` is the player time in
  milliseconds from the start of the clip's scene video. In the queue it is
  captured from the **paused** local player (`LocalVideoPlayer`,
  `onPausedTimeChange`) and can be corrected by hand before saving; it is
  offered only for a video the reviewer confirmed as belonging to the clip. It
  is not frame-accurate and the form says so. An event time requires a clip and
  is not allowed for `no_turn`.
- **The reviewer is the signed-in member.** There is no reviewer field: the
  database accepts a version 2 observation only in the caller's own name, and
  only its reviewer may correct it (`canCorrectCoding`). In the demo the
  reviewer is `DEMO_REVIEWER_CODE` (`RA-01`). A membership without a
  researcher code cannot record observations.
- **Version 1 (Phase 11) is kept as recorded**: `assisted` as a direction,
  `startCaptured`, `assistance` and `reviewedAt` `null`. It is shown and
  derived, never corrected in place.
- **Raw data only.** `not_reviewed` is not stored (a condition without an
  active coding is "not reviewed", `summarizePageTurnCoding`), and
  `hebrew_consistent` is never stored.
- **The agreed first-turn code** (`firstTurnOf`) maps an observation onto the
  codes of the specification: assistance `assisted` (or a version 1 `assisted`)
  → `assisted`; `no_turn` and `unclear` → themselves; a visible direction with
  assistance `unknown` → `unclear`; otherwise the direction. `not_reviewed` is
  the absence of an observation.
- **The convention is versioned.** `deriveHebrewConsistent` maps
  `left_to_right` → 1 and `right_to_left` → 0 under conventions 1 and 2
  (identical), everything else → missing, and an assisted or
  unknown-independence observation → missing. An unknown version derives
  nothing. The per-observation value is shown in the participant card as "not
  for analysis"; the analysis value exists only for an approved observation
  (see "H3 adjudication").
- **Several observations are kept side by side**: per clip, per session and
  per reviewer. The queue panel lists all observations of the condition in clip
  order; the application never chooses, merges or votes between them.
- **Only the fictional-script condition is observed.** The queue shows the
  observation panel only for a clip classified to that condition; the
  participant card offers manual entry without a player.
- **Archived, never deleted.** An archived observation keeps `archivedOn`,
  stays in the dataset and in backups, and is no longer active. In the database
  only administrators archive. The condition and the coding version cannot
  change after creation.
- Reclassifying a recording after it was observed is not blocked; it is
  reported by `validateDataset` (`page_turn_recording_mismatch`), like an
  observation of a condition that is not the fictional-script one
  (`page_turn_condition_mismatch`).

### H3 adjudication (Phase 10C)

The child is the statistical unit, so several clips, sessions or reviewers
never create several outcomes. `services/h3Assessment.ts` computes one outcome
per child; `services/h3DecisionEditing.ts` builds decisions;
`components/h3/` renders the "הכרעת H3" tab of the recordings page.

- **Chronology.** A child's observations are ordered by session number, then by
  the clip's position among the clips of the condition by the `recordedAt`
  instant, then by video time – **never by identifier**. A clip without a start
  time has no position.
- **Flags** (`H3Flag`) mark cases the application never decides itself:
  `assisted_first_action` (the first observed action was assisted and later
  observations exist), `start_not_captured` (start `no` or `unknown`; also
  every version 1 observation), `chronology_uncertain` (several clips and a
  clip without a start time, or an observation without a clip), `later_clip`
  (the observation is not in the first clip), `non_standard_presentation`
  (not presented open at the middle, or not documented),
  `multiple_sessions`, `conflicting_observations` (observations differ in clip,
  direction, assistance, start or presentation; a different video time alone is
  not a conflict) and `multiple_decisions`.
- **Decision.** `H3Decision` holds at most one active decision per child:
  `approved` with the selected `codingId`, or `excluded` without one. A reason
  code (`H3DecisionReason`) is required for an exclusion and for approving when
  any flag applies. Nothing is preselected, even for a single observation. The
  decider is the signed-in member and `decidedAt` is set at save time (by the
  database). A decision changes no observation.
- **Outcome** (`H3Outcome`): `eligible` only for an explicitly approved, active
  observation whose first-turn code is `left_to_right` or `right_to_left`,
  with a reason when flagged and no observation reviewed after the decision;
  then `first_turn` and `hebrew_consistent` (1 or 0) and the convention version.
  Otherwise `excluded` with a reason (`H3ExclusionReason`): `not_reviewed`,
  `pending_approval` (an unflagged observation awaits explicit approval),
  `needs_adjudication` (with the flags as details), `decision_outdated` (an
  observation was reviewed or archived after the decision), `excluded_by_decision`,
  `no_turn`, `assisted`, `unclear`, `assistance_unknown`, `unknown_convention`
  or `withdrawn` (provisional rule, open question 30). All of them are missing,
  never zero.
- **Independent of everything else.** Eligibility for H3 does not depend on
  mapping, AOI annotation, quality review or flags of any recording, on the
  shared-reading conditions or on the CDI-III questionnaire.
- **Archived children and caregivers** are not assessed. Archiving a decision
  (administrators) returns the child to `pending_approval` or
  `needs_adjudication`; the record is kept.
- **Exports (demo only).** `buildH3Exports` writes `H3_Binomial_Test.csv`
  (`participant_id`, `first_turn`, `hebrew_consistent`; one row per eligible
  child) and `Exclusions.csv` (`participant_id`, `hypothesis`, `reason_code`,
  `detail_codes`; one row per other active child) through `toCsv`: UTF-8 with
  byte order mark, CRLF, the participant code as text exactly as stored, and
  numeric 0/1. Neither file contains times, media, recording or record
  identifiers, reviewer codes or the convention version. The application runs
  no statistical test. In the database workspace export is not offered
  (`canExport`).

### Stimulus library and spread timeline (Phase 12)

A recording is linked to the printed book the child saw through a versioned
reference image of each cover, title page or spread. The models are in
`models/stimulus.ts`; the services are `services/stimulusLibrary.ts`,
`services/stimulusIndex.ts`, `services/stimulusImport.ts`,
`services/zipArchive.ts`, `services/spreadTimeline.ts` and
`services/spreadSegmentEditing.ts`; the UI is the page "ספרי הניסוי"
(`#/stimuli`, `components/stimuli/`) and the panel "ציר הכפולות" in the
classification queue.

- **Four separate variables.** The story (`storyId`, `null` only for the
  fictional-script book), the printed language, the edition
  (`StimulusEdition.editionCode`, unique per story and language, letter case
  ignored) and the position of an image in the sequence the child meets the
  images (`ReferenceImage.sequence`, 1–999). The cover and the title page are
  image kinds of their own (`cover`, `title`) and are never counted among the
  spreads: spreads are numbered by their place among the spreads only. A
  printed page label (`pageLabel`) is shown and never orders anything. No
  layout is assumed to be shared between languages; each edition has its own
  sequence.
- **Metadata and hashes only.** A `ReferenceImage` holds the edition, sequence,
  kind, revision, the SHA-256 of the PNG file, width, height, byte size and the
  page label – never the image, its file name or path. The images are read on
  the device (a folder or a ZIP file), kept in memory by
  `ReferenceImageStoreProvider` (keyed by hash, shown as `data:` URLs) and gone
  on reload; they are never uploaded or stored in the browser.
- **The image set.** A folder or ZIP holds `index.csv` and a `References/`
  folder with PNG files; `Preview.jpg` and any file not listed are never read.
  `index.csv` has the columns `order` (unique positive integer, the sequence),
  `kind` (`cover`, `title` or `spread`), `file` (a PNG name in `References/`)
  and `page_label` (optional, display only); other columns are ignored. The
  reader rejects the whole set on any finding (`ImageSetIssueCode`): a missing
  or repeated index, missing columns, a duplicate order or file, an invalid
  kind, name or label, a missing or invalid image, no spread, or a set over the
  limits. ZIP reading (`zipArchive.ts`, no new dependency) rejects unsafe
  paths (absolute, a drive letter, a backslash, a control character, or an
  empty, `.` or `..` segment),
  duplicate names, encrypted entries, symbolic links, ZIP64, overlapping or
  trailing data, CRC mismatches and expansion beyond the limits (archive
  512 MiB, 1,000 entries, 50 MiB per entry, a compression ratio of 100 for
  entries over 1 MiB, `index.csv` 256 KiB, 200 images, 512 MiB of images,
  16,384 pixels per side, 60 megapixels per image). Deflated entries need
  `DecompressionStream`; otherwise the set is rejected with a request to
  choose the unpacked folder. All limits are provisional (open question 31).
- **Revisions are immutable.** The structure of an edition (its positions and
  their kinds) is fixed when it is created. A set chosen again is matched to
  the saved revisions position by position, by content hash only
  (`planReselection`): an identical image is loaded, an image identical to an
  earlier revision is loaded as that revision, and a changed image is not
  loaded. A changed image becomes the next revision of its position only after
  an explicit confirmation (`buildNewRevisionChanges`); a set with another
  structure is rejected. Segments keep the revision they were marked on and
  are flagged `superseded_revision`; nothing is transferred to a new image.
  Correcting such a segment keeps its revision unless the reviewer explicitly
  ticks re-marking on the current one.
- **Spread segments.** A `SpreadSegment` is one stable display of one
  reference image in the scene video of one recording: `startMs` and `endMs`
  in milliseconds from the start of the video (`timebase` `scene_video_ms`:
  player time, not an eye-tracker timestamp, not frame-accurate), the
  reviewer (the signed-in member) and `reviewedAt` (set at save time; by the
  database in the database workspace). A gap between segments (a page turn) is
  the absence of a segment and is shown, never flagged. A return to an earlier
  spread is another segment: visits are counted per position across the clips
  of the condition, ordered by the clip's `recordedAt` instant and then by
  video time – never by identifier.
- **Findings, never corrections.** Segment flags: `overlap`,
  `beyond_recording` (after the known duration), `superseded_revision`,
  `edition_mismatch` (the edition is not of the clip's book and printed
  language) and `invalid_time`. Timeline flags: `mixed_editions`,
  `skipped_spread` (a spread between the first and last marked spreads with no
  segment) and `order_uncertain` (several clips and one without a start time).
  Invalid times block saving; overlap and a time past the recording are
  warnings. The edition is preselected only when exactly one active edition
  matches the clip's book and printed language (the observed book of a
  verified clip, otherwise the condition's).
- **No gaze join.** Joining segments to gaze or fixation data requires a
  verified mapping between the scene-video timebase and the eye tracker's,
  which does not exist; nothing joins them. There is no automatic detection of
  spreads. The experimental mapping of Phase 20A (`book-mapping.md`) marks nothing.
- **Roles.** Every member may choose images to view them. Researchers and
  administrators create editions, save new revisions and mark or correct
  segments; administrators archive editions and segments. Archiving an edition
  keeps its images and segments and stops new revisions and segments on it.

### Gaze import (Phase 13)

`services/gazeImport.ts`, models in `models/gaze.ts`, page "הכנה לניתוח"
(`#/analysis`). Phase 13 reads gaze files that the team exported from Pupil
Cloud and saved on the device, checks them, and lets a researcher approve the
mapped sections that may enter the print-attention ratios. **Everything is
held in memory** (`GazeImportProvider` under `ResearchApp`): the files, the
column and value mapping and the section reviews are never saved to the
study, the backup or browser storage, and are gone on reload, sign-out or a
study switch. No migration was added.

**The export format is not verified.** The pilot's column headers and
synthetic examples were not available when Phase 13 was built. The application
therefore assumes no upstream column names: every field is mapped explicitly
to a column of the file, every time unit is chosen explicitly, and every value
of the AOI label column is assigned explicitly to a category. The automatic
suggestion matches only a header identical to the application's own field name
(`recording_id`, `duration`, ...), which is what the synthetic test and demo
files use. Nothing in the code or the tests has been validated against a real
Pupil Cloud export.

- **Files.** A fixation file (required) and, optionally, an AOI metrics file.
  Each file is read in the browser (UTF-8, at most 32 MiB and 200,000 rows,
  at most 40 files – provisional limits) and identified by the SHA-256 of its
  bytes. A file whose content was already selected, under any name or kind, is
  a **duplicate import**: it is not added and the screen says which file it
  repeats. A file that lacks a mapped column, or has it twice, is not read.
  The file name is shown on screen only.
- **Fields of the fixation file:** recording ID (matched to
  `Recording.pupilCloudId` exactly, no trimming or case folding), enrichment
  ID (optional), section ID, fixation ID, start time (optional, used only to
  detect overlap), duration and AOI label, plus an optional "on the reference
  image" column. **The duration column is the one authoritative source of
  fixation time**; it is never computed from timestamps.
- **Fields of the AOI metrics file:** recording ID, enrichment ID (optional),
  section ID, AOI label and total duration. Its totals are **compared** with
  the sums of the fixation file (`reconciliation`: match, mismatch, missing in
  the metrics file, ambiguous, label not assigned) after both are converted to
  milliseconds and rounded to 0.001 ms to remove floating-point noise. They are
  **never added** to the fixation sums. A mismatch is a flag for the reviewer.
- **Identity.** A fixation ID is not assumed to be globally unique: a fixation
  is identified by its recording, enrichment, section and ID. A section is
  identified by its file, recording, enrichment and section ID.
- **Gaze categories** (`GazeCategory`, seven since Phase 13B): `print`,
  `illustration`, `other_print` (printed text that is neither the story text
  nor an illustration, such as a page number), `other_page` (on the book,
  outside every classifying AOI), `off_book` (mapped, not on the reference
  image), `mapping_missing` (no mapping result) and `unknown` (on the
  reference image, but no AOI result to say where). Phase 13 had five; its
  `unclassified` is now `other_page`. When the "on the reference image" column
  is mapped, it decides `off_book` and `mapping_missing`, and the label
  decides only for gaze on the book; a print, illustration or other-print
  label on gaze that is not on the reference image is a contradiction and the
  fixation is quarantined. Only `print` and `illustration` enter the ratios;
  the other five are counted separately.
- **Quarantine, never double counting.** A row is quarantined, with its reason
  (`FixationQuarantineReason`), when it is malformed, lacks a key, has an
  invalid duration or start, carries a value that was not assigned, contradicts
  the mapping column, or belongs to a fixation that appears in more than one
  row of a section (`multiple_labels` when the labels differ,
  `duplicate_fixation_row` when they do not). A whole section is quarantined
  (`GazeSectionConflict`) when the same section appears in two different files
  (`repeated_run`) or when two sections of one recording map the same gaze on
  the book – the same fixation ID or overlapping fixation times
  (`overlapping_sections`). Rejecting one of the sections, or removing a file,
  resolves the conflict; nothing is chosen automatically. The original rows
  stay in the file unchanged; quarantine only keeps them out of the sums.
- **Section review** (`GazeSectionReview`, in memory): pending, approved or
  rejected, the reference image revision the section was mapped to (chosen
  from the active editions that match the recording's book and printed
  language), the AOI version (an identifier code) and the signed-in reviewer.
  A section **counts** only when it is approved, has no conflict and no
  blocker. Blockers (`GazeSectionBlocker`): the recording is not in the study
  or is ambiguous, it has no condition, the condition's printed language is
  unknown or differs from what the reviewer observed, no reference image or a
  reference image of another book or language, no valid AOI version. Flags
  that do not block (`GazeSectionFlag`): classification not verified, quality
  review not approved, printed language different from the condition type, a
  superseded reference revision, quarantined rows, a reconciliation mismatch
  or an incomplete reconciliation. No quality cutoff is applied: nothing is
  excluded for its duration, count or quality status.
- **No join with the spread timeline.** The reference image of a section is
  chosen explicitly by the reviewer; it is never derived from the Phase 12
  segment times (`scene_video_ms`), whose mapping to the eye tracker's
  timebase is not verified.
- **Roles.** Every role may read files on its own device. Approving, rejecting
  and assigning are offered to researchers and administrators (`canEdit`) and
  are not saved. The synthetic demo files (`services/demoGaze.ts`) are offered
  in the demo workspace only.

### Native Pupil Cloud import (Phase 13B)

`services/pupilExport.ts` (reading and joining), `services/gazeRecords.ts`
(the fixation record shared with the generic mapping), `utils/exactTime.ts`
(exact nanoseconds), `services/demoPupilExport.ts` (synthetic demo export) and
the card "ייצוא Pupil Cloud מקורי" on the analysis page. The formats, sources
and the line between documented, inferred and unknown behaviour are in
`docs/pupil-cloud-export-formats.md`. **Not yet tested on a genuine export of
the pilot**; the local acceptance guide is `docs/acceptance-phase13b.md`.

- **Selection.** Single CSV files, several files selected together (one
  enrichment folder), ZIP archives and folders with several enrichment
  folders. Each folder of the selection is one group (`PupilExportGroup`),
  identified by the SHA-256 of its file contents; a folder without an
  enrichment file (for example a raw recording folder) is reported and not
  added. Hidden and system entries (`.DS_Store`, `__MACOSX`) are skipped.
  `gaze.csv`, raw recording files, `info.json` and media are listed as "not
  used" and never opened. Limits (provisional): 32 MiB and 200,000 rows per
  CSV, 50 MiB per reference image, 1,000 entries per selection, 120 folders.
- **Recognition.** A file is recognised only when every documented column of
  one documented structure is present (headers compared without a byte order
  mark, with Unicode white space and zero-width characters folded and letter
  case ignored). A file that matches part of a structure is reported with its
  missing columns and not read; a duplicated or ambiguous header rejects it.
  `sections.csv` is recognised by name, and only its `section id` and
  `recording id` columns are read. `recording name` is never read.
- **Duplicates.** A folder whose fixation file was already selected (in
  another folder or in the generic mapping), or whose content is identical to
  a selected folder, is not added. Identical empty AOI files are not
  duplicates. A generic file whose content is already in a native folder is
  refused as well.
- **Exact time.** Timestamps (`start timestamp [ns]`, `end timestamp [ns]`)
  are read as `bigint` from the text; a value with a decimal point or an
  exponent is invalid. Durations in ms are converted to integer nanoseconds
  exactly (`decimalToNs`). Overlap checks and the consistency of duration and
  timestamps are computed on the integers; only small differences are
  converted to `number`. Phase 13B also made the generic start time exact.
- **Join.** The fixation file is the one source of durations. `aoi_fixations.csv`
  is joined to it on (`recording id`, `section id`, `fixation id`) within the
  same folder; a fixation ID is never treated as global. A fixation appearing
  in more than one row of the fixation file is quarantined
  (`duplicate_fixation_row`), all its rows. An identical repeated AOI row
  counts as one membership; the same label with two different durations is
  `inconsistent_duration`.
- **Categories.** The mapping column of the enrichment decides first: RIM and
  AIM `fixation detected in reference image`, Marker Mapper
  `fixation detected on surface`, Manual Mapper `fixation status`
  (True / False / Not mapped). `true` with coordinates → on the reference
  image; `false` with coordinates → `off_book`; `false` without coordinates →
  `mapping_missing` (inferred, see the formats document); any other value →
  `unrecognized_mapping_value`; `true` without coordinates or one coordinate
  only → `inconsistent_mapping`. For a fixation on the reference image, every
  AOI label (by `label id`) is assigned explicitly on the page
  (`PupilLabelAssignment`: print, illustration, other print, other page,
  unknown, or "not classifying" for an AOI such as a whole page). An
  unassigned label quarantines the fixation (`label_not_assigned`); labels of
  different categories quarantine it (`ambiguous_assignment`); no classifying
  label → `other_page` when the section has AOI rows, `unknown` when it has
  none or the AOI file is missing or empty. **An unlabelled fixation is never
  an illustration, and absence from an export is never off-book gaze.**
- **Other quarantine reasons.** Invalid or reversed timestamps
  (`invalid_timestamps`), `|end − start − duration|` above 1 ms
  (`duration_inconsistent_with_timestamps`), an AOI duration more than
  0.001 ms from the fixation duration (`inconsistent_duration`), and an AOI
  row for a fixation that is not on the reference image
  (`aoi_conflicts_with_mapping`).
- **Section conflicts** (quarantine the whole section until resolved): the
  same `recording id` + `section id` in two folders (`repeated_run`); two
  sections of one recording with the same fixation ID or overlapping
  fixation times on the book (`overlapping_sections`); an AOI row of the
  section without a fixation in it (`unverified_join`); a section ID seen with
  more than one recording ID, or missing from a readable `sections.csv`
  (`inconsistent_identifiers`). AOI rows of sections that are not in the
  fixation file at all are counted in the report.
- **`aoi_metrics.csv`** has no section column. It is compared, per recording
  and label within the folder, with the deduplicated AOI memberships (total
  duration and number of fixations); the comparison is marked "at recording
  level" on screen and is never added to any sum.
- **Reference image.** The SHA-256 of the folder's reference image is compared
  with the stimulus library; a match is a suggestion. The folder counts only
  after a researcher confirms one revision explicitly
  (`PupilReferenceConfirmation`: image, basis `hash_match` or `manual`,
  reviewer), in memory. Until then every section of the folder has the
  blocker `reference_association_missing`. A confirmed revision of another
  book or language is `reference_image_not_matching`; a confirmed revision
  whose content differs from the exported image is the flag
  `reference_hash_differs`. The image bytes are hashed and discarded.
- **Review and counting** are as in Phase 13: an AOI version per section and
  an explicit approval; a section counts only without blockers and conflicts.
  The import report per folder lists recognised and unrecognised files,
  missing columns, the mapper and units, recording matches, the reference
  association and every unresolved problem.

### Review integrity (Phase 13B)

An inspection of the Phase 13 code found that an approval stayed active when
the column mapping, a time unit, a label or mapping-value assignment, the
reference image or AOI version of the section, or the classification of its
recording changed; removing a file already removed its reviews. Since Phase
13B every section carries a **fingerprint** of its interpretation
(`GazeSectionSummary.fingerprint`, `utils/fingerprint.ts`): the recording,
session, condition, printed language and child it resolves to; the reference
image revision and its content hash; the AOI version; for the generic mapping
the units, the column mapping and the assignment of the values present in the
section; for a native folder the group, the source file hashes and the
assignment of the labels present in the section; and for every fixation its
line, ID, category, quarantine reason, duration and exact times. An approval
stores the fingerprint it was given on (`GazeSectionReview.approvedFingerprint`).
When they differ the approval is **outdated** (`approvalOutdated`): the section
does not count, the screen says so, and it counts again only after an explicit
re-approval (or when the earlier interpretation is restored exactly). A change
that does not touch the section (for example a label that does not occur in
it) does not invalidate it. Rejected sections stay rejected.

### Print attention, eligibility and analysis exports (Phase 13)

`services/printAttention.ts` and `services/analysisExports.ts`, types in
`models/analysis.ts`, on the same page. Everything is derived in memory from
the approved sections and the study records; nothing is saved.

- **Print attention (PA).** For each child, the selected session and each
  printed language (Hebrew, English), the print and illustration fixation
  durations of the counted sections are **summed in milliseconds first**, and
  only then `PA = print / (print + illustration)`. A per-section ratio is never
  computed or averaged. A zero denominator is missing (`zero_denominator`),
  never 0; print 0 with illustration above 0 is a genuine 0. A language with
  no counted section is missing (`no_approved_sections`). `PA_mean` (equal
  weight) and `PA_HE − PA_EN` are computed only when both ratios exist; one
  language never stands in for the other. Ratios are rounded to 12 decimal
  places to remove floating-point noise (0.04 − 0.06 = −0.02, not
  −0.019999…). No quality cutoff is applied.
- **One session, never an average.** The session is the only one of the child
  with counted sections (`only_session_with_data`) or the one the researcher
  chose on the page (`researcher_choice`). When several sessions have data and
  none was chosen, every value stays missing and H1 records
  `session_selection_required`. The choice is held in memory.
- **Eligibility per hypothesis**, independently:
  - **H1** – both ratios of the selected session. Reasons (`H1ExclusionReason`):
    `withdrawn`, `session_selection_required`, `no_approved_gaze_data`,
    `pa_missing` with details such as `he_no_approved_sections` or
    `en_zero_denominator`.
  - **H2** – `PA_mean`, the age in months at the selected session as entered,
    exactly one CDI-III questionnaire with status `completed` and a
    `vocabularyScore`, and an explicit confirmation on the page that this field
    is the raw expressive vocabulary score under the agreed scoring protocol
    (`cdiScoringVerified`, in memory, default **not** confirmed). Without the
    confirmation no child is eligible for H2. Reasons (`H2ExclusionReason`):
    the first that applies, in the order `withdrawn`, `pa_mean_missing`,
    `cdi_scoring_not_verified`, `cdi_missing` / `cdi_multiple` /
    `cdi_not_completed` / `cdi_score_missing`, `age_missing`; the others are
    listed as details. A score is never inferred from completion, and age is
    never rounded or residualised.
  - **H3** – the Phase 10C assessment (`assessH3`), unchanged and independent
    of gaze data and CDI-III.
  - Withdrawn children are excluded from all three (provisional, as in 10C);
    their values are still shown and written to the master file.
- **Files** (`buildAnalysisExportTables`, written through `toCsv`; download in
  the demo workspace only, `canExport`; a preview of every file in both
  workspaces):
  - `H1_Paired_T_Test.csv` – `participant_id`, `pa_he`, `pa_en`,
    `pa_he_minus_en` and the four sums.
  - `H2_Multiple_Regression.csv` – `participant_id`, `pa_mean`,
    `cdi_expressive_vocabulary_raw`, `age_months`.
  - `H3_Binomial_Test.csv` – built by the Phase 10C functions, identical to the
    file of the "הכרעת H3" tab.
  - `Daniel_Test_Master.csv` – one row per non-archived child: sex, status,
    the session and how it was selected, sums, section counts, ratios, mean,
    difference, age, the raw CDI-III vocabulary score, the confirmation flag,
    the H3 values, eligibility and reason per hypothesis, and provenance: the
    SHA-256 of the fixation files, the reference image revisions
    (`edition/sequence/revision`) and AOI versions of the counted sections.
  - `Exclusions.csv` – one row per child and hypothesis not in that file
    (`participant_id`, `hypothesis`, `reason_code`, `detail_codes`); the H3
    rows are those of Phase 10C.
  - `Data_Dictionary.csv` – every variable with its files, English and Hebrew
    label, unit, type, allowed values, the meaning of an empty cell and its
    source.
  The identifier in every file is the participant code as text. Missing values
  are empty cells, numbers use a decimal point without exponent
  (`formatCsvNumber`) and ratios carry no percent sign. No file contains
  recording or record identifiers, times, media, file names or reviewer codes.
  No statistical test is run.

### Persistent analysis runs and controlled exports (Phase 14)

Migration 0012, `models/analysisRun.ts`, `services/analysisRuns.ts`,
`services/sectionDigests.ts`, `services/analysisManifest.ts`, the cards
"ריצת ניתוח שמורה" and "ייצוא ניתוח מבוקר" on the analysis page. Until Phase
13B every review lived in memory and was gone on reload. An **analysis run**
keeps the decisions of the preparation in the study, so that the team can
resume them and reproduce every approved value. **The gaze files and videos
are never stored**: a file is known by the SHA-256 of its bytes, its kind,
size and row count only.

- **What a run stores** (eight tables, all versioned, audited and scoped to the
  study): the run (`AnalysisRun`: code, time units, the SHA-256 of the header
  of every mapped column, the CDI-III confirmation); the registered source
  files (`AnalysisSourceFile`, insert only); the assignment of every label
  value **by its SHA-256** (`AnalysisLabelAssignment`; generic AOI label,
  generic mapping value or native AOI label); the reference image confirmed
  for a native folder (`AnalysisReferenceConfirmation`); AOI versions of a
  reference image revision (`AnalysisAoiVersion`, insert only); the decision
  on every section (`AnalysisSectionReview`); the session chosen for a child
  (`AnalysisSessionChoice`); and the record of every controlled export
  (`AnalysisExportRecord`, insert only). No file name, path, header text,
  label text, URL, media, fixation row, timestamp or free text is stored.
- **A section decision** is `approved`, `rejected` (with a reason code from a
  fixed vocabulary, never free text) or `withdrawn`, and keeps the context it
  was given on: recording, session, condition, printed language, reference
  image, AOI version, source file and label hashes, the row and quarantine
  counts, the findings, the **totals per gaze category** (ms and count, the
  seven categories) and three SHA-256 fingerprints
  (`services/sectionDigests.ts`):
  - **context** – the recording, session, condition, printed language and
    child it resolves to, the classification status and observed language of
    the recording, the reference image and its content hash, the AOI version;
  - **configuration** – for the generic mapping the units, the hashes of the
    mapped headers and the assignment of every label present in the section;
    for a native folder the folder, its file hashes and the assignment of
    every label present;
  - **data** – every interpreted fixation row of the section (category,
    quarantine, duration and times).
  The context and configuration fingerprints can be **recomputed from the
  study and the saved run alone**; the data fingerprint needs the files.
- **Resuming a run.** Opening a run replaces the local state with the saved
  one: column headers and label values are matched to the files selected in
  the visit by their hashes; fields whose header is not in the selected files
  are listed (`unresolvedFields`) and their saved mapping is kept. Every saved
  decision is then checked (`resolveSavedSections`):
  - `verified` – its files are selected and the full computation agrees
    (context, configuration, data and totals);
  - `stored` – its files are not selected, and the context and configuration
    recomputed from the study and the run equal the saved ones: the **saved
    totals are counted**. The fixation rows themselves can only be verified by
    selecting the same files again (they are recognised by content, whatever
    their name);
  - `outdated` – something changed (`outdatedParts`: context, configuration,
    data or totals): not counted until it is approved again;
  - `blocked` – the files are selected but the section now has a conflict or
    blocker; `rejected` and `withdrawn` are never counted.
  While a run is open, **only saved decisions count**; a local approval that
  was not saved is shown but does not change the ratios or files. Without a
  run the page behaves as in Phase 13B (memory only).
- **Saving** is explicit and goes through `save_study_changes` as one batch
  (`planRunSave`): changed settings, label assignments, reference
  confirmations, session choices and section decisions, the source files the
  decisions rely on and new AOI versions. Every local change keeps the id and
  version of the saved record it started from; if another researcher saved
  the same record in the meantime the save is refused (`conflict`) and the
  page offers to load the latest version. A local decision is not saved when
  the section is not countable, a rejection has no reason, the same logical
  section is already approved in the run from a file that is not selected
  (`logical_approved_elsewhere`), or the recording has another saved approval
  whose files are not selected, so overlap cannot be checked
  (`other_approvals_not_loaded`). A saved approval can be withdrawn without
  its files. Withdrawals and rejections are written before approvals, so a
  repeated export can replace an earlier one in one save.
- **Invalidation.** A change of the recording classification, the reference
  image, the AOI version, a unit, a mapped header, or the assignment of a
  label present in the section outdates the decision; a change that does not
  touch the section does not. The database also refuses an approval that no
  longer matches the classification of its recording, an AOI version of
  another image, and source files that are not registered in the run.
- **Controlled exports.** A dedicated capability, `canExportAnalysis`, is
  separate from `canExport` (which stays demo only): in the demo it is true; in
  the database it is true only for an **administrator** of a study whose
  switch `studies.analysis_exports_enabled` is on. The switch is **off by
  default**, cannot be changed through the API and is turned on by hand in the
  SQL Editor (`docs/supabase-setup.md`, section 19). The export dialog shows
  the run, the analysis version (`RUN@first 12 characters of the state
  hash`), the files with their row counts (the scope can be narrowed), the
  section counts (verified against files or counted from stored totals) and
  the missing-data warnings, and requires an explicit confirmation. The
  **export record is saved first** (`analysis_exports`: run, state hash,
  specification version, file names from a fixed list, file hashes and row
  counts, warning codes and counts, child and per-hypothesis counts, exporter
  and server time); only after the server accepts it are the files
  downloaded. The server refuses the record for a non-administrator, while
  the switch is off, on behalf of another member and for an archived run; a
  refused export downloads nothing.
- **Files.** In addition to the six Phase 13 files: `Recording_Metrics.csv`
  (one row per recording with a counted section: session number, printed
  language, a readable recording key `CODE-S1-HE-1` – never an internal or
  Pupil Cloud identifier –, clip index by recording time, duration,
  classification and quality status, section count, ms and count for each of
  the seven categories, whether the session is the selected one, reference
  images, AOI versions and source hashes); `Spread_Metrics.csv` (one row per
  recording and reference image: edition code, image kind, sequence position,
  spread number among the spreads, revision and the same sums; **no times**,
  because spread segments are never joined to gaze); and
  `Analysis_Manifest.json` (specification and manifest version, run, analysis
  state hash and version, workspace, date, counts, every file with its hash,
  rows and columns, the warnings and provenance – no identities, file names,
  record or recording identifiers, times or media). `Daniel_Test_Master.csv`
  gains `analysis_id` (`P_` followed by the participant code), a stable
  non-numeric identifier; the hypothesis files keep `participant_id` only.
  Missing values are empty cells and a measured zero is `0`.
- **Backup version 8** carries the eight lists; versions 1–7 are read without
  them.

### Visual AOI definitions (Phase 16)

A researcher draws areas of interest (AOI) on a reference image revision of
the stimulus library (`AoiSet`, `models/aoi.ts`; services
`aoiGeometry.ts`, `aoiSets.ts`, `aoiEditor.ts`, `aoiView.ts`,
`aoiTransfer.ts`, `localAoiComparison.ts`; editor
`components/aoi/AoiEditorDialog.tsx`, opened from the "אזורי עניין" button
of a slot in the edition card).

- **Categories.** Five drawable categories: `print` (narrative text),
  `illustration`, `other_print` (text embedded inside an illustration – signs,
  packaging, decorative writing), `other_page` (another area of the page) and
  `ignore` (an area that is never counted). `off_book` and `mapping_missing`
  are derived gaze states and are never drawn. Nothing is filled
  automatically: a point in no region is "outside every AOI" (`none`) and is
  never an illustration.
- **Shapes.** Rectangles (two opposite corners) and simple polygons (3–500
  vertices); several disconnected regions may share a category. Region
  identifiers are `R1`, `R2`, … and are never reused within an editing
  session. At most 300 regions per version.
- **Coordinates.** The pixel frame of the image: origin at the top-left
  corner, x to the right, y downwards, the image is `[0, W] × [0, H]`.
  Vertices are whole pixels on pixel edges (integers within the frame), so the
  stored geometry does not depend on the browser size, the zoom level or the
  device pixel ratio: every point drawn on screen is converted to image
  coordinates and rounded to the nearest whole pixel (`snapToImagePixel`).
  Each vertex is stored twice: the exact pixel and the same point normalised
  by the image width or height, rounded half-up to 9 decimals (computed, never
  entered; the database recomputes and compares it).
- **Boundary rule (deterministic).** A point belongs to a region if and only
  if the point displaced by an infinitesimal amount to the right (and an even
  smaller amount downwards) is inside it (even–odd rule, exact rational
  arithmetic with `bigint`). For a rectangle this is the half-open box
  `[x0, x1) × [y0, y1)`; the image itself is `[0, W) × [0, H)`. Two regions
  that share an edge therefore never both contain a point of that edge.
  Fixation coordinates (decimal text) are read exactly, never through a
  floating-point number.
- **Overlaps.** Regions of the same category overlapping is a union.
  Regions of different categories overlapping (positive area) need an
  explicit resolution (`AoiOverlapResolution`: the pair and the winner in the
  shared area); the resolutions must be acyclic. A version with an unresolved
  overlap can be saved as a draft but cannot be reviewed or approved.
- **Binding to the image.** A version stores the image revision's SHA-256,
  width and height; they must equal the revision (`aoiSetIntegrity`, checked
  on every read, in the dataset validation and by the database). It also
  stores the SHA-256 of its canonical geometry (`aoiGeometrySha256`), which is
  recomputed whenever the version is read; a version whose geometry no longer
  matches is shown as such and is never edited, approved, exported or used.
  The image itself is never stored: as in Phase 12 it stays in memory, and the
  editor needs the images to be chosen again on the device.
- **Versioning.** `draft` → `reviewed` → `approved` → `superseded`. Saving a
  geometry change of a reviewed version returns it to `draft`. Approving a
  version marks the previously approved version of the same image
  `superseded` in the same save (the database checks this at commit). The
  geometry of an approved or superseded version never changes; a change is a
  new version based on it (`basedOnSetId`). At most one approved and one open
  (draft or reviewed, not archived) version per image; version numbers are
  sequential per image. Only a draft or reviewed version is archived
  (administrators); nothing is deleted. The editor, reviewer and approver are
  the signed-in member and every time is set by the database; the change
  history is the audit log (column names only).
- **Shared through Supabase** (migration 0013, `aoi_sets`): study-scoped, Row
  Level Security from an active membership, writes through
  `save_study_changes` with optimistic versions, no `DELETE`.
- **JSON files** (`aoiTransfer.ts`, format `reading-lab-aoi`, version 1):
  the image binding, the source version and status, the geometry hash, the
  regions and the resolutions – no image, file name, identity or time.
  Downloading follows `canExport` (demo only). Importing follows `canEdit`,
  is refused for a different image hash, different dimensions, a geometry
  hash that does not match the regions, an invalid geometry or any unknown
  key, and only opens a new unsaved version; nothing is saved without an
  explicit save, and not while another version is open.
- **Local classification and comparison** (`localAoiComparison.ts`, analysis
  page, in memory only). For each section of a native Reference/Auto Image
  Mapper export whose folder is confirmed to a library revision with an
  approved, intact AOI version, and whose export reference image has the same
  pixel dimensions (read from the PNG or JPEG header only), every mapped
  fixation (`fixation x [px]`, `fixation y [px]`, kept as text in
  `FixationRecord.referencePoint`) is classified against the approved
  geometry: a category, `ignored`, `none`, `unresolved` or `outside_image`;
  unmapped fixations stay `not_mapped`. The two sources are kept apart:
  `pupil_aoi` (the export's labels and their explicit assignment) and
  `local_aoi` (the AOI version's identifier, number and geometry hash). The
  report shows a matrix of Pupil category × local outcome (count and ms),
  agreement on print / illustration / other, and the print-attention ratio of
  each source per section. When the export image is identical in content to
  the library revision the basis is `content`; otherwise (for example a JPEG
  export of a PNG library image) the basis is `confirmed_dimensions` and the
  section is marked. **The local result never changes the Pupil categories,
  the counted sections, an approval, a saved run or an analysis file**, and
  nothing is sent anywhere; nothing is uploaded to, or changed in, Pupil
  Cloud. The origin of the export coordinates (top-left, y downwards) is an
  assumption that has not been verified against a genuine export.
- **Exports without Pupil-defined AOIs (Phase 18A).** When a folder has no
  usable `aoi_fixations.csv`, every on-image fixation is `unknown` for the
  counted totals. The section is still classified locally
  (`hasPupilAssignment: false`), no agreement is computed ("–", never 0%), and
  the card warns that these sections do not enter the analysis files.
  `independent` is the local ratio that also includes fixations quarantined
  only by their Pupil labels (`label_not_assigned`, `ambiguous_assignment`); it
  is shown and never counted in a `pupil_aoi` run. The local classification is
  the counted source only in a `local_aoi` run (next section).
- **Backup version 9** carries `aoiSets`; version 8 and earlier are read
  without them.

### Local AOIs as the measurement source (Phase 18B)

- **An explicit, fixed source.** `AnalysisRun.measurementSource` is
  `pupil_aoi` or `local_aoi`. It is chosen when the run is created, with
  nothing preselected, and never changes. Runs from before Phase 18B are
  `pupil_aoi` and behave as before. Work without a run has its own setting
  (default `pupil_aoi`), held in memory. The sources are never mixed and one is
  never substituted for the other: a local run without a usable AOI version
  counts nothing.
- **Input.** `fixations.csv` of a Reference/Auto Image Mapper export and its
  reference image. Pupil AOI files are optional and do not affect a local run;
  `sections.csv` is used when present. The CSV does not distinguish the two
  mappers. The generic mapping and scene-camera or surface coordinates are
  refused for local classification.
- **Classification** (`services/localMeasurement.ts`, reusing
  `aoiGeometry.ts`): nine categories – `print`, `illustration`, `other_print`,
  `other_page`, `ignore`, `outside_all_aois`, `off_book`, `mapping_missing`,
  `unknown`. A fixation has one category at most. Outside every region is never
  an illustration; `false` without coordinates is `mapping_missing`, not
  `off_book`; a point outside the image, an unresolved overlap and unreadable
  coordinates are `unknown` with a reason. Only fundamental problems of the
  fixation (duplicate row, invalid duration or identifiers) quarantine it;
  problems of Pupil labels do not. The Pupil assignment stays available beside
  the local one. The algorithm is versioned (`aoi-half-open-1`).
- **AOI version.** The approved, intact version of the confirmed revision, on
  an export image with the same pixel dimensions. Nothing is resized, flipped
  or rotated.
- **Coordinate verification** (`AnalysisCoordinateVerification`). Pupil Labs
  documentation does not state the origin of the coordinates, so no section of
  a folder counts until a member has verified it: known fixations compared with
  the scene video in the four quadrants (two opposite matches required, any
  mismatch blocks) and five statements. It is bound to the folder contents, the
  library revision, both image hashes, the dimensions, the source format and
  the convention `top_left_y_down_px`; a change of any of them requires a new
  verification. It is withdrawn, never edited. The requirement holds for
  synthetic files as well.
- **Counting.** `PA = print / (print + illustration)` from summed durations of
  approved sections, as in Phase 13. `ignore`, `outside_all_aois` and every
  other category stay outside the ratio and are reported.
- **Invalidation.** The local fingerprints cover the source, the AOI set,
  version, geometry and image hashes, the verification, the algorithm and each
  fixation's local category. A new approved AOI version, another image,
  another verification or changed data outdates the approval. The previous
  decision is kept in the review history of the database.
- **Inspection** (`services/fixationInspection.ts`,
  `FixationInspectionDialog`): imported fixations drawn at their recorded
  positions over the export's own reference image, with the approved regions,
  local category (colour, line and letter), duration (circle area), optional
  scanpath, filters and details. Read only, available to viewers, on the
  analysis page only. The image bytes of a selected export are held in memory
  while the folder is selected and are never saved or sent.
- **Exports.** `Daniel_Test_Master.csv`, `Recording_Metrics.csv` and
  `Spread_Metrics.csv` carry `measurement_source`, `aoi_geometry_sha256` and
  `classification_algorithm`; the two metrics files also `ignore_*`,
  `outside_all_aois_*` (empty for `pupil_aoi`), `fixation_rows`,
  `quarantined_rows` and `mapped_fixation_share`. The manifest (version 2) has a
  `measurement` block without identities or times. The hypothesis files are
  unchanged.
- **Backup version 10** carries the source, the verifications and the local
  provenance; earlier versions are read as `pupil_aoi`.

### Stored research files (Phase 18C)

Storage rules, access, recovery and capacity: [`research-file-storage.md`](research-file-storage.md).
The registry (`ResearchFile`, `ResearchEnrichment`, `src/models/researchFile.ts`) is
**not part of `StudyDataset`** and not part of the JSON backup: it is read by
`ResearchFileGateway` and joined to the dataset on screen. Earlier sections that say
"in memory only" describe a visit without stored files; since Phase 18C an explicit
action may also keep a copy in private Storage, when the study's switch is on.

- **Reference images.** A stored image belongs to one `ReferenceImage` revision and must
  have its hash, size and dimensions. Attaching a file to a record saved earlier changes
  no record, AOI version or segment. Opening an edition, the AOI editor or the spread
  timeline loads the stored image by itself.
- **Exports.** The researcher chooses which recognised files to keep. A file with any
  recording the study does not hold is refused whole; nothing is cut out of a source
  file. An export is stored only together with its `fixations.csv`. Opening it feeds the
  same readers as a file from the device, so a run is verified by the same fingerprints.
- **Replacement.** A new export may be registered as replacing an earlier one. Approvals
  given on the replaced export no longer count (`outdated`) until approved again on the
  new one; the saved decisions are unchanged. Archiving the new export revives them.
- **Raw recording exports** (`services/pupilStorage.ts`, `readRawRecordingExport`) are kept
  for a later phase and used in no calculation.
- **File centre** (`services/fileCenter.ts`). Conditions are derived: incomplete, missing,
  unmatched, error, duplicate, replaced, archived. The reference image of an export that
  equals the library image is normal and not a duplicate. What a viewer may not see and
  what the application does not support (video) is "–", never 0.
- **Availability** (`services/recordingAvailability.ts`). Ten separate items per recording,
  each `available`, `missing`, `unknown` (cannot be known here: registry not read, files
  hidden from the role), `not_checked`, `invalid` or `not_applicable`, with a reason. It
  is derived on screen, never saved, and decides nothing. "Ready for export" means that
  the recording's counted data can enter an analysis file of its hypothesis.

### Persistent book library (Phase 19A)

Design, limits and access: [`research-file-storage.md`](research-file-storage.md), "The book library".
`BookPackage` (`src/models/bookPackage.ts`) belongs to the file registry, not to `StudyDataset` or the
JSON backup. It records that a set of `ReferenceImage` revisions was uploaded together, and the
manifest of the original archive when one is kept. It never replaces the library's own rules:

- An edition, its positions and its revisions are created only through the study dataset, with the
  versions the form started from. A package points to them.
- The reading order comes from `index.csv` for every language. No image is mirrored or changed.
- **Cloud status** (`services/bookLibrary.ts`) is derived from the registry and never saved: a book is
  "saved" only when every current image has a valid stored file and its package, if any, is complete.
- **AOI progress** counts the spreads whose current revision has an approved version. A new
  revision therefore starts without one, by design.

### Data acquisition from Pupil Cloud (Phase 18D)

Flow and rules: [`pupil-cloud-integration.md`](pupil-cloud-integration.md), section 7a. A pull
adds files to the registry above and one `ResearchAcquisition` to the history; it changes no
record of `StudyDataset`, no recording status and no approval. For each asset of a recording
the screen derives two independent states, the source (`CloudAssetState`) and the copy
(`StoredAssetState`). Cloud checks are kept in memory for the visit only. Raw fixations are in
scene-camera pixels and are never offered for measurement; only the mapped fixations of an
enrichment are.

### Fixation observations and the explorer (Phase 18E)

`services/fixationDataset.ts` reads the gaze analysis of the visit as one row per **observation**:
one physical fixation in one enrichment export. It classifies and approves nothing itself; the
category, quarantine and exclusion come from the existing pipeline. Nothing is stored: neither
fixation rows nor filters enter `StudyDataset`, PostgreSQL, the backup or browser storage.

- **Identity.** An observation is identified by export folder, recording, section and fixation
  ID. The physical fixation is identified by recording and ID, so the same fixation in two
  exports is marked as repeated and counted at most once. Raw fixations are a separate kind in
  scene-camera pixels and are never merged with mapped ones.
- **Reconciliation** (`fixationReconciliation.ts`). Included durations are summed per child,
  recording and spread and compared exactly with the approved totals. A difference is a blocking
  finding with its cause; the approved totals are never changed. Without the files of a counted
  section the result is `incomplete`.
- **Drawing on a book** needs a position and a verified coordinate system. The scanpath joins
  consecutive fixations of one section, and breaks at a hidden, unmapped or off-image fixation
  and at a gap above 1,000 ms (`SCANPATH_MAX_GAP_MS`).
- **Heatmap** (`heatmap.ts`). A Gaussian kernel on a grid of 256 cells along the longer side,
  with a standard deviation of 2% of the longer side, cut at three deviations. Each fixation's
  kernel sums to its weight. `total_duration` weighs by milliseconds; `equal_participants` first
  scales each participant's durations to a sum of 1. The colour scale is relative to the maximum
  of the map shown. It is a description of the selected data, not evidence.
- **Quality** (`recordingQuality.ts`) counts and never excludes. Mapping coverage is the share of
  valid fixations with a mapping result, and is empty when a physical fixation repeats, when a
  mapping state is unknown or when there are no valid fixations. Failed mapping is never read as
  looking away.
- **Exports** (`observationExports.ts`, `observationExportPackage.ts`) use `canExportAnalysis` and
  save the `analysis_exports` record before any download. Three scopes: `approved` (blocked unless
  reconciled), `exploratory` (the table filters) and `quality_control`. The identifying columns
  are always written. The manifest (version 3) names the filtered fields, never their values.
- **Timestamps** are written as exact integers in nanoseconds. Software that reads them as
  floating-point numbers loses precision.
- **Limits.** 500,000 fixations in memory; measurements in
  [`phase-18e-deployment.md`](phase-18e-deployment.md).

### Null is not zero

Every value that may be unavailable is typed `T | null`. `null` means "not
known" or "not recorded"; `0` means a measured zero. The rule holds end to end:

- Models: `ageMonths`, `durationSeconds`, `spreadsPresented`, questionnaire
  scores, exposure percentages, `presentationOrder`.
- Calculations: mapping progress is `null` when no recording is eligible, and
  `0` only when eligible recordings exist and none is mapped.
- Display: a missing value is shown as "–" (`MISSING_VALUE`), never as `0`.

### Counterbalancing

`services/studyProtocol.ts` defines the four orders. The fictional-script book
precedes both storybooks in every order.

| Order | Second position           | Third position            |
| ----- | ------------------------- | ------------------------- |
| A     | No Matter What – Hebrew   | Other story – English     |
| B     | No Matter What – English  | Other story – Hebrew      |
| C     | Other story – Hebrew      | No Matter What – English  |
| D     | Other story – English     | No Matter What – Hebrew   |

- `Session.assignedOrder` stores the plan. The condition records store what was
  observed. `deriveObservedOrder` recovers the observed order, or returns `null`
  when it cannot be determined.
- **The order is chosen by its sequence (Phase 17).** `BookOrderChoice` shows
  each order as the full sequence – the fictional-script book (open at the
  middle), then "2. book · language", then "3. book · language"
  (`bookOrderSteps`, `bookOrderText`) – with the letter as a small secondary
  tag, plus "טרם נקבע". The letter alone is never the only description of an
  order on screen.
- The English display name of the second storybook is configurable
  (`createStoryCatalogue({ secondStoryTitleEn })`, `renameStory`). Story
  identifiers never change, so renaming does not affect stored conditions.

### Deviations and data issues are reported, never corrected

Two pure services inspect a dataset and return findings. Neither changes,
rejects or removes a record, and the repository stores data exactly as given.

- `detectProtocolDeviations` / `collectProtocolDeviations`
  (`services/counterbalancing.ts`): fictional script not first or skipped,
  printed language that does not match the condition, story repeated or unknown,
  duplicate position, observed order different from the assigned order. Missing
  documentation is not a deviation.
- `validateDataset` (`services/datasetValidation.ts`): duplicate identifiers,
  duplicate or ambiguous participant codes, broken references, a caregiver
  referenced as a child, missing or duplicate condition records, a recording
  attached to a condition of another session, a questionnaire attached to
  another child's session, impossible values and contradictory statuses.
  Since Phase 17 also a child with more than one session
  (`several_experiments`), recordings of one session on more than one local
  date (`recordings_on_several_dates`) and a stored experiment date that
  differs from the recording date (`experiment_date_differs`). Nothing is
  merged, moved or redated.

`computeDataQualityReport` summarises both, together with presented conditions
that have no available recording, for the dashboard.

### Research data coverage and spread decisions (Phase 21A)

`SpreadDecision` documents whether one spread of a shared-reading condition was presented, was not presented or is
excluded from the coverage. Fields: `conditionId`, `editionId`, `sequence`, `revision` (the highest applies),
`decision` (`presented`, `not_presented`, `excluded`, `withdrawn`), `reason` (required for the middle two only),
`decidedBy` and `decidedAt`. Decisions are append-only and change no gaze total, approval or eligibility.
`StudyDataset.spreadDecisions` is `null` when migration 0020 has not run, which is not the same as an empty list.
Backup version 11 carries them; an older file is read without them.

Everything else on the coverage page is derived (`models/coverage.ts`) and never stored. Definitions, status
precedence, metrics and readiness rules: `phase-21a-coverage.md`.

### Research structure and integrity decisions (Phase 21B)

`EditionStructure` is a layer over the physical sequence of an edition: for every position a `role`
(`front_cover`, `opening_endpapers`, `title_page`, `story_spread`, `closing_endpapers`, `back_cover`, `other`), an
optional `researchNumber` (story spreads only, unique within the edition) and `isExpected`. Sequence positions, images,
hashes, revisions, AOI versions and approvals are never changed by it. Without a structure the spreads are numbered by
position, and the interface says so.

`IntegrityDecision` documents who decided what, when and why about one finding: `findingType`, `subjectSha256` (the
identity of the finding), `evidenceSha256` (what it was decided on), `revision`, `resolution` (`visit_complete`,
`visit_partial`, `visit_excluded`, `keep`, `withdrawn`) and `reason`. It applies only while the evidence is unchanged,
and changes no measurement, approval or eligibility.

Both are append-only; the highest revision applies. Both lists are `null` when migration 0021 has not run. Backup
version 12 carries them; an older file is read without them. Visits, findings and blocked files are derived and never
stored: `phase-21b-data-integrity.md`.

### Centralised enrichment collection (Phase 22A)

`EnrichmentBatch`, `EnrichmentBatchItem` and `EnrichmentReferenceApproval` (`models/enrichmentCollection.ts`) belong to
the file registry, not to `StudyDataset` or the backup; `ResearchFileSnapshot.collection` is `null` when migration 0022
has not run. An item records which Pupil Cloud enrichment was read, the SHA-256 and size of the archive, the content
hash of the export, the parser version, the number of recordings and either a result (`imported`, `already_imported`,
`revision`) or a reason code. It never holds a name.

An approval binds the SHA-256 of an export's reference image to one library image revision. It applies to every export
with exactly that image, confirms no coordinates and approves no section. The highest revision applies; a withdrawal is
a new revision. Rules, states and limits: `phase-22a-enrichment-collection.md`.

## Editing, archiving and undo

Phase 4 lets the team edit records in memory. The rules follow from the model:

- **Changes are batches.** A user action produces one `DatasetChanges` value
  (`models/changes.ts`) – records to add or replace, by identifier – which is
  saved in a single step, all or nothing. The pure builders live in
  `services/*Editing.ts`; they turn a validated form draft into changes and
  never touch the dataset themselves.
- **Every update names the version it was based on** (Phase 8). Every record
  has a version that grows by one with each save. A record listed in
  `DatasetChanges.expectedVersions` is an update of that version; any other
  record is new. `planWriteOperations` (`services/writePlan.ts`) turns the
  changes into create, update and archive operations for
  `StudyRepository.save`. If the stored version differs, the save is refused
  as a conflict and nothing is overwritten. The same rule applies in the demo
  repository and in the database (see [`shared-data.md`](shared-data.md)).
- **Forms hold text, models hold values.** Numeric fields are edited as text
  and parsed by `parseOptionalNumber`: an empty field becomes `null`, never
  zero, and text that is not a number is rejected rather than converted.
- **Participant codes are checked on entry.** A code that already exists is
  rejected, and so is a code that differs from an existing one only by leading
  zeros or letter case. The code itself is stored exactly as typed.
- **Warnings do not block.** Protocol deviations and contradictory statuses in
  a session form are shown as points to check; the data is saved as entered.
- **Nothing is deleted.** A participant is archived (`archivedOn`), which hides
  the dyad from the table and from the summary metrics (`excludeArchived`) and
  keeps every session, recording and questionnaire. The only removal is a
  recording *reference*; the application holds no files.
- **Recordings are references.** The interface records metadata and statuses
  only. There is no video upload.
- **Undo covers the most recent change** in the demo workspace. The provider
  keeps the dataset as it was before the last change and restores it on
  request. In the database a change is reversed by another, explicit change.
- **Demo edits are temporary.** In the demo workspace edits live in memory and
  are lost on reload; a notice says so for as long as local changes exist. In
  the database workspace a save is shown as successful only after the database
  confirmed it.

### Research tasks

A `ResearchTask` (`models/task.ts`) is a short description of work for the team:
title (up to 200 characters, a description of the work only – never details
that identify a child), category, status, an optional due date, an optional
assignee (a researcher code, never a name), and optional links to a child and to
one of that child's recordings, by internal identifier. Tasks are created and
edited on the tasks page (`services/taskEditing.ts`). A link to a child that is
not in the study, or to a recording of another child, is rejected.

### Overall research status

The participants table shows one derived status per child
(`services/participantTable.ts`). It is a working aid for the team, not a
research variable, and its rules are provisional:

| Status              | Rule                                                                                                   |
| ------------------- | ------------------------------------------------------------------------------------------------------ |
| `archived`          | The record was archived.                                                                               |
| `withdrawn`         | The child withdrew from the study.                                                                     |
| `awaiting_session`  | No experiment has been documented ("טרם תועד ניסוי").                                                  |
| `needs_attention`   | The experiment had no participation or none was documented, an older record is not marked as completed (`session_not_completed`), a presented condition has no available recording, or mapping failed. |
| `in_processing`     | The child took part; the questionnaire, quality review or mapping is still pending.                    |
| `data_complete`     | Recordings are available and approved, mapping is complete and the questionnaire was completed.         |

The status looks at the latest session in which the child took part. It does
not judge data quality beyond the recorded statuses and involves no scores.

## Import, export and backup

Phase 5 adds local import and export. Every file is read and written in the
browser's memory; nothing is uploaded and nothing is stored in the browser.

### Dataset origin

`StudyDataset.origin` is `synthetic` (the built-in demonstration data),
`imported` (records were added from a file, or the dataset was restored from a
backup that contained imported records) or `study` (real study data; not used
in the demonstration). Importing into the demonstration data changes the origin
to `imported`, and the pages replace the "synthetic demonstration data" notice
with a "data from a local file" notice. The demo-mode indicator in the header
stays.

In database mode (Phase 7) the origin is the study's classification,
`studies.data_origin`, and the pages show a database notice with that
classification instead (`DatabaseDataNotice`). Import, export and backup are not
available in database mode in this version; see
[`authentication.md`](authentication.md).

### Importable fields

Import works from an explicit allowlist (`services/importFields.ts`). A column
is read only when it is mapped to one of these fields:

| Field                    | Hebrew header in the lab's sheet   | Stored as                                             |
| ------------------------ | ---------------------------------- | ----------------------------------------------------- |
| `serialNumber`           | מספר סידורי                        | Shown in the preview only; not stored.                |
| `participantCode`        | מספר נבדק (required)               | `ChildParticipant.code`, exactly as written.          |
| `ageMonths`              | גיל (בחודשים) ביום הניסוי          | `Session.ageMonths`.                                  |
| `sex`                    | מין                                | `ChildParticipant.sex`.                               |
| `firstBook`              | ספר ראשון (שם הספר + שפה)          | Story and presentation order of one condition.        |
| `secondBook`             | ספר שני (שם הספר + שפה)            | Story and presentation order of one condition.        |
| `questionnaireCompleted` | מילאו שאלון?                       | A `completed` questionnaire record for "כן" only.     |

Headers are matched after removing surrounding and repeated whitespace,
invisible direction marks and a trailing question mark. Any other column –
notes, names, researcher names, contact details – is never read: its content
does not reach the preview, the validation findings, the dataset or any export.
In the mapping step a column whose header is not recognised is identified by
its spreadsheet letter only, because in a file without a header row the "header"
would be a participant's row. Findings name the kind of problem and never quote
the cell.

### Import rules

`buildImportPreview` compares the file with the existing records and changes
nothing; `buildCompletionPlan` lists what the file could complete for existing
participants, also without changing anything; `buildReconciledImport` builds
one `DatasetChanges` batch (new records from `buildImportChanges` plus the
chosen completions) that is applied only after explicit confirmation. The
rules:

- **Codes are strings.** `007`, `0012` and `003a` are kept as written. Twins
  with letter suffixes are two children; no family link is inferred from a code.
- **Three import modes.** The researcher chooses in the validation step:
  "יצירת נבדקים חדשים" (the default), "השלמת מידע חסר לנבדקים קיימים" or
  "יצירה והשלמה". In the default mode a row whose code already exists is
  reported as existing and skipped. A code that appears twice in the file is
  imported once. A code that differs from another only by leading zeros or
  letter case is a conflict, is not imported and completes nothing.
- **Completion never overwrites silently (Phase 10A).** Only a row whose code
  is identical to an existing child's code completes that child. Per field:
  - an empty stored value is filled: sex `unknown`; the session's
    `ageMonths` when `null`; the missing parts (story, printed language,
    position) of the condition of the book's printed language; a completed
    CDI-III record (no date, no scores) when the child has none;
  - a different stored value is a **conflict**. The stored value is kept unless
    the researcher ticks that conflict; the choice is bound to the value shown,
    so it no longer applies if the stored value changes. Replacing a
    questionnaire changes its status only;
  - an identical value is left alone, and "לא", empty or unreadable cells
    change nothing.
  Age and books belong to a session, so they are completed only when the child
  has exactly one session; with none or several, the preview says so and
  nothing is guessed. Several CDI-III records, or an archived child, are
  reported and left unchanged. Every replacement is listed again in the
  confirmation step. Each updated record carries the version it was read at,
  in the demo as in the database, so a change made in the meantime is never
  overwritten: nothing is saved, the preview is recomputed and the replacement
  choices are reset.
- **Unreadable values stay missing.** An age that is not a positive decimal
  number, an unrecognised sex, book or questionnaire value is stored as `null`
  or `unknown` and the row is flagged for review. An empty numeric cell is
  `null`, never zero. The user chooses whether flagged rows are imported.
- **No dates are invented.** The lab's sheet has no date column, so
  `registeredOn` and `experimentDate` are `null` for imported records; both
  fields became nullable for this reason. The experiment date appears once a
  recording is linked (Phase 17). The current date is never used to decide
  whether a session took place.
- **An experiment is created only from experiment data (Phase 17).** When the
  experiment fields (age, books) hold content, a `completed` session is created
  with participation `unknown`. When they are empty, only the child is created
  (`suggestedSession: 'none'`), even if the questionnaire was completed; no
  planned session is created.
- **Books.** A book cell is read as a Hebrew title followed by the printed
  language in parentheses. The book is assigned to the condition of its printed
  language. "ספר ראשון" and "ספר שני" are stored as presentation positions 2 and
  3, on the assumption that the fictional-script book is always presented
  first. Condition participation stays `unknown` and no spread counts are set.
- **A dash is not interpreted.** A dash in a book field is not confirmation
  that the condition was skipped and not confirmation of a recording; the
  condition stays `unknown` and the row is flagged.
- **No recordings are created.** A populated book field does not show that a
  recording exists or that its quality is adequate, and a completed
  questionnaire does not show that eye tracking succeeded.
- **Questionnaire.** "כן" creates a `completed` CDI-III record with no date
  and no scores. "לא", an empty cell or an unrecognised value creates no
  record, because the sheet does not say whether the questionnaire was sent.
- Imported children get the status `active` (not withdrawn, Phase 17).

### CSV export

Four files are built by `services/exportCsv.ts`: participant summary (with
"פרש/ה מהמחקר" and the derived experiment date), experiments (one row per
session record, with the recording date and the three conditions),
recordings and questionnaires.
They use Hebrew headers and Hebrew value labels, ISO dates and empty cells for
missing values, and include archived records. Files start with a UTF-8 byte
order mark so that Excel displays Hebrew correctly. A text cell that starts
with `=`, `+`, `-`, `@`, a tab or a carriage return is written with a leading
apostrophe so that a spreadsheet does not run it as a formula. The coded values
of the model are available in the JSON backup.

The recordings workspace adds a fifth file, built by
`buildRecordingTableExport`: the rows currently shown in the table (after
search and filters), including missing expected recordings when they are
listed, marked as such in the first column. It holds metadata and statuses
only – no free text and no eye-tracking measures – and, like the other
exports, is available in the demo workspace only.

### JSON backup

`services/backup.ts` writes `{ format: "reading-lab-backup", schemaVersion: 10,
exportedAt, dataset }`. Version 10 adds the measurement source, coordinate
verifications and local provenance of analysis runs (Phase 18B), version 9 the
AOI versions and version 8 the analysis runs. Version 7 adds the stimulus library
(`stimulusEditions`, `referenceImages`: metadata and hashes only) and the
spread segments (`spreadSegments`), with the rules of migration 0011; version 6
is read with all three lists empty. Version 6 added H3 decisions (`h3Decisions`) and the
observation fields of page-turn codings (`startCaptured`, `assistance`,
`reviewedAt`), with the rules of migration 0010; version 5 added the
classification review of recordings (`classificationStatus`, `observedStoryId`,
`observedPrintedLanguage`); version 4 added `pageTurnCodings`; version 3 added
`recordedAt` to recordings; version 2 added the assignee and the child and
recording links of tasks. Versions 5 to 1 are still accepted: versions 5 and 4
without decisions and with version 1 codings only (the new fields `null`),
versions 4 to 1 with every recording `pending` and no observation, versions 3
to 1 without page-turn codings, versions 2 and 1 with `recordedAt: null`, and
version 1 tasks without links. An older file that carries a newer field is
rejected (unknown key). Restoring validates the whole file against a strict Zod
schema of the permitted model before anything is loaded:

- A file that is not JSON, is not a Reading Lab backup, has another
  `schemaVersion` or contains a wrong type or an unknown value is rejected in
  full.
- Unknown keys are rejected too, so a file cannot bring names, notes or other
  fields outside the model into the application.
- The rejection message reports the location of the offending fields, never
  their content.
- Consistency findings (`validateDataset`) in a structurally valid backup are
  reported and do not block the restore: observed data is not corrected.

Increase `BACKUP_SCHEMA_VERSION` whenever the model changes in a way that an
older backup would not satisfy, and decide then whether to migrate or reject
older versions.

### Unexported changes

The provider tracks whether the data in memory differs from every full backup
the user has downloaded or restored. While it does, the shell shows a notice,
and the browser is asked to warn before the page is closed or reloaded. Only a
full JSON backup clears the notice; CSV exports do not, because they cannot be
restored.

## Synthetic demonstration data

`generateDemoDataset` is deterministic for a given reference date and seed. It
produces a valid dataset (no data issues) that deliberately contains the
situations listed in `DEMO_SCENARIOS`: a refusal to wear the glasses, partial
participation, twins, a restarted recording, a
condition without a recording, missing, untransferred and corrupted files, a
failed mapping, two protocol deviations, a child without a questionnaire record,
unknown sex and unreported exposure percentages, an undocumented session,
a child with no experiment yet, a child who withdrew before an experiment, a
questionnaire score of zero and scores that were not entered. Since Phase 17
every child has at most one experiment, every session is `completed`, the
stored dates equal the local dates of the recordings, no child has a
registration date, and there are no scheduled or cancelled appointments.
Since Phase 11 it also contains page-turn observations for about 70% of the
completed sessions in which the fictional-script book was presented, including a
condition observed by two reviewers with different directions and a condition
without a page turn. Since Phase 10C the observations use coding version 2, and
three scripted children cover the cases that need adjudication: a start that was
not captured, a book not presented open at the middle (observations from two
sessions until Phase 17), and an assisted first action
followed by an independent turn in a later clip. Demo H3 decisions approve some
single, unflagged observations (always the no-turn one); every flagged case
stays undecided. The observations and decisions use separate random sequences,
so the rest of the demo data is unchanged.

Since Phase 12 the demo contains a synthetic stimulus library: four storybook
editions (Hebrew with a cover, a title page and 12 spreads; English with a
cover and 12 spreads and other page labels) and a fictional-script edition
(a cover and 8 spreads), all with codes starting `DEMO-`. Their images are
geometric shapes generated in code (`services/syntheticImages.ts`), never a
scan of a book, and are loaded into memory only when the user asks for them on
the "ספרי הניסוי" page. Scripted spread segments cover an interrupted reading
continued in a second clip, a return to an earlier spread, a skipped spread and
a segment on a revision that has since been replaced
(`DEMO_SCENARIOS.spreadInterruptedClips`, `spreadRevisit`, `spreadSkipped`,
`spreadSupersededRevision`). They use no random numbers, so the rest of the
demo data is unchanged.

All demo values – ages, durations, spread counts, questionnaire scores,
researcher identifiers and versions – are arbitrary. They say nothing about the
study, the books or the CDI-III scale.

## Open questions for the research team

These points were decided provisionally and should be confirmed:

1. **English title of the second storybook.** "The Best Hug" is used as the
   default display name and is configurable.
2. **Fictional-script book.** It is recorded with `storyId: null`, because its
   relationship to the two storybooks was not specified.
3. **Reason and flag vocabularies.** The lists of completion reasons,
   interruption reasons and quality flags are a first proposal.
4. **Mapping eligibility.** Mapping progress is measured against available,
   approved recordings. Whether mapping applies to the fictional-script
   condition is not assumed either way; `not_applicable` is available per
   recording.
5. **Participating children.** Counted as children who have not withdrawn and
   took part, fully or partially, in at least one session.
6. **Ambiguous codes.** Codes that differ only by leading zeros or letter case
   are flagged for review. Confirm that this matches the lab's coding scheme.
7. **CDI-III.** Score ranges, scoring rules and the questionnaire version in use
   are unknown to the application and must come from the research team.
8. **Language exposure.** Languages are stored as ISO 639-1 codes with an
   optional percentage. Confirm the level of detail required.
9. **Overall research status.** The rules in the table above, in particular
   what counts as "data complete" and which situations need attention, are a
   first proposal.
10. **Dashboard links.** A metric opens the participants table with the closest
    matching filter. Metrics that count sessions or recordings lead to the
    children who own them, so the number of rows can differ from the metric.
11. **Archived records.** Archived participants are excluded from the summary
    metrics. Confirm that this is the intended treatment.
12. **Dates in the lab's sheet.** The expected columns contain no session or
    registration date, so imported sessions have none. If the sheet has a date
    column, it can be added to the import allowlist.
13. **"First book" and "second book".** Stored as presentation positions 2 and
    3, assuming the fictional-script book always comes first. Confirm.
14. **Session status on import.** A row with age or book content becomes a
    session that took place with unknown participation; since Phase 17 a row
    without creates the child only (no planned session). Confirm that this
    reading of the sheet is correct.
15. **Questionnaire column.** "לא" and an empty cell create no questionnaire
    record. Confirm whether "לא" should instead be recorded as sent and not
    yet completed.
16. **Accepted values.** Sex: בן, זכר, ז, male, m / בת, נקבה, נ, female, f.
    Questionnaire: כן, yes / לא, no. Printed language: עברית, אנגלית. Confirm
    the vocabulary the lab actually uses.
17. **Participant code format.** Import accepts Latin letters, digits, hyphen
    and underscore, up to 24 characters. Confirm against the coding scheme.
18. **Existing participants.** Import never updates an existing child, also
    when the file holds a session the system does not have. Such rows are
    reported and left for manual entry.
19. **One CDI-III questionnaire per child.** The interface edits the first
    questionnaire of a child; the database does not enforce uniqueness.
    Confirm whether it should.
20. **Shared editing.** Changes by another researcher appear after a manual
    refresh, after one's own next save, or when a save conflicts with them.
    Confirm whether a periodic background refresh is wanted.
21. **Quality flags.** Five flags were added in Phase 9B (recording too short,
    glasses removed, book partly visible, tracking interrupted, reading not
    completed, manual review required). Confirm the list and whether "short"
    should have an agreed threshold; the application sets no threshold.
22. **Missing expected recordings.** Defined as a presented condition of a
    completed session without an available recording. Confirm that a
    condition with `partial` participation is expected to have a recording.
23. **Pupil Cloud matching.** See the open decisions in
    [`pupil-cloud-integration.md`](pupil-cloud-integration.md): uniqueness of
    the Pupil Cloud identifier (migration 0006: archived references excluded,
    case-insensitive), the status of a synchronised reference and the research
    project.
24. **Pupil Cloud connection (Phase 9C).** The study is scoped to the Pupil
    Cloud project `daniel test` by its UUID; the connection test is limited to
    administrators; a renamed project fails the check. See
    [`pupil-connection-test.md`](pupil-connection-test.md) and
    [`pupil-cloud-api.md`](pupil-cloud-api.md).
25. **Recording onboarding (Phase 10A).** The participant code is the wearer
    name, read only when it contains a digit; a session created from
    recordings is `completed` with participation `unknown`; recordings are
    imported without a condition and classified manually. See the open
    decisions in [`pupil-cloud-integration.md`](pupil-cloud-integration.md).
26. **Research analysis.** The hypotheses, derived variables, eligibility and
    exports for JASP are specified in
    [`research-analysis-specification.md`](research-analysis-specification.md);
    its section 9 lists the decisions needed before any of it is built.
27. **CSV completion of existing participants (Phase 10A).** Sex `unknown`
    counts as empty; age and books are completed only for a child with exactly
    one session; "כן" creates a completed CDI-III record only when none exists,
    and replacing a "sent" or "not sent" record with "completed" is a conflict
    for the researcher to decide; the default mode remains create-only.
28. **Page-turn coding (Phase 11).** The direction convention of version 1
    (left to right = 1), coding only the fictional-script condition, several
    active codings left undecided, an event time with millisecond precision
    measured from the start of the recording, the default coder (the signed-in
    researcher) and the absence of eligibility rules. See
    [`research-analysis-specification.md`](research-analysis-specification.md),
    sections 4 and 9.
29. **Classification review (Phase 10B.1).** The four review statuses; the
    2-second tolerance between the length of a local video and the recorded
    duration; keeping unreviewed 10A classifications as `pending` with their
    condition; removing the condition when a verified clip is reopened; linking
    a condition automatically only on an exact story and printed-language
    match; and whether a test clip should also be archived (it is kept as a
    reference today).
30. **H3 observations and adjudication (Phase 10C).** Coding version 2 and its
    convention (identical to version 1); a missing or unknown start, any
    presentation other than "open at the middle" and every version 1 coding
    treated as flags that need a reasoned decision; a withdrawn child excluded
    from H3 (`withdrawn`), even with an approved observation; differences in
    video time alone not counted as conflicting observations; the reason-code
    vocabulary; one active decision per child; the convention version kept on
    screen but not in `H3_Binomial_Test.csv`; whether JASP reads the byte order
    mark and the text identifiers as expected (not verified); and the demo
    reviewer `RA-01`. See
    [`research-analysis-specification.md`](research-analysis-specification.md),
    sections 4 and 9.
31. **Stimulus library and spread timeline (Phase 12).** The `index.csv`
    format (`order,kind,file,page_label`); the archive and image limits listed
    under "Stimulus library and spread timeline"; PNG as the only reference
    image format; a fixed edition structure (a different structure is a new
    edition); whether every member, or only the reviewer, may correct a
    segment marked by someone else (the corrector becomes the reviewer today);
    whether overlap should block saving rather than warn; whether a cover or
    title page between spreads should count for `skipped_spread`; and the
    verified timebase mapping that a join with gaze data will require (see
    [`research-analysis-specification.md`](research-analysis-specification.md),
    section 5).
32. **Gaze import (Phase 13).** The real column headers and value vocabulary
    of the Pupil Cloud exports (not verified: the pilot's headers and examples
    were not available); whether an AOI label column, an "on the reference
    image" column or both identify missing mapping and off-book gaze; the
    interpretation of enrichments and sections (a repeated run is detected only
    for an identical section key); the provisional file limits; the 0.001 ms
    rounding of the reconciliation; whether a reconciliation mismatch, an
    unverified classification or an unapproved quality review should block
    approval rather than flag it; and whether gaze files, mappings and
    approvals should be stored in the database (today they are held in memory
    only and must be selected again after every reload).
33. **Print attention and analysis exports (Phase 13).** Whether
    `Questionnaire.vocabularyScore` is the CDI-III expressive vocabulary raw
    score and which scoring protocol applies (H2 stays blocked until the team
    confirms it on the page); the rule for choosing a session when a child has
    gaze data from more than one; excluding withdrawn children from every
    hypothesis; whether `PA_mean` should exist with one language missing
    (today it does not); the provenance columns of the master file; the
    12-decimal rounding of ratios; whether JASP reads the byte order mark and
    keeps participant codes with leading zeros as text (not verified).
34. **Native Pupil Cloud import (Phase 13B).** Compatibility with the pilot's
    genuine exports (not tested; see `docs/acceptance-phase13b.md`); the
    column names of `sections.csv` (not documented); whether `fixation
    detected in reference image` false with empty coordinates means no mapping
    (inferred) rather than off-book gaze; the text of the Boolean columns; the
    1 ms tolerance between duration and timestamps and the 0.001 ms tolerance
    between the AOI and fixation files; whether a fixation in two AOIs with
    the same label appears once or twice in `aoi_fixations.csv`; whether a
    section ID can repeat between enrichments (treated as a repeated run);
    the archive and folder layout (not documented); whether a page-number AOI
    should be `other_print` and a whole-page AOI "not classifying" (the team
    assigns every label explicitly); whether `other_page` should be inferred
    for gaze outside the AOIs only when the section has AOI rows; whether
    restoring an earlier interpretation should revive an approval (today it
    does); and the provisional file limits.

35. **Persistent analysis runs and controlled exports (Phase 14).** Whether
    counting saved totals without the files (status `stored`) is acceptable
    for the final analysis or the files must always be selected again (the
    manifest reports how many sections were verified against files); whether
    a saved approval should also be invalidated by a change that does not
    touch its section; the run code format; who may withdraw an approval made
    by someone else (today every researcher); the reason-code vocabulary for
    rejections; whether `analysis_id` (`P_` + code) is wanted in the
    hypothesis files as well; the format of `Recording_Metrics.csv` and
    `Spread_Metrics.csv` (per recording and per reference image, not per
    spread segment, because segments are not joined to gaze); and who in the
    team decides to turn the export switch on.

36. **Scene video from an export folder (Phase 15).** Whether a content match
    (`recording_id` in `info.json` and durations within two seconds) may
    replace the manual confirmation of Phase 10B.1, as implemented; the
    two-second tolerance for the `info.json` duration; the manual confirmation
    asked for one section of a recording with several scene videos; the nominal 1/30 s frame step; and that the format of the
    download was verified against the Pupil Labs documentation only, not
    against a download of the pilot.

37. **Visual AOI definitions (Phase 16).** The five categories and their
    names; whether an approved version should be required before any section
    of that image is counted (today the local classification is for
    comparison only and the counted totals come from the Pupil Cloud
    assignment); whether local classification should ever replace the Pupil
    assignment, and under which agreement threshold; the boundary rule
    (right-then-below); whole-pixel vertices; who may approve (today every
    researcher, also the one who drew the version); the origin and pixel-centre
    convention of `fixation x [px]` and `fixation y [px]` (not documented by
    Pupil Labs; assumed top-left, y downwards); whether EXIF orientation of a
    JPEG reference image must be applied (it is not); whether a JPEG export
    image with the same dimensions as the PNG library image may be compared
    (`confirmed_dimensions`, marked); and the provisional limits (300 regions,
    500 vertices, 2 MiB JSON files).
38. **One experiment per child and the recording date (Phase 17).** Whether a
    recording from a later date should always join the child's one experiment
    (today it does, flagged and never preselected, and the synchronisation
    sends it as a manual association); whether a new experiment should be
    proposed only on the earliest recording date (today a later date of the
    same child is blocked until the experiment exists); whether the earliest
    recording's local date is the right experiment date when the recordings
    span midnight; what to do with older records that have two sessions or a
    `scheduled`/`cancelled` status (today they are reported and kept); whether
    the stored `status` and `registeredOn` should eventually be dropped from
    the schema (not done: no migration in Phase 17); and whether children
    created by the synchronisation should be `active` rather than
    `registered` (the server is unchanged).
39. **Downloading fixation data and the agreement threshold (Phase 18A).** The
    agreement threshold between the two sources and the recordings used to
    check it; and whether fixation data may be downloaded through the server
    once the export address is confirmed (today only a bounded diagnostic
    reads it, and keeps nothing). The project owner decided that local AOIs may
    be the counted source (Phase 18B).
40. **Local measurement (Phase 18B).** The coordinate origin and orientation on
    a genuine export (not verified); EXIF rotation of a photographed reference
    image; accepting a differing image of equal dimensions after a visual
    comparison (`confirmed_dimensions`); whether matches in two opposite
    quadrants are enough or all four are needed; whether `ignore` and
    `outside_all_aois` stay outside the denominator; whether `false` without
    coordinates always means missing mapping; whether the person who verifies
    or approves must differ from the one who drew the AOIs; and whether low
    mapped shares should ever block an approval (today they are reported only).
41. **Stored research files (Phase 18C).** The retention period and what happens to a
    withdrawn child's files (today nothing is deleted); whether viewers should see the
    scanned book pages (today they do); whether `gaze.csv` is worth its size before a use
    for it exists; whether refusing a whole file for one unknown recording is acceptable
    in practice; whether a replaced export should invalidate every approval given on it
    (today it does, and archiving the replacement revives them); whether stored files
    should be downloadable to a device (today they are not); the definition of "ready
    for export"; the 50 MB limit and uploads without resumption; and who decides on a
    capacity upgrade and on scene videos.

42. **Data acquisition (Phase 18D).** Whether Pupil Labs permits the enrichment list and
    export addresses; whether `exclude=scene_video` works on the study's account; whether
    blinks, saccades and frame times are worth storing before a use exists (today they are
    preselected, `gaze.csv` is not); how the team keeps names out of event and recording
    names; whether researchers, and not only administrators, may pull data; and the
    200 MiB and one-at-a-time limits.

43. **Fixation explorer and exports (Phase 18E).** The heatmap kernel (2% of the longer
    side) and the one-second scanpath gap; whether equal participant weighting should be
    the default; whether researchers, and not only administrators, should export
    exploratory files; whether an approved export may leave out participants or
    recordings; whether JASP keeps 19-digit integers; and the 500,000 limit on a tablet.
44. **Private scene videos (Phase 18F).** The lab's approval of a second copy was reported on
    25 December 2026, without its terms. Still open: who may watch; how long a copy is kept and what happens after a withdrawal; the
    Supabase plan; the 30-minute address that can not be revoked; the video's first frame as time zero
    of the gaze data (not verified), and the tolerances of 500 ms and 25 ms (provisional).
45. **Book library (Phase 19A).** Whether keeping full scans in the cloud is permitted for each book
    (copyright); whether originals are needed when the space is short; whether viewers should see
    the books; who may download a book; how long archived packages are kept; and the limits of 200 MB in
    memory, 512 MB per book and four archives (provisional).
46. **Watching without a copy (Phase 19B).** Whether the first frame is time zero, the real size and
    preparation time of an export, and who may watch.
47. **Experimental mapping (Phase 20A).** Its accuracy on real recordings (not tested), the difference from
    the Pupil Cloud mapping the team would accept, time zero, whether gaze pixels refer to the uncorrected
    frame, strongly curved pages, and the thresholds (provisional). It is display only (`book-mapping.md`).
48. **Research data coverage (Phase 21A).** Who documents whether a spread was presented, and from which source
    (video, protocol or both); the reason codes of a spread that was not presented or is excluded (provisional);
    whether a counted section should establish presentation by itself; whether a child with partial coverage
    belongs in H1 and H2 (today the existing rules apply and the child is marked); and the severity of each
    finding (`phase-21a-coverage.md`).
49. **Research data integrity (Phase 21B).** Fixations that cross a visit boundary (the protocol defines no rule, so they
    stay whole); whether an approved cover, title page or endpaper section belongs in the print-attention ratio (today
    it is counted and reported); who may decide that a visit was fully measured, and from what evidence; whether an
    excluded visit should remove part of a measurement (today nothing is split); which findings stop an export; the
    reason codes; and whether the database should enforce the block (`phase-21b-data-integrity.md`).
50. **Enrichment collection (Phase 22A).** Whether Pupil Labs permits the list and export addresses; the processing
    states Pupil Cloud really reports; when to collect, since every change of an enrichment needs its sections approved
    again; who may approve a reference image that is not identical to the library, and whether a second person is needed;
    how long replaced versions are kept; the ten-minute lease, two parallel downloads and three attempts (provisional).

## מילון נתונים

המילון מתאר את השדות כפי שהם מוגדרים ב-`src/models/`. ערך חסר נשמר תמיד כ-`null`
ולעולם לא כאפס.

### נבדק/ת (ילד/ה) – `ChildParticipant`

| שדה                | סוג              | חובה | תיאור                                                                                       |
| ------------------ | ---------------- | ---- | ------------------------------------------------------------------------------------------- |
| `id`               | מחרוזת           | כן   | מזהה פנימי ייחודי, למשל `RL-C-014`. אינו קוד הנבדק.                                         |
| `code`             | מחרוזת           | כן   | קוד הנבדק במחקר. נשמר כפי שהוזן, כולל אפסים מובילים וסיומת אות (`007`, `012A`).             |
| `dyadId`           | מחרוזת           | כן   | קוד הצמד: הילד/ה וההורה המלווה.                                                             |
| `familyId`         | מחרוזת או `null` | לא   | מזהה משפחה משותף לתאומים ולאחים. `null` – לא הוגדר.                                         |
| `role`             | `child`          | כן   | תפקיד הרשומה. ילד/ה הוא/היא הנבדק/ת במחקר.                                                  |
| `sex`              | ערך מרשימה       | כן   | `male` – בן, `female` – בת, `unknown` – לא ידוע.                                            |
| `languageExposure` | רשימה            | כן   | חשיפה לשפות. רשימה ריקה – לא דווח.                                                          |
| `status`           | ערך מרשימה       | כן   | בממשק מוצגת רק פרישה מהמחקר (`withdrawn`, כן/לא). שאר הערכים (`registered`, `active`, `completed`) נשמרים ברשומות קיימות בלבד; הרישום מתנהל במערכת אחרת (שלב 17). |
| `registeredOn`     | תאריך או `null`  | לא   | תאריך רישום מרשומות קודמות. אינו מוצג ואינו מוזן; ברשומות חדשות `null` (שלב 17). |

המודל אינו כולל שם, תאריך לידה, טלפון, כתובת או הערות חופשיות.

### חשיפה לשפה – `LanguageExposure`

| שדה        | סוג            | חובה | תיאור                                                             |
| ---------- | -------------- | ---- | ----------------------------------------------------------------- |
| `language` | מחרוזת         | כן   | קוד שפה לפי ISO 639-1, למשל `he`, `en`, `ru`, `ar`.               |
| `percent`  | מספר או `null` | לא   | אחוז החשיפה המשוער (0–100). `null` – לא דווח; אפס הוא ערך מדווח. |

רשומת הילד/ה כוללת גם את השדה `archivedOn` (תאריך או `null`, לא חובה): תאריך
ההעברה לארכיון. `null` – הרשומה פעילה. רשומה בארכיון אינה נמחקת; היא מוסתרת
מהטבלה ואינה נכללת במדדי הסיכום. אותו שדה קיים גם ברשומת ההורה המלווה.

### הורה מלווה – `CaregiverParticipant`

| שדה            | סוג              | חובה | תיאור                                                     |
| -------------- | ---------------- | ---- | --------------------------------------------------------- |
| `id`           | מחרוזת           | כן   | מזהה פנימי ייחודי, למשל `RL-P-014`.                       |
| `dyadId`       | מחרוזת           | כן   | קוד הצמד שאליו הרשומה שייכת.                              |
| `familyId`     | מחרוזת או `null` | לא   | מזהה המשפחה, זהה לזה של הילד/ה.                           |
| `role`         | `caregiver`      | כן   | רשומה נלווית. הורה מלווה אינו/ה נספר/ת כנבדק/ת או כילד/ה. |
| `status`       | ערך מרשימה       | כן   | סטטוס הרישום של הצמד.                                     |
| `registeredOn` | תאריך או `null`  | לא   | תאריך הרישום. `null` – לא תועד.                           |

### מפגש – `Session`

| שדה                   | סוג              | חובה | תיאור                                                                                                   |
| --------------------- | ---------------- | ---- | ------------------------------------------------------------------------------------------------------- |
| `id`                  | מחרוזת           | כן   | מזהה המפגש, למשל `RL-S-0042`.                                                                           |
| `childId`             | מחרוזת           | כן   | המזהה הפנימי של הילד/ה.                                                                                 |
| `sequence`            | מספר שלם         | כן   | המספר הסידורי של המפגש. כל ניסוי מתקיים במפגש אחד, ולכן בכל רשומה חדשה הערך 1.                          |
| `status`              | ערך מרשימה       | כן   | `completed` – הניסוי התקיים (כל רשומה חדשה). `scheduled` ו-`cancelled` קיימים רק ברשומות קודמות ומדווחים. |
| `experimentDate`      | תאריך או `null`  | לא   | תאריך שמור. התאריך המוצג נגזר מההקלטה המוקדמת (שעון ירושלים); תאריך שמור שונה מדווח ואינו נדרס.         |
| `ageMonths`           | מספר או `null`   | לא   | גיל הילד/ה בחודשים ביום הניסוי, בדיוק עשרוני (למשל 33.4).                                               |
| `researcherId`        | מחרוזת או `null` | לא   | מזהה החוקר/ת שערך/ה את המפגש. מזהה בלבד, ללא שם.                                                        |
| `protocolVersion`     | מחרוזת או `null` | לא   | גרסת פרוטוקול הניסוי.                                                                                   |
| `assignedOrder`       | A–D או `null`    | לא   | סדר האיזון שהוקצה למפגש.                                                                                |
| `participation`       | ערך מרשימה       | כן   | מידת ההשתתפות בפועל: `unknown` – לא ידוע, `none` – ללא, `partial` – חלקית, `full` – מלאה.               |
| `completionReason`    | ערך או `null`    | לא   | כיצד הסתיים המפגש או מדוע לא התקיים (ראו להלן).                                                         |
| `interruptionReasons` | רשימה            | כן   | הסיבות שבגללן הניסוי הופסק או לא הושלם. רשימה ריקה – ללא הפרעה.                                         |

רשומת ניסוי אינה מעידה על השתתפות: ייתכן ניסוי במצב `completed` שמידת ההשתתפות בו `none`.

**ערכי `completionReason`:** `protocol_completed` – הפרוטוקול הושלם; `ended_early` –
המפגש הופסק לפני סיומו; `not_started` – הניסוי לא התחיל. ברשומות קודמות בלבד (אינם
מוצעים מאז שלב 17): `no_show` – המשפחה לא הגיעה; `illness` – מחלה;
`family_cancelled` – בוטל על ידי המשפחה; `lab_cancelled` – בוטל על ידי המעבדה.

**סיבות הפסקה (`InterruptionReason`):** `refused_glasses` – סירוב להרכיב את המשקפיים;
`removed_glasses` – הסרת המשקפיים במהלך הניסוי; `child_distress` – אי־נוחות או בכי;
`child_fatigue` – עייפות; `loss_of_interest` – אובדן עניין; `caregiver_request` –
בקשת ההורה; `technical_failure` – תקלה טכנית; `time_limit` – מגבלת זמן; `other` –
סיבה אחרת.

### תנאי ניסוי – `ExperimentalCondition`

| שדה                  | סוג                | חובה | תיאור                                                                                                |
| -------------------- | ------------------ | ---- | ---------------------------------------------------------------------------------------------------- |
| `id`                 | מחרוזת             | כן   | מזהה התנאי, למשל `RL-X-0126`.                                                                        |
| `sessionId`          | מחרוזת             | כן   | המפגש שאליו התנאי שייך.                                                                              |
| `type`               | ערך מרשימה         | כן   | התנאי הצפוי: `fictional_script` – ספר בכתב מומצא, `hebrew` – ספר בעברית, `english` – ספר באנגלית.    |
| `storyId`            | מחרוזת או `null`   | לא   | זהות הסיפור שהוצג. בתנאי הכתב המומצא הערך `null`.                                                    |
| `printedLanguage`    | ערך או `null`      | לא   | שפת ההדפסה של הספר שהוצג בפועל. משתנה נפרד מזהות הסיפור.                                             |
| `presentationOrder`  | 1–3 או `null`      | לא   | המקום שבו הוצג התנאי במפגש. `null` – לא ידוע או שהתנאי לא הוצג.                                      |
| `participation`      | ערך מרשימה         | כן   | מידת ההשתתפות בתנאי: `unknown`, `none`, `partial`, `full`.                                           |
| `spreadsPresented`   | מספר שלם או `null` | לא   | מספר הכפולות שהוצגו, אם ידוע. אפס – לא הוצגה אף כפולה; `null` – לא תועד.                             |
| `interruptionReason` | ערך או `null`      | לא   | הסיבה להפסקת התנאי, אם הופסק.                                                                        |

לכל מפגש שלוש רשומות תנאי, גם כאשר תנאי לא הוצג או שאין לו הקלטה.

### הקלטה – `Recording`

| שדה               | סוג              | חובה | תיאור                                                                                                             |
| ----------------- | ---------------- | ---- | ----------------------------------------------------------------------------------------------------------------- |
| `id`              | מחרוזת           | כן   | מזהה ההקלטה המקומי, למשל `RL-R-0310`.                                                                             |
| `pupilCloudId`    | מחרוזת או `null` | לא   | מזהה ההקלטה ב-Pupil Cloud, אם קיים.                                                                               |
| `sessionId`       | מחרוזת           | כן   | המפגש שבו בוצעה ההקלטה.                                                                                           |
| `conditionId`     | מחרוזת או `null` | לא   | תנאי הניסוי שההקלטה שייכת לו. ייתכנו כמה הקלטות לאותו תנאי. `null` – ממתינה לסיווג ספר (מצב תקין). |
| `durationSeconds` | מספר או `null`   | לא   | משך ההקלטה בשניות. `null` – לא ידוע.                                                                              |
| `recordedAt`      | מחרוזת או `null` | לא   | מועד תחילת ההקלטה כפי שדווח ב-Pupil Cloud (RFC 3339 עם היסט). התאריך והשעה המקומיים מחושבים בשעון ישראל. `null` – לא ידוע. |
| `availability`    | ערך מרשימה       | כן   | זמינות הקובץ: `available` – זמינה, `pending_transfer` – ממתינה להעברה, `missing` – חסר, `corrupted` – פגום.       |
| `qualityReview`   | ערך מרשימה       | כן   | בקרת איכות: `not_reviewed` – טרם נבדקה, `approved` – אושרה, `requires_review` – דורשת בדיקה, `unusable` – אינה שמישה. |
| `mapping`         | ערך מרשימה       | כן   | מיפוי: `not_started` – טרם התחיל, `in_progress` – בתהליך, `completed` – הושלם, `failed` – נכשל, `not_applicable` – לא רלוונטי. |
| `aoiAnnotation`   | ערך מרשימה       | כן   | סימון אזורי עניין: `not_started`, `in_progress`, `completed`, `not_applicable`.                                   |
| `qualityFlags`    | רשימה            | כן   | הערות איכות מובנות. רשימה ריקה – ללא הערות.                                                                       |
| `classificationStatus` | ערך מרשימה  | כן   | סקירת הסיווג: `pending` – ממתינה לסיווג, `verified` – סווגה ואומתה בצפייה, `test_clip` – קטע בדיקה, `cannot_determine` – לא ניתן לקבוע. |
| `observedStoryId` | מחרוזת או `null` | לא   | הסיפור שנראה בקטע. `null` – הספר בכתב המומצא, או שלא נרשמה תצפית.                                                |
| `observedPrintedLanguage` | ערך מרשימה או `null` | לא | שפת ההדפסה שנראתה בקטע: `fictional_script`, `hebrew`, `english`. `null` – לא נרשמה תצפית.                    |

איכות ההקלטה והצלחת המיפוי הן שני משתנים נפרדים: הקלטה שאושרה בבקרת האיכות
עשויה להיכשל במיפוי.

**הערות איכות (`QualityFlag`):** `short_duration` – הקלטה קצרה; `glasses_removed` –
המשקפיים הוסרו; `book_partially_visible` – הספר נראה באופן חלקי;
`tracking_interrupted` – הפסקה במעקב העיניים; `incomplete_reading` – הקריאה לא
הושלמה; `manual_review_required` – נדרשת בדיקה ידנית; `poor_calibration` – כיול
לקוי; `gaze_data_loss` – אובדן נתוני מבט; `glasses_displaced` – המשקפיים זזו
ממקומם; `scene_camera_obstructed` – מצלמת הסצנה הוסתרה; `book_out_of_view` – הספר
מחוץ לשדה הצילום; `recording_interrupted` – ההקלטה נקטעה; `other` – אחר.

הערת איכות היא ממצא לבדיקה בלבד: היא אינה מוציאה את ההקלטה מהמחקר ואינה משנה
את סטטוס בקרת האיכות.

**הקלטה צפויה חסרה** אינה רשומה במודל. זהו ממצא על תנאי ניסוי שהוצג (השתתפות
מלאה או חלקית) במפגש שהתקיים, ואין לו הקלטה זמינה. היא מוצגת בנפרד ואינה נספרת
כהקלטה.

### שאלון CDI-III – `Questionnaire`

| שדה                          | סוג              | חובה | תיאור                                                                  |
| ---------------------------- | ---------------- | ---- | ---------------------------------------------------------------------- |
| `id`                         | מחרוזת           | כן   | מזהה השאלון, למשל `RL-Q-014`.                                          |
| `childId`                    | מחרוזת           | כן   | הילד/ה שהשאלון מתייחס אליו/ה.                                          |
| `sessionId`                  | מחרוזת או `null` | לא   | המפגש שלאחריו מולא השאלון, אם ידוע.                                    |
| `type`                       | `CDI-III`        | כן   | סוג השאלון.                                                            |
| `version`                    | מחרוזת או `null` | לא   | גרסת השאלון.                                                           |
| `status`                     | ערך מרשימה       | כן   | `not_sent` – טרם נשלח, `sent` – נשלח, `completed` – הושלם.             |
| `completedOn`                | תאריך או `null`  | לא   | תאריך המילוי. קיים רק כאשר השאלון הושלם; `null` בשאלון שהושלם – התאריך אינו ידוע. |
| `vocabularyScore`            | מספר או `null`   | לא   | ציון גולמי – אוצר מילים.                                               |
| `grammaticalComplexityScore` | מספר או `null`   | לא   | ציון גולמי – מורכבות דקדוקית.                                          |
| `languageUseScore`           | מספר או `null`   | לא   | ציון גולמי – שימוש בשפה.                                               |

הציונים נשמרים כפי שהוזנו. המערכת אינה מחשבת ציונים, אינה מגדירה ציון מרבי ואינה
כוללת נורמות או אחוזונים. ציון אפס הוא תוצאה; ציון שלא הוזן נשמר כ-`null`.

### תצפית דפדוף – `PageTurnCoding`

| שדה                     | סוג              | חובה | תיאור                                                                                   |
| ----------------------- | ---------------- | ---- | --------------------------------------------------------------------------------------- |
| `id`                    | מחרוזת           | כן   | מזהה התצפית, למשל `RL-PT-014`.                                                          |
| `conditionId`           | מחרוזת           | כן   | תנאי הכתב המומצא של המפגש. אינו משתנה לאחר היצירה.                                      |
| `recordingId`           | מחרוזת או `null` | לא   | הקטע שנצפה; הקלטה של אותו מפגש בלבד.                                                    |
| `direction`             | ערך מרשימה       | כן   | התנועה הפיזית של הגיליון מנקודת המבט של הילד/ה: `left_to_right` (מצד שמאל של הילד/ה אל צד ימין), `right_to_left`, `no_turn`, `unclear`. בגרסה 1 גם `assisted`. |
| `assistance`            | ערך מרשימה או `null` | מגרסה 2 | `independent`, `assisted`, `unknown` – מי הפך/ה את הדף. `null` בגרסה 1.           |
| `startCaptured`         | ערך מרשימה או `null` | מגרסה 2 | `yes`, `no`, `unknown` – האם הקטע מתעד את תחילת ההצגה. `null` בגרסה 1.            |
| `presentedOpenAtMiddle` | ערך מרשימה       | כן   | `yes`, `no`, `unknown` – האם הספר הוגש פתוח באמצע.                                      |
| `firstTurnTimeMs`       | מספר או `null`   | לא   | זמן הנגן באלפיות שנייה מתחילת קובץ הווידאו של הקטע. אינו חותמת זמן של משקפי המעקב ואינו מדויק לרמת פריים. מחייב קטע; אין זמן כשלא היה דפדוף. |
| `coderId`               | מחרוזת           | כן   | קוד החוקר/ת שסקר/ה. מגרסה 2: המשתמש/ת המחובר/ת בלבד.                                   |
| `codingVersion`         | מחרוזת           | כן   | גרסת הקידוד; קובעת את המוסכמה לגזירת `hebrew_consistent`. אינה משתנה לאחר היצירה.        |
| `codedOn`               | תאריך            | כן   | תאריך הסקירה.                                                                           |
| `reviewedAt`            | מועד או `null`   | לא   | מועד הסקירה, נקבע בשמירה (במסד – בשרת). `null` בקידודים שנרשמו לפני שלב 10C.            |
| `archivedOn`            | תאריך או `null`  | לא   | תאריך ההעברה לארכיון. תצפית בארכיון נשמרת ואינה נספרת.                                  |

"טרם נסקר" אינו ערך שנשמר: זהו מצב של תנאי ללא תצפית פעילה. `hebrew_consistent`
אינו שדה: הוא נגזר לפי גרסת הקידוד, ולניתוח רק מתצפית שאושרה בהכרעת H3.

### הכרעת H3 – `H3Decision`

| שדה          | סוג              | חובה | תיאור                                                                                   |
| ------------ | ---------------- | ---- | --------------------------------------------------------------------------------------- |
| `id`         | מחרוזת           | כן   | מזהה ההכרעה, למשל `RL-H3-003`.                                                          |
| `childId`    | מחרוזת           | כן   | הילד/ה. לכל ילד/ה הכרעה פעילה אחת לכל היותר.                                            |
| `outcome`    | ערך מרשימה       | כן   | `approved` – תצפית אושרה כתצפית הפרוטוקול; `excluded` – הילד/ה מוחרג/ת מ-H3.            |
| `codingId`   | מחרוזת או `null` | באישור | התצפית שאושרה: של אותו/ה ילד/ה, בתנאי הכתב המומצא. `null` בהחרגה.                     |
| `reason`     | ערך מרשימה או `null` | בהחרגה ובדגל | קוד הנימוק, למשל `start_verified` או `protocol_session`. אין טקסט חופשי.      |
| `decidedBy`  | מחרוזת           | כן   | קוד החוקר/ת שהכריע/ה – המשתמש/ת המחובר/ת.                                               |
| `decidedAt`  | מועד             | כן   | מועד ההכרעה, נקבע בשמירה (במסד – בשרת).                                                 |
| `archivedOn` | תאריך או `null`  | לא   | תאריך ההעברה לארכיון (מנהלים בלבד). הכרעה בארכיון נשמרת ואינה פעילה.                    |

הזכאות ל-H3, `first_turn` ו-`hebrew_consistent` אינם שדות: הם מחושבים מההכרעה
ומהתצפיות, ואינם נשמרים.

### מהדורה של ספר – `StimulusEdition`

| שדה               | סוג              | חובה | תיאור                                                                                     |
| ----------------- | ---------------- | ---- | ----------------------------------------------------------------------------------------- |
| `id`              | מחרוזת           | כן   | מזהה המהדורה, למשל `RL-ED-001`.                                                           |
| `storyId`         | מזהה או `null`   | כן   | הסיפור מהקטלוג. `null` רק לספר בכתב המומצא.                                               |
| `printedLanguage` | ערך מרשימה       | כן   | שפת ההדפסה: `fictional_script`, `hebrew` או `english`.                                    |
| `editionCode`     | מחרוזת           | כן   | קוד המהדורה (אותיות לטיניות, ספרות, `.`, `-`, `_`), ייחודי לסיפור ולשפה.                  |
| `archivedOn`      | תאריך או `null`  | לא   | תאריך ההעברה לארכיון (מנהלים). מהדורה בארכיון אינה מקבלת גרסאות או מקטעים חדשים.           |

### גרסה של תמונת ייחוס – `ReferenceImage`

| שדה         | סוג              | חובה | תיאור                                                                                        |
| ----------- | ---------------- | ---- | -------------------------------------------------------------------------------------------- |
| `id`        | מחרוזת           | כן   | מזהה הגרסה, למשל `RL-IMG-0003`.                                                              |
| `editionId` | מחרוזת           | כן   | המהדורה.                                                                                     |
| `sequence`  | מספר שלם         | כן   | המקום ברצף שבו הילד/ה פוגש/ת את התמונה (1–999), לפי עמודת `order`. אינו מספר עמוד.            |
| `kind`      | ערך מרשימה       | כן   | `cover` (כריכה), `title` (עמוד שער) או `spread` (כפולה). קבוע לכל גרסאות המקום.             |
| `revision`  | מספר שלם         | כן   | מספר הגרסה במקום (1, 2, ...). גרסה אינה משתנה ואינה נמחקת.                                   |
| `sha256`    | מחרוזת           | כן   | גיבוב SHA-256 של קובץ ה-PNG (64 תווים הקסדצימליים). התמונה עצמה אינה נשמרת.                   |
| `widthPx`, `heightPx` | מספר שלם | כן   | מידות התמונה בפיקסלים.                                                                       |
| `byteSize`  | מספר שלם         | כן   | גודל הקובץ בבתים.                                                                            |
| `pageLabel` | מחרוזת או `null` | לא   | תווית העמוד המודפסת, לתצוגה בלבד (למשל `2-3`). אינה קובעת סדר.                               |

שם הקובץ, הנתיב ותוכן התמונה אינם שדות ואינם נשמרים.

### מקטע בציר הכפולות – `SpreadSegment`

| שדה                | סוג              | חובה | תיאור                                                                                  |
| ------------------ | ---------------- | ---- | -------------------------------------------------------------------------------------- |
| `id`               | מחרוזת           | כן   | מזהה המקטע, למשל `RL-SEG-00012`.                                                       |
| `recordingId`      | מחרוזת           | כן   | ההקלטה (הקטע) שבווידאו שלה סומן המקטע. אינו משתנה.                                     |
| `referenceImageId` | מחרוזת           | כן   | גרסת התמונה שהוצגה. אינה עוברת לגרסה אחרת מעצמה.                                       |
| `startMs`          | מספר שלם         | כן   | תחילת ההצגה היציבה, באלפיות שנייה מתחילת וידאו הסצנה (0 ומעלה).                        |
| `endMs`            | מספר שלם         | כן   | סוף ההצגה היציבה. גדול מ-`startMs`, עד 24 שעות.                                        |
| `timebase`         | ערך קבוע         | כן   | `scene_video_ms`: זמן הנגן, לא חותמת הזמן של משקפי המעקב ולא מדויק לרמת פריים.         |
| `reviewerId`       | מחרוזת           | כן   | קוד החוקר/ת שסימן/ה או תיקן/ה – המשתמש/ת המחובר/ת.                                    |
| `reviewedAt`       | מועד או `null`   | כן   | מועד הסימון או התיקון, נקבע בשמירה (במסד – בשרת).                                      |
| `archivedOn`       | תאריך או `null`  | לא   | תאריך ההעברה לארכיון (מנהלים). מקטע בארכיון נשמר ואינו מוצג בציר.                      |

מספר הביקור, הפערים בזמן הדפדוף והממצאים (חפיפה, זמן מעבר לאורך ההקלטה, גרסה
שהוחלפה, מהדורה שאינה תואמת, כפולה שדולגה) מחושבים לתצוגה ואינם נשמרים.

### גרסת הגדרות AOI – `AoiSet` (שלב 16)

| שדה                                   | סוג                               | חובה | משמעות                                                                                         |
| ------------------------------------- | --------------------------------- | ---- | ---------------------------------------------------------------------------------------------- |
| `referenceImageId`                    | מזהה                              | כן   | גרסת תמונת הייחוס שעליה שורטטו האזורים.                                                        |
| `versionNumber`                       | מספר שלם                          | כן   | מספר רץ לכל גרסת תמונה, מ-1.                                                                    |
| `status`                              | `draft`/`reviewed`/`approved`/`superseded` | כן | מצב הגרסה. גרסה מאושרת או מוחלפת אינה משתנה.                                          |
| `imageSha256`, `imageWidthPx`, `imageHeightPx` | גיבוב, פיקסלים           | כן   | הקשירה לתמונה: חייבים להיות זהים לגרסת התמונה.                                                  |
| `regions`                             | רשימת אזורים                      | כן   | מזהה (`R1`…), קטגוריה, צורה, קודקודים בפיקסלים שלמים, ואותם קודקודים מנורמלים (9 ספרות).        |
| `resolutions`                         | זוג אזורים ומנצח                  | כן   | הכרעה מפורשת בחפיפה בין קטגוריות שונות.                                                         |
| `geometrySha256`                      | גיבוב                             | כן   | גיבוב הגיאומטריה הקנונית; נבדק מחדש בכל קריאה.                                                  |
| `basedOnSetId`                        | מזהה או `null`                    | כן   | הגרסה שממנה הועתקה הגיאומטריה.                                                                  |
| `createdBy`, `editedBy`, `reviewedBy`, `approvedBy` | קוד חוקר/ת או `null` | כן | מי יצר/ה, ערך/ה, בדק/ה ואישר/ה – תמיד החבר/ה המחובר/ת.                                      |
| `createdAt`, `editedAt`, `reviewedAt`, `approvedAt` | מועד או `null`      | כן   | נקבעים במסד הנתונים.                                                                            |
| `supersededBySetId`, `supersededAt`   | מזהה ומועד או `null`              | כן   | הגרסה שהחליפה גרסה מאושרת, ומתי.                                                                |
| `archivedOn`                          | תאריך או `null`                   | כן   | טיוטה או גרסה נבדקת שהועברה לארכיון (מנהלים). אינה נמחקת.                                      |

### ספר סיפור – `Story`

| שדה       | סוג    | חובה | תיאור                                                       |
| --------- | ------ | ---- | ----------------------------------------------------------- |
| `id`      | מחרוזת | כן   | מזהה קבוע של הסיפור (`no_matter_what`, `best_hug`).         |
| `titleHe` | מחרוזת | כן   | שם הספר בעברית.                                             |
| `titleEn` | מחרוזת | כן   | שם התצוגה באנגלית. ניתן לשינוי בלי לשנות את המזהה.          |

### סדרי האיזון – `CounterbalancingOrder`

הספר בכתב המומצא מוצג תמיד ראשון. ההקראה בשני תנאי הקריאה המשותפת היא בעברית.

| סדר | ספר סיפור ראשון              | ספר סיפור שני                |
| --- | ---------------------------- | ---------------------------- |
| A   | לא משנה מה – מודפס בעברית    | הספר השני – מודפס באנגלית    |
| B   | לא משנה מה – מודפס באנגלית   | הספר השני – מודפס בעברית     |
| C   | הספר השני – מודפס בעברית     | לא משנה מה – מודפס באנגלית   |
| D   | הספר השני – מודפס באנגלית    | לא משנה מה – מודפס בעברית    |

### חריגות פרוטוקול – `ProtocolDeviationCode`

| קוד                             | משמעות                                               |
| ------------------------------- | ---------------------------------------------------- |
| `fictional_script_not_first`    | הספר בכתב המומצא לא הוצג ראשון.                      |
| `fictional_script_skipped`      | הספר בכתב המומצא לא הוצג, אף שהוצגו ספרי סיפור.      |
| `printed_language_mismatch`     | שפת ההדפסה שתועדה אינה תואמת את סוג התנאי.           |
| `unknown_story`                 | הסיפור שתועד אינו בקטלוג ספרי המחקר.                 |
| `story_repeated`                | אותו סיפור הוצג בשני תנאי הקריאה המשותפת.            |
| `duplicate_presentation_order`  | שני תנאים תועדו באותו מקום בסדר ההצגה.               |
| `order_differs_from_assignment` | סדר ההצגה שנצפה שונה מסדר האיזון שהוקצה.             |

חריגה מדווחת בלבד. הנתונים שנצפו נשמרים כפי שתועדו ואינם מתוקנים או נדחים.

### ריצת ניתוח – `AnalysisRun` (שלב 14)

| שדה                   | סוג                        | חובה | משמעות                                                                                   |
| --------------------- | -------------------------- | ---- | ---------------------------------------------------------------------------------------- |
| `id`                  | מחרוזת                     | כן   | מזהה הריצה.                                                                              |
| `code`                | מחרוזת                     | כן   | קוד הריצה, למשל `PILOT-2026-12`. ייחודי במחקר, ללא תלות באותיות.                         |
| `durationUnit` ועוד   | יחידת זמן או `null`        | כן   | יחידות המשך, זמן ההתחלה וקובץ הסיכומים.                                                  |
| `fixationColumns`     | שדה ← גיבוב                | כן   | SHA-256 של כותרת העמודה שמופתה לכל שדה. הכותרת עצמה אינה נשמרת.                          |
| `cdiScoringVerified`  | בוליאני                    | כן   | אישור שהשדה "אוצר מילים" הוא הציון הגולמי של אוצר המילים ההבעתי.                          |
| `measurementSource`   | `pupil_aoi`/`local_aoi`    | כן   | מקור המדידה (שלב 18B). נבחר ביצירה ואינו משתנה.                                          |
| `decidedBy`, `decidedAt` | קוד חוקר/ת, מועד        | כן   | מי שינה אחרון ומתי (המועד נקבע במסד).                                                    |
| `archivedOn`          | תאריך או `null`            | כן   | העברה לארכיון (מנהלי מחקר בלבד). ריצה אינה נמחקת.                                        |

### החלטה על מקטע – `AnalysisSectionReview` (שלב 14)

| שדה                                   | סוג                         | חובה | משמעות                                                                                 |
| ------------------------------------- | --------------------------- | ---- | -------------------------------------------------------------------------------------- |
| `sectionSha256`, `logicalSha256`      | גיבוב                       | כן   | גיבוב מפתח המקטע (כולל הקובץ) ושל המקטע הלוגי (בלי הקובץ).                             |
| `decision`                            | `approved`/`rejected`/`withdrawn` | כן | ההחלטה. ביטול אינו מחיקה.                                                         |
| `reason`                              | קוד או `null`               | כן   | קוד הנימוק לדחייה. אין טקסט חופשי.                                                     |
| `recordingId`, `sessionId`, `conditionId`, `printedLanguage` | מזהים | כן | ההקשר שעליו ניתנה ההחלטה.                                                     |
| `referenceImageId`, `aoiVersionId`    | מזהים או `null`             | כן   | חובה באישור.                                                                           |
| `totals`                              | ms ומספר לכל קטגוריה        | כן   | הסכומים המאושרים לכל אחת משבע קטגוריות המבט.                                           |
| `contextSha256`, `configurationSha256`, `dataSha256` | גיבוב       | כן   | טביעות ההקשר, ההגדרות והנתונים. שינוי באחת מהן מבטל את תוקף האישור.                   |
| `sourceFileSha256s`, `labelSha256s`   | גיבובים                     | כן   | קובצי המקור והתוויות שבמקטע.                                                           |
| `local`                               | מקור מקומי או `null`        | כן   | בריצת `local_aoi`: גרסת ה-AOI וגיבוביה, האימות, האלגוריתם, וסכומי "אזור שאינו נספר" ו"מחוץ לכל אזור". |

### אימות קואורדינטות – `AnalysisCoordinateVerification` (שלב 18B)

| שדה | סוג | חובה | משמעות |
| --- | --- | ---- | ------ |
| `runId`, `groupSha256` | מזהה, גיבוב | כן | הריצה ותיקיית ההעשרה, לפי תוכן הקבצים. |
| `referenceImageId`, `libraryImageSha256`, `exportImageSha256` | מזהה, גיבובים | כן | גרסת התמונה בספרייה והתמונה שבייצוא. |
| `imageWidthPx`, `imageHeightPx`, `dimensionBasis` | מספרים, קוד | כן | המידות הזהות, והאם גם התוכן זהה. |
| `sourceFormat`, `convention` | קודים | כן | מבנה הקובץ והנחת הצירים שאומתה. |
| `checks`, `knownPoints` | קודים | כן | ההצהרות, ותוצאה לכל רבע. אי-התאמה אינה נשמרת: אין אימות. |
| `decidedBy`, `decidedAt` | קוד חוקר/ת, מועד | כן | מי אימת/ה ומתי (המועד נקבע במסד). |
| `withdrawnBy`, `withdrawnAt` | קוד חוקר/ת, מועד או `null` | כן | ביטול האימות. אימות אינו נערך ואינו נמחק. |

### רישום ייצוא – `AnalysisExportRecord` (שלב 14)

| שדה                     | סוג                 | חובה | משמעות                                                                                   |
| ----------------------- | ------------------- | ---- | ---------------------------------------------------------------------------------------- |
| `runId`                 | מזהה                | כן   | הריצה שממנה יוצא.                                                                        |
| `analysisStateSha256`   | גיבוב               | כן   | מזהה מצב הניתוח. גרסת הניתוח המוצגת היא קוד הריצה ו-12 התווים הראשונים שלו.              |
| `files`                 | שם, גיבוב, שורות    | כן   | כל קובץ שיוצא, מתוך רשימה קבועה של שמות.                                                 |
| `warnings`              | קוד ומספר           | כן   | אזהרות על נתונים חסרים.                                                                  |
| `childCount`, `h1Count` ועוד | מספרים         | כן   | מספר הילדים ומספר השורות בכל קובץ השערה.                                                 |
| `exportedBy`, `exportedAt` | קוד חוקר/ת, מועד | כן   | מנהל/ת המחקר שייצא/ה, ומועד שנקבע במסד. הרשומה אינה משתנה.                               |

### קובץ מחקר שמור – `ResearchFile` (שלב 18C)

| שדה | סוג | חובה | משמעות |
| --- | --- | ---- | ------ |
| `kind`, `source` | קודים | כן | סוג הקובץ ומקורו. שם הקובץ המקורי אינו נשמר. |
| `sha256`, `byteSize`, `mimeType` | גיבוב, מספר, קוד | כן | זהות התוכן. נבדקת בכל הורדה. |
| `versionNumber`, `replacesFileId` | מספר, מזהה או `null` | כן | הגרסה והקובץ שהוחלף. הקובץ הקודם נשאר. |
| `referenceImageId` | מזהה או `null` | כן | גרסת התמונה בספרייה, לתמונת ספר בלבד. |
| `recordingIds` | מזהים | כן | ההקלטות שנתוניהן בקובץ. הנבדק/ת והניסוי נגזרים מהן. |
| `uploadStatus`, `validation`, `processing` | קודים | כן | שלושה מצבים נפרדים: העלאה, בדיקת תוכן ושימוש. |
| `uploadedBy`, `reservedAt`, `storedAt`, `archivedAt` | קוד חוקר/ת, מועדים | כן | מי שמר/ה ומתי (המועדים נקבעים במסד). |

### ייצוא שמור – `ResearchEnrichment` (שלב 18C)

| שדה | סוג | חובה | משמעות |
| --- | --- | ---- | ------ |
| `groupSha256` | גיבוב | כן | זהות תיקיית ההעשרה, כמו בריצות הניתוח. |
| `fileSha256s` | גיבובים | כן | הקבצים שנשמרו מהייצוא. |
| `versionNumber`, `replacesEnrichmentId` | מספר, מזהה או `null` | כן | הגרסה והייצוא שהוחלף. |

### משיכה מ-Pupil Cloud – `ResearchAcquisition` (שלב 18D)

| שדה | סוג | חובה | משמעות |
| --- | --- | ---- | ------ |
| `source`, `evidence` | קודים | כן | נתוני הקלטה או ייצוא העשרה; כתובת מהמפרט או מדוגמה רשמית בלבד. |
| `recordingId`, `enrichmentId` | מזהה או `null` | אחד מהם | מה נמשך. שם ההעשרה אינו נשמר. |
| `archiveSha256`, `archiveBytes` | גיבוב, מספר, או `null` | לא | הארכיון שהגיע. הארכיון עצמו אינו נשמר. |
| `foundCount`, `storedCount`, `alreadyStoredCount`, `failedCount` | מספרים | כן | קבצים שנבחרו ונמצאו, נשמרו, כבר היו שמורים ונכשלו. |
| `outcome`, `reasonCode` | קודים | תוצאה: כן | תוצאת המשיכה, וקוד הסיבה כשלא הושלמה. |
| `acquiredBy`, `acquiredAt` | קוד חוקר/ת, מועד | כן | נקבעים במסד. רשומה אינה נערכת ואינה נמחקת. |

### עותק פרטי של וידאו – `SceneVideo` (שלב 18F)

| שדה | סוג | חובה | משמעות |
| --- | --- | ---- | ------ |
| `recordingId` | מזהה | כן | ההקלטה. עותק פעיל אחד לכל היותר. |
| `status` | קוד | כן | `reserved`, `stored`, `failed` או `missing`. רק `stored` ניתן לצפייה. |
| `byteSize`, `crc32` | מספר, קוד, או `null` | לעותק שמור | גודל ובדיקת שלמות. |
| `copiedBy`, `reservedAt`, `storedAt`, `archivedAt` | קוד חוקר/ת, מועדים | כן | נקבעים במסד. עותק בארכיון אינו ניתן לצפייה; הקובץ אינו נמחק. |

### חבילת ספר – `BookPackage` (שלב 19A)

| שדה | סוג | חובה | משמעות |
| --- | --- | ---- | ------ |
| `editionId`, `versionNumber` | מזהה, מספר | כן | המהדורה ומספר החבילה בה. המספר נקבע במסד. |
| `source` | קוד | כן | `single_zip`, `complementary_zips` או `folder`. |
| `contentSha256` | גיבוב | כן | גיבוב של המקומות, הסוגים, תוויות העמוד וגיבובי התמונות, לפי הסדר. |
| `referenceImageIds` | רשימת מזהים | כן | גרסה אחת לכל מקום במהדורה. |
| `archiveCount`, `parts` | מספר, רשימה | כן | קובצי ה-ZIP המקוריים וחלקיהם. 0 – לא נשמר מקור. |
| `status` | קוד | כן | `incomplete` או `complete`. המסד בלבד קובע `complete`. |
| `createdBy`, `createdAt`, `completedAt`, `archivedAt` | קוד חוקר/ת, מועדים | כן | נקבעים במסד. ארכוב אינו מוחק קבצים. |
