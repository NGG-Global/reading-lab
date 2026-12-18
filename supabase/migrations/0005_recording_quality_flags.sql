-- =============================================================================
-- Reading Lab – migration 0005: structured quality flags for recordings
-- =============================================================================
-- Requires migrations 0001–0004. Changes one check constraint and nothing else:
-- no table, column, policy, grant or function.
--
-- The recordings workspace (Phase 9B) records structured quality flags. Five
-- flags are added to the permitted vocabulary:
--
--   glasses_removed          the child removed the eye-tracking glasses
--   book_partially_visible   the book was only partly in the scene camera
--   tracking_interrupted     gaze tracking was interrupted during the reading
--   incomplete_reading       the reading was not completed
--   manual_review_required   a researcher asked for a manual review
--
-- The existing eight flags keep their meaning and remain valid. A flag records
-- a finding for review only: it does not exclude a recording from the research
-- and does not change its quality review status. Values that are not in the
-- list are still refused.
-- =============================================================================

begin;

alter table public.recordings drop constraint recordings_quality_flags_valid;

alter table public.recordings add constraint recordings_quality_flags_valid check (
  array_position(quality_flags, null) is null
  and quality_flags <@ array[
    'poor_calibration', 'gaze_data_loss', 'glasses_displaced', 'scene_camera_obstructed',
    'book_out_of_view', 'recording_interrupted', 'short_duration', 'other',
    'glasses_removed', 'book_partially_visible', 'tracking_interrupted',
    'incomplete_reading', 'manual_review_required'
  ]::text[]
);

commit;
