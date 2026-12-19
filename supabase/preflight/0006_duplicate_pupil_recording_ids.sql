-- =============================================================================
-- Reading Lab – preflight for migration 0006 (READ-ONLY)
-- =============================================================================
-- Lists Pupil Cloud recording identifiers that appear on more than one recording
-- reference of the same study. It is one SELECT statement: it reads, and it
-- changes, deletes or merges nothing. Run it in the Supabase SQL Editor before
-- migration 0006.
--
-- Result columns
--   blocks_0006               true  – two or more NON-archived references share
--                                     the identifier: migration 0006 will fail
--                                     until the team resolves them.
--                             false – the identifier also appears on archived
--                                     references only: shown for information,
--                                     does not block the migration.
--   study_id, pupil_cloud_recording_id (lower case), reference count, and the
--   ids, archive flags and versions of the references involved.
--
-- No rows = no conflicts: migration 0006 can be run.
--
-- The result shows internal identifiers only – no participant codes, names or
-- other personal data. Resolving a conflict is a decision for the research
-- team: search the application's Recordings page for the identifier, decide
-- which reference is correct, and correct or clear the Pupil Cloud identifier
-- of the other one in the participant card. Never delete or merge records.
-- =============================================================================

with refs as (
  select
    r.study_id,
    lower(r.pupil_cloud_recording_id) as pupil_cloud_recording_id,
    r.id,
    r.archived_at is not null as archived,
    r.version
  from public.recordings as r
  where r.pupil_cloud_recording_id is not null
),
grouped as (
  select
    study_id,
    pupil_cloud_recording_id,
    count(*) filter (where not archived) as active_references,
    count(*) as all_references,
    array_agg(id order by archived, id) as recording_ids,
    array_agg(archived order by archived, id) as archived_flags,
    array_agg(version order by archived, id) as versions
  from refs
  group by study_id, pupil_cloud_recording_id
)
select
  active_references > 1 as blocks_0006,
  study_id,
  pupil_cloud_recording_id,
  active_references,
  all_references,
  recording_ids,
  archived_flags,
  versions
from grouped
where all_references > 1
order by blocks_0006 desc, study_id, pupil_cloud_recording_id;
