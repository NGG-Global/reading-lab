-- =============================================================================
-- Reading Lab – database security and integrity tests
-- =============================================================================
-- Run AFTER the schema was installed (setup.sql, or migrations 0001–0013).
--
-- How to run: paste the whole file into the Supabase SQL Editor and press Run.
-- The result is one table: the first row is the summary, failed tests come next.
-- Every row must read PASS. SKIP means that a test could not be run, which is
-- not a pass.
--
-- What it does
--   * Creates synthetic fixtures (test users with @example.invalid addresses, two
--     studies, fictional participant codes), runs each test as the database role
--     and JWT claims of an API request, and compares the outcome with the
--     expected one.
--   * Leaves nothing behind: the fixtures and every change made by a test are
--     rolled back before the function returns, also when a test fails. Existing
--     data is neither read into the result nor changed.
--   * The whole file is one transaction that ends with ROLLBACK, so the temporary
--     function that holds the tests is removed as well.
--
-- The SQL Editor may show only the first rows of the result. The summary and any
-- failed test are always the first rows.
--
-- The statements below include INSERT, UPDATE, DELETE and TRUNCATE. They are the
-- subject of the tests – most of them are expected to be refused – and all of
-- them are rolled back.
-- =============================================================================

begin;

create or replace function pg_temp.reading_lab_security_tests()
returns table (
  test_no integer,
  area text,
  test text,
  actor text,
  expected text,
  actual text,
  result text
)
language plpgsql
as $fn$
declare
  c_tables constant text[] := array[
    'profiles', 'studies', 'study_members', 'stories', 'participants', 'sessions',
    'experimental_conditions', 'recordings', 'questionnaires', 'tasks', 'audit_log',
    'page_turn_codings', 'h3_decisions', 'stimulus_editions', 'reference_images', 'spread_segments',
    'analysis_runs', 'analysis_source_files', 'analysis_label_assignments',
    'analysis_reference_confirmations', 'analysis_aoi_versions', 'analysis_section_reviews',
    'analysis_session_choices', 'analysis_exports', 'aoi_sets'
  ];
  v_ids jsonb;
  v_results jsonb := '[]'::jsonb;
  v_test record;
  v_key text;
  v_value text;
  v_prepare text;
  v_sql text;
  v_actual text;
  v_count bigint;
  v_claims jsonb;
  v_db_role text;
  v_fixture_error text;
  v_no integer := 0;
  v_table text;
