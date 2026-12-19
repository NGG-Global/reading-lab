-- =============================================================================
-- Reading Lab – migration 0006: one active reference per Pupil Cloud recording
-- =============================================================================
-- Requires migrations 0001–0005. Adds one unique index and nothing else: no
-- table, column, policy, grant or function changes, and no data is changed.
--
-- Rule: within a study, a Pupil Cloud recording identifier may appear on at
-- most one recording reference that is not archived.
--
--   * Per study: the index starts with study_id. Pupil Cloud recording
--     identifiers are UUIDs (format "uuid" in the official API specification),
--     unique across workspaces, so the workspace is not part of the key.
--   * Letter case is ignored (lower(...)): a UUID written in capitals is the
--     same recording.
--   * NULL identifiers are not affected: a reference without a Pupil Cloud
--     identifier remains valid, and there may be any number of them.
--   * Archived references are not counted. Records are archived, never deleted,
--     so a wrong link is corrected by archiving it and creating a new one.
--     Restoring an archived reference whose identifier is in use again is
--     refused until the conflict is resolved.
--
-- BEFORE RUNNING: run supabase/preflight/0006_duplicate_pupil_recording_ids.sql
-- (read-only). If it lists any row, resolve those references first – this
-- migration never deletes or merges records. If duplicates remain, creating the
-- index fails, the transaction is rolled back and nothing changes.
--
-- Errors: a later insert, update or restore that would create a second active
-- reference fails with SQLSTATE 23505 (unique_violation). save_study_changes
-- then rolls the whole change set back, and the application reports it as a
-- duplicate.
-- =============================================================================

begin;

create unique index recordings_pupil_cloud_recording_unique
  on public.recordings (study_id, lower(pupil_cloud_recording_id))
  where pupil_cloud_recording_id is not null and archived_at is null;

comment on index public.recordings_pupil_cloud_recording_unique is
  'At most one non-archived recording reference per Pupil Cloud recording identifier '
  'in a study (case-insensitive). See migration 0006.';

commit;
