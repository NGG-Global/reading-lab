-- =============================================================================
-- Reading Lab – preflight for migration 0010 (READ-ONLY)
-- =============================================================================
-- Lists page-turn codings whose coding version is not 1. It is one SELECT
-- statement: it reads, and it changes, deletes or merges nothing. Run it in the
-- Supabase SQL Editor before migration 0010.
--
-- Why: from coding version 2 a coding must state whether the start of the
-- presentation was captured and who turned the page (check constraint
-- page_turn_codings_observation_complete). No row written before 0010 has those
-- values, so a row of another version would make the migration fail. Before
-- Phase 10C the application wrote version 1 only.
--
-- No rows = migration 0010 can be run.
--
-- The result shows internal identifiers only – no participant codes, names or
-- other personal data. A listed row is a decision for the research team; never
-- delete or rewrite it to make the migration pass.
-- =============================================================================

select k.study_id, k.id, k.coding_version, k.archived_at is not null as archived, k.version
from public.page_turn_codings as k
where k.coding_version <> '1'
order by k.study_id, k.created_at;
