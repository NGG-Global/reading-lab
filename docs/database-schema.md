# Reading Lab – database schema (Supabase / PostgreSQL)

This document describes the database designed in Phase 6. Setup instructions in
Hebrew are in [`supabase-setup.md`](supabase-setup.md). The research model that
the schema implements is described in [`data-model.md`](data-model.md).

## Status

- The schema, the security policies, the audit log and the tests exist as SQL
  files in `supabase/`. They are run manually in the Supabase SQL Editor.
- **Phase 7 connects the web application.** When the build is configured with a
  project URL and publishable key, researchers sign in with email and password,
  access is decided from their active `study_members` row, and the application
  reads the authorized study through the Data API under the policies below.
  Without configuration the application remains the in-memory demonstration. See
  [`authentication.md`](authentication.md).
- **Phase 8 writes to it.** Researchers and administrators save changes through
  one function, `public.save_study_changes` (migration 0004), which runs with the
  caller's rights under the same policies, grants and triggers, in one
  transaction per user action, with optimistic locking on `version`. See
  [`shared-data.md`](shared-data.md) and [below](#transactional-saves-migration-0004).
- **Phase 9B extends the quality flag vocabulary** (migration 0005: one check
  constraint, nothing else) and lets administrators read a record's audit
  history in the recordings workspace. No table, column, policy, grant or
  function was added; see
  [`pupil-cloud-integration.md`](pupil-cloud-integration.md).
- **Phase 9C proposes unique Pupil Cloud identifiers** (migration 0006: one
  partial unique index, nothing else; see [below](#unique-pupil-cloud-identifiers-migration-0006)).
  The connection test runs in a Supabase Edge Function and reads the database
  with the caller's JWT under the existing policies; it adds no table, policy,
  grant or function to the database.
- **Phase 10A records the recording start and manual classification**
  (migration 0007; see [below](#recording-start-and-classification-migration-0007)).
  Two Edge Functions discover recordings of the authorized Pupil Cloud project
  and save references through `save_study_changes` with the caller's JWT; they
  add no table, policy, grant or function to the database. Synchronisation
  refuses a study whose `data_origin` is not `study`.
- **Phase 11 adds raw page-turn coding (H3)** (migration 0008; see
  [below](#page-turn-coding-migration-0008)): one table, its policies, grants,
  triggers and audit, and two entity branches in `save_study_changes`. No
  existing row is changed. Built and tested on synthetic data only; the project
  owner reported running it on the Supabase project on 19 December 2026.
- **Phase 10B.1 adds the classification review of recordings** (migration
  0009; see [below](#classification-review-migration-0009)): three columns,
  four constraints and one index on `recordings`, and the recording branch of
  `save_study_changes`. No table, policy or grant is added, and every existing
  row reads `pending`. Built and tested on synthetic data and a local
  PostgreSQL only; the project owner reported running it on the Supabase
  project (reported on 20 December 2026).
- **Phase 10C adds H3 observations and decisions** (migration 0010; see
  [below](#h3-observations-and-decisions-migration-0010)): three columns and
  three constraints on `page_turn_codings`, one table (`h3_decisions`) with its
  policies, grants, triggers and audit, and two entity branches in
  `save_study_changes`. No existing row is rewritten. Built and tested on
  synthetic data and a local PostgreSQL only; the project owner reported
  running it on the Supabase project (reported on 20 December 2026).
- **Phase 12 adds the stimulus library and the spread timeline** (migration
  0011; see [below](#stimulus-library-and-spread-timeline-migration-0011)):
  three tables (`stimulus_editions`, `reference_images`, `spread_segments`)
  with their policies, grants, triggers and audit, two guard functions and
  three entity branches in `save_study_changes`. No existing table or row
  changes, so no preflight query is needed. Built and tested on synthetic data
  and a local PostgreSQL only; the project owner reported running it on the
  Supabase project (reported on 20 December 2026).
- **Phase 14 keeps analysis runs and records controlled exports** (migration
  0012; see [below](#persistent-analysis-and-controlled-exports-migration-0012)):
  one column on `studies` (`analysis_exports_enabled`, `false` by default),
  eight tables with their policies, grants, triggers and audit, five trigger
  functions, a redefined study guard and eight entity branches in
  `save_study_changes`. No existing row is rewritten, so no preflight query is
  needed. Built and tested on synthetic data and a local PostgreSQL only;
  the project owner reported running it on the Supabase project (reported on
  20 December 2026).
- **Phase 16 adds versioned AOI geometry** (migration 0013; see
  [below](#aoi-geometry-migration-0013)): one table (`aoi_sets`) with its
  policies, grants, guard, succession and audit triggers, and one entity
  branch in `save_study_changes`. No existing table or row changes, so no
  preflight query is needed. The geometry is coordinates and hashes only; the
  reference images stay in the browser's memory as before. Built and tested on
  synthetic data and a local PostgreSQL only; the project owner reported
  running it on the Supabase project (reported on 20 December 2026).
- **Phase 18B adds the measurement source** (migration 0014; see
  [below](#measurement-source-and-coordinate-verification-migration-0014)):
  a required, immutable source per analysis run, two tables
  (`analysis_coordinate_verifications`, `analysis_section_review_history`)
  and the local provenance columns of `analysis_section_reviews`. Existing runs
  and decisions are marked `pupil_aoi`; no other stored value changes and no
  preflight query is needed. Built and tested on synthetic data and a local
  PostgreSQL only; the project owner reported that it was applied and verified
  on the Supabase project (reported on 23 December 2026).
- **Real data only in a study classified `study`.** Every study is created with
  `data_origin = 'synthetic'`, and the API cannot change that value; the team
  reclassifies a study by hand in the SQL Editor. Real research data may be
  stored since the approval recorded in `CLAUDE.md` ("Review status"), in a
  study classified `study` only.

## Files

| File | Purpose |
| ---- | ------- |
| `supabase/migrations/0001_initial_schema.sql` | Tables, constraints, row stamping, deny-by-default lock |
| `supabase/migrations/0002_security_policies.sql` | Membership helpers, guard triggers, RLS policies, grants |
| `supabase/migrations/0003_audit_and_indexes.sql` | Audit log, append-only protection, indexes |
| `supabase/migrations/0004_transactional_writes.sql` | `public.save_study_changes`: one transaction per user action, version checks |
| `supabase/migrations/0005_recording_quality_flags.sql` | Five further quality flags in the `recordings.quality_flags` check constraint |
| `supabase/migrations/0006_unique_pupil_recording_ids.sql` | Unique non-null Pupil Cloud recording identifier per study (non-archived references, case-insensitive) |
| `supabase/preflight/0006_duplicate_pupil_recording_ids.sql` | Read-only query that lists the identifiers that would block 0006. Not a migration and not part of `setup.sql` |
| `supabase/migrations/0007_recording_start_and_classification.sql` | `recordings.recorded_at`; `save_study_changes` writes `recorded_at` on create and the condition (manual classification) on every recording update |
| `supabase/migrations/0008_page_turn_coding.sql` | `page_turn_codings` (raw H3 coding), its RLS policies, grants, guard and audit triggers; `save_study_changes` with the `page_turn_coding` entity |
| `supabase/migrations/0009_recording_classification_review.sql` | `recordings.classification_status`, `observed_story_id`, `observed_printed_language` with their constraints; `save_study_changes` writes them |
| `supabase/migrations/0010_h3_observations_and_decisions.sql` | `page_turn_codings.start_captured`, `assistance`, `reviewed_at` (coding version 2, reviewer guard); `h3_decisions` with its RLS policies, grants, guard and audit triggers; `save_study_changes` with the `h3_decision` entity |
| `supabase/preflight/0010_page_turn_coding_versions.sql` | Read-only query that lists codings of a version other than 1, which would block 0010. Not a migration and not part of `setup.sql` |
| `supabase/migrations/0011_stimulus_library_and_spread_timeline.sql` | `stimulus_editions`, `reference_images`, `spread_segments` with their RLS policies, grants, guards and audit; `save_study_changes` with the three entities |
| `supabase/migrations/0012_persistent_analysis_and_controlled_exports.sql` | `studies.analysis_exports_enabled`; the eight `analysis_*` tables with their RLS policies, grants, guards and audit; `save_study_changes` with the eight entities |
| `supabase/migrations/0013_aoi_geometry.sql` | `aoi_sets` (versioned AOI geometry of a reference image revision) with its RLS policies, grants, guard, succession check and audit; `save_study_changes` with the `aoi_set` entity |
| `supabase/migrations/0014_local_aoi_measurement_source.sql` | `analysis_runs.measurement_source`; `analysis_coordinate_verifications` and `analysis_section_review_history` with their RLS policies, grants, guards and audit; local provenance of `analysis_section_reviews`; `save_study_changes` with the new entity and columns |
| `supabase/migrations/0015_research_file_storage.sql` | Three private Storage buckets; `research_files`, `research_file_recordings` and `research_enrichments` with their RLS policies, grants, guards and audit; read and insert policies on `storage.objects`; three storage switches on `studies`; `save_study_changes` with the new entities |
| `supabase/migrations/0016_research_data_acquisition.sql` | Four further file kinds; the append-only `research_acquisitions`; `save_study_changes` with its entity |
| `supabase/migrations/0017_observation_exports.sql` | The file names allowed in `analysis_exports` (one check constraint) |
| `supabase/migrations/0018_scene_video_copies.sql` | `studies.video_storage_enabled`; the private bucket `study-recordings`; `scene_videos` with its RLS policies, grants, guard and audit; `save_study_changes` with the `scene_video` entity |
| `supabase/migrations/0019_book_packages.sql` | The private bucket `study-book-packages`; `book_packages` and `book_package_parts` with their RLS policies, grants, guards and audit; `save_study_changes` with the two entities |
| `supabase/migrations/0020_spread_decisions_and_operational_exports.sql` | The append-only `spread_decisions` with its RLS policies, grants, guard and audit; four operational file names in `analysis_exports`; `save_study_changes` with the `spread_decision` entity |
| `supabase/migrations/0021_edition_structures_and_integrity_decisions.sql` | The append-only `edition_structures` and `integrity_decisions` with their RLS policies, grants, guards and audit; `save_study_changes` with the `edition_structure` and `integrity_decision` entities |
| `supabase/setup.sql` | The twenty migrations in one transaction. **Generated** – `npm run build:supabase-setup` |
| `supabase/bootstrap-admin.example.sql` | First study ("Daniel Test") and its first administrator |
| `supabase/tests/rls-tests.sql` | Security and integrity tests; rolls back everything it creates |
| `supabase/tests/local/supabase-shim.sql` | Local testing only: stands in for the Supabase `auth` schema and API roles |
| `scripts/test-database.sh` | Runs all of the above against a disposable local PostgreSQL (`npm run test:db`) |
| `scripts/supabase-setup.test.mjs` | Static checks, part of `npm run test` |

Run **either** `setup.sql` **or** the migrations in order, never both. A project
that already ran 0001–0003 needs 0004, 0005 and 0006; one that already ran
0001–0004 needs 0005 and 0006; one that already ran 0001–0005 needs only 0006,
after the preflight query. A project that ran 0001–0007 needs 0008, 0009 and
0010; one that ran 0001–0008 needs 0009 and 0010; one that ran 0001–0009 needs
only 0010, after its preflight query. A project that ran 0001–0010 needs 0011
and 0012; one that ran 0001–0011 needs 0012 and 0013; one that ran 0001–0012
needs 0013 to 0015; one that ran 0001–0013 needs 0014 and 0015, and one that ran
0001–0014 needs 0015; in every case 0016 to 0022 follow, in order.

## Entity-relationship diagram

```mermaid
erDiagram
    AUTH_USERS ||--|| PROFILES : "has"
    PROFILES ||--o{ STUDY_MEMBERS : "is member through"
    STUDIES ||--o{ STUDY_MEMBERS : "has"
    STUDIES ||--o{ STORIES : "catalogue"
    STUDIES ||--o{ PARTICIPANTS : "owns"
    PARTICIPANTS ||--o{ SESSIONS : "child attends"
    STUDY_MEMBERS |o--o{ SESSIONS : "ran"
    SESSIONS ||--|{ EXPERIMENTAL_CONDITIONS : "three per session"
    STORIES |o--o{ EXPERIMENTAL_CONDITIONS : "story presented"
    SESSIONS ||--o{ RECORDINGS : "produced"
    EXPERIMENTAL_CONDITIONS |o--o{ RECORDINGS : "zero or more"
    PARTICIPANTS ||--o{ QUESTIONNAIRES : "about child"
    SESSIONS |o--o{ QUESTIONNAIRES : "optional link"
    STUDIES ||--o{ TASKS : "owns"
    STUDY_MEMBERS |o--o{ TASKS : "assignee"
    PARTICIPANTS |o--o{ TASKS : "optional link"
    RECORDINGS |o--o{ TASKS : "optional link"
    EXPERIMENTAL_CONDITIONS ||--o{ PAGE_TURN_CODINGS : "fictional script only"
    RECORDINGS |o--o{ PAGE_TURN_CODINGS : "optional, same session"
    STUDY_MEMBERS ||--o{ PAGE_TURN_CODINGS : "coder"
    PARTICIPANTS ||--o{ H3_DECISIONS : "child, one active at most"
    PAGE_TURN_CODINGS |o--o{ H3_DECISIONS : "approved observation"
    STUDY_MEMBERS ||--o{ H3_DECISIONS : "decided by"
    STUDIES ||--o{ AUDIT_LOG : "history (no foreign key)"
```

Every table below the study also carries `study_id`; the lines to `STUDIES` are
drawn only where they add information.

## Tables

All primary keys are UUIDs (`gen_random_uuid()`). Vocabularies are `text`
columns with `CHECK` constraints rather than enum types, because several of them
are still provisional and a `CHECK` is simpler to revise.

Bookkeeping columns, present on every table except `profiles` and `audit_log`:
`created_at`, `created_by`, `updated_at`, `updated_by`, `version`.
Archive columns (`archived_at`, `archived_by`) exist on `studies`,
`participants`, `sessions`, `recordings`, `questionnaires`, `tasks`,
`page_turn_codings` and `h3_decisions`.

### 1. `profiles`

One row per authenticated user, created by a trigger on `auth.users`. Columns:
`id` (the user's UID) and `created_at`. **No name and no e-mail address** – team
members are referred to by `study_members.researcher_code`. A profile alone
grants no access.

### 2. `studies`

`name` (unique, case-insensitive), `data_origin` (`synthetic` | `imported` |
`study`, default `synthetic`). Studies are created from the SQL Editor only.

### 3. `study_members`

The only source of access rights.

| Column | Notes |
| ------ | ----- |
| `study_id`, `user_id` | One membership per user and study |
| `role` | `admin`, `researcher`, `viewer` |
| `status` | `active`, `suspended` – a suspended member has no access |
| `researcher_code` | Team code such as `RA-01`; unique per study; replaces a name in research records |

### Story catalogue: `stories`

`code` (stable identifier, e.g. `no_matter_what`), `title_he`, `title_en`.
Added to the ten requested tables because story identity is a variable of its
own, separate from the printed language, and the titles must not be repeated in
every condition row.

### 4. `participants`

The child is the research participant. The accompanying caregiver is a role
record of the same dyad without any identity.

| Column | Notes |
| ------ | ----- |
| `role` | `child` or `caregiver` |
| `participant_code` | **Text.** Stored exactly as entered: `007`, `012A` and `7` are three different codes. Required for a child, forbidden for a caregiver. Unique per study. Latin letters, digits, `-` and `_`, up to 32 characters |
| `dyad_code` | One child and at most one caregiver per dyad |
| `family_code` | Optional; shared by siblings and twins |
| `sex` | `male`, `female`, `unknown` (child only) |
| `language_exposure` | `jsonb` array of `{"language": "he", "percent": 70}`; `percent` may be `null`; no other keys are accepted |
| `status` | `registered`, `active`, `completed`, `withdrawn` |
| `registered_on` | Nullable; never inferred |

There is no column for a name, birth date, telephone number, e-mail address,
address or free-text note, and `language_exposure` is validated so that it
cannot be used as one.

### 5. `sessions`

| Column | Notes |
| ------ | ----- |
| `participant_id` | Must be a **child** of the same study (composite foreign key) |
| `sequence_number` | Unique per child |
| `status` | `scheduled`, `completed`, `cancelled` – the appointment |
| `participation` | `unknown`, `none`, `partial`, `full` – what actually happened |
| `experiment_date` | Nullable |
| `age_months` | `numeric(5,2)` – decimal precision, e.g. `33.40` |
| `researcher_member_id` | The study member who ran the session; nullable |
| `protocol_version`, `assigned_order` | Nullable |
| `completion_reason`, `interruption_reasons` | Controlled vocabularies (text / `text[]`) |

### 6. `experimental_conditions`

Exactly one row per session and condition type (`fictional_script`, `hebrew`,
`english`). The three rows are created **by the database** when a session is
inserted, so an expected condition exists also when it was never presented and
has no recording. Clients cannot add or remove condition rows; researchers
update them.

Separate variables: `story_id` (story identity), `printed_language`,
`presentation_order` (1–3), `participation` (completion status),
`spreads_presented` (`0` – none presented; `NULL` – unknown),
`interruption_reason`. Observed values are stored as recorded, also when they
deviate from the protocol: neither the presentation order nor the match between
condition type and printed language is constrained.

### 7. `recordings`

A reference with statuses; no media is stored.

| Column | Notes |
| ------ | ----- |
| `session_id` | Required |
| `condition_id` | Optional; must be a condition **of the same session**. Several recordings may share one condition. `NULL` = awaiting book classification (Phase 10A), a valid state |
| `pupil_cloud_recording_id` | Optional text; unique per study among non-archived references, ignoring letter case (0006) |
| `duration_seconds` | `numeric(9,3)`, nullable |
| `recorded_at` | `timestamptz`, nullable (0007): start of the recording as reported by Pupil Cloud; written on create, never changed by `save_study_changes` |
| `availability` | `available`, `pending_transfer`, `missing`, `corrupted` |
| `quality_review` | `not_reviewed`, `approved`, `requires_review`, `unusable` |
| `mapping_status` | `not_started`, `in_progress`, `completed`, `failed`, `not_applicable` |
| `aoi_status` | `not_started`, `in_progress`, `completed`, `not_applicable` |
| `quality_flags` | `text[]` restricted to the 13 known flags (eight from 0001, five added in 0005) |
| `classification_status` | `pending` (default), `verified`, `test_clip`, `cannot_determine` (0009) |
| `observed_story_id` | Optional story of the same study seen in the clip; `NULL` for the fictional-script book (0009) |
| `observed_printed_language` | Optional `fictional_script`, `hebrew`, `english` (0009) |

The four statuses are independent columns; none is derived from another. A
quality flag records a finding for review and changes no status.

### 8. `questionnaires`

`questionnaire_type` (`CDI-III`), `questionnaire_version`, `status`
(`not_sent`, `sent`, `completed`), `completed_on`, and three nullable raw
scores (`vocabulary_score`, `grammatical_complexity_score`,
`language_use_score`). The only rule on a score is that it is not negative.
**No scoring rule, norm, percentile or maximum score exists in the database.**
An optional `session_id` must be a session of the same child.

### 9. `tasks`

`title`, `category`, `status`, `due_on`, and optional links to an assignee
(study member), a participant and a recording – each within the same study.

### 10. `audit_log`

See [Audit log](#audit-log).

### 11. `page_turn_codings` (migration 0008)

The raw coding of hypothesis H3: `condition_id`, optional `recording_id`,
`direction` (`left_to_right`, `right_to_left`, `no_turn`, `assisted`,
`unclear`), `presented_open_at_middle` (`yes`, `no`, `unknown`),
`first_turn_time_ms` (nullable, ≥ 0), `coder_member_id`, `coding_version`,
`coded_on`. See [below](#page-turn-coding-migration-0008). Migration 0010 adds
`start_captured`, `assistance` and `reviewed_at` (coding version 2); see
[below](#h3-observations-and-decisions-migration-0010).

### 12. `h3_decisions` (migration 0010)

At most one active H3 decision per child: `participant_id` (a child), `outcome`
(`approved`, `excluded`), `coding_id` (the approved observation; `NULL` for an
exclusion), `reason` (a code or `NULL`), `decided_by_member_id`, `decided_at`.
See [below](#h3-observations-and-decisions-migration-0010).

### 13. `stimulus_editions` (migration 0011)

One printed edition of a book in one printed language: `story_id` (`NULL`
only for the fictional-script book), `printed_language`, `edition_code`
(unique per story and language, letter case ignored). See
[below](#stimulus-library-and-spread-timeline-migration-0011).

### 14. `reference_images` (migration 0011)

One immutable revision of the image at one position of an edition:
`edition_id`, `sequence_position` (1–999, the order the child meets the
images, not a page number), `image_kind` (`cover`, `title`, `spread`),
`revision`, `content_sha256`, `width_px`, `height_px`, `byte_size`,
`page_label` (display only). No image, file name or path. Insert only.

### 15. `spread_segments` (migration 0011)

One stable display of one image revision in the scene video of one recording:
`recording_id`, `reference_image_id`, `start_ms`, `end_ms` (milliseconds from
the start of the video), `timebase` (`scene_video_ms` only),
`reviewer_member_id`, `reviewed_at`.

### 16–23. Analysis runs (migration 0012)

`analysis_runs`, `analysis_source_files`, `analysis_label_assignments`,
`analysis_reference_confirmations`, `analysis_aoi_versions`,
`analysis_section_reviews`, `analysis_session_choices` and `analysis_exports`:
the saved decisions of an analysis run and the record of every controlled
export. Hashes, counts, codes and approved totals only. See
[below](#persistent-analysis-and-controlled-exports-migration-0012).
`studies.analysis_exports_enabled` (boolean, `false` by default) is the
export switch.

### 24. `aoi_sets` (migration 0013)

One version of the AOI geometry of one reference image revision:
`reference_image_id`, `version_number` (1, 2, … per image), `status`
(`draft`, `reviewed`, `approved`, `superseded`), the image binding
(`image_sha256`, `image_width_px`, `image_height_px`, equal to the revision),
`regions` and `resolutions` (`jsonb`), `geometry_sha256`, `based_on_set_id`,
the members who created, edited, reviewed and approved it with the times, and
the supersession. No image, file name, path or free text. See
[below](#aoi-geometry-migration-0013).

### 25. `analysis_coordinate_verifications` (migration 0014)

The explicit confirmation that the mapped coordinates of one export folder lie
on its reference image as assumed: `run_id`, `group_sha256` (the enrichment
folder by content), `reference_image_id`, both image hashes, the dimensions and
their basis, `source_format`, `coordinate_convention`, `check_codes`,
`known_points` (a code per quadrant), who decided and when, and the withdrawal.

### 26. `analysis_section_review_history` (migration 0014)

The previous state of a section decision, written by a trigger before the
decision is replaced or withdrawn. Read only for members; no API role can write
to it.

### 27–29. Research files (migration 0015)

| Table | Content |
| ----- | ------- |
| `research_files` | Registry of the private copies: kind, bucket and path (set by the database), SHA-256, size, MIME type, source, version, replaced file, reference image, mapper, counts, upload, validation and processing status, uploader, times |
| `research_file_recordings` | The recordings whose data a file holds; stated at the reservation and never changed |
| `research_enrichments` | A stored enrichment export: group identifier, the hashes it is computed from, the hashes of the stored files, version and replaced export |

No original file, folder, recording or enrichment name is stored.

### 30. `research_acquisitions` (migration 0016)

One row per pull from Pupil Cloud: source, recording or enrichment identifier, hash and size
of the archive, counts, outcome and reason code, member and time. Append only.

### 31. `scene_videos` (migration 0018)

One row per private copy of a scene video: recording, object path set by the database, size and
CRC-32, state (`reserved`, `stored`, `failed`, `missing`), member and times. One active copy per
recording. Readable by administrators and researchers only.

### 32–33. Book packages (migration 0019)

| Table | Contents |
| ----- | -------- |
| `book_packages` | One row per uploaded image set of an edition: version, source, checksum of the ordered content, the reference image revisions, number of kept archives, state, member and times. One active row per edition and checksum |
| `book_package_parts` | Manifest of the original archives: archive and part number, size and SHA-256 of the part and of the whole archive, object path set by the database, state |

Readable by administrators and researchers only. The images themselves are rows of
`research_files`. No file or folder name is kept.

### 34. Spread decisions (migration 0020)

`spread_decisions`: one row per revision of a member's decision about one spread of one shared-reading condition:
edition, position, revision, decision, reason code, member and time. Readable by every active member, written by
administrators and researchers, never updated or deleted.

### 35. Edition structures (migration 0021)

`edition_structures`: one row per revision of the research structure of an edition. `entries` lists every sequence
position once with its role, research number and whether it belongs to the expected coverage. Readable by every
active member, written by administrators only, never updated or deleted. `reference_images` is not changed by it.

### 36. Integrity decisions (migration 0021)

`integrity_decisions`: one row per revision of a member's decision about one finding: type, SHA-256 of the finding's
identity and of its evidence, resolution, reason code, member and time, with optional references to the condition,
recording and run. No measurement and no free text. Readable by every active member, written by administrators and
researchers, never updated or deleted.

### 37–39. Enrichment collection (migration 0022)

`enrichment_batches` (who started a collection, when, how many enrichments were listed, cancellation),
`enrichment_batch_items` (one enrichment in one batch: status, lease, attempts, archive and export hashes, parser
version, result or reason code, decision) and `enrichment_reference_approvals` (append-only: which library image an
export image with exactly this SHA-256 shows). Readable and writable by administrators and researchers only. They hold
no enrichment name, file name, participant code or measurement.

## Cross-study integrity

Every study-owned table has `study_id`, and every relationship between such
tables is a **composite foreign key that includes `study_id`**. A record can
therefore never reference a record of another study, whoever writes it –
including the SQL Editor and server-side code.

| From | To | Key |
| ---- | -- | --- |
| `sessions` | `participants` | `(study_id, participant_id, participant_role = 'child')` |
| `sessions` | `study_members` | `(study_id, researcher_member_id)` |
| `experimental_conditions` | `sessions` | `(study_id, session_id)` |
| `experimental_conditions` | `stories` | `(study_id, story_id)` |
| `recordings` | `sessions` | `(study_id, session_id)` |
| `recordings` | `experimental_conditions` | `(study_id, session_id, condition_id)` |
| `questionnaires` | `participants` | `(study_id, participant_id, participant_role = 'child')` |
| `questionnaires` | `sessions` | `(study_id, session_id, participant_id)` |
| `tasks` | `study_members`, `participants`, `recordings` | `(study_id, …)` |
| `page_turn_codings` | `experimental_conditions`, `recordings`, `study_members` | `(study_id, …)` |

In addition, structural columns cannot be changed after insert (`study_id` on
every table; `participant_id` on sessions and questionnaires; `session_id` and
`condition_type` on conditions; `session_id` on recordings; `user_id` on
memberships; `role` on participants; `condition_id` and `coding_version` on
page-turn codings).

No foreign key cascades on delete, except `profiles` → `auth.users`. A user who
is a member of a study, or whose identifier is stamped on a record, cannot be
deleted from Supabase Auth; suspend the membership instead.

## Authorisation

### Roles

| Capability | viewer | researcher | admin |
| ---------- | :----: | :--------: | :---: |
| Read the records of the study | ✓ | ✓ | ✓ |
| Create and update participants, sessions, recordings, questionnaires, tasks, page-turn codings | – | ✓ | ✓ |
| Update experimental conditions | – | ✓ | ✓ |
| Archive and restore records | – | – | ✓ |
| Maintain the story catalogue, rename or archive the study | – | – | ✓ |
| Add members, change roles, suspend members (never their own) | – | – | ✓ |
| Read the audit log of the study | – | – | ✓ |
| Delete any record physically | – | – | – |
| Create a study, change `data_origin` | – | – | – |

A role belongs to one study. The same user may be a researcher in one study and
a viewer in another.

### How it is enforced

1. **Grants.** `anon` has no privilege on any table. `authenticated` has
   `SELECT`, and `INSERT`/`UPDATE` where the role model needs them. No role has
   `DELETE` or `TRUNCATE` through the API, and nobody has a write privilege on
   `audit_log`.
2. **Row Level Security** is enabled on every table (thirty after 0015). Every policy is
   written for the `authenticated` role, and every policy requires an **active
   membership** of the study that owns the row. Update policies carry both
   `USING` and `WITH CHECK`; insert policies carry `WITH CHECK`. There is no
   `DELETE` policy.
3. **Membership helpers** (`private.readable_study_ids()`,
   `writable_study_ids()`, `admin_study_ids()`, `is_study_admin(uuid)`) read
   `study_members` with the rights of their owner. The policies on
   `study_members` call these helpers instead of querying the table themselves,
   which is what prevents recursive policy evaluation. The helpers are
   `SECURITY DEFINER`, live in the non-exposed `private` schema, have
   `search_path = ''`, reference every object by its full name, and are
   executable by `authenticated` only. They return identifiers of studies the
   caller already belongs to. Policies call them as
   `study_id = any ((select private.readable_study_ids())::uuid[])`, so the
   helper is evaluated once per statement.
4. **Guard triggers** cover rules that a policy cannot express, because a policy
   cannot compare old and new values:
   - `guard_archive` – only an administrator archives or restores; the archive
     time and actor are set by the server.
   - `guard_study_member` – repeats "administrators only, never your own
     membership" as a second line behind the policies.
   - `guard_study` – `data_origin` cannot be changed through the API.
5. **Self-modification.** The membership policies exclude the caller's own row
   (`user_id <> auth.uid()`). Since an administrator cannot demote themselves,
   a study that has an administrator always keeps at least one.
6. **Anonymous sign-in.** A user created through Supabase anonymous sign-in
   carries the `authenticated` role. The helpers exclude a JWT with
   `is_anonymous = true`, so such a user has no access even if a membership row
   exists.
7. **Archived study.** `writable_study_ids()` excludes archived studies, which
   makes an archived study read-only.

Role checks in the frontend only decide what the interface offers. They are not
part of the security model. Since Phase 8 the interface offers editing to
researchers and administrators and archiving to administrators only; viewers and
members of an archived study read only. It re-reads the membership before each
load and each save to notice a suspension or a role change (see
[`authentication.md`](authentication.md)).

### The `service_role`

The server-side role bypasses Row Level Security by design and must never reach
a browser. No server-side component exists yet. Its table privileges are set
explicitly all the same: read and write without `DELETE` and `TRUNCATE`, and
read-only on the audit log. Physical deletion is possible only for the database
owner in the SQL Editor.

## Audit log

`audit_log` records, for every insert, update, archive, restore and delete on
the nine audited tables (`studies`, `study_members`, `stories`, `participants`,
`sessions`, `experimental_conditions`, `recordings`, `questionnaires`, `tasks`):

| Column | Content |
| ------ | ------- |
| `occurred_at` | Timestamp |
| `actor_id` | The authenticated user; `NULL` for a change from the SQL Editor |
| `actor_db_role` | Database role, e.g. `authenticated`, `postgres` |
| `action` | `insert`, `update`, `archive`, `restore`, `delete` |
| `entity_type`, `record_id` | Table name and record identifier |
| `study_id`, `record_version` | Study and the version after the change |
| `changed_columns` | **Names** of the changed columns – no values |
| `details` | Only for memberships: the role and status before and after |

Research values are not copied into the log. The one exception is the role and
status of a membership, which a review of access rights needs.

Protection:

- Entries are written by a `SECURITY DEFINER` trigger; no client role has
  `INSERT`, `UPDATE` or `DELETE` on the table.
- Triggers reject `UPDATE`, `DELETE` and `TRUNCATE` for **every** role,
  including the database owner. (The owner could still drop those triggers; that
  is a deliberate administrative act, not something a client can do.)
- Only administrators of a study can read its entries. The recordings
  workspace reads them for one record at a time (at most 50 entries, newest
  first) and shows the action, time, version, the actor's researcher code and
  the names of the changed columns. Other roles are not offered the history,
  and the application sends no request for them.
- The table has no foreign keys, so an entry outlives the record it describes.

## Row stamping and optimistic concurrency

`private.stamp_row()` sets the bookkeeping columns on every insert and update.
Values sent by a client for them are ignored: `created_by`/`updated_by` are the
authenticated user, and `version` starts at 1 and grows by 1 with each update.

A client saves with the version it read:

```sql
update public.participants
set status = 'active'
where id = :id and version = :version_read;
```

When another user saved first, the statement updates no row; the client reloads
the record and reports the conflict. As a second line of defence, an update
whose payload carries a `version` different from the stored one is rejected with
`version_conflict` (SQLSTATE `P0001`).

### Transactional saves (migration 0004)

The application does not issue the statements above itself. It sends every user
action as one call to

```sql
public.save_study_changes(p_study_id uuid, p_operations jsonb) returns void
```

- **`SECURITY INVOKER`, `set search_path = ''`.** The function runs with the
  caller's rights: every insert and update inside it passes the same RLS
  policies, column grants and triggers (row stamping, archive guard, the three
  condition rows of a new session, audit log) as a direct request. It grants
  nothing the caller does not already hold.
- **Exposed on purpose.** It is the only function in `public`, because the Data
  API can call functions only in exposed schemas. `EXECUTE` is revoked from
  everyone and granted to `authenticated` only. `scripts/supabase-setup.test.mjs`
  fails if another function appears outside `private`, or if this one loses
  `SECURITY INVOKER`, its empty `search_path` or its grants.
- **Role from the database.** The function first requires the study to be in
  `private.writable_study_ids()`; nothing in the request names a role.
- **Operations.** An array of 1–2,000 objects `{entity, kind, id, version,
  values}`. `entity` is one of `participant`, `session`, `condition`,
  `recording`, `questionnaire`, `task`; `kind` is `create`, `update`, `archive`
  (recordings) or `initialize` (the condition rows of a session created in the
  same call). Values are read with `jsonb_populate_record` into explicit column
  lists; there is no dynamic SQL. The client chooses the `uuid` of a new record,
  so later operations in the same call can refer to it.
- **Versions.** Every update and archive names the version it was based on. A
  different stored version raises `RLC01` with the entity and id in `DETAIL`; a
  record that is not in the study, or not visible, raises `RLN01`. Either rolls
  back the whole call.
- **Errors** the client classifies: `22023` malformed change set, `42501` no
  write access, `23505` duplicate (for example an existing participant code),
  `23503`/`23514`/`22P02`/`22007` constraint or type errors. The client never
  shows the server's message.
- **No delete, no bulk replace.** The function offers no delete operation and no
  way to replace or empty a study.

## Indexes

Beyond primary keys and unique constraints: the membership lookup used by every
policy (`study_members (user_id, study_id, role) where status = 'active'`), the
referencing side of each foreign key, and the list and filter queries of the
application – participants by study and family, sessions by date and status,
recordings by session, condition, processing status and Pupil Cloud identifier,
questionnaires by child and status, open tasks by due date, and the audit log by
study and by record. `participants_normalized_code_idx` supports the search for
codes that differ only by leading zeros or letter case; such codes are reported
by the application and are **not** rejected by the database.

## Unique Pupil Cloud identifiers (migration 0006)

```sql
create unique index recordings_pupil_cloud_recording_unique
  on public.recordings (study_id, lower(pupil_cloud_recording_id))
  where pupil_cloud_recording_id is not null and archived_at is null;
```

- **Scope:** one study. Pupil Cloud recording identifiers are UUIDs, unique
  across Pupil Cloud, so the workspace is not part of the key; the same
  identifier in two studies is allowed.
- **Letter case:** compared in lower case, because a UUID written in capitals is
  the same recording. The application's synchronisation preview compares the
  same way (`cloudIdKey`).
- **NULL** identifiers are not restricted. **Archived** references do not count;
  restoring one whose identifier is in use is refused (`23505`).
- **Failure:** a violating insert, update or `save_study_changes` call fails
  with `23505`, which the application reports as `duplicate` and saves nothing.
- **Existing data is never changed.** Creating the index fails atomically if
  duplicates exist. Run the read-only preflight
  (`supabase/preflight/0006_duplicate_pupil_recording_ids.sql`) first; resolving
  a duplicate is a research decision (correct or clear the identifier of the
  wrong reference), never an automatic delete or merge.
- Tests: `rls-tests.sql` (921–927 and 1033–1034) and step 7 of
  `scripts/test-database.sh`, which plants duplicates in a scratch database,
  checks the preflight output, and confirms that 0006 then fails and changes
  nothing.

## Recording start and classification (migration 0007)

- `recordings.recorded_at timestamptz` – the original start time from Pupil
  Cloud, `NULL` when not known. Written when a reference is created; an update
  through `save_study_changes` never changes it. Local experiment dates are
  derived from it in `Asia/Jerusalem` by the application and the Edge Function;
  the database stores the instant only.
- `save_study_changes` (same signature, same security model as 0004): a
  recording `create` also writes `recorded_at`; a recording `update` also writes
  `condition_id` and **must** state it (`NULL` is a valid answer); an update
  without the key raises `22023`, so a client cannot clear a classification by
  omission. The composite foreign key `(study_id, session_id, condition_id)`
  keeps the condition in the recording's own session (`23503` otherwise).
- No table, policy or grant is added, and no existing row is changed.
- **Deployment order:** run 0007 before publishing a Phase 10A frontend, which
  selects `recorded_at`.
- Tests: `rls-tests.sql` 1100–1112.

## Page-turn coding (migration 0008)

- **One table, `page_turn_codings`.** One row per coding of the
  fictional-script condition; a second coder adds a second row. It stores the
  raw observation only: no `not_reviewed` value (a condition without an active
  coding is not reviewed), no `hebrew_consistent` column (derived by the
  application from the coding version), no eligibility, score or free text.
- **Checks:** the five directions and three open-at-middle values; a time is
  not negative, requires a recording and is absent for `no_turn`; the coding
  version is 1–20 letters, digits, `.`, `_` or `-`.
- **Guard trigger** (`private.guard_page_turn_coding`, `SECURITY INVOKER`,
  `search_path = ''`): the condition must be of type `fictional_script` and the
  recording, when given, in the same session. Otherwise `23514`. Composite
  foreign keys keep the condition, recording and coder in the same study.
- **Protected columns:** `id`, `study_id`, `condition_id` and `coding_version`
  cannot change after insert (`42501`). Archiving and restoring use the
  existing archive guard: administrators only.
- **Access:** RLS enabled in the same migration; policies for `authenticated`
  through the `private` helpers (read: members; insert and update: researchers
  and administrators). `SELECT`, `INSERT`, `UPDATE` only; no `DELETE`,
  `TRUNCATE` or privilege for `anon`. Every change is written to `audit_log`
  as column names.
- **`save_study_changes`** gains the entity `page_turn_coding`: `create` writes
  every column above; `update` writes all but the condition and the coding
  version, and **must** state `archived` (`22023` otherwise), as participant
  updates do. The function stays `SECURITY INVOKER` with the same grants.
- **Deployment:** the project owner reported running 0008 on the Supabase
  project on 19 December 2026. A configured Phase 11 frontend reads
  `page_turn_codings` and needs it.
- Tests: `rls-tests.sql` 1200–1223.

## Classification review (migration 0009)

- **Three columns on `recordings`:** `classification_status` (`not null`,
  default `pending`), `observed_story_id` and `observed_printed_language` – what
  a reviewer saw in the scene video, kept even where it differs from the
  condition (the application reports the difference as a protocol deviation).
- **Constraints:** the four status values; the three printed languages; a
  composite foreign key to a story of the same study;
  `recordings_classification_consistent` – `verified` requires a condition and
  a printed language, and a story exactly when the language is not
  `fictional_script`; `pending` has no observation (a condition set in 10A may
  stay); `test_clip` and `cannot_determine` have no condition and no
  observation. Every existing row satisfies them, so there is no preflight
  query. A partial index covers `(study_id, observed_story_id)`.
- **`save_study_changes`** (same signature, `SECURITY INVOKER`, same grants): a
  recording `create` writes the three columns, `pending` when the status is
  absent, so the deployed `pupil-sync-recordings` needs no change. A recording
  `update` writes all three only when it states `classification_status`;
  otherwise it keeps them. The condition rule of 0007 is unchanged. Errors:
  `23514` for an inconsistent classification, `23503` for a story of another
  study.
- No table, policy or grant is added, and no existing value is rewritten.
- **Deployment:** the project owner reported running 0009 on the Supabase
  project (reported on 20 December 2026). A configured Phase 10B.1 frontend
  reads the new columns and needs it
  ([`supabase-setup.md`](supabase-setup.md), section 16).
- Tests: `rls-tests.sql` 1300–1318.

## H3 observations and decisions (migration 0010)

- **Preflight.** `supabase/preflight/0010_page_turn_coding_versions.sql` (one
  read-only `select`) lists codings whose version is not 1. Such a row has no
  start or assistance value and would block the new check constraint. Expected:
  no rows. A listed row is a decision for the team, never deleted or rewritten.
- **Coding version 2 on `page_turn_codings`.** Three nullable columns:
  `start_captured` (`yes`, `no`, `unknown`), `assistance` (`independent`,
  `assisted`, `unknown`) and `reviewed_at`. The check
  `page_turn_codings_observation_complete` requires, from version 2, a start
  value, an assistance value and a physical direction (not `assisted`).
  Version 1 rows keep `NULL`.
- **Review guard** (`private.guard_page_turn_review`, `SECURITY INVOKER`,
  `search_path = ''`, trigger `page_turn_codings_25_review`): sets
  `reviewed_at = now()` on insert and whenever an observed column changes, and
  keeps it otherwise (an archive change alone keeps it). For an API request on a
  version 2 row, the coder must be the caller's own active membership and may
  not change on update (`42501`): an observation is recorded and corrected only
  by its reviewer. Version 1 rows are not affected.
- **`h3_decisions`.** `participant_id` with a fixed `participant_role = 'child'`
  in a composite foreign key, so a decision can only concern a child;
  composite foreign keys to the coding and to the deciding member in the same
  study; checks for the outcome, the nine reason codes and their consistency
  (`approved` names a coding; `excluded` names none and has a reason). A partial
  unique index allows **one active decision per child** (`23505` otherwise). No
  free text, score or derived value.
- **Decision guard** (`private.guard_h3_decision`, `SECURITY INVOKER`,
  trigger `h3_decisions_20_guard`): when the outcome, coding, reason or decider
  changes, it sets `decided_at = now()`, requires the approved coding to be an
  active observation of the fictional-script condition of the same child
  (`23514`), and requires the decider to be the caller's own active membership
  (`42501`). An archive change alone keeps both, so an administrator can archive
  another member's decision.
- **Protected columns and archiving:** `id`, `study_id`, `participant_id` and
  `participant_role` cannot change. Archiving and restoring use the existing
  archive guard: administrators only.
- **Access:** RLS enabled in the same migration; policies for `authenticated`
  through the `private` helpers (read: members; insert and update: researchers
  and administrators). `SELECT`, `INSERT`, `UPDATE` only; no `DELETE`,
  `TRUNCATE` or privilege for `anon`. Every change is written to `audit_log` as
  column names.
- **`save_study_changes`** (same signature, `SECURITY INVOKER`, same grants):
  a coding `create` writes `start_captured` and `assistance`; an `update`
  writes them only when it states them, so an earlier build keeps them.
  `reviewed_at` and `decided_at` are never taken from the request. The new
  entity `h3_decision`: `create` writes the child, outcome, coding, reason and
  decider; `update` writes all but the child and **must** state `archived`
  (`22023` otherwise).
- **Not stored:** `not_reviewed`, `first_turn`, `hebrew_consistent` and H3
  eligibility, which the application derives.
- **Deployment:** the project owner reported running 0010 on the Supabase
  project after 0009 (reported on 20 December 2026). A configured Phase 10C
  frontend reads the new columns and table and needs it
  ([`supabase-setup.md`](supabase-setup.md), section 17).
- Tests: `rls-tests.sql` 1400–1432.

## Stimulus library and spread timeline (migration 0011)

- **No preflight.** The migration adds tables, two trigger functions and three
  entity branches of `save_study_changes`; no existing table or row changes.
- **`stimulus_editions`.** A composite foreign key to `stories` in the same
  study; checks for the printed language, a story for every language except
  `fictional_script`, and the edition code pattern
  (`^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$`). A unique index on
  `(study_id, story_id, printed_language, lower(edition_code))`
  `nulls not distinct`, archived editions included, so that a code always
  names the same edition (`23505` otherwise). `story_id`, `printed_language`
  and `edition_code` cannot change; only the archive state does
  (administrators only).
- **`reference_images`.** Metadata and the SHA-256 only. Checks for the
  sequence (1–999), the kind, the hash (64 lowercase hexadecimal characters),
  the size (1–16,384 pixels per side, at most 60 million pixels, at most
  50 MiB) and the page label (1–24 characters, trimmed, no control
  characters). `(study_id, edition_id, sequence_position, revision)` is
  unique. `SELECT` and `INSERT` only: no `UPDATE` privilege or policy, and the
  guard (`private.guard_reference_image`, `SECURITY INVOKER`,
  `search_path = ''`) refuses any update (`42501`), a revision that is not the
  next one of its position, a kind other than the position's, and a new image
  on an archived edition (`23514`).
- **`spread_segments`.** Composite foreign keys to the recording, the image
  revision and the reviewing member in the same study; `start_ms >= 0`,
  `end_ms > start_ms`, `end_ms` at most 24 hours, `timebase = 'scene_video_ms'`.
  The guard (`private.guard_spread_segment`, `SECURITY INVOKER`) sets
  `reviewed_at = now()` on insert and whenever the image, the times or the
  reviewer change, keeps it on an archive change alone, refuses a new marking
  or correction on an image of an archived edition (`23514`), and for an API
  request requires the reviewer to be the caller's own active membership
  (`42501`). So a correction makes the corrector the reviewer, and an
  administrator can archive another member's segment. `id`, `study_id`,
  `recording_id` and `timebase` cannot change.
- **Access:** RLS enabled in the same migration; policies for `authenticated`
  through the `private` helpers (read: members; insert and update:
  researchers and administrators). No `DELETE`, `TRUNCATE` or privilege for
  `anon`. Archiving and restoring use the existing archive guard
  (administrators only). Every change is written to `audit_log` as column
  names.
- **`save_study_changes`** (same signature, `SECURITY INVOKER`, same grants):
  `stimulus_edition` `create` writes the story, language and code, `update`
  writes only the archive state and must state `archived`;
  `reference_image` has `create` only; `spread_segment` `create` writes the
  recording, image, times and reviewer, `update` writes the image, times,
  reviewer and archive state and must state `archived` (`22023` otherwise).
  `reviewed_at` and `timebase` are never taken from the request.
- **Not stored:** the images, file names and paths, visit numbers, gaps,
  findings (overlap, a time past the recording, a superseded revision, an
  edition of another book, a skipped spread) and any gaze or fixation value.
  The scene-video timebase is not joined to the eye tracker's: that requires
  a verified mapping, which does not exist.
- **Deployment:** the project owner reported running 0011 on the Supabase
  project (reported on 20 December 2026). A configured Phase 12 frontend reads
  the three tables and needs it ([`supabase-setup.md`](supabase-setup.md),
  section 18).
- Tests: `rls-tests.sql` 1500–1538.

## Persistent analysis and controlled exports (migration 0012)

- **No preflight.** The migration adds one column to `studies`, eight tables,
  five trigger functions, and redefines `private.guard_study` and
  `save_study_changes`; no existing row is rewritten.
- **Nothing that identifies a file or a person beyond codes.** No file name,
  path, URL, column header, AOI label text, media, fixation row, timestamp or
  free text. Headers and label values are SHA-256 hashes, so the same files
  are recognised when selected again. Test 1600 checks the columns of the
  eight tables.
- **`analysis_runs`.** Code (`^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$`, unique per
  study ignoring letter case), units, `fixation_columns` and `metrics_columns`
  (`jsonb`: known field names only, each a 64-character hash),
  `cdi_scoring_verified`, `decided_by_member_id`, `decided_at` (set by the
  database), archive state (administrators only). An archived run neither
  changes nor receives a new record (`23514`).
- **`analysis_source_files`** (insert only): hash, kind (seven kinds), size,
  row count, folder hash; unique per run and hash.
- **`analysis_label_assignments`**: kind (generic AOI label, generic mapping
  value, native AOI label), label hash, assignment from the vocabulary of the
  kind or `NULL` (cleared); unique per run, kind and hash.
- **`analysis_reference_confirmations`**: folder hash, reference image
  revision or `NULL` (cleared), basis (`hash_match`, `manual`), hash of the
  image in the export; unique per run and folder.
- **`analysis_aoi_versions`** (insert only): a reference image revision and a
  code, unique per image ignoring letter case.
- **`analysis_section_reviews`**: section and logical hashes, origin, folder,
  recording, session, condition, printed language, decision (`approved`,
  `rejected` with a reason code from a fixed list, `withdrawn` without one),
  reference image and AOI version (required for an approval), file and label
  hashes, three fingerprints (context, configuration, data), row and
  quarantine counts, ms and count for each of the seven gaze categories (not
  negative), flag and quarantine codes. Unique per run and section; a partial
  unique index allows **one approval per logical section and run**
  (`23505`). The run, section, recording and origin do not change. The guard
  (`private.guard_analysis_section_review`, `SECURITY INVOKER`) refuses an
  approval that no longer matches the recording's classification (the
  recording, not archived, in the same session and condition, and the
  condition's printed language), an AOI version of another image and source
  files not registered in the run (`23514`).
- **`analysis_session_choices`**: a child and a session of the same child
  (composite foreign key `(study_id, session_id, participant_id)`), or `NULL`
  (cleared); unique per run and child.
- **`analysis_exports`** (insert only): run, analysis state hash, the
  specification version, 1–9 file names from a fixed list with their hashes
  and row counts, up to 100 warning codes (`[a-z0-9_]{1,64}`) with counts,
  child and per-hypothesis counts, the exporter and `exported_at` (set by the
  database). The guard (`private.guard_analysis_export`) refuses, for an API
  request, a non-administrator, a study whose switch is off or archived, an
  exporter other than the caller's own active membership (`42501`), and an
  archived run (`23514`).
- **The export switch.** `studies.analysis_exports_enabled` is `false` by
  default; `private.guard_study` refuses any change of it (and of
  `data_origin`) by `authenticated` or `anon` (`42501`). The team sets it by
  hand in the SQL Editor; no code changes it.
- **Shared rules.** For every analysis record written through the API the
  decider is the caller's own active membership (`private.guard_analysis_record`,
  `42501`) and the time comes from the database. RLS enabled in the same
  migration; policies for `authenticated` through the `private` helpers
  (read: members; insert and update: researchers and administrators; export:
  administrators). `SELECT`/`INSERT`/`UPDATE` (insert-only tables:
  `SELECT`/`INSERT`); no `DELETE`, `TRUNCATE` or privilege for `anon`. Every
  change is written to `audit_log` as column names.
- **`save_study_changes`** (same signature, `SECURITY INVOKER`, same grants)
  accepts the eight entities. Source files, AOI versions and exports have
  `create` only; a run update states its archive state.
- **Deployment:** the project owner reported running 0012 on the Supabase
  project (reported on 20 December 2026). A configured Phase 14 frontend reads
  the eight tables and the new column and cannot load the study before 0012
  has run
  ([`supabase-setup.md`](supabase-setup.md), section 19).
- Tests: `rls-tests.sql` 1600–1644.

## AOI geometry (migration 0013)

- **No preflight.** The migration adds one table and two trigger functions
  and redefines `save_study_changes`; no existing row is rewritten.
- **Binding to the image.** `(study_id, reference_image_id)` references
  `reference_images`; the stored hash, width and height must equal the
  revision's (`23514`). A version based on another version names one of the
  same image (`23514`).
- **Geometry structure** (validated by `private.guard_aoi_set`,
  `SECURITY INVOKER`): at most 300 regions; identifiers `R1`–`R9999`, unique;
  categories `print`, `illustration`, `other_print`, `other_page`, `ignore`
  (never `off_book` or `mapping_missing`); shapes `rectangle` (two corners,
  top-left then bottom-right, with area) and `polygon` (3–500 vertices);
  integer vertices inside `[0, width] × [0, height]`; the normalised points
  equal `round(value / size, 9)`; only the known keys; resolutions name two
  distinct regions of the version, ordered, with one of them as the winner.
  Whether a polygon is simple, whether resolved regions really overlap,
  cycles between resolutions and the canonical hash are checked by the
  application before every save and again on every read
  (`services/aoiGeometry.ts`).
- **Transitions.** A new version is an active draft numbered after the
  highest number of the image (`23514`). Allowed: draft → draft (edit),
  draft → reviewed, reviewed → draft, reviewed → approved; a changed geometry
  is always a draft. An approved version changes only to `superseded`, in the
  same transaction as the approval of a newer version of the same image –
  checked at commit by a deferred constraint trigger
  (`private.check_aoi_set_succession`). The geometry of an approved or
  superseded version never changes; an approved or superseded version is never
  archived; an archived version never changes (`42501`). At most one approved
  and one open (draft or reviewed, not archived) version per image, and unique
  version numbers (partial unique indexes, `23505`).
- **Authors and times.** For an API request the creator, editor, reviewer
  and approver are the caller's own active membership (`42501`); the editor
  changes only with the geometry; every time (`edited_at`, `reviewed_at`,
  `approved_at`, `superseded_at`) is set by the database. Approval keeps the
  review. There is no rule that the reviewer or approver differs from the
  editor (open question).
- **Access.** RLS enabled in the same migration; policies for
  `authenticated` through the `private` helpers (read: members; insert and
  update: researchers and administrators); archiving by administrators only
  (`private.guard_archive`). `SELECT`/`INSERT`/`UPDATE`; no `DELETE`,
  `TRUNCATE` or privilege for `anon`. Every change is written to `audit_log`
  as column names.
- **`save_study_changes`** (same signature, `SECURITY INVOKER`, same grants)
  accepts the entity `aoi_set` (create and update with the expected version;
  a stale version is `RLC01`).
- **Deployment:** the project owner reported running 0013 on the Supabase
  project on 20 December 2026; the results of the verification query and of
  the tests there were not reported. A configured Phase 16 frontend reads
  `aoi_sets` and cannot load the study before 0013 has run
  ([`supabase-setup.md`](supabase-setup.md), section 20).
- Tests: `rls-tests.sql` 1700–1743.

## Measurement source and coordinate verification (migration 0014)

- **No preflight.** Existing runs and section decisions receive `pupil_aoi`;
  the default is then dropped, so a new run or decision without a source fails
  (`23502`). A frontend older than Phase 18B therefore keeps reading, and
  cannot create runs or save section decisions once 0014 has run.
- **The source is fixed.** `measurement_source` is a protected column of a run
  (`42501` on change); a section decision must carry the source of its run.
- **A verification** belongs to a `local_aoi` run that is not archived and
  needs an active reference confirmation of the same folder and image. The
  library hash and dimensions must equal the revision; `dimension_basis` is
  `content` only for identical hashes. It carries all five check codes and
  `match` in two opposite quadrants: points on one side cannot rule out a
  mirrored axis. A mismatch is never stored. At most one active verification
  per run and folder (`23505`); it is never edited, only withdrawn. The member
  is the caller and the times come from the database.
- **A local approval** names the approved `aoi_sets` version of its reference
  image with the same number, geometry hash and image hash, the active
  matching verification and the classification algorithm, and holds the totals
  of `ignore` and `outside_all_aois` (`23514` otherwise). A `pupil_aoi`
  decision carries none of these columns.
- **History.** Every replaced or withdrawn decision is kept in
  `analysis_section_review_history` by a trigger; the table is append only.
- **Not stored:** fixation rows, coordinates, images, file names, paths or free
  text.
- **Deployment:** the project owner reported on 23 December 2026 that 0014 was
  applied and verified on the Supabase project; the individual results of the
  verification queries and of the tests there were not reported
  ([`phase-18b-deployment.md`](phase-18b-deployment.md)). A configured Phase 18B frontend cannot load the study before 0014 has run.
- Tests: `rls-tests.sql` 1800–1852.

## Research file storage (migration 0015)

Full description: [`research-file-storage.md`](research-file-storage.md).

- **Buckets** `study-stimuli`, `study-enrichments` and `study-eye-tracking` are
  private, with a 50,000,000-byte limit and a list of MIME types each. The path is
  `<study id>/<file id>`.
- **`storage.objects` policies** (`reading_lab_research_objects_select`,
  `_insert`) look the object up in `research_files`. There is no update or delete
  policy: no API role overwrites or deletes an object.
- **Confirmation** (`reserved` → `stored`) checks that the object exists
  (`RLF01`) with the registered size (`RLF02`). The hash is checked by the
  application on download, not by the database.
- **Reading:** administrators and researchers read everything, also in an archived
  study; viewers read rows and objects of book reference images only.
- **Switches** `stimulus_storage_enabled`, `enrichment_storage_enabled` and
  `eye_tracking_storage_enabled` are off by default and refused through the API
  (`private.guard_study`).
- One active copy per study, kind and hash; a copy found `invalid` does not block
  storing the content again. A file or export is replaced by one other at most.
- **Deployment:** the project owner reported running 0015 on the Supabase
  project on 23 December 2026; the results of the verification queries and of
  the tests there were not reported. The local tests use a
  stand-in for the `storage` schema (`supabase/tests/local/supabase-shim.sql`);
  the behaviour of the live policies is checked by hand
  (`acceptance-phase18c.md`).

## Research data acquisition (migration 0016)

- **File kinds** `raw_events`, `raw_blinks`, `raw_saccades` and `scene_timestamps` join the
  constraints and guards of 0015. No bucket, policy or switch of Storage changes.
- **`research_acquisitions`** is insert-only for administrators and researchers of an open
  study, on their own behalf; viewers do not read it. Constraints keep source, counts and
  outcome consistent. There is no update or delete privilege.
- The counts are reported by the application. What was stored is proven by
  `research_files`, not by this table.
- **Deployment:** the project owner reported running 0016 on the Supabase project (reported on
  25 December 2026); the results of the verification query and of the tests there were not
  reported (`phase-18d-deployment.md`). No preflight
  query: every value that was valid before stays valid.

## Observation-level export files (migration 0017)

`analysis_exports_files_valid` accepts nine further file names and up to 14 files. A record with
an `Exploratory_*` or `Quality_Control_*` file can not also hold a primary file (`H1_…`, `H2_…`,
`H3_…`, `Daniel_Test_Master.csv`, `Exclusions.csv`, `Data_Dictionary.csv`,
`Recording_Metrics.csv`, `Spread_Metrics.csv`, `Fixations.csv`, `AOI_Metrics.csv`). Who may
record an export, the switch and the append-only rule are those of 0012. Fixation rows are not
stored in PostgreSQL. Tests 2100–2117.

- **Deployment:** the project owner reported running 0017 on the Supabase project (reported on
  25 December 2026); the results of the verification query and of the tests there were not
  reported (`phase-18e-deployment.md`). No preflight
  query. A frontend older than 18E can not read a study once a new name was recorded.

## Private copies of scene videos (migration 0018)

`studies.video_storage_enabled` (off, SQL Editor only), the private bucket `study-recordings`, the
table `scene_videos` and the `scene_video` entity of `save_study_changes`. Storage policies allow
`select` of a stored, active copy and `insert` for the member who reserved it, only while the switch
is on; there is no update or delete. A withdrawn child blocks a new copy (`RLV01`). The size of the
object is checked when a copy is confirmed. Tests from 2200. Design: `scene-video-storage.md`.

- **Deployment:** not run on the Supabase project (`phase-18f-deployment.md`). No preflight query. A
  frontend of 18F loads the study without it.

## Persistent book library (migration 0019)

- **Bucket** `study-book-packages`: private, 20 MB per object, `application/octet-stream`. The
  existing switch `studies.stimulus_storage_enabled` applies.
- **Storage policies:** `select` of a stored part of an active package for administrators and
  researchers; `insert` for a registered part that has not arrived, while the switch is on and
  the study is open. No update or delete.
- **A package is one revision of every position of its edition** (`23514` otherwise); its state
  becomes `complete` only when every image has a valid stored file and every archive has all
  its parts with the stated total size (`RLB01` otherwise). The database checks sizes, not
  hashes; the application checks hashes on every download.
- **Concurrency:** a unique index on the active package of an edition and checksum. The second
  researcher gets `23505` and continues the first one's package.
- Package and parts are created by one `book_package` operation; the member comes from the
  session, never from the request. Archiving is for administrators.
- **Deployment:** reported as run on the Supabase project on 26 December 2026; verification results not
  reported (`phase-19a-deployment.md`). No preflight query.
  A frontend of 19A loads the study without it. Tests 2300–2353.

## Spread decisions and operational exports (migration 0020)

- **Guard:** the position must be a spread of the edition and the condition a shared-reading condition (`23514`); the
  revision must follow the last one, otherwise `23505` – the second of two researchers overwrites nothing; a
  withdrawal needs a decision to withdraw; the member is the signed-in one and the time comes from the database.
- **Append-only:** `select` and `insert` grants only, and the guard refuses an update.
- **Exports:** the four operational files are recorded only with `Analysis_Manifest.json`, never with a research or
  exploratory file. The switch `analysis_exports_enabled` applies as before.
- No existing row, policy or switch changes. No preflight query. Tests 2400–2429.
- **Deployment:** reported as run on the Supabase project on 28 December 2026; verification results not
  reported (`phase-21a-deployment.md`). A frontend of 21A loads the study without it.

## Edition structures and integrity decisions (migration 0021)

- **Structure guard:** administrators only (`42501`); every position of the edition exactly once; a research number is
  1 to 999, unique within the edition and allowed for a story spread only; a story spread is an image of kind
  `spread`; an expected spread has a number (`23514`).
- **Decision guard:** the reason must fit the resolution and the finding type; a withdrawal needs a decision.
- Both: the revision follows the last one, otherwise `23505` – the second of two writers overwrites nothing; the member
  is the signed-in one; the time comes from the database; the guard refuses every update.
- The database does **not** check that an export has no open conflict: the block is in the interface.
- No existing row, policy or switch changes. No preflight query. Tests 2500–2554.
- **Deployment:** not reported as run (`phase-21b-deployment.md`). A frontend of 21B loads the study without it.

## Enrichment collection (migration 0022)

- **Item guard:** an item is claimed for ten minutes; another member is refused (`RLC01`) until the lease ends. Allowed
  transitions: queued → running or cancelled; running → any; failed → queued; needs review → queued or cancelled;
  imported and cancelled are final. An enrichment is open in one batch at a time. `imported` requires an active
  stored export of the study with the same content hash. Attempts, member and times are set by the database.
- **Batch guard:** only cancellation changes a batch; it closes the open items and cannot be undone.
- **Approval guard:** the export image must be stored in the study with the same dimensions; the revision follows the
  last one, otherwise `23505`; the basis (`content` or `visual`) is computed by the database.
- No existing row, policy or switch changes. No preflight query. Tests 2600–2657.
- **Deployment:** not reported as run (`phase-22a-deployment.md`). A frontend of 22A loads the study without it.

## Mapping to the TypeScript model

<a id="mapping-to-the-application-model"></a>

The read path is implemented in `src/repositories/supabaseRows.ts`
(`mapStudyRows`), the write path in `src/repositories/supabaseWrites.ts`
(`buildRpcChangeSet`). Columns are selected explicitly, never with `*`.

| TypeScript (`src/models/`) | Database |
| -------------------------- | -------- |
| `ChildParticipant.code` | `participants.participant_code` |
| `dyadId`, `familyId` | `dyad_code`, `family_code` |
| `archivedOn` (date) | `archived_at` (timestamp) + `archived_by` |
| `languageExposure[]` | `language_exposure` (`jsonb`) |
| `Session.childId`, `sequence` | `participant_id`, `sequence_number` |
| `Session.researcherId` | `researcher_member_id` → `study_members.researcher_code` |
| `ExperimentalCondition.type` | `condition_type` |
| `ExperimentalCondition.storyId` (catalogue key) | `story_id` → `stories.code` |
| `Recording.pupilCloudId` | `pupil_cloud_recording_id` |
| `Recording.recordedAt` | `recorded_at` |
| `Recording.conditionId` (`null` = awaiting classification) | `condition_id` |
| `Recording.classificationStatus`, `observedStoryId` (catalogue key), `observedPrintedLanguage` | `classification_status`, `observed_story_id` → `stories.code`, `observed_printed_language` |
| `Recording.mapping`, `aoiAnnotation` | `mapping_status`, `aoi_status` |
| `Questionnaire.childId`, `type`, `version` | `participant_id`, `questionnaire_type`, `questionnaire_version` |
| `ResearchTask` | `tasks` (+ optional assignee, participant and recording links) |
| `PageTurnCoding.coderId` | `coder_member_id` → `study_members.researcher_code` |
| `PageTurnCoding.firstTurnTimeMs`, `presentedOpenAtMiddle` | `first_turn_time_ms`, `presented_open_at_middle` |
| `PageTurnCoding.startCaptured`, `assistance`, `reviewedAt` | `start_captured`, `assistance`, `reviewed_at` (read only; set by the database) |
| `H3Decision.childId`, `codingId`, `outcome`, `reason` | `participant_id`, `coding_id`, `outcome`, `reason` |
| `H3Decision.decidedBy`, `decidedAt` | `decided_by_member_id` → `study_members.researcher_code`, `decided_at` (set by the database) |
| `StudyDataset.origin` | `studies.data_origin` |
| `StudyAccess.study.analysisExportsEnabled` | `studies.analysis_exports_enabled` (read only) |
| `AnalysisRun`, `AnalysisSourceFile`, `AnalysisLabelAssignment`, `AnalysisReferenceConfirmation`, `AnalysisAoiVersion`, `AnalysisSectionReview`, `AnalysisSessionChoice` | `analysis_runs`, `analysis_source_files`, `analysis_label_assignments`, `analysis_reference_confirmations`, `analysis_aoi_versions`, `analysis_section_reviews`, `analysis_session_choices` |
| `decidedBy`, `decidedAt` of the analysis records | `decided_by_member_id` → `study_members.researcher_code`, `decided_at` (set by the database) |
| `AnalysisSectionReview.totals` (seven categories, ms and count) | `print_ms`, `print_count`, … `unknown_ms`, `unknown_count` |
| `AoiSet.referenceImageId`, `versionNumber`, `status` | `reference_image_id`, `version_number`, `status` |
| `AoiSet.imageSha256`, `imageWidthPx`, `imageHeightPx` | `image_sha256`, `image_width_px`, `image_height_px` |
| `AoiSet.regions`, `resolutions`, `geometrySha256`, `basedOnSetId` | `regions`, `resolutions` (`jsonb`), `geometry_sha256`, `based_on_set_id` |
| `AoiSet.createdBy`, `editedBy`, `reviewedBy`, `approvedBy` | `*_by_member_id` → `study_members.researcher_code` |
| `AoiSet.editedAt`, `reviewedAt`, `approvedAt`, `supersededAt`, `supersededBySetId` | the same columns (set by the database) |
| `AnalysisExportRecord.exportedBy`, `exportedAt` | `exported_by_member_id` → `study_members.researcher_code`, `exported_at` (set by the database) |
| internal `id` of every record | the row's `uuid` |

Rules applied when reading (Phase 7):

- `Session.researcherId` is the member's `researcher_code`; for a member without
  a code, the membership `id`, so the link is not lost.
- `ExperimentalCondition.storyId` is the story's catalogue `code`, not its row id.
  A condition that refers to a story that was not returned fails the load.
- The application model knows archiving for participants, page-turn codings,
  H3 decisions, stimulus editions, spread segments, analysis runs and AOI
  versions. Archived sessions (with
  their conditions, recordings and codings), recordings, questionnaires and
  tasks are not loaded; archived participants, codings, decisions, editions
  and segments are loaded with `archivedOn`. A decision is loaded only for a
  child returned by the database; an image only for an edition returned, and a
  segment only for a recording and an image returned.
- `StimulusEdition.storyId` is the story's catalogue `code`; a reference image
  maps `sequence_position`, `image_kind` and `content_sha256` to `sequence`,
  `kind` and `sha256`; a segment's reviewer is the member's researcher code.
- `numeric` values may arrive as numbers or numeric strings; `null` stays `null`.
- A value outside the known vocabularies makes the load fail with a generic error;
  it is never corrected or dropped.

The existing models already contained the research-specific condition
relationships (three conditions per session, story identity separate from
printed language, recordings linked to conditions), so no model change was
needed before designing the database.

## Tests

`supabase/tests/rls-tests.sql` holds 748 tests in twenty-three groups: installation
checks, anonymous access, authenticated non-members, viewers, researchers,
cross-study access, role escalation, audit log protection, invalid
relationships, data integrity and saving changes through
`save_study_changes` (roles, suspended and anonymous members, cross-study
identifiers, version conflicts, rollback of a failing call, condition
initialisation, archive rules, server-managed columns, the extended quality
flag vocabulary, unique Pupil Cloud identifiers, the recording start time and
manual classification), page-turn coding, the classification review of
recordings, H3 observations and decisions, and the stimulus library and spread
timeline, persistent analysis runs with controlled exports, and versioned
AOI geometry (1700–1743), local measurement, stored research files, data acquisition,
observation exports, scene videos and book packages (1800–2353). Each test runs with the database role and JWT
claims of an API request and is rolled back afterwards; the fixtures are
synthetic and are rolled back at the end.

```bash
# disposable local PostgreSQL 16, superuser connection
PGHOST=127.0.0.1 PGPORT=5432 PGUSER=postgres npm run test:db
```

The script installs the migrations as a non-superuser owner, checks that
`setup.sql` produces an identical schema, runs the tests on both installations,
and exercises the bootstrap script.

**What was executed.** All of the above ran and passed on a local PostgreSQL 16
with a stand-in for the Supabase `auth` schema and API roles. Seven deliberate
weakenings of the security rules (for example a `DELETE` grant, disabled RLS on
one table, a removed guard trigger) each caused the corresponding tests to fail.

**What was not executed.** Nothing was run on a Supabase project, and nothing
was run on PostgreSQL 17, which new Supabase projects appear to use (the local
server was 16.15). The stand-in reproduces the documented behaviour of Supabase
– the definitions of `auth.uid()` and `auth.jwt()`, the API roles, the SQL
Editor role and its membership of them – but it is not Supabase: the tests must
be run once in the SQL Editor of the real project, as the setup guide describes,
before the installation is relied upon.

**Project defaults.** Supabase changed its platform default in 2026: depending
on when and how a project was created, new tables in `public` are or are not
granted to the API roles automatically, and some privileges (`TRUNCATE`,
`REFERENCES`, `TRIGGER`) remain granted either way. The migrations therefore do
not rely on any default: they revoke everything from `anon`, `authenticated` and
`service_role` and grant back only what the role model needs. The local stand-in
grants everything by default, which is the least favourable case.

## Decisions to confirm with the research team

1. **Archiving is reserved for administrators**, as the brief requires. The
   demonstration interface offers archiving to everyone; in database mode it is
   offered to administrators only.
2. **Participant codes** accept Latin letters, digits, hyphen and underscore, up
   to 32 characters. The current participant form is more permissive.
3. **Codes that differ only by leading zeros or case** (`007` / `7`) are allowed
   by the database and left to the application to report, in line with the rule
   that observed data is not corrected or rejected silently.
4. **The researcher of a session is a study member.** A person without an
   account cannot be recorded as the researcher.
5. **Members are added by user UID**, because profiles hold no name or e-mail
   address. A more convenient invitation flow needs a server-side component.
6. **Presentation order is not unique**, so that a documented deviation can be
   stored and reported. **Pupil Cloud identifiers** were not unique either until
   migration 0006, which makes a non-null identifier unique per study among
   non-archived references (case-insensitive). The 9B synchronisation preview
   still reports duplicates before a save; the index closes the race between
   two simultaneous saves. Proposed in Phase 9C; to be confirmed: whether
   archived references should count, and that the workspace need not be part
   of the key.
7. **Language exposure is a validated `jsonb` column**, not a child table.
8. **A membership cannot be removed physically**, only suspended.
9. **Tasks** can be created and edited in the interface since Phase 8 (title,
   category, status, due date, assignee by researcher code, optional links to a
   child and a recording). Archiving tasks is not offered yet.
10. **One CDI-III questionnaire per child** is expected, but the database does
    not enforce it.
11. **Page-turn coding** (0008): only the fictional-script condition is coded;
    several codings per condition are allowed and none is chosen by the
    database; reclassifying a coded recording is not blocked (the application
    reports it); archiving a coding is reserved for administrators.
12. **Classification review** (0009): four statuses; a test clip is kept as a
    reference rather than archived; a reopened clip loses its condition (the
    application sends `NULL`); the observed book and language are kept even
    when they differ from the condition.
13. **H3 observations and decisions** (0010): from coding version 2 only the
    reviewer records and corrects an observation, and only the signed-in member
    records a decision; one active decision per child; the nine reason codes;
    an approved observation must be active; archiving a decision is reserved for
    administrators; codings of version 1 are kept as they are, with
    `reviewed_at` empty.
14. **Stimulus library and spread timeline** (0011): a reference image is
    never changed (a changed image is the next revision); the image kind of a
    position is fixed; an edition code names one edition even after archiving;
    a correction of a segment makes the corrector its reviewer; overlapping
    segments and segments past the recording are allowed and reported by the
    application; archiving editions and segments is reserved for
    administrators.
15. **Persistent analysis runs and controlled exports** (0012): researchers and
    administrators save decisions, administrators archive runs; one approval
    per logical section and run; a decision is withdrawn, never deleted; a
    file is known by its hash, kind, size and row count only; the export
    switch is off by default and changed by hand only; an export record is
    written by an administrator before the download and never changes; the
    list of exportable file names and the specification version are fixed in
    the migration.
16. **AOI geometry** (0013): researchers and administrators draw, review and
    approve; **the same member may draw, review and approve one version** (no
    four-eyes rule is enforced); approving supersedes the previous approved
    version of the image in the same save; an approved or superseded version
    never changes and is never archived; archiving a draft or reviewed
    version is reserved for administrators.
