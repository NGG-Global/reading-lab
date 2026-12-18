-- =============================================================================
-- Reading Lab – database security and integrity tests
-- =============================================================================
-- Run AFTER the schema was installed (setup.sql, or migrations 0001–0003).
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
    'experimental_conditions', 'recordings', 'questionnaires', 'tasks', 'audit_log'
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
      'recording_a', 'recording_b', 'questionnaire_a', 'task_a', 'task_b', 'new_id'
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
    --                 P0001 version conflict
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
        (1, '0. Installation', 'Row Level Security is enabled on all eleven tables', 'owner', null,
          $t$select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
             where n.nspname = 'public' and c.relkind = 'r' and c.relrowsecurity
               and c.relname in ('profiles','studies','study_members','stories','participants','sessions',
                                 'experimental_conditions','recordings','questionnaires','tasks','audit_log')$t$,
          'count=11'),
        (2, '0. Installation', 'anon holds no privilege on any table', 'owner', null,
          $t$select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
             where n.nspname = 'public' and c.relkind = 'r'
               and c.relname in ('profiles','studies','study_members','stories','participants','sessions',
                                 'experimental_conditions','recordings','questionnaires','tasks','audit_log')
               and has_table_privilege('anon', c.oid, 'select, insert, update, delete, truncate, references, trigger')$t$,
          'count=0'),
        (3, '0. Installation', 'authenticated holds no DELETE or TRUNCATE privilege', 'owner', null,
          $t$select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
             where n.nspname = 'public' and c.relkind = 'r'
               and c.relname in ('profiles','studies','study_members','stories','participants','sessions',
                                 'experimental_conditions','recordings','questionnaires','tasks','audit_log')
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
                                 'experimental_conditions','recordings','questionnaires','tasks','audit_log')
               and roles <> array['authenticated']::name[]$t$,
          'count=0'),
        (9, '0. Installation', 'no DELETE policy exists', 'owner', null,
          $t$select count(*) from pg_policies
             where schemaname = 'public' and cmd in ('DELETE', 'ALL')
               and tablename in ('profiles','studies','study_members','stories','participants','sessions',
                                 'experimental_conditions','recordings','questionnaires','tasks','audit_log')$t$,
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
          $t$insert into public.tasks (study_id, title, category) values ('{study_a}', 'rls test server', 'sessions')$t$, 'affected=1')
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