begin
  -- Everything inside this block is rolled back by the exception at its end.
  begin
    -- -------------------------------------------------------------------------
    -- Fixtures (synthetic). Created with the rights of the caller, without JWT
    -- claims, as the SQL Editor does.
    -- -------------------------------------------------------------------------
    select jsonb_object_agg(k, gen_random_uuid()) into v_ids
    from unnest(array[
      'admin_a', 'researcher_a', 'viewer_a', 'suspended_a', 'anonymous_a', 'outsider', 'admin_b',
      'study_a', 'study_b',
      'm_admin_a', 'm_researcher_a', 'm_viewer_a', 'm_suspended_a', 'm_anonymous_a', 'm_admin_b',
      'm_researcher_a_in_b',
      'story_a', 'story_b',
      'child_a', 'caregiver_a', 'child_a2', 'child_b',
      'session_a', 'session_a2', 'session_b',
      'recording_a', 'recording_b', 'questionnaire_a', 'task_a', 'task_b', 'new_id', 'new_id2',
      'new_id3', 'coding_a', 'coding_b', 'observation_a2', 'decision_b',
      'edition_a', 'edition_b', 'image_a1', 'image_a2', 'image_b1', 'segment_a', 'segment_b',
      'new_id4', 'new_id5', 'new_id6', 'new_id7',
      'run_a', 'run_b', 'file_a', 'aoi_a', 'label_a', 'confirmation_a', 'review_a', 'choice_a',
      'aoi_set_a1', 'aoi_set_a2', 'aoi_set_b1'
    ]) as k;

    insert into auth.users (id, email)
    select (v_ids ->> u)::uuid, 'rls-test-' || replace(u, '_', '-') || '-' || (v_ids ->> u) || '@example.invalid'
    from unnest(array[
      'admin_a', 'researcher_a', 'viewer_a', 'suspended_a', 'anonymous_a', 'outsider', 'admin_b'
    ]) as u;

    -- The profile trigger of migration 0001 must have created the profiles.
    if (select count(*) from public.profiles as p
        where p.id in (select (v_ids ->> u)::uuid from unnest(array[
          'admin_a', 'researcher_a', 'viewer_a', 'suspended_a', 'anonymous_a', 'outsider', 'admin_b'
        ]) as u)) <> 7 then
      raise exception 'profiles were not created for new users (trigger reading_lab_on_auth_user_created)';
    end if;

    insert into public.studies (id, name) values
      ((v_ids ->> 'study_a')::uuid, 'rls-test-a-' || (v_ids ->> 'study_a')),
      ((v_ids ->> 'study_b')::uuid, 'rls-test-b-' || (v_ids ->> 'study_b'));

    insert into public.study_members (id, study_id, user_id, role, status, researcher_code) values
      ((v_ids ->> 'm_admin_a')::uuid, (v_ids ->> 'study_a')::uuid, (v_ids ->> 'admin_a')::uuid, 'admin', 'active', 'AD-01'),
      ((v_ids ->> 'm_researcher_a')::uuid, (v_ids ->> 'study_a')::uuid, (v_ids ->> 'researcher_a')::uuid, 'researcher', 'active', 'RA-01'),
      ((v_ids ->> 'm_viewer_a')::uuid, (v_ids ->> 'study_a')::uuid, (v_ids ->> 'viewer_a')::uuid, 'viewer', 'active', null),
      ((v_ids ->> 'm_suspended_a')::uuid, (v_ids ->> 'study_a')::uuid, (v_ids ->> 'suspended_a')::uuid, 'researcher', 'suspended', 'RA-02'),
      -- An active membership held by a user who signed in anonymously.
      ((v_ids ->> 'm_anonymous_a')::uuid, (v_ids ->> 'study_a')::uuid, (v_ids ->> 'anonymous_a')::uuid, 'researcher', 'active', null),
      ((v_ids ->> 'm_admin_b')::uuid, (v_ids ->> 'study_b')::uuid, (v_ids ->> 'admin_b')::uuid, 'admin', 'active', 'AD-01'),
      -- The researcher of study A is only a viewer in study B.
      ((v_ids ->> 'm_researcher_a_in_b')::uuid, (v_ids ->> 'study_b')::uuid, (v_ids ->> 'researcher_a')::uuid, 'viewer', 'active', null);

    insert into public.stories (id, study_id, code, title_he, title_en) values
      ((v_ids ->> 'story_a')::uuid, (v_ids ->> 'study_a')::uuid, 'test_story', 'סיפור בדיקה', 'Test story'),
      ((v_ids ->> 'story_b')::uuid, (v_ids ->> 'study_b')::uuid, 'test_story', 'סיפור בדיקה', 'Test story');

    insert into public.participants (id, study_id, role, participant_code, dyad_code, family_code, sex, language_exposure) values
      ((v_ids ->> 'child_a')::uuid, (v_ids ->> 'study_a')::uuid, 'child', '007', 'D-A1', 'F-A1', 'female',
        '[{"language": "he", "percent": 70}, {"language": "en", "percent": null}]'),
      ((v_ids ->> 'caregiver_a')::uuid, (v_ids ->> 'study_a')::uuid, 'caregiver', null, 'D-A1', 'F-A1', null, null),
      ((v_ids ->> 'child_a2')::uuid, (v_ids ->> 'study_a')::uuid, 'child', '012A', 'D-A2', 'F-A1', 'male', '[]'),
      -- The same code in another study is a different participant.
      ((v_ids ->> 'child_b')::uuid, (v_ids ->> 'study_b')::uuid, 'child', '007', 'D-B1', null, 'unknown', '[]');

    insert into public.sessions (id, study_id, participant_id, sequence_number, status, experiment_date, age_months, researcher_member_id, protocol_version) values
      ((v_ids ->> 'session_a')::uuid, (v_ids ->> 'study_a')::uuid, (v_ids ->> 'child_a')::uuid, 1, 'completed', date '2026-01-11', 33.40, (v_ids ->> 'm_researcher_a')::uuid, '1.0'),
      ((v_ids ->> 'session_a2')::uuid, (v_ids ->> 'study_a')::uuid, (v_ids ->> 'child_a2')::uuid, 1, 'scheduled', null, null, null, null),
      ((v_ids ->> 'session_b')::uuid, (v_ids ->> 'study_b')::uuid, (v_ids ->> 'child_b')::uuid, 1, 'scheduled', null, null, null, null);

    -- The three expected conditions of each session were created by the database.
    select v_ids || jsonb_object_agg(
             case c.session_id
               when (v_ids ->> 'session_a')::uuid then 'cond_a_'
               when (v_ids ->> 'session_a2')::uuid then 'cond_a2_'
               else 'cond_b_'
             end || c.condition_type,
             c.id)
    into v_ids
    from public.experimental_conditions as c
    where c.session_id in ((v_ids ->> 'session_a')::uuid, (v_ids ->> 'session_a2')::uuid, (v_ids ->> 'session_b')::uuid);

    insert into public.recordings (id, study_id, session_id, condition_id, pupil_cloud_recording_id, duration_seconds, availability) values
      ((v_ids ->> 'recording_a')::uuid, (v_ids ->> 'study_a')::uuid, (v_ids ->> 'session_a')::uuid, (v_ids ->> 'cond_a_hebrew')::uuid, 'rls-test-rec-a', 181.250, 'available'),
      ((v_ids ->> 'recording_b')::uuid, (v_ids ->> 'study_b')::uuid, (v_ids ->> 'session_b')::uuid, null, null, null, 'missing');

    insert into public.questionnaires (id, study_id, participant_id, session_id, questionnaire_version, status) values
      ((v_ids ->> 'questionnaire_a')::uuid, (v_ids ->> 'study_a')::uuid, (v_ids ->> 'child_a')::uuid, (v_ids ->> 'session_a')::uuid, '1.0', 'sent');

    -- One raw page-turn coding (H3) per study, of the fictional-script condition.
    insert into public.page_turn_codings (id, study_id, condition_id, direction, presented_open_at_middle, coder_member_id, coding_version, coded_on) values
      ((v_ids ->> 'coding_a')::uuid, (v_ids ->> 'study_a')::uuid, (v_ids ->> 'cond_a_fictional_script')::uuid,
        'left_to_right', 'yes', (v_ids ->> 'm_researcher_a')::uuid, '1', date '2026-01-12'),
      ((v_ids ->> 'coding_b')::uuid, (v_ids ->> 'study_b')::uuid, (v_ids ->> 'cond_b_fictional_script')::uuid,
        'right_to_left', 'unknown', (v_ids ->> 'm_admin_b')::uuid, '1', date '2026-01-12');

    -- One observation of coding version 2 (0010), by the researcher of study A,
    -- for the second child; and one H3 decision in study B.
    insert into public.page_turn_codings (id, study_id, condition_id, direction, presented_open_at_middle,
        coder_member_id, coding_version, coded_on, start_captured, assistance) values
      ((v_ids ->> 'observation_a2')::uuid, (v_ids ->> 'study_a')::uuid, (v_ids ->> 'cond_a2_fictional_script')::uuid,
        'left_to_right', 'yes', (v_ids ->> 'm_researcher_a')::uuid, '2', date '2026-01-12', 'yes', 'independent');
    insert into public.h3_decisions (id, study_id, participant_id, outcome, coding_id, reason, decided_by_member_id) values
      ((v_ids ->> 'decision_b')::uuid, (v_ids ->> 'study_b')::uuid, (v_ids ->> 'child_b')::uuid, 'approved',
        (v_ids ->> 'coding_b')::uuid, null, (v_ids ->> 'm_admin_b')::uuid);

    -- One edition per study (0011): a cover and a spread in study A, one spread in
    -- study B, and one segment per study. Hashes are synthetic.
    insert into public.stimulus_editions (id, study_id, story_id, printed_language, edition_code) values
      ((v_ids ->> 'edition_a')::uuid, (v_ids ->> 'study_a')::uuid, (v_ids ->> 'story_a')::uuid, 'hebrew', 'RLS-ED-1'),
      ((v_ids ->> 'edition_b')::uuid, (v_ids ->> 'study_b')::uuid, (v_ids ->> 'story_b')::uuid, 'hebrew', 'RLS-ED-1');
    insert into public.reference_images (id, study_id, edition_id, sequence_position, image_kind, revision,
        content_sha256, width_px, height_px, byte_size, page_label) values
      ((v_ids ->> 'image_a1')::uuid, (v_ids ->> 'study_a')::uuid, (v_ids ->> 'edition_a')::uuid, 1, 'cover', 1,
        repeat('a1', 32), 64, 40, 1024, null),
      ((v_ids ->> 'image_a2')::uuid, (v_ids ->> 'study_a')::uuid, (v_ids ->> 'edition_a')::uuid, 2, 'spread', 1,
        repeat('a2', 32), 64, 40, 1024, '2-3'),
      ((v_ids ->> 'image_b1')::uuid, (v_ids ->> 'study_b')::uuid, (v_ids ->> 'edition_b')::uuid, 1, 'spread', 1,
        repeat('b1', 32), 64, 40, 1024, null);
    insert into public.spread_segments (id, study_id, recording_id, reference_image_id, start_ms, end_ms, reviewer_member_id) values
      ((v_ids ->> 'segment_a')::uuid, (v_ids ->> 'study_a')::uuid, (v_ids ->> 'recording_a')::uuid,
        (v_ids ->> 'image_a2')::uuid, 1000, 5000, (v_ids ->> 'm_researcher_a')::uuid),
      ((v_ids ->> 'segment_b')::uuid, (v_ids ->> 'study_b')::uuid, (v_ids ->> 'recording_b')::uuid,
        (v_ids ->> 'image_b1')::uuid, 0, 2500, (v_ids ->> 'm_admin_b')::uuid);

    -- Analysis runs (0012): one run per study; in study A a registered file, an
    -- AOI version, a label assignment, a reference confirmation, an approved
    -- section review and a session choice. Hashes are synthetic. Exports are
    -- enabled in study B only.
    update public.studies set analysis_exports_enabled = true where id = (v_ids ->> 'study_b')::uuid;
    insert into public.analysis_runs (id, study_id, code, duration_unit, fixation_columns, decided_by_member_id) values
      ((v_ids ->> 'run_a')::uuid, (v_ids ->> 'study_a')::uuid, 'RLS-RUN-1', 'ms',
        jsonb_build_object('duration', repeat('d1', 32)), (v_ids ->> 'm_researcher_a')::uuid),
      ((v_ids ->> 'run_b')::uuid, (v_ids ->> 'study_b')::uuid, 'RLS-RUN-1', null, '{}', (v_ids ->> 'm_admin_b')::uuid);
    insert into public.analysis_source_files (id, study_id, run_id, sha256, file_kind, byte_size, row_count, group_sha256, decided_by_member_id) values
      ((v_ids ->> 'file_a')::uuid, (v_ids ->> 'study_a')::uuid, (v_ids ->> 'run_a')::uuid, repeat('f1', 32),
        'pupil_fixations', 2048, 12, repeat('9a', 32), (v_ids ->> 'm_researcher_a')::uuid);
    insert into public.analysis_aoi_versions (id, study_id, reference_image_id, code, decided_by_member_id) values
      ((v_ids ->> 'aoi_a')::uuid, (v_ids ->> 'study_a')::uuid, (v_ids ->> 'image_a2')::uuid, 'AOI-1', (v_ids ->> 'm_researcher_a')::uuid);
    insert into public.analysis_label_assignments (id, study_id, run_id, label_kind, label_sha256, assignment, decided_by_member_id) values
      ((v_ids ->> 'label_a')::uuid, (v_ids ->> 'study_a')::uuid, (v_ids ->> 'run_a')::uuid, 'pupil_aoi_label',
        repeat('c1', 32), 'print', (v_ids ->> 'm_researcher_a')::uuid);
    insert into public.analysis_reference_confirmations (id, study_id, run_id, group_sha256, reference_image_id, basis, decided_by_member_id) values
      ((v_ids ->> 'confirmation_a')::uuid, (v_ids ->> 'study_a')::uuid, (v_ids ->> 'run_a')::uuid, repeat('9a', 32),
        (v_ids ->> 'image_a2')::uuid, 'manual', (v_ids ->> 'm_researcher_a')::uuid);
    insert into public.analysis_section_reviews (id, study_id, run_id, section_sha256, logical_sha256, origin, group_sha256,
        recording_id, session_id, condition_id, printed_language, decision, reference_image_id, aoi_version_id,
        source_file_sha256s, label_sha256s, context_sha256, configuration_sha256, data_sha256, row_count,
        quarantined_row_count, print_ms, print_count, illustration_ms, illustration_count, other_print_ms,
        other_print_count, other_page_ms, other_page_count, off_book_ms, off_book_count, mapping_missing_ms,
        mapping_missing_count, unknown_ms, unknown_count, decided_by_member_id) values
      ((v_ids ->> 'review_a')::uuid, (v_ids ->> 'study_a')::uuid, (v_ids ->> 'run_a')::uuid, repeat('5a', 32), repeat('1a', 32),
        'pupil_native', repeat('9a', 32), (v_ids ->> 'recording_a')::uuid, (v_ids ->> 'session_a')::uuid,
        (v_ids ->> 'cond_a_hebrew')::uuid, null, 'approved', (v_ids ->> 'image_a2')::uuid, (v_ids ->> 'aoi_a')::uuid,
        array[repeat('f1', 32)], array[repeat('c1', 32)], repeat('e1', 32), repeat('e2', 32), repeat('e3', 32), 12,
        0, 1500.000, 5, 8500.000, 7, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, (v_ids ->> 'm_researcher_a')::uuid);
    insert into public.analysis_session_choices (id, study_id, run_id, participant_id, session_id, decided_by_member_id) values
      ((v_ids ->> 'choice_a')::uuid, (v_ids ->> 'study_a')::uuid, (v_ids ->> 'run_a')::uuid, (v_ids ->> 'child_a')::uuid,
        (v_ids ->> 'session_a')::uuid, (v_ids ->> 'm_researcher_a')::uuid);

    -- AOI geometry (0013): in study A an approved version 1 and an open draft
    -- version 2 of the spread image (64 x 40); in study B a draft. Hashes are
    -- synthetic.
    insert into public.aoi_sets (id, study_id, reference_image_id, version_number, image_sha256, image_width_px,
        image_height_px, regions, resolutions, geometry_sha256, created_by_member_id, edited_by_member_id) values
      ((v_ids ->> 'aoi_set_a1')::uuid, (v_ids ->> 'study_a')::uuid, (v_ids ->> 'image_a2')::uuid, 1, repeat('a2', 32),
        64, 40, '[{"id": "R1", "category": "print", "shape": "rectangle", "points": [{"x": 8, "y": 4}, {"x": 56, "y": 12}], "normalized": [{"x": 0.125, "y": 0.1}, {"x": 0.875, "y": 0.3}]}]', '[]', repeat('6a', 32),
        (v_ids ->> 'm_researcher_a')::uuid, (v_ids ->> 'm_researcher_a')::uuid);
    update public.aoi_sets set status = 'reviewed', reviewed_by_member_id = (v_ids ->> 'm_researcher_a')::uuid
      where id = (v_ids ->> 'aoi_set_a1')::uuid;
    update public.aoi_sets set status = 'approved', approved_by_member_id = (v_ids ->> 'm_admin_a')::uuid
      where id = (v_ids ->> 'aoi_set_a1')::uuid;
    insert into public.aoi_sets (id, study_id, reference_image_id, version_number, image_sha256, image_width_px,
        image_height_px, regions, resolutions, geometry_sha256, based_on_set_id, created_by_member_id, edited_by_member_id) values
      ((v_ids ->> 'aoi_set_a2')::uuid, (v_ids ->> 'study_a')::uuid, (v_ids ->> 'image_a2')::uuid, 2, repeat('a2', 32),
        64, 40, '[{"id": "R1", "category": "print", "shape": "rectangle", "points": [{"x": 8, "y": 4}, {"x": 56, "y": 12}], "normalized": [{"x": 0.125, "y": 0.1}, {"x": 0.875, "y": 0.3}]}]', '[]', repeat('6a', 32), (v_ids ->> 'aoi_set_a1')::uuid,
        (v_ids ->> 'm_researcher_a')::uuid, (v_ids ->> 'm_researcher_a')::uuid),
      ((v_ids ->> 'aoi_set_b1')::uuid, (v_ids ->> 'study_b')::uuid, (v_ids ->> 'image_b1')::uuid, 1, repeat('b1', 32),
        64, 40, '[{"id": "R1", "category": "print", "shape": "rectangle", "points": [{"x": 8, "y": 4}, {"x": 56, "y": 12}], "normalized": [{"x": 0.125, "y": 0.1}, {"x": 0.875, "y": 0.3}]}]', '[]', repeat('6b', 32), null,
        (v_ids ->> 'm_admin_b')::uuid, (v_ids ->> 'm_admin_b')::uuid);

    insert into public.tasks (id, study_id, title, category, participant_id) values
      ((v_ids ->> 'task_a')::uuid, (v_ids ->> 'study_a')::uuid, 'rls test task', 'mapping', (v_ids ->> 'child_a')::uuid),
      ((v_ids ->> 'task_b')::uuid, (v_ids ->> 'study_b')::uuid, 'rls test task', 'mapping', null);

    -- One change made through the API path, so that the audit tests have an
    -- entry written on behalf of an authenticated user.
    perform set_config('request.jwt.claims',
      jsonb_build_object('sub', v_ids ->> 'researcher_a', 'role', 'authenticated', 'is_anonymous', false)::text, true);
    set local role authenticated;
    update public.participants set status = 'active' where id = (v_ids ->> 'child_a2')::uuid;
    reset role;
    perform set_config('request.jwt.claims', '', true);

    -- -------------------------------------------------------------------------
    -- Tests. Each row: area, description, actor, optional preparation statement,
    -- checked statement, expected outcome.
    --   count=N     the statement returns one number, which must equal N
    --   affected=N  the statement must change exactly N rows
    --   error=CODE  the statement must fail with this SQLSTATE
    --                 42501 insufficient privilege (grant, policy or guard)
    --                 23503 foreign key, 23505 unique, 23514 check constraint
    --                 P0001 version conflict (direct update with a stale version)
    --                 RLC01 version conflict, RLN01 record not in the study,
    --                 22023 malformed change set (save_study_changes)
    -- {name} is replaced by the identifier of the fixture of that name.
    -- Every test starts from the fixtures: its own changes are rolled back.
    -- -------------------------------------------------------------------------
    for v_test in
      with generated as (
        -- Anonymous role: no privilege on any table.
        select 100 + t.ordinality::integer as ord, '1. Anonymous access' as area,
               'anon cannot read ' || t.name as test, 'anon' as actor, null::text as prepare,
               format('select count(*) from public.%I', t.name) as sql, 'error=42501' as expected
        from unnest(c_tables) with ordinality as t (name, ordinality)
        union all
        -- Authenticated user without any membership: sees no row of any table.
        select 200 + t.ordinality::integer, '2. Authenticated non-member',
               'non-member sees no row of ' || t.name, 'outsider', null,
               format('select count(*) from public.%I', t.name),
               case when t.name = 'profiles' then 'count=1' else 'count=0' end
        from unnest(c_tables) with ordinality as t (name, ordinality)
      ),
      listed (ord, area, test, actor, prepare, sql, expected) as (
        values
        -- ---------------------------------------------------------------- 0
        (1, '0. Installation', 'Row Level Security is enabled on all twenty-five tables', 'owner', null,
          $t$select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
             where n.nspname = 'public' and c.relkind = 'r' and c.relrowsecurity
               and c.relname in ('profiles','studies','study_members','stories','participants','sessions',
                                 'experimental_conditions','recordings','questionnaires','tasks','audit_log',
                                 'page_turn_codings','h3_decisions','stimulus_editions','reference_images',
                                 'spread_segments','analysis_runs','analysis_source_files',
                                 'analysis_label_assignments','analysis_reference_confirmations',
                                 'analysis_aoi_versions','analysis_section_reviews',
                                 'analysis_session_choices','analysis_exports','aoi_sets')$t$,
          'count=25'),
        (2, '0. Installation', 'anon holds no privilege on any table', 'owner', null,
          $t$select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
             where n.nspname = 'public' and c.relkind = 'r'
               and c.relname in ('profiles','studies','study_members','stories','participants','sessions',
                                 'experimental_conditions','recordings','questionnaires','tasks','audit_log',
                                 'page_turn_codings','h3_decisions','stimulus_editions','reference_images',
                                 'spread_segments','analysis_runs','analysis_source_files',
                                 'analysis_label_assignments','analysis_reference_confirmations',
                                 'analysis_aoi_versions','analysis_section_reviews',
                                 'analysis_session_choices','analysis_exports','aoi_sets')
               and has_table_privilege('anon', c.oid, 'select, insert, update, delete, truncate, references, trigger')$t$,
          'count=0'),
        (3, '0. Installation', 'authenticated holds no DELETE or TRUNCATE privilege', 'owner', null,
          $t$select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
             where n.nspname = 'public' and c.relkind = 'r'
               and c.relname in ('profiles','studies','study_members','stories','participants','sessions',
                                 'experimental_conditions','recordings','questionnaires','tasks','audit_log',
                                 'page_turn_codings','h3_decisions','stimulus_editions','reference_images',
                                 'spread_segments','analysis_runs','analysis_source_files',
                                 'analysis_label_assignments','analysis_reference_confirmations',
                                 'analysis_aoi_versions','analysis_section_reviews',
                                 'analysis_session_choices','analysis_exports','aoi_sets')
               and has_table_privilege('authenticated', c.oid, 'delete, truncate')$t$,
          'count=0'),
        (4, '0. Installation', 'authenticated and service_role cannot write to audit_log', 'owner', null,
          $t$select count(*) from unnest(array['authenticated', 'service_role', 'anon']) as r
             where has_table_privilege(r, 'public.audit_log', 'insert, update, delete, truncate')$t$,
          'count=0'),
        (5, '0. Installation', 'every SECURITY DEFINER function has an empty search_path', 'owner', null,
          $t$select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
             where n.nspname = 'private' and p.prosecdef
               and not coalesce(p.proconfig @> array['search_path=""'], false)$t$,
          'count=0'),
        (6, '0. Installation', 'anon can execute no private function and cannot use the private schema', 'owner', null,
          $t$select (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                     where n.nspname = 'private' and has_function_privilege('anon', p.oid, 'execute'))
                  + has_schema_privilege('anon', 'private', 'usage')::integer$t$,
          'count=0'),
        (7, '0. Installation', 'authenticated can execute only the five policy helpers', 'owner', null,
          $t$select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
             where n.nspname = 'private' and has_function_privilege('authenticated', p.oid, 'execute')
               and p.proname not in ('readable_study_ids', 'writable_study_ids', 'admin_study_ids',
                                     'is_study_admin', 'is_valid_language_exposure')$t$,
          'count=0'),
        (8, '0. Installation', 'no policy grants anything to anon or to public', 'owner', null,
          $t$select count(*) from pg_policies
             where schemaname = 'public'
               and tablename in ('profiles','studies','study_members','stories','participants','sessions',
                                 'experimental_conditions','recordings','questionnaires','tasks','audit_log',
                                 'page_turn_codings','h3_decisions','stimulus_editions','reference_images',
                                 'spread_segments','analysis_runs','analysis_source_files',
                                 'analysis_label_assignments','analysis_reference_confirmations',
                                 'analysis_aoi_versions','analysis_section_reviews',
                                 'analysis_session_choices','analysis_exports','aoi_sets')
               and roles <> array['authenticated']::name[]$t$,
          'count=0'),
        (9, '0. Installation', 'no DELETE policy exists', 'owner', null,
          $t$select count(*) from pg_policies
             where schemaname = 'public' and cmd in ('DELETE', 'ALL')
               and tablename in ('profiles','studies','study_members','stories','participants','sessions',
                                 'experimental_conditions','recordings','questionnaires','tasks','audit_log',
                                 'page_turn_codings','h3_decisions','stimulus_editions','reference_images',
                                 'spread_segments','analysis_runs','analysis_source_files',
                                 'analysis_label_assignments','analysis_reference_confirmations',
                                 'analysis_aoi_versions','analysis_section_reviews',
                                 'analysis_session_choices','analysis_exports','aoi_sets')$t$,
          'count=0'),

        -- ---------------------------------------------------------------- 1
        (120, '1. Anonymous access', 'anon cannot insert a participant', 'anon', null,
          $t$insert into public.participants (study_id, participant_code, dyad_code, sex, language_exposure)
             values ('{study_a}', '900', 'D-900', 'unknown', '[]')$t$, 'error=42501'),
        (121, '1. Anonymous access', 'anon cannot update participants', 'anon', null,
          $t$update public.participants set status = 'withdrawn'$t$, 'error=42501'),
        (122, '1. Anonymous access', 'anon cannot delete participants', 'anon', null,
          $t$delete from public.participants where id = '{child_a}'$t$, 'error=42501'),
        (123, '1. Anonymous access', 'anon cannot call a membership helper', 'anon', null,
          $t$select cardinality(private.readable_study_ids())$t$, 'error=42501'),
        (124, '1. Anonymous access', 'anon cannot add itself to a study', 'anon', null,
          $t$insert into public.study_members (study_id, user_id, role) values ('{study_a}', '{outsider}', 'admin')$t$,
          'error=42501'),

        -- ---------------------------------------------------------------- 2
        (220, '2. Authenticated non-member', 'non-member cannot insert a participant', 'outsider', null,
          $t$insert into public.participants (study_id, participant_code, dyad_code, sex, language_exposure)
             values ('{study_a}', '900', 'D-900', 'unknown', '[]')$t$, 'error=42501'),
        (221, '2. Authenticated non-member', 'non-member update of participants changes nothing', 'outsider', null,
          $t$update public.participants set status = 'withdrawn'$t$, 'affected=0'),
        (222, '2. Authenticated non-member', 'non-member cannot insert a session', 'outsider', null,
          $t$insert into public.sessions (study_id, participant_id, sequence_number) values ('{study_a}', '{child_a}', 2)$t$,
          'error=42501'),
        (223, '2. Authenticated non-member', 'non-member cannot create a study', 'outsider', null,
          $t$insert into public.studies (name) values ('rls-test-forged-study')$t$, 'error=42501'),
        (224, '2. Authenticated non-member', 'non-member cannot delete', 'outsider', null,
          $t$delete from public.tasks where id = '{task_a}'$t$, 'error=42501'),
        (225, '2. Authenticated non-member', 'membership helper returns no study for a non-member', 'outsider', null,
          $t$select cardinality(private.readable_study_ids()) + cardinality(private.writable_study_ids())
                  + cardinality(private.admin_study_ids())$t$, 'count=0'),

        -- ---------------------------------------------------------------- 3
        (300, '3. Viewer', 'viewer reads the participants of the study', 'viewer_a', null,
          $t$select count(*) from public.participants$t$, 'count=3'),
        (301, '3. Viewer', 'viewer reads sessions, conditions and recordings', 'viewer_a', null,
          $t$select (select count(*) from public.sessions) * 100 + (select count(*) from public.experimental_conditions) * 10
                  + (select count(*) from public.recordings)$t$, 'count=261'),
        (302, '3. Viewer', 'viewer cannot insert a participant', 'viewer_a', null,
          $t$insert into public.participants (study_id, participant_code, dyad_code, sex, language_exposure)
             values ('{study_a}', '900', 'D-900', 'unknown', '[]')$t$, 'error=42501'),
        (303, '3. Viewer', 'viewer update of a participant changes nothing', 'viewer_a', null,
          $t$update public.participants set status = 'withdrawn' where id = '{child_a}'$t$, 'affected=0'),
        (304, '3. Viewer', 'viewer cannot insert a session', 'viewer_a', null,
          $t$insert into public.sessions (study_id, participant_id, sequence_number) values ('{study_a}', '{child_a}', 2)$t$,
          'error=42501'),
        (305, '3. Viewer', 'viewer update of a condition changes nothing', 'viewer_a', null,
          $t$update public.experimental_conditions set participation = 'full' where id = '{cond_a_hebrew}'$t$, 'affected=0'),
        (306, '3. Viewer', 'viewer cannot insert a recording', 'viewer_a', null,
          $t$insert into public.recordings (study_id, session_id, availability) values ('{study_a}', '{session_a}', 'available')$t$,
          'error=42501'),
        (307, '3. Viewer', 'viewer update of a recording changes nothing', 'viewer_a', null,
          $t$update public.recordings set quality_review = 'approved' where id = '{recording_a}'$t$, 'affected=0'),
        (308, '3. Viewer', 'viewer cannot insert a questionnaire', 'viewer_a', null,
          $t$insert into public.questionnaires (study_id, participant_id) values ('{study_a}', '{child_a2}')$t$, 'error=42501'),
        (309, '3. Viewer', 'viewer cannot insert a task', 'viewer_a', null,
          $t$insert into public.tasks (study_id, title, category) values ('{study_a}', 'rls test', 'mapping')$t$, 'error=42501'),
        (310, '3. Viewer', 'viewer update of a task changes nothing', 'viewer_a', null,
          $t$update public.tasks set status = 'done' where id = '{task_a}'$t$, 'affected=0'),
        (311, '3. Viewer', 'viewer cannot delete a participant', 'viewer_a', null,
          $t$delete from public.participants where id = '{child_a}'$t$, 'error=42501'),
        (312, '3. Viewer', 'viewer does not see the audit log', 'viewer_a', null,
          $t$select count(*) from public.audit_log$t$, 'count=0'),
        (313, '3. Viewer', 'viewer reads only their own profile', 'viewer_a', null,
          $t$select count(*) from public.profiles$t$, 'count=1'),

        -- ---------------------------------------------------------------- 4
        (400, '4. Researcher', 'researcher adds a participant; leading zeros and suffix are kept', 'researcher_a',
          $t$insert into public.participants (study_id, participant_code, dyad_code, sex, language_exposure)
             values ('{study_a}', '0042b', 'D-0042b', 'male', '[{"language": "he", "percent": 100}]')$t$,
          $t$select count(*) from public.participants where participant_code = '0042b' and created_by = '{researcher_a}' and version = 1$t$,
          'count=1'),
        (401, '4. Researcher', 'researcher updates a participant; version and actor are stamped', 'researcher_a', null,
          $t$with changed as (
               update public.participants set status = 'completed' where id = '{child_a}' and version = 1
               returning version, updated_by)
             select count(*) from changed where version = 2 and updated_by = '{researcher_a}'$t$, 'count=1'),
        (402, '4. Researcher', 'a new session receives its three expected conditions', 'researcher_a',
          $t$insert into public.sessions (id, study_id, participant_id, sequence_number, age_months)
             values ('{new_id}', '{study_a}', '{child_a}', 2, 34.5)$t$,
          $t$select count(distinct condition_type) from public.experimental_conditions
             where session_id = '{new_id}' and story_id is null and participation = 'unknown'$t$, 'count=3'),
        (403, '4. Researcher', 'age in months keeps its decimal precision', 'researcher_a', null,
          $t$select count(*) from public.sessions where id = '{session_a}' and age_months = 33.40 and age_months <> 33$t$, 'count=1'),
        (404, '4. Researcher', 'researcher cannot add a condition row directly', 'researcher_a', null,
          $t$insert into public.experimental_conditions (study_id, session_id, condition_type) values ('{study_a}', '{session_a}', 'hebrew')$t$,
          'error=42501'),
        (405, '4. Researcher', 'researcher records story, printed language and order of a condition', 'researcher_a', null,
          $t$update public.experimental_conditions
             set story_id = '{story_a}', printed_language = 'english', presentation_order = 2, participation = 'partial', spreads_presented = 0
             where id = '{cond_a_hebrew}'$t$, 'affected=1'),
        (406, '4. Researcher', 'a condition without a recording is read like any other', 'researcher_a', null,
          $t$select count(*) from public.experimental_conditions c
             where c.session_id = '{session_a}' and not exists (select 1 from public.recordings r where r.condition_id = c.id)$t$,
          'count=2'),
        (407, '4. Researcher', 'researcher adds a second recording to the same condition', 'researcher_a',
          $t$insert into public.recordings (study_id, session_id, condition_id, availability, quality_flags)
             values ('{study_a}', '{session_a}', '{cond_a_hebrew}', 'pending_transfer', array['short_duration', 'other'])$t$,
          $t$select count(*) from public.recordings where condition_id = '{cond_a_hebrew}'$t$, 'count=2'),
        (408, '4. Researcher', 'researcher updates the four recording statuses independently', 'researcher_a', null,
          $t$update public.recordings set quality_review = 'approved', mapping_status = 'in_progress', aoi_status = 'not_applicable'
             where id = '{recording_a}'$t$, 'affected=1'),
        (409, '4. Researcher', 'researcher adds a questionnaire; unknown scores stay NULL', 'researcher_a',
          $t$insert into public.questionnaires (study_id, participant_id, status) values ('{study_a}', '{child_a2}', 'not_sent')$t$,
          $t$select count(*) from public.questionnaires
             where participant_id = '{child_a2}' and vocabulary_score is null
               and grammatical_complexity_score is null and language_use_score is null$t$, 'count=1'),
        (410, '4. Researcher', 'researcher enters raw questionnaire scores', 'researcher_a', null,
          $t$update public.questionnaires set status = 'completed', completed_on = date '2026-01-15', vocabulary_score = 61,
                    grammatical_complexity_score = 8.5, language_use_score = 0
             where id = '{questionnaire_a}'$t$, 'affected=1'),
        (411, '4. Researcher', 'researcher adds and updates a task', 'researcher_a',
          $t$insert into public.tasks (id, study_id, title, category, recording_id, assignee_member_id)
             values ('{new_id}', '{study_a}', 'rls test mapping', 'mapping', '{recording_a}', '{m_researcher_a}')$t$,
          $t$update public.tasks set status = 'in_progress' where id = '{new_id}'$t$, 'affected=1'),
        (412, '4. Researcher', 'researcher cannot archive a participant', 'researcher_a', null,
          $t$update public.participants set archived_at = now() where id = '{child_a}'$t$, 'error=42501'),
        (413, '4. Researcher', 'researcher cannot insert an already archived record', 'researcher_a', null,
          $t$insert into public.tasks (study_id, title, category, archived_at) values ('{study_a}', 'rls test', 'mapping', now())$t$,
          'error=42501'),
        (414, '4. Researcher', 'researcher cannot delete a participant', 'researcher_a', null,
          $t$delete from public.participants where id = '{child_a}'$t$, 'error=42501'),
        (415, '4. Researcher', 'researcher cannot delete a recording', 'researcher_a', null,
          $t$delete from public.recordings where id = '{recording_a}'$t$, 'error=42501'),
        (416, '4. Researcher', 'researcher cannot truncate a table', 'researcher_a', null,
          $t$truncate table public.tasks$t$, 'error=42501'),
        (417, '4. Researcher', 'researcher update of the story catalogue changes nothing', 'researcher_a', null,
          $t$update public.stories set title_en = 'Changed' where id = '{story_a}'$t$, 'affected=0'),
        (418, '4. Researcher', 'researcher cannot add a story', 'researcher_a', null,
          $t$insert into public.stories (study_id, code, title_he, title_en) values ('{study_a}', 'another', 'בדיקה', 'Test')$t$,
          'error=42501'),
        (419, '4. Researcher', 'researcher update of the study changes nothing', 'researcher_a', null,
          $t$update public.studies set name = 'rls-test-renamed' where id = '{study_a}'$t$, 'affected=0'),
        (420, '4. Researcher', 'an update that carries a stale version is rejected', 'researcher_a', null,
          $t$update public.participants set status = 'completed', version = 7 where id = '{child_a}'$t$, 'error=P0001'),
        (421, '4. Researcher', 'an update conditional on an outdated version changes nothing', 'researcher_a', null,
          $t$update public.participants set status = 'completed' where id = '{child_a2}' and version = 1$t$, 'affected=0'),
        (422, '4. Researcher', 'a record cannot be moved to another study', 'researcher_a', null,
          $t$update public.participants set study_id = '{study_b}' where id = '{child_a}'$t$, 'error=42501'),
        (423, '4. Researcher', 'a session cannot be moved to another child', 'researcher_a', null,
          $t$update public.sessions set participant_id = '{child_a2}', sequence_number = 5 where id = '{session_a}'$t$, 'error=42501'),
        (424, '4. Researcher', 'forged bookkeeping values are replaced by the server', 'researcher_a',
          $t$insert into public.tasks (id, study_id, title, category, created_by, updated_by, version, created_at)
             values ('{new_id}', '{study_a}', 'rls test forged', 'sessions', '{admin_a}', '{admin_a}', 40, timestamptz '2001-01-01')$t$,
          $t$select count(*) from public.tasks
             where id = '{new_id}' and created_by = '{researcher_a}' and updated_by = '{researcher_a}'
               and version = 1 and created_at > timestamptz '2001-01-02'$t$, 'count=1'),
        (425, '4. Researcher', 'created_by cannot be rewritten by an update', 'researcher_a',
          $t$update public.tasks set created_by = '{researcher_a}', status = 'done' where id = '{task_a}'$t$,
          $t$select count(*) from public.tasks where id = '{task_a}' and created_by is null and status = 'done' and version = 2$t$,
          'count=1'),

        -- ---------------------------------------------------------------- 5
        (500, '5. Cross-study access', 'an administrator of study A sees no participant of study B', 'admin_a', null,
          $t$select count(*) from public.participants where study_id = '{study_b}'$t$, 'count=0'),
        (501, '5. Cross-study access', 'an administrator of study A sees only study A', 'admin_a', null,
          $t$select count(*) from public.studies$t$, 'count=1'),
        (502, '5. Cross-study access', 'an administrator of study A cannot insert into study B', 'admin_a', null,
          $t$insert into public.participants (study_id, participant_code, dyad_code, sex, language_exposure)
             values ('{study_b}', '900', 'D-900', 'unknown', '[]')$t$, 'error=42501'),
        (503, '5. Cross-study access', 'an update aimed at study B changes nothing', 'admin_a', null,
          $t$update public.tasks set status = 'done' where id = '{task_b}'$t$, 'affected=0'),
        (504, '5. Cross-study access', 'an administrator of study B cannot add a member to study A', 'admin_b', null,
          $t$insert into public.study_members (study_id, user_id, role) values ('{study_a}', '{outsider}', 'viewer')$t$,
          'error=42501'),
        (505, '5. Cross-study access', 'an administrator of study B cannot change a membership of study A', 'admin_b', null,
          $t$update public.study_members set role = 'admin' where id = '{m_viewer_a}'$t$, 'affected=0'),
        (506, '5. Cross-study access', 'an administrator of study B does not see the audit log of study A', 'admin_b', null,
          $t$select count(*) from public.audit_log where study_id = '{study_a}'$t$, 'count=0'),
        (507, '5. Cross-study access', 'roles are per study: researcher of A, viewer of B, reads B', 'researcher_a', null,
          $t$select count(*) from public.participants where study_id = '{study_b}'$t$, 'count=1'),
        (508, '5. Cross-study access', 'roles are per study: researcher of A cannot write to B', 'researcher_a', null,
          $t$insert into public.tasks (study_id, title, category) values ('{study_b}', 'rls test', 'mapping')$t$, 'error=42501'),
        (509, '5. Cross-study access', 'a record of study A cannot be re-pointed at study B by its researcher', 'researcher_a', null,
          $t$update public.tasks set participant_id = '{child_b}' where id = '{task_a}'$t$, 'error=23503'),

        -- ---------------------------------------------------------------- 6
        (600, '6. Role escalation', 'researcher cannot promote their own membership', 'researcher_a', null,
          $t$update public.study_members set role = 'admin' where user_id = '{researcher_a}'$t$, 'affected=0'),
        (601, '6. Role escalation', 'viewer cannot promote their own membership', 'viewer_a', null,
          $t$update public.study_members set role = 'researcher' where id = '{m_viewer_a}'$t$, 'affected=0'),
        (602, '6. Role escalation', 'administrator cannot change their own membership', 'admin_a', null,
          $t$update public.study_members set role = 'viewer' where id = '{m_admin_a}'$t$, 'affected=0'),
        (603, '6. Role escalation', 'researcher cannot add a member', 'researcher_a', null,
          $t$insert into public.study_members (study_id, user_id, role) values ('{study_a}', '{outsider}', 'viewer')$t$,
          'error=42501'),
        (604, '6. Role escalation', 'researcher cannot change another membership', 'researcher_a', null,
          $t$update public.study_members set role = 'admin' where id = '{m_viewer_a}'$t$, 'affected=0'),
        (605, '6. Role escalation', 'a user cannot add themselves to a study', 'outsider', null,
          $t$insert into public.study_members (study_id, user_id, role) values ('{study_a}', '{outsider}', 'admin')$t$,
          'error=42501'),
        (606, '6. Role escalation', 'administrator cannot add a second membership for themselves in another study', 'admin_a', null,
          $t$insert into public.study_members (study_id, user_id, role) values ('{study_b}', '{admin_a}', 'admin')$t$,
          'error=42501'),
        (607, '6. Role escalation', 'suspended member reads nothing', 'suspended_a', null,
          $t$select (select count(*) from public.participants) + (select count(*) from public.sessions)
                  + (select count(*) from public.studies)$t$, 'count=0'),
        (608, '6. Role escalation', 'suspended member cannot write', 'suspended_a', null,
          $t$insert into public.tasks (study_id, title, category) values ('{study_a}', 'rls test', 'mapping')$t$, 'error=42501'),
        (609, '6. Role escalation', 'suspended member cannot reactivate their membership', 'suspended_a', null,
          $t$update public.study_members set status = 'active' where user_id = '{suspended_a}'$t$, 'affected=0'),
        (610, '6. Role escalation', 'suspended member still sees their own membership row only', 'suspended_a', null,
          $t$select count(*) from public.study_members$t$, 'count=1'),
        (611, '6. Role escalation', 'a user from anonymous sign-in reads nothing, even with a membership', 'anonymous_a', null,
          $t$select (select count(*) from public.participants) + (select count(*) from public.studies)$t$, 'count=0'),
        (612, '6. Role escalation', 'a user from anonymous sign-in cannot write', 'anonymous_a', null,
          $t$insert into public.tasks (study_id, title, category) values ('{study_a}', 'rls test', 'mapping')$t$, 'error=42501'),
        (613, '6. Role escalation', 'administrator changes the role of another member', 'admin_a', null,
          $t$update public.study_members set role = 'researcher' where id = '{m_viewer_a}'$t$, 'affected=1'),
        (614, '6. Role escalation', 'administrator suspends another member', 'admin_a', null,
          $t$update public.study_members set status = 'suspended' where id = '{m_researcher_a}'$t$, 'affected=1'),
        (615, '6. Role escalation', 'administrator adds a member', 'admin_a', null,
          $t$insert into public.study_members (study_id, user_id, role, researcher_code) values ('{study_a}', '{outsider}', 'viewer', 'RA-09')$t$,
          'affected=1'),
        (616, '6. Role escalation', 'a membership cannot be reassigned to another user', 'admin_a', null,
          $t$update public.study_members set user_id = '{outsider}' where id = '{m_viewer_a}'$t$, 'error=42501'),
        (617, '6. Role escalation', 'administrator cannot remove a membership physically', 'admin_a', null,
          $t$delete from public.study_members where id = '{m_viewer_a}'$t$, 'error=42501'),
        (618, '6. Role escalation', 'the data classification of a study cannot be changed through the API', 'admin_a', null,
          $t$update public.studies set data_origin = 'study' where id = '{study_a}'$t$, 'error=42501'),
        (619, '6. Role escalation', 'administrator renames the study', 'admin_a', null,
          $t$update public.studies set name = 'rls-test-renamed-{study_a}' where id = '{study_a}'$t$, 'affected=1'),
        (620, '6. Role escalation', 'administrator archives a participant; time and actor are set by the server', 'admin_a', null,
          $t$with changed as (
               update public.participants set archived_at = timestamptz '2001-01-01', archived_by = '{viewer_a}' where id = '{child_a}'
               returning archived_at, archived_by)
             select count(*) from changed where archived_at > timestamptz '2001-01-02' and archived_by = '{admin_a}'$t$, 'count=1'),
        (621, '6. Role escalation', 'administrator restores an archived record', 'admin_a',
          $t$update public.tasks set archived_at = now() where id = '{task_a}'$t$,
          $t$with changed as (
               update public.tasks set archived_at = null where id = '{task_a}' returning archived_at, archived_by)
             select count(*) from changed where archived_at is null and archived_by is null$t$, 'count=1'),
        (622, '6. Role escalation', 'an archived study is read-only', 'admin_a',
          $t$update public.studies set archived_at = now() where id = '{study_a}'$t$,
          $t$insert into public.tasks (study_id, title, category) values ('{study_a}', 'rls test', 'mapping')$t$, 'error=42501'),
        (623, '6. Role escalation', 'administrator maintains the story catalogue', 'admin_a', null,
          $t$insert into public.stories (study_id, code, title_he, title_en) values ('{study_a}', 'second_story', 'סיפור נוסף', 'Second story')$t$,
          'affected=1'),

        -- ---------------------------------------------------------------- 7
        (700, '7. Audit log', 'a change through the API is recorded with actor, action, entity and record', 'admin_a', null,
          $t$select count(*) from public.audit_log
             where entity_type = 'participants' and record_id = '{child_a2}' and action = 'update'
               and actor_id = '{researcher_a}' and actor_db_role = 'authenticated'
               and study_id = '{study_a}' and record_version = 2 and changed_columns = array['status']$t$, 'count=1'),
        (701, '7. Audit log', 'inserts are recorded, including the conditions created by the database', 'admin_a', null,
          $t$select count(*) from public.audit_log
             where action = 'insert' and study_id = '{study_a}'
               and (record_id = '{session_a}' or record_id = '{cond_a_hebrew}' or record_id = '{recording_a}')$t$, 'count=3'),
        (702, '7. Audit log', 'no research value is stored: details exist for memberships only', 'admin_a', null,
          $t$select count(*) from public.audit_log where details is not null and entity_type <> 'study_members'$t$, 'count=0'),
        (703, '7. Audit log', 'archiving is recorded as its own action', 'admin_a',
          $t$update public.recordings set archived_at = now() where id = '{recording_a}'$t$,
          $t$select count(*) from public.audit_log
             where entity_type = 'recordings' and record_id = '{recording_a}' and action = 'archive' and actor_id = '{admin_a}'$t$,
          'count=1'),
        (704, '7. Audit log', 'a role change is recorded with the old and the new role', 'admin_a',
          $t$update public.study_members set role = 'researcher' where id = '{m_viewer_a}'$t$,
          $t$select count(*) from public.audit_log
             where entity_type = 'study_members' and record_id = '{m_viewer_a}' and action = 'update'
               and details -> 'role' ->> 'from' = 'viewer' and details -> 'role' ->> 'to' = 'researcher'$t$, 'count=1'),
        (705, '7. Audit log', 'researcher does not see the audit log', 'researcher_a', null,
          $t$select count(*) from public.audit_log$t$, 'count=0'),
        (706, '7. Audit log', 'administrator cannot insert an audit entry', 'admin_a', null,
          $t$insert into public.audit_log (study_id, actor_id, actor_db_role, action, entity_type, record_id)
             values ('{study_a}', '{viewer_a}', 'authenticated', 'update', 'participants', '{child_a}')$t$, 'error=42501'),
        (707, '7. Audit log', 'administrator cannot update an audit entry', 'admin_a', null,
          $t$update public.audit_log set actor_id = '{viewer_a}'$t$, 'error=42501'),
        (708, '7. Audit log', 'administrator cannot delete audit entries', 'admin_a', null,
          $t$delete from public.audit_log where study_id = '{study_a}'$t$, 'error=42501'),
        (709, '7. Audit log', 'researcher cannot insert an audit entry', 'researcher_a', null,
          $t$insert into public.audit_log (study_id, actor_db_role, action, entity_type, record_id)
             values ('{study_a}', 'authenticated', 'update', 'participants', '{child_a}')$t$, 'error=42501'),
        (710, '7. Audit log', 'the server-side role cannot insert an audit entry', 'service_role', null,
          $t$insert into public.audit_log (study_id, actor_db_role, action, entity_type, record_id)
             values ('{study_a}', 'service_role', 'update', 'participants', '{child_a}')$t$, 'error=42501'),
        (711, '7. Audit log', 'the server-side role cannot delete audit entries', 'service_role', null,
          $t$delete from public.audit_log where study_id = '{study_a}'$t$, 'error=42501'),
        (712, '7. Audit log', 'audit entries cannot be updated even by the database owner', 'owner', null,
          $t$update public.audit_log set action = 'insert' where study_id = '{study_a}'$t$, 'error=42501'),
        (713, '7. Audit log', 'audit entries cannot be deleted even by the database owner', 'owner', null,
          $t$delete from public.audit_log where study_id = '{study_a}'$t$, 'error=42501'),
        (714, '7. Audit log', 'the audit log cannot be truncated even by the database owner', 'owner', null,
          $t$truncate table public.audit_log$t$, 'error=42501'),
        (715, '7. Audit log', 'the server-side role cannot delete research records', 'service_role', null,
          $t$delete from public.participants where id = '{child_a2}'$t$, 'error=42501'),

        -- ---------------------------------------------------------------- 8
        (800, '8. Invalid relationships', 'a session cannot point at a child of another study', 'owner', null,
          $t$insert into public.sessions (study_id, participant_id, sequence_number) values ('{study_a}', '{child_b}', 9)$t$,
          'error=23503'),
        (801, '8. Invalid relationships', 'the same is refused for a researcher who may write to the study', 'researcher_a', null,
          $t$insert into public.sessions (study_id, participant_id, sequence_number) values ('{study_a}', '{child_b}', 9)$t$,
          'error=23503'),
        (802, '8. Invalid relationships', 'a session cannot belong to a caregiver record', 'owner', null,
          $t$insert into public.sessions (study_id, participant_id, sequence_number) values ('{study_a}', '{caregiver_a}', 1)$t$,
          'error=23503'),
        (803, '8. Invalid relationships', 'a session cannot declare its participant a caregiver', 'owner', null,
          $t$insert into public.sessions (study_id, participant_id, participant_role, sequence_number)
             values ('{study_a}', '{caregiver_a}', 'caregiver', 1)$t$, 'error=23514'),
        (804, '8. Invalid relationships', 'a recording cannot point at a session of another study', 'owner', null,
          $t$insert into public.recordings (study_id, session_id, availability) values ('{study_a}', '{session_b}', 'available')$t$,
          'error=23503'),
        (805, '8. Invalid relationships', 'a recording cannot point at a condition of another session', 'owner', null,
          $t$insert into public.recordings (study_id, session_id, condition_id, availability)
             values ('{study_a}', '{session_a}', '{cond_a2_hebrew}', 'available')$t$, 'error=23503'),
        (806, '8. Invalid relationships', 'a recording cannot point at a condition of another study', 'owner', null,
          $t$update public.recordings set condition_id = '{cond_b_hebrew}' where id = '{recording_a}'$t$, 'error=23503'),
        (807, '8. Invalid relationships', 'a condition cannot use a story of another study', 'owner', null,
          $t$update public.experimental_conditions set story_id = '{story_b}' where id = '{cond_a_hebrew}'$t$, 'error=23503'),
        (808, '8. Invalid relationships', 'a questionnaire cannot be linked to a session of another child', 'owner', null,
          $t$insert into public.questionnaires (study_id, participant_id, session_id) values ('{study_a}', '{child_a}', '{session_a2}')$t$,
          'error=23503'),
        (809, '8. Invalid relationships', 'a questionnaire cannot belong to a caregiver record', 'owner', null,
          $t$insert into public.questionnaires (study_id, participant_id) values ('{study_a}', '{caregiver_a}')$t$, 'error=23503'),
        (810, '8. Invalid relationships', 'a session cannot name a researcher of another study', 'owner', null,
          $t$update public.sessions set researcher_member_id = '{m_admin_b}' where id = '{session_a}'$t$, 'error=23503'),
        (811, '8. Invalid relationships', 'a task cannot be assigned to a member of another study', 'owner', null,
          $t$insert into public.tasks (study_id, title, category, assignee_member_id) values ('{study_a}', 'rls test', 'mapping', '{m_admin_b}')$t$,
          'error=23503'),
        (812, '8. Invalid relationships', 'a task cannot be linked to a recording of another study', 'owner', null,
          $t$insert into public.tasks (study_id, title, category, recording_id) values ('{study_a}', 'rls test', 'mapping', '{recording_b}')$t$,
          'error=23503'),
        (813, '8. Invalid relationships', 'a membership requires an existing user profile', 'owner', null,
          $t$insert into public.study_members (study_id, user_id, role) values ('{study_a}', '{new_id}', 'viewer')$t$, 'error=23503'),
        (814, '8. Invalid relationships', 'a participant with sessions cannot be deleted, even by the owner', 'owner', null,
          $t$delete from public.participants where id = '{child_a}'$t$, 'error=23503'),

        -- ---------------------------------------------------------------- 9
        (900, '9. Data integrity', 'a participant code is unique within a study', 'owner', null,
          $t$insert into public.participants (study_id, participant_code, dyad_code, sex, language_exposure)
             values ('{study_a}', '007', 'D-901', 'unknown', '[]')$t$, 'error=23505'),
        (901, '9. Data integrity', 'codes 007 and 7 are different codes; nothing is normalised', 'owner',
          $t$insert into public.participants (study_id, participant_code, dyad_code, sex, language_exposure)
             values ('{study_a}', '7', 'D-902', 'unknown', '[]')$t$,
          $t$select count(*) from public.participants where study_id = '{study_a}' and participant_code in ('007', '7')$t$, 'count=2'),
        (902, '9. Data integrity', 'the same code may exist in two studies', 'owner', null,
          $t$select count(*) from public.participants where participant_code = '007' and study_id in ('{study_a}', '{study_b}')$t$,
          'count=2'),
        (903, '9. Data integrity', 'a child requires a participant code', 'owner', null,
          $t$insert into public.participants (study_id, dyad_code, sex, language_exposure) values ('{study_a}', 'D-903', 'unknown', '[]')$t$,
          'error=23514'),
        (904, '9. Data integrity', 'a caregiver record carries no code', 'owner', null,
          $t$insert into public.participants (study_id, role, participant_code, dyad_code) values ('{study_a}', 'caregiver', 'C-1', 'D-A2')$t$,
          'error=23514'),
        (905, '9. Data integrity', 'a participant code cannot contain free text', 'owner', null,
          $t$insert into public.participants (study_id, participant_code, dyad_code, sex, language_exposure)
             values ('{study_a}', 'two words', 'D-905', 'unknown', '[]')$t$, 'error=23514'),
        (906, '9. Data integrity', 'a dyad holds one child only', 'owner', null,
          $t$insert into public.participants (study_id, participant_code, dyad_code, sex, language_exposure)
             values ('{study_a}', '906', 'D-A1', 'unknown', '[]')$t$, 'error=23505'),
        (907, '9. Data integrity', 'language exposure above 100 percent is refused', 'owner', null,
          $t$update public.participants set language_exposure = '[{"language": "he", "percent": 150}]' where id = '{child_a}'$t$,
          'error=23514'),
        (908, '9. Data integrity', 'language exposure accepts no additional keys', 'owner', null,
          $t$update public.participants set language_exposure = '[{"language": "he", "percent": 50, "note": "x"}]' where id = '{child_a}'$t$,
          'error=23514'),
        (909, '9. Data integrity', 'a session has one condition per type', 'owner', null,
          $t$insert into public.experimental_conditions (study_id, session_id, condition_type) values ('{study_a}', '{session_a}', 'hebrew')$t$,
          'error=23505'),
        (910, '9. Data integrity', 'an unknown condition type is refused', 'owner', null,
          $t$insert into public.experimental_conditions (study_id, session_id, condition_type) values ('{study_a}', '{session_a}', 'arabic')$t$,
          'error=23514'),
        (911, '9. Data integrity', 'an unknown recording status is refused', 'owner', null,
          $t$update public.recordings set mapping_status = 'done' where id = '{recording_a}'$t$, 'error=23514'),
        (912, '9. Data integrity', 'an unknown quality flag is refused', 'owner', null,
          $t$update public.recordings set quality_flags = array['blurry'] where id = '{recording_a}'$t$, 'error=23514'),
        (913, '9. Data integrity', 'a negative raw score is refused', 'owner', null,
          $t$update public.questionnaires set vocabulary_score = -1 where id = '{questionnaire_a}'$t$, 'error=23514'),
        (914, '9. Data integrity', 'an unknown questionnaire type is refused', 'owner', null,
          $t$update public.questionnaires set questionnaire_type = 'OTHER' where id = '{questionnaire_a}'$t$, 'error=23514'),
        (915, '9. Data integrity', 'an unknown role is refused', 'owner', null,
          $t$update public.study_members set role = 'owner' where id = '{m_viewer_a}'$t$, 'error=23514'),
        (916, '9. Data integrity', 'a user has one membership per study', 'owner', null,
          $t$insert into public.study_members (study_id, user_id, role) values ('{study_a}', '{viewer_a}', 'researcher')$t$,
          'error=23505'),
        (917, '9. Data integrity', 'the session number is unique per child', 'owner', null,
          $t$insert into public.sessions (study_id, participant_id, sequence_number) values ('{study_a}', '{child_a}', 1)$t$,
          'error=23505'),
        (918, '9. Data integrity', 'the server-side role writes research records without DELETE', 'service_role', null,
          $t$insert into public.tasks (study_id, title, category) values ('{study_a}', 'rls test server', 'sessions')$t$, 'affected=1'),
        (919, '9. Data integrity', 'the structured quality flags of migration 0005 are accepted', 'researcher_a', null,
          $t$update public.recordings
             set quality_flags = array['glasses_removed', 'book_partially_visible', 'tracking_interrupted',
                                       'incomplete_reading', 'manual_review_required', 'short_duration']
             where id = '{recording_a}'$t$, 'affected=1'),
        (920, '9. Data integrity', 'a quality flag outside the vocabulary is refused', 'researcher_a', null,
          $t$update public.recordings set quality_flags = array['excluded_from_research'] where id = '{recording_a}'$t$,
          'error=23514'),
        (921, '9. Data integrity', 'migration 0006: the unique index on Pupil Cloud identifiers exists as specified', 'owner', null,
          $t$select count(*) from pg_indexes where schemaname = 'public' and tablename = 'recordings' and indexname = 'recordings_pupil_cloud_recording_unique' and indexdef like 'CREATE UNIQUE INDEX%(study_id, lower(pupil_cloud_recording_id))%WHERE ((pupil_cloud_recording_id IS NOT NULL) AND (archived_at IS NULL))'$t$,
          'count=1'),
        (922, '9. Data integrity', 'a Pupil Cloud identifier cannot be linked twice in a study', 'researcher_a', null,
          $t$insert into public.recordings (study_id, session_id, condition_id, pupil_cloud_recording_id, availability) values ('{study_a}', '{session_a}', '{cond_a_english}', 'rls-test-rec-a', 'available')$t$,
          'error=23505'),
        (923, '9. Data integrity', 'the same Pupil Cloud identifier in capitals is a duplicate', 'researcher_a', null,
          $t$insert into public.recordings (study_id, session_id, condition_id, pupil_cloud_recording_id, availability) values ('{study_a}', '{session_a}', '{cond_a_english}', 'RLS-TEST-REC-A', 'available')$t$,
          'error=23505'),
        (924, '9. Data integrity', 'another study may reference the same Pupil Cloud identifier', 'owner', null,
          $t$insert into public.recordings (study_id, session_id, condition_id, pupil_cloud_recording_id, availability) values ('{study_b}', '{session_b}', null, 'rls-test-rec-a', 'available')$t$,
          'affected=1'),
        (925, '9. Data integrity', 'references without a Pupil Cloud identifier are not limited', 'owner', null,
          $t$insert into public.recordings (study_id, session_id, condition_id, pupil_cloud_recording_id, availability) values ('{study_a}', '{session_a}', '{cond_a_english}', null, 'missing'), ('{study_a}', '{session_a}', '{cond_a_english}', null, 'missing')$t$,
          'affected=2'),
        (926, '9. Data integrity', 'an archived reference does not block a corrected one', 'owner',
          $t$update public.recordings set archived_at = now() where id = '{recording_a}'$t$,
          $t$insert into public.recordings (study_id, session_id, condition_id, pupil_cloud_recording_id, availability) values ('{study_a}', '{session_a}', '{cond_a_english}', 'rls-test-rec-a', 'available')$t$,
          'affected=1'),
        (927, '9. Data integrity', 'restoring an archived reference whose identifier is in use again is refused', 'owner',
          $t$update public.recordings set archived_at = now() where id = '{recording_a}'; insert into public.recordings (study_id, session_id, condition_id, pupil_cloud_recording_id, availability) values ('{study_a}', '{session_a}', '{cond_a_english}', 'rls-test-rec-a', 'available')$t$,
          $t$update public.recordings set archived_at = null where id = '{recording_a}'$t$,
          'error=23505'),

        -- ---------------------------------------------------------------- 10
        (1000, '10. Saving changes', 'save_study_changes is SECURITY INVOKER with an empty search_path', 'owner', null,
          $t$select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'save_study_changes' and not p.prosecdef and coalesce(p.proconfig @> array['search_path=""'], false)$t$, 'count=1'),
        (1001, '10. Saving changes', 'only authenticated may execute save_study_changes (not public, anon or service_role)', 'owner', null,
          $t$select (select count(*) from unnest(array['anon', 'service_role']) as r where has_function_privilege(r, 'public.save_study_changes(uuid, jsonb)', 'execute')) + (select count(*) from aclexplode((select p.proacl from pg_proc p where p.oid = 'public.save_study_changes(uuid, jsonb)'::regprocedure)) as a where a.grantee = 0) + (not has_function_privilege('authenticated', 'public.save_study_changes(uuid, jsonb)', 'execute'))::integer$t$, 'count=0'),
        (1002, '10. Saving changes', 'anon cannot call save_study_changes', 'anon', null,
          $t$select public.save_study_changes('{study_a}', '[{"entity": "task", "kind": "create", "id": "{new_id}", "values": {"title": "rls test", "category": "mapping", "status": "open"}}]')$t$, 'error=42501'),
        (1003, '10. Saving changes', 'a viewer cannot save changes', 'viewer_a', null,
          $t$select public.save_study_changes('{study_a}', '[{"entity": "task", "kind": "create", "id": "{new_id}", "values": {"title": "rls test", "category": "mapping", "status": "open"}}]')$t$, 'error=42501'),
        (1004, '10. Saving changes', 'a non-member cannot save changes', 'outsider', null,
          $t$select public.save_study_changes('{study_a}', '[{"entity": "task", "kind": "create", "id": "{new_id}", "values": {"title": "rls test", "category": "mapping", "status": "open"}}]')$t$, 'error=42501'),
        (1005, '10. Saving changes', 'a suspended member cannot save changes', 'suspended_a', null,
          $t$select public.save_study_changes('{study_a}', '[{"entity": "task", "kind": "create", "id": "{new_id}", "values": {"title": "rls test", "category": "mapping", "status": "open"}}]')$t$, 'error=42501'),
        (1006, '10. Saving changes', 'an anonymous user with a membership cannot save changes', 'anonymous_a', null,
          $t$select public.save_study_changes('{study_a}', '[{"entity": "task", "kind": "create", "id": "{new_id}", "values": {"title": "rls test", "category": "mapping", "status": "open"}}]')$t$, 'error=42501'),
        (1007, '10. Saving changes', 'the researcher of study A cannot save in study B, where they are a viewer', 'researcher_a', null,
          $t$select public.save_study_changes('{study_b}', '[{"entity": "task", "kind": "create", "id": "{new_id}", "values": {"title": "rls test", "category": "mapping", "status": "open"}}]')$t$, 'error=42501'),
        (1008, '10. Saving changes', 'a researcher creates a task, stamped with their user and version 1', 'researcher_a', $t$select public.save_study_changes('{study_a}', '[{"entity": "task", "kind": "create", "id": "{new_id}", "values": {"title": "rls test", "category": "mapping", "status": "open"}}]')$t$,
          $t$select count(*) from public.tasks where id = '{new_id}' and study_id = '{study_a}' and created_by = '{researcher_a}' and version = 1$t$, 'count=1'),
        (1009, '10. Saving changes', 'a child and the caregiver record are created in one call', 'researcher_a', $t$select public.save_study_changes('{study_a}', '[{"entity": "participant", "kind": "create", "id": "{new_id}", "values": {"role": "child", "participant_code": "N-1001", "dyad_code": "D-NEW", "family_code": null, "sex": "female", "language_exposure": [{"language": "he", "percent": 100}], "status": "registered", "registered_on": "2026-02-01"}}, {"entity": "participant", "kind": "create", "id": "{new_id2}", "values": {"role": "caregiver", "participant_code": null, "dyad_code": "D-NEW", "family_code": null, "sex": null, "language_exposure": null, "status": "registered", "registered_on": "2026-02-01"}}]')$t$,
          $t$select count(*) from public.participants where study_id = '{study_a}' and dyad_code = 'D-NEW'$t$, 'count=2'),
        (1010, '10. Saving changes', 'an update with the current version is saved and raises the version', 'researcher_a', $t$select public.save_study_changes('{study_a}', '[{"entity": "participant", "kind": "update", "id": "{child_a}", "version": 1, "values": {"participant_code": "007", "family_code": "F-A1", "sex": "male", "language_exposure": [{"language": "he", "percent": 70}, {"language": "en", "percent": null}], "status": "active", "registered_on": null, "archived": false}}]')$t$,
          $t$select count(*) from public.participants where id = '{child_a}' and sex = 'male' and version = 2 and updated_by = '{researcher_a}'$t$, 'count=1'),
        (1011, '10. Saving changes', 'an update based on an outdated version is refused (no silent overwrite)', 'researcher_a', null,
          $t$select public.save_study_changes('{study_a}', '[{"entity": "participant", "kind": "update", "id": "{child_a}", "version": 5, "values": {"participant_code": "007", "family_code": "F-A1", "sex": "male", "language_exposure": [{"language": "he", "percent": 70}, {"language": "en", "percent": null}], "status": "active", "registered_on": null, "archived": false}}]')$t$, 'error=RLC01'),
        (1012, '10. Saving changes', 'a refused change set leaves no partial change behind', 'researcher_a', $t$do $d$ begin perform public.save_study_changes('{study_a}', '[{"entity": "task", "kind": "create", "id": "{new_id}", "values": {"title": "rls test", "category": "mapping", "status": "open"}}, {"entity": "participant", "kind": "update", "id": "{child_a}", "version": 5, "values": {"participant_code": "007", "family_code": "F-A1", "sex": "male", "language_exposure": [{"language": "he", "percent": 70}, {"language": "en", "percent": null}], "status": "active", "registered_on": null, "archived": false}}]'); exception when sqlstate 'RLC01' then null; end $d$$t$,
          $t$select count(*) from public.tasks where id = '{new_id}'$t$, 'count=0'),
        (1013, '10. Saving changes', 'a record of another study cannot be changed through this study', 'researcher_a', null,
          $t$select public.save_study_changes('{study_a}', '[{"entity": "participant", "kind": "update", "id": "{child_b}", "version": 1, "values": {"participant_code": "007", "family_code": null, "sex": "male", "language_exposure": [], "status": "active", "registered_on": null, "archived": false}}]')$t$, 'error=RLN01'),
        (1014, '10. Saving changes', 'a researcher cannot archive a participant through save_study_changes', 'researcher_a', null,
          $t$select public.save_study_changes('{study_a}', '[{"entity": "participant", "kind": "update", "id": "{child_a}", "version": 1, "values": {"participant_code": "007", "family_code": "F-A1", "sex": "male", "language_exposure": [{"language": "he", "percent": 70}, {"language": "en", "percent": null}], "status": "active", "registered_on": null, "archived": true}}]')$t$, 'error=42501'),
        (1015, '10. Saving changes', 'an administrator archives a participant; time and actor are set by the server', 'admin_a', $t$select public.save_study_changes('{study_a}', '[{"entity": "participant", "kind": "update", "id": "{child_a}", "version": 1, "values": {"participant_code": "007", "family_code": "F-A1", "sex": "male", "language_exposure": [{"language": "he", "percent": 70}, {"language": "en", "percent": null}], "status": "active", "registered_on": null, "archived": true}}]')$t$,
          $t$select count(*) from public.participants where id = '{child_a}' and archived_at is not null and archived_by = '{admin_a}'$t$, 'count=1'),
        (1016, '10. Saving changes', 'an administrator archives a recording reference instead of deleting it', 'admin_a', $t$select public.save_study_changes('{study_a}', '[{"entity": "recording", "kind": "archive", "id": "{recording_a}", "version": 1}]')$t$,
          $t$select count(*) from public.recordings where id = '{recording_a}' and archived_at is not null$t$, 'count=1'),
        (1017, '10. Saving changes', 'a researcher cannot archive a recording', 'researcher_a', null,
          $t$select public.save_study_changes('{study_a}', '[{"entity": "recording", "kind": "archive", "id": "{recording_a}", "version": 1}]')$t$, 'error=42501'),
        (1018, '10. Saving changes', 'a new session and the observed values of its conditions are saved together', 'researcher_a', $t$select public.save_study_changes('{study_a}', '[{"entity": "session", "kind": "create", "id": "{new_id}", "values": {"participant_id": "{child_a2}", "sequence_number": 2, "status": "completed", "experiment_date": "2026-02-02", "age_months": 30.5, "researcher_member_id": "{m_researcher_a}", "protocol_version": "1.0", "assigned_order": "A", "participation": "partial", "completion_reason": "ended_early", "interruption_reasons": ["child_fatigue"]}}, {"entity": "condition", "kind": "initialize", "values": {"session_id": "{new_id}", "condition_type": "hebrew", "story_id": "{story_a}", "printed_language": "hebrew", "presentation_order": 2, "participation": "full", "spreads_presented": 12, "interruption_reason": null}}]')$t$,
          $t$select count(*) from public.experimental_conditions c join public.sessions s on s.id = c.session_id where c.session_id = '{new_id}' and c.condition_type = 'hebrew' and c.participation = 'full' and c.spreads_presented = 12 and s.interruption_reasons = array['child_fatigue']$t$, 'count=1'),
        (1019, '10. Saving changes', 'the new session still has exactly three condition rows', 'researcher_a', $t$select public.save_study_changes('{study_a}', '[{"entity": "session", "kind": "create", "id": "{new_id}", "values": {"participant_id": "{child_a2}", "sequence_number": 2, "status": "completed", "experiment_date": "2026-02-02", "age_months": 30.5, "researcher_member_id": "{m_researcher_a}", "protocol_version": "1.0", "assigned_order": "A", "participation": "partial", "completion_reason": "ended_early", "interruption_reasons": ["child_fatigue"]}}, {"entity": "condition", "kind": "initialize", "values": {"session_id": "{new_id}", "condition_type": "hebrew", "story_id": "{story_a}", "printed_language": "hebrew", "presentation_order": 2, "participation": "full", "spreads_presented": 12, "interruption_reason": null}}]')$t$,
          $t$select count(*) from public.experimental_conditions where session_id = '{new_id}'$t$, 'count=3'),
        (1020, '10. Saving changes', 'conditions of an existing session cannot be initialised without a version', 'researcher_a', null,
          $t$select public.save_study_changes('{study_a}', '[{"entity": "condition", "kind": "initialize", "values": {"session_id": "{session_a2}", "condition_type": "hebrew", "story_id": "{story_a}", "printed_language": "hebrew", "presentation_order": 2, "participation": "full", "spreads_presented": 12, "interruption_reason": null}}]')$t$, 'error=22023'),
        (1021, '10. Saving changes', 'a condition is updated with its current version', 'researcher_a', $t$select public.save_study_changes('{study_a}', '[{"entity": "condition", "kind": "update", "id": "{cond_a2_english}", "version": 1, "values": {"story_id": "{story_a}", "printed_language": "english", "presentation_order": 3, "participation": "none", "spreads_presented": 0, "interruption_reason": "refused_glasses"}}]')$t$,
          $t$select count(*) from public.experimental_conditions where id = '{cond_a2_english}' and spreads_presented = 0 and version = 2$t$, 'count=1'),
        (1022, '10. Saving changes', 'a duplicate participant code rolls the change set back', 'researcher_a', null,
          $t$select public.save_study_changes('{study_a}', '[{"entity": "participant", "kind": "create", "id": "{new_id}", "values": {"role": "child", "participant_code": "007", "dyad_code": "D-NEW", "family_code": null, "sex": "female", "language_exposure": [{"language": "he", "percent": 100}], "status": "registered", "registered_on": "2026-02-01"}}]')$t$, 'error=23505'),
        (1023, '10. Saving changes', 'an unknown operation is refused', 'researcher_a', null,
          $t$select public.save_study_changes('{study_a}', '[{"entity": "participant", "kind": "delete", "id": "{child_a}", "version": 1}]')$t$, 'error=22023'),
        (1024, '10. Saving changes', 'an update without a version is refused', 'researcher_a', null,
          $t$select public.save_study_changes('{study_a}', '[{"entity": "task", "kind": "update", "id": "{task_a}", "values": {"title": "x", "category": "mapping", "status": "open"}}]')$t$, 'error=22023'),
        (1025, '10. Saving changes', 'an empty change set is refused', 'researcher_a', null,
          $t$select public.save_study_changes('{study_a}', '[]')$t$, 'error=22023'),
        (1026, '10. Saving changes', 'the role of a participant cannot be changed through an update', 'researcher_a', $t$select public.save_study_changes('{study_a}', '[{"entity": "participant", "kind": "update", "id": "{child_a}", "version": 1, "values": {"role": "caregiver", "participant_code": "007", "family_code": "F-A1", "sex": "male", "language_exposure": [{"language": "he", "percent": 70}, {"language": "en", "percent": null}], "status": "active", "registered_on": null, "archived": false}}]')$t$,
          $t$select count(*) from public.participants where id = '{child_a}' and role = 'child'$t$, 'count=1'),
        (1027, '10. Saving changes', 'study_id in the payload is ignored: rows always belong to the called study', 'researcher_a', $t$select public.save_study_changes('{study_a}', '[{"entity": "task", "kind": "create", "id": "{new_id}", "values": {"study_id": "{study_b}", "title": "rls test", "category": "mapping", "status": "open"}}]')$t$,
          $t$select count(*) from public.tasks where id = '{new_id}' and study_id = '{study_a}'$t$, 'count=1'),
        (1028, '10. Saving changes', 'a recording cannot point at a condition of another session', 'researcher_a', null,
          $t$select public.save_study_changes('{study_a}', '[{"entity": "recording", "kind": "create", "id": "{new_id}", "values": {"session_id": "{session_a2}", "condition_id": "{cond_a_hebrew}", "pupil_cloud_recording_id": null, "duration_seconds": null, "availability": "missing", "quality_review": "not_reviewed", "mapping_status": "not_started", "aoi_status": "not_started", "quality_flags": []}}]')$t$, 'error=23503'),
        (1029, '10. Saving changes', 'a task cannot be linked to a participant of another study', 'researcher_a', null,
          $t$select public.save_study_changes('{study_a}', '[{"entity": "task", "kind": "create", "id": "{new_id}", "values": {"title": "rls test", "category": "mapping", "status": "open", "participant_id": "{child_b}"}}]')$t$, 'error=23503'),
        (1030, '10. Saving changes', 'an unknown status value is refused by the constraints', 'researcher_a', null,
          $t$select public.save_study_changes('{study_a}', '[{"entity": "task", "kind": "create", "id": "{new_id}", "values": {"title": "rls test", "category": "mapping", "status": "later"}}]')$t$, 'error=23514'),
        (1031, '10. Saving changes', 'a questionnaire update with the current version keeps raw scores as entered', 'researcher_a', $t$select public.save_study_changes('{study_a}', '[{"entity": "questionnaire", "kind": "update", "id": "{questionnaire_a}", "version": 1, "values": {"questionnaire_version": "1.0", "status": "completed", "completed_on": "2026-02-03", "vocabulary_score": 41.5, "grammatical_complexity_score": null, "language_use_score": 0}}]')$t$,
          $t$select count(*) from public.questionnaires where id = '{questionnaire_a}' and vocabulary_score = 41.5 and grammatical_complexity_score is null and language_use_score = 0$t$, 'count=1'),
        (1032, '10. Saving changes', 'the audit log records a change made through save_study_changes', 'admin_a', $t$select public.save_study_changes('{study_a}', '[{"entity": "task", "kind": "update", "id": "{task_a}", "version": 1, "values": {"title": "rls test task", "category": "mapping", "status": "done", "due_on": null, "assignee_member_id": null, "participant_id": "{child_a}", "recording_id": null}}]')$t$,
          $t$select count(*) from public.audit_log where record_id = '{task_a}' and action = 'update' and actor_id = '{admin_a}' and changed_columns = array['status']$t$, 'count=1'),
        (1033, '10. Saving changes', 'a second reference to a linked Pupil Cloud recording rolls the change set back', 'researcher_a', null,
          $t$select public.save_study_changes('{study_a}', '[{"entity": "task", "kind": "create", "id": "{new_id2}", "values": {"title": "rls test", "category": "mapping", "status": "open"}}, {"entity": "recording", "kind": "create", "id": "{new_id}", "values": {"session_id": "{session_a}", "condition_id": "{cond_a_english}", "pupil_cloud_recording_id": "rls-test-rec-a", "duration_seconds": null, "availability": "available", "quality_review": "not_reviewed", "mapping_status": "not_started", "aoi_status": "not_started", "quality_flags": []}}]')$t$,
          'error=23505'),
        (1034, '10. Saving changes', 'after a refused duplicate nothing of the change set remains', 'researcher_a',
          $t$do $d$ begin perform public.save_study_changes('{study_a}', '[{"entity": "task", "kind": "create", "id": "{new_id2}", "values": {"title": "rls test", "category": "mapping", "status": "open"}}, {"entity": "recording", "kind": "create", "id": "{new_id}", "values": {"session_id": "{session_a}", "condition_id": "{cond_a_english}", "pupil_cloud_recording_id": "rls-test-rec-a", "duration_seconds": null, "availability": "available", "quality_review": "not_reviewed", "mapping_status": "not_started", "aoi_status": "not_started", "quality_flags": []}}]'); exception when unique_violation then null; end $d$$t$,
          $t$select count(*) from public.tasks where id = '{new_id2}'$t$, 'count=0'),
        -- ---------------------------------------------------------------- 11 (migration 0007)
        (1100, '11. Classification (0007)', 'recordings.recorded_at exists as a nullable timestamptz', 'owner', null,
          $t$select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'recordings' and column_name = 'recorded_at' and data_type = 'timestamp with time zone' and is_nullable = 'YES'$t$, 'count=1'),
        (1101, '11. Classification (0007)', 'a researcher links an unclassified recording with its start time', 'researcher_a', $t$select public.save_study_changes('{study_a}', '[{"entity": "recording", "kind": "create", "id": "{new_id}", "values": {"session_id": "{session_a}", "condition_id": null, "pupil_cloud_recording_id": "44444444-4444-4444-8444-4444444444aa", "recorded_at": "2026-01-11T07:15:30.123456Z", "duration_seconds": 95.5, "availability": "available", "quality_review": "not_reviewed", "mapping_status": "not_started", "aoi_status": "not_started", "quality_flags": []}}]')$t$,
          $t$select count(*) from public.recordings where id = '{new_id}' and condition_id is null and recorded_at = timestamptz '2026-01-11 07:15:30.123456+00' and duration_seconds = 95.500$t$, 'count=1'),
        (1102, '11. Classification (0007)', 'several unclassified recordings may share one session', 'researcher_a', $t$select public.save_study_changes('{study_a}', '[{"entity": "recording", "kind": "create", "id": "{new_id}", "values": {"session_id": "{session_a}", "condition_id": null, "pupil_cloud_recording_id": "44444444-4444-4444-8444-4444444444aa", "recorded_at": "2026-01-11T07:15:30.123456Z", "duration_seconds": 95.5, "availability": "available", "quality_review": "not_reviewed", "mapping_status": "not_started", "aoi_status": "not_started", "quality_flags": []}}, {"entity": "recording", "kind": "create", "id": "{new_id2}", "values": {"session_id": "{session_a}", "condition_id": null, "pupil_cloud_recording_id": "44444444-4444-4444-8444-4444444444ab", "recorded_at": "2026-01-11T07:15:30.123456Z", "duration_seconds": 95.5, "availability": "available", "quality_review": "not_reviewed", "mapping_status": "not_started", "aoi_status": "not_started", "quality_flags": []}}]')$t$,
          $t$select count(*) from public.recordings where session_id = '{session_a}' and condition_id is null$t$, 'count=2'),
        (1103, '11. Classification (0007)', 'a researcher classifies a recording: only the condition changes, the version rises', 'researcher_a', $t$select public.save_study_changes('{study_a}', '[{"entity": "recording", "kind": "update", "id": "{recording_a}", "version": 1, "values": {"condition_id": "{cond_a_english}", "pupil_cloud_recording_id": "rls-test-rec-a", "duration_seconds": 181.25, "availability": "available", "quality_review": "not_reviewed", "mapping_status": "not_started", "aoi_status": "not_started", "quality_flags": [], "recorded_at": "2030-01-01T00:00:00Z", "session_id": "{session_a2}"}}]')$t$,
          $t$select count(*) from public.recordings where id = '{recording_a}' and condition_id = '{cond_a_english}' and session_id = '{session_a}' and recorded_at is null and version = 2$t$, 'count=1'),
        (1104, '11. Classification (0007)', 'a classification can be cleared again (awaiting classification)', 'researcher_a', $t$select public.save_study_changes('{study_a}', '[{"entity": "recording", "kind": "update", "id": "{recording_a}", "version": 1, "values": {"condition_id": null, "pupil_cloud_recording_id": "rls-test-rec-a", "duration_seconds": 181.25, "availability": "available", "quality_review": "not_reviewed", "mapping_status": "not_started", "aoi_status": "not_started", "quality_flags": [], "recorded_at": "2030-01-01T00:00:00Z", "session_id": "{session_a2}"}}]')$t$,
          $t$select count(*) from public.recordings where id = '{recording_a}' and condition_id is null$t$, 'count=1'),
        (1105, '11. Classification (0007)', 'a condition of another session is refused', 'researcher_a', null,
          $t$select public.save_study_changes('{study_a}', '[{"entity": "recording", "kind": "update", "id": "{recording_a}", "version": 1, "values": {"condition_id": "{cond_a2_hebrew}", "pupil_cloud_recording_id": "rls-test-rec-a", "duration_seconds": 181.25, "availability": "available", "quality_review": "not_reviewed", "mapping_status": "not_started", "aoi_status": "not_started", "quality_flags": [], "recorded_at": "2030-01-01T00:00:00Z", "session_id": "{session_a2}"}}]')$t$, 'error=23503'),
        (1106, '11. Classification (0007)', 'a condition of another study is refused', 'researcher_a', null,
          $t$select public.save_study_changes('{study_a}', '[{"entity": "recording", "kind": "update", "id": "{recording_a}", "version": 1, "values": {"condition_id": "{cond_b_hebrew}", "pupil_cloud_recording_id": "rls-test-rec-a", "duration_seconds": 181.25, "availability": "available", "quality_review": "not_reviewed", "mapping_status": "not_started", "aoi_status": "not_started", "quality_flags": [], "recorded_at": "2030-01-01T00:00:00Z", "session_id": "{session_a2}"}}]')$t$, 'error=23503'),
        (1107, '11. Classification (0007)', 'an update without condition_id is refused, so a classification is never cleared by omission', 'researcher_a', null,
          $t$select public.save_study_changes('{study_a}', '[{"entity": "recording", "kind": "update", "id": "{recording_a}", "version": 1, "values": {"pupil_cloud_recording_id": "rls-test-rec-a", "duration_seconds": 181.25, "availability": "available", "quality_review": "not_reviewed", "mapping_status": "not_started", "aoi_status": "not_started", "quality_flags": [], "recorded_at": "2030-01-01T00:00:00Z", "session_id": "{session_a2}"}}]')$t$, 'error=22023'),
        (1108, '11. Classification (0007)', 'a stale version does not overwrite a classification', 'researcher_a', null,
          $t$select public.save_study_changes('{study_a}', '[{"entity": "recording", "kind": "update", "id": "{recording_a}", "version": 7, "values": {"condition_id": "{cond_a_english}", "pupil_cloud_recording_id": "rls-test-rec-a", "duration_seconds": 181.25, "availability": "available", "quality_review": "not_reviewed", "mapping_status": "not_started", "aoi_status": "not_started", "quality_flags": [], "recorded_at": "2030-01-01T00:00:00Z", "session_id": "{session_a2}"}}]')$t$, 'error=RLC01'),
        (1109, '11. Classification (0007)', 'a viewer cannot classify a recording', 'viewer_a', null,
          $t$select public.save_study_changes('{study_a}', '[{"entity": "recording", "kind": "update", "id": "{recording_a}", "version": 1, "values": {"condition_id": "{cond_a_english}", "pupil_cloud_recording_id": "rls-test-rec-a", "duration_seconds": 181.25, "availability": "available", "quality_review": "not_reviewed", "mapping_status": "not_started", "aoi_status": "not_started", "quality_flags": [], "recorded_at": "2030-01-01T00:00:00Z", "session_id": "{session_a2}"}}]')$t$, 'error=42501'),
        (1110, '11. Classification (0007)', 'a member of another study cannot classify the recording', 'admin_b', null,
          $t$select public.save_study_changes('{study_a}', '[{"entity": "recording", "kind": "update", "id": "{recording_a}", "version": 1, "values": {"condition_id": "{cond_a_english}", "pupil_cloud_recording_id": "rls-test-rec-a", "duration_seconds": 181.25, "availability": "available", "quality_review": "not_reviewed", "mapping_status": "not_started", "aoi_status": "not_started", "quality_flags": [], "recorded_at": "2030-01-01T00:00:00Z", "session_id": "{session_a2}"}}]')$t$, 'error=42501'),
        (1111, '11. Classification (0007)', 'a second reference to the same Pupil Cloud recording in another letter case is refused', 'researcher_a',
          $t$select public.save_study_changes('{study_a}', '[{"entity": "recording", "kind": "create", "id": "{new_id}", "values": {"session_id": "{session_a}", "condition_id": null, "pupil_cloud_recording_id": "44444444-4444-4444-8444-4444444444aa", "recorded_at": "2026-01-11T07:15:30.123456Z", "duration_seconds": 95.5, "availability": "available", "quality_review": "not_reviewed", "mapping_status": "not_started", "aoi_status": "not_started", "quality_flags": []}}]')$t$,
          $t$select public.save_study_changes('{study_a}', '[{"entity": "recording", "kind": "create", "id": "{new_id2}", "values": {"session_id": "{session_a}", "condition_id": null, "pupil_cloud_recording_id": "44444444-4444-4444-8444-4444444444AA", "recorded_at": "2026-01-11T07:15:30.123456Z", "duration_seconds": 95.5, "availability": "available", "quality_review": "not_reviewed", "mapping_status": "not_started", "aoi_status": "not_started", "quality_flags": []}}]')$t$, 'error=23505'),
        (1112, '11. Classification (0007)', 'the audit log records the classification as a change of condition_id only', 'admin_a', $t$select public.save_study_changes('{study_a}', '[{"entity": "recording", "kind": "update", "id": "{recording_a}", "version": 1, "values": {"condition_id": "{cond_a_english}", "pupil_cloud_recording_id": "rls-test-rec-a", "duration_seconds": 181.25, "availability": "available", "quality_review": "not_reviewed", "mapping_status": "not_started", "aoi_status": "not_started", "quality_flags": [], "recorded_at": "2030-01-01T00:00:00Z", "session_id": "{session_a2}"}}]')$t$,
          $t$select count(*) from public.audit_log where record_id = '{recording_a}' and action = 'update' and actor_id = '{admin_a}' and changed_columns = array['condition_id']$t$, 'count=1'),

        -- ---------------------------------------------------------------- 12
        (1200, '12. Page-turn coding (0008)', 'the table holds no free text, score or derived value', 'owner', null,
          $t$select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'page_turn_codings' and column_name ~ '(note|comment|text|score|hebrew_consistent|eligib|name)'$t$, 'count=0'),
        (1201, '12. Page-turn coding (0008)', 'a researcher saves a raw coding, stamped with their user, version 1 and coding version 1', 'researcher_a', $t$select public.save_study_changes('{study_a}', '[{"entity": "page_turn_coding", "kind": "create", "id": "{new_id}", "values": {"condition_id": "{cond_a_fictional_script}", "recording_id": "{recording_a}", "direction": "left_to_right", "presented_open_at_middle": "yes", "first_turn_time_ms": 14250, "coder_member_id": "{m_researcher_a}", "coding_version": "1", "coded_on": "2026-01-12"}}]')$t$,
          $t$select count(*) from public.page_turn_codings where id = '{new_id}' and version = 1 and created_by = '{researcher_a}' and coding_version = '1' and first_turn_time_ms = 14250$t$, 'count=1'),
        (1202, '12. Page-turn coding (0008)', 'a second coder adds a coding of the same condition; neither is overwritten', 'researcher_a', $t$select public.save_study_changes('{study_a}', '[{"entity": "page_turn_coding", "kind": "create", "id": "{new_id}", "values": {"condition_id": "{cond_a_fictional_script}", "recording_id": null, "direction": "left_to_right", "presented_open_at_middle": "yes", "first_turn_time_ms": null, "coder_member_id": "{m_admin_a}", "coding_version": "1", "coded_on": "2026-01-12"}}]')$t$,
          $t$select count(*) from public.page_turn_codings where condition_id = '{cond_a_fictional_script}' and archived_at is null$t$, 'count=2'),
        (1203, '12. Page-turn coding (0008)', 'a coding of the Hebrew condition is refused', 'researcher_a', null,
          $t$select public.save_study_changes('{study_a}', '[{"entity": "page_turn_coding", "kind": "create", "id": "{new_id}", "values": {"condition_id": "{cond_a_hebrew}", "recording_id": null, "direction": "left_to_right", "presented_open_at_middle": "yes", "first_turn_time_ms": null, "coder_member_id": "{m_researcher_a}", "coding_version": "1", "coded_on": "2026-01-12"}}]')$t$, 'error=23514'),
        (1204, '12. Page-turn coding (0008)', 'a recording of another session is refused', 'researcher_a', $t$select public.save_study_changes('{study_a}', '[{"entity": "recording", "kind": "create", "id": "{new_id2}", "values": {"session_id": "{session_a2}", "condition_id": null, "pupil_cloud_recording_id": null, "recorded_at": null, "duration_seconds": null, "availability": "missing", "quality_review": "not_reviewed", "mapping_status": "not_started", "aoi_status": "not_started", "quality_flags": []}}]')$t$,
          $t$select public.save_study_changes('{study_a}', '[{"entity": "page_turn_coding", "kind": "create", "id": "{new_id}", "values": {"condition_id": "{cond_a_fictional_script}", "recording_id": "{new_id2}", "direction": "left_to_right", "presented_open_at_middle": "yes", "first_turn_time_ms": null, "coder_member_id": "{m_researcher_a}", "coding_version": "1", "coded_on": "2026-01-12"}}]')$t$, 'error=23514'),
        (1205, '12. Page-turn coding (0008)', 'a recording of another study is refused', 'researcher_a', null,
          $t$select public.save_study_changes('{study_a}', '[{"entity": "page_turn_coding", "kind": "create", "id": "{new_id}", "values": {"condition_id": "{cond_a_fictional_script}", "recording_id": "{recording_b}", "direction": "left_to_right", "presented_open_at_middle": "yes", "first_turn_time_ms": null, "coder_member_id": "{m_researcher_a}", "coding_version": "1", "coded_on": "2026-01-12"}}]')$t$, 'error=23514'),
        (1206, '12. Page-turn coding (0008)', 'an event time without a recording is refused', 'researcher_a', null,
          $t$select public.save_study_changes('{study_a}', '[{"entity": "page_turn_coding", "kind": "create", "id": "{new_id}", "values": {"condition_id": "{cond_a_fictional_script}", "recording_id": null, "direction": "left_to_right", "presented_open_at_middle": "yes", "first_turn_time_ms": 500, "coder_member_id": "{m_researcher_a}", "coding_version": "1", "coded_on": "2026-01-12"}}]')$t$, 'error=23514'),
        (1207, '12. Page-turn coding (0008)', 'an event time for no page turn is refused', 'researcher_a', null,
          $t$select public.save_study_changes('{study_a}', '[{"entity": "page_turn_coding", "kind": "create", "id": "{new_id}", "values": {"condition_id": "{cond_a_fictional_script}", "recording_id": "{recording_a}", "direction": "no_turn", "presented_open_at_middle": "yes", "first_turn_time_ms": 500, "coder_member_id": "{m_researcher_a}", "coding_version": "1", "coded_on": "2026-01-12"}}]')$t$, 'error=23514'),
        (1208, '12. Page-turn coding (0008)', 'a negative event time is refused', 'researcher_a', null,
          $t$select public.save_study_changes('{study_a}', '[{"entity": "page_turn_coding", "kind": "create", "id": "{new_id}", "values": {"condition_id": "{cond_a_fictional_script}", "recording_id": "{recording_a}", "direction": "left_to_right", "presented_open_at_middle": "yes", "first_turn_time_ms": -1, "coder_member_id": "{m_researcher_a}", "coding_version": "1", "coded_on": "2026-01-12"}}]')$t$, 'error=23514'),
        (1209, '12. Page-turn coding (0008)', '"not reviewed" is not stored as a direction', 'researcher_a', null,
          $t$select public.save_study_changes('{study_a}', '[{"entity": "page_turn_coding", "kind": "create", "id": "{new_id}", "values": {"condition_id": "{cond_a_fictional_script}", "recording_id": null, "direction": "not_reviewed", "presented_open_at_middle": "yes", "first_turn_time_ms": null, "coder_member_id": "{m_researcher_a}", "coding_version": "1", "coded_on": "2026-01-12"}}]')$t$, 'error=23514'),
        (1210, '12. Page-turn coding (0008)', 'a coder from another study is refused', 'researcher_a', null,
          $t$select public.save_study_changes('{study_a}', '[{"entity": "page_turn_coding", "kind": "create", "id": "{new_id}", "values": {"condition_id": "{cond_a_fictional_script}", "recording_id": null, "direction": "left_to_right", "presented_open_at_middle": "yes", "first_turn_time_ms": null, "coder_member_id": "{m_admin_b}", "coding_version": "1", "coded_on": "2026-01-12"}}]')$t$, 'error=23503'),
        (1211, '12. Page-turn coding (0008)', 'the coding version cannot be changed after creation', 'researcher_a', null,
          $t$update public.page_turn_codings set coding_version = '2' where id = '{coding_a}'$t$, 'error=42501'),
        (1212, '12. Page-turn coding (0008)', 'the coded condition cannot be changed after creation', 'researcher_a', null,
          $t$update public.page_turn_codings set condition_id = '{cond_a2_fictional_script}' where id = '{coding_a}'$t$, 'error=42501'),
        (1213, '12. Page-turn coding (0008)', 'a researcher corrects a coding with its current version; the version rises', 'researcher_a', $t$select public.save_study_changes('{study_a}', '[{"entity": "page_turn_coding", "kind": "update", "id": "{coding_a}", "version": 1, "values": {"recording_id": null, "direction": "unclear", "presented_open_at_middle": "yes", "first_turn_time_ms": null, "coder_member_id": "{m_researcher_a}", "coded_on": "2026-01-12", "archived": false}}]')$t$,
          $t$select count(*) from public.page_turn_codings where id = '{coding_a}' and version = 2 and direction = 'unclear' and updated_by = '{researcher_a}'$t$, 'count=1'),
        (1214, '12. Page-turn coding (0008)', 'a stale version does not overwrite a coding', 'researcher_a', null,
          $t$select public.save_study_changes('{study_a}', '[{"entity": "page_turn_coding", "kind": "update", "id": "{coding_a}", "version": 5, "values": {"recording_id": null, "direction": "unclear", "presented_open_at_middle": "yes", "first_turn_time_ms": null, "coder_member_id": "{m_researcher_a}", "coded_on": "2026-01-12", "archived": false}}]')$t$, 'error=RLC01'),
        (1215, '12. Page-turn coding (0008)', 'an update that does not state the archive state is refused', 'researcher_a', null,
          $t$select public.save_study_changes('{study_a}', '[{"entity": "page_turn_coding", "kind": "update", "id": "{coding_a}", "version": 1, "values": {"recording_id": null, "direction": "unclear", "presented_open_at_middle": "yes", "first_turn_time_ms": null, "coder_member_id": "{m_researcher_a}", "coded_on": "2026-01-12"}}]')$t$, 'error=22023'),
        (1216, '12. Page-turn coding (0008)', 'a researcher cannot archive a coding', 'researcher_a', null,
          $t$select public.save_study_changes('{study_a}', '[{"entity": "page_turn_coding", "kind": "update", "id": "{coding_a}", "version": 1, "values": {"recording_id": null, "direction": "left_to_right", "presented_open_at_middle": "yes", "first_turn_time_ms": null, "coder_member_id": "{m_researcher_a}", "coded_on": "2026-01-12", "archived": true}}]')$t$, 'error=42501'),
        (1217, '12. Page-turn coding (0008)', 'an administrator archives a coding; the row stays, with time and actor', 'admin_a', $t$select public.save_study_changes('{study_a}', '[{"entity": "page_turn_coding", "kind": "update", "id": "{coding_a}", "version": 1, "values": {"recording_id": null, "direction": "left_to_right", "presented_open_at_middle": "yes", "first_turn_time_ms": null, "coder_member_id": "{m_researcher_a}", "coded_on": "2026-01-12", "archived": true}}]')$t$,
          $t$select count(*) from public.page_turn_codings where id = '{coding_a}' and archived_at is not null and archived_by = '{admin_a}'$t$, 'count=1'),
        (1218, '12. Page-turn coding (0008)', 'a viewer reads the codings of their study', 'viewer_a', null,
          $t$select count(*) from public.page_turn_codings$t$, 'count=2'),
        (1219, '12. Page-turn coding (0008)', 'a viewer cannot save a coding', 'viewer_a', null,
          $t$select public.save_study_changes('{study_a}', '[{"entity": "page_turn_coding", "kind": "create", "id": "{new_id}", "values": {"condition_id": "{cond_a_fictional_script}", "recording_id": null, "direction": "left_to_right", "presented_open_at_middle": "yes", "first_turn_time_ms": null, "coder_member_id": "{m_researcher_a}", "coding_version": "1", "coded_on": "2026-01-12"}}]')$t$, 'error=42501'),
        (1220, '12. Page-turn coding (0008)', 'the researcher of study A cannot code in study B, where they are a viewer', 'researcher_a', null,
          $t$select public.save_study_changes('{study_b}', '[{"entity": "page_turn_coding", "kind": "create", "id": "{new_id}", "values": {"condition_id": "{cond_b_fictional_script}", "recording_id": null, "direction": "left_to_right", "presented_open_at_middle": "yes", "first_turn_time_ms": null, "coder_member_id": "{m_researcher_a_in_b}", "coding_version": "1", "coded_on": "2026-01-12"}}]')$t$, 'error=42501'),
        (1221, '12. Page-turn coding (0008)', 'a direct insert of a coding of another condition type is refused as well', 'researcher_a', null,
          $t$insert into public.page_turn_codings (study_id, condition_id, direction, coder_member_id, coding_version, coded_on) values ('{study_a}', '{cond_a_english}', 'left_to_right', '{m_researcher_a}', '1', date '2026-01-12')$t$, 'error=23514'),
        (1222, '12. Page-turn coding (0008)', 'nobody deletes a coding through the API', 'admin_a', null,
          $t$delete from public.page_turn_codings where id = '{coding_a}'$t$, 'error=42501'),
        (1223, '12. Page-turn coding (0008)', 'the audit log records a correction as a change of column names only', 'admin_a', $t$select public.save_study_changes('{study_a}', '[{"entity": "page_turn_coding", "kind": "update", "id": "{coding_a}", "version": 1, "values": {"recording_id": null, "direction": "unclear", "presented_open_at_middle": "yes", "first_turn_time_ms": null, "coder_member_id": "{m_researcher_a}", "coded_on": "2026-01-12", "archived": false}}]')$t$,
          $t$select count(*) from public.audit_log where entity_type = 'page_turn_codings' and record_id = '{coding_a}' and action = 'update' and actor_id = '{admin_a}' and changed_columns = array['direction'] and details is null$t$, 'count=1'),
        (1300, '13. Recording classification review (0009)', 'every existing recording reads pending, with nothing observed', 'owner', null,
          $t$select count(*) from public.recordings where classification_status = 'pending' and observed_story_id is null and observed_printed_language is null$t$, 'count=2'),
        (1301, '13. Recording classification review (0009)', 'a researcher verifies the book and printed language and sets a quality flag in one versioned update', 'researcher_a', $t$select public.save_study_changes('{study_a}', '[{"entity": "recording", "kind": "update", "id": "{recording_a}", "version": 1, "values": {"condition_id": "{cond_a_hebrew}", "pupil_cloud_recording_id": "rls-test-rec-a", "duration_seconds": 181.25, "availability": "available", "quality_review": "not_reviewed", "mapping_status": "not_started", "aoi_status": "not_started", "quality_flags": ["recording_interrupted"], "classification_status": "verified", "observed_story_id": "{story_a}", "observed_printed_language": "hebrew"}}]')$t$,
          $t$select count(*) from public.recordings where id = '{recording_a}' and version = 2 and classification_status = 'verified' and observed_story_id = '{story_a}' and observed_printed_language = 'hebrew' and quality_flags = array['recording_interrupted'] and condition_id = '{cond_a_hebrew}' and updated_by = '{researcher_a}'$t$, 'count=1'),
        (1302, '13. Recording classification review (0009)', 'a verified classification without a condition is refused', 'researcher_a', null,
          $t$select public.save_study_changes('{study_a}', '[{"entity": "recording", "kind": "update", "id": "{recording_a}", "version": 1, "values": {"condition_id": null, "pupil_cloud_recording_id": "rls-test-rec-a", "duration_seconds": 181.25, "availability": "available", "quality_review": "not_reviewed", "mapping_status": "not_started", "aoi_status": "not_started", "quality_flags": [], "classification_status": "verified", "observed_story_id": "{story_a}", "observed_printed_language": "hebrew"}}]')$t$, 'error=23514'),
        (1303, '13. Recording classification review (0009)', 'the fictional-script book is verified without a story', 'researcher_a', null,
          $t$select public.save_study_changes('{study_a}', '[{"entity": "recording", "kind": "update", "id": "{recording_a}", "version": 1, "values": {"condition_id": "{cond_a_fictional_script}", "pupil_cloud_recording_id": "rls-test-rec-a", "duration_seconds": 181.25, "availability": "available", "quality_review": "not_reviewed", "mapping_status": "not_started", "aoi_status": "not_started", "quality_flags": [], "classification_status": "verified", "observed_story_id": "{story_a}", "observed_printed_language": "fictional_script"}}]')$t$, 'error=23514'),
        (1304, '13. Recording classification review (0009)', 'a storybook is verified only with its story', 'researcher_a', null,
          $t$select public.save_study_changes('{study_a}', '[{"entity": "recording", "kind": "update", "id": "{recording_a}", "version": 1, "values": {"condition_id": "{cond_a_hebrew}", "pupil_cloud_recording_id": "rls-test-rec-a", "duration_seconds": 181.25, "availability": "available", "quality_review": "not_reviewed", "mapping_status": "not_started", "aoi_status": "not_started", "quality_flags": [], "classification_status": "verified", "observed_story_id": null, "observed_printed_language": "hebrew"}}]')$t$, 'error=23514'),
        (1305, '13. Recording classification review (0009)', 'a test clip belongs to no condition', 'researcher_a', null,
          $t$select public.save_study_changes('{study_a}', '[{"entity": "recording", "kind": "update", "id": "{recording_a}", "version": 1, "values": {"condition_id": "{cond_a_hebrew}", "pupil_cloud_recording_id": "rls-test-rec-a", "duration_seconds": 181.25, "availability": "available", "quality_review": "not_reviewed", "mapping_status": "not_started", "aoi_status": "not_started", "quality_flags": [], "classification_status": "test_clip", "observed_story_id": null, "observed_printed_language": null}}]')$t$, 'error=23514'),
        (1306, '13. Recording classification review (0009)', 'a test clip is saved without a condition and without an observation', 'researcher_a', $t$select public.save_study_changes('{study_a}', '[{"entity": "recording", "kind": "update", "id": "{recording_a}", "version": 1, "values": {"condition_id": null, "pupil_cloud_recording_id": "rls-test-rec-a", "duration_seconds": 181.25, "availability": "available", "quality_review": "not_reviewed", "mapping_status": "not_started", "aoi_status": "not_started", "quality_flags": [], "classification_status": "test_clip", "observed_story_id": null, "observed_printed_language": null}}]')$t$,
          $t$select count(*) from public.recordings where id = '{recording_a}' and classification_status = 'test_clip' and condition_id is null$t$, 'count=1'),
        (1307, '13. Recording classification review (0009)', '"cannot determine" stores no observed language', 'researcher_a', null,
          $t$select public.save_study_changes('{study_a}', '[{"entity": "recording", "kind": "update", "id": "{recording_a}", "version": 1, "values": {"condition_id": null, "pupil_cloud_recording_id": "rls-test-rec-a", "duration_seconds": 181.25, "availability": "available", "quality_review": "not_reviewed", "mapping_status": "not_started", "aoi_status": "not_started", "quality_flags": [], "classification_status": "cannot_determine", "observed_story_id": null, "observed_printed_language": "english"}}]')$t$, 'error=23514'),
        (1308, '13. Recording classification review (0009)', 'a pending recording stores no observation', 'researcher_a', null,
          $t$select public.save_study_changes('{study_a}', '[{"entity": "recording", "kind": "update", "id": "{recording_a}", "version": 1, "values": {"condition_id": "{cond_a_hebrew}", "pupil_cloud_recording_id": "rls-test-rec-a", "duration_seconds": 181.25, "availability": "available", "quality_review": "not_reviewed", "mapping_status": "not_started", "aoi_status": "not_started", "quality_flags": [], "classification_status": "pending", "observed_story_id": "{story_a}", "observed_printed_language": "hebrew"}}]')$t$, 'error=23514'),
        (1309, '13. Recording classification review (0009)', 'a story of another study is refused', 'researcher_a', null,
          $t$select public.save_study_changes('{study_a}', '[{"entity": "recording", "kind": "update", "id": "{recording_a}", "version": 1, "values": {"condition_id": "{cond_a_hebrew}", "pupil_cloud_recording_id": "rls-test-rec-a", "duration_seconds": 181.25, "availability": "available", "quality_review": "not_reviewed", "mapping_status": "not_started", "aoi_status": "not_started", "quality_flags": [], "classification_status": "verified", "observed_story_id": "{story_b}", "observed_printed_language": "hebrew"}}]')$t$, 'error=23503'),
        (1310, '13. Recording classification review (0009)', 'an unknown classification value is refused', 'researcher_a', null,
          $t$select public.save_study_changes('{study_a}', '[{"entity": "recording", "kind": "update", "id": "{recording_a}", "version": 1, "values": {"condition_id": "{cond_a_hebrew}", "pupil_cloud_recording_id": "rls-test-rec-a", "duration_seconds": 181.25, "availability": "available", "quality_review": "not_reviewed", "mapping_status": "not_started", "aoi_status": "not_started", "quality_flags": [], "classification_status": "guessed", "observed_story_id": null, "observed_printed_language": null}}]')$t$, 'error=23514'),
        (1311, '13. Recording classification review (0009)', 'an update that does not state the classification keeps it (earlier builds)', 'researcher_a', $t$select public.save_study_changes('{study_a}', '[{"entity": "recording", "kind": "update", "id": "{recording_a}", "version": 1, "values": {"condition_id": "{cond_a_hebrew}", "pupil_cloud_recording_id": "rls-test-rec-a", "duration_seconds": 181.25, "availability": "available", "quality_review": "not_reviewed", "mapping_status": "not_started", "aoi_status": "not_started", "quality_flags": [], "classification_status": "verified", "observed_story_id": "{story_a}", "observed_printed_language": "hebrew"}}, {"entity": "recording", "kind": "update", "id": "{recording_a}", "version": 2, "values": {"condition_id": "{cond_a_hebrew}", "pupil_cloud_recording_id": "rls-test-rec-a", "duration_seconds": 181.25, "availability": "available", "quality_review": "approved", "mapping_status": "not_started", "aoi_status": "not_started", "quality_flags": []}}]')$t$,
          $t$select count(*) from public.recordings where id = '{recording_a}' and version = 3 and classification_status = 'verified' and observed_story_id = '{story_a}' and quality_review = 'approved'$t$, 'count=1'),
        (1312, '13. Recording classification review (0009)', 'a new reference without a classification is pending (synchronisation of Phase 10A)', 'researcher_a', $t$select public.save_study_changes('{study_a}', '[{"entity": "recording", "kind": "create", "id": "{new_id}", "values": {"session_id": "{session_a}", "condition_id": null, "pupil_cloud_recording_id": null, "recorded_at": null, "duration_seconds": null, "availability": "available", "quality_review": "not_reviewed", "mapping_status": "not_started", "aoi_status": "not_started", "quality_flags": []}}]')$t$,
          $t$select count(*) from public.recordings where id = '{new_id}' and classification_status = 'pending' and observed_printed_language is null$t$, 'count=1'),
        (1313, '13. Recording classification review (0009)', 'a correction returns a verified recording to pending; the version rises', 'researcher_a', $t$select public.save_study_changes('{study_a}', '[{"entity": "recording", "kind": "update", "id": "{recording_a}", "version": 1, "values": {"condition_id": "{cond_a_hebrew}", "pupil_cloud_recording_id": "rls-test-rec-a", "duration_seconds": 181.25, "availability": "available", "quality_review": "not_reviewed", "mapping_status": "not_started", "aoi_status": "not_started", "quality_flags": [], "classification_status": "verified", "observed_story_id": "{story_a}", "observed_printed_language": "hebrew"}}, {"entity": "recording", "kind": "update", "id": "{recording_a}", "version": 2, "values": {"condition_id": null, "pupil_cloud_recording_id": "rls-test-rec-a", "duration_seconds": 181.25, "availability": "available", "quality_review": "not_reviewed", "mapping_status": "not_started", "aoi_status": "not_started", "quality_flags": [], "classification_status": "pending", "observed_story_id": null, "observed_printed_language": null}}]')$t$,
          $t$select count(*) from public.recordings where id = '{recording_a}' and version = 3 and classification_status = 'pending' and condition_id is null$t$, 'count=1'),
        (1314, '13. Recording classification review (0009)', 'a stale version does not overwrite a classification', 'researcher_a', null,
          $t$select public.save_study_changes('{study_a}', '[{"entity": "recording", "kind": "update", "id": "{recording_a}", "version": 4, "values": {"condition_id": "{cond_a_hebrew}", "pupil_cloud_recording_id": "rls-test-rec-a", "duration_seconds": 181.25, "availability": "available", "quality_review": "not_reviewed", "mapping_status": "not_started", "aoi_status": "not_started", "quality_flags": [], "classification_status": "verified", "observed_story_id": "{story_a}", "observed_printed_language": "hebrew"}}]')$t$, 'error=RLC01'),
        (1315, '13. Recording classification review (0009)', 'a viewer reads the classification of their study only', 'viewer_a', null,
          $t$select count(*) from public.recordings where classification_status = 'pending'$t$, 'count=1'),
        (1316, '13. Recording classification review (0009)', 'a viewer cannot classify a recording', 'viewer_a', null,
          $t$select public.save_study_changes('{study_a}', '[{"entity": "recording", "kind": "update", "id": "{recording_a}", "version": 1, "values": {"condition_id": "{cond_a_hebrew}", "pupil_cloud_recording_id": "rls-test-rec-a", "duration_seconds": 181.25, "availability": "available", "quality_review": "not_reviewed", "mapping_status": "not_started", "aoi_status": "not_started", "quality_flags": [], "classification_status": "verified", "observed_story_id": "{story_a}", "observed_printed_language": "hebrew"}}]')$t$, 'error=42501'),
        (1317, '13. Recording classification review (0009)', 'the researcher of study A cannot classify in study B, where they are a viewer', 'researcher_a', null,
          $t$select public.save_study_changes('{study_b}', '[{"entity": "recording", "kind": "update", "id": "{recording_b}", "version": 1, "values": {"condition_id": null, "pupil_cloud_recording_id": null, "duration_seconds": null, "availability": "missing", "quality_review": "not_reviewed", "mapping_status": "not_started", "aoi_status": "not_started", "quality_flags": [], "classification_status": "test_clip", "observed_story_id": null, "observed_printed_language": null}}]')$t$, 'error=42501'),
        (1318, '13. Recording classification review (0009)', 'the audit log records a classification as a change of column names only', 'admin_a', $t$select public.save_study_changes('{study_a}', '[{"entity": "recording", "kind": "update", "id": "{recording_a}", "version": 1, "values": {"condition_id": "{cond_a_hebrew}", "pupil_cloud_recording_id": "rls-test-rec-a", "duration_seconds": 181.25, "availability": "available", "quality_review": "not_reviewed", "mapping_status": "not_started", "aoi_status": "not_started", "quality_flags": [], "classification_status": "verified", "observed_story_id": "{story_a}", "observed_printed_language": "hebrew"}}]')$t$,
          $t$select count(*) from public.audit_log where entity_type = 'recordings' and record_id = '{recording_a}' and action = 'update' and actor_id = '{admin_a}' and changed_columns @> array['classification_status', 'observed_story_id', 'observed_printed_language'] and details is null$t$, 'count=1'),
        -- ---------------------------------------------------------------- 14
        (1400, '14. H3 observations and decisions (0010)', 'the decision table holds no free text, score or derived value', 'owner', null,
          $t$select count(*) from information_schema.columns where table_schema = 'public' and table_name in ('h3_decisions', 'page_turn_codings') and column_name ~ '(note|comment|text|score|hebrew_consistent|eligib|name|first_turn$)'$t$, 'count=0'),
        (1401, '14. H3 observations and decisions (0010)', 'a researcher saves an observation of version 2 as themselves; the database sets the review time', 'researcher_a', $t$select public.save_study_changes('{study_a}', '[{"entity": "page_turn_coding", "kind": "create", "id": "{new_id}", "values": {"condition_id": "{cond_a2_fictional_script}", "recording_id": null, "direction": "left_to_right", "presented_open_at_middle": "yes", "first_turn_time_ms": null, "coder_member_id": "{m_researcher_a}", "coding_version": "2", "coded_on": "2026-01-12", "start_captured": "yes", "assistance": "independent"}}]')$t$,
          $t$select count(*) from public.page_turn_codings where id = '{new_id}' and coding_version = '2' and coder_member_id = '{m_researcher_a}' and reviewed_at is not null and start_captured = 'yes' and assistance = 'independent'$t$, 'count=1'),
        (1402, '14. H3 observations and decisions (0010)', 'an observation on behalf of another member is refused', 'researcher_a', null,
          $t$select public.save_study_changes('{study_a}', '[{"entity": "page_turn_coding", "kind": "create", "id": "{new_id}", "values": {"condition_id": "{cond_a2_fictional_script}", "recording_id": null, "direction": "left_to_right", "presented_open_at_middle": "yes", "first_turn_time_ms": null, "coder_member_id": "{m_admin_a}", "coding_version": "2", "coded_on": "2026-01-12", "start_captured": "yes", "assistance": "independent"}}]')$t$, 'error=42501'),
        (1403, '14. H3 observations and decisions (0010)', 'an observation of version 2 states whether the start was captured', 'researcher_a', null,
          $t$select public.save_study_changes('{study_a}', '[{"entity": "page_turn_coding", "kind": "create", "id": "{new_id}", "values": {"condition_id": "{cond_a2_fictional_script}", "recording_id": null, "direction": "left_to_right", "presented_open_at_middle": "yes", "first_turn_time_ms": null, "coder_member_id": "{m_researcher_a}", "coding_version": "2", "coded_on": "2026-01-12", "start_captured": null, "assistance": "independent"}}]')$t$, 'error=23514'),
        (1404, '14. H3 observations and decisions (0010)', 'an observation of version 2 states the assistance', 'researcher_a', null,
          $t$select public.save_study_changes('{study_a}', '[{"entity": "page_turn_coding", "kind": "create", "id": "{new_id}", "values": {"condition_id": "{cond_a2_fictional_script}", "recording_id": null, "direction": "left_to_right", "presented_open_at_middle": "yes", "first_turn_time_ms": null, "coder_member_id": "{m_researcher_a}", "coding_version": "2", "coded_on": "2026-01-12", "start_captured": "yes", "assistance": null}}]')$t$, 'error=23514'),
        (1405, '14. H3 observations and decisions (0010)', 'from version 2 "assisted" is not a direction', 'researcher_a', null,
          $t$select public.save_study_changes('{study_a}', '[{"entity": "page_turn_coding", "kind": "create", "id": "{new_id}", "values": {"condition_id": "{cond_a2_fictional_script}", "recording_id": null, "direction": "assisted", "presented_open_at_middle": "yes", "first_turn_time_ms": null, "coder_member_id": "{m_researcher_a}", "coding_version": "2", "coded_on": "2026-01-12", "start_captured": "yes", "assistance": "assisted"}}]')$t$, 'error=23514'),
        (1406, '14. H3 observations and decisions (0010)', 'an unknown assistance value is refused', 'researcher_a', null,
          $t$select public.save_study_changes('{study_a}', '[{"entity": "page_turn_coding", "kind": "create", "id": "{new_id}", "values": {"condition_id": "{cond_a2_fictional_script}", "recording_id": null, "direction": "left_to_right", "presented_open_at_middle": "yes", "first_turn_time_ms": null, "coder_member_id": "{m_researcher_a}", "coding_version": "2", "coded_on": "2026-01-12", "start_captured": "yes", "assistance": "partly"}}]')$t$, 'error=23514'),
        (1407, '14. H3 observations and decisions (0010)', 'a review time sent with a direct insert is replaced by the database', 'researcher_a', $t$insert into public.page_turn_codings (id, study_id, condition_id, direction, coder_member_id, coding_version, coded_on, start_captured, assistance, reviewed_at) values ('{new_id}', '{study_a}', '{cond_a2_fictional_script}', 'no_turn', '{m_researcher_a}', '2', date '2026-01-12', 'unknown', 'unknown', timestamptz '2001-01-01 00:00:00+00')$t$,
          $t$select count(*) from public.page_turn_codings where id = '{new_id}' and reviewed_at > timestamptz '2020-01-01 00:00:00+00'$t$, 'count=1'),
        (1408, '14. H3 observations and decisions (0010)', 'the reviewer corrects their own observation with its current version; the version rises', 'researcher_a', $t$select public.save_study_changes('{study_a}', '[{"entity": "page_turn_coding", "kind": "update", "id": "{observation_a2}", "version": 1, "values": {"recording_id": null, "direction": "right_to_left", "presented_open_at_middle": "yes", "first_turn_time_ms": null, "coder_member_id": "{m_researcher_a}", "coded_on": "2026-01-12", "start_captured": "yes", "assistance": "independent", "archived": false}}]')$t$,
          $t$select count(*) from public.page_turn_codings where id = '{observation_a2}' and version = 2 and direction = 'right_to_left' and updated_by = '{researcher_a}'$t$, 'count=1'),
        (1409, '14. H3 observations and decisions (0010)', 'an administrator cannot correct the observation of another reviewer', 'admin_a', null,
          $t$select public.save_study_changes('{study_a}', '[{"entity": "page_turn_coding", "kind": "update", "id": "{observation_a2}", "version": 1, "values": {"recording_id": null, "direction": "right_to_left", "presented_open_at_middle": "yes", "first_turn_time_ms": null, "coder_member_id": "{m_researcher_a}", "coded_on": "2026-01-12", "start_captured": "yes", "assistance": "independent", "archived": false}}]')$t$, 'error=42501'),
        (1410, '14. H3 observations and decisions (0010)', 'the reviewer of an observation cannot be changed', 'researcher_a', null,
          $t$select public.save_study_changes('{study_a}', '[{"entity": "page_turn_coding", "kind": "update", "id": "{observation_a2}", "version": 1, "values": {"recording_id": null, "direction": "left_to_right", "presented_open_at_middle": "yes", "first_turn_time_ms": null, "coder_member_id": "{m_admin_a}", "coded_on": "2026-01-12", "start_captured": "yes", "assistance": "independent", "archived": false}}]')$t$, 'error=42501'),
        (1411, '14. H3 observations and decisions (0010)', 'an update without the new fields keeps them (earlier builds)', 'researcher_a', $t$select public.save_study_changes('{study_a}', '[{"entity": "page_turn_coding", "kind": "update", "id": "{observation_a2}", "version": 1, "values": {"recording_id": null, "direction": "unclear", "presented_open_at_middle": "yes", "first_turn_time_ms": null, "coder_member_id": "{m_researcher_a}", "coded_on": "2026-01-12", "archived": false}}]')$t$,
          $t$select count(*) from public.page_turn_codings where id = '{observation_a2}' and direction = 'unclear' and start_captured = 'yes' and assistance = 'independent'$t$, 'count=1'),
        (1412, '14. H3 observations and decisions (0010)', 'an administrator archives an observation of another reviewer; nothing else changes', 'admin_a', $t$select public.save_study_changes('{study_a}', '[{"entity": "page_turn_coding", "kind": "update", "id": "{observation_a2}", "version": 1, "values": {"recording_id": null, "direction": "left_to_right", "presented_open_at_middle": "yes", "first_turn_time_ms": null, "coder_member_id": "{m_researcher_a}", "coded_on": "2026-01-12", "start_captured": "yes", "assistance": "independent", "archived": true}}]')$t$,
          $t$select count(*) from public.page_turn_codings where id = '{observation_a2}' and archived_at is not null and archived_by = '{admin_a}' and coder_member_id = '{m_researcher_a}'$t$, 'count=1'),
        (1413, '14. H3 observations and decisions (0010)', 'a researcher approves the observation of a child as the protocol observation', 'researcher_a', $t$select public.save_study_changes('{study_a}', '[{"entity": "h3_decision", "kind": "create", "id": "{new_id}", "values": {"participant_id": "{child_a2}", "outcome": "approved", "coding_id": "{observation_a2}", "reason": null, "decided_by_member_id": "{m_researcher_a}"}}]')$t$,
          $t$select count(*) from public.h3_decisions where id = '{new_id}' and outcome = 'approved' and coding_id = '{observation_a2}' and decided_by_member_id = '{m_researcher_a}' and decided_at is not null and version = 1$t$, 'count=1'),
        (1414, '14. H3 observations and decisions (0010)', 'an observation of another child cannot be approved', 'researcher_a', null,
          $t$select public.save_study_changes('{study_a}', '[{"entity": "h3_decision", "kind": "create", "id": "{new_id}", "values": {"participant_id": "{child_a2}", "outcome": "approved", "coding_id": "{coding_a}", "reason": null, "decided_by_member_id": "{m_researcher_a}"}}]')$t$, 'error=23514'),
        (1415, '14. H3 observations and decisions (0010)', 'a decision is made for a child only, not for a caregiver', 'researcher_a', null,
          $t$select public.save_study_changes('{study_a}', '[{"entity": "h3_decision", "kind": "create", "id": "{new_id}", "values": {"participant_id": "{caregiver_a}", "outcome": "excluded", "coding_id": null, "reason": "other", "decided_by_member_id": "{m_researcher_a}"}}]')$t$, 'error=23503'),
        (1416, '14. H3 observations and decisions (0010)', 'a decision on behalf of another member is refused', 'researcher_a', null,
          $t$select public.save_study_changes('{study_a}', '[{"entity": "h3_decision", "kind": "create", "id": "{new_id}", "values": {"participant_id": "{child_a2}", "outcome": "approved", "coding_id": "{observation_a2}", "reason": null, "decided_by_member_id": "{m_admin_a}"}}]')$t$, 'error=42501'),
        (1417, '14. H3 observations and decisions (0010)', 'a child has at most one active decision', 'researcher_a', $t$select public.save_study_changes('{study_a}', '[{"entity": "h3_decision", "kind": "create", "id": "{new_id}", "values": {"participant_id": "{child_a2}", "outcome": "approved", "coding_id": "{observation_a2}", "reason": null, "decided_by_member_id": "{m_researcher_a}"}}]')$t$,
          $t$select public.save_study_changes('{study_a}', '[{"entity": "h3_decision", "kind": "create", "id": "{new_id2}", "values": {"participant_id": "{child_a2}", "outcome": "excluded", "coding_id": null, "reason": "protocol_deviation", "decided_by_member_id": "{m_researcher_a}"}}]')$t$, 'error=23505'),
        (1418, '14. H3 observations and decisions (0010)', 'an approval names an observation', 'researcher_a', null,
          $t$select public.save_study_changes('{study_a}', '[{"entity": "h3_decision", "kind": "create", "id": "{new_id}", "values": {"participant_id": "{child_a2}", "outcome": "approved", "coding_id": null, "reason": "consensus_review", "decided_by_member_id": "{m_researcher_a}"}}]')$t$, 'error=23514'),
        (1419, '14. H3 observations and decisions (0010)', 'an exclusion has a reason', 'researcher_a', null,
          $t$select public.save_study_changes('{study_a}', '[{"entity": "h3_decision", "kind": "create", "id": "{new_id}", "values": {"participant_id": "{child_a2}", "outcome": "excluded", "coding_id": null, "reason": null, "decided_by_member_id": "{m_researcher_a}"}}]')$t$, 'error=23514'),
        (1420, '14. H3 observations and decisions (0010)', 'an unknown reason code is refused', 'researcher_a', null,
          $t$select public.save_study_changes('{study_a}', '[{"entity": "h3_decision", "kind": "create", "id": "{new_id}", "values": {"participant_id": "{child_a2}", "outcome": "approved", "coding_id": "{observation_a2}", "reason": "because", "decided_by_member_id": "{m_researcher_a}"}}]')$t$, 'error=23514'),
        (1421, '14. H3 observations and decisions (0010)', 'an archived observation cannot be approved', 'admin_a', $t$select public.save_study_changes('{study_a}', '[{"entity": "page_turn_coding", "kind": "update", "id": "{observation_a2}", "version": 1, "values": {"recording_id": null, "direction": "left_to_right", "presented_open_at_middle": "yes", "first_turn_time_ms": null, "coder_member_id": "{m_researcher_a}", "coded_on": "2026-01-12", "start_captured": "yes", "assistance": "independent", "archived": true}}]')$t$,
          $t$select public.save_study_changes('{study_a}', '[{"entity": "h3_decision", "kind": "create", "id": "{new_id}", "values": {"participant_id": "{child_a2}", "outcome": "approved", "coding_id": "{observation_a2}", "reason": null, "decided_by_member_id": "{m_admin_a}"}}]')$t$, 'error=23514'),
        (1422, '14. H3 observations and decisions (0010)', 'a decision is corrected with its current version; the version rises and the decider stays the caller', 'researcher_a', $t$select public.save_study_changes('{study_a}', '[{"entity": "h3_decision", "kind": "create", "id": "{new_id}", "values": {"participant_id": "{child_a2}", "outcome": "approved", "coding_id": "{observation_a2}", "reason": null, "decided_by_member_id": "{m_researcher_a}"}}, {"entity": "h3_decision", "kind": "update", "id": "{new_id}", "version": 1, "values": {"outcome": "excluded", "coding_id": null, "reason": "protocol_deviation", "decided_by_member_id": "{m_researcher_a}", "archived": false}}]')$t$,
          $t$select count(*) from public.h3_decisions where id = '{new_id}' and version = 2 and outcome = 'excluded' and coding_id is null and reason = 'protocol_deviation' and decided_by_member_id = '{m_researcher_a}'$t$, 'count=1'),
        (1423, '14. H3 observations and decisions (0010)', 'a stale version does not overwrite a decision', 'researcher_a', $t$select public.save_study_changes('{study_a}', '[{"entity": "h3_decision", "kind": "create", "id": "{new_id}", "values": {"participant_id": "{child_a2}", "outcome": "approved", "coding_id": "{observation_a2}", "reason": null, "decided_by_member_id": "{m_researcher_a}"}}]')$t$,
          $t$select public.save_study_changes('{study_a}', '[{"entity": "h3_decision", "kind": "update", "id": "{new_id}", "version": 4, "values": {"outcome": "excluded", "coding_id": null, "reason": "protocol_deviation", "decided_by_member_id": "{m_researcher_a}", "archived": false}}]')$t$, 'error=RLC01'),
        (1424, '14. H3 observations and decisions (0010)', 'a decision update that does not state the archive state is refused', 'researcher_a', $t$select public.save_study_changes('{study_a}', '[{"entity": "h3_decision", "kind": "create", "id": "{new_id}", "values": {"participant_id": "{child_a2}", "outcome": "approved", "coding_id": "{observation_a2}", "reason": null, "decided_by_member_id": "{m_researcher_a}"}}]')$t$,
          $t$select public.save_study_changes('{study_a}', '[{"entity": "h3_decision", "kind": "update", "id": "{new_id}", "version": 1, "values": {"outcome": "excluded", "coding_id": null, "reason": "other", "decided_by_member_id": "{m_researcher_a}"}}]')$t$, 'error=22023'),
        (1425, '14. H3 observations and decisions (0010)', 'a researcher cannot archive a decision', 'researcher_a', $t$select public.save_study_changes('{study_a}', '[{"entity": "h3_decision", "kind": "create", "id": "{new_id}", "values": {"participant_id": "{child_a2}", "outcome": "approved", "coding_id": "{observation_a2}", "reason": null, "decided_by_member_id": "{m_researcher_a}"}}]')$t$,
          $t$select public.save_study_changes('{study_a}', '[{"entity": "h3_decision", "kind": "update", "id": "{new_id}", "version": 1, "values": {"outcome": "approved", "coding_id": "{observation_a2}", "reason": null, "decided_by_member_id": "{m_researcher_a}", "archived": true}}]')$t$, 'error=42501'),
        (1426, '14. H3 observations and decisions (0010)', 'a decision time sent with a direct insert is replaced by the database', 'researcher_a', $t$insert into public.h3_decisions (id, study_id, participant_id, outcome, coding_id, decided_by_member_id, decided_at) values ('{new_id}', '{study_a}', '{child_a2}', 'approved', '{observation_a2}', '{m_researcher_a}', timestamptz '2001-01-01 00:00:00+00')$t$,
          $t$select count(*) from public.h3_decisions where id = '{new_id}' and decided_at > timestamptz '2020-01-01 00:00:00+00'$t$, 'count=1'),
        (1427, '14. H3 observations and decisions (0010)', 'a viewer reads no decision of a study they are not a member of', 'viewer_a', null,
          $t$select count(*) from public.h3_decisions$t$, 'count=0'),
        (1428, '14. H3 observations and decisions (0010)', 'a member reads the decisions of their study (researcher of A is a viewer in B)', 'researcher_a', null,
          $t$select count(*) from public.h3_decisions where id = '{decision_b}'$t$, 'count=1'),
        (1429, '14. H3 observations and decisions (0010)', 'a viewer cannot save a decision', 'viewer_a', null,
          $t$select public.save_study_changes('{study_a}', '[{"entity": "h3_decision", "kind": "create", "id": "{new_id}", "values": {"participant_id": "{child_a2}", "outcome": "approved", "coding_id": "{observation_a2}", "reason": null, "decided_by_member_id": "{m_researcher_a}"}}]')$t$, 'error=42501'),
        (1430, '14. H3 observations and decisions (0010)', 'the researcher of study A cannot decide in study B, where they are a viewer', 'researcher_a', null,
          $t$select public.save_study_changes('{study_b}', '[{"entity": "h3_decision", "kind": "create", "id": "{new_id}", "values": {"participant_id": "{child_b}", "outcome": "excluded", "coding_id": null, "reason": "other", "decided_by_member_id": "{m_researcher_a_in_b}"}}]')$t$, 'error=42501'),
        (1431, '14. H3 observations and decisions (0010)', 'nobody deletes a decision through the API', 'admin_b', null,
          $t$delete from public.h3_decisions where id = '{decision_b}'$t$, 'error=42501'),
        (1432, '14. H3 observations and decisions (0010)', 'the audit log records a decision as column names only', 'admin_a', $t$select public.save_study_changes('{study_a}', '[{"entity": "h3_decision", "kind": "create", "id": "{new_id}", "values": {"participant_id": "{child_a2}", "outcome": "approved", "coding_id": "{observation_a2}", "reason": null, "decided_by_member_id": "{m_admin_a}"}}]')$t$,
          $t$select count(*) from public.audit_log where entity_type = 'h3_decisions' and record_id = '{new_id}' and action = 'insert' and actor_id = '{admin_a}' and details is null$t$, 'count=1'),

        -- ---------------------------------------------------------------- 15
        (1500, '15. Stimulus library and spread timeline (0011)', 'the library and the timeline hold no file name, path, URL, image content, free text or gaze value', 'owner', null,
          $t$select count(*) from information_schema.columns where table_schema = 'public' and table_name in ('stimulus_editions', 'reference_images', 'spread_segments') and (column_name ~ '(file|path|url|name|note|comment|text|content$|data$|blob|gaze|fixation)' or data_type = 'bytea')$t$, 'count=0'),
        (1501, '15. Stimulus library and spread timeline (0011)', 'a researcher creates an edition, an image revision and a segment in one save; the database sets the review time', 'researcher_a', $t$select public.save_study_changes('{study_a}', '[{"entity": "stimulus_edition", "kind": "create", "id": "{new_id}", "values": {"story_id": "{story_a}", "printed_language": "english", "edition_code": "RLS-ED-2"}}, {"entity": "reference_image", "kind": "create", "id": "{new_id2}", "values": {"edition_id": "{new_id}", "sequence_position": 1, "image_kind": "spread", "revision": 1, "content_sha256": "cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc", "width_px": 64, "height_px": 40, "byte_size": 1024, "page_label": null}}, {"entity": "spread_segment", "kind": "create", "id": "{new_id3}", "values": {"recording_id": "{recording_a}", "reference_image_id": "{new_id2}", "start_ms": 0, "end_ms": 1500, "reviewer_member_id": "{m_researcher_a}"}}]')$t$,
          $t$select count(*) from public.stimulus_editions as e join public.reference_images as r on r.edition_id = e.id join public.spread_segments as g on g.reference_image_id = r.id where e.id = '{new_id}' and r.id = '{new_id2}' and g.id = '{new_id3}' and g.reviewed_at is not null and g.timebase = 'scene_video_ms' and g.reviewer_member_id = '{m_researcher_a}'$t$, 'count=1'),
        (1502, '15. Stimulus library and spread timeline (0011)', 'a second edition with the same story, language and code is refused, whatever the letter case', 'researcher_a', null,
          $t$select public.save_study_changes('{study_a}', '[{"entity": "stimulus_edition", "kind": "create", "id": "{new_id}", "values": {"story_id": "{story_a}", "printed_language": "hebrew", "edition_code": "rls-ed-1"}}]')$t$, 'error=23505'),
        (1503, '15. Stimulus library and spread timeline (0011)', 'an edition names its story, except for the fictional-script book', 'researcher_a', null,
          $t$select public.save_study_changes('{study_a}', '[{"entity": "stimulus_edition", "kind": "create", "id": "{new_id}", "values": {"story_id": null, "printed_language": "hebrew", "edition_code": "RLS-ED-3"}}]')$t$, 'error=23514'),
        (1504, '15. Stimulus library and spread timeline (0011)', 'the fictional-script book may be an edition without a story', 'researcher_a', $t$select public.save_study_changes('{study_a}', '[{"entity": "stimulus_edition", "kind": "create", "id": "{new_id}", "values": {"story_id": null, "printed_language": "fictional_script", "edition_code": "RLS-FS-1"}}]')$t$,
          $t$select count(*) from public.stimulus_editions where id = '{new_id}' and story_id is null and printed_language = 'fictional_script'$t$, 'count=1'),
        (1505, '15. Stimulus library and spread timeline (0011)', 'an edition code with characters other than identifier characters is refused', 'researcher_a', null,
          $t$select public.save_study_changes('{study_a}', '[{"entity": "stimulus_edition", "kind": "create", "id": "{new_id}", "values": {"story_id": "{story_a}", "printed_language": "english", "edition_code": "../ed"}}]')$t$, 'error=23514'),
        (1506, '15. Stimulus library and spread timeline (0011)', 'a reference image is never updated directly, not even by an administrator', 'admin_a', null,
          $t$update public.reference_images set content_sha256 = repeat('e', 64) where id = '{image_a2}'$t$, 'error=42501'),
        (1507, '15. Stimulus library and spread timeline (0011)', 'the save function offers no update of a reference image', 'admin_a', null,
          $t$select public.save_study_changes('{study_a}', '[{"entity": "reference_image", "kind": "update", "id": "{image_a2}", "version": 1, "values": {"content_sha256": "cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc"}}]')$t$, 'error=22023'),
        (1508, '15. Stimulus library and spread timeline (0011)', 'a new revision follows the latest revision of its position', 'researcher_a', null,
          $t$select public.save_study_changes('{study_a}', '[{"entity": "reference_image", "kind": "create", "id": "{new_id}", "values": {"edition_id": "{edition_a}", "sequence_position": 2, "image_kind": "spread", "revision": 3, "content_sha256": "cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc", "width_px": 64, "height_px": 40, "byte_size": 1024, "page_label": null}}]')$t$, 'error=23514'),
        (1509, '15. Stimulus library and spread timeline (0011)', 'all revisions of a position have the same image kind', 'researcher_a', null,
          $t$select public.save_study_changes('{study_a}', '[{"entity": "reference_image", "kind": "create", "id": "{new_id}", "values": {"edition_id": "{edition_a}", "sequence_position": 2, "image_kind": "title", "revision": 2, "content_sha256": "cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc", "width_px": 64, "height_px": 40, "byte_size": 1024, "page_label": null}}]')$t$, 'error=23514'),
        (1510, '15. Stimulus library and spread timeline (0011)', 'a changed image is a new revision; the earlier revision and its segment stay', 'researcher_a', $t$select public.save_study_changes('{study_a}', '[{"entity": "reference_image", "kind": "create", "id": "{new_id}", "values": {"edition_id": "{edition_a}", "sequence_position": 2, "image_kind": "spread", "revision": 2, "content_sha256": "cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc", "width_px": 64, "height_px": 40, "byte_size": 1024, "page_label": null}}]')$t$,
          $t$select (select count(*) from public.reference_images where edition_id = '{edition_a}' and sequence_position = 2) * 10 + (select count(*) from public.spread_segments where id = '{segment_a}' and reference_image_id = '{image_a2}')$t$, 'count=21'),
        (1511, '15. Stimulus library and spread timeline (0011)', 'a content hash that is not a SHA-256 in lowercase hex is refused', 'researcher_a', null,
          $t$select public.save_study_changes('{study_a}', '[{"entity": "reference_image", "kind": "create", "id": "{new_id}", "values": {"edition_id": "{edition_a}", "sequence_position": 3, "image_kind": "spread", "revision": 1, "content_sha256": "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA", "width_px": 64, "height_px": 40, "byte_size": 1024, "page_label": null}}]')$t$, 'error=23514'),
        (1512, '15. Stimulus library and spread timeline (0011)', 'a printed page label with a control character is refused', 'researcher_a', null,
          $t$select public.save_study_changes('{study_a}', '[{"entity": "reference_image", "kind": "create", "id": "{new_id}", "values": {"edition_id": "{edition_a}", "sequence_position": 3, "image_kind": "spread", "revision": 1, "content_sha256": "cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc", "width_px": 64, "height_px": 40, "byte_size": 1024, "page_label": "12\u0007"}}]')$t$, 'error=23514'),
        (1513, '15. Stimulus library and spread timeline (0011)', 'an image above the pixel limit is refused', 'researcher_a', null,
          $t$select public.save_study_changes('{study_a}', '[{"entity": "reference_image", "kind": "create", "id": "{new_id}", "values": {"edition_id": "{edition_a}", "sequence_position": 3, "image_kind": "spread", "revision": 1, "content_sha256": "cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc", "width_px": 16384, "height_px": 16384, "byte_size": 1024, "page_label": null}}]')$t$, 'error=23514'),
        (1514, '15. Stimulus library and spread timeline (0011)', 'a segment on behalf of another member is refused', 'researcher_a', null,
          $t$select public.save_study_changes('{study_a}', '[{"entity": "spread_segment", "kind": "create", "id": "{new_id}", "values": {"recording_id": "{recording_a}", "reference_image_id": "{image_a2}", "start_ms": 6000, "end_ms": 9000, "reviewer_member_id": "{m_admin_a}"}}]')$t$, 'error=42501'),
        (1515, '15. Stimulus library and spread timeline (0011)', 'a segment ends after it starts', 'researcher_a', null,
          $t$select public.save_study_changes('{study_a}', '[{"entity": "spread_segment", "kind": "create", "id": "{new_id}", "values": {"recording_id": "{recording_a}", "reference_image_id": "{image_a2}", "start_ms": 6000, "end_ms": 6000, "reviewer_member_id": "{m_researcher_a}"}}]')$t$, 'error=23514'),
        (1516, '15. Stimulus library and spread timeline (0011)', 'a segment does not start before the video', 'researcher_a', null,
          $t$select public.save_study_changes('{study_a}', '[{"entity": "spread_segment", "kind": "create", "id": "{new_id}", "values": {"recording_id": "{recording_a}", "reference_image_id": "{image_a2}", "start_ms": -1, "end_ms": 6000, "reviewer_member_id": "{m_researcher_a}"}}]')$t$, 'error=23514'),
        (1517, '15. Stimulus library and spread timeline (0011)', 'a review time sent with a direct insert is replaced by the database', 'researcher_a', $t$insert into public.spread_segments (id, study_id, recording_id, reference_image_id, start_ms, end_ms, reviewer_member_id, reviewed_at) values ('{new_id}', '{study_a}', '{recording_a}', '{image_a2}', 6000, 9000, '{m_researcher_a}', timestamptz '2001-01-01 00:00:00+00')$t$,
          $t$select count(*) from public.spread_segments where id = '{new_id}' and reviewed_at > timestamptz '2020-01-01 00:00:00+00'$t$, 'count=1'),
        (1518, '15. Stimulus library and spread timeline (0011)', 'a timebase other than video milliseconds is refused', 'researcher_a', null,
          $t$insert into public.spread_segments (study_id, recording_id, reference_image_id, start_ms, end_ms, reviewer_member_id, timebase) values ('{study_a}', '{recording_a}', '{image_a2}', 6000, 9000, '{m_researcher_a}', 'eye_tracker_ns')$t$, 'error=23514'),
        (1519, '15. Stimulus library and spread timeline (0011)', 'a correction by another member makes them the reviewer; the version rises', 'admin_a', $t$select public.save_study_changes('{study_a}', '[{"entity": "spread_segment", "kind": "update", "id": "{segment_a}", "version": 1, "values": {"reference_image_id": "{image_a2}", "start_ms": 1200, "end_ms": 5200, "reviewer_member_id": "{m_admin_a}", "archived": false}}]')$t$,
          $t$select count(*) from public.spread_segments where id = '{segment_a}' and version = 2 and start_ms = 1200 and end_ms = 5200 and reviewer_member_id = '{m_admin_a}' and updated_by = '{admin_a}'$t$, 'count=1'),
        (1520, '15. Stimulus library and spread timeline (0011)', 'a correction cannot be recorded in the name of another member', 'admin_a', null,
          $t$select public.save_study_changes('{study_a}', '[{"entity": "spread_segment", "kind": "update", "id": "{segment_a}", "version": 1, "values": {"reference_image_id": "{image_a2}", "start_ms": 1200, "end_ms": 5200, "reviewer_member_id": "{m_researcher_a}", "archived": false}}]')$t$, 'error=42501'),
        (1521, '15. Stimulus library and spread timeline (0011)', 'the recording of a segment does not change', 'researcher_a', null,
          $t$update public.spread_segments set recording_id = '{new_id}' where id = '{segment_a}'$t$, 'error=42501'),
        (1522, '15. Stimulus library and spread timeline (0011)', 'a stale version does not overwrite a segment', 'researcher_a', null,
          $t$select public.save_study_changes('{study_a}', '[{"entity": "spread_segment", "kind": "update", "id": "{segment_a}", "version": 4, "values": {"reference_image_id": "{image_a2}", "start_ms": 1200, "end_ms": 5200, "reviewer_member_id": "{m_researcher_a}", "archived": false}}]')$t$, 'error=RLC01'),
        (1523, '15. Stimulus library and spread timeline (0011)', 'a segment update that does not state the archive state is refused', 'researcher_a', null,
          $t$select public.save_study_changes('{study_a}', '[{"entity": "spread_segment", "kind": "update", "id": "{segment_a}", "version": 1, "values": {"reference_image_id": "{image_a2}", "start_ms": 1200, "end_ms": 5200, "reviewer_member_id": "{m_researcher_a}"}}]')$t$, 'error=22023'),
        (1524, '15. Stimulus library and spread timeline (0011)', 'a researcher cannot archive a segment', 'researcher_a', null,
          $t$select public.save_study_changes('{study_a}', '[{"entity": "spread_segment", "kind": "update", "id": "{segment_a}", "version": 1, "values": {"reference_image_id": "{image_a2}", "start_ms": 1000, "end_ms": 5000, "reviewer_member_id": "{m_researcher_a}", "archived": true}}]')$t$, 'error=42501'),
        (1525, '15. Stimulus library and spread timeline (0011)', 'an administrator archives the segment of another reviewer; times and reviewer stay', 'admin_a', $t$select public.save_study_changes('{study_a}', '[{"entity": "spread_segment", "kind": "update", "id": "{segment_a}", "version": 1, "values": {"reference_image_id": "{image_a2}", "start_ms": 1000, "end_ms": 5000, "reviewer_member_id": "{m_researcher_a}", "archived": true}}]')$t$,
          $t$select count(*) from public.spread_segments where id = '{segment_a}' and archived_at is not null and archived_by = '{admin_a}' and reviewer_member_id = '{m_researcher_a}' and start_ms = 1000 and end_ms = 5000$t$, 'count=1'),
        (1526, '15. Stimulus library and spread timeline (0011)', 'a researcher cannot archive an edition', 'researcher_a', null,
          $t$select public.save_study_changes('{study_a}', '[{"entity": "stimulus_edition", "kind": "update", "id": "{edition_a}", "version": 1, "values": {"archived": true}}]')$t$, 'error=42501'),
        (1527, '15. Stimulus library and spread timeline (0011)', 'an administrator archives an edition; its images and segments stay', 'admin_a', $t$select public.save_study_changes('{study_a}', '[{"entity": "stimulus_edition", "kind": "update", "id": "{edition_a}", "version": 1, "values": {"archived": true}}]')$t$,
          $t$select (select count(*) from public.stimulus_editions where id = '{edition_a}' and archived_at is not null) * 100 + (select count(*) from public.reference_images where edition_id = '{edition_a}') * 10 + (select count(*) from public.spread_segments where id = '{segment_a}' and archived_at is null)$t$, 'count=121'),
        (1528, '15. Stimulus library and spread timeline (0011)', 'an archived edition receives no new image', 'admin_a', $t$select public.save_study_changes('{study_a}', '[{"entity": "stimulus_edition", "kind": "update", "id": "{edition_a}", "version": 1, "values": {"archived": true}}]')$t$,
          $t$select public.save_study_changes('{study_a}', '[{"entity": "reference_image", "kind": "create", "id": "{new_id}", "values": {"edition_id": "{edition_a}", "sequence_position": 3, "image_kind": "spread", "revision": 1, "content_sha256": "dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd", "width_px": 64, "height_px": 40, "byte_size": 1024, "page_label": null}}]')$t$, 'error=23514'),
        (1529, '15. Stimulus library and spread timeline (0011)', 'no segment is marked on an image of an archived edition', 'admin_a', $t$select public.save_study_changes('{study_a}', '[{"entity": "stimulus_edition", "kind": "update", "id": "{edition_a}", "version": 1, "values": {"archived": true}}]')$t$,
          $t$select public.save_study_changes('{study_a}', '[{"entity": "spread_segment", "kind": "create", "id": "{new_id}", "values": {"recording_id": "{recording_a}", "reference_image_id": "{image_a2}", "start_ms": 6000, "end_ms": 9000, "reviewer_member_id": "{m_admin_a}"}}]')$t$, 'error=23514'),
        (1530, '15. Stimulus library and spread timeline (0011)', 'the story, language and code of an edition do not change', 'admin_a', null,
          $t$update public.stimulus_editions set edition_code = 'RLS-ED-9' where id = '{edition_a}'$t$, 'error=42501'),
        (1531, '15. Stimulus library and spread timeline (0011)', 'a viewer reads the library and the timeline of their study', 'viewer_a', null,
          $t$select (select count(*) from public.stimulus_editions) * 100 + (select count(*) from public.reference_images) * 10 + (select count(*) from public.spread_segments)$t$, 'count=121'),
        (1532, '15. Stimulus library and spread timeline (0011)', 'a viewer cannot save an edition', 'viewer_a', null,
          $t$select public.save_study_changes('{study_a}', '[{"entity": "stimulus_edition", "kind": "create", "id": "{new_id}", "values": {"story_id": "{story_a}", "printed_language": "english", "edition_code": "RLS-ED-2"}}]')$t$, 'error=42501'),
        (1533, '15. Stimulus library and spread timeline (0011)', 'a viewer cannot mark a segment', 'viewer_a', null,
          $t$select public.save_study_changes('{study_a}', '[{"entity": "spread_segment", "kind": "create", "id": "{new_id}", "values": {"recording_id": "{recording_a}", "reference_image_id": "{image_a2}", "start_ms": 6000, "end_ms": 9000, "reviewer_member_id": "{m_viewer_a}"}}]')$t$, 'error=42501'),
        (1534, '15. Stimulus library and spread timeline (0011)', 'the researcher of study A cannot mark a segment in study B, where they are a viewer', 'researcher_a', null,
          $t$select public.save_study_changes('{study_b}', '[{"entity": "spread_segment", "kind": "create", "id": "{new_id}", "values": {"recording_id": "{recording_b}", "reference_image_id": "{image_b1}", "start_ms": 6000, "end_ms": 9000, "reviewer_member_id": "{m_researcher_a_in_b}"}}]')$t$, 'error=42501'),
        (1535, '15. Stimulus library and spread timeline (0011)', 'a segment refers to a recording of the same study only', 'researcher_a', null,
          $t$select public.save_study_changes('{study_a}', '[{"entity": "spread_segment", "kind": "create", "id": "{new_id}", "values": {"recording_id": "{recording_b}", "reference_image_id": "{image_a2}", "start_ms": 6000, "end_ms": 9000, "reviewer_member_id": "{m_researcher_a}"}}]')$t$, 'error=23503'),
        (1536, '15. Stimulus library and spread timeline (0011)', 'a segment refers to an image of the same study only', 'researcher_a', null,
          $t$select public.save_study_changes('{study_a}', '[{"entity": "spread_segment", "kind": "create", "id": "{new_id}", "values": {"recording_id": "{recording_a}", "reference_image_id": "{image_b1}", "start_ms": 6000, "end_ms": 9000, "reviewer_member_id": "{m_researcher_a}"}}]')$t$, 'error=23503'),
        (1537, '15. Stimulus library and spread timeline (0011)', 'nobody deletes a reference image or a segment through the API', 'admin_a', null,
          $t$delete from public.spread_segments where id = '{segment_a}'$t$, 'error=42501'),
        (1538, '15. Stimulus library and spread timeline (0011)', 'the audit log records a segment and an image revision as column names only', 'admin_a', $t$select public.save_study_changes('{study_a}', '[{"entity": "reference_image", "kind": "create", "id": "{new_id}", "values": {"edition_id": "{edition_a}", "sequence_position": 2, "image_kind": "spread", "revision": 2, "content_sha256": "cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc", "width_px": 64, "height_px": 40, "byte_size": 1024, "page_label": null}}, {"entity": "spread_segment", "kind": "create", "id": "{new_id2}", "values": {"recording_id": "{recording_a}", "reference_image_id": "{new_id}", "start_ms": 6000, "end_ms": 9000, "reviewer_member_id": "{m_admin_a}"}}]')$t$,
          $t$select count(*) from public.audit_log where entity_type in ('reference_images', 'spread_segments') and record_id in ('{new_id}', '{new_id2}') and action = 'insert' and actor_id = '{admin_a}' and details is null$t$, 'count=2'),

        -- ---------------------------------------------------------------- 16
        (1600, '16. Persistent analysis and exports (0012)', 'the analysis tables hold no file name, path, URL, header, label text or free text', 'owner', null,
          $t$select count(*) from information_schema.columns where table_schema = 'public' and table_name like 'analysis\_%' and column_name ~ '(path|url|uri|header|label_text|label_name|folder|note|comment|title|display)'$t$, 'count=0'),
        (1601, '16. Persistent analysis and exports (0012)', 'a researcher saves a run with its file, AOI version, label, reference, approval and session choice in one save', 'researcher_a', $t$select public.save_study_changes('{study_a}', '[{"entity": "analysis_run", "kind": "create", "id": "{new_id}", "values": {"code": "RLS-RUN-2", "duration_unit": "ms", "start_unit": null, "metrics_unit": null, "fixation_columns": {"duration": "d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1"}, "metrics_columns": {}, "cdi_scoring_verified": false, "decided_by_member_id": "{m_researcher_a}"}}, {"entity": "analysis_source_file", "kind": "create", "id": "{new_id2}", "values": {"run_id": "{new_id}", "sha256": "f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1", "file_kind": "pupil_fixations", "byte_size": 2048, "row_count": 12, "group_sha256": "9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a", "decided_by_member_id": "{m_researcher_a}"}}, {"entity": "analysis_aoi_version", "kind": "create", "id": "{new_id3}", "values": {"reference_image_id": "{image_a1}", "code": "AOI-1", "decided_by_member_id": "{m_researcher_a}"}}, {"entity": "analysis_label_assignment", "kind": "create", "id": "{new_id4}", "values": {"run_id": "{new_id}", "label_kind": "pupil_aoi_label", "label_sha256": "c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1", "assignment": "illustration", "decided_by_member_id": "{m_researcher_a}"}}, {"entity": "analysis_reference_confirmation", "kind": "create", "id": "{new_id5}", "values": {"run_id": "{new_id}", "group_sha256": "9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a", "reference_image_id": "{image_a2}", "basis": "hash_match", "export_image_sha256": "a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2", "decided_by_member_id": "{m_researcher_a}"}}, {"entity": "analysis_section_review", "kind": "create", "id": "{new_id6}", "values": {"run_id": "{new_id}", "section_sha256": "5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a", "logical_sha256": "1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a", "origin": "pupil_native", "group_sha256": "9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a", "recording_id": "{recording_a}", "session_id": "{session_a}", "condition_id": "{cond_a_hebrew}", "printed_language": null, "decision": "approved", "reason_code": null, "reference_image_id": "{image_a2}", "aoi_version_id": "{aoi_a}", "source_file_sha256s": ["f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1"], "label_sha256s": ["c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1"], "context_sha256": "e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1", "configuration_sha256": "e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2", "data_sha256": "e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3", "row_count": 12, "quarantined_row_count": 0, "print_ms": 1500, "print_count": 5, "illustration_ms": 8500, "illustration_count": 7, "other_print_ms": 0, "other_print_count": 0, "other_page_ms": 0, "other_page_count": 0, "off_book_ms": 0, "off_book_count": 0, "mapping_missing_ms": 0, "mapping_missing_count": 0, "unknown_ms": 0, "unknown_count": 0, "flag_codes": [], "quarantine_codes": [], "decided_by_member_id": "{m_researcher_a}"}}, {"entity": "analysis_session_choice", "kind": "create", "id": "{new_id7}", "values": {"run_id": "{new_id}", "participant_id": "{child_a}", "session_id": "{session_a}", "decided_by_member_id": "{m_researcher_a}"}}]')$t$,
          $t$select (select count(*) from public.analysis_runs where id = '{new_id}' and decided_at > timestamptz '2020-01-01 00:00:00+00') + (select count(*) from public.analysis_source_files where run_id = '{new_id}') + (select count(*) from public.analysis_aoi_versions where id = '{new_id3}') + (select count(*) from public.analysis_label_assignments where run_id = '{new_id}') + (select count(*) from public.analysis_reference_confirmations where run_id = '{new_id}') + (select count(*) from public.analysis_section_reviews where run_id = '{new_id}' and decided_by_member_id = '{m_researcher_a}') + (select count(*) from public.analysis_session_choices where run_id = '{new_id}')$t$, 'count=7'),
        (1602, '16. Persistent analysis and exports (0012)', 'a run in the name of another member is refused', 'researcher_a', null,
          $t$select public.save_study_changes('{study_a}', '[{"entity": "analysis_run", "kind": "create", "id": "{new_id}", "values": {"code": "RLS-RUN-2", "duration_unit": "ms", "start_unit": null, "metrics_unit": null, "fixation_columns": {"duration": "d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1"}, "metrics_columns": {}, "cdi_scoring_verified": false, "decided_by_member_id": "{m_admin_a}"}}]')$t$, 'error=42501'),
        (1603, '16. Persistent analysis and exports (0012)', 'a second run with the same code is refused, whatever the letter case', 'researcher_a', null,
          $t$select public.save_study_changes('{study_a}', '[{"entity": "analysis_run", "kind": "create", "id": "{new_id}", "values": {"code": "rls-run-1", "duration_unit": "ms", "start_unit": null, "metrics_unit": null, "fixation_columns": {"duration": "d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1"}, "metrics_columns": {}, "cdi_scoring_verified": false, "decided_by_member_id": "{m_researcher_a}"}}]')$t$, 'error=23505'),
        (1604, '16. Persistent analysis and exports (0012)', 'a column mapping holds header hashes only', 'researcher_a', null,
          $t$select public.save_study_changes('{study_a}', '[{"entity": "analysis_run", "kind": "create", "id": "{new_id}", "values": {"code": "RLS-RUN-2", "duration_unit": "ms", "start_unit": null, "metrics_unit": null, "fixation_columns": {"duration": "Duration [ms]"}, "metrics_columns": {}, "cdi_scoring_verified": false, "decided_by_member_id": "{m_researcher_a}"}}]')$t$, 'error=23514'),
        (1605, '16. Persistent analysis and exports (0012)', 'a column mapping names known fields only', 'researcher_a', null,
          $t$select public.save_study_changes('{study_a}', '[{"entity": "analysis_run", "kind": "create", "id": "{new_id}", "values": {"code": "RLS-RUN-2", "duration_unit": "ms", "start_unit": null, "metrics_unit": null, "fixation_columns": {"recording_name": "d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1"}, "metrics_columns": {}, "cdi_scoring_verified": false, "decided_by_member_id": "{m_researcher_a}"}}]')$t$, 'error=23514'),
        (1606, '16. Persistent analysis and exports (0012)', 'of two researchers who read the same version, the second save is refused and nothing is overwritten', 'researcher_a', $t$select public.save_study_changes('{study_a}', '[{"entity": "analysis_section_review", "kind": "update", "id": "{review_a}", "version": 1, "values": {"run_id": "{run_a}", "section_sha256": "5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a", "logical_sha256": "1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a", "origin": "pupil_native", "group_sha256": "9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a", "recording_id": "{recording_a}", "session_id": "{session_a}", "condition_id": "{cond_a_hebrew}", "printed_language": null, "decision": "withdrawn", "reason_code": null, "reference_image_id": null, "aoi_version_id": null, "source_file_sha256s": ["f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1"], "label_sha256s": ["c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1"], "context_sha256": "e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1", "configuration_sha256": "e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2", "data_sha256": "e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3", "row_count": 12, "quarantined_row_count": 0, "print_ms": 1500, "print_count": 5, "illustration_ms": 8500, "illustration_count": 7, "other_print_ms": 0, "other_print_count": 0, "other_page_ms": 0, "other_page_count": 0, "off_book_ms": 0, "off_book_count": 0, "mapping_missing_ms": 0, "mapping_missing_count": 0, "unknown_ms": 0, "unknown_count": 0, "flag_codes": [], "quarantine_codes": [], "decided_by_member_id": "{m_researcher_a}"}}]')$t$,
          $t$select public.save_study_changes('{study_a}', '[{"entity": "analysis_section_review", "kind": "update", "id": "{review_a}", "version": 1, "values": {"run_id": "{run_a}", "section_sha256": "5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a", "logical_sha256": "1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a", "origin": "pupil_native", "group_sha256": "9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a", "recording_id": "{recording_a}", "session_id": "{session_a}", "condition_id": "{cond_a_hebrew}", "printed_language": null, "decision": "rejected", "reason_code": "mapping_quality", "reference_image_id": "{image_a2}", "aoi_version_id": "{aoi_a}", "source_file_sha256s": ["f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1"], "label_sha256s": ["c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1"], "context_sha256": "e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1", "configuration_sha256": "e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2", "data_sha256": "e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3", "row_count": 12, "quarantined_row_count": 0, "print_ms": 1500, "print_count": 5, "illustration_ms": 8500, "illustration_count": 7, "other_print_ms": 0, "other_print_count": 0, "other_page_ms": 0, "other_page_count": 0, "off_book_ms": 0, "off_book_count": 0, "mapping_missing_ms": 0, "mapping_missing_count": 0, "unknown_ms": 0, "unknown_count": 0, "flag_codes": [], "quarantine_codes": [], "decided_by_member_id": "{m_researcher_a}"}}]')$t$, 'error=RLC01'),
        (1607, '16. Persistent analysis and exports (0012)', 'a decision by another researcher makes them the decider; the version rises', 'admin_a', $t$select public.save_study_changes('{study_a}', '[{"entity": "analysis_section_review", "kind": "update", "id": "{review_a}", "version": 1, "values": {"run_id": "{run_a}", "section_sha256": "5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a", "logical_sha256": "1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a", "origin": "pupil_native", "group_sha256": "9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a", "recording_id": "{recording_a}", "session_id": "{session_a}", "condition_id": "{cond_a_hebrew}", "printed_language": null, "decision": "rejected", "reason_code": "mapping_quality", "reference_image_id": "{image_a2}", "aoi_version_id": "{aoi_a}", "source_file_sha256s": ["f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1"], "label_sha256s": ["c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1"], "context_sha256": "e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1", "configuration_sha256": "e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2", "data_sha256": "e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3", "row_count": 12, "quarantined_row_count": 0, "print_ms": 1500, "print_count": 5, "illustration_ms": 8500, "illustration_count": 7, "other_print_ms": 0, "other_print_count": 0, "other_page_ms": 0, "other_page_count": 0, "off_book_ms": 0, "off_book_count": 0, "mapping_missing_ms": 0, "mapping_missing_count": 0, "unknown_ms": 0, "unknown_count": 0, "flag_codes": [], "quarantine_codes": [], "decided_by_member_id": "{m_admin_a}"}}]')$t$,
          $t$select count(*) from public.analysis_section_reviews where id = '{review_a}' and version = 2 and decision = 'rejected' and reason_code = 'mapping_quality' and decided_by_member_id = '{m_admin_a}' and print_ms = 1500.000$t$, 'count=1'),
        (1608, '16. Persistent analysis and exports (0012)', 'a decision cannot be recorded in the name of another member', 'admin_a', null,
          $t$select public.save_study_changes('{study_a}', '[{"entity": "analysis_section_review", "kind": "update", "id": "{review_a}", "version": 1, "values": {"run_id": "{run_a}", "section_sha256": "5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a", "logical_sha256": "1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a", "origin": "pupil_native", "group_sha256": "9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a", "recording_id": "{recording_a}", "session_id": "{session_a}", "condition_id": "{cond_a_hebrew}", "printed_language": null, "decision": "withdrawn", "reason_code": null, "reference_image_id": null, "aoi_version_id": null, "source_file_sha256s": ["f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1"], "label_sha256s": ["c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1"], "context_sha256": "e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1", "configuration_sha256": "e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2", "data_sha256": "e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3", "row_count": 12, "quarantined_row_count": 0, "print_ms": 1500, "print_count": 5, "illustration_ms": 8500, "illustration_count": 7, "other_print_ms": 0, "other_print_count": 0, "other_page_ms": 0, "other_page_count": 0, "off_book_ms": 0, "off_book_count": 0, "mapping_missing_ms": 0, "mapping_missing_count": 0, "unknown_ms": 0, "unknown_count": 0, "flag_codes": [], "quarantine_codes": [], "decided_by_member_id": "{m_researcher_a}"}}]')$t$, 'error=42501'),
        (1609, '16. Persistent analysis and exports (0012)', 'an approval that no longer matches the classification of its recording is refused', 'researcher_a', null,
          $t$select public.save_study_changes('{study_a}', '[{"entity": "analysis_section_review", "kind": "create", "id": "{new_id}", "values": {"run_id": "{run_a}", "section_sha256": "5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b", "logical_sha256": "1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b", "origin": "pupil_native", "group_sha256": "9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a", "recording_id": "{recording_a}", "session_id": "{session_a}", "condition_id": "{cond_a_english}", "printed_language": null, "decision": "approved", "reason_code": null, "reference_image_id": "{image_a2}", "aoi_version_id": "{aoi_a}", "source_file_sha256s": ["f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1"], "label_sha256s": ["c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1"], "context_sha256": "e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1", "configuration_sha256": "e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2", "data_sha256": "e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3", "row_count": 12, "quarantined_row_count": 0, "print_ms": 1500, "print_count": 5, "illustration_ms": 8500, "illustration_count": 7, "other_print_ms": 0, "other_print_count": 0, "other_page_ms": 0, "other_page_count": 0, "off_book_ms": 0, "off_book_count": 0, "mapping_missing_ms": 0, "mapping_missing_count": 0, "unknown_ms": 0, "unknown_count": 0, "flag_codes": [], "quarantine_codes": [], "decided_by_member_id": "{m_researcher_a}"}}]')$t$, 'error=23514'),
        (1610, '16. Persistent analysis and exports (0012)', 'an approval names an AOI version of its own reference image', 'researcher_a', null,
          $t$select public.save_study_changes('{study_a}', '[{"entity": "analysis_aoi_version", "kind": "create", "id": "{new_id2}", "values": {"reference_image_id": "{image_a1}", "code": "AOI-1", "decided_by_member_id": "{m_researcher_a}"}}, {"entity": "analysis_section_review", "kind": "create", "id": "{new_id}", "values": {"run_id": "{run_a}", "section_sha256": "5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b", "logical_sha256": "1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b", "origin": "pupil_native", "group_sha256": "9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a", "recording_id": "{recording_a}", "session_id": "{session_a}", "condition_id": "{cond_a_hebrew}", "printed_language": null, "decision": "approved", "reason_code": null, "reference_image_id": "{image_a2}", "aoi_version_id": "{new_id2}", "source_file_sha256s": ["f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1"], "label_sha256s": ["c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1"], "context_sha256": "e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1", "configuration_sha256": "e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2", "data_sha256": "e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3", "row_count": 12, "quarantined_row_count": 0, "print_ms": 1500, "print_count": 5, "illustration_ms": 8500, "illustration_count": 7, "other_print_ms": 0, "other_print_count": 0, "other_page_ms": 0, "other_page_count": 0, "off_book_ms": 0, "off_book_count": 0, "mapping_missing_ms": 0, "mapping_missing_count": 0, "unknown_ms": 0, "unknown_count": 0, "flag_codes": [], "quarantine_codes": [], "decided_by_member_id": "{m_researcher_a}"}}]')$t$, 'error=23514'),
        (1611, '16. Persistent analysis and exports (0012)', 'an approval relies on files registered in its run', 'researcher_a', null,
          $t$select public.save_study_changes('{study_a}', '[{"entity": "analysis_section_review", "kind": "create", "id": "{new_id}", "values": {"run_id": "{run_a}", "section_sha256": "5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b", "logical_sha256": "1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b", "origin": "pupil_native", "group_sha256": "9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a", "recording_id": "{recording_a}", "session_id": "{session_a}", "condition_id": "{cond_a_hebrew}", "printed_language": null, "decision": "approved", "reason_code": null, "reference_image_id": "{image_a2}", "aoi_version_id": "{aoi_a}", "source_file_sha256s": ["f9f9f9f9f9f9f9f9f9f9f9f9f9f9f9f9f9f9f9f9f9f9f9f9f9f9f9f9f9f9f9f9"], "label_sha256s": ["c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1"], "context_sha256": "e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1", "configuration_sha256": "e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2", "data_sha256": "e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3", "row_count": 12, "quarantined_row_count": 0, "print_ms": 1500, "print_count": 5, "illustration_ms": 8500, "illustration_count": 7, "other_print_ms": 0, "other_print_count": 0, "other_page_ms": 0, "other_page_count": 0, "off_book_ms": 0, "off_book_count": 0, "mapping_missing_ms": 0, "mapping_missing_count": 0, "unknown_ms": 0, "unknown_count": 0, "flag_codes": [], "quarantine_codes": [], "decided_by_member_id": "{m_researcher_a}"}}]')$t$, 'error=23514'),
        (1612, '16. Persistent analysis and exports (0012)', 'the same logical section is never approved twice in one run', 'researcher_a', null,
          $t$select public.save_study_changes('{study_a}', '[{"entity": "analysis_section_review", "kind": "create", "id": "{new_id}", "values": {"run_id": "{run_a}", "section_sha256": "5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b", "logical_sha256": "1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a", "origin": "pupil_native", "group_sha256": "9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a", "recording_id": "{recording_a}", "session_id": "{session_a}", "condition_id": "{cond_a_hebrew}", "printed_language": null, "decision": "approved", "reason_code": null, "reference_image_id": "{image_a2}", "aoi_version_id": "{aoi_a}", "source_file_sha256s": ["f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1"], "label_sha256s": ["c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1"], "context_sha256": "e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1", "configuration_sha256": "e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2", "data_sha256": "e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3", "row_count": 12, "quarantined_row_count": 0, "print_ms": 1500, "print_count": 5, "illustration_ms": 8500, "illustration_count": 7, "other_print_ms": 0, "other_print_count": 0, "other_page_ms": 0, "other_page_count": 0, "off_book_ms": 0, "off_book_count": 0, "mapping_missing_ms": 0, "mapping_missing_count": 0, "unknown_ms": 0, "unknown_count": 0, "flag_codes": [], "quarantine_codes": [], "decided_by_member_id": "{m_researcher_a}"}}]')$t$, 'error=23505'),
        (1613, '16. Persistent analysis and exports (0012)', 'a repeated export is approved after the earlier approval is withdrawn in the same save', 'researcher_a', $t$select public.save_study_changes('{study_a}', '[{"entity": "analysis_section_review", "kind": "update", "id": "{review_a}", "version": 1, "values": {"run_id": "{run_a}", "section_sha256": "5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a", "logical_sha256": "1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a", "origin": "pupil_native", "group_sha256": "9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a", "recording_id": "{recording_a}", "session_id": "{session_a}", "condition_id": "{cond_a_hebrew}", "printed_language": null, "decision": "withdrawn", "reason_code": null, "reference_image_id": null, "aoi_version_id": null, "source_file_sha256s": ["f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1"], "label_sha256s": ["c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1"], "context_sha256": "e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1", "configuration_sha256": "e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2", "data_sha256": "e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3", "row_count": 12, "quarantined_row_count": 0, "print_ms": 1500, "print_count": 5, "illustration_ms": 8500, "illustration_count": 7, "other_print_ms": 0, "other_print_count": 0, "other_page_ms": 0, "other_page_count": 0, "off_book_ms": 0, "off_book_count": 0, "mapping_missing_ms": 0, "mapping_missing_count": 0, "unknown_ms": 0, "unknown_count": 0, "flag_codes": [], "quarantine_codes": [], "decided_by_member_id": "{m_researcher_a}"}}, {"entity": "analysis_section_review", "kind": "create", "id": "{new_id}", "values": {"run_id": "{run_a}", "section_sha256": "5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b", "logical_sha256": "1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a", "origin": "pupil_native", "group_sha256": "9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a", "recording_id": "{recording_a}", "session_id": "{session_a}", "condition_id": "{cond_a_hebrew}", "printed_language": null, "decision": "approved", "reason_code": null, "reference_image_id": "{image_a2}", "aoi_version_id": "{aoi_a}", "source_file_sha256s": ["f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1"], "label_sha256s": ["c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1"], "context_sha256": "e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1", "configuration_sha256": "e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2", "data_sha256": "e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3", "row_count": 12, "quarantined_row_count": 0, "print_ms": 1500, "print_count": 5, "illustration_ms": 8500, "illustration_count": 7, "other_print_ms": 0, "other_print_count": 0, "other_page_ms": 0, "other_page_count": 0, "off_book_ms": 0, "off_book_count": 0, "mapping_missing_ms": 0, "mapping_missing_count": 0, "unknown_ms": 0, "unknown_count": 0, "flag_codes": [], "quarantine_codes": [], "decided_by_member_id": "{m_researcher_a}"}}]')$t$,
          $t$select count(*) from public.analysis_section_reviews where logical_sha256 = repeat('1a', 32) and decision = 'approved'$t$, 'count=1'),
        (1614, '16. Persistent analysis and exports (0012)', 'a rejection states a reason code', 'researcher_a', null,
          $t$select public.save_study_changes('{study_a}', '[{"entity": "analysis_section_review", "kind": "create", "id": "{new_id}", "values": {"run_id": "{run_a}", "section_sha256": "5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b", "logical_sha256": "1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b", "origin": "pupil_native", "group_sha256": "9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a", "recording_id": "{recording_a}", "session_id": "{session_a}", "condition_id": "{cond_a_hebrew}", "printed_language": null, "decision": "rejected", "reason_code": null, "reference_image_id": "{image_a2}", "aoi_version_id": "{aoi_a}", "source_file_sha256s": ["f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1"], "label_sha256s": ["c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1"], "context_sha256": "e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1", "configuration_sha256": "e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2", "data_sha256": "e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3", "row_count": 12, "quarantined_row_count": 0, "print_ms": 1500, "print_count": 5, "illustration_ms": 8500, "illustration_count": 7, "other_print_ms": 0, "other_print_count": 0, "other_page_ms": 0, "other_page_count": 0, "off_book_ms": 0, "off_book_count": 0, "mapping_missing_ms": 0, "mapping_missing_count": 0, "unknown_ms": 0, "unknown_count": 0, "flag_codes": [], "quarantine_codes": [], "decided_by_member_id": "{m_researcher_a}"}}]')$t$, 'error=23514'),
        (1615, '16. Persistent analysis and exports (0012)', 'a reason code outside the vocabulary is refused', 'researcher_a', null,
          $t$select public.save_study_changes('{study_a}', '[{"entity": "analysis_section_review", "kind": "create", "id": "{new_id}", "values": {"run_id": "{run_a}", "section_sha256": "5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b", "logical_sha256": "1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b", "origin": "pupil_native", "group_sha256": "9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a", "recording_id": "{recording_a}", "session_id": "{session_a}", "condition_id": "{cond_a_hebrew}", "printed_language": null, "decision": "rejected", "reason_code": "looked odd", "reference_image_id": "{image_a2}", "aoi_version_id": "{aoi_a}", "source_file_sha256s": ["f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1"], "label_sha256s": ["c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1"], "context_sha256": "e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1", "configuration_sha256": "e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2", "data_sha256": "e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3", "row_count": 12, "quarantined_row_count": 0, "print_ms": 1500, "print_count": 5, "illustration_ms": 8500, "illustration_count": 7, "other_print_ms": 0, "other_print_count": 0, "other_page_ms": 0, "other_page_count": 0, "off_book_ms": 0, "off_book_count": 0, "mapping_missing_ms": 0, "mapping_missing_count": 0, "unknown_ms": 0, "unknown_count": 0, "flag_codes": [], "quarantine_codes": [], "decided_by_member_id": "{m_researcher_a}"}}]')$t$, 'error=23514'),
        (1616, '16. Persistent analysis and exports (0012)', 'negative totals are refused', 'researcher_a', null,
          $t$select public.save_study_changes('{study_a}', '[{"entity": "analysis_section_review", "kind": "create", "id": "{new_id}", "values": {"run_id": "{run_a}", "section_sha256": "5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b", "logical_sha256": "1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b", "origin": "pupil_native", "group_sha256": "9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a", "recording_id": "{recording_a}", "session_id": "{session_a}", "condition_id": "{cond_a_hebrew}", "printed_language": null, "decision": "approved", "reason_code": null, "reference_image_id": "{image_a2}", "aoi_version_id": "{aoi_a}", "source_file_sha256s": ["f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1"], "label_sha256s": ["c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1"], "context_sha256": "e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1", "configuration_sha256": "e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2", "data_sha256": "e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3", "row_count": 12, "quarantined_row_count": 0, "print_ms": -1, "print_count": 5, "illustration_ms": 8500, "illustration_count": 7, "other_print_ms": 0, "other_print_count": 0, "other_page_ms": 0, "other_page_count": 0, "off_book_ms": 0, "off_book_count": 0, "mapping_missing_ms": 0, "mapping_missing_count": 0, "unknown_ms": 0, "unknown_count": 0, "flag_codes": [], "quarantine_codes": [], "decided_by_member_id": "{m_researcher_a}"}}]')$t$, 'error=23514'),
        (1617, '16. Persistent analysis and exports (0012)', 'the run, section and recording of a review do not change', 'researcher_a', null,
          $t$update public.analysis_section_reviews set recording_id = '{recording_b}' where id = '{review_a}'$t$, 'error=42501'),
        (1618, '16. Persistent analysis and exports (0012)', 'a registered source file does not change', 'researcher_a', null,
          $t$update public.analysis_source_files set row_count = 13 where id = '{file_a}'$t$, 'error=42501'),
        (1619, '16. Persistent analysis and exports (0012)', 'an AOI version does not change', 'admin_a', null,
          $t$update public.analysis_aoi_versions set code = 'AOI-2' where id = '{aoi_a}'$t$, 'error=42501'),
        (1620, '16. Persistent analysis and exports (0012)', 'a session choice names a session of the same child', 'researcher_a', null,
          $t$select public.save_study_changes('{study_a}', '[{"entity": "analysis_session_choice", "kind": "update", "id": "{choice_a}", "version": 1, "values": {"run_id": "{run_a}", "participant_id": "{child_a}", "session_id": "{session_a2}", "decided_by_member_id": "{m_researcher_a}"}}]')$t$, 'error=23503'),
        (1621, '16. Persistent analysis and exports (0012)', 'a session choice is made for a child only', 'researcher_a', null,
          $t$select public.save_study_changes('{study_a}', '[{"entity": "analysis_session_choice", "kind": "create", "id": "{new_id}", "values": {"run_id": "{run_a}", "participant_id": "{caregiver_a}", "session_id": null, "decided_by_member_id": "{m_researcher_a}"}}]')$t$, 'error=23503'),
        (1622, '16. Persistent analysis and exports (0012)', 'a label assignment outside the vocabulary of its kind is refused', 'researcher_a', null,
          $t$select public.save_study_changes('{study_a}', '[{"entity": "analysis_label_assignment", "kind": "create", "id": "{new_id}", "values": {"run_id": "{run_a}", "label_kind": "pupil_aoi_label", "label_sha256": "c2c2c2c2c2c2c2c2c2c2c2c2c2c2c2c2c2c2c2c2c2c2c2c2c2c2c2c2c2c2c2c2", "assignment": "off_book", "decided_by_member_id": "{m_researcher_a}"}}]')$t$, 'error=23514'),
        (1623, '16. Persistent analysis and exports (0012)', 'a researcher clears a reference confirmation; the row stays', 'researcher_a', $t$select public.save_study_changes('{study_a}', '[{"entity": "analysis_reference_confirmation", "kind": "update", "id": "{confirmation_a}", "version": 1, "values": {"reference_image_id": null, "basis": null, "export_image_sha256": null, "decided_by_member_id": "{m_researcher_a}"}}]')$t$,
          $t$select count(*) from public.analysis_reference_confirmations where id = '{confirmation_a}' and reference_image_id is null and version = 2$t$, 'count=1'),
        (1624, '16. Persistent analysis and exports (0012)', 'a researcher cannot archive a run', 'researcher_a', null,
          $t$select public.save_study_changes('{study_a}', '[{"entity": "analysis_run", "kind": "update", "id": "{run_a}", "version": 1, "values": {"code": "RLS-RUN-1", "duration_unit": "ms", "start_unit": null, "metrics_unit": null, "fixation_columns": {"duration": "d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1"}, "metrics_columns": {}, "cdi_scoring_verified": false, "decided_by_member_id": "{m_researcher_a}", "archived": true}}]')$t$, 'error=42501'),
        (1625, '16. Persistent analysis and exports (0012)', 'an administrator archives a run; its records stay', 'admin_a', $t$select public.save_study_changes('{study_a}', '[{"entity": "analysis_run", "kind": "update", "id": "{run_a}", "version": 1, "values": {"code": "RLS-RUN-1", "duration_unit": "ms", "start_unit": null, "metrics_unit": null, "fixation_columns": {"duration": "d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1"}, "metrics_columns": {}, "cdi_scoring_verified": false, "decided_by_member_id": "{m_researcher_a}", "archived": true}}]')$t$,
          $t$select (select count(*) from public.analysis_runs where id = '{run_a}' and archived_at is not null and archived_by = '{admin_a}') * 10 + (select count(*) from public.analysis_section_reviews where run_id = '{run_a}')$t$, 'count=11'),
        (1626, '16. Persistent analysis and exports (0012)', 'an archived run receives no new decision', 'admin_a', $t$select public.save_study_changes('{study_a}', '[{"entity": "analysis_run", "kind": "update", "id": "{run_a}", "version": 1, "values": {"code": "RLS-RUN-1", "duration_unit": "ms", "start_unit": null, "metrics_unit": null, "fixation_columns": {"duration": "d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1"}, "metrics_columns": {}, "cdi_scoring_verified": false, "decided_by_member_id": "{m_researcher_a}", "archived": true}}]')$t$,
          $t$select public.save_study_changes('{study_a}', '[{"entity": "analysis_label_assignment", "kind": "create", "id": "{new_id}", "values": {"run_id": "{run_a}", "label_kind": "pupil_aoi_label", "label_sha256": "c2c2c2c2c2c2c2c2c2c2c2c2c2c2c2c2c2c2c2c2c2c2c2c2c2c2c2c2c2c2c2c2", "assignment": "print", "decided_by_member_id": "{m_admin_a}"}}]')$t$, 'error=23514'),
        (1627, '16. Persistent analysis and exports (0012)', 'the configuration of an archived run does not change', 'admin_a', $t$select public.save_study_changes('{study_a}', '[{"entity": "analysis_run", "kind": "update", "id": "{run_a}", "version": 1, "values": {"code": "RLS-RUN-1", "duration_unit": "ms", "start_unit": null, "metrics_unit": null, "fixation_columns": {"duration": "d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1"}, "metrics_columns": {}, "cdi_scoring_verified": false, "decided_by_member_id": "{m_researcher_a}", "archived": true}}]')$t$,
          $t$select public.save_study_changes('{study_a}', '[{"entity": "analysis_run", "kind": "update", "id": "{run_a}", "version": 2, "values": {"code": "RLS-RUN-1", "duration_unit": "ms", "start_unit": null, "metrics_unit": null, "fixation_columns": {"duration": "d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1"}, "metrics_columns": {}, "cdi_scoring_verified": true, "decided_by_member_id": "{m_admin_a}", "archived": true}}]')$t$, 'error=23514'),
        (1628, '16. Persistent analysis and exports (0012)', 'a viewer reads the runs and decisions of their study', 'viewer_a', null,
          $t$select (select count(*) from public.analysis_runs) * 100 + (select count(*) from public.analysis_section_reviews) * 10 + (select count(*) from public.analysis_session_choices)$t$, 'count=111'),
        (1629, '16. Persistent analysis and exports (0012)', 'a viewer cannot create a run', 'viewer_a', null,
          $t$select public.save_study_changes('{study_a}', '[{"entity": "analysis_run", "kind": "create", "id": "{new_id}", "values": {"code": "RLS-RUN-2", "duration_unit": "ms", "start_unit": null, "metrics_unit": null, "fixation_columns": {"duration": "d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1"}, "metrics_columns": {}, "cdi_scoring_verified": false, "decided_by_member_id": "{m_viewer_a}"}}]')$t$, 'error=42501'),
        (1630, '16. Persistent analysis and exports (0012)', 'a viewer cannot record a section decision', 'viewer_a', null,
          $t$insert into public.analysis_section_reviews (study_id, run_id, section_sha256, logical_sha256, origin, recording_id, session_id, decision, reason_code, source_file_sha256s, context_sha256, configuration_sha256, data_sha256, row_count, quarantined_row_count, print_ms, print_count, illustration_ms, illustration_count, other_print_ms, other_print_count, other_page_ms, other_page_count, off_book_ms, off_book_count, mapping_missing_ms, mapping_missing_count, unknown_ms, unknown_count, decided_by_member_id) values ('{study_a}', '{run_a}', repeat('5c', 32), repeat('1c', 32), 'generic', '{recording_a}', '{session_a}', 'rejected', 'other', array[repeat('f1', 32)], repeat('e1', 32), repeat('e2', 32), repeat('e3', 32), 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, '{m_viewer_a}')$t$, 'error=42501'),
        (1631, '16. Persistent analysis and exports (0012)', 'the researcher of study A cannot create a run in study B, where they are a viewer', 'researcher_a', null,
          $t$select public.save_study_changes('{study_b}', '[{"entity": "analysis_run", "kind": "create", "id": "{new_id}", "values": {"code": "RLS-RUN-2", "duration_unit": "ms", "start_unit": null, "metrics_unit": null, "fixation_columns": {"duration": "d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1"}, "metrics_columns": {}, "cdi_scoring_verified": false, "decided_by_member_id": "{m_researcher_a_in_b}"}}]')$t$, 'error=42501'),
        (1632, '16. Persistent analysis and exports (0012)', 'a review refers to a recording of the same study only', 'researcher_a', null,
          $t$select public.save_study_changes('{study_a}', '[{"entity": "analysis_section_review", "kind": "create", "id": "{new_id}", "values": {"run_id": "{run_a}", "section_sha256": "5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b", "logical_sha256": "1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b", "origin": "pupil_native", "group_sha256": "9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a", "recording_id": "{recording_b}", "session_id": "{session_a}", "condition_id": "{cond_a_hebrew}", "printed_language": null, "decision": "rejected", "reason_code": "wrong_recording", "reference_image_id": "{image_a2}", "aoi_version_id": "{aoi_a}", "source_file_sha256s": ["f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1"], "label_sha256s": ["c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1"], "context_sha256": "e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1", "configuration_sha256": "e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2", "data_sha256": "e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3", "row_count": 12, "quarantined_row_count": 0, "print_ms": 1500, "print_count": 5, "illustration_ms": 8500, "illustration_count": 7, "other_print_ms": 0, "other_print_count": 0, "other_page_ms": 0, "other_page_count": 0, "off_book_ms": 0, "off_book_count": 0, "mapping_missing_ms": 0, "mapping_missing_count": 0, "unknown_ms": 0, "unknown_count": 0, "flag_codes": [], "quarantine_codes": [], "decided_by_member_id": "{m_researcher_a}"}}]')$t$, 'error=23503'),
        (1633, '16. Persistent analysis and exports (0012)', 'a researcher cannot record a research analysis export', 'researcher_a', null,
          $t$select public.save_study_changes('{study_a}', '[{"entity": "analysis_export", "kind": "create", "id": "{new_id}", "values": {"run_id": "{run_a}", "analysis_state_sha256": "abababababababababababababababababababababababababababababababab", "spec_version": "daniel-test-analysis-1", "file_names": ["H1_Paired_T_Test.csv", "Analysis_Manifest.json"], "file_sha256s": ["a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1", "a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2"], "file_row_counts": [3, 0], "warning_codes": ["h2_cdi_scoring_not_verified"], "warning_counts": [3], "child_count": 3, "h1_count": 3, "h2_count": 0, "h3_count": 1, "exported_by_member_id": "{m_researcher_a}"}}]')$t$, 'error=42501'),
        (1634, '16. Persistent analysis and exports (0012)', 'an administrator cannot record an export while the switch of the study is off', 'admin_a', null,
          $t$select public.save_study_changes('{study_a}', '[{"entity": "analysis_export", "kind": "create", "id": "{new_id}", "values": {"run_id": "{run_a}", "analysis_state_sha256": "abababababababababababababababababababababababababababababababab", "spec_version": "daniel-test-analysis-1", "file_names": ["H1_Paired_T_Test.csv", "Analysis_Manifest.json"], "file_sha256s": ["a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1", "a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2"], "file_row_counts": [3, 0], "warning_codes": ["h2_cdi_scoring_not_verified"], "warning_counts": [3], "child_count": 3, "h1_count": 3, "h2_count": 0, "h3_count": 1, "exported_by_member_id": "{m_admin_a}"}}]')$t$, 'error=42501'),
        (1635, '16. Persistent analysis and exports (0012)', 'an administrator cannot turn the export switch on through the API', 'admin_a', null,
          $t$update public.studies set analysis_exports_enabled = true where id = '{study_a}'$t$, 'error=42501'),
        (1636, '16. Persistent analysis and exports (0012)', 'with the switch on, an administrator records an export; the time comes from the database', 'admin_b', $t$select public.save_study_changes('{study_b}', '[{"entity": "analysis_export", "kind": "create", "id": "{new_id}", "values": {"run_id": "{run_b}", "analysis_state_sha256": "abababababababababababababababababababababababababababababababab", "spec_version": "daniel-test-analysis-1", "file_names": ["H1_Paired_T_Test.csv", "Analysis_Manifest.json"], "file_sha256s": ["a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1", "a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2"], "file_row_counts": [3, 0], "warning_codes": ["h2_cdi_scoring_not_verified"], "warning_counts": [3], "child_count": 3, "h1_count": 3, "h2_count": 0, "h3_count": 1, "exported_by_member_id": "{m_admin_b}"}}]')$t$,
          $t$select count(*) from public.analysis_exports where id = '{new_id}' and exported_by_member_id = '{m_admin_b}' and exported_at > timestamptz '2020-01-01 00:00:00+00' and file_row_counts = array[3, 0]$t$, 'count=1'),
        (1637, '16. Persistent analysis and exports (0012)', 'an export cannot be recorded in the name of another member', 'admin_b', null,
          $t$select public.save_study_changes('{study_b}', '[{"entity": "analysis_export", "kind": "create", "id": "{new_id}", "values": {"run_id": "{run_b}", "analysis_state_sha256": "abababababababababababababababababababababababababababababababab", "spec_version": "daniel-test-analysis-1", "file_names": ["H1_Paired_T_Test.csv", "Analysis_Manifest.json"], "file_sha256s": ["a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1", "a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2"], "file_row_counts": [3, 0], "warning_codes": ["h2_cdi_scoring_not_verified"], "warning_counts": [3], "child_count": 3, "h1_count": 3, "h2_count": 0, "h3_count": 1, "exported_by_member_id": "{m_researcher_a_in_b}"}}]')$t$, 'error=42501'),
        (1638, '16. Persistent analysis and exports (0012)', 'a viewer of study B cannot record an export there', 'researcher_a', null,
          $t$insert into public.analysis_exports (study_id, run_id, analysis_state_sha256, spec_version, file_names, file_sha256s, file_row_counts, child_count, h1_count, h2_count, h3_count, exported_by_member_id) values ('{study_b}', '{run_b}', repeat('ab', 32), 'daniel-test-analysis-1', array['H1_Paired_T_Test.csv'], array[repeat('a1', 32)], array[3], 3, 3, 0, 1, '{m_researcher_a_in_b}')$t$, 'error=42501'),
        (1639, '16. Persistent analysis and exports (0012)', 'an export names known files only, each with its hash and row count', 'admin_b', null,
          $t$select public.save_study_changes('{study_b}', '[{"entity": "analysis_export", "kind": "create", "id": "{new_id}", "values": {"run_id": "{run_b}", "analysis_state_sha256": "abababababababababababababababababababababababababababababababab", "spec_version": "daniel-test-analysis-1", "file_names": ["H1_Paired_T_Test.csv", "participants.xlsx"], "file_sha256s": ["a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1", "a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2"], "file_row_counts": [3, 0], "warning_codes": ["h2_cdi_scoring_not_verified"], "warning_counts": [3], "child_count": 3, "h1_count": 3, "h2_count": 0, "h3_count": 1, "exported_by_member_id": "{m_admin_b}"}}]')$t$, 'error=23514'),
        (1640, '16. Persistent analysis and exports (0012)', 'an export record does not change', 'admin_b', $t$select public.save_study_changes('{study_b}', '[{"entity": "analysis_export", "kind": "create", "id": "{new_id}", "values": {"run_id": "{run_b}", "analysis_state_sha256": "abababababababababababababababababababababababababababababababab", "spec_version": "daniel-test-analysis-1", "file_names": ["H1_Paired_T_Test.csv", "Analysis_Manifest.json"], "file_sha256s": ["a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1", "a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2"], "file_row_counts": [3, 0], "warning_codes": ["h2_cdi_scoring_not_verified"], "warning_counts": [3], "child_count": 3, "h1_count": 3, "h2_count": 0, "h3_count": 1, "exported_by_member_id": "{m_admin_b}"}}]')$t$,
          $t$update public.analysis_exports set h1_count = 0 where id = '{new_id}'$t$, 'error=42501'),
        (1641, '16. Persistent analysis and exports (0012)', 'nobody deletes an analysis record through the API', 'admin_a', null,
          $t$delete from public.analysis_section_reviews where id = '{review_a}'$t$, 'error=42501'),
        (1642, '16. Persistent analysis and exports (0012)', 'the audit log records an approval and an export as column names only', 'admin_b', $t$select public.save_study_changes('{study_b}', '[{"entity": "analysis_export", "kind": "create", "id": "{new_id}", "values": {"run_id": "{run_b}", "analysis_state_sha256": "abababababababababababababababababababababababababababababababab", "spec_version": "daniel-test-analysis-1", "file_names": ["H1_Paired_T_Test.csv", "Analysis_Manifest.json"], "file_sha256s": ["a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1", "a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2"], "file_row_counts": [3, 0], "warning_codes": ["h2_cdi_scoring_not_verified"], "warning_counts": [3], "child_count": 3, "h1_count": 3, "h2_count": 0, "h3_count": 1, "exported_by_member_id": "{m_admin_b}"}}]')$t$,
          $t$select count(*) from public.audit_log where entity_type = 'analysis_exports' and record_id = '{new_id}' and action = 'insert' and actor_id = '{admin_b}' and details is null$t$, 'count=1'),
        (1643, '16. Persistent analysis and exports (0012)', 'the audit log of a decision names the changed columns, not the values', 'admin_a', $t$select public.save_study_changes('{study_a}', '[{"entity": "analysis_section_review", "kind": "update", "id": "{review_a}", "version": 1, "values": {"run_id": "{run_a}", "section_sha256": "5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a", "logical_sha256": "1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a", "origin": "pupil_native", "group_sha256": "9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a", "recording_id": "{recording_a}", "session_id": "{session_a}", "condition_id": "{cond_a_hebrew}", "printed_language": null, "decision": "rejected", "reason_code": "mapping_quality", "reference_image_id": "{image_a2}", "aoi_version_id": "{aoi_a}", "source_file_sha256s": ["f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1"], "label_sha256s": ["c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1"], "context_sha256": "e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1", "configuration_sha256": "e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2", "data_sha256": "e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3", "row_count": 12, "quarantined_row_count": 0, "print_ms": 1500, "print_count": 5, "illustration_ms": 8500, "illustration_count": 7, "other_print_ms": 0, "other_print_count": 0, "other_page_ms": 0, "other_page_count": 0, "off_book_ms": 0, "off_book_count": 0, "mapping_missing_ms": 0, "mapping_missing_count": 0, "unknown_ms": 0, "unknown_count": 0, "flag_codes": [], "quarantine_codes": [], "decided_by_member_id": "{m_admin_a}"}}]')$t$,
          $t$select count(*) from public.audit_log where entity_type = 'analysis_section_reviews' and record_id = '{review_a}' and action = 'update' and changed_columns @> array['decision', 'reason_code'] and not (changed_columns && array['print_ms']) and details is null$t$, 'count=1'),
        (1644, '16. Persistent analysis and exports (0012)', 'an export of another study is refused', 'admin_b', null,
          $t$select public.save_study_changes('{study_a}', '[{"entity": "analysis_export", "kind": "create", "id": "{new_id}", "values": {"run_id": "{run_a}", "analysis_state_sha256": "abababababababababababababababababababababababababababababababab", "spec_version": "daniel-test-analysis-1", "file_names": ["H1_Paired_T_Test.csv", "Analysis_Manifest.json"], "file_sha256s": ["a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1", "a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2"], "file_row_counts": [3, 0], "warning_codes": ["h2_cdi_scoring_not_verified"], "warning_counts": [3], "child_count": 3, "h1_count": 3, "h2_count": 0, "h3_count": 1, "exported_by_member_id": "{m_admin_b}"}}]')$t$, 'error=42501'),

        -- ---------------------------------------------------------------- 17
        (1700, '17. AOI geometry (0013)', 'aoi_sets holds no image, file name, path, URL or free text', 'owner', null,
          $t$select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'aoi_sets' and column_name ~ '(^|_)(data|pixels?|blob|bytes|path|url|uri|file|folder|name|notes?|comment|title|label)($|_)'$t$, 'count=0'),
        (1701, '17. AOI geometry (0013)', 'a researcher creates a draft bound to its reference image; the times come from the database', 'researcher_a', $t$select public.save_study_changes('{study_a}', '[{"entity": "aoi_set", "kind": "create", "id": "{new_id}", "values": {"reference_image_id": "{image_a1}", "version_number": 1, "image_sha256": "a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1", "image_width_px": 64, "image_height_px": 40, "regions": [{"id": "R1", "category": "print", "shape": "rectangle", "points": [{"x": 8, "y": 4}, {"x": 56, "y": 12}], "normalized": [{"x": 0.125, "y": 0.1}, {"x": 0.875, "y": 0.3}]}], "resolutions": [], "geometry_sha256": "6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c", "based_on_set_id": null, "created_by_member_id": "{m_researcher_a}", "edited_by_member_id": "{m_researcher_a}"}}]')$t$,
          $t$select count(*) from public.aoi_sets where id = '{new_id}' and status = 'draft' and version_number = 1 and created_by_member_id = '{m_researcher_a}' and edited_at > timestamptz '2020-01-01 00:00:00+00' and reviewed_at is null$t$, 'count=1'),
        (1702, '17. AOI geometry (0013)', 'a draft bound to another image hash is refused', 'researcher_a', null,
          $t$select public.save_study_changes('{study_a}', '[{"entity": "aoi_set", "kind": "create", "id": "{new_id}", "values": {"reference_image_id": "{image_a1}", "version_number": 1, "image_sha256": "a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2", "image_width_px": 64, "image_height_px": 40, "regions": [{"id": "R1", "category": "print", "shape": "rectangle", "points": [{"x": 8, "y": 4}, {"x": 56, "y": 12}], "normalized": [{"x": 0.125, "y": 0.1}, {"x": 0.875, "y": 0.3}]}], "resolutions": [], "geometry_sha256": "6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c", "based_on_set_id": null, "created_by_member_id": "{m_researcher_a}", "edited_by_member_id": "{m_researcher_a}"}}]')$t$, 'error=23514'),
        (1703, '17. AOI geometry (0013)', 'a draft bound to other image dimensions is refused', 'researcher_a', null,
          $t$select public.save_study_changes('{study_a}', '[{"entity": "aoi_set", "kind": "create", "id": "{new_id}", "values": {"reference_image_id": "{image_a1}", "version_number": 1, "image_sha256": "a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1", "image_width_px": 128, "image_height_px": 80, "regions": [{"id": "R1", "category": "print", "shape": "rectangle", "points": [{"x": 8, "y": 4}, {"x": 56, "y": 12}], "normalized": [{"x": 0.125, "y": 0.1}, {"x": 0.875, "y": 0.3}]}], "resolutions": [], "geometry_sha256": "6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c", "based_on_set_id": null, "created_by_member_id": "{m_researcher_a}", "edited_by_member_id": "{m_researcher_a}"}}]')$t$, 'error=23514'),
        (1704, '17. AOI geometry (0013)', 'a version number out of sequence is refused', 'researcher_a', null,
          $t$select public.save_study_changes('{study_a}', '[{"entity": "aoi_set", "kind": "create", "id": "{new_id}", "values": {"reference_image_id": "{image_a1}", "version_number": 2, "image_sha256": "a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1", "image_width_px": 64, "image_height_px": 40, "regions": [{"id": "R1", "category": "print", "shape": "rectangle", "points": [{"x": 8, "y": 4}, {"x": 56, "y": 12}], "normalized": [{"x": 0.125, "y": 0.1}, {"x": 0.875, "y": 0.3}]}], "resolutions": [], "geometry_sha256": "6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c", "based_on_set_id": null, "created_by_member_id": "{m_researcher_a}", "edited_by_member_id": "{m_researcher_a}"}}]')$t$, 'error=23514'),
        (1705, '17. AOI geometry (0013)', 'a draft in the name of another member is refused', 'researcher_a', null,
          $t$select public.save_study_changes('{study_a}', '[{"entity": "aoi_set", "kind": "create", "id": "{new_id}", "values": {"reference_image_id": "{image_a1}", "version_number": 1, "image_sha256": "a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1", "image_width_px": 64, "image_height_px": 40, "regions": [{"id": "R1", "category": "print", "shape": "rectangle", "points": [{"x": 8, "y": 4}, {"x": 56, "y": 12}], "normalized": [{"x": 0.125, "y": 0.1}, {"x": 0.875, "y": 0.3}]}], "resolutions": [], "geometry_sha256": "6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c", "based_on_set_id": null, "created_by_member_id": "{m_admin_a}", "edited_by_member_id": "{m_admin_a}"}}]')$t$, 'error=42501'),
        (1706, '17. AOI geometry (0013)', 'a second open version of an image is refused', 'researcher_a', null,
          $t$select public.save_study_changes('{study_a}', '[{"entity": "aoi_set", "kind": "create", "id": "{new_id}", "values": {"reference_image_id": "{image_a2}", "version_number": 3, "image_sha256": "a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2", "image_width_px": 64, "image_height_px": 40, "regions": [{"id": "R1", "category": "print", "shape": "rectangle", "points": [{"x": 8, "y": 4}, {"x": 56, "y": 12}], "normalized": [{"x": 0.125, "y": 0.1}, {"x": 0.875, "y": 0.3}]}], "resolutions": [], "geometry_sha256": "6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c", "based_on_set_id": "{aoi_set_a2}", "created_by_member_id": "{m_researcher_a}", "edited_by_member_id": "{m_researcher_a}"}}]')$t$, 'error=23505'),
        (1707, '17. AOI geometry (0013)', 'a vertex between pixel edges is refused', 'researcher_a', null,
          $t$select public.save_study_changes('{study_a}', '[{"entity": "aoi_set", "kind": "create", "id": "{new_id}", "values": {"reference_image_id": "{image_a1}", "version_number": 1, "image_sha256": "a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1", "image_width_px": 64, "image_height_px": 40, "regions": [{"id": "R1", "category": "print", "shape": "rectangle", "points": [{"x": 8.5, "y": 4}, {"x": 56, "y": 12}], "normalized": [{"x": 0.1328125, "y": 0.1}, {"x": 0.875, "y": 0.3}]}], "resolutions": [], "geometry_sha256": "6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c", "based_on_set_id": null, "created_by_member_id": "{m_researcher_a}", "edited_by_member_id": "{m_researcher_a}"}}]')$t$, 'error=23514'),
        (1708, '17. AOI geometry (0013)', 'a vertex outside the image is refused', 'researcher_a', null,
          $t$select public.save_study_changes('{study_a}', '[{"entity": "aoi_set", "kind": "create", "id": "{new_id}", "values": {"reference_image_id": "{image_a1}", "version_number": 1, "image_sha256": "a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1", "image_width_px": 64, "image_height_px": 40, "regions": [{"id": "R1", "category": "print", "shape": "rectangle", "points": [{"x": 8, "y": 4}, {"x": 65, "y": 12}], "normalized": [{"x": 0.125, "y": 0.1}, {"x": 1.015625, "y": 0.3}]}], "resolutions": [], "geometry_sha256": "6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c", "based_on_set_id": null, "created_by_member_id": "{m_researcher_a}", "edited_by_member_id": "{m_researcher_a}"}}]')$t$, 'error=23514'),
        (1709, '17. AOI geometry (0013)', 'normalised points that differ from the pixel points are refused', 'researcher_a', null,
          $t$select public.save_study_changes('{study_a}', '[{"entity": "aoi_set", "kind": "create", "id": "{new_id}", "values": {"reference_image_id": "{image_a1}", "version_number": 1, "image_sha256": "a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1", "image_width_px": 64, "image_height_px": 40, "regions": [{"id": "R1", "category": "print", "shape": "rectangle", "points": [{"x": 8, "y": 4}, {"x": 56, "y": 12}], "normalized": [{"x": 0.125, "y": 0.1}, {"x": 0.875, "y": 0.31}]}], "resolutions": [], "geometry_sha256": "6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c", "based_on_set_id": null, "created_by_member_id": "{m_researcher_a}", "edited_by_member_id": "{m_researcher_a}"}}]')$t$, 'error=23514'),
        (1710, '17. AOI geometry (0013)', 'a rectangle stored by other corners is refused', 'researcher_a', null,
          $t$select public.save_study_changes('{study_a}', '[{"entity": "aoi_set", "kind": "create", "id": "{new_id}", "values": {"reference_image_id": "{image_a1}", "version_number": 1, "image_sha256": "a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1", "image_width_px": 64, "image_height_px": 40, "regions": [{"id": "R1", "category": "print", "shape": "rectangle", "points": [{"x": 56, "y": 12}, {"x": 8, "y": 4}], "normalized": [{"x": 0.875, "y": 0.3}, {"x": 0.125, "y": 0.1}]}], "resolutions": [], "geometry_sha256": "6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c", "based_on_set_id": null, "created_by_member_id": "{m_researcher_a}", "edited_by_member_id": "{m_researcher_a}"}}]')$t$, 'error=23514'),
        (1711, '17. AOI geometry (0013)', 'a derived gaze state (off_book) is never drawn', 'researcher_a', null,
          $t$select public.save_study_changes('{study_a}', '[{"entity": "aoi_set", "kind": "create", "id": "{new_id}", "values": {"reference_image_id": "{image_a1}", "version_number": 1, "image_sha256": "a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1", "image_width_px": 64, "image_height_px": 40, "regions": [{"id": "R1", "category": "off_book", "shape": "rectangle", "points": [{"x": 8, "y": 4}, {"x": 56, "y": 12}], "normalized": [{"x": 0.125, "y": 0.1}, {"x": 0.875, "y": 0.3}]}], "resolutions": [], "geometry_sha256": "6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c", "based_on_set_id": null, "created_by_member_id": "{m_researcher_a}", "edited_by_member_id": "{m_researcher_a}"}}]')$t$, 'error=23514'),
        (1712, '17. AOI geometry (0013)', 'a region with an unknown key (free text) is refused', 'researcher_a', null,
          $t$select public.save_study_changes('{study_a}', '[{"entity": "aoi_set", "kind": "create", "id": "{new_id}", "values": {"reference_image_id": "{image_a1}", "version_number": 1, "image_sha256": "a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1", "image_width_px": 64, "image_height_px": 40, "regions": [{"id": "R1", "category": "print", "shape": "rectangle", "points": [{"x": 8, "y": 4}, {"x": 56, "y": 12}], "normalized": [{"x": 0.125, "y": 0.1}, {"x": 0.875, "y": 0.3}], "label": "page text"}], "resolutions": [], "geometry_sha256": "6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c", "based_on_set_id": null, "created_by_member_id": "{m_researcher_a}", "edited_by_member_id": "{m_researcher_a}"}}]')$t$, 'error=23514'),
        (1713, '17. AOI geometry (0013)', 'a polygon of two vertices is refused', 'researcher_a', null,
          $t$select public.save_study_changes('{study_a}', '[{"entity": "aoi_set", "kind": "create", "id": "{new_id}", "values": {"reference_image_id": "{image_a1}", "version_number": 1, "image_sha256": "a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1", "image_width_px": 64, "image_height_px": 40, "regions": [{"id": "R1", "category": "print", "shape": "polygon", "points": [{"x": 8, "y": 4}, {"x": 56, "y": 12}], "normalized": [{"x": 0.125, "y": 0.1}, {"x": 0.875, "y": 0.3}]}], "resolutions": [], "geometry_sha256": "6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c", "based_on_set_id": null, "created_by_member_id": "{m_researcher_a}", "edited_by_member_id": "{m_researcher_a}"}}]')$t$, 'error=23514'),
        (1714, '17. AOI geometry (0013)', 'an overlap resolution naming a region outside the set is refused', 'researcher_a', null,
          $t$select public.save_study_changes('{study_a}', '[{"entity": "aoi_set", "kind": "create", "id": "{new_id}", "values": {"reference_image_id": "{image_a1}", "version_number": 1, "image_sha256": "a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1", "image_width_px": 64, "image_height_px": 40, "regions": [{"id": "R1", "category": "print", "shape": "rectangle", "points": [{"x": 8, "y": 4}, {"x": 56, "y": 12}], "normalized": [{"x": 0.125, "y": 0.1}, {"x": 0.875, "y": 0.3}]}], "resolutions": [{"regionA": "R1", "regionB": "R9", "winner": "R1"}], "geometry_sha256": "6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c", "based_on_set_id": null, "created_by_member_id": "{m_researcher_a}", "edited_by_member_id": "{m_researcher_a}"}}]')$t$, 'error=23514'),
        (1715, '17. AOI geometry (0013)', 'a researcher edits the draft geometry; the editor is the caller', 'researcher_a', $t$select public.save_study_changes('{study_a}', '[{"entity": "aoi_set", "kind": "update", "id": "{aoi_set_a2}", "version": 1, "values": {"status": "draft", "regions": [{"id": "R1", "category": "print", "shape": "rectangle", "points": [{"x": 8, "y": 4}, {"x": 56, "y": 12}], "normalized": [{"x": 0.125, "y": 0.1}, {"x": 0.875, "y": 0.3}]}, {"id": "R2", "category": "illustration", "shape": "polygon", "points": [{"x": 0, "y": 16}, {"x": 64, "y": 16}, {"x": 32, "y": 40}], "normalized": [{"x": 0, "y": 0.4}, {"x": 1, "y": 0.4}, {"x": 0.5, "y": 1}]}], "resolutions": [], "geometry_sha256": "6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c", "edited_by_member_id": "{m_researcher_a}", "reviewed_by_member_id": null, "approved_by_member_id": null, "superseded_by_set_id": null, "archived": false}}]')$t$,
          $t$select count(*) from public.aoi_sets where id = '{aoi_set_a2}' and jsonb_array_length(regions) = 2 and geometry_sha256 = '6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c' and edited_by_member_id = '{m_researcher_a}' and status = 'draft'$t$, 'count=1'),
        (1716, '17. AOI geometry (0013)', 'a geometry edit in the name of another member is refused', 'researcher_a', null,
          $t$select public.save_study_changes('{study_a}', '[{"entity": "aoi_set", "kind": "update", "id": "{aoi_set_a2}", "version": 1, "values": {"status": "draft", "regions": [{"id": "R1", "category": "print", "shape": "rectangle", "points": [{"x": 8, "y": 4}, {"x": 56, "y": 12}], "normalized": [{"x": 0.125, "y": 0.1}, {"x": 0.875, "y": 0.3}]}, {"id": "R2", "category": "illustration", "shape": "polygon", "points": [{"x": 0, "y": 16}, {"x": 64, "y": 16}, {"x": 32, "y": 40}], "normalized": [{"x": 0, "y": 0.4}, {"x": 1, "y": 0.4}, {"x": 0.5, "y": 1}]}], "resolutions": [], "geometry_sha256": "6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c", "edited_by_member_id": "{m_admin_a}", "reviewed_by_member_id": null, "approved_by_member_id": null, "superseded_by_set_id": null, "archived": false}}]')$t$, 'error=42501'),
        (1717, '17. AOI geometry (0013)', 'the editor does not change without the geometry', 'researcher_a', null,
          $t$select public.save_study_changes('{study_a}', '[{"entity": "aoi_set", "kind": "update", "id": "{aoi_set_a2}", "version": 1, "values": {"status": "draft", "regions": [{"id": "R1", "category": "print", "shape": "rectangle", "points": [{"x": 8, "y": 4}, {"x": 56, "y": 12}], "normalized": [{"x": 0.125, "y": 0.1}, {"x": 0.875, "y": 0.3}]}], "resolutions": [], "geometry_sha256": "6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a", "edited_by_member_id": "{m_admin_a}", "reviewed_by_member_id": null, "approved_by_member_id": null, "superseded_by_set_id": null, "archived": false}}]')$t$, 'error=23514'),
        (1718, '17. AOI geometry (0013)', 'a researcher marks the draft reviewed; the time comes from the database', 'researcher_a', $t$select public.save_study_changes('{study_a}', '[{"entity": "aoi_set", "kind": "update", "id": "{aoi_set_a2}", "version": 1, "values": {"status": "reviewed", "regions": [{"id": "R1", "category": "print", "shape": "rectangle", "points": [{"x": 8, "y": 4}, {"x": 56, "y": 12}], "normalized": [{"x": 0.125, "y": 0.1}, {"x": 0.875, "y": 0.3}]}], "resolutions": [], "geometry_sha256": "6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a", "edited_by_member_id": "{m_researcher_a}", "reviewed_by_member_id": "{m_researcher_a}", "approved_by_member_id": null, "superseded_by_set_id": null, "archived": false}}]')$t$,
          $t$select count(*) from public.aoi_sets where id = '{aoi_set_a2}' and status = 'reviewed' and reviewed_by_member_id = '{m_researcher_a}' and reviewed_at is not null$t$, 'count=1'),
        (1719, '17. AOI geometry (0013)', 'a review in the name of another member is refused', 'researcher_a', null,
          $t$select public.save_study_changes('{study_a}', '[{"entity": "aoi_set", "kind": "update", "id": "{aoi_set_a2}", "version": 1, "values": {"status": "reviewed", "regions": [{"id": "R1", "category": "print", "shape": "rectangle", "points": [{"x": 8, "y": 4}, {"x": 56, "y": 12}], "normalized": [{"x": 0.125, "y": 0.1}, {"x": 0.875, "y": 0.3}]}], "resolutions": [], "geometry_sha256": "6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a", "edited_by_member_id": "{m_researcher_a}", "reviewed_by_member_id": "{m_admin_a}", "approved_by_member_id": null, "superseded_by_set_id": null, "archived": false}}]')$t$, 'error=42501'),
        (1720, '17. AOI geometry (0013)', 'a reviewed version whose geometry changes is a draft', 'researcher_a', $t$select public.save_study_changes('{study_a}', '[{"entity": "aoi_set", "kind": "update", "id": "{aoi_set_a2}", "version": 1, "values": {"status": "reviewed", "regions": [{"id": "R1", "category": "print", "shape": "rectangle", "points": [{"x": 8, "y": 4}, {"x": 56, "y": 12}], "normalized": [{"x": 0.125, "y": 0.1}, {"x": 0.875, "y": 0.3}]}], "resolutions": [], "geometry_sha256": "6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a", "edited_by_member_id": "{m_researcher_a}", "reviewed_by_member_id": "{m_researcher_a}", "approved_by_member_id": null, "superseded_by_set_id": null, "archived": false}}]')$t$,
          $t$select public.save_study_changes('{study_a}', '[{"entity": "aoi_set", "kind": "update", "id": "{aoi_set_a2}", "version": 2, "values": {"status": "reviewed", "regions": [{"id": "R1", "category": "print", "shape": "rectangle", "points": [{"x": 8, "y": 4}, {"x": 56, "y": 12}], "normalized": [{"x": 0.125, "y": 0.1}, {"x": 0.875, "y": 0.3}]}, {"id": "R2", "category": "illustration", "shape": "polygon", "points": [{"x": 0, "y": 16}, {"x": 64, "y": 16}, {"x": 32, "y": 40}], "normalized": [{"x": 0, "y": 0.4}, {"x": 1, "y": 0.4}, {"x": 0.5, "y": 1}]}], "resolutions": [], "geometry_sha256": "6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c", "edited_by_member_id": "{m_researcher_a}", "reviewed_by_member_id": "{m_researcher_a}", "approved_by_member_id": null, "superseded_by_set_id": null, "archived": false}}]')$t$, 'error=23514'),
        (1721, '17. AOI geometry (0013)', 'a draft is not approved without a review', 'admin_a', null,
          $t$select public.save_study_changes('{study_a}', '[{"entity": "aoi_set", "kind": "update", "id": "{aoi_set_a2}", "version": 1, "values": {"status": "approved", "regions": [{"id": "R1", "category": "print", "shape": "rectangle", "points": [{"x": 8, "y": 4}, {"x": 56, "y": 12}], "normalized": [{"x": 0.125, "y": 0.1}, {"x": 0.875, "y": 0.3}]}], "resolutions": [], "geometry_sha256": "6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a", "edited_by_member_id": "{m_researcher_a}", "reviewed_by_member_id": "{m_researcher_a}", "approved_by_member_id": "{m_admin_a}", "superseded_by_set_id": null, "archived": false}}]')$t$, 'error=23514'),
        (1722, '17. AOI geometry (0013)', 'approving a version supersedes the approved one in the same save', 'admin_a', $t$select public.save_study_changes('{study_a}', '[{"entity": "aoi_set", "kind": "update", "id": "{aoi_set_a2}", "version": 1, "values": {"status": "reviewed", "regions": [{"id": "R1", "category": "print", "shape": "rectangle", "points": [{"x": 8, "y": 4}, {"x": 56, "y": 12}], "normalized": [{"x": 0.125, "y": 0.1}, {"x": 0.875, "y": 0.3}]}], "resolutions": [], "geometry_sha256": "6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a", "edited_by_member_id": "{m_researcher_a}", "reviewed_by_member_id": "{m_admin_a}", "approved_by_member_id": null, "superseded_by_set_id": null, "archived": false}}]'); select public.save_study_changes('{study_a}', '[{"entity": "aoi_set", "kind": "update", "id": "{aoi_set_a1}", "version": 3, "values": {"status": "superseded", "regions": [{"id": "R1", "category": "print", "shape": "rectangle", "points": [{"x": 8, "y": 4}, {"x": 56, "y": 12}], "normalized": [{"x": 0.125, "y": 0.1}, {"x": 0.875, "y": 0.3}]}], "resolutions": [], "geometry_sha256": "6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a", "edited_by_member_id": "{m_researcher_a}", "reviewed_by_member_id": "{m_researcher_a}", "approved_by_member_id": "{m_admin_a}", "superseded_by_set_id": "{aoi_set_a2}", "archived": false}}, {"entity": "aoi_set", "kind": "update", "id": "{aoi_set_a2}", "version": 2, "values": {"status": "approved", "regions": [{"id": "R1", "category": "print", "shape": "rectangle", "points": [{"x": 8, "y": 4}, {"x": 56, "y": 12}], "normalized": [{"x": 0.125, "y": 0.1}, {"x": 0.875, "y": 0.3}]}], "resolutions": [], "geometry_sha256": "6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a", "edited_by_member_id": "{m_researcher_a}", "reviewed_by_member_id": "{m_admin_a}", "approved_by_member_id": "{m_admin_a}", "superseded_by_set_id": null, "archived": false}}]')$t$,
          $t$select (select count(*) from public.aoi_sets where id = '{aoi_set_a2}' and status = 'approved' and approved_by_member_id = '{m_admin_a}' and approved_at is not null) + (select count(*) from public.aoi_sets where id = '{aoi_set_a1}' and status = 'superseded' and superseded_by_set_id = '{aoi_set_a2}' and superseded_at is not null and approved_by_member_id = '{m_admin_a}')$t$, 'count=2'),
        (1723, '17. AOI geometry (0013)', 'the approval passes the check at commit', 'admin_a', $t$select public.save_study_changes('{study_a}', '[{"entity": "aoi_set", "kind": "update", "id": "{aoi_set_a2}", "version": 1, "values": {"status": "reviewed", "regions": [{"id": "R1", "category": "print", "shape": "rectangle", "points": [{"x": 8, "y": 4}, {"x": 56, "y": 12}], "normalized": [{"x": 0.125, "y": 0.1}, {"x": 0.875, "y": 0.3}]}], "resolutions": [], "geometry_sha256": "6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a", "edited_by_member_id": "{m_researcher_a}", "reviewed_by_member_id": "{m_admin_a}", "approved_by_member_id": null, "superseded_by_set_id": null, "archived": false}}]'); select public.save_study_changes('{study_a}', '[{"entity": "aoi_set", "kind": "update", "id": "{aoi_set_a1}", "version": 3, "values": {"status": "superseded", "regions": [{"id": "R1", "category": "print", "shape": "rectangle", "points": [{"x": 8, "y": 4}, {"x": 56, "y": 12}], "normalized": [{"x": 0.125, "y": 0.1}, {"x": 0.875, "y": 0.3}]}], "resolutions": [], "geometry_sha256": "6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a", "edited_by_member_id": "{m_researcher_a}", "reviewed_by_member_id": "{m_researcher_a}", "approved_by_member_id": "{m_admin_a}", "superseded_by_set_id": "{aoi_set_a2}", "archived": false}}, {"entity": "aoi_set", "kind": "update", "id": "{aoi_set_a2}", "version": 2, "values": {"status": "approved", "regions": [{"id": "R1", "category": "print", "shape": "rectangle", "points": [{"x": 8, "y": 4}, {"x": 56, "y": 12}], "normalized": [{"x": 0.125, "y": 0.1}, {"x": 0.875, "y": 0.3}]}], "resolutions": [], "geometry_sha256": "6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a", "edited_by_member_id": "{m_researcher_a}", "reviewed_by_member_id": "{m_admin_a}", "approved_by_member_id": "{m_admin_a}", "superseded_by_set_id": null, "archived": false}}]')$t$,
          $t$set constraints public.aoi_sets_95_succession immediate$t$, 'affected=0'),
        (1724, '17. AOI geometry (0013)', 'a supersession without the approval of its successor fails at commit', 'admin_a', $t$select public.save_study_changes('{study_a}', '[{"entity": "aoi_set", "kind": "update", "id": "{aoi_set_a2}", "version": 1, "values": {"status": "reviewed", "regions": [{"id": "R1", "category": "print", "shape": "rectangle", "points": [{"x": 8, "y": 4}, {"x": 56, "y": 12}], "normalized": [{"x": 0.125, "y": 0.1}, {"x": 0.875, "y": 0.3}]}], "resolutions": [], "geometry_sha256": "6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a", "edited_by_member_id": "{m_researcher_a}", "reviewed_by_member_id": "{m_admin_a}", "approved_by_member_id": null, "superseded_by_set_id": null, "archived": false}}]'); select public.save_study_changes('{study_a}', '[{"entity": "aoi_set", "kind": "update", "id": "{aoi_set_a1}", "version": 3, "values": {"status": "superseded", "regions": [{"id": "R1", "category": "print", "shape": "rectangle", "points": [{"x": 8, "y": 4}, {"x": 56, "y": 12}], "normalized": [{"x": 0.125, "y": 0.1}, {"x": 0.875, "y": 0.3}]}], "resolutions": [], "geometry_sha256": "6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a", "edited_by_member_id": "{m_researcher_a}", "reviewed_by_member_id": "{m_researcher_a}", "approved_by_member_id": "{m_admin_a}", "superseded_by_set_id": "{aoi_set_a2}", "archived": false}}]')$t$,
          $t$set constraints public.aoi_sets_95_succession immediate$t$, 'error=23514'),
        (1725, '17. AOI geometry (0013)', 'a second approved version of an image is refused', 'admin_a', $t$select public.save_study_changes('{study_a}', '[{"entity": "aoi_set", "kind": "update", "id": "{aoi_set_a2}", "version": 1, "values": {"status": "reviewed", "regions": [{"id": "R1", "category": "print", "shape": "rectangle", "points": [{"x": 8, "y": 4}, {"x": 56, "y": 12}], "normalized": [{"x": 0.125, "y": 0.1}, {"x": 0.875, "y": 0.3}]}], "resolutions": [], "geometry_sha256": "6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a", "edited_by_member_id": "{m_researcher_a}", "reviewed_by_member_id": "{m_admin_a}", "approved_by_member_id": null, "superseded_by_set_id": null, "archived": false}}]')$t$,
          $t$select public.save_study_changes('{study_a}', '[{"entity": "aoi_set", "kind": "update", "id": "{aoi_set_a2}", "version": 2, "values": {"status": "approved", "regions": [{"id": "R1", "category": "print", "shape": "rectangle", "points": [{"x": 8, "y": 4}, {"x": 56, "y": 12}], "normalized": [{"x": 0.125, "y": 0.1}, {"x": 0.875, "y": 0.3}]}], "resolutions": [], "geometry_sha256": "6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a", "edited_by_member_id": "{m_researcher_a}", "reviewed_by_member_id": "{m_admin_a}", "approved_by_member_id": "{m_admin_a}", "superseded_by_set_id": null, "archived": false}}]')$t$, 'error=23505'),
        (1726, '17. AOI geometry (0013)', 'an approval in the name of another member is refused', 'admin_a', $t$select public.save_study_changes('{study_a}', '[{"entity": "aoi_set", "kind": "update", "id": "{aoi_set_a2}", "version": 1, "values": {"status": "reviewed", "regions": [{"id": "R1", "category": "print", "shape": "rectangle", "points": [{"x": 8, "y": 4}, {"x": 56, "y": 12}], "normalized": [{"x": 0.125, "y": 0.1}, {"x": 0.875, "y": 0.3}]}], "resolutions": [], "geometry_sha256": "6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a", "edited_by_member_id": "{m_researcher_a}", "reviewed_by_member_id": "{m_admin_a}", "approved_by_member_id": null, "superseded_by_set_id": null, "archived": false}}]')$t$,
          $t$select public.save_study_changes('{study_a}', '[{"entity": "aoi_set", "kind": "update", "id": "{aoi_set_a1}", "version": 3, "values": {"status": "superseded", "regions": [{"id": "R1", "category": "print", "shape": "rectangle", "points": [{"x": 8, "y": 4}, {"x": 56, "y": 12}], "normalized": [{"x": 0.125, "y": 0.1}, {"x": 0.875, "y": 0.3}]}], "resolutions": [], "geometry_sha256": "6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a", "edited_by_member_id": "{m_researcher_a}", "reviewed_by_member_id": "{m_researcher_a}", "approved_by_member_id": "{m_admin_a}", "superseded_by_set_id": "{aoi_set_a2}", "archived": false}}, {"entity": "aoi_set", "kind": "update", "id": "{aoi_set_a2}", "version": 2, "values": {"status": "approved", "regions": [{"id": "R1", "category": "print", "shape": "rectangle", "points": [{"x": 8, "y": 4}, {"x": 56, "y": 12}], "normalized": [{"x": 0.125, "y": 0.1}, {"x": 0.875, "y": 0.3}]}], "resolutions": [], "geometry_sha256": "6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a", "edited_by_member_id": "{m_researcher_a}", "reviewed_by_member_id": "{m_admin_a}", "approved_by_member_id": "{m_researcher_a}", "superseded_by_set_id": null, "archived": false}}]')$t$, 'error=42501'),
        (1727, '17. AOI geometry (0013)', 'the geometry of an approved version never changes', 'admin_a', null,
          $t$select public.save_study_changes('{study_a}', '[{"entity": "aoi_set", "kind": "update", "id": "{aoi_set_a1}", "version": 3, "values": {"status": "approved", "regions": [{"id": "R1", "category": "print", "shape": "rectangle", "points": [{"x": 8, "y": 4}, {"x": 56, "y": 12}], "normalized": [{"x": 0.125, "y": 0.1}, {"x": 0.875, "y": 0.3}]}, {"id": "R2", "category": "illustration", "shape": "polygon", "points": [{"x": 0, "y": 16}, {"x": 64, "y": 16}, {"x": 32, "y": 40}], "normalized": [{"x": 0, "y": 0.4}, {"x": 1, "y": 0.4}, {"x": 0.5, "y": 1}]}], "resolutions": [], "geometry_sha256": "6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c", "edited_by_member_id": "{m_researcher_a}", "reviewed_by_member_id": "{m_researcher_a}", "approved_by_member_id": "{m_admin_a}", "superseded_by_set_id": null, "archived": false}}]')$t$, 'error=42501'),
        (1728, '17. AOI geometry (0013)', 'an approved version does not return to draft', 'admin_a', null,
          $t$select public.save_study_changes('{study_a}', '[{"entity": "aoi_set", "kind": "update", "id": "{aoi_set_a1}", "version": 3, "values": {"status": "draft", "regions": [{"id": "R1", "category": "print", "shape": "rectangle", "points": [{"x": 8, "y": 4}, {"x": 56, "y": 12}], "normalized": [{"x": 0.125, "y": 0.1}, {"x": 0.875, "y": 0.3}]}], "resolutions": [], "geometry_sha256": "6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a", "edited_by_member_id": "{m_researcher_a}", "reviewed_by_member_id": null, "approved_by_member_id": null, "superseded_by_set_id": null, "archived": false}}]')$t$, 'error=42501'),
        (1729, '17. AOI geometry (0013)', 'an approved version is not archived', 'admin_a', null,
          $t$select public.save_study_changes('{study_a}', '[{"entity": "aoi_set", "kind": "update", "id": "{aoi_set_a1}", "version": 3, "values": {"status": "approved", "regions": [{"id": "R1", "category": "print", "shape": "rectangle", "points": [{"x": 8, "y": 4}, {"x": 56, "y": 12}], "normalized": [{"x": 0.125, "y": 0.1}, {"x": 0.875, "y": 0.3}]}], "resolutions": [], "geometry_sha256": "6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a", "edited_by_member_id": "{m_researcher_a}", "reviewed_by_member_id": "{m_researcher_a}", "approved_by_member_id": "{m_admin_a}", "superseded_by_set_id": null, "archived": true}}]')$t$, 'error=42501'),
        (1730, '17. AOI geometry (0013)', 'a version is superseded only by a reviewed or approved newer version', 'admin_a', null,
          $t$select public.save_study_changes('{study_a}', '[{"entity": "aoi_set", "kind": "update", "id": "{aoi_set_a1}", "version": 3, "values": {"status": "superseded", "regions": [{"id": "R1", "category": "print", "shape": "rectangle", "points": [{"x": 8, "y": 4}, {"x": 56, "y": 12}], "normalized": [{"x": 0.125, "y": 0.1}, {"x": 0.875, "y": 0.3}]}], "resolutions": [], "geometry_sha256": "6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a", "edited_by_member_id": "{m_researcher_a}", "reviewed_by_member_id": "{m_researcher_a}", "approved_by_member_id": "{m_admin_a}", "superseded_by_set_id": "{aoi_set_a2}", "archived": false}}]')$t$, 'error=23514'),
        (1731, '17. AOI geometry (0013)', 'a superseded version never changes', 'admin_a', $t$select public.save_study_changes('{study_a}', '[{"entity": "aoi_set", "kind": "update", "id": "{aoi_set_a2}", "version": 1, "values": {"status": "reviewed", "regions": [{"id": "R1", "category": "print", "shape": "rectangle", "points": [{"x": 8, "y": 4}, {"x": 56, "y": 12}], "normalized": [{"x": 0.125, "y": 0.1}, {"x": 0.875, "y": 0.3}]}], "resolutions": [], "geometry_sha256": "6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a", "edited_by_member_id": "{m_researcher_a}", "reviewed_by_member_id": "{m_admin_a}", "approved_by_member_id": null, "superseded_by_set_id": null, "archived": false}}]'); select public.save_study_changes('{study_a}', '[{"entity": "aoi_set", "kind": "update", "id": "{aoi_set_a1}", "version": 3, "values": {"status": "superseded", "regions": [{"id": "R1", "category": "print", "shape": "rectangle", "points": [{"x": 8, "y": 4}, {"x": 56, "y": 12}], "normalized": [{"x": 0.125, "y": 0.1}, {"x": 0.875, "y": 0.3}]}], "resolutions": [], "geometry_sha256": "6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a", "edited_by_member_id": "{m_researcher_a}", "reviewed_by_member_id": "{m_researcher_a}", "approved_by_member_id": "{m_admin_a}", "superseded_by_set_id": "{aoi_set_a2}", "archived": false}}, {"entity": "aoi_set", "kind": "update", "id": "{aoi_set_a2}", "version": 2, "values": {"status": "approved", "regions": [{"id": "R1", "category": "print", "shape": "rectangle", "points": [{"x": 8, "y": 4}, {"x": 56, "y": 12}], "normalized": [{"x": 0.125, "y": 0.1}, {"x": 0.875, "y": 0.3}]}], "resolutions": [], "geometry_sha256": "6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a", "edited_by_member_id": "{m_researcher_a}", "reviewed_by_member_id": "{m_admin_a}", "approved_by_member_id": "{m_admin_a}", "superseded_by_set_id": null, "archived": false}}]')$t$,
          $t$select public.save_study_changes('{study_a}', '[{"entity": "aoi_set", "kind": "update", "id": "{aoi_set_a1}", "version": 4, "values": {"status": "approved", "regions": [{"id": "R1", "category": "print", "shape": "rectangle", "points": [{"x": 8, "y": 4}, {"x": 56, "y": 12}], "normalized": [{"x": 0.125, "y": 0.1}, {"x": 0.875, "y": 0.3}]}], "resolutions": [], "geometry_sha256": "6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a", "edited_by_member_id": "{m_researcher_a}", "reviewed_by_member_id": "{m_researcher_a}", "approved_by_member_id": "{m_admin_a}", "superseded_by_set_id": null, "archived": false}}]')$t$, 'error=42501'),
        (1732, '17. AOI geometry (0013)', 'a researcher does not archive a draft', 'researcher_a', null,
          $t$select public.save_study_changes('{study_a}', '[{"entity": "aoi_set", "kind": "update", "id": "{aoi_set_a2}", "version": 1, "values": {"status": "draft", "regions": [{"id": "R1", "category": "print", "shape": "rectangle", "points": [{"x": 8, "y": 4}, {"x": 56, "y": 12}], "normalized": [{"x": 0.125, "y": 0.1}, {"x": 0.875, "y": 0.3}]}], "resolutions": [], "geometry_sha256": "6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a", "edited_by_member_id": "{m_researcher_a}", "reviewed_by_member_id": null, "approved_by_member_id": null, "superseded_by_set_id": null, "archived": true}}]')$t$, 'error=42501'),
        (1733, '17. AOI geometry (0013)', 'an administrator archives a draft, and a new draft may follow', 'admin_a', $t$select public.save_study_changes('{study_a}', '[{"entity": "aoi_set", "kind": "update", "id": "{aoi_set_a2}", "version": 1, "values": {"status": "draft", "regions": [{"id": "R1", "category": "print", "shape": "rectangle", "points": [{"x": 8, "y": 4}, {"x": 56, "y": 12}], "normalized": [{"x": 0.125, "y": 0.1}, {"x": 0.875, "y": 0.3}]}], "resolutions": [], "geometry_sha256": "6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a", "edited_by_member_id": "{m_researcher_a}", "reviewed_by_member_id": null, "approved_by_member_id": null, "superseded_by_set_id": null, "archived": true}}, {"entity": "aoi_set", "kind": "create", "id": "{new_id}", "values": {"reference_image_id": "{image_a2}", "version_number": 3, "image_sha256": "a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2", "image_width_px": 64, "image_height_px": 40, "regions": [{"id": "R1", "category": "print", "shape": "rectangle", "points": [{"x": 8, "y": 4}, {"x": 56, "y": 12}], "normalized": [{"x": 0.125, "y": 0.1}, {"x": 0.875, "y": 0.3}]}], "resolutions": [], "geometry_sha256": "6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c", "based_on_set_id": "{aoi_set_a1}", "created_by_member_id": "{m_admin_a}", "edited_by_member_id": "{m_admin_a}"}}]')$t$,
          $t$select count(*) from public.aoi_sets where reference_image_id = '{image_a2}' and ((id = '{aoi_set_a2}' and archived_at is not null) or (id = '{new_id}' and version_number = 3 and status = 'draft'))$t$, 'count=2'),
        (1734, '17. AOI geometry (0013)', 'an archived version is never restored', 'admin_a', $t$select public.save_study_changes('{study_a}', '[{"entity": "aoi_set", "kind": "update", "id": "{aoi_set_a2}", "version": 1, "values": {"status": "draft", "regions": [{"id": "R1", "category": "print", "shape": "rectangle", "points": [{"x": 8, "y": 4}, {"x": 56, "y": 12}], "normalized": [{"x": 0.125, "y": 0.1}, {"x": 0.875, "y": 0.3}]}], "resolutions": [], "geometry_sha256": "6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a", "edited_by_member_id": "{m_researcher_a}", "reviewed_by_member_id": null, "approved_by_member_id": null, "superseded_by_set_id": null, "archived": true}}]')$t$,
          $t$select public.save_study_changes('{study_a}', '[{"entity": "aoi_set", "kind": "update", "id": "{aoi_set_a2}", "version": 2, "values": {"status": "draft", "regions": [{"id": "R1", "category": "print", "shape": "rectangle", "points": [{"x": 8, "y": 4}, {"x": 56, "y": 12}], "normalized": [{"x": 0.125, "y": 0.1}, {"x": 0.875, "y": 0.3}]}], "resolutions": [], "geometry_sha256": "6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a", "edited_by_member_id": "{m_researcher_a}", "reviewed_by_member_id": null, "approved_by_member_id": null, "superseded_by_set_id": null, "archived": false}}]')$t$, 'error=42501'),
        (1735, '17. AOI geometry (0013)', 'a viewer reads the versions of the study', 'viewer_a', null,
          $t$select count(*) from public.aoi_sets where study_id = '{study_a}'$t$, 'count=2'),
        (1736, '17. AOI geometry (0013)', 'a viewer cannot create a version', 'viewer_a', null,
          $t$select public.save_study_changes('{study_a}', '[{"entity": "aoi_set", "kind": "create", "id": "{new_id}", "values": {"reference_image_id": "{image_a1}", "version_number": 1, "image_sha256": "a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1", "image_width_px": 64, "image_height_px": 40, "regions": [{"id": "R1", "category": "print", "shape": "rectangle", "points": [{"x": 8, "y": 4}, {"x": 56, "y": 12}], "normalized": [{"x": 0.125, "y": 0.1}, {"x": 0.875, "y": 0.3}]}], "resolutions": [], "geometry_sha256": "6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c", "based_on_set_id": null, "created_by_member_id": "{m_viewer_a}", "edited_by_member_id": "{m_viewer_a}"}}]')$t$, 'error=42501'),
        (1737, '17. AOI geometry (0013)', 'an administrator of study B sees no version of study A', 'admin_b', null,
          $t$select count(*) from public.aoi_sets where study_id = '{study_a}'$t$, 'count=0'),
        (1738, '17. AOI geometry (0013)', 'a version bound to an image of another study is refused', 'researcher_a', null,
          $t$select public.save_study_changes('{study_a}', '[{"entity": "aoi_set", "kind": "create", "id": "{new_id}", "values": {"reference_image_id": "{image_b1}", "version_number": 1, "image_sha256": "b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1", "image_width_px": 64, "image_height_px": 40, "regions": [{"id": "R1", "category": "print", "shape": "rectangle", "points": [{"x": 8, "y": 4}, {"x": 56, "y": 12}], "normalized": [{"x": 0.125, "y": 0.1}, {"x": 0.875, "y": 0.3}]}], "resolutions": [], "geometry_sha256": "6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c", "based_on_set_id": null, "created_by_member_id": "{m_researcher_a}", "edited_by_member_id": "{m_researcher_a}"}}]')$t$, 'error=23514'),
        (1739, '17. AOI geometry (0013)', 'a version based on a version of another image is refused', 'researcher_a', null,
          $t$select public.save_study_changes('{study_a}', '[{"entity": "aoi_set", "kind": "create", "id": "{new_id}", "values": {"reference_image_id": "{image_a1}", "version_number": 1, "image_sha256": "a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1", "image_width_px": 64, "image_height_px": 40, "regions": [{"id": "R1", "category": "print", "shape": "rectangle", "points": [{"x": 8, "y": 4}, {"x": 56, "y": 12}], "normalized": [{"x": 0.125, "y": 0.1}, {"x": 0.875, "y": 0.3}]}], "resolutions": [], "geometry_sha256": "6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c", "based_on_set_id": "{aoi_set_a1}", "created_by_member_id": "{m_researcher_a}", "edited_by_member_id": "{m_researcher_a}"}}]')$t$, 'error=23514'),
        (1740, '17. AOI geometry (0013)', 'a new version inserted directly as approved is refused', 'researcher_a', null,
          $t$insert into public.aoi_sets (study_id, reference_image_id, version_number, status, image_sha256, image_width_px, image_height_px, regions, resolutions, geometry_sha256, created_by_member_id, edited_by_member_id, reviewed_by_member_id, reviewed_at, approved_by_member_id, approved_at) values ('{study_a}', '{image_a1}', 1, 'approved', 'a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1', 64, 40, '[]', '[]', '6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c', '{m_researcher_a}', '{m_researcher_a}', '{m_researcher_a}', now(), '{m_researcher_a}', now())$t$, 'error=23514'),
        (1741, '17. AOI geometry (0013)', 'a stale version of an AOI set is a version conflict', 'researcher_a', null,
          $t$select public.save_study_changes('{study_a}', '[{"entity": "aoi_set", "kind": "update", "id": "{aoi_set_a2}", "version": 9, "values": {"status": "draft", "regions": [{"id": "R1", "category": "print", "shape": "rectangle", "points": [{"x": 8, "y": 4}, {"x": 56, "y": 12}], "normalized": [{"x": 0.125, "y": 0.1}, {"x": 0.875, "y": 0.3}]}, {"id": "R2", "category": "illustration", "shape": "polygon", "points": [{"x": 0, "y": 16}, {"x": 64, "y": 16}, {"x": 32, "y": 40}], "normalized": [{"x": 0, "y": 0.4}, {"x": 1, "y": 0.4}, {"x": 0.5, "y": 1}]}], "resolutions": [], "geometry_sha256": "6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c", "edited_by_member_id": "{m_researcher_a}", "reviewed_by_member_id": null, "approved_by_member_id": null, "superseded_by_set_id": null, "archived": false}}]')$t$, 'error=RLC01'),
        (1742, '17. AOI geometry (0013)', 'nobody deletes an AOI set through the API', 'admin_a', null,
          $t$delete from public.aoi_sets where id = '{aoi_set_a2}'$t$, 'error=42501'),
        (1743, '17. AOI geometry (0013)', 'the audit log of a geometry edit names the changed columns, not the values', 'admin_a', $t$select public.save_study_changes('{study_a}', '[{"entity": "aoi_set", "kind": "update", "id": "{aoi_set_a2}", "version": 1, "values": {"status": "draft", "regions": [{"id": "R1", "category": "print", "shape": "rectangle", "points": [{"x": 8, "y": 4}, {"x": 56, "y": 12}], "normalized": [{"x": 0.125, "y": 0.1}, {"x": 0.875, "y": 0.3}]}, {"id": "R2", "category": "illustration", "shape": "polygon", "points": [{"x": 0, "y": 16}, {"x": 64, "y": 16}, {"x": 32, "y": 40}], "normalized": [{"x": 0, "y": 0.4}, {"x": 1, "y": 0.4}, {"x": 0.5, "y": 1}]}], "resolutions": [], "geometry_sha256": "6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c", "edited_by_member_id": "{m_admin_a}", "reviewed_by_member_id": null, "approved_by_member_id": null, "superseded_by_set_id": null, "archived": false}}]')$t$,
          $t$select count(*) from public.audit_log where entity_type = 'aoi_sets' and record_id = '{aoi_set_a2}' and action = 'update' and changed_columns @> array['regions', 'geometry_sha256'] and details is null$t$, 'count=1')
      )
      select g.ord, g.area, g.test, g.actor, g.prepare, g.sql, g.expected from generated as g
      union all
      select l.ord, l.area, l.test, l.actor, l.prepare, l.sql, l.expected from listed as l
      order by 1
    loop
      v_prepare := v_test.prepare;
      v_sql := v_test.sql;
      for v_key, v_value in select e.key, e.value from jsonb_each_text(v_ids) as e loop
        v_prepare := replace(v_prepare, '{' || v_key || '}', v_value);
        v_sql := replace(v_sql, '{' || v_key || '}', v_value);
      end loop;

      -- Database role and JWT claims of the actor, as an API request carries them.
      if v_test.actor = 'owner' then
        v_db_role := null;
        v_claims := null;
      elsif v_test.actor = 'anon' then
        v_db_role := 'anon';
        v_claims := jsonb_build_object('role', 'anon');
      elsif v_test.actor = 'service_role' then
        v_db_role := 'service_role';
        v_claims := jsonb_build_object('role', 'service_role');
      else
        v_db_role := 'authenticated';
        v_claims := jsonb_build_object(
          'sub', v_ids ->> v_test.actor,
          'role', 'authenticated',
          'is_anonymous', v_test.actor = 'anonymous_a'
        );
      end if;

      -- The SQL Editor role must be allowed to act as the API roles.
      if v_db_role is not null and not pg_has_role(current_user, v_db_role, 'MEMBER') then
        v_no := v_no + 1;
        v_results := v_results || jsonb_build_object(
          'no', v_no, 'area', v_test.area, 'test', v_test.test, 'actor', v_test.actor,
          'expected', v_test.expected,
          'actual', format('not run: %s cannot switch to role %s', current_user, v_db_role),
          'result', 'SKIP');
        continue;
      end if;

      begin
        perform set_config('request.jwt.claims', coalesce(v_claims::text, ''), true);
        if v_db_role is not null then
          execute format('set local role %I', v_db_role);
        end if;

        if v_prepare is not null then
          execute v_prepare;
        end if;

        if v_test.expected like 'count=%' then
          execute v_sql into v_count;
          v_actual := 'count=' || coalesce(v_count::text, 'null');
        else
          execute v_sql;
          get diagnostics v_count = row_count;
          v_actual := 'affected=' || v_count;
        end if;

        -- Undo the test, including the role and the claims.
        raise exception using errcode = 'RL001', message = 'rollback of a single test';
      exception
        when sqlstate 'RL001' then
          null;
        when others then
          v_actual := 'error=' || sqlstate;
          if v_test.expected not like 'error=%' then
            v_actual := v_actual || ' (' || left(sqlerrm, 120) || ')';
          end if;
      end;

      v_no := v_no + 1;
      v_results := v_results || jsonb_build_object(
        'no', v_no,
        'area', v_test.area,
        'test', v_test.test,
        'actor', v_test.actor,
        'expected', v_test.expected,
        'actual', v_actual,
        'result', case when v_actual = v_test.expected then 'PASS' else 'FAIL' end
      );
    end loop;

    -- Undo the fixtures.
    raise exception using errcode = 'RL002', message = 'rollback of the fixtures';
  exception
    when sqlstate 'RL002' then
      null;
    when others then
      v_fixture_error := sqlstate || ': ' || sqlerrm;
  end;

  if v_fixture_error is not null then
    return query select 0, 'SUMMARY'::text,
      'The tests could not run. Was the schema installed? ' || v_fixture_error,
      ''::text, ''::text, ''::text, 'FAIL'::text;
    return;
  end if;

  return query
    select 0, 'SUMMARY'::text,
           format('%s tests: %s passed, %s failed, %s not run. Fixtures were rolled back.',
                  jsonb_array_length(v_results),
                  (select count(*) from jsonb_array_elements(v_results) as r where r ->> 'result' = 'PASS'),
                  (select count(*) from jsonb_array_elements(v_results) as r where r ->> 'result' = 'FAIL'),
                  (select count(*) from jsonb_array_elements(v_results) as r where r ->> 'result' = 'SKIP')),
           ''::text, ''::text, ''::text,
           case when exists (select 1 from jsonb_array_elements(v_results) as r where r ->> 'result' = 'FAIL') then 'FAIL'
                when exists (select 1 from jsonb_array_elements(v_results) as r where r ->> 'result' = 'SKIP') then 'INCOMPLETE'
                else 'PASS' end;

  return query
    select (r ->> 'no')::integer, r ->> 'area', r ->> 'test', r ->> 'actor',
           r ->> 'expected', r ->> 'actual', r ->> 'result'
    from jsonb_array_elements(v_results) as r
    order by (r ->> 'result' = 'PASS'), (r ->> 'no')::integer;
end;
$fn$;

select * from pg_temp.reading_lab_security_tests();

rollback;
