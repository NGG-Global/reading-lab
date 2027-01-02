-- =============================================================================
-- Reading Lab – complete database setup for a NEW Supabase project
-- =============================================================================
-- GENERATED FILE – do not edit. Source: supabase/migrations/*.sql
-- Regenerate with: npm run build:supabase-setup
--
-- How to use: paste this whole file into the Supabase SQL Editor of a fresh
-- project and run it once. It installs, in order:
--   0001_initial_schema.sql
--   0002_security_policies.sql
--   0003_audit_and_indexes.sql
--   0004_transactional_writes.sql
--   0005_recording_quality_flags.sql
--   0006_unique_pupil_recording_ids.sql
--   0007_recording_start_and_classification.sql
--   0008_page_turn_coding.sql
--   0009_recording_classification_review.sql
--   0010_h3_observations_and_decisions.sql
--   0011_stimulus_library_and_spread_timeline.sql
--   0012_persistent_analysis_and_controlled_exports.sql
--   0013_aoi_geometry.sql
--   0014_local_aoi_measurement_source.sql
--   0015_research_file_storage.sql
--   0016_research_data_acquisition.sql
--   0017_observation_exports.sql
--   0018_scene_video_copies.sql
--   0019_book_packages.sql
--   0020_spread_decisions_and_operational_exports.sql
--   0021_edition_structures_and_integrity_decisions.sql
--   0022_enrichment_collection.sql
--
-- Run EITHER this file OR the individual migrations – never both.
-- The file is one transaction: if any statement fails, nothing is installed.
-- It contains no data, no users, no passwords and no keys.
--
-- Afterwards: supabase/bootstrap-admin.example.sql, then supabase/tests/rls-tests.sql.
-- Instructions (Hebrew): docs/supabase-setup.md
-- =============================================================================

begin;

-- ############################################################################
-- ## 0001_initial_schema.sql
-- ############################################################################

-- =============================================================================
-- Reading Lab – migration 0001: initial schema
-- =============================================================================
-- Tables, constraints and the row-stamping mechanism (timestamps, actor, version).
-- Security policies are added in 0002; the audit log and indexes in 0003.
--
-- Run order: 0001, 0002, 0003 – or run supabase/setup.sql once instead.
-- Do not run setup.sql in addition to the individual migrations.
--
-- Design rules (see docs/database-schema.md):
--   * Every study-owned table carries study_id, and every relationship between
--     study-owned tables is a composite foreign key that includes study_id, so a
--     record can never point at a record of another study.
--   * No names, birth dates, phone numbers, e-mail addresses or free-text notes
--     about research participants. Caregivers are role records without identity.
--   * Unknown values are NULL, never zero.
--   * Vocabularies are text columns with CHECK constraints, because several of
--     them are still provisional and must be easy to revise.
-- =============================================================================


-- -----------------------------------------------------------------------------
-- Private schema: helper and trigger functions. It must NOT be added to the
-- "Exposed schemas" of the Supabase Data API.
-- -----------------------------------------------------------------------------
create schema if not exists private;

comment on schema private is
  'Reading Lab helper and trigger functions. Never expose this schema through the Data API.';

-- No role but the owner may use the schema. PostgreSQL makes every new function
-- executable by PUBLIC, and that default cannot be switched off for one schema;
-- execution is therefore revoked explicitly after the functions are created (at
-- the end of this file, and again in 0002 and 0003).
revoke all on schema private from public;

-- -----------------------------------------------------------------------------
-- Validation helper for participants.language_exposure.
-- Expected shape: [{"language": "he", "percent": 70}, {"language": "en", "percent": null}]
-- -----------------------------------------------------------------------------
create function private.is_valid_language_exposure(p_value jsonb)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_entry jsonb;
  v_language text;
  v_seen text[] := '{}';
begin
  if p_value is null then
    return true;
  end if;
  if jsonb_typeof(p_value) <> 'array' or jsonb_array_length(p_value) > 20 then
    return false;
  end if;

  for v_entry in select entry.value from jsonb_array_elements(p_value) as entry loop
    if jsonb_typeof(v_entry) <> 'object' then
      return false;
    end if;
    -- Exactly the two permitted keys: no room for notes or other free text.
    if not (v_entry ? 'language' and v_entry ? 'percent')
       or (select count(*) from jsonb_object_keys(v_entry)) <> 2 then
      return false;
    end if;
    if jsonb_typeof(v_entry -> 'language') <> 'string' then
      return false;
    end if;

    v_language := v_entry ->> 'language';
    if v_language !~ '^[a-z]{2,3}$' or v_language = any (v_seen) then
      return false;
    end if;
    v_seen := v_seen || v_language;

    -- percent: a number between 0 and 100, or JSON null when it was not reported.
    if jsonb_typeof(v_entry -> 'percent') = 'number' then
      if (v_entry ->> 'percent')::numeric < 0 or (v_entry ->> 'percent')::numeric > 100 then
        return false;
      end if;
    elsif jsonb_typeof(v_entry -> 'percent') <> 'null' then
      return false;
    end if;
  end loop;

  return true;
end;
$$;

-- =============================================================================
-- 1. profiles
-- =============================================================================
-- One row per authenticated user. The table deliberately holds no name and no
-- e-mail address: team members are referred to by a researcher code that is
-- assigned per study (study_members.researcher_code).
create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);

comment on table public.profiles is
  'Application profile of an authenticated user. Holds no name and no contact details.';

-- A profile is created automatically for every new authenticated user.
-- A profile alone grants no access to any study.
create function private.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id) values (new.id) on conflict (id) do nothing;
  return new;
end;
$$;

create trigger reading_lab_on_auth_user_created
  after insert on auth.users
  for each row execute function private.handle_new_user();

-- Users that already exist when the migration runs.
insert into public.profiles (id)
select u.id from auth.users as u
on conflict (id) do nothing;

-- =============================================================================
-- 2. studies
-- =============================================================================
create table public.studies (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  -- 'synthetic' until real data handling has been reviewed and approved.
  -- Browser clients cannot change this value (see migration 0002).
  data_origin text not null default 'synthetic',
  archived_at timestamptz,
  archived_by uuid references public.profiles (id),
  created_at timestamptz not null default now(),
  created_by uuid references public.profiles (id),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles (id),
  version integer not null default 1,
  constraint studies_name_valid check (name = btrim(name) and char_length(name) between 1 and 120),
  constraint studies_data_origin_valid check (data_origin in ('synthetic', 'imported', 'study')),
  constraint studies_version_positive check (version >= 1)
);

create unique index studies_name_unique on public.studies (lower(name));

comment on table public.studies is 'A research study. Every research record belongs to exactly one study.';

-- =============================================================================
-- 3. study_members
-- =============================================================================
-- Membership is the only source of access rights. Authentication alone grants
-- nothing: a user sees a study only through an active membership row.
create table public.study_members (
  id uuid primary key default gen_random_uuid(),
  study_id uuid not null references public.studies (id),
  user_id uuid not null references public.profiles (id),
  role text not null,
  status text not null default 'active',
  -- Team identifier used in research records instead of a name, e.g. RA-01.
  researcher_code text,
  created_at timestamptz not null default now(),
  created_by uuid references public.profiles (id),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles (id),
  version integer not null default 1,
  constraint study_members_role_valid check (role in ('admin', 'researcher', 'viewer')),
  constraint study_members_status_valid check (status in ('active', 'suspended')),
  constraint study_members_researcher_code_valid
    check (researcher_code is null or researcher_code ~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,23}$'),
  constraint study_members_version_positive check (version >= 1),
  constraint study_members_one_per_user unique (study_id, user_id),
  constraint study_members_study_id_id_key unique (study_id, id)
);

create unique index study_members_researcher_code_unique
  on public.study_members (study_id, researcher_code)
  where researcher_code is not null;

comment on table public.study_members is
  'Study-specific role of a user: admin, researcher or viewer. Suspended members have no access.';

-- =============================================================================
-- Story catalogue (supports experimental_conditions)
-- =============================================================================
-- Story identity is a variable of its own, separate from the printed language.
create table public.stories (
  id uuid primary key default gen_random_uuid(),
  study_id uuid not null references public.studies (id),
  -- Stable identifier, e.g. no_matter_what. Display titles may change; the code may not.
  code text not null,
  title_he text not null,
  title_en text not null,
  created_at timestamptz not null default now(),
  created_by uuid references public.profiles (id),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles (id),
  version integer not null default 1,
  constraint stories_code_valid check (code ~ '^[a-z][a-z0-9_]{0,62}$'),
  constraint stories_title_he_valid check (title_he = btrim(title_he) and char_length(title_he) between 1 and 120),
  constraint stories_title_en_valid check (title_en = btrim(title_en) and char_length(title_en) between 1 and 120),
  constraint stories_version_positive check (version >= 1),
  constraint stories_code_unique unique (study_id, code),
  constraint stories_study_id_id_key unique (study_id, id)
);

comment on table public.stories is 'Storybooks used in a study. Titles of published books only.';

-- =============================================================================
-- 4. participants
-- =============================================================================
-- The child is the research participant. The accompanying caregiver is a role
-- record of the same dyad: it carries no code, no sex and no identity, and is
-- never counted as a child.
create table public.participants (
  id uuid primary key default gen_random_uuid(),
  study_id uuid not null references public.studies (id),
  role text not null default 'child',
  -- Research participant code, stored exactly as entered. Text, never a number:
  -- leading zeros and letter suffixes (007, 003a, 012A) are significant.
  participant_code text,
  -- The dyad: one child and the caregiver who accompanies that child.
  dyad_code text not null,
  -- Shared by twins and siblings. NULL – not defined.
  family_code text,
  sex text,
  -- JSON array of {"language": ISO 639 code, "percent": 0–100 or null}.
  -- An empty array means that exposure was not reported.
  language_exposure jsonb,
  status text not null default 'registered',
  -- NULL – the date was not documented. It is never inferred.
  registered_on date,
  archived_at timestamptz,
  archived_by uuid references public.profiles (id),
  created_at timestamptz not null default now(),
  created_by uuid references public.profiles (id),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles (id),
  version integer not null default 1,
  constraint participants_role_valid check (role in ('child', 'caregiver')),
  constraint participants_status_valid check (status in ('registered', 'active', 'completed', 'withdrawn')),
  constraint participants_sex_valid check (sex is null or sex in ('male', 'female', 'unknown')),
  -- A child has a code, a sex value and an exposure list; a caregiver has none of them.
  constraint participants_role_fields check (
    (role = 'child'
      and participant_code is not null
      and sex is not null
      and language_exposure is not null)
    or
    (role = 'caregiver'
      and participant_code is null
      and sex is null
      and language_exposure is null)
  ),
  -- Latin letters, digits, hyphen and underscore: a code, not a name.
  constraint participants_code_valid
    check (participant_code is null or participant_code ~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$'),
  constraint participants_dyad_code_valid check (dyad_code ~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$'),
  constraint participants_family_code_valid
    check (family_code is null or family_code ~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$'),
  constraint participants_language_exposure_valid
    check (private.is_valid_language_exposure(language_exposure)),
  constraint participants_version_positive check (version >= 1),
  constraint participants_study_id_id_key unique (study_id, id),
  -- Target of the foreign keys that must point at a child.
  constraint participants_study_id_id_role_key unique (study_id, id, role),
  -- One child and one caregiver per dyad.
  constraint participants_dyad_role_unique unique (study_id, dyad_code, role)
);

-- A participant code is unique within a study, compared exactly as stored.
create unique index participants_code_unique
  on public.participants (study_id, participant_code)
  where participant_code is not null;

comment on table public.participants is
  'Children (research participants) and their accompanying caregiver records. No names or contact details.';
comment on column public.participants.participant_code is
  'Research participant code as text. Leading zeros and suffixes are preserved; never cast to a number.';

-- =============================================================================
-- 5. sessions
-- =============================================================================
-- An appointment is not participation: status and participation are separate.
create table public.sessions (
  id uuid primary key default gen_random_uuid(),
  study_id uuid not null references public.studies (id),
  participant_id uuid not null,
  -- Fixed to 'child' so that the composite foreign key can only reach a child record.
  participant_role text not null default 'child',
  sequence_number integer not null,
  status text not null default 'scheduled',
  -- The experiment date, or the planned date. NULL – not documented or not yet set.
  experiment_date date,
  -- Age in months on the experiment date, with decimal precision (e.g. 33.40).
  age_months numeric(5, 2),
  -- The study member who ran the session. NULL – not documented.
  researcher_member_id uuid,
  protocol_version text,
  -- Counterbalancing order assigned to the session. The observed order is derived
  -- from the conditions and may differ.
  assigned_order text,
  participation text not null default 'unknown',
  completion_reason text,
  interruption_reasons text[] not null default '{}',
  archived_at timestamptz,
  archived_by uuid references public.profiles (id),
  created_at timestamptz not null default now(),
  created_by uuid references public.profiles (id),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles (id),
  version integer not null default 1,
  constraint sessions_participant_is_child check (participant_role = 'child'),
  constraint sessions_participant_fkey
    foreign key (study_id, participant_id, participant_role)
    references public.participants (study_id, id, role),
  constraint sessions_researcher_fkey
    foreign key (study_id, researcher_member_id)
    references public.study_members (study_id, id),
  constraint sessions_sequence_positive check (sequence_number >= 1),
  constraint sessions_status_valid check (status in ('scheduled', 'completed', 'cancelled')),
  constraint sessions_age_months_positive check (age_months is null or age_months > 0),
  constraint sessions_protocol_version_valid
    check (protocol_version is null or protocol_version ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$'),
  constraint sessions_assigned_order_valid
    check (assigned_order is null or assigned_order in ('A', 'B', 'C', 'D')),
  constraint sessions_participation_valid check (participation in ('unknown', 'none', 'partial', 'full')),
  constraint sessions_completion_reason_valid check (
    completion_reason is null or completion_reason in (
      'protocol_completed', 'ended_early', 'not_started', 'no_show',
      'illness', 'family_cancelled', 'lab_cancelled'
    )
  ),
  constraint sessions_interruption_reasons_valid check (
    array_position(interruption_reasons, null) is null
    and interruption_reasons <@ array[
      'refused_glasses', 'removed_glasses', 'child_distress', 'child_fatigue',
      'loss_of_interest', 'caregiver_request', 'technical_failure', 'time_limit', 'other'
    ]::text[]
  ),
  constraint sessions_version_positive check (version >= 1),
  constraint sessions_study_id_id_key unique (study_id, id),
  -- Target of the questionnaire foreign key: the session must belong to the same child.
  constraint sessions_study_id_id_participant_key unique (study_id, id, participant_id),
  constraint sessions_sequence_unique unique (participant_id, sequence_number)
);

comment on table public.sessions is
  'A laboratory session of one child. Appointment status and actual participation are recorded separately.';

-- =============================================================================
-- 6. experimental_conditions
-- =============================================================================
-- Every session has exactly one row per expected condition, also when the
-- condition was not presented and has no recording. The rows are created by the
-- database when the session is inserted (see the trigger below).
create table public.experimental_conditions (
  id uuid primary key default gen_random_uuid(),
  study_id uuid not null references public.studies (id),
  session_id uuid not null,
  -- The condition expected by the study design.
  condition_type text not null,
  -- What was observed. Stored as recorded, also when it deviates from the protocol.
  story_id uuid,
  printed_language text,
  presentation_order smallint,
  participation text not null default 'unknown',
  -- 0 – no spread was presented; NULL – unknown.
  spreads_presented integer,
  interruption_reason text,
  created_at timestamptz not null default now(),
  created_by uuid references public.profiles (id),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles (id),
  version integer not null default 1,
  constraint experimental_conditions_session_fkey
    foreign key (study_id, session_id)
    references public.sessions (study_id, id),
  constraint experimental_conditions_story_fkey
    foreign key (study_id, story_id)
    references public.stories (study_id, id),
  constraint experimental_conditions_type_valid
    check (condition_type in ('fictional_script', 'hebrew', 'english')),
  constraint experimental_conditions_printed_language_valid
    check (printed_language is null or printed_language in ('fictional_script', 'hebrew', 'english')),
  constraint experimental_conditions_order_valid
    check (presentation_order is null or presentation_order between 1 and 3),
  constraint experimental_conditions_participation_valid
    check (participation in ('unknown', 'none', 'partial', 'full')),
  constraint experimental_conditions_spreads_valid
    check (spreads_presented is null or spreads_presented >= 0),
  constraint experimental_conditions_interruption_valid check (
    interruption_reason is null or interruption_reason in (
      'refused_glasses', 'removed_glasses', 'child_distress', 'child_fatigue',
      'loss_of_interest', 'caregiver_request', 'technical_failure', 'time_limit', 'other'
    )
  ),
  constraint experimental_conditions_version_positive check (version >= 1),
  constraint experimental_conditions_one_per_type unique (session_id, condition_type),
  constraint experimental_conditions_study_id_id_key unique (study_id, id),
  -- Target of the recording foreign key: the condition must belong to the same session.
  constraint experimental_conditions_study_session_id_key unique (study_id, session_id, id)
);

comment on table public.experimental_conditions is
  'The three expected conditions of a session. Story, printed language, order and participation are separate variables.';

-- Creates the three expected condition rows for a new session. The function runs
-- with the rights of its owner, so browser clients need no INSERT privilege on
-- experimental_conditions and cannot add or remove condition rows.
create function private.create_session_conditions()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.experimental_conditions (study_id, session_id, condition_type, created_by, updated_by)
  select new.study_id, new.id, expected.condition_type, new.created_by, new.created_by
  from unnest(array['fictional_script', 'hebrew', 'english']) as expected (condition_type)
  on conflict on constraint experimental_conditions_one_per_type do nothing;
  return new;
end;
$$;

create trigger sessions_create_conditions
  after insert on public.sessions
  for each row execute function private.create_session_conditions();

-- =============================================================================
-- 7. recordings
-- =============================================================================
-- A recording is a reference with statuses; no video file is stored here.
-- A condition may have several recordings, or none.
create table public.recordings (
  id uuid primary key default gen_random_uuid(),
  study_id uuid not null references public.studies (id),
  session_id uuid not null,
  -- NULL – the recording was not yet assigned to a condition.
  condition_id uuid,
  -- Identifier of the recording in Pupil Cloud. NULL – not uploaded or not documented.
  pupil_cloud_recording_id text,
  -- NULL – unknown (for example when the file is missing).
  duration_seconds numeric(9, 3),
  -- Four independent statuses. None is derived from another.
  availability text not null,
  quality_review text not null default 'not_reviewed',
  mapping_status text not null default 'not_started',
  aoi_status text not null default 'not_started',
  quality_flags text[] not null default '{}',
  archived_at timestamptz,
  archived_by uuid references public.profiles (id),
  created_at timestamptz not null default now(),
  created_by uuid references public.profiles (id),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles (id),
  version integer not null default 1,
  constraint recordings_session_fkey
    foreign key (study_id, session_id)
    references public.sessions (study_id, id),
  -- The condition must belong to the same session and the same study.
  constraint recordings_condition_fkey
    foreign key (study_id, session_id, condition_id)
    references public.experimental_conditions (study_id, session_id, id),
  constraint recordings_pupil_cloud_id_valid check (
    pupil_cloud_recording_id is null
    or pupil_cloud_recording_id ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$'
  ),
  constraint recordings_duration_valid check (duration_seconds is null or duration_seconds >= 0),
  constraint recordings_availability_valid
    check (availability in ('available', 'pending_transfer', 'missing', 'corrupted')),
  constraint recordings_quality_review_valid
    check (quality_review in ('not_reviewed', 'approved', 'requires_review', 'unusable')),
  constraint recordings_mapping_status_valid
    check (mapping_status in ('not_started', 'in_progress', 'completed', 'failed', 'not_applicable')),
  constraint recordings_aoi_status_valid
    check (aoi_status in ('not_started', 'in_progress', 'completed', 'not_applicable')),
  constraint recordings_quality_flags_valid check (
    array_position(quality_flags, null) is null
    and quality_flags <@ array[
      'poor_calibration', 'gaze_data_loss', 'glasses_displaced', 'scene_camera_obstructed',
      'book_out_of_view', 'recording_interrupted', 'short_duration', 'other'
    ]::text[]
  ),
  constraint recordings_version_positive check (version >= 1),
  constraint recordings_study_id_id_key unique (study_id, id)
);

comment on table public.recordings is
  'Reference to an eye-tracking recording with four independent statuses. Holds no media.';

-- =============================================================================
-- 8. questionnaires
-- =============================================================================
-- Raw scores exactly as entered. No scoring rules, norms, percentiles or maximum
-- scores exist in the database.
create table public.questionnaires (
  id uuid primary key default gen_random_uuid(),
  study_id uuid not null references public.studies (id),
  participant_id uuid not null,
  participant_role text not null default 'child',
  -- The session after which the questionnaire was completed. NULL – not linked.
  session_id uuid,
  questionnaire_type text not null default 'CDI-III',
  questionnaire_version text,
  status text not null default 'not_sent',
  completed_on date,
  vocabulary_score numeric(8, 2),
  grammatical_complexity_score numeric(8, 2),
  language_use_score numeric(8, 2),
  archived_at timestamptz,
  archived_by uuid references public.profiles (id),
  created_at timestamptz not null default now(),
  created_by uuid references public.profiles (id),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles (id),
  version integer not null default 1,
  constraint questionnaires_participant_is_child check (participant_role = 'child'),
  constraint questionnaires_participant_fkey
    foreign key (study_id, participant_id, participant_role)
    references public.participants (study_id, id, role),
  -- A linked session must belong to the same child and the same study.
  constraint questionnaires_session_fkey
    foreign key (study_id, session_id, participant_id)
    references public.sessions (study_id, id, participant_id),
  constraint questionnaires_type_valid check (questionnaire_type in ('CDI-III')),
  constraint questionnaires_version_valid check (
    questionnaire_version is null or questionnaire_version ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$'
  ),
  constraint questionnaires_status_valid check (status in ('not_sent', 'sent', 'completed')),
  -- A raw score cannot be negative. No upper bound is assumed.
  constraint questionnaires_vocabulary_score_valid
    check (vocabulary_score is null or vocabulary_score >= 0),
  constraint questionnaires_grammar_score_valid
    check (grammatical_complexity_score is null or grammatical_complexity_score >= 0),
  constraint questionnaires_language_use_score_valid
    check (language_use_score is null or language_use_score >= 0),
  constraint questionnaires_version_positive check (version >= 1),
  constraint questionnaires_study_id_id_key unique (study_id, id)
);

comment on table public.questionnaires is
  'Parent questionnaire (CDI-III) with nullable raw scores. No calculated scores or norms.';

-- =============================================================================
-- 9. tasks
-- =============================================================================
create table public.tasks (
  id uuid primary key default gen_random_uuid(),
  study_id uuid not null references public.studies (id),
  -- A short work title. It must not contain details that identify a participant.
  title text not null,
  category text not null,
  status text not null default 'open',
  due_on date,
  assignee_member_id uuid,
  participant_id uuid,
  recording_id uuid,
  archived_at timestamptz,
  archived_by uuid references public.profiles (id),
  created_at timestamptz not null default now(),
  created_by uuid references public.profiles (id),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles (id),
  version integer not null default 1,
  constraint tasks_assignee_fkey
    foreign key (study_id, assignee_member_id)
    references public.study_members (study_id, id),
  constraint tasks_participant_fkey
    foreign key (study_id, participant_id)
    references public.participants (study_id, id),
  constraint tasks_recording_fkey
    foreign key (study_id, recording_id)
    references public.recordings (study_id, id),
  constraint tasks_title_valid check (title = btrim(title) and char_length(title) between 1 and 200),
  constraint tasks_category_valid
    check (category in ('recruitment', 'sessions', 'questionnaires', 'quality_review', 'mapping')),
  constraint tasks_status_valid check (status in ('open', 'in_progress', 'done')),
  constraint tasks_version_positive check (version >= 1),
  constraint tasks_study_id_id_key unique (study_id, id)
);

comment on table public.tasks is 'Team tasks, optionally linked to a participant, a recording and an assignee.';

-- =============================================================================
-- Row stamping: timestamps, actor and version
-- =============================================================================
-- Server-managed columns are always set here; values sent by a client for them
-- are ignored. `version` supports optimistic concurrency control:
--
--   update ... set <changes> where id = :id and version = :version_read
--
-- updates no row when someone else saved first. As a second line of defence, an
-- update whose payload carries a version other than the stored one is rejected.
create function private.stamp_row()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
begin
  if tg_op = 'INSERT' then
    new.created_at := now();
    -- An authenticated request is always stamped with its own user. Without one
    -- (SQL Editor, server-side job) a value supplied by the caller is kept.
    new.created_by := coalesce(v_actor, new.created_by);
    new.updated_at := new.created_at;
    new.updated_by := new.created_by;
    new.version := 1;
    return new;
  end if;

  if new.version is distinct from old.version then
    raise exception 'version_conflict: the record was changed by someone else'
      using errcode = 'P0001',
            detail = format('table %I, stored version %s, submitted version %s',
                            tg_table_name, old.version, new.version),
            hint = 'Reload the record and apply the change again.';
  end if;

  new.created_at := old.created_at;
  new.created_by := old.created_by;
  new.updated_at := now();
  new.updated_by := v_actor;
  new.version := old.version + 1;
  return new;
end;
$$;

-- Rejects a change to structural columns, for every role. Column names are
-- passed as trigger arguments.
create function private.protect_columns()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_old jsonb := to_jsonb(old);
  v_new jsonb := to_jsonb(new);
  v_column text;
begin
  foreach v_column in array tg_argv loop
    if (v_new -> v_column) is distinct from (v_old -> v_column) then
      raise exception 'column %.% cannot be changed', tg_table_name, v_column
        using errcode = '42501';
    end if;
  end loop;
  return new;
end;
$$;

create trigger studies_10_protect before update on public.studies
  for each row execute function private.protect_columns('id');
create trigger studies_90_stamp before insert or update on public.studies
  for each row execute function private.stamp_row();

create trigger study_members_10_protect before update on public.study_members
  for each row execute function private.protect_columns('id', 'study_id', 'user_id');
create trigger study_members_90_stamp before insert or update on public.study_members
  for each row execute function private.stamp_row();

create trigger stories_10_protect before update on public.stories
  for each row execute function private.protect_columns('id', 'study_id', 'code');
create trigger stories_90_stamp before insert or update on public.stories
  for each row execute function private.stamp_row();

create trigger participants_10_protect before update on public.participants
  for each row execute function private.protect_columns('id', 'study_id', 'role');
create trigger participants_90_stamp before insert or update on public.participants
  for each row execute function private.stamp_row();

create trigger sessions_10_protect before update on public.sessions
  for each row execute function private.protect_columns('id', 'study_id', 'participant_id', 'participant_role');
create trigger sessions_90_stamp before insert or update on public.sessions
  for each row execute function private.stamp_row();

create trigger experimental_conditions_10_protect before update on public.experimental_conditions
  for each row execute function private.protect_columns('id', 'study_id', 'session_id', 'condition_type');
create trigger experimental_conditions_90_stamp before insert or update on public.experimental_conditions
  for each row execute function private.stamp_row();

create trigger recordings_10_protect before update on public.recordings
  for each row execute function private.protect_columns('id', 'study_id', 'session_id');
create trigger recordings_90_stamp before insert or update on public.recordings
  for each row execute function private.stamp_row();

create trigger questionnaires_10_protect before update on public.questionnaires
  for each row execute function private.protect_columns('id', 'study_id', 'participant_id', 'participant_role');
create trigger questionnaires_90_stamp before insert or update on public.questionnaires
  for each row execute function private.stamp_row();

create trigger tasks_10_protect before update on public.tasks
  for each row execute function private.protect_columns('id', 'study_id');
create trigger tasks_90_stamp before insert or update on public.tasks
  for each row execute function private.stamp_row();

-- =============================================================================
-- Deny by default
-- =============================================================================
-- Depending on its settings, a Supabase project grants new tables in `public` to
-- the API roles automatically, in full or in part. Nothing here relies on that
-- default. Until the policies of migration 0002 exist, the tables are locked: Row
-- Level Security is enabled with no policy, and every privilege of the API roles
-- is revoked. This closes the window between running 0001 and 0002.
alter table public.profiles enable row level security;
alter table public.studies enable row level security;
alter table public.study_members enable row level security;
alter table public.stories enable row level security;
alter table public.participants enable row level security;
alter table public.sessions enable row level security;
alter table public.experimental_conditions enable row level security;
alter table public.recordings enable row level security;
alter table public.questionnaires enable row level security;
alter table public.tasks enable row level security;

revoke all on table
  public.profiles,
  public.studies,
  public.study_members,
  public.stories,
  public.participants,
  public.sessions,
  public.experimental_conditions,
  public.recordings,
  public.questionnaires,
  public.tasks
from public, anon, authenticated;

-- Functions: nothing is executable by a client role until 0002 grants the few
-- helpers that policies need.
revoke all on all functions in schema private from public;

-- ############################################################################
-- ## 0002_security_policies.sql
-- ############################################################################

-- =============================================================================
-- Reading Lab – migration 0002: authorisation
-- =============================================================================
-- Membership helpers, guard triggers, Row Level Security policies and grants.
-- Requires migration 0001.
--
-- Access model
--   * No anonymous access: the `anon` role has no privilege on any table.
--   * Authentication alone grants nothing. Every policy requires an ACTIVE
--     membership of the study that owns the row.
--   * viewer      – reads study records.
--   * researcher  – reads, creates and updates study records.
--   * admin       – as researcher, and also manages memberships, the story
--                   catalogue and archiving, and reads the audit log.
--   * Nobody deletes research records through the API: there is no DELETE
--     privilege and no DELETE policy. Records are archived instead.
--   * Nobody changes their own membership.
--
-- The rules are enforced in the database. Role checks in the frontend are a
-- convenience for the user interface only.
-- =============================================================================


-- -----------------------------------------------------------------------------
-- Membership helpers
-- -----------------------------------------------------------------------------
-- The helpers read study_members with the rights of their owner, so the policies
-- on study_members do not have to query study_members themselves – this is what
-- keeps the policies free of recursion. They live in the non-exposed `private`
-- schema, have a fixed empty search_path and reference every object by its full
-- name. They return only identifiers of studies the calling user already belongs
-- to, so calling them reveals nothing new.
--
-- Users who signed in through Supabase "anonymous sign-in" carry the
-- `authenticated` role; they are excluded explicitly.

create function private.readable_study_ids()
returns uuid[]
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(array_agg(m.study_id), '{}'::uuid[])
  from public.study_members as m
  where m.user_id = (select auth.uid())
    and m.status = 'active'
    and coalesce(((select auth.jwt()) ->> 'is_anonymous')::boolean, false) = false;
$$;

comment on function private.readable_study_ids() is
  'Studies in which the current user is an active member (any role).';

create function private.writable_study_ids()
returns uuid[]
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(array_agg(m.study_id), '{}'::uuid[])
  from public.study_members as m
  join public.studies as s on s.id = m.study_id
  where m.user_id = (select auth.uid())
    and m.status = 'active'
    and m.role in ('admin', 'researcher')
    -- An archived study is read-only.
    and s.archived_at is null
    and coalesce(((select auth.jwt()) ->> 'is_anonymous')::boolean, false) = false;
$$;

comment on function private.writable_study_ids() is
  'Open studies in which the current user is an active admin or researcher.';

create function private.admin_study_ids()
returns uuid[]
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(array_agg(m.study_id), '{}'::uuid[])
  from public.study_members as m
  where m.user_id = (select auth.uid())
    and m.status = 'active'
    and m.role = 'admin'
    and coalesce(((select auth.jwt()) ->> 'is_anonymous')::boolean, false) = false;
$$;

comment on function private.admin_study_ids() is
  'Studies in which the current user is an active admin.';

create function private.is_study_admin(p_study_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_study_id is not null and p_study_id = any (private.admin_study_ids());
$$;

-- -----------------------------------------------------------------------------
-- Guard triggers
-- -----------------------------------------------------------------------------
-- Policies decide which rows a user may touch; they cannot compare the old and
-- the new value of a column. The guards below cover those rules. They run with
-- the rights of the calling role (SECURITY INVOKER), so `current_user` tells an
-- API request (`authenticated`, `anon`) from the SQL Editor or a server-side job.

-- Archiving and restoring are reserved for study administrators. The archive
-- time and actor are set by the server.
create function private.guard_archive()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_is_api_request boolean := current_user in ('authenticated', 'anon');
  v_study_id uuid;
  v_changed boolean;
begin
  if tg_op = 'INSERT' then
    v_changed := new.archived_at is not null;
  else
    v_changed := (new.archived_at is null) is distinct from (old.archived_at is null);
  end if;

  if not v_changed then
    -- The archive columns are not editable on their own.
    if tg_op = 'UPDATE' then
      new.archived_at := old.archived_at;
      new.archived_by := old.archived_by;
    else
      new.archived_by := null;
    end if;
    return new;
  end if;

  if v_is_api_request then
    if tg_table_name = 'studies' then
      v_study_id := new.id;
    else
      v_study_id := new.study_id;
    end if;
    if not private.is_study_admin(v_study_id) then
      raise exception 'only a study administrator may archive or restore records'
        using errcode = '42501';
    end if;
  end if;

  if new.archived_at is null then
    new.archived_by := null;
  else
    if v_is_api_request then
      new.archived_at := now();
    end if;
    -- Without an authenticated user (SQL Editor) a supplied actor is kept.
    new.archived_by := coalesce(auth.uid(), new.archived_by);
  end if;
  return new;
end;
$$;

-- Membership changes: administrators only, and never one's own membership.
-- The policies already enforce this; the trigger repeats it so that a future
-- change to a policy cannot open a path to role escalation.
create function private.guard_study_member()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
begin
  if current_user not in ('authenticated', 'anon') then
    return new;
  end if;

  if new.user_id = v_actor or (tg_op = 'UPDATE' and old.user_id = v_actor) then
    raise exception 'members may not create or change their own membership'
      using errcode = '42501';
  end if;
  if not private.is_study_admin(new.study_id) then
    raise exception 'only a study administrator may manage memberships'
      using errcode = '42501';
  end if;
  return new;
end;
$$;

-- The data classification of a study is not changed from a browser.
create function private.guard_study()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_user in ('authenticated', 'anon')
     and new.data_origin is distinct from old.data_origin then
    raise exception 'the data classification of a study cannot be changed through the API'
      using errcode = '42501';
  end if;
  return new;
end;
$$;

create trigger studies_20_guard before update on public.studies
  for each row execute function private.guard_study();
create trigger studies_30_guard_archive before insert or update on public.studies
  for each row execute function private.guard_archive();

create trigger study_members_20_guard before insert or update on public.study_members
  for each row execute function private.guard_study_member();

create trigger participants_30_guard_archive before insert or update on public.participants
  for each row execute function private.guard_archive();
create trigger sessions_30_guard_archive before insert or update on public.sessions
  for each row execute function private.guard_archive();
create trigger recordings_30_guard_archive before insert or update on public.recordings
  for each row execute function private.guard_archive();
create trigger questionnaires_30_guard_archive before insert or update on public.questionnaires
  for each row execute function private.guard_archive();
create trigger tasks_30_guard_archive before insert or update on public.tasks
  for each row execute function private.guard_archive();

-- -----------------------------------------------------------------------------
-- Row Level Security
-- -----------------------------------------------------------------------------
-- RLS was enabled on every table in migration 0001. Each policy names its role
-- explicitly. The helper call is wrapped in a scalar sub-select so that it is
-- evaluated once per statement, not once per row.

-- profiles: a user reads only their own profile. Profiles are created by a
-- trigger and have no editable column, so there is no write policy.
create policy profiles_select_own on public.profiles
  for select to authenticated
  using (id = (select auth.uid()));

-- studies: members read; administrators rename and archive. Studies are created
-- from the SQL Editor only (see bootstrap-admin.example.sql).
create policy studies_select_member on public.studies
  for select to authenticated
  using (id = any ((select private.readable_study_ids())::uuid[]));

create policy studies_update_admin on public.studies
  for update to authenticated
  using (id = any ((select private.admin_study_ids())::uuid[]))
  with check (id = any ((select private.admin_study_ids())::uuid[]));

-- study_members: members see the team of their study; every user sees their own
-- membership rows, so the interface can explain a suspended membership.
create policy study_members_select_member on public.study_members
  for select to authenticated
  using (
    study_id = any ((select private.readable_study_ids())::uuid[])
    or user_id = (select auth.uid())
  );

create policy study_members_insert_admin on public.study_members
  for insert to authenticated
  with check (
    study_id = any ((select private.admin_study_ids())::uuid[])
    and user_id <> (select auth.uid())
  );

create policy study_members_update_admin on public.study_members
  for update to authenticated
  using (
    study_id = any ((select private.admin_study_ids())::uuid[])
    and user_id <> (select auth.uid())
  )
  with check (
    study_id = any ((select private.admin_study_ids())::uuid[])
    and user_id <> (select auth.uid())
  );

-- stories: members read; administrators maintain the catalogue.
create policy stories_select_member on public.stories
  for select to authenticated
  using (study_id = any ((select private.readable_study_ids())::uuid[]));

create policy stories_insert_admin on public.stories
  for insert to authenticated
  with check (study_id = any ((select private.admin_study_ids())::uuid[]));

create policy stories_update_admin on public.stories
  for update to authenticated
  using (study_id = any ((select private.admin_study_ids())::uuid[]))
  with check (study_id = any ((select private.admin_study_ids())::uuid[]));

-- participants
create policy participants_select_member on public.participants
  for select to authenticated
  using (study_id = any ((select private.readable_study_ids())::uuid[]));

create policy participants_insert_writer on public.participants
  for insert to authenticated
  with check (study_id = any ((select private.writable_study_ids())::uuid[]));

create policy participants_update_writer on public.participants
  for update to authenticated
  using (study_id = any ((select private.writable_study_ids())::uuid[]))
  with check (study_id = any ((select private.writable_study_ids())::uuid[]));

-- sessions
create policy sessions_select_member on public.sessions
  for select to authenticated
  using (study_id = any ((select private.readable_study_ids())::uuid[]));

create policy sessions_insert_writer on public.sessions
  for insert to authenticated
  with check (study_id = any ((select private.writable_study_ids())::uuid[]));

create policy sessions_update_writer on public.sessions
  for update to authenticated
  using (study_id = any ((select private.writable_study_ids())::uuid[]))
  with check (study_id = any ((select private.writable_study_ids())::uuid[]));

-- experimental_conditions: rows are created by the database with the session,
-- so there is no INSERT policy. Researchers record what was observed.
create policy experimental_conditions_select_member on public.experimental_conditions
  for select to authenticated
  using (study_id = any ((select private.readable_study_ids())::uuid[]));

create policy experimental_conditions_update_writer on public.experimental_conditions
  for update to authenticated
  using (study_id = any ((select private.writable_study_ids())::uuid[]))
  with check (study_id = any ((select private.writable_study_ids())::uuid[]));

-- recordings
create policy recordings_select_member on public.recordings
  for select to authenticated
  using (study_id = any ((select private.readable_study_ids())::uuid[]));

create policy recordings_insert_writer on public.recordings
  for insert to authenticated
  with check (study_id = any ((select private.writable_study_ids())::uuid[]));

create policy recordings_update_writer on public.recordings
  for update to authenticated
  using (study_id = any ((select private.writable_study_ids())::uuid[]))
  with check (study_id = any ((select private.writable_study_ids())::uuid[]));

-- questionnaires
create policy questionnaires_select_member on public.questionnaires
  for select to authenticated
  using (study_id = any ((select private.readable_study_ids())::uuid[]));

create policy questionnaires_insert_writer on public.questionnaires
  for insert to authenticated
  with check (study_id = any ((select private.writable_study_ids())::uuid[]));

create policy questionnaires_update_writer on public.questionnaires
  for update to authenticated
  using (study_id = any ((select private.writable_study_ids())::uuid[]))
  with check (study_id = any ((select private.writable_study_ids())::uuid[]));

-- tasks
create policy tasks_select_member on public.tasks
  for select to authenticated
  using (study_id = any ((select private.readable_study_ids())::uuid[]));

create policy tasks_insert_writer on public.tasks
  for insert to authenticated
  with check (study_id = any ((select private.writable_study_ids())::uuid[]));

create policy tasks_update_writer on public.tasks
  for update to authenticated
  using (study_id = any ((select private.writable_study_ids())::uuid[]))
  with check (study_id = any ((select private.writable_study_ids())::uuid[]));

-- -----------------------------------------------------------------------------
-- Grants
-- -----------------------------------------------------------------------------
-- Privileges are granted explicitly and only to `authenticated`. `anon` receives
-- nothing. No table receives DELETE or TRUNCATE. A privilege only opens the door
-- to the policies above; it never replaces them.

-- Start from zero, whatever the project defaults granted.
revoke all on table
  public.profiles,
  public.studies,
  public.study_members,
  public.stories,
  public.participants,
  public.sessions,
  public.experimental_conditions,
  public.recordings,
  public.questionnaires,
  public.tasks
from public, anon, authenticated;

grant usage on schema public to authenticated;

grant select on table public.profiles to authenticated;
grant select, update on table public.studies to authenticated;
grant select, insert, update on table public.study_members to authenticated;
grant select, insert, update on table public.stories to authenticated;
grant select, insert, update on table public.participants to authenticated;
grant select, insert, update on table public.sessions to authenticated;
grant select, update on table public.experimental_conditions to authenticated;
grant select, insert, update on table public.recordings to authenticated;
grant select, insert, update on table public.questionnaires to authenticated;
grant select, insert, update on table public.tasks to authenticated;

-- Functions: nothing is executable by default.
revoke all on schema private from public, anon;
revoke all on all functions in schema private from public, anon, authenticated;

-- `authenticated` may reach only the functions that policies, guards and CHECK
-- constraints call on its behalf. The schema is not exposed through the Data
-- API, so none of them can be called as a remote procedure.
grant usage on schema private to authenticated;
grant execute on function private.readable_study_ids() to authenticated;
grant execute on function private.writable_study_ids() to authenticated;
grant execute on function private.admin_study_ids() to authenticated;
grant execute on function private.is_study_admin(uuid) to authenticated;
grant execute on function private.is_valid_language_exposure(jsonb) to authenticated;

-- The server-side role (`service_role`) is never used in the browser and bypasses
-- Row Level Security. No server-side component exists yet; its privileges are
-- still set explicitly, without DELETE and TRUNCATE, so that physical deletion is
-- possible only for the database owner (SQL Editor).
revoke all on table
  public.profiles,
  public.studies,
  public.study_members,
  public.stories,
  public.participants,
  public.sessions,
  public.experimental_conditions,
  public.recordings,
  public.questionnaires,
  public.tasks
from service_role;

grant select on table public.profiles to service_role;
grant select, insert, update on table
  public.studies,
  public.study_members,
  public.stories,
  public.participants,
  public.sessions,
  public.recordings,
  public.questionnaires,
  public.tasks
to service_role;
grant select, update on table public.experimental_conditions to service_role;

-- It needs the helper that the CHECK constraint on participants calls.
grant usage on schema private to service_role;
grant execute on function private.is_valid_language_exposure(jsonb) to service_role;

-- ############################################################################
-- ## 0003_audit_and_indexes.sql
-- ############################################################################

-- =============================================================================
-- Reading Lab – migration 0003: audit log and indexes
-- =============================================================================
-- Requires migrations 0001 and 0002.
--
-- The audit log records who did what to which record, and when. It stores the
-- NAMES of the columns that changed, not their values, so that research data is
-- not duplicated into the log. The only values kept are the role and status of a
-- membership, which are needed to review changes of access rights.
--
-- The log is written by triggers only and is append-only: API roles have no
-- write privilege, and UPDATE, DELETE and TRUNCATE are rejected for every role.
-- =============================================================================


-- =============================================================================
-- 10. audit_log
-- =============================================================================
create table public.audit_log (
  id uuid primary key default gen_random_uuid(),
  occurred_at timestamptz not null default now(),
  -- No foreign keys: an audit entry must outlive the record it describes.
  study_id uuid,
  -- The authenticated user. NULL – the change was made without one (SQL Editor,
  -- server-side job).
  actor_id uuid,
  -- The database role that made the change, e.g. authenticated, postgres.
  actor_db_role text not null,
  action text not null,
  -- Table name of the changed record.
  entity_type text not null,
  record_id uuid not null,
  -- Version of the record after the change.
  record_version integer,
  -- Names of the columns that changed (updates only). No values.
  changed_columns text[],
  -- Membership role and status transitions only. NULL for every other entity.
  details jsonb,
  constraint audit_log_action_valid
    check (action in ('insert', 'update', 'archive', 'restore', 'delete'))
);

comment on table public.audit_log is
  'Append-only record of changes: actor, time, action, entity and record. Column names only, no research values.';

alter table public.audit_log enable row level security;

revoke all on table public.audit_log from public, anon, authenticated;

-- Writes one audit entry per changed row. Runs with the rights of its owner, so
-- no client role needs (or has) a write privilege on audit_log.
create function private.write_audit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_old jsonb;
  v_new jsonb;
  v_row jsonb;
  v_action text;
  v_changed text[];
  v_details jsonb;
  v_role text := nullif(current_setting('role', true), 'none');
begin
  if tg_op = 'INSERT' then
    v_new := to_jsonb(new);
    v_row := v_new;
    v_action := 'insert';
  elsif tg_op = 'UPDATE' then
    v_old := to_jsonb(old);
    v_new := to_jsonb(new);
    v_row := v_new;

    select array_agg(changed.key order by changed.key)
    into v_changed
    from jsonb_each(v_new) as changed
    where changed.key not in ('updated_at', 'updated_by', 'version')
      and changed.value is distinct from (v_old -> changed.key);

    if v_changed is null then
      -- Nothing but the bookkeeping columns changed.
      return null;
    end if;

    if (v_old ? 'archived_at')
       and jsonb_typeof(v_old -> 'archived_at') = 'null'
       and jsonb_typeof(v_new -> 'archived_at') <> 'null' then
      v_action := 'archive';
    elsif (v_old ? 'archived_at')
       and jsonb_typeof(v_old -> 'archived_at') <> 'null'
       and jsonb_typeof(v_new -> 'archived_at') = 'null' then
      v_action := 'restore';
    else
      v_action := 'update';
    end if;
  else
    v_old := to_jsonb(old);
    v_row := v_old;
    v_action := 'delete';
  end if;

  -- Access rights are the one place where the values themselves are recorded.
  if tg_table_name = 'study_members' then
    if tg_op = 'UPDATE' then
      v_details := jsonb_strip_nulls(jsonb_build_object(
        'member_user_id', v_new -> 'user_id',
        'role', case when (v_new -> 'role') is distinct from (v_old -> 'role')
          then jsonb_build_object('from', v_old -> 'role', 'to', v_new -> 'role') end,
        'status', case when (v_new -> 'status') is distinct from (v_old -> 'status')
          then jsonb_build_object('from', v_old -> 'status', 'to', v_new -> 'status') end
      ));
    else
      v_details := jsonb_build_object(
        'member_user_id', v_row -> 'user_id',
        'role', v_row -> 'role',
        'status', v_row -> 'status'
      );
    end if;
  end if;

  insert into public.audit_log (
    study_id, actor_id, actor_db_role, action, entity_type,
    record_id, record_version, changed_columns, details
  )
  values (
    case when tg_table_name = 'studies' then (v_row ->> 'id')::uuid else (v_row ->> 'study_id')::uuid end,
    auth.uid(),
    coalesce(v_role, session_user::text),
    v_action,
    tg_table_name,
    (v_row ->> 'id')::uuid,
    (v_row ->> 'version')::integer,
    v_changed,
    v_details
  );
  return null;
end;
$$;

create trigger studies_audit after insert or update or delete on public.studies
  for each row execute function private.write_audit();
create trigger study_members_audit after insert or update or delete on public.study_members
  for each row execute function private.write_audit();
create trigger stories_audit after insert or update or delete on public.stories
  for each row execute function private.write_audit();
create trigger participants_audit after insert or update or delete on public.participants
  for each row execute function private.write_audit();
create trigger sessions_audit after insert or update or delete on public.sessions
  for each row execute function private.write_audit();
create trigger experimental_conditions_audit after insert or update or delete on public.experimental_conditions
  for each row execute function private.write_audit();
create trigger recordings_audit after insert or update or delete on public.recordings
  for each row execute function private.write_audit();
create trigger questionnaires_audit after insert or update or delete on public.questionnaires
  for each row execute function private.write_audit();
create trigger tasks_audit after insert or update or delete on public.tasks
  for each row execute function private.write_audit();

-- Append-only: existing entries cannot be changed or removed, by any role.
create function private.reject_audit_change()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'audit_log is append-only: % is not permitted', lower(tg_op)
    using errcode = '42501';
end;
$$;

create trigger audit_log_no_update_or_delete
  before update or delete on public.audit_log
  for each row execute function private.reject_audit_change();

create trigger audit_log_no_truncate
  before truncate on public.audit_log
  for each statement execute function private.reject_audit_change();

-- Study administrators read the audit entries of their study. Nobody writes.
create policy audit_log_select_admin on public.audit_log
  for select to authenticated
  using (study_id = any ((select private.admin_study_ids())::uuid[]));

grant select on table public.audit_log to authenticated;

-- The server-side role reads the log; entries are written by triggers only.
revoke all on table public.audit_log from service_role;
grant select on table public.audit_log to service_role;

-- The functions created in this migration are not executable by any client role.
revoke all on all functions in schema private from public, anon;
revoke execute on function private.write_audit() from authenticated;
revoke execute on function private.reject_audit_change() from authenticated;

-- =============================================================================
-- Indexes
-- =============================================================================
-- Primary keys and UNIQUE constraints already have indexes. The indexes below
-- cover the membership lookup used by every policy, the referencing side of
-- foreign keys and the common list and filter queries of the application.

-- Membership lookup of the policy helpers.
create index study_members_active_user_idx
  on public.study_members (user_id, study_id, role)
  where status = 'active';

-- participants: the table of a study, family grouping, and the search for codes
-- that differ only by leading zeros or letter case (reported, never rejected).
create index participants_active_idx
  on public.participants (study_id, role)
  where archived_at is null;
create index participants_family_idx
  on public.participants (study_id, family_code)
  where family_code is not null;
create index participants_normalized_code_idx
  on public.participants (study_id, upper(regexp_replace(participant_code, '^0+(?=.)', '')))
  where participant_code is not null;

-- sessions: by child (covered by the unique constraint), by date and by status.
create index sessions_study_date_idx on public.sessions (study_id, experiment_date);
create index sessions_study_status_idx on public.sessions (study_id, status);
create index sessions_participant_idx on public.sessions (study_id, participant_id);
create index sessions_researcher_idx
  on public.sessions (study_id, researcher_member_id)
  where researcher_member_id is not null;

-- experimental_conditions: by session (covered by the unique constraint) and story.
create index experimental_conditions_session_idx
  on public.experimental_conditions (study_id, session_id);
create index experimental_conditions_story_idx
  on public.experimental_conditions (study_id, story_id)
  where story_id is not null;

-- recordings: by session and condition, by processing status, by Pupil Cloud identifier.
create index recordings_session_idx on public.recordings (study_id, session_id);
create index recordings_condition_idx
  on public.recordings (condition_id)
  where condition_id is not null;
create index recordings_status_idx
  on public.recordings (study_id, availability, quality_review, mapping_status)
  where archived_at is null;
create index recordings_pupil_cloud_idx
  on public.recordings (study_id, pupil_cloud_recording_id)
  where pupil_cloud_recording_id is not null;

-- questionnaires: by child, by session and by status.
create index questionnaires_participant_idx on public.questionnaires (study_id, participant_id);
create index questionnaires_session_idx
  on public.questionnaires (study_id, session_id)
  where session_id is not null;
create index questionnaires_status_idx on public.questionnaires (study_id, status);

-- tasks: the open list by due date, and the optional links.
create index tasks_open_idx
  on public.tasks (study_id, status, due_on)
  where archived_at is null;
create index tasks_assignee_idx
  on public.tasks (study_id, assignee_member_id)
  where assignee_member_id is not null;
create index tasks_participant_idx
  on public.tasks (study_id, participant_id)
  where participant_id is not null;
create index tasks_recording_idx
  on public.tasks (study_id, recording_id)
  where recording_id is not null;

-- stories: covered by the unique constraint (study_id, code).

-- audit_log: the history of a study, and the history of one record.
create index audit_log_study_time_idx on public.audit_log (study_id, occurred_at desc);
create index audit_log_record_idx on public.audit_log (entity_type, record_id, occurred_at desc);
create index audit_log_actor_idx on public.audit_log (actor_id, occurred_at desc)
  where actor_id is not null;

-- ############################################################################
-- ## 0004_transactional_writes.sql
-- ############################################################################

-- =============================================================================
-- Reading Lab – migration 0004: transactional writes from the application
-- =============================================================================
-- Requires migrations 0001–0003. Changes no table, no policy and no grant on a
-- table.
--
-- One user action in the application (saving a session with its three
-- conditions, adding a child with the caregiver record, an import) can touch
-- several rows. The Data API writes one table per request, so a network failure
-- between two requests could leave half a change behind. This migration adds a
-- single function that applies all rows of one action in ONE transaction: either
-- every row is saved, or none is.
--
-- Security model
--   * SECURITY INVOKER: the function runs with the rights of the signed-in user.
--     Row Level Security, the grants of 0002 and every trigger (row stamping,
--     archive guard, audit log) apply exactly as for a direct table request.
--     The function grants no privilege the caller does not already hold.
--   * The caller sends no role. Write access is checked in the database:
--     an active admin or researcher membership of an open study
--     (private.writable_study_ids). Archiving and restoring remain reserved for
--     administrators (private.guard_archive).
--   * Optimistic concurrency: every update names the version it was based on.
--     A row whose version has changed in the meantime is not overwritten; the
--     whole action is rolled back with SQLSTATE RLC01.
--   * Create, update and archive only. Nothing is deleted, and no operation
--     replaces or clears a whole table.
--   * Static SQL with explicit column lists; no dynamic SQL. Keys in the payload
--     that are not listed below are ignored, so server-managed columns
--     (study_id, version, created_*, updated_*, archived_*) cannot be set.
--
-- This is the only function in an exposed schema. It lives in `public` because
-- the Data API can call functions only in exposed schemas; every helper and
-- trigger function stays in `private`.
--
-- Errors (SQLSTATE, returned to the client as `code`):
--   42501  no write access to the study, or archiving without administrator role
--   RLC01  version conflict: the record was changed by someone else
--   RLN01  the record does not exist in this study (or is not visible)
--   22023  malformed change set
--   23505 / 23503 / 23514 / 22P02 / 22007  constraint or type errors
-- =============================================================================


create function public.save_study_changes(p_study_id uuid, p_operations jsonb)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  c_max_operations constant integer := 2000;
  v_op jsonb;
  v_entity text;
  v_kind text;
  v_id uuid;
  v_version integer;
  v_values jsonb;
  v_count integer;
  v_exists boolean;
  v_created_sessions uuid[] := '{}';
  v_participant public.participants;
  v_session public.sessions;
  v_condition public.experimental_conditions;
  v_recording public.recordings;
  v_questionnaire public.questionnaires;
  v_task public.tasks;
begin
  if p_study_id is null or p_operations is null or jsonb_typeof(p_operations) <> 'array' then
    raise exception 'malformed change set' using errcode = '22023';
  end if;
  if jsonb_array_length(p_operations) = 0 or jsonb_array_length(p_operations) > c_max_operations then
    raise exception 'a change set holds between 1 and % operations', c_max_operations
      using errcode = '22023';
  end if;

  -- The role comes from the membership in the database, never from the request.
  if not (p_study_id = any ((select private.writable_study_ids())::uuid[])) then
    raise exception 'no write access to this study' using errcode = '42501';
  end if;

  for v_op in select o.value from jsonb_array_elements(p_operations) as o loop
    if jsonb_typeof(v_op) <> 'object' then
      raise exception 'malformed operation' using errcode = '22023';
    end if;
    v_entity := v_op ->> 'entity';
    v_kind := v_op ->> 'kind';
    v_id := (v_op ->> 'id')::uuid;
    v_version := (v_op ->> 'version')::integer;
    v_values := coalesce(v_op -> 'values', '{}'::jsonb);
    if jsonb_typeof(v_values) <> 'object' then
      raise exception 'malformed operation values' using errcode = '22023';
    end if;
    if v_kind in ('update', 'archive') and (v_id is null or v_version is null) then
      raise exception 'an update names the record and the version it was based on'
        using errcode = '22023';
    end if;
    if v_kind = 'create' and v_id is null then
      raise exception 'a new record needs an identifier' using errcode = '22023';
    end if;

    v_count := null;

    -- ---------------------------------------------------------------- participants
    if v_entity = 'participant' and v_kind = 'create' then
      v_participant := jsonb_populate_record(null::public.participants, v_values);
      insert into public.participants (
        id, study_id, role, participant_code, dyad_code, family_code, sex,
        language_exposure, status, registered_on
      ) values (
        v_id, p_study_id, v_participant.role, v_participant.participant_code,
        v_participant.dyad_code, v_participant.family_code, v_participant.sex,
        v_participant.language_exposure, v_participant.status, v_participant.registered_on
      );

    elsif v_entity = 'participant' and v_kind = 'update' then
      v_participant := jsonb_populate_record(null::public.participants, v_values);
      if jsonb_typeof(v_values -> 'archived') is distinct from 'boolean' then
        raise exception 'a participant update states whether the record is archived'
          using errcode = '22023';
      end if;
      update public.participants as p set
        participant_code = v_participant.participant_code,
        family_code = v_participant.family_code,
        sex = v_participant.sex,
        language_exposure = v_participant.language_exposure,
        status = v_participant.status,
        registered_on = v_participant.registered_on,
        -- The archive guard sets the time and actor and requires an administrator
        -- when the archive state changes.
        archived_at = case
          when (v_values ->> 'archived')::boolean then coalesce(p.archived_at, now())
          else null
        end
      where p.id = v_id and p.study_id = p_study_id and p.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- sessions
    elsif v_entity = 'session' and v_kind = 'create' then
      v_session := jsonb_populate_record(null::public.sessions, v_values);
      -- The three expected condition rows are created by the trigger of 0001.
      insert into public.sessions (
        id, study_id, participant_id, sequence_number, status, experiment_date, age_months,
        researcher_member_id, protocol_version, assigned_order, participation,
        completion_reason, interruption_reasons
      ) values (
        v_id, p_study_id, v_session.participant_id, v_session.sequence_number, v_session.status,
        v_session.experiment_date, v_session.age_months, v_session.researcher_member_id,
        v_session.protocol_version, v_session.assigned_order, v_session.participation,
        v_session.completion_reason, v_session.interruption_reasons
      );
      v_created_sessions := v_created_sessions || v_id;

    elsif v_entity = 'session' and v_kind = 'update' then
      v_session := jsonb_populate_record(null::public.sessions, v_values);
      update public.sessions as s set
        status = v_session.status,
        experiment_date = v_session.experiment_date,
        age_months = v_session.age_months,
        researcher_member_id = v_session.researcher_member_id,
        protocol_version = v_session.protocol_version,
        assigned_order = v_session.assigned_order,
        participation = v_session.participation,
        completion_reason = v_session.completion_reason,
        interruption_reasons = v_session.interruption_reasons
      where s.id = v_id and s.study_id = p_study_id and s.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- conditions
    elsif v_entity = 'condition' and v_kind = 'update' then
      v_condition := jsonb_populate_record(null::public.experimental_conditions, v_values);
      update public.experimental_conditions as c set
        story_id = v_condition.story_id,
        printed_language = v_condition.printed_language,
        presentation_order = v_condition.presentation_order,
        participation = v_condition.participation,
        spreads_presented = v_condition.spreads_presented,
        interruption_reason = v_condition.interruption_reason
      where c.id = v_id and c.study_id = p_study_id and c.version = v_version;
      get diagnostics v_count = row_count;

    elsif v_entity = 'condition' and v_kind = 'initialize' then
      -- The observed values of a condition of a session created earlier in this
      -- same change set. The row was created by the database a moment ago, so it
      -- is identified by session and type instead of by a version.
      v_condition := jsonb_populate_record(null::public.experimental_conditions, v_values);
      if v_condition.session_id is null or not (v_condition.session_id = any (v_created_sessions)) then
        raise exception 'conditions can be initialised only for a session created in the same change set'
          using errcode = '22023';
      end if;
      update public.experimental_conditions as c set
        story_id = v_condition.story_id,
        printed_language = v_condition.printed_language,
        presentation_order = v_condition.presentation_order,
        participation = v_condition.participation,
        spreads_presented = v_condition.spreads_presented,
        interruption_reason = v_condition.interruption_reason
      where c.study_id = p_study_id
        and c.session_id = v_condition.session_id
        and c.condition_type = v_condition.condition_type;
      get diagnostics v_count = row_count;
      if v_count <> 1 then
        raise exception 'unknown condition type' using errcode = '22023';
      end if;

    -- ---------------------------------------------------------------- recordings
    elsif v_entity = 'recording' and v_kind = 'create' then
      v_recording := jsonb_populate_record(null::public.recordings, v_values);
      insert into public.recordings (
        id, study_id, session_id, condition_id, pupil_cloud_recording_id, duration_seconds,
        availability, quality_review, mapping_status, aoi_status, quality_flags
      ) values (
        v_id, p_study_id, v_recording.session_id, v_recording.condition_id,
        v_recording.pupil_cloud_recording_id, v_recording.duration_seconds,
        v_recording.availability, v_recording.quality_review, v_recording.mapping_status,
        v_recording.aoi_status, v_recording.quality_flags
      );

    elsif v_entity = 'recording' and v_kind = 'update' then
      v_recording := jsonb_populate_record(null::public.recordings, v_values);
      update public.recordings as r set
        pupil_cloud_recording_id = v_recording.pupil_cloud_recording_id,
        duration_seconds = v_recording.duration_seconds,
        availability = v_recording.availability,
        quality_review = v_recording.quality_review,
        mapping_status = v_recording.mapping_status,
        aoi_status = v_recording.aoi_status,
        quality_flags = v_recording.quality_flags
      where r.id = v_id and r.study_id = p_study_id and r.version = v_version;
      get diagnostics v_count = row_count;

    elsif v_entity = 'recording' and v_kind = 'archive' then
      -- Removing a recording reference keeps the row: it is archived, which only
      -- an administrator may do (archive guard).
      update public.recordings as r set archived_at = now()
      where r.id = v_id and r.study_id = p_study_id and r.version = v_version
        and r.archived_at is null;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- questionnaires
    elsif v_entity = 'questionnaire' and v_kind = 'create' then
      v_questionnaire := jsonb_populate_record(null::public.questionnaires, v_values);
      insert into public.questionnaires (
        id, study_id, participant_id, session_id, questionnaire_type, questionnaire_version,
        status, completed_on, vocabulary_score, grammatical_complexity_score, language_use_score
      ) values (
        v_id, p_study_id, v_questionnaire.participant_id, v_questionnaire.session_id,
        v_questionnaire.questionnaire_type, v_questionnaire.questionnaire_version,
        v_questionnaire.status, v_questionnaire.completed_on, v_questionnaire.vocabulary_score,
        v_questionnaire.grammatical_complexity_score, v_questionnaire.language_use_score
      );

    elsif v_entity = 'questionnaire' and v_kind = 'update' then
      v_questionnaire := jsonb_populate_record(null::public.questionnaires, v_values);
      update public.questionnaires as q set
        questionnaire_version = v_questionnaire.questionnaire_version,
        status = v_questionnaire.status,
        completed_on = v_questionnaire.completed_on,
        vocabulary_score = v_questionnaire.vocabulary_score,
        grammatical_complexity_score = v_questionnaire.grammatical_complexity_score,
        language_use_score = v_questionnaire.language_use_score
      where q.id = v_id and q.study_id = p_study_id and q.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- tasks
    elsif v_entity = 'task' and v_kind = 'create' then
      v_task := jsonb_populate_record(null::public.tasks, v_values);
      insert into public.tasks (
        id, study_id, title, category, status, due_on, assignee_member_id, participant_id,
        recording_id
      ) values (
        v_id, p_study_id, v_task.title, v_task.category, v_task.status, v_task.due_on,
        v_task.assignee_member_id, v_task.participant_id, v_task.recording_id
      );

    elsif v_entity = 'task' and v_kind = 'update' then
      v_task := jsonb_populate_record(null::public.tasks, v_values);
      update public.tasks as t set
        title = v_task.title,
        category = v_task.category,
        status = v_task.status,
        due_on = v_task.due_on,
        assignee_member_id = v_task.assignee_member_id,
        participant_id = v_task.participant_id,
        recording_id = v_task.recording_id
      where t.id = v_id and t.study_id = p_study_id and t.version = v_version;
      get diagnostics v_count = row_count;

    else
      raise exception 'unknown operation' using errcode = '22023';
    end if;

    -- An update or archive that changed no row: either someone else saved the
    -- record first (version conflict), or the record is not in this study.
    if v_kind in ('update', 'archive') and v_count = 0 then
      v_exists := case v_entity
        when 'participant' then exists (
          select 1 from public.participants as x where x.id = v_id and x.study_id = p_study_id)
        when 'session' then exists (
          select 1 from public.sessions as x where x.id = v_id and x.study_id = p_study_id)
        when 'condition' then exists (
          select 1 from public.experimental_conditions as x where x.id = v_id and x.study_id = p_study_id)
        when 'recording' then exists (
          select 1 from public.recordings as x where x.id = v_id and x.study_id = p_study_id)
        when 'questionnaire' then exists (
          select 1 from public.questionnaires as x where x.id = v_id and x.study_id = p_study_id)
        when 'task' then exists (
          select 1 from public.tasks as x where x.id = v_id and x.study_id = p_study_id)
        else false
      end;
      if v_exists then
        raise exception 'version conflict: the record was changed by someone else'
          using errcode = 'RLC01', detail = v_entity || ':' || v_id::text;
      end if;
      raise exception 'record not found in this study'
        using errcode = 'RLN01', detail = v_entity || ':' || v_id::text;
    end if;
  end loop;
end;
$$;

comment on function public.save_study_changes(uuid, jsonb) is
  'Applies the rows of one user action in one transaction, under the caller''s own rights (RLS). Create, update and archive only; versioned updates.';

-- Supabase grants new functions in `public` to the API roles. Only signed-in
-- users may call this one; their membership decides what it can change.
revoke all on function public.save_study_changes(uuid, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.save_study_changes(uuid, jsonb) to authenticated;

-- Ask the Data API to reload its schema cache, so the function is callable at
-- once. Harmless where nothing listens.
notify pgrst, 'reload schema';

-- ############################################################################
-- ## 0005_recording_quality_flags.sql
-- ############################################################################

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

-- ############################################################################
-- ## 0006_unique_pupil_recording_ids.sql
-- ############################################################################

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


create unique index recordings_pupil_cloud_recording_unique
  on public.recordings (study_id, lower(pupil_cloud_recording_id))
  where pupil_cloud_recording_id is not null and archived_at is null;

comment on index public.recordings_pupil_cloud_recording_unique is
  'At most one non-archived recording reference per Pupil Cloud recording identifier '
  'in a study (case-insensitive). See migration 0006.';

-- ############################################################################
-- ## 0007_recording_start_and_classification.sql
-- ############################################################################

-- =============================================================================
-- Reading Lab – migration 0007: recording start time and manual classification
-- =============================================================================
-- Requires migrations 0001–0006. Adds one nullable column and redefines the
-- transactional save function of 0004. No table, policy or grant on a table is
-- changed, and no existing row is changed.
--
-- Why (Phase 10A)
--   Recordings are not classified by book or language during an experiment.
--   They are linked to a verified session first, with condition_id = NULL
--   ("awaiting book classification"), and classified manually afterwards in
--   the application. The original start time from Pupil Cloud is kept so that
--   the recordings of a session can be ordered.
--
-- Changes
--   1. recordings.recorded_at (timestamptz, NULL = not known). Set when a
--      reference is created; save_study_changes never changes it afterwards.
--   2. save_study_changes (same signature, same security model as 0004):
--      * a recording create also writes recorded_at;
--      * a recording update also writes condition_id – the manual
--        classification – and must state it (NULL is a valid answer). The
--        composite foreign key recordings_condition_fkey keeps the condition in
--        the session of the recording, so a recording cannot be moved to the
--        condition of another session or another study.
--      Every other rule of 0004 is unchanged: SECURITY INVOKER, Row Level
--      Security, versioned updates, static SQL, EXECUTE for authenticated only.
--
-- Deployment order: run this migration BEFORE publishing a frontend build of
-- Phase 10A. That build reads recordings.recorded_at; without the column the
-- research data cannot be loaded.
--
-- Errors: as 0004. 23503 (foreign_key_violation) when a condition of another
-- session is chosen; 22023 when an update omits condition_id.
-- =============================================================================


alter table public.recordings add column recorded_at timestamptz;

comment on column public.recordings.recorded_at is
  'Start of the recording as reported by Pupil Cloud (recorded_at). NULL - not known. '
  'Written when the reference is created and not changed afterwards.';

create or replace function public.save_study_changes(p_study_id uuid, p_operations jsonb)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  c_max_operations constant integer := 2000;
  v_op jsonb;
  v_entity text;
  v_kind text;
  v_id uuid;
  v_version integer;
  v_values jsonb;
  v_count integer;
  v_exists boolean;
  v_created_sessions uuid[] := '{}';
  v_participant public.participants;
  v_session public.sessions;
  v_condition public.experimental_conditions;
  v_recording public.recordings;
  v_questionnaire public.questionnaires;
  v_task public.tasks;
begin
  if p_study_id is null or p_operations is null or jsonb_typeof(p_operations) <> 'array' then
    raise exception 'malformed change set' using errcode = '22023';
  end if;
  if jsonb_array_length(p_operations) = 0 or jsonb_array_length(p_operations) > c_max_operations then
    raise exception 'a change set holds between 1 and % operations', c_max_operations
      using errcode = '22023';
  end if;

  -- The role comes from the membership in the database, never from the request.
  if not (p_study_id = any ((select private.writable_study_ids())::uuid[])) then
    raise exception 'no write access to this study' using errcode = '42501';
  end if;

  for v_op in select o.value from jsonb_array_elements(p_operations) as o loop
    if jsonb_typeof(v_op) <> 'object' then
      raise exception 'malformed operation' using errcode = '22023';
    end if;
    v_entity := v_op ->> 'entity';
    v_kind := v_op ->> 'kind';
    v_id := (v_op ->> 'id')::uuid;
    v_version := (v_op ->> 'version')::integer;
    v_values := coalesce(v_op -> 'values', '{}'::jsonb);
    if jsonb_typeof(v_values) <> 'object' then
      raise exception 'malformed operation values' using errcode = '22023';
    end if;
    if v_kind in ('update', 'archive') and (v_id is null or v_version is null) then
      raise exception 'an update names the record and the version it was based on'
        using errcode = '22023';
    end if;
    if v_kind = 'create' and v_id is null then
      raise exception 'a new record needs an identifier' using errcode = '22023';
    end if;

    v_count := null;

    -- ---------------------------------------------------------------- participants
    if v_entity = 'participant' and v_kind = 'create' then
      v_participant := jsonb_populate_record(null::public.participants, v_values);
      insert into public.participants (
        id, study_id, role, participant_code, dyad_code, family_code, sex,
        language_exposure, status, registered_on
      ) values (
        v_id, p_study_id, v_participant.role, v_participant.participant_code,
        v_participant.dyad_code, v_participant.family_code, v_participant.sex,
        v_participant.language_exposure, v_participant.status, v_participant.registered_on
      );

    elsif v_entity = 'participant' and v_kind = 'update' then
      v_participant := jsonb_populate_record(null::public.participants, v_values);
      if jsonb_typeof(v_values -> 'archived') is distinct from 'boolean' then
        raise exception 'a participant update states whether the record is archived'
          using errcode = '22023';
      end if;
      update public.participants as p set
        participant_code = v_participant.participant_code,
        family_code = v_participant.family_code,
        sex = v_participant.sex,
        language_exposure = v_participant.language_exposure,
        status = v_participant.status,
        registered_on = v_participant.registered_on,
        -- The archive guard sets the time and actor and requires an administrator
        -- when the archive state changes.
        archived_at = case
          when (v_values ->> 'archived')::boolean then coalesce(p.archived_at, now())
          else null
        end
      where p.id = v_id and p.study_id = p_study_id and p.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- sessions
    elsif v_entity = 'session' and v_kind = 'create' then
      v_session := jsonb_populate_record(null::public.sessions, v_values);
      -- The three expected condition rows are created by the trigger of 0001.
      insert into public.sessions (
        id, study_id, participant_id, sequence_number, status, experiment_date, age_months,
        researcher_member_id, protocol_version, assigned_order, participation,
        completion_reason, interruption_reasons
      ) values (
        v_id, p_study_id, v_session.participant_id, v_session.sequence_number, v_session.status,
        v_session.experiment_date, v_session.age_months, v_session.researcher_member_id,
        v_session.protocol_version, v_session.assigned_order, v_session.participation,
        v_session.completion_reason, v_session.interruption_reasons
      );
      v_created_sessions := v_created_sessions || v_id;

    elsif v_entity = 'session' and v_kind = 'update' then
      v_session := jsonb_populate_record(null::public.sessions, v_values);
      update public.sessions as s set
        status = v_session.status,
        experiment_date = v_session.experiment_date,
        age_months = v_session.age_months,
        researcher_member_id = v_session.researcher_member_id,
        protocol_version = v_session.protocol_version,
        assigned_order = v_session.assigned_order,
        participation = v_session.participation,
        completion_reason = v_session.completion_reason,
        interruption_reasons = v_session.interruption_reasons
      where s.id = v_id and s.study_id = p_study_id and s.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- conditions
    elsif v_entity = 'condition' and v_kind = 'update' then
      v_condition := jsonb_populate_record(null::public.experimental_conditions, v_values);
      update public.experimental_conditions as c set
        story_id = v_condition.story_id,
        printed_language = v_condition.printed_language,
        presentation_order = v_condition.presentation_order,
        participation = v_condition.participation,
        spreads_presented = v_condition.spreads_presented,
        interruption_reason = v_condition.interruption_reason
      where c.id = v_id and c.study_id = p_study_id and c.version = v_version;
      get diagnostics v_count = row_count;

    elsif v_entity = 'condition' and v_kind = 'initialize' then
      -- The observed values of a condition of a session created earlier in this
      -- same change set. The row was created by the database a moment ago, so it
      -- is identified by session and type instead of by a version.
      v_condition := jsonb_populate_record(null::public.experimental_conditions, v_values);
      if v_condition.session_id is null or not (v_condition.session_id = any (v_created_sessions)) then
        raise exception 'conditions can be initialised only for a session created in the same change set'
          using errcode = '22023';
      end if;
      update public.experimental_conditions as c set
        story_id = v_condition.story_id,
        printed_language = v_condition.printed_language,
        presentation_order = v_condition.presentation_order,
        participation = v_condition.participation,
        spreads_presented = v_condition.spreads_presented,
        interruption_reason = v_condition.interruption_reason
      where c.study_id = p_study_id
        and c.session_id = v_condition.session_id
        and c.condition_type = v_condition.condition_type;
      get diagnostics v_count = row_count;
      if v_count <> 1 then
        raise exception 'unknown condition type' using errcode = '22023';
      end if;

    -- ---------------------------------------------------------------- recordings
    elsif v_entity = 'recording' and v_kind = 'create' then
      v_recording := jsonb_populate_record(null::public.recordings, v_values);
      insert into public.recordings (
        id, study_id, session_id, condition_id, pupil_cloud_recording_id, recorded_at,
        duration_seconds, availability, quality_review, mapping_status, aoi_status,
        quality_flags
      ) values (
        v_id, p_study_id, v_recording.session_id, v_recording.condition_id,
        v_recording.pupil_cloud_recording_id, v_recording.recorded_at,
        v_recording.duration_seconds, v_recording.availability, v_recording.quality_review,
        v_recording.mapping_status, v_recording.aoi_status, v_recording.quality_flags
      );

    elsif v_entity = 'recording' and v_kind = 'update' then
      v_recording := jsonb_populate_record(null::public.recordings, v_values);
      -- 0007: an update states the condition explicitly (NULL = not classified),
      -- so that a payload without the key cannot clear a classification.
      if not (v_values ? 'condition_id') then
        raise exception 'a recording update states its condition' using errcode = '22023';
      end if;
      -- The session and the start time stay as created; the composite foreign
      -- key keeps the condition in the session of the recording.
      update public.recordings as r set
        condition_id = v_recording.condition_id,
        pupil_cloud_recording_id = v_recording.pupil_cloud_recording_id,
        duration_seconds = v_recording.duration_seconds,
        availability = v_recording.availability,
        quality_review = v_recording.quality_review,
        mapping_status = v_recording.mapping_status,
        aoi_status = v_recording.aoi_status,
        quality_flags = v_recording.quality_flags
      where r.id = v_id and r.study_id = p_study_id and r.version = v_version;
      get diagnostics v_count = row_count;

    elsif v_entity = 'recording' and v_kind = 'archive' then
      -- Removing a recording reference keeps the row: it is archived, which only
      -- an administrator may do (archive guard).
      update public.recordings as r set archived_at = now()
      where r.id = v_id and r.study_id = p_study_id and r.version = v_version
        and r.archived_at is null;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- questionnaires
    elsif v_entity = 'questionnaire' and v_kind = 'create' then
      v_questionnaire := jsonb_populate_record(null::public.questionnaires, v_values);
      insert into public.questionnaires (
        id, study_id, participant_id, session_id, questionnaire_type, questionnaire_version,
        status, completed_on, vocabulary_score, grammatical_complexity_score, language_use_score
      ) values (
        v_id, p_study_id, v_questionnaire.participant_id, v_questionnaire.session_id,
        v_questionnaire.questionnaire_type, v_questionnaire.questionnaire_version,
        v_questionnaire.status, v_questionnaire.completed_on, v_questionnaire.vocabulary_score,
        v_questionnaire.grammatical_complexity_score, v_questionnaire.language_use_score
      );

    elsif v_entity = 'questionnaire' and v_kind = 'update' then
      v_questionnaire := jsonb_populate_record(null::public.questionnaires, v_values);
      update public.questionnaires as q set
        questionnaire_version = v_questionnaire.questionnaire_version,
        status = v_questionnaire.status,
        completed_on = v_questionnaire.completed_on,
        vocabulary_score = v_questionnaire.vocabulary_score,
        grammatical_complexity_score = v_questionnaire.grammatical_complexity_score,
        language_use_score = v_questionnaire.language_use_score
      where q.id = v_id and q.study_id = p_study_id and q.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- tasks
    elsif v_entity = 'task' and v_kind = 'create' then
      v_task := jsonb_populate_record(null::public.tasks, v_values);
      insert into public.tasks (
        id, study_id, title, category, status, due_on, assignee_member_id, participant_id,
        recording_id
      ) values (
        v_id, p_study_id, v_task.title, v_task.category, v_task.status, v_task.due_on,
        v_task.assignee_member_id, v_task.participant_id, v_task.recording_id
      );

    elsif v_entity = 'task' and v_kind = 'update' then
      v_task := jsonb_populate_record(null::public.tasks, v_values);
      update public.tasks as t set
        title = v_task.title,
        category = v_task.category,
        status = v_task.status,
        due_on = v_task.due_on,
        assignee_member_id = v_task.assignee_member_id,
        participant_id = v_task.participant_id,
        recording_id = v_task.recording_id
      where t.id = v_id and t.study_id = p_study_id and t.version = v_version;
      get diagnostics v_count = row_count;

    else
      raise exception 'unknown operation' using errcode = '22023';
    end if;

    -- An update or archive that changed no row: either someone else saved the
    -- record first (version conflict), or the record is not in this study.
    if v_kind in ('update', 'archive') and v_count = 0 then
      v_exists := case v_entity
        when 'participant' then exists (
          select 1 from public.participants as x where x.id = v_id and x.study_id = p_study_id)
        when 'session' then exists (
          select 1 from public.sessions as x where x.id = v_id and x.study_id = p_study_id)
        when 'condition' then exists (
          select 1 from public.experimental_conditions as x where x.id = v_id and x.study_id = p_study_id)
        when 'recording' then exists (
          select 1 from public.recordings as x where x.id = v_id and x.study_id = p_study_id)
        when 'questionnaire' then exists (
          select 1 from public.questionnaires as x where x.id = v_id and x.study_id = p_study_id)
        when 'task' then exists (
          select 1 from public.tasks as x where x.id = v_id and x.study_id = p_study_id)
        else false
      end;
      if v_exists then
        raise exception 'version conflict: the record was changed by someone else'
          using errcode = 'RLC01', detail = v_entity || ':' || v_id::text;
      end if;
      raise exception 'record not found in this study'
        using errcode = 'RLN01', detail = v_entity || ':' || v_id::text;
    end if;
  end loop;
end;
$$;

comment on function public.save_study_changes(uuid, jsonb) is
  'Applies the rows of one user action in one transaction, under the caller''s own rights (RLS). Create, update and archive only; versioned updates. 0007: recorded_at on create, condition_id on update.';

-- CREATE OR REPLACE keeps the existing privileges; they are stated again so
-- that this file is correct on its own.
revoke all on function public.save_study_changes(uuid, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.save_study_changes(uuid, jsonb) to authenticated;

notify pgrst, 'reload schema';

-- ############################################################################
-- ## 0008_page_turn_coding.sql
-- ############################################################################

-- =============================================================================
-- Reading Lab – migration 0008: page-turn coding (hypothesis H3)
-- =============================================================================
-- Requires migrations 0001–0007. Adds one table and redefines the
-- transactional save function. No existing table, row, policy or grant is
-- changed, so no preflight query is needed.
--
-- Why
--   H3 tests the direction of the child's first independent page turn in the
--   fictional-script book (docs/research-analysis-specification.md, section 4).
--   A researcher codes it by hand from the video in Pupil Cloud; the database
--   stores the RAW coding with its provenance. The derived variable
--   hebrew_consistent is computed by the application from the raw direction and
--   a versioned convention, and is never stored or typed in.
--
-- page_turn_codings
--   * one row per coding act; a second coder adds a row, never overwrites one;
--   * condition_id: the fictional-script condition of a session (guard trigger);
--   * recording_id: the recording the event was seen in, of the same session
--     (guard trigger); NULL – not identified. It may later be reclassified; the
--     application then reports the coding, it does not change it;
--   * direction: the physical direction from the child's viewpoint.
--     "not reviewed" is not stored: a condition without an active coding is
--     not reviewed;
--   * first_turn_time_ms: milliseconds from the start of that recording, only
--     with a recording and never for no_turn;
--   * coder_member_id: the study member who coded; coding_version: the coding
--     scheme, fixed at creation; coded_on: the date of the coding;
--   * archived, not deleted; archiving needs an administrator (guard_archive).
--   No free text, no score, no eligibility decision.
--
-- save_study_changes (same signature and security model as 0004 and 0007):
--   adds create and update of page_turn_coding. An update states `archived`.
--
-- Errors: 23514 (check_violation) for a coding of another condition type or a
-- recording of another session; otherwise as 0004.
-- =============================================================================


create table public.page_turn_codings (
  id uuid primary key default gen_random_uuid(),
  study_id uuid not null references public.studies (id),
  condition_id uuid not null,
  recording_id uuid,
  direction text not null,
  presented_open_at_middle text not null default 'unknown',
  first_turn_time_ms integer,
  coder_member_id uuid not null,
  coding_version text not null,
  coded_on date not null,
  archived_at timestamptz,
  archived_by uuid references public.profiles (id),
  created_at timestamptz not null default now(),
  created_by uuid references public.profiles (id),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles (id),
  version integer not null default 1,
  constraint page_turn_codings_condition_fkey
    foreign key (study_id, condition_id)
    references public.experimental_conditions (study_id, id),
  constraint page_turn_codings_recording_fkey
    foreign key (study_id, recording_id)
    references public.recordings (study_id, id),
  constraint page_turn_codings_coder_fkey
    foreign key (study_id, coder_member_id)
    references public.study_members (study_id, id),
  constraint page_turn_codings_direction_valid
    check (direction in ('left_to_right', 'right_to_left', 'no_turn', 'assisted', 'unclear')),
  constraint page_turn_codings_open_at_middle_valid
    check (presented_open_at_middle in ('yes', 'no', 'unknown')),
  constraint page_turn_codings_time_valid
    check (first_turn_time_ms is null or first_turn_time_ms >= 0),
  -- An event time is measured from the start of a recording.
  constraint page_turn_codings_time_needs_recording
    check (first_turn_time_ms is null or recording_id is not null),
  -- Without a page turn there is no event.
  constraint page_turn_codings_no_turn_without_time
    check (direction <> 'no_turn' or first_turn_time_ms is null),
  constraint page_turn_codings_coding_version_valid
    check (coding_version ~ '^[0-9A-Za-z][0-9A-Za-z._-]{0,19}$'),
  constraint page_turn_codings_version_positive check (version >= 1),
  constraint page_turn_codings_study_id_id_key unique (study_id, id)
);

comment on table public.page_turn_codings is
  'Raw human coding of the first independent page turn (H3), with coder, coding version and date. No derived value.';

alter table public.page_turn_codings enable row level security;

-- A coding belongs to the fictional-script condition, and its recording to the
-- same session. Runs with the rights of the caller: it reads only rows the
-- caller may read.
create function private.guard_page_turn_coding()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_session_id uuid;
  v_condition_type text;
begin
  select c.session_id, c.condition_type
  into v_session_id, v_condition_type
  from public.experimental_conditions as c
  where c.study_id = new.study_id and c.id = new.condition_id;

  if v_condition_type is distinct from 'fictional_script' then
    raise exception 'a page-turn coding belongs to the fictional-script condition'
      using errcode = '23514';
  end if;
  if new.recording_id is not null and not exists (
    select 1 from public.recordings as r
    where r.study_id = new.study_id and r.id = new.recording_id and r.session_id = v_session_id
  ) then
    raise exception 'the recording of a page-turn coding belongs to the same session'
      using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger page_turn_codings_10_protect before update on public.page_turn_codings
  for each row execute function private.protect_columns('id', 'study_id', 'condition_id', 'coding_version');
create trigger page_turn_codings_20_guard before insert or update on public.page_turn_codings
  for each row execute function private.guard_page_turn_coding();
create trigger page_turn_codings_30_guard_archive before insert or update on public.page_turn_codings
  for each row execute function private.guard_archive();
create trigger page_turn_codings_90_stamp before insert or update on public.page_turn_codings
  for each row execute function private.stamp_row();
create trigger page_turn_codings_audit after insert or update or delete on public.page_turn_codings
  for each row execute function private.write_audit();

create policy page_turn_codings_select_member on public.page_turn_codings
  for select to authenticated
  using (study_id = any ((select private.readable_study_ids())::uuid[]));

create policy page_turn_codings_insert_writer on public.page_turn_codings
  for insert to authenticated
  with check (study_id = any ((select private.writable_study_ids())::uuid[]));

create policy page_turn_codings_update_writer on public.page_turn_codings
  for update to authenticated
  using (study_id = any ((select private.writable_study_ids())::uuid[]))
  with check (study_id = any ((select private.writable_study_ids())::uuid[]));

revoke all on table public.page_turn_codings from public, anon, authenticated, service_role;
grant select, insert, update on table public.page_turn_codings to authenticated;
grant select, insert, update on table public.page_turn_codings to service_role;

-- The trigger function is not callable by any client role.
revoke all on function private.guard_page_turn_coding() from public, anon, authenticated;

create index page_turn_codings_condition_idx
  on public.page_turn_codings (study_id, condition_id);
create index page_turn_codings_recording_idx
  on public.page_turn_codings (study_id, recording_id)
  where recording_id is not null;
create index page_turn_codings_coder_idx
  on public.page_turn_codings (study_id, coder_member_id);

create or replace function public.save_study_changes(p_study_id uuid, p_operations jsonb)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  c_max_operations constant integer := 2000;
  v_op jsonb;
  v_entity text;
  v_kind text;
  v_id uuid;
  v_version integer;
  v_values jsonb;
  v_count integer;
  v_exists boolean;
  v_created_sessions uuid[] := '{}';
  v_participant public.participants;
  v_session public.sessions;
  v_condition public.experimental_conditions;
  v_recording public.recordings;
  v_questionnaire public.questionnaires;
  v_task public.tasks;
  v_coding public.page_turn_codings;
begin
  if p_study_id is null or p_operations is null or jsonb_typeof(p_operations) <> 'array' then
    raise exception 'malformed change set' using errcode = '22023';
  end if;
  if jsonb_array_length(p_operations) = 0 or jsonb_array_length(p_operations) > c_max_operations then
    raise exception 'a change set holds between 1 and % operations', c_max_operations
      using errcode = '22023';
  end if;

  -- The role comes from the membership in the database, never from the request.
  if not (p_study_id = any ((select private.writable_study_ids())::uuid[])) then
    raise exception 'no write access to this study' using errcode = '42501';
  end if;

  for v_op in select o.value from jsonb_array_elements(p_operations) as o loop
    if jsonb_typeof(v_op) <> 'object' then
      raise exception 'malformed operation' using errcode = '22023';
    end if;
    v_entity := v_op ->> 'entity';
    v_kind := v_op ->> 'kind';
    v_id := (v_op ->> 'id')::uuid;
    v_version := (v_op ->> 'version')::integer;
    v_values := coalesce(v_op -> 'values', '{}'::jsonb);
    if jsonb_typeof(v_values) <> 'object' then
      raise exception 'malformed operation values' using errcode = '22023';
    end if;
    if v_kind in ('update', 'archive') and (v_id is null or v_version is null) then
      raise exception 'an update names the record and the version it was based on'
        using errcode = '22023';
    end if;
    if v_kind = 'create' and v_id is null then
      raise exception 'a new record needs an identifier' using errcode = '22023';
    end if;

    v_count := null;

    -- ---------------------------------------------------------------- participants
    if v_entity = 'participant' and v_kind = 'create' then
      v_participant := jsonb_populate_record(null::public.participants, v_values);
      insert into public.participants (
        id, study_id, role, participant_code, dyad_code, family_code, sex,
        language_exposure, status, registered_on
      ) values (
        v_id, p_study_id, v_participant.role, v_participant.participant_code,
        v_participant.dyad_code, v_participant.family_code, v_participant.sex,
        v_participant.language_exposure, v_participant.status, v_participant.registered_on
      );

    elsif v_entity = 'participant' and v_kind = 'update' then
      v_participant := jsonb_populate_record(null::public.participants, v_values);
      if jsonb_typeof(v_values -> 'archived') is distinct from 'boolean' then
        raise exception 'a participant update states whether the record is archived'
          using errcode = '22023';
      end if;
      update public.participants as p set
        participant_code = v_participant.participant_code,
        family_code = v_participant.family_code,
        sex = v_participant.sex,
        language_exposure = v_participant.language_exposure,
        status = v_participant.status,
        registered_on = v_participant.registered_on,
        -- The archive guard sets the time and actor and requires an administrator
        -- when the archive state changes.
        archived_at = case
          when (v_values ->> 'archived')::boolean then coalesce(p.archived_at, now())
          else null
        end
      where p.id = v_id and p.study_id = p_study_id and p.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- sessions
    elsif v_entity = 'session' and v_kind = 'create' then
      v_session := jsonb_populate_record(null::public.sessions, v_values);
      -- The three expected condition rows are created by the trigger of 0001.
      insert into public.sessions (
        id, study_id, participant_id, sequence_number, status, experiment_date, age_months,
        researcher_member_id, protocol_version, assigned_order, participation,
        completion_reason, interruption_reasons
      ) values (
        v_id, p_study_id, v_session.participant_id, v_session.sequence_number, v_session.status,
        v_session.experiment_date, v_session.age_months, v_session.researcher_member_id,
        v_session.protocol_version, v_session.assigned_order, v_session.participation,
        v_session.completion_reason, v_session.interruption_reasons
      );
      v_created_sessions := v_created_sessions || v_id;

    elsif v_entity = 'session' and v_kind = 'update' then
      v_session := jsonb_populate_record(null::public.sessions, v_values);
      update public.sessions as s set
        status = v_session.status,
        experiment_date = v_session.experiment_date,
        age_months = v_session.age_months,
        researcher_member_id = v_session.researcher_member_id,
        protocol_version = v_session.protocol_version,
        assigned_order = v_session.assigned_order,
        participation = v_session.participation,
        completion_reason = v_session.completion_reason,
        interruption_reasons = v_session.interruption_reasons
      where s.id = v_id and s.study_id = p_study_id and s.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- conditions
    elsif v_entity = 'condition' and v_kind = 'update' then
      v_condition := jsonb_populate_record(null::public.experimental_conditions, v_values);
      update public.experimental_conditions as c set
        story_id = v_condition.story_id,
        printed_language = v_condition.printed_language,
        presentation_order = v_condition.presentation_order,
        participation = v_condition.participation,
        spreads_presented = v_condition.spreads_presented,
        interruption_reason = v_condition.interruption_reason
      where c.id = v_id and c.study_id = p_study_id and c.version = v_version;
      get diagnostics v_count = row_count;

    elsif v_entity = 'condition' and v_kind = 'initialize' then
      -- The observed values of a condition of a session created earlier in this
      -- same change set. The row was created by the database a moment ago, so it
      -- is identified by session and type instead of by a version.
      v_condition := jsonb_populate_record(null::public.experimental_conditions, v_values);
      if v_condition.session_id is null or not (v_condition.session_id = any (v_created_sessions)) then
        raise exception 'conditions can be initialised only for a session created in the same change set'
          using errcode = '22023';
      end if;
      update public.experimental_conditions as c set
        story_id = v_condition.story_id,
        printed_language = v_condition.printed_language,
        presentation_order = v_condition.presentation_order,
        participation = v_condition.participation,
        spreads_presented = v_condition.spreads_presented,
        interruption_reason = v_condition.interruption_reason
      where c.study_id = p_study_id
        and c.session_id = v_condition.session_id
        and c.condition_type = v_condition.condition_type;
      get diagnostics v_count = row_count;
      if v_count <> 1 then
        raise exception 'unknown condition type' using errcode = '22023';
      end if;

    -- ---------------------------------------------------------------- recordings
    elsif v_entity = 'recording' and v_kind = 'create' then
      v_recording := jsonb_populate_record(null::public.recordings, v_values);
      insert into public.recordings (
        id, study_id, session_id, condition_id, pupil_cloud_recording_id, recorded_at,
        duration_seconds, availability, quality_review, mapping_status, aoi_status,
        quality_flags
      ) values (
        v_id, p_study_id, v_recording.session_id, v_recording.condition_id,
        v_recording.pupil_cloud_recording_id, v_recording.recorded_at,
        v_recording.duration_seconds, v_recording.availability, v_recording.quality_review,
        v_recording.mapping_status, v_recording.aoi_status, v_recording.quality_flags
      );

    elsif v_entity = 'recording' and v_kind = 'update' then
      v_recording := jsonb_populate_record(null::public.recordings, v_values);
      -- 0007: an update states the condition explicitly (NULL = not classified),
      -- so that a payload without the key cannot clear a classification.
      if not (v_values ? 'condition_id') then
        raise exception 'a recording update states its condition' using errcode = '22023';
      end if;
      -- The session and the start time stay as created; the composite foreign
      -- key keeps the condition in the session of the recording.
      update public.recordings as r set
        condition_id = v_recording.condition_id,
        pupil_cloud_recording_id = v_recording.pupil_cloud_recording_id,
        duration_seconds = v_recording.duration_seconds,
        availability = v_recording.availability,
        quality_review = v_recording.quality_review,
        mapping_status = v_recording.mapping_status,
        aoi_status = v_recording.aoi_status,
        quality_flags = v_recording.quality_flags
      where r.id = v_id and r.study_id = p_study_id and r.version = v_version;
      get diagnostics v_count = row_count;

    elsif v_entity = 'recording' and v_kind = 'archive' then
      -- Removing a recording reference keeps the row: it is archived, which only
      -- an administrator may do (archive guard).
      update public.recordings as r set archived_at = now()
      where r.id = v_id and r.study_id = p_study_id and r.version = v_version
        and r.archived_at is null;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- questionnaires
    elsif v_entity = 'questionnaire' and v_kind = 'create' then
      v_questionnaire := jsonb_populate_record(null::public.questionnaires, v_values);
      insert into public.questionnaires (
        id, study_id, participant_id, session_id, questionnaire_type, questionnaire_version,
        status, completed_on, vocabulary_score, grammatical_complexity_score, language_use_score
      ) values (
        v_id, p_study_id, v_questionnaire.participant_id, v_questionnaire.session_id,
        v_questionnaire.questionnaire_type, v_questionnaire.questionnaire_version,
        v_questionnaire.status, v_questionnaire.completed_on, v_questionnaire.vocabulary_score,
        v_questionnaire.grammatical_complexity_score, v_questionnaire.language_use_score
      );

    elsif v_entity = 'questionnaire' and v_kind = 'update' then
      v_questionnaire := jsonb_populate_record(null::public.questionnaires, v_values);
      update public.questionnaires as q set
        questionnaire_version = v_questionnaire.questionnaire_version,
        status = v_questionnaire.status,
        completed_on = v_questionnaire.completed_on,
        vocabulary_score = v_questionnaire.vocabulary_score,
        grammatical_complexity_score = v_questionnaire.grammatical_complexity_score,
        language_use_score = v_questionnaire.language_use_score
      where q.id = v_id and q.study_id = p_study_id and q.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- tasks
    elsif v_entity = 'task' and v_kind = 'create' then
      v_task := jsonb_populate_record(null::public.tasks, v_values);
      insert into public.tasks (
        id, study_id, title, category, status, due_on, assignee_member_id, participant_id,
        recording_id
      ) values (
        v_id, p_study_id, v_task.title, v_task.category, v_task.status, v_task.due_on,
        v_task.assignee_member_id, v_task.participant_id, v_task.recording_id
      );

    elsif v_entity = 'task' and v_kind = 'update' then
      v_task := jsonb_populate_record(null::public.tasks, v_values);
      update public.tasks as t set
        title = v_task.title,
        category = v_task.category,
        status = v_task.status,
        due_on = v_task.due_on,
        assignee_member_id = v_task.assignee_member_id,
        participant_id = v_task.participant_id,
        recording_id = v_task.recording_id
      where t.id = v_id and t.study_id = p_study_id and t.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- page-turn codings (0008)
    elsif v_entity = 'page_turn_coding' and v_kind = 'create' then
      v_coding := jsonb_populate_record(null::public.page_turn_codings, v_values);
      insert into public.page_turn_codings (
        id, study_id, condition_id, recording_id, direction, presented_open_at_middle,
        first_turn_time_ms, coder_member_id, coding_version, coded_on
      ) values (
        v_id, p_study_id, v_coding.condition_id, v_coding.recording_id, v_coding.direction,
        v_coding.presented_open_at_middle, v_coding.first_turn_time_ms, v_coding.coder_member_id,
        v_coding.coding_version, v_coding.coded_on
      );

    elsif v_entity = 'page_turn_coding' and v_kind = 'update' then
      v_coding := jsonb_populate_record(null::public.page_turn_codings, v_values);
      if jsonb_typeof(v_values -> 'archived') is distinct from 'boolean' then
        raise exception 'a page-turn coding update states whether the record is archived'
          using errcode = '22023';
      end if;
      -- The condition and the coding version stay as created (protect trigger).
      update public.page_turn_codings as k set
        recording_id = v_coding.recording_id,
        direction = v_coding.direction,
        presented_open_at_middle = v_coding.presented_open_at_middle,
        first_turn_time_ms = v_coding.first_turn_time_ms,
        coder_member_id = v_coding.coder_member_id,
        coded_on = v_coding.coded_on,
        -- The archive guard sets the time and actor and requires an administrator
        -- when the archive state changes.
        archived_at = case
          when (v_values ->> 'archived')::boolean then coalesce(k.archived_at, now())
          else null
        end
      where k.id = v_id and k.study_id = p_study_id and k.version = v_version;
      get diagnostics v_count = row_count;

    else
      raise exception 'unknown operation' using errcode = '22023';
    end if;

    -- An update or archive that changed no row: either someone else saved the
    -- record first (version conflict), or the record is not in this study.
    if v_kind in ('update', 'archive') and v_count = 0 then
      v_exists := case v_entity
        when 'participant' then exists (
          select 1 from public.participants as x where x.id = v_id and x.study_id = p_study_id)
        when 'session' then exists (
          select 1 from public.sessions as x where x.id = v_id and x.study_id = p_study_id)
        when 'condition' then exists (
          select 1 from public.experimental_conditions as x where x.id = v_id and x.study_id = p_study_id)
        when 'recording' then exists (
          select 1 from public.recordings as x where x.id = v_id and x.study_id = p_study_id)
        when 'questionnaire' then exists (
          select 1 from public.questionnaires as x where x.id = v_id and x.study_id = p_study_id)
        when 'task' then exists (
          select 1 from public.tasks as x where x.id = v_id and x.study_id = p_study_id)
        when 'page_turn_coding' then exists (
          select 1 from public.page_turn_codings as x where x.id = v_id and x.study_id = p_study_id)
        else false
      end;
      if v_exists then
        raise exception 'version conflict: the record was changed by someone else'
          using errcode = 'RLC01', detail = v_entity || ':' || v_id::text;
      end if;
      raise exception 'record not found in this study'
        using errcode = 'RLN01', detail = v_entity || ':' || v_id::text;
    end if;
  end loop;
end;
$$;

comment on function public.save_study_changes(uuid, jsonb) is
  'Applies the rows of one user action in one transaction, under the caller''s own rights (RLS). Create, update and archive only; versioned updates. 0007: recorded_at on create, condition_id on update. 0008: page-turn codings.';

-- CREATE OR REPLACE keeps the existing privileges; they are stated again so
-- that this file is correct on its own.
revoke all on function public.save_study_changes(uuid, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.save_study_changes(uuid, jsonb) to authenticated;

notify pgrst, 'reload schema';

-- ############################################################################
-- ## 0009_recording_classification_review.sql
-- ############################################################################

-- =============================================================================
-- Reading Lab – migration 0009: classification review of recordings (Phase 10B.1)
-- =============================================================================
-- Requires migrations 0001–0008. Adds three columns and four constraints to
-- public.recordings, one index, and redefines the transactional save function
-- of 0004. No table, policy or grant on a table is added or changed, and no
-- existing value is rewritten: every existing recording reads "pending".
--
-- Why (Phase 10B.1)
--   Recordings are classified by book and printed language after the session,
--   by a reviewer who watches the scene video. The outcome of that review is
--   stored with the recording, separately from the condition link:
--
--   classification_status  pending           not reviewed yet (the default)
--                          verified          a reviewer saw the book and the
--                                            printed language; the recording
--                                            is linked to a condition of its
--                                            session
--                          test_clip         a test or calibration clip, part of
--                                            no condition
--                          cannot_determine  the reviewer could not tell which
--                                            book was shown
--   observed_story_id      the story seen in the clip (NULL for the
--                          fictional-script book, which has no catalogue entry)
--   observed_printed_language  the printed language seen in the clip
--
--   What was seen is kept even where it differs from the observed values of
--   the condition (story_id, printed_language): that difference is a protocol
--   deviation for the team to review, never corrected silently. Nothing here
--   is inferred from order, duration or counts.
--
-- Constraints
--   * recordings_classification_status_valid – the four values above.
--   * recordings_observed_language_valid – fictional_script, hebrew, english.
--   * recordings_observed_story_fkey – a story of the same study.
--   * recordings_classification_consistent –
--       verified: a condition and a printed language; a story exactly when
--                 the language is not fictional_script;
--       pending:  nothing observed (the condition may already be set, as by
--                 the classification of Phase 10A);
--       test_clip, cannot_determine: no condition and nothing observed.
--   Every existing row satisfies them (pending, nothing observed), so no
--   preflight query is needed.
--
-- save_study_changes (same signature, same security model as 0004):
--   * a recording create also writes the three columns; without
--     classification_status it is "pending", so the deployed Edge Function
--     pupil-sync-recordings needs no change;
--   * a recording update writes them only when it states
--     classification_status, all three together.
--   Every other rule is unchanged: SECURITY INVOKER, Row Level Security,
--   versioned updates, static SQL, EXECUTE for authenticated only.
--
-- Deployment order: run this migration BEFORE publishing a frontend build of
-- Phase 10B.1. That build reads the new columns; without them the research data
-- cannot be loaded.
--
-- Errors: as 0004. 23514 (check_violation) for an inconsistent classification,
-- 23503 (foreign_key_violation) for a story of another study.
-- =============================================================================


alter table public.recordings
  add column classification_status text not null default 'pending',
  add column observed_story_id uuid,
  add column observed_printed_language text;

alter table public.recordings
  add constraint recordings_classification_status_valid
    check (classification_status in ('pending', 'verified', 'test_clip', 'cannot_determine')),
  add constraint recordings_observed_language_valid
    check (observed_printed_language is null
      or observed_printed_language in ('fictional_script', 'hebrew', 'english')),
  add constraint recordings_observed_story_fkey
    foreign key (study_id, observed_story_id)
    references public.stories (study_id, id),
  add constraint recordings_classification_consistent check (
    case classification_status
      when 'verified' then
        condition_id is not null
        and observed_printed_language is not null
        and ((observed_printed_language = 'fictional_script') = (observed_story_id is null))
      when 'pending' then
        observed_story_id is null and observed_printed_language is null
      else
        condition_id is null and observed_story_id is null and observed_printed_language is null
    end
  );

comment on column public.recordings.classification_status is
  'Outcome of the manual classification review: pending, verified, test_clip or cannot_determine. '
  'Never inferred from order, duration or counts.';
comment on column public.recordings.observed_story_id is
  'Story seen in the clip by the reviewer (NULL for the fictional-script book or when not verified).';
comment on column public.recordings.observed_printed_language is
  'Printed language seen in the clip by the reviewer (NULL when not verified).';

create index recordings_observed_story_idx
  on public.recordings (study_id, observed_story_id)
  where observed_story_id is not null;

create or replace function public.save_study_changes(p_study_id uuid, p_operations jsonb)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  c_max_operations constant integer := 2000;
  v_op jsonb;
  v_entity text;
  v_kind text;
  v_id uuid;
  v_version integer;
  v_values jsonb;
  v_count integer;
  v_exists boolean;
  v_created_sessions uuid[] := '{}';
  v_participant public.participants;
  v_session public.sessions;
  v_condition public.experimental_conditions;
  v_recording public.recordings;
  v_questionnaire public.questionnaires;
  v_task public.tasks;
  v_coding public.page_turn_codings;
begin
  if p_study_id is null or p_operations is null or jsonb_typeof(p_operations) <> 'array' then
    raise exception 'malformed change set' using errcode = '22023';
  end if;
  if jsonb_array_length(p_operations) = 0 or jsonb_array_length(p_operations) > c_max_operations then
    raise exception 'a change set holds between 1 and % operations', c_max_operations
      using errcode = '22023';
  end if;

  -- The role comes from the membership in the database, never from the request.
  if not (p_study_id = any ((select private.writable_study_ids())::uuid[])) then
    raise exception 'no write access to this study' using errcode = '42501';
  end if;

  for v_op in select o.value from jsonb_array_elements(p_operations) as o loop
    if jsonb_typeof(v_op) <> 'object' then
      raise exception 'malformed operation' using errcode = '22023';
    end if;
    v_entity := v_op ->> 'entity';
    v_kind := v_op ->> 'kind';
    v_id := (v_op ->> 'id')::uuid;
    v_version := (v_op ->> 'version')::integer;
    v_values := coalesce(v_op -> 'values', '{}'::jsonb);
    if jsonb_typeof(v_values) <> 'object' then
      raise exception 'malformed operation values' using errcode = '22023';
    end if;
    if v_kind in ('update', 'archive') and (v_id is null or v_version is null) then
      raise exception 'an update names the record and the version it was based on'
        using errcode = '22023';
    end if;
    if v_kind = 'create' and v_id is null then
      raise exception 'a new record needs an identifier' using errcode = '22023';
    end if;

    v_count := null;

    -- ---------------------------------------------------------------- participants
    if v_entity = 'participant' and v_kind = 'create' then
      v_participant := jsonb_populate_record(null::public.participants, v_values);
      insert into public.participants (
        id, study_id, role, participant_code, dyad_code, family_code, sex,
        language_exposure, status, registered_on
      ) values (
        v_id, p_study_id, v_participant.role, v_participant.participant_code,
        v_participant.dyad_code, v_participant.family_code, v_participant.sex,
        v_participant.language_exposure, v_participant.status, v_participant.registered_on
      );

    elsif v_entity = 'participant' and v_kind = 'update' then
      v_participant := jsonb_populate_record(null::public.participants, v_values);
      if jsonb_typeof(v_values -> 'archived') is distinct from 'boolean' then
        raise exception 'a participant update states whether the record is archived'
          using errcode = '22023';
      end if;
      update public.participants as p set
        participant_code = v_participant.participant_code,
        family_code = v_participant.family_code,
        sex = v_participant.sex,
        language_exposure = v_participant.language_exposure,
        status = v_participant.status,
        registered_on = v_participant.registered_on,
        -- The archive guard sets the time and actor and requires an administrator
        -- when the archive state changes.
        archived_at = case
          when (v_values ->> 'archived')::boolean then coalesce(p.archived_at, now())
          else null
        end
      where p.id = v_id and p.study_id = p_study_id and p.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- sessions
    elsif v_entity = 'session' and v_kind = 'create' then
      v_session := jsonb_populate_record(null::public.sessions, v_values);
      -- The three expected condition rows are created by the trigger of 0001.
      insert into public.sessions (
        id, study_id, participant_id, sequence_number, status, experiment_date, age_months,
        researcher_member_id, protocol_version, assigned_order, participation,
        completion_reason, interruption_reasons
      ) values (
        v_id, p_study_id, v_session.participant_id, v_session.sequence_number, v_session.status,
        v_session.experiment_date, v_session.age_months, v_session.researcher_member_id,
        v_session.protocol_version, v_session.assigned_order, v_session.participation,
        v_session.completion_reason, v_session.interruption_reasons
      );
      v_created_sessions := v_created_sessions || v_id;

    elsif v_entity = 'session' and v_kind = 'update' then
      v_session := jsonb_populate_record(null::public.sessions, v_values);
      update public.sessions as s set
        status = v_session.status,
        experiment_date = v_session.experiment_date,
        age_months = v_session.age_months,
        researcher_member_id = v_session.researcher_member_id,
        protocol_version = v_session.protocol_version,
        assigned_order = v_session.assigned_order,
        participation = v_session.participation,
        completion_reason = v_session.completion_reason,
        interruption_reasons = v_session.interruption_reasons
      where s.id = v_id and s.study_id = p_study_id and s.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- conditions
    elsif v_entity = 'condition' and v_kind = 'update' then
      v_condition := jsonb_populate_record(null::public.experimental_conditions, v_values);
      update public.experimental_conditions as c set
        story_id = v_condition.story_id,
        printed_language = v_condition.printed_language,
        presentation_order = v_condition.presentation_order,
        participation = v_condition.participation,
        spreads_presented = v_condition.spreads_presented,
        interruption_reason = v_condition.interruption_reason
      where c.id = v_id and c.study_id = p_study_id and c.version = v_version;
      get diagnostics v_count = row_count;

    elsif v_entity = 'condition' and v_kind = 'initialize' then
      -- The observed values of a condition of a session created earlier in this
      -- same change set. The row was created by the database a moment ago, so it
      -- is identified by session and type instead of by a version.
      v_condition := jsonb_populate_record(null::public.experimental_conditions, v_values);
      if v_condition.session_id is null or not (v_condition.session_id = any (v_created_sessions)) then
        raise exception 'conditions can be initialised only for a session created in the same change set'
          using errcode = '22023';
      end if;
      update public.experimental_conditions as c set
        story_id = v_condition.story_id,
        printed_language = v_condition.printed_language,
        presentation_order = v_condition.presentation_order,
        participation = v_condition.participation,
        spreads_presented = v_condition.spreads_presented,
        interruption_reason = v_condition.interruption_reason
      where c.study_id = p_study_id
        and c.session_id = v_condition.session_id
        and c.condition_type = v_condition.condition_type;
      get diagnostics v_count = row_count;
      if v_count <> 1 then
        raise exception 'unknown condition type' using errcode = '22023';
      end if;

    -- ---------------------------------------------------------------- recordings
    elsif v_entity = 'recording' and v_kind = 'create' then
      v_recording := jsonb_populate_record(null::public.recordings, v_values);
      -- 0009: a create without a classification (for example from the Edge
      -- Function pupil-sync-recordings of Phase 10A) is "pending".
      insert into public.recordings (
        id, study_id, session_id, condition_id, pupil_cloud_recording_id, recorded_at,
        duration_seconds, availability, quality_review, mapping_status, aoi_status,
        quality_flags, classification_status, observed_story_id, observed_printed_language
      ) values (
        v_id, p_study_id, v_recording.session_id, v_recording.condition_id,
        v_recording.pupil_cloud_recording_id, v_recording.recorded_at,
        v_recording.duration_seconds, v_recording.availability, v_recording.quality_review,
        v_recording.mapping_status, v_recording.aoi_status, v_recording.quality_flags,
        coalesce(v_recording.classification_status, 'pending'),
        v_recording.observed_story_id, v_recording.observed_printed_language
      );

    elsif v_entity = 'recording' and v_kind = 'update' then
      v_recording := jsonb_populate_record(null::public.recordings, v_values);
      -- 0007: an update states the condition explicitly (NULL = not classified),
      -- so that a payload without the key cannot clear a classification.
      if not (v_values ? 'condition_id') then
        raise exception 'a recording update states its condition' using errcode = '22023';
      end if;
      -- The session and the start time stay as created; the composite foreign
      -- key keeps the condition in the session of the recording.
      update public.recordings as r set
        condition_id = v_recording.condition_id,
        pupil_cloud_recording_id = v_recording.pupil_cloud_recording_id,
        duration_seconds = v_recording.duration_seconds,
        availability = v_recording.availability,
        quality_review = v_recording.quality_review,
        mapping_status = v_recording.mapping_status,
        aoi_status = v_recording.aoi_status,
        quality_flags = v_recording.quality_flags,
        -- 0009: the classification review is written only when the update states
        -- it, all three columns together; an update without it (an earlier
        -- build) keeps them as they are. The check constraint
        -- recordings_classification_consistent keeps them consistent with the
        -- condition.
        classification_status = case when v_values ? 'classification_status'
          then v_recording.classification_status else r.classification_status end,
        observed_story_id = case when v_values ? 'classification_status'
          then v_recording.observed_story_id else r.observed_story_id end,
        observed_printed_language = case when v_values ? 'classification_status'
          then v_recording.observed_printed_language else r.observed_printed_language end
      where r.id = v_id and r.study_id = p_study_id and r.version = v_version;
      get diagnostics v_count = row_count;

    elsif v_entity = 'recording' and v_kind = 'archive' then
      -- Removing a recording reference keeps the row: it is archived, which only
      -- an administrator may do (archive guard).
      update public.recordings as r set archived_at = now()
      where r.id = v_id and r.study_id = p_study_id and r.version = v_version
        and r.archived_at is null;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- questionnaires
    elsif v_entity = 'questionnaire' and v_kind = 'create' then
      v_questionnaire := jsonb_populate_record(null::public.questionnaires, v_values);
      insert into public.questionnaires (
        id, study_id, participant_id, session_id, questionnaire_type, questionnaire_version,
        status, completed_on, vocabulary_score, grammatical_complexity_score, language_use_score
      ) values (
        v_id, p_study_id, v_questionnaire.participant_id, v_questionnaire.session_id,
        v_questionnaire.questionnaire_type, v_questionnaire.questionnaire_version,
        v_questionnaire.status, v_questionnaire.completed_on, v_questionnaire.vocabulary_score,
        v_questionnaire.grammatical_complexity_score, v_questionnaire.language_use_score
      );

    elsif v_entity = 'questionnaire' and v_kind = 'update' then
      v_questionnaire := jsonb_populate_record(null::public.questionnaires, v_values);
      update public.questionnaires as q set
        questionnaire_version = v_questionnaire.questionnaire_version,
        status = v_questionnaire.status,
        completed_on = v_questionnaire.completed_on,
        vocabulary_score = v_questionnaire.vocabulary_score,
        grammatical_complexity_score = v_questionnaire.grammatical_complexity_score,
        language_use_score = v_questionnaire.language_use_score
      where q.id = v_id and q.study_id = p_study_id and q.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- tasks
    elsif v_entity = 'task' and v_kind = 'create' then
      v_task := jsonb_populate_record(null::public.tasks, v_values);
      insert into public.tasks (
        id, study_id, title, category, status, due_on, assignee_member_id, participant_id,
        recording_id
      ) values (
        v_id, p_study_id, v_task.title, v_task.category, v_task.status, v_task.due_on,
        v_task.assignee_member_id, v_task.participant_id, v_task.recording_id
      );

    elsif v_entity = 'task' and v_kind = 'update' then
      v_task := jsonb_populate_record(null::public.tasks, v_values);
      update public.tasks as t set
        title = v_task.title,
        category = v_task.category,
        status = v_task.status,
        due_on = v_task.due_on,
        assignee_member_id = v_task.assignee_member_id,
        participant_id = v_task.participant_id,
        recording_id = v_task.recording_id
      where t.id = v_id and t.study_id = p_study_id and t.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- page-turn codings (0008)
    elsif v_entity = 'page_turn_coding' and v_kind = 'create' then
      v_coding := jsonb_populate_record(null::public.page_turn_codings, v_values);
      insert into public.page_turn_codings (
        id, study_id, condition_id, recording_id, direction, presented_open_at_middle,
        first_turn_time_ms, coder_member_id, coding_version, coded_on
      ) values (
        v_id, p_study_id, v_coding.condition_id, v_coding.recording_id, v_coding.direction,
        v_coding.presented_open_at_middle, v_coding.first_turn_time_ms, v_coding.coder_member_id,
        v_coding.coding_version, v_coding.coded_on
      );

    elsif v_entity = 'page_turn_coding' and v_kind = 'update' then
      v_coding := jsonb_populate_record(null::public.page_turn_codings, v_values);
      if jsonb_typeof(v_values -> 'archived') is distinct from 'boolean' then
        raise exception 'a page-turn coding update states whether the record is archived'
          using errcode = '22023';
      end if;
      -- The condition and the coding version stay as created (protect trigger).
      update public.page_turn_codings as k set
        recording_id = v_coding.recording_id,
        direction = v_coding.direction,
        presented_open_at_middle = v_coding.presented_open_at_middle,
        first_turn_time_ms = v_coding.first_turn_time_ms,
        coder_member_id = v_coding.coder_member_id,
        coded_on = v_coding.coded_on,
        -- The archive guard sets the time and actor and requires an administrator
        -- when the archive state changes.
        archived_at = case
          when (v_values ->> 'archived')::boolean then coalesce(k.archived_at, now())
          else null
        end
      where k.id = v_id and k.study_id = p_study_id and k.version = v_version;
      get diagnostics v_count = row_count;

    else
      raise exception 'unknown operation' using errcode = '22023';
    end if;

    -- An update or archive that changed no row: either someone else saved the
    -- record first (version conflict), or the record is not in this study.
    if v_kind in ('update', 'archive') and v_count = 0 then
      v_exists := case v_entity
        when 'participant' then exists (
          select 1 from public.participants as x where x.id = v_id and x.study_id = p_study_id)
        when 'session' then exists (
          select 1 from public.sessions as x where x.id = v_id and x.study_id = p_study_id)
        when 'condition' then exists (
          select 1 from public.experimental_conditions as x where x.id = v_id and x.study_id = p_study_id)
        when 'recording' then exists (
          select 1 from public.recordings as x where x.id = v_id and x.study_id = p_study_id)
        when 'questionnaire' then exists (
          select 1 from public.questionnaires as x where x.id = v_id and x.study_id = p_study_id)
        when 'task' then exists (
          select 1 from public.tasks as x where x.id = v_id and x.study_id = p_study_id)
        when 'page_turn_coding' then exists (
          select 1 from public.page_turn_codings as x where x.id = v_id and x.study_id = p_study_id)
        else false
      end;
      if v_exists then
        raise exception 'version conflict: the record was changed by someone else'
          using errcode = 'RLC01', detail = v_entity || ':' || v_id::text;
      end if;
      raise exception 'record not found in this study'
        using errcode = 'RLN01', detail = v_entity || ':' || v_id::text;
    end if;
  end loop;
end;
$$;

comment on function public.save_study_changes(uuid, jsonb) is
  'Applies the rows of one user action in one transaction, under the caller''s own rights (RLS). Create, update and archive only; versioned updates. 0007: recorded_at on create, condition_id on update. 0008: page-turn codings. 0009: classification review of recordings.';

-- CREATE OR REPLACE keeps the existing privileges; they are stated again so
-- that this file is correct on its own.
revoke all on function public.save_study_changes(uuid, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.save_study_changes(uuid, jsonb) to authenticated;

notify pgrst, 'reload schema';

-- ############################################################################
-- ## 0010_h3_observations_and_decisions.sql
-- ############################################################################

-- =============================================================================
-- Reading Lab – migration 0010: H3 observations and decisions (Phase 10C)
-- =============================================================================
-- Requires migrations 0001–0009. Adds three columns and three constraints to
-- public.page_turn_codings, one table (public.h3_decisions) with its policies,
-- grants, triggers and audit, two trigger functions, and redefines the
-- transactional save function. No existing row is rewritten.
--
-- Before running it, run the read-only preflight query
-- supabase/preflight/0010_page_turn_coding_versions.sql. It lists codings whose
-- coding version is not 1; such a row would block the new check constraint,
-- because it has no start or assistance value. Expected result: no rows.
--
-- Why (Phase 10C, docs/research-analysis-specification.md, section 4)
--   The page turn of hypothesis H3 is coded while watching the scene video. A
--   coding of version 2 is one observation of the first action in the
--   fictional-script book, with:
--     start_captured  yes / no / unknown – whether the clip shows the start of
--                     the presentation, so that the action seen is the first;
--     assistance      independent / assisted / unknown – who turned the page;
--     direction       the PHYSICAL direction from the child's viewpoint
--                     (left_to_right, right_to_left, no_turn, unclear); from
--                     version 2 "assisted" is the assistance column, not a
--                     direction, so the direction of an assisted turn is kept;
--     reviewed_at     the time of the review, set by the database;
--     coder_member_id the signed-in reviewer: from version 2 the database
--                     accepts only the caller's own membership, and only the
--                     reviewer may correct the observation.
--   first_turn_time_ms is the time in the video (player time) from the start of
--   the recording's scene video. It is not an eye-tracker timestamp and is not
--   frame-accurate. Codings of version 1 (Phase 11) are kept as they are.
--
--   Several observations of one child (several clips, sessions or reviewers)
--   never become several outcomes. h3_decisions holds at most one active
--   decision per child: approve one observation as the protocol observation,
--   or exclude the child from H3, with a reason code. The decider is the
--   caller and the time is set by the database. hebrew_consistent and the
--   eligibility are derived by the application and never stored.
--
-- Errors: 42501 for an observation or decision on behalf of another member, or
-- a correction of another reviewer's observation; 23514 for an approved
-- observation of another child, another condition type or an archived
-- observation; 23505 for a second active decision of a child; otherwise as 0004.
-- =============================================================================


-- ---------------------------------------------------------------- observations

alter table public.page_turn_codings
  add column start_captured text,
  add column assistance text,
  add column reviewed_at timestamptz;

alter table public.page_turn_codings
  add constraint page_turn_codings_start_captured_valid
    check (start_captured is null or start_captured in ('yes', 'no', 'unknown')),
  add constraint page_turn_codings_assistance_valid
    check (assistance is null or assistance in ('independent', 'assisted', 'unknown')),
  -- From coding version 2 an observation states the start and the assistance,
  -- and the direction is the physical direction only.
  add constraint page_turn_codings_observation_complete check (
    coding_version = '1'
    or (start_captured is not null and assistance is not null and direction <> 'assisted')
  );

comment on column public.page_turn_codings.start_captured is
  'Whether the clip shows the start of the presentation (yes, no, unknown). NULL for coding version 1.';
comment on column public.page_turn_codings.assistance is
  'Who turned the page in the observed action (independent, assisted, unknown). NULL for coding version 1.';
comment on column public.page_turn_codings.reviewed_at is
  'Time of the review, set by the database on insert and on every change of the observation.';
comment on column public.page_turn_codings.first_turn_time_ms is
  'Video time in milliseconds from the start of the recording''s scene video. Not an eye-tracker timestamp; not frame-accurate.';

-- The review time, and from coding version 2 the reviewer, come from the
-- database and the signed-in member, never from the request.
create function private.guard_page_turn_review()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_is_api_request boolean := current_user in ('authenticated', 'anon');
  v_changed boolean;
begin
  if tg_op = 'INSERT' then
    v_changed := true;
  else
    v_changed := (new.recording_id, new.direction, new.presented_open_at_middle,
      new.first_turn_time_ms, new.start_captured, new.assistance, new.coder_member_id,
      new.coded_on)
      is distinct from (old.recording_id, old.direction, old.presented_open_at_middle,
      old.first_turn_time_ms, old.start_captured, old.assistance, old.coder_member_id,
      old.coded_on);
  end if;

  if not v_changed then
    new.reviewed_at := old.reviewed_at;
    return new;
  end if;
  new.reviewed_at := now();

  if v_is_api_request and new.coding_version <> '1' then
    if tg_op = 'UPDATE' and new.coder_member_id is distinct from old.coder_member_id then
      raise exception 'the reviewer of an observation does not change' using errcode = '42501';
    end if;
    if not exists (
      select 1 from public.study_members as m
      where m.study_id = new.study_id
        and m.id = new.coder_member_id
        and m.user_id = (select auth.uid())
        and m.status = 'active'
    ) then
      raise exception 'an observation is recorded and corrected by its own reviewer'
        using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;

create trigger page_turn_codings_25_review before insert or update on public.page_turn_codings
  for each row execute function private.guard_page_turn_review();

revoke all on function private.guard_page_turn_review() from public, anon, authenticated;

-- ---------------------------------------------------------------- H3 decisions

create table public.h3_decisions (
  id uuid primary key default gen_random_uuid(),
  study_id uuid not null references public.studies (id),
  participant_id uuid not null,
  -- Fixed to 'child' so that the composite foreign key reaches a child only.
  participant_role text not null default 'child',
  outcome text not null,
  coding_id uuid,
  reason text,
  decided_by_member_id uuid not null,
  decided_at timestamptz not null default now(),
  archived_at timestamptz,
  archived_by uuid references public.profiles (id),
  created_at timestamptz not null default now(),
  created_by uuid references public.profiles (id),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles (id),
  version integer not null default 1,
  constraint h3_decisions_participant_fkey
    foreign key (study_id, participant_id, participant_role)
    references public.participants (study_id, id, role),
  constraint h3_decisions_participant_role_child check (participant_role = 'child'),
  constraint h3_decisions_coding_fkey
    foreign key (study_id, coding_id)
    references public.page_turn_codings (study_id, id),
  constraint h3_decisions_decided_by_fkey
    foreign key (study_id, decided_by_member_id)
    references public.study_members (study_id, id),
  constraint h3_decisions_outcome_valid check (outcome in ('approved', 'excluded')),
  constraint h3_decisions_reason_valid check (
    reason is null or reason in (
      'first_observed_turn', 'start_verified', 'presentation_verified',
      'first_independent_after_assisted', 'consensus_review', 'protocol_session',
      'protocol_deviation', 'video_insufficient', 'other'
    )
  ),
  -- An approval names one observation; an exclusion names none and has a reason.
  constraint h3_decisions_outcome_consistent check (
    (outcome = 'approved' and coding_id is not null)
    or (outcome = 'excluded' and coding_id is null and reason is not null)
  ),
  constraint h3_decisions_version_positive check (version >= 1),
  constraint h3_decisions_study_id_id_key unique (study_id, id)
);

comment on table public.h3_decisions is
  'At most one active H3 decision per child: the approved protocol observation, or an exclusion, with a reason code. No derived value, score or free text.';

alter table public.h3_decisions enable row level security;

-- One active decision per child: several clips or sessions never become
-- several outcomes.
create unique index h3_decisions_one_active_per_child
  on public.h3_decisions (study_id, participant_id)
  where archived_at is null;
create index h3_decisions_coding_idx
  on public.h3_decisions (study_id, coding_id)
  where coding_id is not null;
create index h3_decisions_decided_by_idx
  on public.h3_decisions (study_id, decided_by_member_id);

-- The approved observation belongs to the child, is of the fictional-script
-- condition and is active. The decider is the caller and the time is set
-- here. Runs with the rights of the caller.
create function private.guard_h3_decision()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_is_api_request boolean := current_user in ('authenticated', 'anon');
  v_changed boolean;
begin
  if tg_op = 'INSERT' then
    v_changed := true;
  else
    v_changed := (new.outcome, new.coding_id, new.reason, new.decided_by_member_id)
      is distinct from (old.outcome, old.coding_id, old.reason, old.decided_by_member_id);
  end if;

  if not v_changed then
    new.decided_at := old.decided_at;
    return new;
  end if;
  new.decided_at := now();

  if new.coding_id is not null and not exists (
    select 1
    from public.page_turn_codings as k
    join public.experimental_conditions as c
      on c.study_id = k.study_id and c.id = k.condition_id
    join public.sessions as s
      on s.study_id = c.study_id and s.id = c.session_id
    where k.study_id = new.study_id
      and k.id = new.coding_id
      and k.archived_at is null
      and c.condition_type = 'fictional_script'
      and s.participant_id = new.participant_id
  ) then
    raise exception 'an H3 decision approves an active observation of the same child'
      using errcode = '23514';
  end if;

  if v_is_api_request and not exists (
    select 1 from public.study_members as m
    where m.study_id = new.study_id
      and m.id = new.decided_by_member_id
      and m.user_id = (select auth.uid())
      and m.status = 'active'
  ) then
    raise exception 'an H3 decision is recorded by the signed-in member' using errcode = '42501';
  end if;
  return new;
end;
$$;

create trigger h3_decisions_10_protect before update on public.h3_decisions
  for each row execute function private.protect_columns('id', 'study_id', 'participant_id', 'participant_role');
create trigger h3_decisions_20_guard before insert or update on public.h3_decisions
  for each row execute function private.guard_h3_decision();
create trigger h3_decisions_30_guard_archive before insert or update on public.h3_decisions
  for each row execute function private.guard_archive();
create trigger h3_decisions_90_stamp before insert or update on public.h3_decisions
  for each row execute function private.stamp_row();
create trigger h3_decisions_audit after insert or update or delete on public.h3_decisions
  for each row execute function private.write_audit();

create policy h3_decisions_select_member on public.h3_decisions
  for select to authenticated
  using (study_id = any ((select private.readable_study_ids())::uuid[]));

create policy h3_decisions_insert_writer on public.h3_decisions
  for insert to authenticated
  with check (study_id = any ((select private.writable_study_ids())::uuid[]));

create policy h3_decisions_update_writer on public.h3_decisions
  for update to authenticated
  using (study_id = any ((select private.writable_study_ids())::uuid[]))
  with check (study_id = any ((select private.writable_study_ids())::uuid[]));

revoke all on table public.h3_decisions from public, anon, authenticated, service_role;
grant select, insert, update on table public.h3_decisions to authenticated;
grant select, insert, update on table public.h3_decisions to service_role;

revoke all on function private.guard_h3_decision() from public, anon, authenticated;

-- ---------------------------------------------------------------- save function

create or replace function public.save_study_changes(p_study_id uuid, p_operations jsonb)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  c_max_operations constant integer := 2000;
  v_op jsonb;
  v_entity text;
  v_kind text;
  v_id uuid;
  v_version integer;
  v_values jsonb;
  v_count integer;
  v_exists boolean;
  v_created_sessions uuid[] := '{}';
  v_participant public.participants;
  v_session public.sessions;
  v_condition public.experimental_conditions;
  v_recording public.recordings;
  v_questionnaire public.questionnaires;
  v_task public.tasks;
  v_coding public.page_turn_codings;
  v_decision public.h3_decisions;
begin
  if p_study_id is null or p_operations is null or jsonb_typeof(p_operations) <> 'array' then
    raise exception 'malformed change set' using errcode = '22023';
  end if;
  if jsonb_array_length(p_operations) = 0 or jsonb_array_length(p_operations) > c_max_operations then
    raise exception 'a change set holds between 1 and % operations', c_max_operations
      using errcode = '22023';
  end if;

  -- The role comes from the membership in the database, never from the request.
  if not (p_study_id = any ((select private.writable_study_ids())::uuid[])) then
    raise exception 'no write access to this study' using errcode = '42501';
  end if;

  for v_op in select o.value from jsonb_array_elements(p_operations) as o loop
    if jsonb_typeof(v_op) <> 'object' then
      raise exception 'malformed operation' using errcode = '22023';
    end if;
    v_entity := v_op ->> 'entity';
    v_kind := v_op ->> 'kind';
    v_id := (v_op ->> 'id')::uuid;
    v_version := (v_op ->> 'version')::integer;
    v_values := coalesce(v_op -> 'values', '{}'::jsonb);
    if jsonb_typeof(v_values) <> 'object' then
      raise exception 'malformed operation values' using errcode = '22023';
    end if;
    if v_kind in ('update', 'archive') and (v_id is null or v_version is null) then
      raise exception 'an update names the record and the version it was based on'
        using errcode = '22023';
    end if;
    if v_kind = 'create' and v_id is null then
      raise exception 'a new record needs an identifier' using errcode = '22023';
    end if;

    v_count := null;

    -- ---------------------------------------------------------------- participants
    if v_entity = 'participant' and v_kind = 'create' then
      v_participant := jsonb_populate_record(null::public.participants, v_values);
      insert into public.participants (
        id, study_id, role, participant_code, dyad_code, family_code, sex,
        language_exposure, status, registered_on
      ) values (
        v_id, p_study_id, v_participant.role, v_participant.participant_code,
        v_participant.dyad_code, v_participant.family_code, v_participant.sex,
        v_participant.language_exposure, v_participant.status, v_participant.registered_on
      );

    elsif v_entity = 'participant' and v_kind = 'update' then
      v_participant := jsonb_populate_record(null::public.participants, v_values);
      if jsonb_typeof(v_values -> 'archived') is distinct from 'boolean' then
        raise exception 'a participant update states whether the record is archived'
          using errcode = '22023';
      end if;
      update public.participants as p set
        participant_code = v_participant.participant_code,
        family_code = v_participant.family_code,
        sex = v_participant.sex,
        language_exposure = v_participant.language_exposure,
        status = v_participant.status,
        registered_on = v_participant.registered_on,
        -- The archive guard sets the time and actor and requires an administrator
        -- when the archive state changes.
        archived_at = case
          when (v_values ->> 'archived')::boolean then coalesce(p.archived_at, now())
          else null
        end
      where p.id = v_id and p.study_id = p_study_id and p.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- sessions
    elsif v_entity = 'session' and v_kind = 'create' then
      v_session := jsonb_populate_record(null::public.sessions, v_values);
      -- The three expected condition rows are created by the trigger of 0001.
      insert into public.sessions (
        id, study_id, participant_id, sequence_number, status, experiment_date, age_months,
        researcher_member_id, protocol_version, assigned_order, participation,
        completion_reason, interruption_reasons
      ) values (
        v_id, p_study_id, v_session.participant_id, v_session.sequence_number, v_session.status,
        v_session.experiment_date, v_session.age_months, v_session.researcher_member_id,
        v_session.protocol_version, v_session.assigned_order, v_session.participation,
        v_session.completion_reason, v_session.interruption_reasons
      );
      v_created_sessions := v_created_sessions || v_id;

    elsif v_entity = 'session' and v_kind = 'update' then
      v_session := jsonb_populate_record(null::public.sessions, v_values);
      update public.sessions as s set
        status = v_session.status,
        experiment_date = v_session.experiment_date,
        age_months = v_session.age_months,
        researcher_member_id = v_session.researcher_member_id,
        protocol_version = v_session.protocol_version,
        assigned_order = v_session.assigned_order,
        participation = v_session.participation,
        completion_reason = v_session.completion_reason,
        interruption_reasons = v_session.interruption_reasons
      where s.id = v_id and s.study_id = p_study_id and s.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- conditions
    elsif v_entity = 'condition' and v_kind = 'update' then
      v_condition := jsonb_populate_record(null::public.experimental_conditions, v_values);
      update public.experimental_conditions as c set
        story_id = v_condition.story_id,
        printed_language = v_condition.printed_language,
        presentation_order = v_condition.presentation_order,
        participation = v_condition.participation,
        spreads_presented = v_condition.spreads_presented,
        interruption_reason = v_condition.interruption_reason
      where c.id = v_id and c.study_id = p_study_id and c.version = v_version;
      get diagnostics v_count = row_count;

    elsif v_entity = 'condition' and v_kind = 'initialize' then
      -- The observed values of a condition of a session created earlier in this
      -- same change set. The row was created by the database a moment ago, so it
      -- is identified by session and type instead of by a version.
      v_condition := jsonb_populate_record(null::public.experimental_conditions, v_values);
      if v_condition.session_id is null or not (v_condition.session_id = any (v_created_sessions)) then
        raise exception 'conditions can be initialised only for a session created in the same change set'
          using errcode = '22023';
      end if;
      update public.experimental_conditions as c set
        story_id = v_condition.story_id,
        printed_language = v_condition.printed_language,
        presentation_order = v_condition.presentation_order,
        participation = v_condition.participation,
        spreads_presented = v_condition.spreads_presented,
        interruption_reason = v_condition.interruption_reason
      where c.study_id = p_study_id
        and c.session_id = v_condition.session_id
        and c.condition_type = v_condition.condition_type;
      get diagnostics v_count = row_count;
      if v_count <> 1 then
        raise exception 'unknown condition type' using errcode = '22023';
      end if;

    -- ---------------------------------------------------------------- recordings
    elsif v_entity = 'recording' and v_kind = 'create' then
      v_recording := jsonb_populate_record(null::public.recordings, v_values);
      -- 0009: a create without a classification (for example from the Edge
      -- Function pupil-sync-recordings of Phase 10A) is "pending".
      insert into public.recordings (
        id, study_id, session_id, condition_id, pupil_cloud_recording_id, recorded_at,
        duration_seconds, availability, quality_review, mapping_status, aoi_status,
        quality_flags, classification_status, observed_story_id, observed_printed_language
      ) values (
        v_id, p_study_id, v_recording.session_id, v_recording.condition_id,
        v_recording.pupil_cloud_recording_id, v_recording.recorded_at,
        v_recording.duration_seconds, v_recording.availability, v_recording.quality_review,
        v_recording.mapping_status, v_recording.aoi_status, v_recording.quality_flags,
        coalesce(v_recording.classification_status, 'pending'),
        v_recording.observed_story_id, v_recording.observed_printed_language
      );

    elsif v_entity = 'recording' and v_kind = 'update' then
      v_recording := jsonb_populate_record(null::public.recordings, v_values);
      -- 0007: an update states the condition explicitly (NULL = not classified),
      -- so that a payload without the key cannot clear a classification.
      if not (v_values ? 'condition_id') then
        raise exception 'a recording update states its condition' using errcode = '22023';
      end if;
      -- The session and the start time stay as created; the composite foreign
      -- key keeps the condition in the session of the recording.
      update public.recordings as r set
        condition_id = v_recording.condition_id,
        pupil_cloud_recording_id = v_recording.pupil_cloud_recording_id,
        duration_seconds = v_recording.duration_seconds,
        availability = v_recording.availability,
        quality_review = v_recording.quality_review,
        mapping_status = v_recording.mapping_status,
        aoi_status = v_recording.aoi_status,
        quality_flags = v_recording.quality_flags,
        -- 0009: the classification review is written only when the update states
        -- it, all three columns together; an update without it (an earlier
        -- build) keeps them as they are. The check constraint
        -- recordings_classification_consistent keeps them consistent with the
        -- condition.
        classification_status = case when v_values ? 'classification_status'
          then v_recording.classification_status else r.classification_status end,
        observed_story_id = case when v_values ? 'classification_status'
          then v_recording.observed_story_id else r.observed_story_id end,
        observed_printed_language = case when v_values ? 'classification_status'
          then v_recording.observed_printed_language else r.observed_printed_language end
      where r.id = v_id and r.study_id = p_study_id and r.version = v_version;
      get diagnostics v_count = row_count;

    elsif v_entity = 'recording' and v_kind = 'archive' then
      -- Removing a recording reference keeps the row: it is archived, which only
      -- an administrator may do (archive guard).
      update public.recordings as r set archived_at = now()
      where r.id = v_id and r.study_id = p_study_id and r.version = v_version
        and r.archived_at is null;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- questionnaires
    elsif v_entity = 'questionnaire' and v_kind = 'create' then
      v_questionnaire := jsonb_populate_record(null::public.questionnaires, v_values);
      insert into public.questionnaires (
        id, study_id, participant_id, session_id, questionnaire_type, questionnaire_version,
        status, completed_on, vocabulary_score, grammatical_complexity_score, language_use_score
      ) values (
        v_id, p_study_id, v_questionnaire.participant_id, v_questionnaire.session_id,
        v_questionnaire.questionnaire_type, v_questionnaire.questionnaire_version,
        v_questionnaire.status, v_questionnaire.completed_on, v_questionnaire.vocabulary_score,
        v_questionnaire.grammatical_complexity_score, v_questionnaire.language_use_score
      );

    elsif v_entity = 'questionnaire' and v_kind = 'update' then
      v_questionnaire := jsonb_populate_record(null::public.questionnaires, v_values);
      update public.questionnaires as q set
        questionnaire_version = v_questionnaire.questionnaire_version,
        status = v_questionnaire.status,
        completed_on = v_questionnaire.completed_on,
        vocabulary_score = v_questionnaire.vocabulary_score,
        grammatical_complexity_score = v_questionnaire.grammatical_complexity_score,
        language_use_score = v_questionnaire.language_use_score
      where q.id = v_id and q.study_id = p_study_id and q.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- tasks
    elsif v_entity = 'task' and v_kind = 'create' then
      v_task := jsonb_populate_record(null::public.tasks, v_values);
      insert into public.tasks (
        id, study_id, title, category, status, due_on, assignee_member_id, participant_id,
        recording_id
      ) values (
        v_id, p_study_id, v_task.title, v_task.category, v_task.status, v_task.due_on,
        v_task.assignee_member_id, v_task.participant_id, v_task.recording_id
      );

    elsif v_entity = 'task' and v_kind = 'update' then
      v_task := jsonb_populate_record(null::public.tasks, v_values);
      update public.tasks as t set
        title = v_task.title,
        category = v_task.category,
        status = v_task.status,
        due_on = v_task.due_on,
        assignee_member_id = v_task.assignee_member_id,
        participant_id = v_task.participant_id,
        recording_id = v_task.recording_id
      where t.id = v_id and t.study_id = p_study_id and t.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- page-turn codings (0008)
    elsif v_entity = 'page_turn_coding' and v_kind = 'create' then
      v_coding := jsonb_populate_record(null::public.page_turn_codings, v_values);
      -- 0010: start_captured and assistance (coding version 2). reviewed_at is
      -- set by the review guard, never by the request.
      insert into public.page_turn_codings (
        id, study_id, condition_id, recording_id, direction, presented_open_at_middle,
        first_turn_time_ms, coder_member_id, coding_version, coded_on, start_captured,
        assistance
      ) values (
        v_id, p_study_id, v_coding.condition_id, v_coding.recording_id, v_coding.direction,
        v_coding.presented_open_at_middle, v_coding.first_turn_time_ms, v_coding.coder_member_id,
        v_coding.coding_version, v_coding.coded_on, v_coding.start_captured, v_coding.assistance
      );

    elsif v_entity = 'page_turn_coding' and v_kind = 'update' then
      v_coding := jsonb_populate_record(null::public.page_turn_codings, v_values);
      if jsonb_typeof(v_values -> 'archived') is distinct from 'boolean' then
        raise exception 'a page-turn coding update states whether the record is archived'
          using errcode = '22023';
      end if;
      -- The condition and the coding version stay as created (protect trigger).
      update public.page_turn_codings as k set
        recording_id = v_coding.recording_id,
        direction = v_coding.direction,
        presented_open_at_middle = v_coding.presented_open_at_middle,
        first_turn_time_ms = v_coding.first_turn_time_ms,
        coder_member_id = v_coding.coder_member_id,
        coded_on = v_coding.coded_on,
        -- 0010: written only when the update states them (an earlier build keeps
        -- them); the check constraint requires them from coding version 2.
        start_captured = case when v_values ? 'start_captured'
          then v_coding.start_captured else k.start_captured end,
        assistance = case when v_values ? 'assistance'
          then v_coding.assistance else k.assistance end,
        -- The archive guard sets the time and actor and requires an administrator
        -- when the archive state changes.
        archived_at = case
          when (v_values ->> 'archived')::boolean then coalesce(k.archived_at, now())
          else null
        end
      where k.id = v_id and k.study_id = p_study_id and k.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- H3 decisions (0010)
    elsif v_entity = 'h3_decision' and v_kind = 'create' then
      v_decision := jsonb_populate_record(null::public.h3_decisions, v_values);
      -- decided_at is set by the guard; decided_by_member_id must be the caller.
      insert into public.h3_decisions (
        id, study_id, participant_id, outcome, coding_id, reason, decided_by_member_id
      ) values (
        v_id, p_study_id, v_decision.participant_id, v_decision.outcome, v_decision.coding_id,
        v_decision.reason, v_decision.decided_by_member_id
      );

    elsif v_entity = 'h3_decision' and v_kind = 'update' then
      v_decision := jsonb_populate_record(null::public.h3_decisions, v_values);
      if jsonb_typeof(v_values -> 'archived') is distinct from 'boolean' then
        raise exception 'an H3 decision update states whether the record is archived'
          using errcode = '22023';
      end if;
      -- The child stays as created (protect trigger). A correction is a new
      -- decision of the caller, at the time of the save.
      update public.h3_decisions as d set
        outcome = v_decision.outcome,
        coding_id = v_decision.coding_id,
        reason = v_decision.reason,
        decided_by_member_id = v_decision.decided_by_member_id,
        archived_at = case
          when (v_values ->> 'archived')::boolean then coalesce(d.archived_at, now())
          else null
        end
      where d.id = v_id and d.study_id = p_study_id and d.version = v_version;
      get diagnostics v_count = row_count;

    else
      raise exception 'unknown operation' using errcode = '22023';
    end if;

    -- An update or archive that changed no row: either someone else saved the
    -- record first (version conflict), or the record is not in this study.
    if v_kind in ('update', 'archive') and v_count = 0 then
      v_exists := case v_entity
        when 'participant' then exists (
          select 1 from public.participants as x where x.id = v_id and x.study_id = p_study_id)
        when 'session' then exists (
          select 1 from public.sessions as x where x.id = v_id and x.study_id = p_study_id)
        when 'condition' then exists (
          select 1 from public.experimental_conditions as x where x.id = v_id and x.study_id = p_study_id)
        when 'recording' then exists (
          select 1 from public.recordings as x where x.id = v_id and x.study_id = p_study_id)
        when 'questionnaire' then exists (
          select 1 from public.questionnaires as x where x.id = v_id and x.study_id = p_study_id)
        when 'task' then exists (
          select 1 from public.tasks as x where x.id = v_id and x.study_id = p_study_id)
        when 'page_turn_coding' then exists (
          select 1 from public.page_turn_codings as x where x.id = v_id and x.study_id = p_study_id)
        when 'h3_decision' then exists (
          select 1 from public.h3_decisions as x where x.id = v_id and x.study_id = p_study_id)
        else false
      end;
      if v_exists then
        raise exception 'version conflict: the record was changed by someone else'
          using errcode = 'RLC01', detail = v_entity || ':' || v_id::text;
      end if;
      raise exception 'record not found in this study'
        using errcode = 'RLN01', detail = v_entity || ':' || v_id::text;
    end if;
  end loop;
end;
$$;

comment on function public.save_study_changes(uuid, jsonb) is
  'Applies the rows of one user action in one transaction, under the caller''s own rights (RLS). Create, update and archive only; versioned updates. 0007: recorded_at on create, condition_id on update. 0008: page-turn codings. 0009: classification review of recordings. 0010: page-turn observations (coding version 2) and H3 decisions.';

-- CREATE OR REPLACE keeps the existing privileges; they are stated again so
-- that this file is correct on its own.
revoke all on function public.save_study_changes(uuid, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.save_study_changes(uuid, jsonb) to authenticated;

notify pgrst, 'reload schema';

-- ############################################################################
-- ## 0011_stimulus_library_and_spread_timeline.sql
-- ############################################################################

-- =============================================================================
-- Reading Lab – migration 0011: stimulus library and spread timeline (Phase 12)
-- =============================================================================
-- Requires migrations 0001–0010. Adds three tables (public.stimulus_editions,
-- public.reference_images, public.spread_segments) with their policies,
-- grants, triggers and audit, two trigger functions, and redefines the
-- transactional save function. No existing table or row is changed, so no
-- preflight query is needed.
--
-- Why (Phase 12, docs/research-analysis-specification.md, sections 3 and 5)
--   A recording is linked to the printed book the child saw through a
--   versioned reference image of each page or spread. Four variables stay
--   separate: the story (stories), the printed language, the edition
--   (stimulus_editions.edition_code) and the position of the image in the
--   sequence the child meets the images (reference_images.sequence_position).
--   The cover and the title page are image kinds of their own and are not
--   counted among the spreads. A printed page label is kept for display only
--   and never orders anything; no layout is assumed to be shared between
--   languages: each language and edition has its own sequence.
--
--   reference_images holds metadata and the SHA-256 of the PNG file only –
--   never the image, its file name or its path. A row never changes: a changed
--   image is a new revision of the same position, and the segments marked on
--   the earlier revision keep it. Nothing moves to a new revision on its own.
--
--   spread_segments holds the start and end of a stable display of one
--   reference image in the scene video of one recording, in milliseconds from
--   the start of the video (timebase scene_video_ms: player time, not an
--   eye-tracker timestamp, not frame-accurate). A second visit to the same
--   spread is another segment; a gap between segments (a page turn) is the
--   absence of a segment. Joining segments to gaze data requires a verified
--   mapping between this timebase and the eye tracker's, which does not exist
--   yet; no such join is built. The reviewer is the caller and the review time
--   is set by the database.
--
-- Errors: 42501 for a segment on behalf of another member or a change of an
-- existing reference image; 23514 for a revision that is not the next one of
-- its position, a revision of another image kind, or a new revision or segment
-- on an archived edition; 23505 for a second edition with the same story,
-- language and code; otherwise as 0004.
-- =============================================================================


-- ---------------------------------------------------------------- editions

create table public.stimulus_editions (
  id uuid primary key default gen_random_uuid(),
  study_id uuid not null references public.studies (id),
  -- NULL only for the fictional-script book, as in experimental_conditions.
  story_id uuid,
  printed_language text not null,
  edition_code text not null,
  archived_at timestamptz,
  archived_by uuid references public.profiles (id),
  created_at timestamptz not null default now(),
  created_by uuid references public.profiles (id),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles (id),
  version integer not null default 1,
  constraint stimulus_editions_story_fkey
    foreign key (study_id, story_id)
    references public.stories (study_id, id),
  constraint stimulus_editions_printed_language_valid
    check (printed_language in ('fictional_script', 'hebrew', 'english')),
  constraint stimulus_editions_story_required
    check (story_id is not null or printed_language = 'fictional_script'),
  constraint stimulus_editions_edition_code_valid
    check (edition_code ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$'),
  constraint stimulus_editions_version_positive check (version >= 1),
  constraint stimulus_editions_study_id_id_key unique (study_id, id)
);

comment on table public.stimulus_editions is
  'One printed edition of a book in one printed language: story, language and edition code, kept separate. No image, file name or free text.';

alter table public.stimulus_editions enable row level security;

-- One edition code per story and printed language (archived editions included,
-- so that a code always names the same edition).
create unique index stimulus_editions_code_unique
  on public.stimulus_editions (study_id, story_id, printed_language, lower(edition_code))
  nulls not distinct;

create trigger stimulus_editions_10_protect before update on public.stimulus_editions
  for each row execute function private.protect_columns(
    'id', 'study_id', 'story_id', 'printed_language', 'edition_code');
create trigger stimulus_editions_30_guard_archive before insert or update on public.stimulus_editions
  for each row execute function private.guard_archive();
create trigger stimulus_editions_90_stamp before insert or update on public.stimulus_editions
  for each row execute function private.stamp_row();
create trigger stimulus_editions_audit after insert or update or delete on public.stimulus_editions
  for each row execute function private.write_audit();

create policy stimulus_editions_select_member on public.stimulus_editions
  for select to authenticated
  using (study_id = any ((select private.readable_study_ids())::uuid[]));

create policy stimulus_editions_insert_writer on public.stimulus_editions
  for insert to authenticated
  with check (study_id = any ((select private.writable_study_ids())::uuid[]));

create policy stimulus_editions_update_writer on public.stimulus_editions
  for update to authenticated
  using (study_id = any ((select private.writable_study_ids())::uuid[]))
  with check (study_id = any ((select private.writable_study_ids())::uuid[]));

revoke all on table public.stimulus_editions from public, anon, authenticated, service_role;
grant select, insert, update on table public.stimulus_editions to authenticated;
grant select, insert, update on table public.stimulus_editions to service_role;

-- ---------------------------------------------------------------- reference images

create table public.reference_images (
  id uuid primary key default gen_random_uuid(),
  study_id uuid not null references public.studies (id),
  edition_id uuid not null,
  -- The position in the sequence the child meets the images ("order" in the
  -- index file). Not a printed page number.
  sequence_position integer not null,
  image_kind text not null,
  revision integer not null,
  content_sha256 text not null,
  width_px integer not null,
  height_px integer not null,
  byte_size integer not null,
  -- Shown only; never orders anything.
  page_label text,
  created_at timestamptz not null default now(),
  created_by uuid references public.profiles (id),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles (id),
  version integer not null default 1,
  constraint reference_images_edition_fkey
    foreign key (study_id, edition_id)
    references public.stimulus_editions (study_id, id),
  constraint reference_images_sequence_valid check (sequence_position between 1 and 999),
  constraint reference_images_kind_valid check (image_kind in ('cover', 'title', 'spread')),
  constraint reference_images_revision_positive check (revision >= 1),
  constraint reference_images_sha256_valid check (content_sha256 ~ '^[0-9a-f]{64}$'),
  constraint reference_images_size_valid check (
    width_px between 1 and 16384
    and height_px between 1 and 16384
    and width_px::bigint * height_px <= 60000000
    and byte_size between 1 and 52428800
  ),
  constraint reference_images_page_label_valid check (
    page_label is null
    or (char_length(page_label) between 1 and 24
        and page_label = btrim(page_label)
        and page_label !~ '[[:cntrl:]]')
  ),
  constraint reference_images_version_positive check (version >= 1),
  constraint reference_images_revision_unique unique (study_id, edition_id, sequence_position, revision),
  constraint reference_images_study_id_id_key unique (study_id, id)
);

comment on table public.reference_images is
  'Revisions of the reference images of an edition: position, kind, revision, SHA-256, size and printed label. Never the image, its file name or path. A row never changes.';

alter table public.reference_images enable row level security;

-- A new revision is the next one of its position, keeps the image kind of the
-- position, and is added only to an active edition. Runs with the rights of
-- the caller: it reads only rows the caller may read.
create function private.guard_reference_image()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_latest integer;
begin
  if tg_op = 'UPDATE' then
    raise exception 'a reference image does not change; a changed image is a new revision'
      using errcode = '42501';
  end if;

  if exists (
    select 1 from public.stimulus_editions as e
    where e.study_id = new.study_id and e.id = new.edition_id and e.archived_at is not null
  ) then
    raise exception 'an archived edition receives no new image' using errcode = '23514';
  end if;

  if exists (
    select 1 from public.reference_images as r
    where r.study_id = new.study_id
      and r.edition_id = new.edition_id
      and r.sequence_position = new.sequence_position
      and r.image_kind <> new.image_kind
  ) then
    raise exception 'all revisions of a position have the same image kind' using errcode = '23514';
  end if;

  select max(r.revision) into v_latest
  from public.reference_images as r
  where r.study_id = new.study_id
    and r.edition_id = new.edition_id
    and r.sequence_position = new.sequence_position;
  if new.revision <> coalesce(v_latest, 0) + 1 then
    raise exception 'a new revision follows the latest revision of its position' using errcode = '23514';
  end if;
  return new;
end;
$$;

create index reference_images_edition_idx
  on public.reference_images (study_id, edition_id, sequence_position);

create trigger reference_images_20_guard before insert or update on public.reference_images
  for each row execute function private.guard_reference_image();
create trigger reference_images_90_stamp before insert or update on public.reference_images
  for each row execute function private.stamp_row();
create trigger reference_images_audit after insert or update or delete on public.reference_images
  for each row execute function private.write_audit();

create policy reference_images_select_member on public.reference_images
  for select to authenticated
  using (study_id = any ((select private.readable_study_ids())::uuid[]));

create policy reference_images_insert_writer on public.reference_images
  for insert to authenticated
  with check (study_id = any ((select private.writable_study_ids())::uuid[]));

-- No UPDATE privilege and no UPDATE policy: a revision is never changed.
revoke all on table public.reference_images from public, anon, authenticated, service_role;
grant select, insert on table public.reference_images to authenticated;
grant select, insert on table public.reference_images to service_role;

revoke all on function private.guard_reference_image() from public, anon, authenticated;

-- ---------------------------------------------------------------- spread segments

create table public.spread_segments (
  id uuid primary key default gen_random_uuid(),
  study_id uuid not null references public.studies (id),
  recording_id uuid not null,
  reference_image_id uuid not null,
  -- Milliseconds from the start of the recording's scene video (player time).
  start_ms integer not null,
  end_ms integer not null,
  timebase text not null default 'scene_video_ms',
  reviewer_member_id uuid not null,
  reviewed_at timestamptz not null default now(),
  archived_at timestamptz,
  archived_by uuid references public.profiles (id),
  created_at timestamptz not null default now(),
  created_by uuid references public.profiles (id),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles (id),
  version integer not null default 1,
  constraint spread_segments_recording_fkey
    foreign key (study_id, recording_id)
    references public.recordings (study_id, id),
  constraint spread_segments_reference_image_fkey
    foreign key (study_id, reference_image_id)
    references public.reference_images (study_id, id),
  constraint spread_segments_reviewer_fkey
    foreign key (study_id, reviewer_member_id)
    references public.study_members (study_id, id),
  constraint spread_segments_start_valid check (start_ms >= 0),
  constraint spread_segments_end_after_start check (end_ms > start_ms),
  constraint spread_segments_end_valid check (end_ms <= 86400000),
  constraint spread_segments_timebase_valid check (timebase = 'scene_video_ms'),
  constraint spread_segments_version_positive check (version >= 1),
  constraint spread_segments_study_id_id_key unique (study_id, id)
);

comment on table public.spread_segments is
  'Stable display of one reference image revision in the scene video of one recording: start and end in video milliseconds, reviewer and review time. Not joined to gaze data.';

alter table public.spread_segments enable row level security;

create index spread_segments_recording_idx
  on public.spread_segments (study_id, recording_id);
create index spread_segments_reference_image_idx
  on public.spread_segments (study_id, reference_image_id);
create index spread_segments_reviewer_idx
  on public.spread_segments (study_id, reviewer_member_id);

-- The review time and the reviewer come from the database and the signed-in
-- member, never from the request. A segment is marked on an image of an active
-- edition. Archiving alone is not a review.
create function private.guard_spread_segment()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_is_api_request boolean := current_user in ('authenticated', 'anon');
  v_changed boolean;
begin
  if tg_op = 'INSERT' then
    v_changed := true;
  else
    v_changed := (new.reference_image_id, new.start_ms, new.end_ms, new.reviewer_member_id)
      is distinct from (old.reference_image_id, old.start_ms, old.end_ms, old.reviewer_member_id);
  end if;

  if not v_changed then
    new.reviewed_at := old.reviewed_at;
    return new;
  end if;
  new.reviewed_at := now();

  if exists (
    select 1
    from public.reference_images as r
    join public.stimulus_editions as e
      on e.study_id = r.study_id and e.id = r.edition_id
    where r.study_id = new.study_id
      and r.id = new.reference_image_id
      and e.archived_at is not null
  ) then
    raise exception 'a segment is marked on an image of an active edition' using errcode = '23514';
  end if;

  if v_is_api_request and not exists (
    select 1 from public.study_members as m
    where m.study_id = new.study_id
      and m.id = new.reviewer_member_id
      and m.user_id = (select auth.uid())
      and m.status = 'active'
  ) then
    raise exception 'a segment is recorded by the signed-in member' using errcode = '42501';
  end if;
  return new;
end;
$$;

create trigger spread_segments_10_protect before update on public.spread_segments
  for each row execute function private.protect_columns('id', 'study_id', 'recording_id', 'timebase');
create trigger spread_segments_20_guard before insert or update on public.spread_segments
  for each row execute function private.guard_spread_segment();
create trigger spread_segments_30_guard_archive before insert or update on public.spread_segments
  for each row execute function private.guard_archive();
create trigger spread_segments_90_stamp before insert or update on public.spread_segments
  for each row execute function private.stamp_row();
create trigger spread_segments_audit after insert or update or delete on public.spread_segments
  for each row execute function private.write_audit();

create policy spread_segments_select_member on public.spread_segments
  for select to authenticated
  using (study_id = any ((select private.readable_study_ids())::uuid[]));

create policy spread_segments_insert_writer on public.spread_segments
  for insert to authenticated
  with check (study_id = any ((select private.writable_study_ids())::uuid[]));

create policy spread_segments_update_writer on public.spread_segments
  for update to authenticated
  using (study_id = any ((select private.writable_study_ids())::uuid[]))
  with check (study_id = any ((select private.writable_study_ids())::uuid[]));

revoke all on table public.spread_segments from public, anon, authenticated, service_role;
grant select, insert, update on table public.spread_segments to authenticated;
grant select, insert, update on table public.spread_segments to service_role;

revoke all on function private.guard_spread_segment() from public, anon, authenticated;

-- ---------------------------------------------------------------- save function

create or replace function public.save_study_changes(p_study_id uuid, p_operations jsonb)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  c_max_operations constant integer := 2000;
  v_op jsonb;
  v_entity text;
  v_kind text;
  v_id uuid;
  v_version integer;
  v_values jsonb;
  v_count integer;
  v_exists boolean;
  v_created_sessions uuid[] := '{}';
  v_participant public.participants;
  v_session public.sessions;
  v_condition public.experimental_conditions;
  v_recording public.recordings;
  v_questionnaire public.questionnaires;
  v_task public.tasks;
  v_coding public.page_turn_codings;
  v_decision public.h3_decisions;
  v_edition public.stimulus_editions;
  v_image public.reference_images;
  v_segment public.spread_segments;
begin
  if p_study_id is null or p_operations is null or jsonb_typeof(p_operations) <> 'array' then
    raise exception 'malformed change set' using errcode = '22023';
  end if;
  if jsonb_array_length(p_operations) = 0 or jsonb_array_length(p_operations) > c_max_operations then
    raise exception 'a change set holds between 1 and % operations', c_max_operations
      using errcode = '22023';
  end if;

  -- The role comes from the membership in the database, never from the request.
  if not (p_study_id = any ((select private.writable_study_ids())::uuid[])) then
    raise exception 'no write access to this study' using errcode = '42501';
  end if;

  for v_op in select o.value from jsonb_array_elements(p_operations) as o loop
    if jsonb_typeof(v_op) <> 'object' then
      raise exception 'malformed operation' using errcode = '22023';
    end if;
    v_entity := v_op ->> 'entity';
    v_kind := v_op ->> 'kind';
    v_id := (v_op ->> 'id')::uuid;
    v_version := (v_op ->> 'version')::integer;
    v_values := coalesce(v_op -> 'values', '{}'::jsonb);
    if jsonb_typeof(v_values) <> 'object' then
      raise exception 'malformed operation values' using errcode = '22023';
    end if;
    if v_kind in ('update', 'archive') and (v_id is null or v_version is null) then
      raise exception 'an update names the record and the version it was based on'
        using errcode = '22023';
    end if;
    if v_kind = 'create' and v_id is null then
      raise exception 'a new record needs an identifier' using errcode = '22023';
    end if;

    v_count := null;

    -- ---------------------------------------------------------------- participants
    if v_entity = 'participant' and v_kind = 'create' then
      v_participant := jsonb_populate_record(null::public.participants, v_values);
      insert into public.participants (
        id, study_id, role, participant_code, dyad_code, family_code, sex,
        language_exposure, status, registered_on
      ) values (
        v_id, p_study_id, v_participant.role, v_participant.participant_code,
        v_participant.dyad_code, v_participant.family_code, v_participant.sex,
        v_participant.language_exposure, v_participant.status, v_participant.registered_on
      );

    elsif v_entity = 'participant' and v_kind = 'update' then
      v_participant := jsonb_populate_record(null::public.participants, v_values);
      if jsonb_typeof(v_values -> 'archived') is distinct from 'boolean' then
        raise exception 'a participant update states whether the record is archived'
          using errcode = '22023';
      end if;
      update public.participants as p set
        participant_code = v_participant.participant_code,
        family_code = v_participant.family_code,
        sex = v_participant.sex,
        language_exposure = v_participant.language_exposure,
        status = v_participant.status,
        registered_on = v_participant.registered_on,
        -- The archive guard sets the time and actor and requires an administrator
        -- when the archive state changes.
        archived_at = case
          when (v_values ->> 'archived')::boolean then coalesce(p.archived_at, now())
          else null
        end
      where p.id = v_id and p.study_id = p_study_id and p.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- sessions
    elsif v_entity = 'session' and v_kind = 'create' then
      v_session := jsonb_populate_record(null::public.sessions, v_values);
      -- The three expected condition rows are created by the trigger of 0001.
      insert into public.sessions (
        id, study_id, participant_id, sequence_number, status, experiment_date, age_months,
        researcher_member_id, protocol_version, assigned_order, participation,
        completion_reason, interruption_reasons
      ) values (
        v_id, p_study_id, v_session.participant_id, v_session.sequence_number, v_session.status,
        v_session.experiment_date, v_session.age_months, v_session.researcher_member_id,
        v_session.protocol_version, v_session.assigned_order, v_session.participation,
        v_session.completion_reason, v_session.interruption_reasons
      );
      v_created_sessions := v_created_sessions || v_id;

    elsif v_entity = 'session' and v_kind = 'update' then
      v_session := jsonb_populate_record(null::public.sessions, v_values);
      update public.sessions as s set
        status = v_session.status,
        experiment_date = v_session.experiment_date,
        age_months = v_session.age_months,
        researcher_member_id = v_session.researcher_member_id,
        protocol_version = v_session.protocol_version,
        assigned_order = v_session.assigned_order,
        participation = v_session.participation,
        completion_reason = v_session.completion_reason,
        interruption_reasons = v_session.interruption_reasons
      where s.id = v_id and s.study_id = p_study_id and s.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- conditions
    elsif v_entity = 'condition' and v_kind = 'update' then
      v_condition := jsonb_populate_record(null::public.experimental_conditions, v_values);
      update public.experimental_conditions as c set
        story_id = v_condition.story_id,
        printed_language = v_condition.printed_language,
        presentation_order = v_condition.presentation_order,
        participation = v_condition.participation,
        spreads_presented = v_condition.spreads_presented,
        interruption_reason = v_condition.interruption_reason
      where c.id = v_id and c.study_id = p_study_id and c.version = v_version;
      get diagnostics v_count = row_count;

    elsif v_entity = 'condition' and v_kind = 'initialize' then
      -- The observed values of a condition of a session created earlier in this
      -- same change set. The row was created by the database a moment ago, so it
      -- is identified by session and type instead of by a version.
      v_condition := jsonb_populate_record(null::public.experimental_conditions, v_values);
      if v_condition.session_id is null or not (v_condition.session_id = any (v_created_sessions)) then
        raise exception 'conditions can be initialised only for a session created in the same change set'
          using errcode = '22023';
      end if;
      update public.experimental_conditions as c set
        story_id = v_condition.story_id,
        printed_language = v_condition.printed_language,
        presentation_order = v_condition.presentation_order,
        participation = v_condition.participation,
        spreads_presented = v_condition.spreads_presented,
        interruption_reason = v_condition.interruption_reason
      where c.study_id = p_study_id
        and c.session_id = v_condition.session_id
        and c.condition_type = v_condition.condition_type;
      get diagnostics v_count = row_count;
      if v_count <> 1 then
        raise exception 'unknown condition type' using errcode = '22023';
      end if;

    -- ---------------------------------------------------------------- recordings
    elsif v_entity = 'recording' and v_kind = 'create' then
      v_recording := jsonb_populate_record(null::public.recordings, v_values);
      -- 0009: a create without a classification (for example from the Edge
      -- Function pupil-sync-recordings of Phase 10A) is "pending".
      insert into public.recordings (
        id, study_id, session_id, condition_id, pupil_cloud_recording_id, recorded_at,
        duration_seconds, availability, quality_review, mapping_status, aoi_status,
        quality_flags, classification_status, observed_story_id, observed_printed_language
      ) values (
        v_id, p_study_id, v_recording.session_id, v_recording.condition_id,
        v_recording.pupil_cloud_recording_id, v_recording.recorded_at,
        v_recording.duration_seconds, v_recording.availability, v_recording.quality_review,
        v_recording.mapping_status, v_recording.aoi_status, v_recording.quality_flags,
        coalesce(v_recording.classification_status, 'pending'),
        v_recording.observed_story_id, v_recording.observed_printed_language
      );

    elsif v_entity = 'recording' and v_kind = 'update' then
      v_recording := jsonb_populate_record(null::public.recordings, v_values);
      -- 0007: an update states the condition explicitly (NULL = not classified),
      -- so that a payload without the key cannot clear a classification.
      if not (v_values ? 'condition_id') then
        raise exception 'a recording update states its condition' using errcode = '22023';
      end if;
      -- The session and the start time stay as created; the composite foreign
      -- key keeps the condition in the session of the recording.
      update public.recordings as r set
        condition_id = v_recording.condition_id,
        pupil_cloud_recording_id = v_recording.pupil_cloud_recording_id,
        duration_seconds = v_recording.duration_seconds,
        availability = v_recording.availability,
        quality_review = v_recording.quality_review,
        mapping_status = v_recording.mapping_status,
        aoi_status = v_recording.aoi_status,
        quality_flags = v_recording.quality_flags,
        -- 0009: the classification review is written only when the update states
        -- it, all three columns together; an update without it (an earlier
        -- build) keeps them as they are. The check constraint
        -- recordings_classification_consistent keeps them consistent with the
        -- condition.
        classification_status = case when v_values ? 'classification_status'
          then v_recording.classification_status else r.classification_status end,
        observed_story_id = case when v_values ? 'classification_status'
          then v_recording.observed_story_id else r.observed_story_id end,
        observed_printed_language = case when v_values ? 'classification_status'
          then v_recording.observed_printed_language else r.observed_printed_language end
      where r.id = v_id and r.study_id = p_study_id and r.version = v_version;
      get diagnostics v_count = row_count;

    elsif v_entity = 'recording' and v_kind = 'archive' then
      -- Removing a recording reference keeps the row: it is archived, which only
      -- an administrator may do (archive guard).
      update public.recordings as r set archived_at = now()
      where r.id = v_id and r.study_id = p_study_id and r.version = v_version
        and r.archived_at is null;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- questionnaires
    elsif v_entity = 'questionnaire' and v_kind = 'create' then
      v_questionnaire := jsonb_populate_record(null::public.questionnaires, v_values);
      insert into public.questionnaires (
        id, study_id, participant_id, session_id, questionnaire_type, questionnaire_version,
        status, completed_on, vocabulary_score, grammatical_complexity_score, language_use_score
      ) values (
        v_id, p_study_id, v_questionnaire.participant_id, v_questionnaire.session_id,
        v_questionnaire.questionnaire_type, v_questionnaire.questionnaire_version,
        v_questionnaire.status, v_questionnaire.completed_on, v_questionnaire.vocabulary_score,
        v_questionnaire.grammatical_complexity_score, v_questionnaire.language_use_score
      );

    elsif v_entity = 'questionnaire' and v_kind = 'update' then
      v_questionnaire := jsonb_populate_record(null::public.questionnaires, v_values);
      update public.questionnaires as q set
        questionnaire_version = v_questionnaire.questionnaire_version,
        status = v_questionnaire.status,
        completed_on = v_questionnaire.completed_on,
        vocabulary_score = v_questionnaire.vocabulary_score,
        grammatical_complexity_score = v_questionnaire.grammatical_complexity_score,
        language_use_score = v_questionnaire.language_use_score
      where q.id = v_id and q.study_id = p_study_id and q.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- tasks
    elsif v_entity = 'task' and v_kind = 'create' then
      v_task := jsonb_populate_record(null::public.tasks, v_values);
      insert into public.tasks (
        id, study_id, title, category, status, due_on, assignee_member_id, participant_id,
        recording_id
      ) values (
        v_id, p_study_id, v_task.title, v_task.category, v_task.status, v_task.due_on,
        v_task.assignee_member_id, v_task.participant_id, v_task.recording_id
      );

    elsif v_entity = 'task' and v_kind = 'update' then
      v_task := jsonb_populate_record(null::public.tasks, v_values);
      update public.tasks as t set
        title = v_task.title,
        category = v_task.category,
        status = v_task.status,
        due_on = v_task.due_on,
        assignee_member_id = v_task.assignee_member_id,
        participant_id = v_task.participant_id,
        recording_id = v_task.recording_id
      where t.id = v_id and t.study_id = p_study_id and t.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- page-turn codings (0008)
    elsif v_entity = 'page_turn_coding' and v_kind = 'create' then
      v_coding := jsonb_populate_record(null::public.page_turn_codings, v_values);
      -- 0010: start_captured and assistance (coding version 2). reviewed_at is
      -- set by the review guard, never by the request.
      insert into public.page_turn_codings (
        id, study_id, condition_id, recording_id, direction, presented_open_at_middle,
        first_turn_time_ms, coder_member_id, coding_version, coded_on, start_captured,
        assistance
      ) values (
        v_id, p_study_id, v_coding.condition_id, v_coding.recording_id, v_coding.direction,
        v_coding.presented_open_at_middle, v_coding.first_turn_time_ms, v_coding.coder_member_id,
        v_coding.coding_version, v_coding.coded_on, v_coding.start_captured, v_coding.assistance
      );

    elsif v_entity = 'page_turn_coding' and v_kind = 'update' then
      v_coding := jsonb_populate_record(null::public.page_turn_codings, v_values);
      if jsonb_typeof(v_values -> 'archived') is distinct from 'boolean' then
        raise exception 'a page-turn coding update states whether the record is archived'
          using errcode = '22023';
      end if;
      -- The condition and the coding version stay as created (protect trigger).
      update public.page_turn_codings as k set
        recording_id = v_coding.recording_id,
        direction = v_coding.direction,
        presented_open_at_middle = v_coding.presented_open_at_middle,
        first_turn_time_ms = v_coding.first_turn_time_ms,
        coder_member_id = v_coding.coder_member_id,
        coded_on = v_coding.coded_on,
        -- 0010: written only when the update states them (an earlier build keeps
        -- them); the check constraint requires them from coding version 2.
        start_captured = case when v_values ? 'start_captured'
          then v_coding.start_captured else k.start_captured end,
        assistance = case when v_values ? 'assistance'
          then v_coding.assistance else k.assistance end,
        -- The archive guard sets the time and actor and requires an administrator
        -- when the archive state changes.
        archived_at = case
          when (v_values ->> 'archived')::boolean then coalesce(k.archived_at, now())
          else null
        end
      where k.id = v_id and k.study_id = p_study_id and k.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- H3 decisions (0010)
    elsif v_entity = 'h3_decision' and v_kind = 'create' then
      v_decision := jsonb_populate_record(null::public.h3_decisions, v_values);
      -- decided_at is set by the guard; decided_by_member_id must be the caller.
      insert into public.h3_decisions (
        id, study_id, participant_id, outcome, coding_id, reason, decided_by_member_id
      ) values (
        v_id, p_study_id, v_decision.participant_id, v_decision.outcome, v_decision.coding_id,
        v_decision.reason, v_decision.decided_by_member_id
      );

    elsif v_entity = 'h3_decision' and v_kind = 'update' then
      v_decision := jsonb_populate_record(null::public.h3_decisions, v_values);
      if jsonb_typeof(v_values -> 'archived') is distinct from 'boolean' then
        raise exception 'an H3 decision update states whether the record is archived'
          using errcode = '22023';
      end if;
      -- The child stays as created (protect trigger). A correction is a new
      -- decision of the caller, at the time of the save.
      update public.h3_decisions as d set
        outcome = v_decision.outcome,
        coding_id = v_decision.coding_id,
        reason = v_decision.reason,
        decided_by_member_id = v_decision.decided_by_member_id,
        archived_at = case
          when (v_values ->> 'archived')::boolean then coalesce(d.archived_at, now())
          else null
        end
      where d.id = v_id and d.study_id = p_study_id and d.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- stimulus editions (0011)
    elsif v_entity = 'stimulus_edition' and v_kind = 'create' then
      v_edition := jsonb_populate_record(null::public.stimulus_editions, v_values);
      insert into public.stimulus_editions (
        id, study_id, story_id, printed_language, edition_code
      ) values (
        v_id, p_study_id, v_edition.story_id, v_edition.printed_language, v_edition.edition_code
      );

    elsif v_entity = 'stimulus_edition' and v_kind = 'update' then
      if jsonb_typeof(v_values -> 'archived') is distinct from 'boolean' then
        raise exception 'an edition update states whether the record is archived'
          using errcode = '22023';
      end if;
      -- The story, language and code stay as created (protect trigger); only the
      -- archive state changes, which the archive guard allows administrators only.
      update public.stimulus_editions as e set
        archived_at = case
          when (v_values ->> 'archived')::boolean then coalesce(e.archived_at, now())
          else null
        end
      where e.id = v_id and e.study_id = p_study_id and e.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- reference images (0011)
    elsif v_entity = 'reference_image' and v_kind = 'create' then
      -- A revision is created only; there is no update branch. Metadata and the
      -- SHA-256 only: no image, file name or path is ever sent.
      v_image := jsonb_populate_record(null::public.reference_images, v_values);
      insert into public.reference_images (
        id, study_id, edition_id, sequence_position, image_kind, revision, content_sha256,
        width_px, height_px, byte_size, page_label
      ) values (
        v_id, p_study_id, v_image.edition_id, v_image.sequence_position, v_image.image_kind,
        v_image.revision, v_image.content_sha256, v_image.width_px, v_image.height_px,
        v_image.byte_size, v_image.page_label
      );

    -- ---------------------------------------------------------------- spread segments (0011)
    elsif v_entity = 'spread_segment' and v_kind = 'create' then
      v_segment := jsonb_populate_record(null::public.spread_segments, v_values);
      -- reviewed_at is set by the guard; reviewer_member_id must be the caller.
      -- The timebase is fixed (scene_video_ms) and not taken from the request.
      insert into public.spread_segments (
        id, study_id, recording_id, reference_image_id, start_ms, end_ms, reviewer_member_id
      ) values (
        v_id, p_study_id, v_segment.recording_id, v_segment.reference_image_id,
        v_segment.start_ms, v_segment.end_ms, v_segment.reviewer_member_id
      );

    elsif v_entity = 'spread_segment' and v_kind = 'update' then
      v_segment := jsonb_populate_record(null::public.spread_segments, v_values);
      if jsonb_typeof(v_values -> 'archived') is distinct from 'boolean' then
        raise exception 'a segment update states whether the record is archived'
          using errcode = '22023';
      end if;
      -- The recording stays as created (protect trigger). A correction is a
      -- review of the caller, at the time of the save.
      update public.spread_segments as g set
        reference_image_id = v_segment.reference_image_id,
        start_ms = v_segment.start_ms,
        end_ms = v_segment.end_ms,
        reviewer_member_id = v_segment.reviewer_member_id,
        archived_at = case
          when (v_values ->> 'archived')::boolean then coalesce(g.archived_at, now())
          else null
        end
      where g.id = v_id and g.study_id = p_study_id and g.version = v_version;
      get diagnostics v_count = row_count;

    else
      raise exception 'unknown operation' using errcode = '22023';
    end if;

    -- An update or archive that changed no row: either someone else saved the
    -- record first (version conflict), or the record is not in this study.
    if v_kind in ('update', 'archive') and v_count = 0 then
      v_exists := case v_entity
        when 'participant' then exists (
          select 1 from public.participants as x where x.id = v_id and x.study_id = p_study_id)
        when 'session' then exists (
          select 1 from public.sessions as x where x.id = v_id and x.study_id = p_study_id)
        when 'condition' then exists (
          select 1 from public.experimental_conditions as x where x.id = v_id and x.study_id = p_study_id)
        when 'recording' then exists (
          select 1 from public.recordings as x where x.id = v_id and x.study_id = p_study_id)
        when 'questionnaire' then exists (
          select 1 from public.questionnaires as x where x.id = v_id and x.study_id = p_study_id)
        when 'task' then exists (
          select 1 from public.tasks as x where x.id = v_id and x.study_id = p_study_id)
        when 'page_turn_coding' then exists (
          select 1 from public.page_turn_codings as x where x.id = v_id and x.study_id = p_study_id)
        when 'h3_decision' then exists (
          select 1 from public.h3_decisions as x where x.id = v_id and x.study_id = p_study_id)
        when 'stimulus_edition' then exists (
          select 1 from public.stimulus_editions as x where x.id = v_id and x.study_id = p_study_id)
        when 'spread_segment' then exists (
          select 1 from public.spread_segments as x where x.id = v_id and x.study_id = p_study_id)
        else false
      end;
      if v_exists then
        raise exception 'version conflict: the record was changed by someone else'
          using errcode = 'RLC01', detail = v_entity || ':' || v_id::text;
      end if;
      raise exception 'record not found in this study'
        using errcode = 'RLN01', detail = v_entity || ':' || v_id::text;
    end if;
  end loop;
end;
$$;

comment on function public.save_study_changes(uuid, jsonb) is
  'Applies the rows of one user action in one transaction, under the caller''s own rights (RLS). Create, update and archive only; versioned updates. 0007: recorded_at on create, condition_id on update. 0008: page-turn codings. 0009: classification review of recordings. 0010: page-turn observations (coding version 2) and H3 decisions. 0011: stimulus editions, reference image revisions (create only) and spread segments.';

-- CREATE OR REPLACE keeps the existing privileges; they are stated again so
-- that this file is correct on its own.
revoke all on function public.save_study_changes(uuid, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.save_study_changes(uuid, jsonb) to authenticated;

notify pgrst, 'reload schema';

-- ############################################################################
-- ## 0012_persistent_analysis_and_controlled_exports.sql
-- ############################################################################

-- =============================================================================
-- Reading Lab – migration 0012: persistent analysis reviews and controlled
-- exports (Phase 14)
-- =============================================================================
-- Requires migrations 0001–0011. Adds one column to public.studies
-- (analysis_exports_enabled, false by default), eight tables with their
-- policies, grants, triggers and audit, five trigger functions, redefines the
-- study guard and the transactional save function. No existing row is
-- rewritten, so no preflight query is needed.
--
-- Why (Phase 14, docs/research-analysis-specification.md, sections 5 and 6)
--   Until Phase 13B the review of gaze sections lived in the browser's memory
--   only and was gone on reload. These tables keep the decisions of an
--   analysis run, so that a team can resume it and reproduce every approved
--   value. The original gaze files and videos are NOT stored: a file is known
--   by the SHA-256 of its bytes, its kind, size and row count only. No file
--   name, path, header text, AOI label text, URL, media or free text is stored;
--   column headers and label values are kept as SHA-256 hashes, so that the
--   same files can be recognised when they are selected again.
--
--   analysis_runs                     one analysis run: a code, the import
--                                     configuration (units and the hash of the
--                                     header of each mapped column) and the
--                                     CDI-III scoring confirmation.
--   analysis_source_files             the files a run relies on (hash, kind,
--                                     size, rows). Insert only.
--   analysis_label_assignments        the assignment of each AOI label (by
--                                     hash) to a gaze category.
--   analysis_reference_confirmations  the reference image revision confirmed
--                                     for an enrichment folder (by hash).
--   analysis_aoi_versions             AOI definition versions of a reference
--                                     image revision. Insert only.
--   analysis_section_reviews          the decision on one section: approved,
--                                     rejected (with a reason code) or
--                                     withdrawn; the context it was given on,
--                                     the approved totals per gaze category,
--                                     quality findings and three SHA-256
--                                     fingerprints (context, configuration,
--                                     data) that make a later change visible.
--   analysis_session_choices          the session chosen for a child's print
--                                     attention ratios.
--   analysis_exports                  the server-side record of an official
--                                     research export: scope, row counts, file
--                                     hashes, analysis state and warnings.
--                                     Insert only, administrators only, and
--                                     only while the study's switch is on.
--
--   The decider of every record is the caller and the time is set by the
--   database. A run is archived, never deleted; a decision is withdrawn, never
--   deleted. Two active approvals of the same logical section in one run are
--   refused, so a section is never counted twice.
--
--   studies.analysis_exports_enabled is false by default and cannot be changed
--   through the API (private.guard_study). The team enables it by hand in the
--   SQL Editor (docs/supabase-setup.md, section 19). No code enables it.
--
-- Errors: 42501 for a record on behalf of another member, an export by a
-- non-administrator or while exports are disabled, or a change of an insert-
-- only record; 23514 for an approval that no longer matches the recording's
-- classification, an AOI version of another image, an unregistered source
-- file, a session of another child or a change of an archived run; 23505 for a
-- second record of the same key or a second approval of a logical section;
-- otherwise as 0004.
-- =============================================================================


-- ---------------------------------------------------------------- export switch

alter table public.studies
  add column analysis_exports_enabled boolean not null default false;

comment on column public.studies.analysis_exports_enabled is
  'Research analysis exports from the database workspace (Phase 14). False by default; changed only by hand in the SQL Editor, never through the API.';

-- The data classification and the export switch of a study are not changed
-- from a browser.
create or replace function private.guard_study()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_user in ('authenticated', 'anon')
     and new.data_origin is distinct from old.data_origin then
    raise exception 'the data classification of a study cannot be changed through the API'
      using errcode = '42501';
  end if;
  if current_user in ('authenticated', 'anon')
     and new.analysis_exports_enabled is distinct from old.analysis_exports_enabled then
    raise exception 'the analysis export switch of a study cannot be changed through the API'
      using errcode = '42501';
  end if;
  return new;
end;
$$;

-- ---------------------------------------------------------------- shared guards

-- The decider of an analysis record is the signed-in member and the time comes
-- from the database. An archived run receives no new record and its
-- configuration does not change. Runs with the rights of the caller.
create function private.guard_analysis_record()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_is_api_request boolean := current_user in ('authenticated', 'anon');
  v_bookkeeping constant text[] := array[
    'decided_by_member_id', 'decided_at', 'archived_at', 'archived_by',
    'created_at', 'created_by', 'updated_at', 'updated_by', 'version'
  ];
  v_changed boolean;
  v_run_id uuid;
begin
  if tg_op = 'INSERT' then
    v_changed := true;
  else
    v_changed := (to_jsonb(new) - v_bookkeeping) is distinct from (to_jsonb(old) - v_bookkeeping)
      or new.decided_by_member_id is distinct from old.decided_by_member_id;
  end if;

  if not v_changed then
    new.decided_at := old.decided_at;
    return new;
  end if;
  new.decided_at := now();

  if tg_table_name = 'analysis_runs' then
    if tg_op = 'UPDATE' and old.archived_at is not null then
      raise exception 'an archived analysis run does not change' using errcode = '23514';
    end if;
  else
    v_run_id := (to_jsonb(new) ->> 'run_id')::uuid;
    if v_run_id is not null and exists (
      select 1 from public.analysis_runs as r
      where r.study_id = new.study_id and r.id = v_run_id and r.archived_at is not null
    ) then
      raise exception 'an archived analysis run receives no new record' using errcode = '23514';
    end if;
  end if;

  if v_is_api_request and not exists (
    select 1 from public.study_members as m
    where m.study_id = new.study_id
      and m.id = new.decided_by_member_id
      and m.user_id = (select auth.uid())
      and m.status = 'active'
  ) then
    raise exception 'an analysis record is recorded by the signed-in member' using errcode = '42501';
  end if;
  return new;
end;
$$;

-- Source files and AOI versions never change once recorded.
create function private.reject_row_change()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'a row of % does not change once recorded', tg_table_name using errcode = '42501';
end;
$$;

-- ---------------------------------------------------------------- runs

create table public.analysis_runs (
  id uuid primary key default gen_random_uuid(),
  study_id uuid not null references public.studies (id),
  code text not null,
  -- Units of the generic column mapping (Phase 13). NULL – not chosen.
  duration_unit text,
  start_unit text,
  metrics_unit text,
  -- Field → SHA-256 of the mapped header (never the header text).
  fixation_columns jsonb not null default '{}'::jsonb,
  metrics_columns jsonb not null default '{}'::jsonb,
  -- The team confirmed that vocabulary_score is the raw expressive CDI-III score.
  cdi_scoring_verified boolean not null default false,
  decided_by_member_id uuid not null,
  decided_at timestamptz not null default now(),
  archived_at timestamptz,
  archived_by uuid references public.profiles (id),
  created_at timestamptz not null default now(),
  created_by uuid references public.profiles (id),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles (id),
  version integer not null default 1,
  constraint analysis_runs_decided_by_fkey
    foreign key (study_id, decided_by_member_id)
    references public.study_members (study_id, id),
  constraint analysis_runs_code_valid
    check (code ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$'),
  constraint analysis_runs_units_valid check (
    (duration_unit is null or duration_unit in ('ms', 'us', 'ns', 's'))
    and (start_unit is null or start_unit in ('ms', 'us', 'ns', 's'))
    and (metrics_unit is null or metrics_unit in ('ms', 'us', 'ns', 's'))
  ),
  constraint analysis_runs_fixation_columns_valid check (
    jsonb_typeof(fixation_columns) = 'object'
    and (fixation_columns - array['recording_id', 'enrichment_id', 'section_id', 'fixation_id',
                                   'start_time', 'duration', 'aoi_label', 'on_reference']) = '{}'::jsonb
    and not jsonb_path_exists(fixation_columns, '$.* ? (@.type() != "string" || !(@ like_regex "^[0-9a-f]{64}$"))')
  ),
  constraint analysis_runs_metrics_columns_valid check (
    jsonb_typeof(metrics_columns) = 'object'
    and (metrics_columns - array['recording_id', 'enrichment_id', 'section_id', 'aoi_label',
                                  'total_duration']) = '{}'::jsonb
    and not jsonb_path_exists(metrics_columns, '$.* ? (@.type() != "string" || !(@ like_regex "^[0-9a-f]{64}$"))')
  ),
  constraint analysis_runs_version_positive check (version >= 1),
  constraint analysis_runs_study_id_id_key unique (study_id, id)
);

comment on table public.analysis_runs is
  'One analysis run: a code, the import configuration (units, header hashes) and the CDI-III scoring confirmation. No file name, header text or free text.';

alter table public.analysis_runs enable row level security;

create unique index analysis_runs_code_unique
  on public.analysis_runs (study_id, lower(code));

create trigger analysis_runs_10_protect before update on public.analysis_runs
  for each row execute function private.protect_columns('id', 'study_id', 'code');
create trigger analysis_runs_20_guard before insert or update on public.analysis_runs
  for each row execute function private.guard_analysis_record();
create trigger analysis_runs_30_guard_archive before insert or update on public.analysis_runs
  for each row execute function private.guard_archive();
create trigger analysis_runs_90_stamp before insert or update on public.analysis_runs
  for each row execute function private.stamp_row();
create trigger analysis_runs_audit after insert or update or delete on public.analysis_runs
  for each row execute function private.write_audit();

create policy analysis_runs_select_member on public.analysis_runs
  for select to authenticated
  using (study_id = any ((select private.readable_study_ids())::uuid[]));

create policy analysis_runs_insert_writer on public.analysis_runs
  for insert to authenticated
  with check (study_id = any ((select private.writable_study_ids())::uuid[]));

create policy analysis_runs_update_writer on public.analysis_runs
  for update to authenticated
  using (study_id = any ((select private.writable_study_ids())::uuid[]))
  with check (study_id = any ((select private.writable_study_ids())::uuid[]));

revoke all on table public.analysis_runs from public, anon, authenticated, service_role;
grant select, insert, update on table public.analysis_runs to authenticated;
grant select, insert, update on table public.analysis_runs to service_role;

-- ---------------------------------------------------------------- source files

create table public.analysis_source_files (
  id uuid primary key default gen_random_uuid(),
  study_id uuid not null references public.studies (id),
  run_id uuid not null,
  sha256 text not null,
  file_kind text not null,
  byte_size bigint not null,
  -- Data rows read from the file; NULL for a reference image.
  row_count integer,
  -- The enrichment folder of a native export (hash of its file hashes).
  group_sha256 text,
  decided_by_member_id uuid not null,
  decided_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  created_by uuid references public.profiles (id),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles (id),
  version integer not null default 1,
  constraint analysis_source_files_run_fkey
    foreign key (study_id, run_id)
    references public.analysis_runs (study_id, id),
  constraint analysis_source_files_decided_by_fkey
    foreign key (study_id, decided_by_member_id)
    references public.study_members (study_id, id),
  constraint analysis_source_files_sha256_valid check (sha256 ~ '^[0-9a-f]{64}$'),
  constraint analysis_source_files_group_valid check (group_sha256 is null or group_sha256 ~ '^[0-9a-f]{64}$'),
  constraint analysis_source_files_kind_valid check (file_kind in (
    'generic_fixations', 'generic_aoi_metrics', 'pupil_fixations', 'pupil_aoi_fixations',
    'pupil_aoi_metrics', 'pupil_sections', 'pupil_reference_image'
  )),
  constraint analysis_source_files_size_valid check (byte_size between 1 and 1099511627776),
  constraint analysis_source_files_rows_valid check (row_count is null or row_count >= 0),
  constraint analysis_source_files_version_positive check (version >= 1),
  constraint analysis_source_files_unique unique (study_id, run_id, sha256),
  constraint analysis_source_files_study_id_id_key unique (study_id, id)
);

comment on table public.analysis_source_files is
  'The files an analysis run relies on: SHA-256 of the bytes, kind, size and row count. Never the file, its name, path or content. A row never changes.';

alter table public.analysis_source_files enable row level security;

create trigger analysis_source_files_10_immutable before update on public.analysis_source_files
  for each row execute function private.reject_row_change();
create trigger analysis_source_files_20_guard before insert on public.analysis_source_files
  for each row execute function private.guard_analysis_record();
create trigger analysis_source_files_90_stamp before insert or update on public.analysis_source_files
  for each row execute function private.stamp_row();
create trigger analysis_source_files_audit after insert or update or delete on public.analysis_source_files
  for each row execute function private.write_audit();

create policy analysis_source_files_select_member on public.analysis_source_files
  for select to authenticated
  using (study_id = any ((select private.readable_study_ids())::uuid[]));

create policy analysis_source_files_insert_writer on public.analysis_source_files
  for insert to authenticated
  with check (study_id = any ((select private.writable_study_ids())::uuid[]));

-- No UPDATE privilege and no UPDATE policy: a recorded file never changes.
revoke all on table public.analysis_source_files from public, anon, authenticated, service_role;
grant select, insert on table public.analysis_source_files to authenticated;
grant select, insert on table public.analysis_source_files to service_role;

-- ---------------------------------------------------------------- label assignments

create table public.analysis_label_assignments (
  id uuid primary key default gen_random_uuid(),
  study_id uuid not null references public.studies (id),
  run_id uuid not null,
  label_kind text not null,
  -- SHA-256 of the label value (generic mapping) or of the AOI label id
  -- (native export). Never the label text.
  label_sha256 text not null,
  -- NULL – the assignment was removed.
  assignment text,
  decided_by_member_id uuid not null,
  decided_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  created_by uuid references public.profiles (id),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles (id),
  version integer not null default 1,
  constraint analysis_label_assignments_run_fkey
    foreign key (study_id, run_id)
    references public.analysis_runs (study_id, id),
  constraint analysis_label_assignments_decided_by_fkey
    foreign key (study_id, decided_by_member_id)
    references public.study_members (study_id, id),
  constraint analysis_label_assignments_sha256_valid check (label_sha256 ~ '^[0-9a-f]{64}$'),
  constraint analysis_label_assignments_kind_valid check (
    label_kind in ('generic_aoi_label', 'generic_on_reference', 'pupil_aoi_label')
  ),
  constraint analysis_label_assignments_value_valid check (
    assignment is null
    or (label_kind = 'generic_aoi_label' and assignment in (
      'print', 'illustration', 'other_print', 'other_page', 'off_book', 'mapping_missing', 'unknown', 'multiple'))
    or (label_kind = 'generic_on_reference' and assignment in ('yes', 'no', 'missing'))
    or (label_kind = 'pupil_aoi_label' and assignment in (
      'print', 'illustration', 'other_print', 'other_page', 'unknown', 'not_used'))
  ),
  constraint analysis_label_assignments_version_positive check (version >= 1),
  constraint analysis_label_assignments_unique unique (study_id, run_id, label_kind, label_sha256),
  constraint analysis_label_assignments_study_id_id_key unique (study_id, id)
);

comment on table public.analysis_label_assignments is
  'The gaze category assigned to each AOI label of an analysis run, by the SHA-256 of the label. Never the label text.';

alter table public.analysis_label_assignments enable row level security;

create trigger analysis_label_assignments_10_protect before update on public.analysis_label_assignments
  for each row execute function private.protect_columns('id', 'study_id', 'run_id', 'label_kind', 'label_sha256');
create trigger analysis_label_assignments_20_guard before insert or update on public.analysis_label_assignments
  for each row execute function private.guard_analysis_record();
create trigger analysis_label_assignments_90_stamp before insert or update on public.analysis_label_assignments
  for each row execute function private.stamp_row();
create trigger analysis_label_assignments_audit after insert or update or delete on public.analysis_label_assignments
  for each row execute function private.write_audit();

create policy analysis_label_assignments_select_member on public.analysis_label_assignments
  for select to authenticated
  using (study_id = any ((select private.readable_study_ids())::uuid[]));

create policy analysis_label_assignments_insert_writer on public.analysis_label_assignments
  for insert to authenticated
  with check (study_id = any ((select private.writable_study_ids())::uuid[]));

create policy analysis_label_assignments_update_writer on public.analysis_label_assignments
  for update to authenticated
  using (study_id = any ((select private.writable_study_ids())::uuid[]))
  with check (study_id = any ((select private.writable_study_ids())::uuid[]));

revoke all on table public.analysis_label_assignments from public, anon, authenticated, service_role;
grant select, insert, update on table public.analysis_label_assignments to authenticated;
grant select, insert, update on table public.analysis_label_assignments to service_role;

-- ---------------------------------------------------------------- reference confirmations

create table public.analysis_reference_confirmations (
  id uuid primary key default gen_random_uuid(),
  study_id uuid not null references public.studies (id),
  run_id uuid not null,
  -- The enrichment folder of a native export (hash of its file hashes).
  group_sha256 text not null,
  -- NULL – the confirmation was withdrawn.
  reference_image_id uuid,
  basis text,
  -- SHA-256 of the reference image found in the export, when there is one.
  export_image_sha256 text,
  decided_by_member_id uuid not null,
  decided_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  created_by uuid references public.profiles (id),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles (id),
  version integer not null default 1,
  constraint analysis_reference_confirmations_run_fkey
    foreign key (study_id, run_id)
    references public.analysis_runs (study_id, id),
  constraint analysis_reference_confirmations_image_fkey
    foreign key (study_id, reference_image_id)
    references public.reference_images (study_id, id),
  constraint analysis_reference_confirmations_decided_by_fkey
    foreign key (study_id, decided_by_member_id)
    references public.study_members (study_id, id),
  constraint analysis_reference_confirmations_group_valid check (group_sha256 ~ '^[0-9a-f]{64}$'),
  constraint analysis_reference_confirmations_export_image_valid
    check (export_image_sha256 is null or export_image_sha256 ~ '^[0-9a-f]{64}$'),
  constraint analysis_reference_confirmations_basis_valid check (
    (reference_image_id is null and basis is null)
    or (reference_image_id is not null and basis in ('hash_match', 'manual'))
  ),
  constraint analysis_reference_confirmations_version_positive check (version >= 1),
  constraint analysis_reference_confirmations_unique unique (study_id, run_id, group_sha256),
  constraint analysis_reference_confirmations_study_id_id_key unique (study_id, id)
);

comment on table public.analysis_reference_confirmations is
  'The reference image revision a reviewer confirmed for an enrichment folder of a native export, by the folder hash. A content hash match is a suggestion only.';

alter table public.analysis_reference_confirmations enable row level security;

create index analysis_reference_confirmations_image_idx
  on public.analysis_reference_confirmations (study_id, reference_image_id)
  where reference_image_id is not null;

create trigger analysis_reference_confirmations_10_protect before update on public.analysis_reference_confirmations
  for each row execute function private.protect_columns('id', 'study_id', 'run_id', 'group_sha256');
create trigger analysis_reference_confirmations_20_guard before insert or update on public.analysis_reference_confirmations
  for each row execute function private.guard_analysis_record();
create trigger analysis_reference_confirmations_90_stamp before insert or update on public.analysis_reference_confirmations
  for each row execute function private.stamp_row();
create trigger analysis_reference_confirmations_audit after insert or update or delete on public.analysis_reference_confirmations
  for each row execute function private.write_audit();

create policy analysis_reference_confirmations_select_member on public.analysis_reference_confirmations
  for select to authenticated
  using (study_id = any ((select private.readable_study_ids())::uuid[]));

create policy analysis_reference_confirmations_insert_writer on public.analysis_reference_confirmations
  for insert to authenticated
  with check (study_id = any ((select private.writable_study_ids())::uuid[]));

create policy analysis_reference_confirmations_update_writer on public.analysis_reference_confirmations
  for update to authenticated
  using (study_id = any ((select private.writable_study_ids())::uuid[]))
  with check (study_id = any ((select private.writable_study_ids())::uuid[]));

revoke all on table public.analysis_reference_confirmations from public, anon, authenticated, service_role;
grant select, insert, update on table public.analysis_reference_confirmations to authenticated;
grant select, insert, update on table public.analysis_reference_confirmations to service_role;

-- ---------------------------------------------------------------- AOI versions

create table public.analysis_aoi_versions (
  id uuid primary key default gen_random_uuid(),
  study_id uuid not null references public.studies (id),
  reference_image_id uuid not null,
  code text not null,
  decided_by_member_id uuid not null,
  decided_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  created_by uuid references public.profiles (id),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles (id),
  version integer not null default 1,
  constraint analysis_aoi_versions_image_fkey
    foreign key (study_id, reference_image_id)
    references public.reference_images (study_id, id),
  constraint analysis_aoi_versions_decided_by_fkey
    foreign key (study_id, decided_by_member_id)
    references public.study_members (study_id, id),
  constraint analysis_aoi_versions_code_valid
    check (code ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$'),
  constraint analysis_aoi_versions_version_positive check (version >= 1),
  constraint analysis_aoi_versions_study_id_id_key unique (study_id, id)
);

comment on table public.analysis_aoi_versions is
  'AOI definition versions of a reference image revision, by code. A changed AOI definition is a new version; a row never changes.';

alter table public.analysis_aoi_versions enable row level security;

create unique index analysis_aoi_versions_code_unique
  on public.analysis_aoi_versions (study_id, reference_image_id, lower(code));

create trigger analysis_aoi_versions_10_immutable before update on public.analysis_aoi_versions
  for each row execute function private.reject_row_change();
create trigger analysis_aoi_versions_20_guard before insert on public.analysis_aoi_versions
  for each row execute function private.guard_analysis_record();
create trigger analysis_aoi_versions_90_stamp before insert or update on public.analysis_aoi_versions
  for each row execute function private.stamp_row();
create trigger analysis_aoi_versions_audit after insert or update or delete on public.analysis_aoi_versions
  for each row execute function private.write_audit();

create policy analysis_aoi_versions_select_member on public.analysis_aoi_versions
  for select to authenticated
  using (study_id = any ((select private.readable_study_ids())::uuid[]));

create policy analysis_aoi_versions_insert_writer on public.analysis_aoi_versions
  for insert to authenticated
  with check (study_id = any ((select private.writable_study_ids())::uuid[]));

revoke all on table public.analysis_aoi_versions from public, anon, authenticated, service_role;
grant select, insert on table public.analysis_aoi_versions to authenticated;
grant select, insert on table public.analysis_aoi_versions to service_role;

-- ---------------------------------------------------------------- section reviews

create table public.analysis_section_reviews (
  id uuid primary key default gen_random_uuid(),
  study_id uuid not null references public.studies (id),
  run_id uuid not null,
  -- SHA-256 of the section key (file hash, recording reference, enrichment,
  -- section) and of its logical key (the same section in any file).
  section_sha256 text not null,
  logical_sha256 text not null,
  origin text not null,
  group_sha256 text,
  -- The context the decision was given on.
  recording_id uuid not null,
  session_id uuid not null,
  condition_id uuid,
  printed_language text,
  decision text not null,
  reason_code text,
  reference_image_id uuid,
  aoi_version_id uuid,
  source_file_sha256s text[] not null,
  label_sha256s text[] not null default '{}',
  -- Fingerprints (SHA-256) of the interpretation: context (recording, session,
  -- condition, language, child, reference image, AOI version), configuration
  -- (units, column mapping, label assignments) and data (the fixation rows).
  context_sha256 text not null,
  configuration_sha256 text not null,
  data_sha256 text not null,
  row_count integer not null,
  quarantined_row_count integer not null,
  -- Totals per gaze category of the rows outside quarantine, in milliseconds.
  print_ms numeric(16, 3) not null,
  print_count integer not null,
  illustration_ms numeric(16, 3) not null,
  illustration_count integer not null,
  other_print_ms numeric(16, 3) not null,
  other_print_count integer not null,
  other_page_ms numeric(16, 3) not null,
  other_page_count integer not null,
  off_book_ms numeric(16, 3) not null,
  off_book_count integer not null,
  mapping_missing_ms numeric(16, 3) not null,
  mapping_missing_count integer not null,
  unknown_ms numeric(16, 3) not null,
  unknown_count integer not null,
  flag_codes text[] not null default '{}',
  quarantine_codes text[] not null default '{}',
  decided_by_member_id uuid not null,
  decided_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  created_by uuid references public.profiles (id),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles (id),
  version integer not null default 1,
  constraint analysis_section_reviews_run_fkey
    foreign key (study_id, run_id)
    references public.analysis_runs (study_id, id),
  constraint analysis_section_reviews_recording_fkey
    foreign key (study_id, recording_id)
    references public.recordings (study_id, id),
  constraint analysis_section_reviews_session_fkey
    foreign key (study_id, session_id)
    references public.sessions (study_id, id),
  constraint analysis_section_reviews_condition_fkey
    foreign key (study_id, condition_id)
    references public.experimental_conditions (study_id, id),
  constraint analysis_section_reviews_image_fkey
    foreign key (study_id, reference_image_id)
    references public.reference_images (study_id, id),
  constraint analysis_section_reviews_aoi_version_fkey
    foreign key (study_id, aoi_version_id)
    references public.analysis_aoi_versions (study_id, id),
  constraint analysis_section_reviews_decided_by_fkey
    foreign key (study_id, decided_by_member_id)
    references public.study_members (study_id, id),
  constraint analysis_section_reviews_hashes_valid check (
    section_sha256 ~ '^[0-9a-f]{64}$'
    and logical_sha256 ~ '^[0-9a-f]{64}$'
    and (group_sha256 is null or group_sha256 ~ '^[0-9a-f]{64}$')
    and context_sha256 ~ '^[0-9a-f]{64}$'
    and configuration_sha256 ~ '^[0-9a-f]{64}$'
    and data_sha256 ~ '^[0-9a-f]{64}$'
  ),
  constraint analysis_section_reviews_origin_valid check (
    (origin = 'generic' and group_sha256 is null)
    or (origin = 'pupil_native' and group_sha256 is not null)
  ),
  constraint analysis_section_reviews_language_valid
    check (printed_language is null or printed_language in ('fictional_script', 'hebrew', 'english')),
  constraint analysis_section_reviews_decision_valid
    check (decision in ('approved', 'rejected', 'withdrawn')),
  constraint analysis_section_reviews_reason_valid check (
    reason_code is null or reason_code in (
      'repeated_run', 'overlapping_sections', 'mapping_quality', 'wrong_recording',
      'wrong_reference', 'protocol_deviation', 'not_in_analysis', 'other'
    )
  ),
  -- An approval names its classified context, reference image and AOI version;
  -- a rejection has a reason; a withdrawal has none.
  constraint analysis_section_reviews_decision_consistent check (
    (decision = 'approved' and reason_code is null and condition_id is not null
      and reference_image_id is not null and aoi_version_id is not null)
    or (decision = 'rejected' and reason_code is not null)
    or (decision = 'withdrawn' and reason_code is null)
  ),
  constraint analysis_section_reviews_files_valid check (
    cardinality(source_file_sha256s) between 1 and 20
    and array_position(source_file_sha256s, null) is null
    and array_to_string(source_file_sha256s, ',') ~ '^[0-9a-f]{64}(,[0-9a-f]{64})*$'
  ),
  constraint analysis_section_reviews_labels_valid check (
    cardinality(label_sha256s) <= 500
    and array_position(label_sha256s, null) is null
    and array_to_string(label_sha256s, ',') ~ '^([0-9a-f]{64}(,[0-9a-f]{64})*)?$'
  ),
  constraint analysis_section_reviews_counts_valid check (
    row_count >= 0 and quarantined_row_count between 0 and row_count
    and print_count >= 0 and illustration_count >= 0 and other_print_count >= 0
    and other_page_count >= 0 and off_book_count >= 0 and mapping_missing_count >= 0
    and unknown_count >= 0
  ),
  constraint analysis_section_reviews_totals_valid check (
    print_ms >= 0 and illustration_ms >= 0 and other_print_ms >= 0 and other_page_ms >= 0
    and off_book_ms >= 0 and mapping_missing_ms >= 0 and unknown_ms >= 0
  ),
  constraint analysis_section_reviews_flags_valid check (
    array_position(flag_codes, null) is null
    and flag_codes <@ array[
      'classification_not_verified', 'quality_review_not_approved', 'condition_type_differs',
      'superseded_reference', 'rows_quarantined', 'reconciliation_mismatch',
      'reconciliation_incomplete', 'unknown_gaze', 'reference_hash_differs'
    ]::text[]
  ),
  constraint analysis_section_reviews_quarantine_valid check (
    array_position(quarantine_codes, null) is null
    and quarantine_codes <@ array[
      'malformed_row', 'missing_key', 'invalid_duration', 'invalid_start', 'label_not_assigned',
      'on_reference_not_assigned', 'label_conflicts_with_mapping', 'multiple_labels',
      'duplicate_fixation_row', 'invalid_timestamps', 'duration_inconsistent_with_timestamps',
      'unrecognized_mapping_value', 'inconsistent_mapping', 'aoi_conflicts_with_mapping',
      'ambiguous_assignment', 'inconsistent_duration'
    ]::text[]
  ),
  constraint analysis_section_reviews_version_positive check (version >= 1),
  constraint analysis_section_reviews_unique unique (study_id, run_id, section_sha256),
  constraint analysis_section_reviews_study_id_id_key unique (study_id, id)
);

comment on table public.analysis_section_reviews is
  'The decision on one gaze section of an analysis run: approved, rejected with a reason code or withdrawn; its context, approved totals per gaze category, quality findings and fingerprints. No fixation row, time, file name or free text.';

alter table public.analysis_section_reviews enable row level security;

-- A logical section is approved at most once per run: a repeated export of the
-- same section is never counted twice.
create unique index analysis_section_reviews_one_approval
  on public.analysis_section_reviews (study_id, run_id, logical_sha256)
  where decision = 'approved';
create index analysis_section_reviews_recording_idx
  on public.analysis_section_reviews (study_id, recording_id);
create index analysis_section_reviews_image_idx
  on public.analysis_section_reviews (study_id, reference_image_id)
  where reference_image_id is not null;

-- An approval matches the current classification of its recording, names an
-- AOI version of its reference image, and relies on files registered in its
-- run. Runs with the rights of the caller.
create function private.guard_analysis_section_review()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_relevant boolean;
begin
  if new.decision <> 'approved' then
    return new;
  end if;
  if tg_op = 'INSERT' then
    v_relevant := true;
  else
    v_relevant := (new.decision, new.session_id, new.condition_id, new.printed_language,
                   new.reference_image_id, new.aoi_version_id, new.source_file_sha256s,
                   new.context_sha256)
      is distinct from (old.decision, old.session_id, old.condition_id, old.printed_language,
                        old.reference_image_id, old.aoi_version_id, old.source_file_sha256s,
                        old.context_sha256);
  end if;
  if not v_relevant then
    return new;
  end if;

  if not exists (
    select 1
    from public.recordings as r
    join public.experimental_conditions as c
      on c.study_id = r.study_id and c.id = r.condition_id
    where r.study_id = new.study_id
      and r.id = new.recording_id
      and r.archived_at is null
      and r.session_id = new.session_id
      and r.condition_id = new.condition_id
      and c.printed_language is not distinct from new.printed_language
  ) then
    raise exception 'an approved section matches the current classification of its recording'
      using errcode = '23514';
  end if;

  if not exists (
    select 1 from public.analysis_aoi_versions as a
    where a.study_id = new.study_id
      and a.id = new.aoi_version_id
      and a.reference_image_id = new.reference_image_id
  ) then
    raise exception 'the AOI version of an approval belongs to its reference image' using errcode = '23514';
  end if;

  if exists (
    select 1
    from unnest(new.source_file_sha256s) as s (sha)
    where not exists (
      select 1 from public.analysis_source_files as f
      where f.study_id = new.study_id and f.run_id = new.run_id and f.sha256 = s.sha
    )
  ) then
    raise exception 'the source files of an approval are registered in its run' using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger analysis_section_reviews_10_protect before update on public.analysis_section_reviews
  for each row execute function private.protect_columns(
    'id', 'study_id', 'run_id', 'section_sha256', 'logical_sha256', 'origin', 'group_sha256', 'recording_id');
create trigger analysis_section_reviews_20_guard before insert or update on public.analysis_section_reviews
  for each row execute function private.guard_analysis_record();
create trigger analysis_section_reviews_21_guard_approval before insert or update on public.analysis_section_reviews
  for each row execute function private.guard_analysis_section_review();
create trigger analysis_section_reviews_90_stamp before insert or update on public.analysis_section_reviews
  for each row execute function private.stamp_row();
create trigger analysis_section_reviews_audit after insert or update or delete on public.analysis_section_reviews
  for each row execute function private.write_audit();

create policy analysis_section_reviews_select_member on public.analysis_section_reviews
  for select to authenticated
  using (study_id = any ((select private.readable_study_ids())::uuid[]));

create policy analysis_section_reviews_insert_writer on public.analysis_section_reviews
  for insert to authenticated
  with check (study_id = any ((select private.writable_study_ids())::uuid[]));

create policy analysis_section_reviews_update_writer on public.analysis_section_reviews
  for update to authenticated
  using (study_id = any ((select private.writable_study_ids())::uuid[]))
  with check (study_id = any ((select private.writable_study_ids())::uuid[]));

revoke all on table public.analysis_section_reviews from public, anon, authenticated, service_role;
grant select, insert, update on table public.analysis_section_reviews to authenticated;
grant select, insert, update on table public.analysis_section_reviews to service_role;

revoke all on function private.guard_analysis_section_review() from public, anon, authenticated;

-- ---------------------------------------------------------------- session choices

create table public.analysis_session_choices (
  id uuid primary key default gen_random_uuid(),
  study_id uuid not null references public.studies (id),
  run_id uuid not null,
  participant_id uuid not null,
  -- Fixed to 'child' so that the composite foreign key reaches a child only.
  participant_role text not null default 'child',
  -- NULL – the choice was cleared.
  session_id uuid,
  decided_by_member_id uuid not null,
  decided_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  created_by uuid references public.profiles (id),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles (id),
  version integer not null default 1,
  constraint analysis_session_choices_run_fkey
    foreign key (study_id, run_id)
    references public.analysis_runs (study_id, id),
  constraint analysis_session_choices_participant_fkey
    foreign key (study_id, participant_id, participant_role)
    references public.participants (study_id, id, role),
  constraint analysis_session_choices_participant_role_child check (participant_role = 'child'),
  -- The chosen session is a session of the same child.
  constraint analysis_session_choices_session_fkey
    foreign key (study_id, session_id, participant_id)
    references public.sessions (study_id, id, participant_id),
  constraint analysis_session_choices_decided_by_fkey
    foreign key (study_id, decided_by_member_id)
    references public.study_members (study_id, id),
  constraint analysis_session_choices_version_positive check (version >= 1),
  constraint analysis_session_choices_unique unique (study_id, run_id, participant_id),
  constraint analysis_session_choices_study_id_id_key unique (study_id, id)
);

comment on table public.analysis_session_choices is
  'The session chosen for the print attention ratios of a child in an analysis run. Ratios are never averaged across sessions.';

alter table public.analysis_session_choices enable row level security;

create trigger analysis_session_choices_10_protect before update on public.analysis_session_choices
  for each row execute function private.protect_columns('id', 'study_id', 'run_id', 'participant_id', 'participant_role');
create trigger analysis_session_choices_20_guard before insert or update on public.analysis_session_choices
  for each row execute function private.guard_analysis_record();
create trigger analysis_session_choices_90_stamp before insert or update on public.analysis_session_choices
  for each row execute function private.stamp_row();
create trigger analysis_session_choices_audit after insert or update or delete on public.analysis_session_choices
  for each row execute function private.write_audit();

create policy analysis_session_choices_select_member on public.analysis_session_choices
  for select to authenticated
  using (study_id = any ((select private.readable_study_ids())::uuid[]));

create policy analysis_session_choices_insert_writer on public.analysis_session_choices
  for insert to authenticated
  with check (study_id = any ((select private.writable_study_ids())::uuid[]));

create policy analysis_session_choices_update_writer on public.analysis_session_choices
  for update to authenticated
  using (study_id = any ((select private.writable_study_ids())::uuid[]))
  with check (study_id = any ((select private.writable_study_ids())::uuid[]));

revoke all on table public.analysis_session_choices from public, anon, authenticated, service_role;
grant select, insert, update on table public.analysis_session_choices to authenticated;
grant select, insert, update on table public.analysis_session_choices to service_role;

-- ---------------------------------------------------------------- exports

create table public.analysis_exports (
  id uuid primary key default gen_random_uuid(),
  study_id uuid not null references public.studies (id),
  run_id uuid not null,
  -- SHA-256 of the decisions the export was built from.
  analysis_state_sha256 text not null,
  spec_version text not null,
  -- The files exported, in the same order as their hashes and row counts.
  file_names text[] not null,
  file_sha256s text[] not null,
  file_row_counts integer[] not null,
  warning_codes text[] not null default '{}',
  warning_counts integer[] not null default '{}',
  child_count integer not null,
  h1_count integer not null,
  h2_count integer not null,
  h3_count integer not null,
  exported_by_member_id uuid not null,
  exported_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  created_by uuid references public.profiles (id),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles (id),
  version integer not null default 1,
  constraint analysis_exports_run_fkey
    foreign key (study_id, run_id)
    references public.analysis_runs (study_id, id),
  constraint analysis_exports_exported_by_fkey
    foreign key (study_id, exported_by_member_id)
    references public.study_members (study_id, id),
  constraint analysis_exports_state_valid check (analysis_state_sha256 ~ '^[0-9a-f]{64}$'),
  constraint analysis_exports_spec_valid check (spec_version = 'daniel-test-analysis-1'),
  constraint analysis_exports_files_valid check (
    cardinality(file_names) between 1 and 9
    and cardinality(file_sha256s) = cardinality(file_names)
    and cardinality(file_row_counts) = cardinality(file_names)
    and array_position(file_names, null) is null
    and array_position(file_row_counts, null) is null
    and file_names <@ array[
      'H1_Paired_T_Test.csv', 'H2_Multiple_Regression.csv', 'H3_Binomial_Test.csv',
      'Daniel_Test_Master.csv', 'Exclusions.csv', 'Data_Dictionary.csv',
      'Recording_Metrics.csv', 'Spread_Metrics.csv', 'Analysis_Manifest.json'
    ]::text[]
    and array_to_string(file_sha256s, ',') ~ '^[0-9a-f]{64}(,[0-9a-f]{64})*$'
    and 0 <= all (file_row_counts)
  ),
  constraint analysis_exports_warnings_valid check (
    cardinality(warning_codes) <= 100
    and cardinality(warning_counts) = cardinality(warning_codes)
    and array_position(warning_codes, null) is null
    and array_position(warning_counts, null) is null
    and array_to_string(warning_codes, ',') ~ '^([a-z0-9_]{1,64}(,[a-z0-9_]{1,64})*)?$'
    and 1 <= all (warning_counts)
  ),
  constraint analysis_exports_counts_valid check (
    child_count >= 0 and h1_count between 0 and child_count
    and h2_count between 0 and child_count and h3_count between 0 and child_count
  ),
  constraint analysis_exports_version_positive check (version >= 1),
  constraint analysis_exports_study_id_id_key unique (study_id, id)
);

comment on table public.analysis_exports is
  'Server-side record of an official research analysis export: run, analysis state, files with hashes and row counts, missing-data warnings, exporter and time. Insert only; no research value, file content or free text.';

alter table public.analysis_exports enable row level security;

create index analysis_exports_run_idx on public.analysis_exports (study_id, run_id);

-- Only a study administrator records an export, only while the study's switch
-- is on, only in their own name, and the time comes from the database. A record
-- never changes. Runs with the rights of the caller.
create function private.guard_analysis_export()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' then
    raise exception 'an analysis export record does not change' using errcode = '42501';
  end if;
  new.exported_at := now();

  if current_user in ('authenticated', 'anon') then
    if not private.is_study_admin(new.study_id) then
      raise exception 'only a study administrator records a research analysis export'
        using errcode = '42501';
    end if;
    if not exists (
      select 1 from public.studies as s
      where s.id = new.study_id and s.analysis_exports_enabled and s.archived_at is null
    ) then
      raise exception 'research analysis exports are not enabled for this study' using errcode = '42501';
    end if;
    if not exists (
      select 1 from public.study_members as m
      where m.study_id = new.study_id
        and m.id = new.exported_by_member_id
        and m.user_id = (select auth.uid())
        and m.status = 'active'
    ) then
      raise exception 'an export is recorded by the signed-in member' using errcode = '42501';
    end if;
  end if;

  if exists (
    select 1 from public.analysis_runs as r
    where r.study_id = new.study_id and r.id = new.run_id and r.archived_at is not null
  ) then
    raise exception 'an archived analysis run is not exported' using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger analysis_exports_20_guard before insert or update on public.analysis_exports
  for each row execute function private.guard_analysis_export();
create trigger analysis_exports_90_stamp before insert or update on public.analysis_exports
  for each row execute function private.stamp_row();
create trigger analysis_exports_audit after insert or update or delete on public.analysis_exports
  for each row execute function private.write_audit();

create policy analysis_exports_select_member on public.analysis_exports
  for select to authenticated
  using (study_id = any ((select private.readable_study_ids())::uuid[]));

-- Administrators only; the guard checks the switch and the exporter.
create policy analysis_exports_insert_admin on public.analysis_exports
  for insert to authenticated
  with check (study_id = any ((select private.admin_study_ids())::uuid[]));

-- No UPDATE privilege and no UPDATE policy: an export record never changes.
revoke all on table public.analysis_exports from public, anon, authenticated, service_role;
grant select, insert on table public.analysis_exports to authenticated;
grant select, insert on table public.analysis_exports to service_role;

revoke all on function private.guard_analysis_record() from public, anon, authenticated;
revoke all on function private.reject_row_change() from public, anon, authenticated;
revoke all on function private.guard_analysis_export() from public, anon, authenticated;
revoke all on function private.guard_study() from public, anon, authenticated;

-- ---------------------------------------------------------------- save function

create or replace function public.save_study_changes(p_study_id uuid, p_operations jsonb)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  c_max_operations constant integer := 2000;
  v_op jsonb;
  v_entity text;
  v_kind text;
  v_id uuid;
  v_version integer;
  v_values jsonb;
  v_count integer;
  v_exists boolean;
  v_created_sessions uuid[] := '{}';
  v_participant public.participants;
  v_session public.sessions;
  v_condition public.experimental_conditions;
  v_recording public.recordings;
  v_questionnaire public.questionnaires;
  v_task public.tasks;
  v_coding public.page_turn_codings;
  v_decision public.h3_decisions;
  v_edition public.stimulus_editions;
  v_image public.reference_images;
  v_segment public.spread_segments;
  v_run public.analysis_runs;
  v_source public.analysis_source_files;
  v_aoi public.analysis_aoi_versions;
  v_label public.analysis_label_assignments;
  v_confirmation public.analysis_reference_confirmations;
  v_review public.analysis_section_reviews;
  v_choice public.analysis_session_choices;
  v_export public.analysis_exports;
begin
  if p_study_id is null or p_operations is null or jsonb_typeof(p_operations) <> 'array' then
    raise exception 'malformed change set' using errcode = '22023';
  end if;
  if jsonb_array_length(p_operations) = 0 or jsonb_array_length(p_operations) > c_max_operations then
    raise exception 'a change set holds between 1 and % operations', c_max_operations
      using errcode = '22023';
  end if;

  -- The role comes from the membership in the database, never from the request.
  if not (p_study_id = any ((select private.writable_study_ids())::uuid[])) then
    raise exception 'no write access to this study' using errcode = '42501';
  end if;

  for v_op in select o.value from jsonb_array_elements(p_operations) as o loop
    if jsonb_typeof(v_op) <> 'object' then
      raise exception 'malformed operation' using errcode = '22023';
    end if;
    v_entity := v_op ->> 'entity';
    v_kind := v_op ->> 'kind';
    v_id := (v_op ->> 'id')::uuid;
    v_version := (v_op ->> 'version')::integer;
    v_values := coalesce(v_op -> 'values', '{}'::jsonb);
    if jsonb_typeof(v_values) <> 'object' then
      raise exception 'malformed operation values' using errcode = '22023';
    end if;
    if v_kind in ('update', 'archive') and (v_id is null or v_version is null) then
      raise exception 'an update names the record and the version it was based on'
        using errcode = '22023';
    end if;
    if v_kind = 'create' and v_id is null then
      raise exception 'a new record needs an identifier' using errcode = '22023';
    end if;

    v_count := null;

    -- ---------------------------------------------------------------- participants
    if v_entity = 'participant' and v_kind = 'create' then
      v_participant := jsonb_populate_record(null::public.participants, v_values);
      insert into public.participants (
        id, study_id, role, participant_code, dyad_code, family_code, sex,
        language_exposure, status, registered_on
      ) values (
        v_id, p_study_id, v_participant.role, v_participant.participant_code,
        v_participant.dyad_code, v_participant.family_code, v_participant.sex,
        v_participant.language_exposure, v_participant.status, v_participant.registered_on
      );

    elsif v_entity = 'participant' and v_kind = 'update' then
      v_participant := jsonb_populate_record(null::public.participants, v_values);
      if jsonb_typeof(v_values -> 'archived') is distinct from 'boolean' then
        raise exception 'a participant update states whether the record is archived'
          using errcode = '22023';
      end if;
      update public.participants as p set
        participant_code = v_participant.participant_code,
        family_code = v_participant.family_code,
        sex = v_participant.sex,
        language_exposure = v_participant.language_exposure,
        status = v_participant.status,
        registered_on = v_participant.registered_on,
        -- The archive guard sets the time and actor and requires an administrator
        -- when the archive state changes.
        archived_at = case
          when (v_values ->> 'archived')::boolean then coalesce(p.archived_at, now())
          else null
        end
      where p.id = v_id and p.study_id = p_study_id and p.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- sessions
    elsif v_entity = 'session' and v_kind = 'create' then
      v_session := jsonb_populate_record(null::public.sessions, v_values);
      -- The three expected condition rows are created by the trigger of 0001.
      insert into public.sessions (
        id, study_id, participant_id, sequence_number, status, experiment_date, age_months,
        researcher_member_id, protocol_version, assigned_order, participation,
        completion_reason, interruption_reasons
      ) values (
        v_id, p_study_id, v_session.participant_id, v_session.sequence_number, v_session.status,
        v_session.experiment_date, v_session.age_months, v_session.researcher_member_id,
        v_session.protocol_version, v_session.assigned_order, v_session.participation,
        v_session.completion_reason, v_session.interruption_reasons
      );
      v_created_sessions := v_created_sessions || v_id;

    elsif v_entity = 'session' and v_kind = 'update' then
      v_session := jsonb_populate_record(null::public.sessions, v_values);
      update public.sessions as s set
        status = v_session.status,
        experiment_date = v_session.experiment_date,
        age_months = v_session.age_months,
        researcher_member_id = v_session.researcher_member_id,
        protocol_version = v_session.protocol_version,
        assigned_order = v_session.assigned_order,
        participation = v_session.participation,
        completion_reason = v_session.completion_reason,
        interruption_reasons = v_session.interruption_reasons
      where s.id = v_id and s.study_id = p_study_id and s.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- conditions
    elsif v_entity = 'condition' and v_kind = 'update' then
      v_condition := jsonb_populate_record(null::public.experimental_conditions, v_values);
      update public.experimental_conditions as c set
        story_id = v_condition.story_id,
        printed_language = v_condition.printed_language,
        presentation_order = v_condition.presentation_order,
        participation = v_condition.participation,
        spreads_presented = v_condition.spreads_presented,
        interruption_reason = v_condition.interruption_reason
      where c.id = v_id and c.study_id = p_study_id and c.version = v_version;
      get diagnostics v_count = row_count;

    elsif v_entity = 'condition' and v_kind = 'initialize' then
      -- The observed values of a condition of a session created earlier in this
      -- same change set. The row was created by the database a moment ago, so it
      -- is identified by session and type instead of by a version.
      v_condition := jsonb_populate_record(null::public.experimental_conditions, v_values);
      if v_condition.session_id is null or not (v_condition.session_id = any (v_created_sessions)) then
        raise exception 'conditions can be initialised only for a session created in the same change set'
          using errcode = '22023';
      end if;
      update public.experimental_conditions as c set
        story_id = v_condition.story_id,
        printed_language = v_condition.printed_language,
        presentation_order = v_condition.presentation_order,
        participation = v_condition.participation,
        spreads_presented = v_condition.spreads_presented,
        interruption_reason = v_condition.interruption_reason
      where c.study_id = p_study_id
        and c.session_id = v_condition.session_id
        and c.condition_type = v_condition.condition_type;
      get diagnostics v_count = row_count;
      if v_count <> 1 then
        raise exception 'unknown condition type' using errcode = '22023';
      end if;

    -- ---------------------------------------------------------------- recordings
    elsif v_entity = 'recording' and v_kind = 'create' then
      v_recording := jsonb_populate_record(null::public.recordings, v_values);
      -- 0009: a create without a classification (for example from the Edge
      -- Function pupil-sync-recordings of Phase 10A) is "pending".
      insert into public.recordings (
        id, study_id, session_id, condition_id, pupil_cloud_recording_id, recorded_at,
        duration_seconds, availability, quality_review, mapping_status, aoi_status,
        quality_flags, classification_status, observed_story_id, observed_printed_language
      ) values (
        v_id, p_study_id, v_recording.session_id, v_recording.condition_id,
        v_recording.pupil_cloud_recording_id, v_recording.recorded_at,
        v_recording.duration_seconds, v_recording.availability, v_recording.quality_review,
        v_recording.mapping_status, v_recording.aoi_status, v_recording.quality_flags,
        coalesce(v_recording.classification_status, 'pending'),
        v_recording.observed_story_id, v_recording.observed_printed_language
      );

    elsif v_entity = 'recording' and v_kind = 'update' then
      v_recording := jsonb_populate_record(null::public.recordings, v_values);
      -- 0007: an update states the condition explicitly (NULL = not classified),
      -- so that a payload without the key cannot clear a classification.
      if not (v_values ? 'condition_id') then
        raise exception 'a recording update states its condition' using errcode = '22023';
      end if;
      -- The session and the start time stay as created; the composite foreign
      -- key keeps the condition in the session of the recording.
      update public.recordings as r set
        condition_id = v_recording.condition_id,
        pupil_cloud_recording_id = v_recording.pupil_cloud_recording_id,
        duration_seconds = v_recording.duration_seconds,
        availability = v_recording.availability,
        quality_review = v_recording.quality_review,
        mapping_status = v_recording.mapping_status,
        aoi_status = v_recording.aoi_status,
        quality_flags = v_recording.quality_flags,
        -- 0009: the classification review is written only when the update states
        -- it, all three columns together; an update without it (an earlier
        -- build) keeps them as they are. The check constraint
        -- recordings_classification_consistent keeps them consistent with the
        -- condition.
        classification_status = case when v_values ? 'classification_status'
          then v_recording.classification_status else r.classification_status end,
        observed_story_id = case when v_values ? 'classification_status'
          then v_recording.observed_story_id else r.observed_story_id end,
        observed_printed_language = case when v_values ? 'classification_status'
          then v_recording.observed_printed_language else r.observed_printed_language end
      where r.id = v_id and r.study_id = p_study_id and r.version = v_version;
      get diagnostics v_count = row_count;

    elsif v_entity = 'recording' and v_kind = 'archive' then
      -- Removing a recording reference keeps the row: it is archived, which only
      -- an administrator may do (archive guard).
      update public.recordings as r set archived_at = now()
      where r.id = v_id and r.study_id = p_study_id and r.version = v_version
        and r.archived_at is null;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- questionnaires
    elsif v_entity = 'questionnaire' and v_kind = 'create' then
      v_questionnaire := jsonb_populate_record(null::public.questionnaires, v_values);
      insert into public.questionnaires (
        id, study_id, participant_id, session_id, questionnaire_type, questionnaire_version,
        status, completed_on, vocabulary_score, grammatical_complexity_score, language_use_score
      ) values (
        v_id, p_study_id, v_questionnaire.participant_id, v_questionnaire.session_id,
        v_questionnaire.questionnaire_type, v_questionnaire.questionnaire_version,
        v_questionnaire.status, v_questionnaire.completed_on, v_questionnaire.vocabulary_score,
        v_questionnaire.grammatical_complexity_score, v_questionnaire.language_use_score
      );

    elsif v_entity = 'questionnaire' and v_kind = 'update' then
      v_questionnaire := jsonb_populate_record(null::public.questionnaires, v_values);
      update public.questionnaires as q set
        questionnaire_version = v_questionnaire.questionnaire_version,
        status = v_questionnaire.status,
        completed_on = v_questionnaire.completed_on,
        vocabulary_score = v_questionnaire.vocabulary_score,
        grammatical_complexity_score = v_questionnaire.grammatical_complexity_score,
        language_use_score = v_questionnaire.language_use_score
      where q.id = v_id and q.study_id = p_study_id and q.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- tasks
    elsif v_entity = 'task' and v_kind = 'create' then
      v_task := jsonb_populate_record(null::public.tasks, v_values);
      insert into public.tasks (
        id, study_id, title, category, status, due_on, assignee_member_id, participant_id,
        recording_id
      ) values (
        v_id, p_study_id, v_task.title, v_task.category, v_task.status, v_task.due_on,
        v_task.assignee_member_id, v_task.participant_id, v_task.recording_id
      );

    elsif v_entity = 'task' and v_kind = 'update' then
      v_task := jsonb_populate_record(null::public.tasks, v_values);
      update public.tasks as t set
        title = v_task.title,
        category = v_task.category,
        status = v_task.status,
        due_on = v_task.due_on,
        assignee_member_id = v_task.assignee_member_id,
        participant_id = v_task.participant_id,
        recording_id = v_task.recording_id
      where t.id = v_id and t.study_id = p_study_id and t.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- page-turn codings (0008)
    elsif v_entity = 'page_turn_coding' and v_kind = 'create' then
      v_coding := jsonb_populate_record(null::public.page_turn_codings, v_values);
      -- 0010: start_captured and assistance (coding version 2). reviewed_at is
      -- set by the review guard, never by the request.
      insert into public.page_turn_codings (
        id, study_id, condition_id, recording_id, direction, presented_open_at_middle,
        first_turn_time_ms, coder_member_id, coding_version, coded_on, start_captured,
        assistance
      ) values (
        v_id, p_study_id, v_coding.condition_id, v_coding.recording_id, v_coding.direction,
        v_coding.presented_open_at_middle, v_coding.first_turn_time_ms, v_coding.coder_member_id,
        v_coding.coding_version, v_coding.coded_on, v_coding.start_captured, v_coding.assistance
      );

    elsif v_entity = 'page_turn_coding' and v_kind = 'update' then
      v_coding := jsonb_populate_record(null::public.page_turn_codings, v_values);
      if jsonb_typeof(v_values -> 'archived') is distinct from 'boolean' then
        raise exception 'a page-turn coding update states whether the record is archived'
          using errcode = '22023';
      end if;
      -- The condition and the coding version stay as created (protect trigger).
      update public.page_turn_codings as k set
        recording_id = v_coding.recording_id,
        direction = v_coding.direction,
        presented_open_at_middle = v_coding.presented_open_at_middle,
        first_turn_time_ms = v_coding.first_turn_time_ms,
        coder_member_id = v_coding.coder_member_id,
        coded_on = v_coding.coded_on,
        -- 0010: written only when the update states them (an earlier build keeps
        -- them); the check constraint requires them from coding version 2.
        start_captured = case when v_values ? 'start_captured'
          then v_coding.start_captured else k.start_captured end,
        assistance = case when v_values ? 'assistance'
          then v_coding.assistance else k.assistance end,
        -- The archive guard sets the time and actor and requires an administrator
        -- when the archive state changes.
        archived_at = case
          when (v_values ->> 'archived')::boolean then coalesce(k.archived_at, now())
          else null
        end
      where k.id = v_id and k.study_id = p_study_id and k.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- H3 decisions (0010)
    elsif v_entity = 'h3_decision' and v_kind = 'create' then
      v_decision := jsonb_populate_record(null::public.h3_decisions, v_values);
      -- decided_at is set by the guard; decided_by_member_id must be the caller.
      insert into public.h3_decisions (
        id, study_id, participant_id, outcome, coding_id, reason, decided_by_member_id
      ) values (
        v_id, p_study_id, v_decision.participant_id, v_decision.outcome, v_decision.coding_id,
        v_decision.reason, v_decision.decided_by_member_id
      );

    elsif v_entity = 'h3_decision' and v_kind = 'update' then
      v_decision := jsonb_populate_record(null::public.h3_decisions, v_values);
      if jsonb_typeof(v_values -> 'archived') is distinct from 'boolean' then
        raise exception 'an H3 decision update states whether the record is archived'
          using errcode = '22023';
      end if;
      -- The child stays as created (protect trigger). A correction is a new
      -- decision of the caller, at the time of the save.
      update public.h3_decisions as d set
        outcome = v_decision.outcome,
        coding_id = v_decision.coding_id,
        reason = v_decision.reason,
        decided_by_member_id = v_decision.decided_by_member_id,
        archived_at = case
          when (v_values ->> 'archived')::boolean then coalesce(d.archived_at, now())
          else null
        end
      where d.id = v_id and d.study_id = p_study_id and d.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- stimulus editions (0011)
    elsif v_entity = 'stimulus_edition' and v_kind = 'create' then
      v_edition := jsonb_populate_record(null::public.stimulus_editions, v_values);
      insert into public.stimulus_editions (
        id, study_id, story_id, printed_language, edition_code
      ) values (
        v_id, p_study_id, v_edition.story_id, v_edition.printed_language, v_edition.edition_code
      );

    elsif v_entity = 'stimulus_edition' and v_kind = 'update' then
      if jsonb_typeof(v_values -> 'archived') is distinct from 'boolean' then
        raise exception 'an edition update states whether the record is archived'
          using errcode = '22023';
      end if;
      -- The story, language and code stay as created (protect trigger); only the
      -- archive state changes, which the archive guard allows administrators only.
      update public.stimulus_editions as e set
        archived_at = case
          when (v_values ->> 'archived')::boolean then coalesce(e.archived_at, now())
          else null
        end
      where e.id = v_id and e.study_id = p_study_id and e.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- reference images (0011)
    elsif v_entity = 'reference_image' and v_kind = 'create' then
      -- A revision is created only; there is no update branch. Metadata and the
      -- SHA-256 only: no image, file name or path is ever sent.
      v_image := jsonb_populate_record(null::public.reference_images, v_values);
      insert into public.reference_images (
        id, study_id, edition_id, sequence_position, image_kind, revision, content_sha256,
        width_px, height_px, byte_size, page_label
      ) values (
        v_id, p_study_id, v_image.edition_id, v_image.sequence_position, v_image.image_kind,
        v_image.revision, v_image.content_sha256, v_image.width_px, v_image.height_px,
        v_image.byte_size, v_image.page_label
      );

    -- ---------------------------------------------------------------- spread segments (0011)
    elsif v_entity = 'spread_segment' and v_kind = 'create' then
      v_segment := jsonb_populate_record(null::public.spread_segments, v_values);
      -- reviewed_at is set by the guard; reviewer_member_id must be the caller.
      -- The timebase is fixed (scene_video_ms) and not taken from the request.
      insert into public.spread_segments (
        id, study_id, recording_id, reference_image_id, start_ms, end_ms, reviewer_member_id
      ) values (
        v_id, p_study_id, v_segment.recording_id, v_segment.reference_image_id,
        v_segment.start_ms, v_segment.end_ms, v_segment.reviewer_member_id
      );

    elsif v_entity = 'spread_segment' and v_kind = 'update' then
      v_segment := jsonb_populate_record(null::public.spread_segments, v_values);
      if jsonb_typeof(v_values -> 'archived') is distinct from 'boolean' then
        raise exception 'a segment update states whether the record is archived'
          using errcode = '22023';
      end if;
      -- The recording stays as created (protect trigger). A correction is a
      -- review of the caller, at the time of the save.
      update public.spread_segments as g set
        reference_image_id = v_segment.reference_image_id,
        start_ms = v_segment.start_ms,
        end_ms = v_segment.end_ms,
        reviewer_member_id = v_segment.reviewer_member_id,
        archived_at = case
          when (v_values ->> 'archived')::boolean then coalesce(g.archived_at, now())
          else null
        end
      where g.id = v_id and g.study_id = p_study_id and g.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- analysis runs (0012)
    elsif v_entity = 'analysis_run' and v_kind = 'create' then
      v_run := jsonb_populate_record(null::public.analysis_runs, v_values);
      -- decided_at is set by the guard; decided_by_member_id must be the caller.
      insert into public.analysis_runs (
        id, study_id, code, duration_unit, start_unit, metrics_unit, fixation_columns,
        metrics_columns, cdi_scoring_verified, decided_by_member_id
      ) values (
        v_id, p_study_id, v_run.code, v_run.duration_unit, v_run.start_unit, v_run.metrics_unit,
        coalesce(v_run.fixation_columns, '{}'::jsonb), coalesce(v_run.metrics_columns, '{}'::jsonb),
        coalesce(v_run.cdi_scoring_verified, false), v_run.decided_by_member_id
      );

    elsif v_entity = 'analysis_run' and v_kind = 'update' then
      v_run := jsonb_populate_record(null::public.analysis_runs, v_values);
      if jsonb_typeof(v_values -> 'archived') is distinct from 'boolean' then
        raise exception 'an analysis run update states whether the record is archived'
          using errcode = '22023';
      end if;
      -- The code stays as created (protect trigger). The archive guard requires an
      -- administrator when the archive state changes.
      update public.analysis_runs as a set
        duration_unit = v_run.duration_unit,
        start_unit = v_run.start_unit,
        metrics_unit = v_run.metrics_unit,
        fixation_columns = coalesce(v_run.fixation_columns, '{}'::jsonb),
        metrics_columns = coalesce(v_run.metrics_columns, '{}'::jsonb),
        cdi_scoring_verified = coalesce(v_run.cdi_scoring_verified, false),
        decided_by_member_id = v_run.decided_by_member_id,
        archived_at = case
          when (v_values ->> 'archived')::boolean then coalesce(a.archived_at, now())
          else null
        end
      where a.id = v_id and a.study_id = p_study_id and a.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- analysis source files (0012)
    elsif v_entity = 'analysis_source_file' and v_kind = 'create' then
      -- Created only: a recorded file never changes. Hash, kind, size and rows only.
      v_source := jsonb_populate_record(null::public.analysis_source_files, v_values);
      insert into public.analysis_source_files (
        id, study_id, run_id, sha256, file_kind, byte_size, row_count, group_sha256,
        decided_by_member_id
      ) values (
        v_id, p_study_id, v_source.run_id, v_source.sha256, v_source.file_kind, v_source.byte_size,
        v_source.row_count, v_source.group_sha256, v_source.decided_by_member_id
      );

    -- ---------------------------------------------------------------- AOI versions (0012)
    elsif v_entity = 'analysis_aoi_version' and v_kind = 'create' then
      -- Created only: a changed AOI definition is a new version.
      v_aoi := jsonb_populate_record(null::public.analysis_aoi_versions, v_values);
      insert into public.analysis_aoi_versions (
        id, study_id, reference_image_id, code, decided_by_member_id
      ) values (
        v_id, p_study_id, v_aoi.reference_image_id, v_aoi.code, v_aoi.decided_by_member_id
      );

    -- ---------------------------------------------------------------- label assignments (0012)
    elsif v_entity = 'analysis_label_assignment' and v_kind = 'create' then
      v_label := jsonb_populate_record(null::public.analysis_label_assignments, v_values);
      insert into public.analysis_label_assignments (
        id, study_id, run_id, label_kind, label_sha256, assignment, decided_by_member_id
      ) values (
        v_id, p_study_id, v_label.run_id, v_label.label_kind, v_label.label_sha256,
        v_label.assignment, v_label.decided_by_member_id
      );

    elsif v_entity = 'analysis_label_assignment' and v_kind = 'update' then
      v_label := jsonb_populate_record(null::public.analysis_label_assignments, v_values);
      -- The run, kind and label stay as created (protect trigger).
      update public.analysis_label_assignments as l set
        assignment = v_label.assignment,
        decided_by_member_id = v_label.decided_by_member_id
      where l.id = v_id and l.study_id = p_study_id and l.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- reference confirmations (0012)
    elsif v_entity = 'analysis_reference_confirmation' and v_kind = 'create' then
      v_confirmation := jsonb_populate_record(null::public.analysis_reference_confirmations, v_values);
      insert into public.analysis_reference_confirmations (
        id, study_id, run_id, group_sha256, reference_image_id, basis, export_image_sha256,
        decided_by_member_id
      ) values (
        v_id, p_study_id, v_confirmation.run_id, v_confirmation.group_sha256,
        v_confirmation.reference_image_id, v_confirmation.basis, v_confirmation.export_image_sha256,
        v_confirmation.decided_by_member_id
      );

    elsif v_entity = 'analysis_reference_confirmation' and v_kind = 'update' then
      v_confirmation := jsonb_populate_record(null::public.analysis_reference_confirmations, v_values);
      -- The run and the folder stay as created (protect trigger).
      update public.analysis_reference_confirmations as f set
        reference_image_id = v_confirmation.reference_image_id,
        basis = v_confirmation.basis,
        export_image_sha256 = v_confirmation.export_image_sha256,
        decided_by_member_id = v_confirmation.decided_by_member_id
      where f.id = v_id and f.study_id = p_study_id and f.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- section reviews (0012)
    elsif v_entity = 'analysis_section_review' and v_kind = 'create' then
      v_review := jsonb_populate_record(null::public.analysis_section_reviews, v_values);
      insert into public.analysis_section_reviews (
        id, study_id, run_id, section_sha256, logical_sha256, origin, group_sha256, recording_id,
        session_id, condition_id, printed_language, decision, reason_code, reference_image_id,
        aoi_version_id, source_file_sha256s, label_sha256s, context_sha256, configuration_sha256,
        data_sha256, row_count, quarantined_row_count, print_ms, print_count, illustration_ms,
        illustration_count, other_print_ms, other_print_count, other_page_ms, other_page_count,
        off_book_ms, off_book_count, mapping_missing_ms, mapping_missing_count, unknown_ms,
        unknown_count, flag_codes, quarantine_codes, decided_by_member_id
      ) values (
        v_id, p_study_id, v_review.run_id, v_review.section_sha256, v_review.logical_sha256,
        v_review.origin, v_review.group_sha256, v_review.recording_id, v_review.session_id,
        v_review.condition_id, v_review.printed_language, v_review.decision, v_review.reason_code,
        v_review.reference_image_id, v_review.aoi_version_id, v_review.source_file_sha256s,
        coalesce(v_review.label_sha256s, '{}'), v_review.context_sha256,
        v_review.configuration_sha256, v_review.data_sha256, v_review.row_count,
        v_review.quarantined_row_count, v_review.print_ms, v_review.print_count,
        v_review.illustration_ms, v_review.illustration_count, v_review.other_print_ms,
        v_review.other_print_count, v_review.other_page_ms, v_review.other_page_count,
        v_review.off_book_ms, v_review.off_book_count, v_review.mapping_missing_ms,
        v_review.mapping_missing_count, v_review.unknown_ms, v_review.unknown_count,
        coalesce(v_review.flag_codes, '{}'), coalesce(v_review.quarantine_codes, '{}'),
        v_review.decided_by_member_id
      );

    elsif v_entity = 'analysis_section_review' and v_kind = 'update' then
      v_review := jsonb_populate_record(null::public.analysis_section_reviews, v_values);
      -- The run, the section and its recording stay as created (protect trigger).
      -- A new decision is a decision of the caller, at the time of the save.
      update public.analysis_section_reviews as s set
        session_id = v_review.session_id,
        condition_id = v_review.condition_id,
        printed_language = v_review.printed_language,
        decision = v_review.decision,
        reason_code = v_review.reason_code,
        reference_image_id = v_review.reference_image_id,
        aoi_version_id = v_review.aoi_version_id,
        source_file_sha256s = v_review.source_file_sha256s,
        label_sha256s = coalesce(v_review.label_sha256s, '{}'),
        context_sha256 = v_review.context_sha256,
        configuration_sha256 = v_review.configuration_sha256,
        data_sha256 = v_review.data_sha256,
        row_count = v_review.row_count,
        quarantined_row_count = v_review.quarantined_row_count,
        print_ms = v_review.print_ms,
        print_count = v_review.print_count,
        illustration_ms = v_review.illustration_ms,
        illustration_count = v_review.illustration_count,
        other_print_ms = v_review.other_print_ms,
        other_print_count = v_review.other_print_count,
        other_page_ms = v_review.other_page_ms,
        other_page_count = v_review.other_page_count,
        off_book_ms = v_review.off_book_ms,
        off_book_count = v_review.off_book_count,
        mapping_missing_ms = v_review.mapping_missing_ms,
        mapping_missing_count = v_review.mapping_missing_count,
        unknown_ms = v_review.unknown_ms,
        unknown_count = v_review.unknown_count,
        flag_codes = coalesce(v_review.flag_codes, '{}'),
        quarantine_codes = coalesce(v_review.quarantine_codes, '{}'),
        decided_by_member_id = v_review.decided_by_member_id
      where s.id = v_id and s.study_id = p_study_id and s.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- session choices (0012)
    elsif v_entity = 'analysis_session_choice' and v_kind = 'create' then
      v_choice := jsonb_populate_record(null::public.analysis_session_choices, v_values);
      insert into public.analysis_session_choices (
        id, study_id, run_id, participant_id, session_id, decided_by_member_id
      ) values (
        v_id, p_study_id, v_choice.run_id, v_choice.participant_id, v_choice.session_id,
        v_choice.decided_by_member_id
      );

    elsif v_entity = 'analysis_session_choice' and v_kind = 'update' then
      v_choice := jsonb_populate_record(null::public.analysis_session_choices, v_values);
      -- The run and the child stay as created (protect trigger).
      update public.analysis_session_choices as k set
        session_id = v_choice.session_id,
        decided_by_member_id = v_choice.decided_by_member_id
      where k.id = v_id and k.study_id = p_study_id and k.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- analysis exports (0012)
    elsif v_entity = 'analysis_export' and v_kind = 'create' then
      -- Created only, by an administrator while the study's switch is on (guard
      -- and insert policy). exported_at is set by the guard.
      v_export := jsonb_populate_record(null::public.analysis_exports, v_values);
      insert into public.analysis_exports (
        id, study_id, run_id, analysis_state_sha256, spec_version, file_names, file_sha256s,
        file_row_counts, warning_codes, warning_counts, child_count, h1_count, h2_count, h3_count,
        exported_by_member_id
      ) values (
        v_id, p_study_id, v_export.run_id, v_export.analysis_state_sha256, v_export.spec_version,
        v_export.file_names, v_export.file_sha256s, v_export.file_row_counts,
        coalesce(v_export.warning_codes, '{}'), coalesce(v_export.warning_counts, '{}'),
        v_export.child_count, v_export.h1_count, v_export.h2_count, v_export.h3_count,
        v_export.exported_by_member_id
      );

    else
      raise exception 'unknown operation' using errcode = '22023';
    end if;

    -- An update or archive that changed no row: either someone else saved the
    -- record first (version conflict), or the record is not in this study.
    if v_kind in ('update', 'archive') and v_count = 0 then
      v_exists := case v_entity
        when 'participant' then exists (
          select 1 from public.participants as x where x.id = v_id and x.study_id = p_study_id)
        when 'session' then exists (
          select 1 from public.sessions as x where x.id = v_id and x.study_id = p_study_id)
        when 'condition' then exists (
          select 1 from public.experimental_conditions as x where x.id = v_id and x.study_id = p_study_id)
        when 'recording' then exists (
          select 1 from public.recordings as x where x.id = v_id and x.study_id = p_study_id)
        when 'questionnaire' then exists (
          select 1 from public.questionnaires as x where x.id = v_id and x.study_id = p_study_id)
        when 'task' then exists (
          select 1 from public.tasks as x where x.id = v_id and x.study_id = p_study_id)
        when 'page_turn_coding' then exists (
          select 1 from public.page_turn_codings as x where x.id = v_id and x.study_id = p_study_id)
        when 'h3_decision' then exists (
          select 1 from public.h3_decisions as x where x.id = v_id and x.study_id = p_study_id)
        when 'stimulus_edition' then exists (
          select 1 from public.stimulus_editions as x where x.id = v_id and x.study_id = p_study_id)
        when 'spread_segment' then exists (
          select 1 from public.spread_segments as x where x.id = v_id and x.study_id = p_study_id)
        when 'analysis_run' then exists (
          select 1 from public.analysis_runs as x where x.id = v_id and x.study_id = p_study_id)
        when 'analysis_label_assignment' then exists (
          select 1 from public.analysis_label_assignments as x where x.id = v_id and x.study_id = p_study_id)
        when 'analysis_reference_confirmation' then exists (
          select 1 from public.analysis_reference_confirmations as x where x.id = v_id and x.study_id = p_study_id)
        when 'analysis_section_review' then exists (
          select 1 from public.analysis_section_reviews as x where x.id = v_id and x.study_id = p_study_id)
        when 'analysis_session_choice' then exists (
          select 1 from public.analysis_session_choices as x where x.id = v_id and x.study_id = p_study_id)
        else false
      end;
      if v_exists then
        raise exception 'version conflict: the record was changed by someone else'
          using errcode = 'RLC01', detail = v_entity || ':' || v_id::text;
      end if;
      raise exception 'record not found in this study'
        using errcode = 'RLN01', detail = v_entity || ':' || v_id::text;
    end if;
  end loop;
end;
$$;

comment on function public.save_study_changes(uuid, jsonb) is
  'Applies the rows of one user action in one transaction, under the caller''s own rights (RLS). Create, update and archive only; versioned updates. 0007: recorded_at on create, condition_id on update. 0008: page-turn codings. 0009: classification review of recordings. 0010: page-turn observations (coding version 2) and H3 decisions. 0011: stimulus editions, reference image revisions (create only) and spread segments. 0012: analysis runs, source files and AOI versions (create only), label assignments, reference confirmations, section reviews, session choices and analysis exports (create only, administrators while enabled).';

-- CREATE OR REPLACE keeps the existing privileges; they are stated again so
-- that this file is correct on its own.
revoke all on function public.save_study_changes(uuid, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.save_study_changes(uuid, jsonb) to authenticated;

notify pgrst, 'reload schema';

-- ############################################################################
-- ## 0013_aoi_geometry.sql
-- ############################################################################

-- =============================================================================
-- Reading Lab – migration 0013: AOI geometry of the reference images (Phase 16)
-- =============================================================================
-- Requires migrations 0001–0012. Adds one table (public.aoi_sets) with its
-- policies, grants, triggers and audit, two trigger functions, and redefines
-- the transactional save function. No existing row is rewritten, so no
-- preflight query is needed.
--
-- Why (Phase 16, docs/data-model.md, "AOI geometry")
--   A researcher draws areas of interest (AOI) on a reference image revision of
--   the stimulus library: narrative print, illustration, print inside an
--   illustration, another area of the page, or an area to ignore. A set is one
--   version of the geometry of one reference image revision. It is bound to
--   the image by the image's SHA-256, width and height, which are stored with
--   it and must equal the revision's. The image itself is never stored here or
--   anywhere else; only metadata and hashes are kept (as in migration 0011).
--
--   aoi_sets   one version of the AOI geometry of one reference image
--              revision: its number, status, the image binding, the regions
--              (exact integer pixel vertices and the same points normalised
--              to 9 decimals), the explicit resolutions of overlaps between
--              regions of different categories, the SHA-256 of the canonical
--              geometry, and who edited, reviewed and approved it and when.
--
--   Status: draft → reviewed → approved → superseded. A reviewed set returns
--   to draft when its geometry changes or on request. The geometry of an
--   approved set never changes: a change is a new version, and approving it
--   marks the previous approved set of the image superseded in the same
--   transaction (checked at commit). A superseded set never changes. At most
--   one approved set and one open set (draft or reviewed, not archived) per
--   image. Only a draft or reviewed set is archived (administrators); an
--   archived set is never restored or changed. Nothing is deleted.
--
--   The author of every step is the caller and every time is set by the
--   database. The structure of the geometry is validated here (identifiers,
--   categories, shapes, integer vertices inside the image, the normalised
--   values, rectangle corners, resolution pairs); whether a polygon is simple,
--   whether resolved regions overlap, cycles between resolutions and the
--   canonical hash are checked by the application (services/aoiGeometry.ts)
--   before every save and again whenever a set is read.
--
-- Errors: 42501 for a step on behalf of another member, a change of an
-- approved, superseded or archived set, or of a fixed column; 23514 for a
-- geometry that is not well formed, an image binding that differs from the
-- reference image, a version number out of sequence or a transition that is
-- not allowed; 23505 for a second approved or open set of an image, or a
-- second set with the same number; otherwise as 0004.
-- =============================================================================


-- ---------------------------------------------------------------- AOI sets

create table public.aoi_sets (
  id uuid primary key default gen_random_uuid(),
  study_id uuid not null references public.studies (id),
  reference_image_id uuid not null,
  -- Sequential per reference image revision, from 1.
  version_number integer not null,
  status text not null default 'draft',
  -- The binding to the reference image revision (equal to its row).
  image_sha256 text not null,
  image_width_px integer not null,
  image_height_px integer not null,
  -- [{ id, category, shape, points: [{x, y}], normalized: [{x, y}] }]
  regions jsonb not null default '[]'::jsonb,
  -- [{ regionA, regionB, winner }]
  resolutions jsonb not null default '[]'::jsonb,
  geometry_sha256 text not null,
  based_on_set_id uuid,
  created_by_member_id uuid not null,
  edited_by_member_id uuid not null,
  edited_at timestamptz not null default now(),
  reviewed_by_member_id uuid,
  reviewed_at timestamptz,
  approved_by_member_id uuid,
  approved_at timestamptz,
  superseded_by_set_id uuid,
  superseded_at timestamptz,
  archived_at timestamptz,
  archived_by uuid references public.profiles (id),
  created_at timestamptz not null default now(),
  created_by uuid references public.profiles (id),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles (id),
  version integer not null default 1,
  constraint aoi_sets_image_fkey
    foreign key (study_id, reference_image_id)
    references public.reference_images (study_id, id),
  constraint aoi_sets_creator_fkey
    foreign key (study_id, created_by_member_id)
    references public.study_members (study_id, id),
  constraint aoi_sets_editor_fkey
    foreign key (study_id, edited_by_member_id)
    references public.study_members (study_id, id),
  constraint aoi_sets_reviewer_fkey
    foreign key (study_id, reviewed_by_member_id)
    references public.study_members (study_id, id),
  constraint aoi_sets_approver_fkey
    foreign key (study_id, approved_by_member_id)
    references public.study_members (study_id, id),
  constraint aoi_sets_version_number_positive check (version_number >= 1),
  constraint aoi_sets_status_valid check (status in ('draft', 'reviewed', 'approved', 'superseded')),
  constraint aoi_sets_image_sha256_valid check (image_sha256 ~ '^[0-9a-f]{64}$'),
  constraint aoi_sets_geometry_sha256_valid check (geometry_sha256 ~ '^[0-9a-f]{64}$'),
  constraint aoi_sets_image_size_valid check (
    image_width_px between 1 and 16384 and image_height_px between 1 and 16384
  ),
  constraint aoi_sets_geometry_arrays check (
    jsonb_typeof(regions) = 'array'
    and jsonb_array_length(regions) <= 300
    and jsonb_typeof(resolutions) = 'array'
  ),
  constraint aoi_sets_status_consistent check (
    (status = 'draft'
      and reviewed_by_member_id is null and reviewed_at is null
      and approved_by_member_id is null and approved_at is null
      and superseded_by_set_id is null and superseded_at is null)
    or (status = 'reviewed'
      and reviewed_by_member_id is not null and reviewed_at is not null
      and approved_by_member_id is null and approved_at is null
      and superseded_by_set_id is null and superseded_at is null)
    or (status = 'approved'
      and reviewed_by_member_id is not null and reviewed_at is not null
      and approved_by_member_id is not null and approved_at is not null
      and superseded_by_set_id is null and superseded_at is null
      and archived_at is null)
    or (status = 'superseded'
      and reviewed_by_member_id is not null and reviewed_at is not null
      and approved_by_member_id is not null and approved_at is not null
      and superseded_by_set_id is not null and superseded_at is not null
      and archived_at is null)
  ),
  constraint aoi_sets_links_valid check (
    based_on_set_id is distinct from id and superseded_by_set_id is distinct from id
  ),
  constraint aoi_sets_version_positive check (version >= 1),
  constraint aoi_sets_version_number_unique unique (study_id, reference_image_id, version_number),
  constraint aoi_sets_study_id_id_key unique (study_id, id)
);

alter table public.aoi_sets
  add constraint aoi_sets_based_on_fkey
    foreign key (study_id, based_on_set_id)
    references public.aoi_sets (study_id, id),
  add constraint aoi_sets_superseded_by_fkey
    foreign key (study_id, superseded_by_set_id)
    references public.aoi_sets (study_id, id);

comment on table public.aoi_sets is
  'Versions of the AOI geometry of a reference image revision: exact integer pixel vertices, normalised points, overlap resolutions, the image binding (SHA-256, width, height), the canonical geometry hash and the review trail. Never the image.';

alter table public.aoi_sets enable row level security;

-- At most one approved and one open set per reference image revision.
create unique index aoi_sets_one_approved
  on public.aoi_sets (study_id, reference_image_id)
  where status = 'approved';
create unique index aoi_sets_one_open
  on public.aoi_sets (study_id, reference_image_id)
  where status in ('draft', 'reviewed') and archived_at is null;

-- The rules of a version: binding, numbering, transitions, authors, times and
-- the structure of the geometry. Runs with the rights of the caller.
create function private.guard_aoi_set()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_is_api_request boolean := current_user in ('authenticated', 'anon');
  v_bookkeeping constant text[] := array[
    'status', 'superseded_by_set_id', 'superseded_at',
    'archived_at', 'archived_by', 'created_at', 'created_by', 'updated_at', 'updated_by', 'version'
  ];
  v_image public.reference_images;
  v_geometry_changed boolean;
  v_transition text;
  v_region jsonb;
  v_point jsonb;
  v_normal jsonb;
  v_resolution jsonb;
  v_ids text[] := '{}';
  v_pairs text[] := '{}';
  v_id text;
  v_shape text;
  v_count integer;
  v_index integer;
  v_x numeric;
  v_y numeric;
  v_first_x numeric;
  v_first_y numeric;
  v_a text;
  v_b text;
begin
  -- ------------------------------------------------------------ frozen versions
  if tg_op = 'UPDATE' then
    if old.archived_at is not null then
      raise exception 'an archived AOI set does not change' using errcode = '42501';
    end if;
    if old.status = 'superseded' then
      raise exception 'a superseded AOI set does not change' using errcode = '42501';
    end if;
    if old.status = 'approved' then
      -- The one step of an approved set: superseded by a newer version of the
      -- same image, with nothing else changed.
      if new.status <> 'superseded'
         or (to_jsonb(new) - v_bookkeeping) is distinct from (to_jsonb(old) - v_bookkeeping) then
        raise exception 'an approved AOI set does not change' using errcode = '42501';
      end if;
      if not exists (
        select 1 from public.aoi_sets as s
        where s.study_id = new.study_id
          and s.id = new.superseded_by_set_id
          and s.reference_image_id = new.reference_image_id
          and s.version_number > new.version_number
          and s.status in ('reviewed', 'approved')
          and s.archived_at is null
      ) then
        raise exception 'an AOI set is superseded by a newer version of the same image'
          using errcode = '23514';
      end if;
      new.superseded_at := now();
      return new;
    end if;
  end if;

  -- ------------------------------------------------------------ binding and numbering
  if tg_op = 'INSERT' then
    select * into v_image from public.reference_images as r
    where r.study_id = new.study_id and r.id = new.reference_image_id;
    if not found
       or v_image.content_sha256 <> new.image_sha256
       or v_image.width_px <> new.image_width_px
       or v_image.height_px <> new.image_height_px then
      raise exception 'an AOI set is bound to its reference image revision' using errcode = '23514';
    end if;
    if new.status <> 'draft' or new.archived_at is not null then
      raise exception 'a new AOI set is an active draft' using errcode = '23514';
    end if;
    if new.version_number <> coalesce((
      select max(s.version_number) from public.aoi_sets as s
      where s.study_id = new.study_id and s.reference_image_id = new.reference_image_id
    ), 0) + 1 then
      raise exception 'AOI set versions are numbered in sequence' using errcode = '23514';
    end if;
    if new.based_on_set_id is not null and not exists (
      select 1 from public.aoi_sets as s
      where s.study_id = new.study_id
        and s.id = new.based_on_set_id
        and s.reference_image_id = new.reference_image_id
    ) then
      raise exception 'an AOI set is based on a version of the same image' using errcode = '23514';
    end if;
    if v_is_api_request and not exists (
      select 1 from public.study_members as m
      where m.study_id = new.study_id
        and m.id = new.created_by_member_id
        and m.user_id = (select auth.uid())
        and m.status = 'active'
    ) then
      raise exception 'an AOI set is created by the signed-in member' using errcode = '42501';
    end if;
    new.reviewed_at := null;
    new.approved_at := null;
    new.superseded_at := null;
    v_geometry_changed := true;
  else
    v_geometry_changed := (new.regions, new.resolutions, new.geometry_sha256)
      is distinct from (old.regions, old.resolutions, old.geometry_sha256);

    -- ---------------------------------------------------------- transitions
    if new.archived_at is not null then
      -- Archiving (guard_archive requires an administrator) changes nothing else.
      if new.status <> old.status or v_geometry_changed
         or (new.edited_by_member_id, new.reviewed_by_member_id, new.approved_by_member_id)
            is distinct from (old.edited_by_member_id, old.reviewed_by_member_id, old.approved_by_member_id) then
        raise exception 'archiving an AOI set changes nothing else' using errcode = '23514';
      end if;
      return new;
    end if;

    v_transition := old.status || '>' || new.status;
    if v_transition not in ('draft>draft', 'draft>reviewed', 'reviewed>draft', 'reviewed>approved') then
      raise exception 'this AOI set status change is not allowed' using errcode = '23514';
    end if;
    if v_geometry_changed and new.status <> 'draft' then
      raise exception 'a changed AOI geometry is a draft' using errcode = '23514';
    end if;

    if new.status = 'draft' then
      new.reviewed_at := null;
    elsif v_transition = 'draft>reviewed' then
      if v_is_api_request and not exists (
        select 1 from public.study_members as m
        where m.study_id = new.study_id
          and m.id = new.reviewed_by_member_id
          and m.user_id = (select auth.uid())
          and m.status = 'active'
      ) then
        raise exception 'an AOI set is reviewed by the signed-in member' using errcode = '42501';
      end if;
      new.reviewed_at := now();
    elsif v_transition = 'reviewed>approved' then
      if new.reviewed_by_member_id is distinct from old.reviewed_by_member_id then
        raise exception 'approving an AOI set keeps its review' using errcode = '23514';
      end if;
      if v_is_api_request and not exists (
        select 1 from public.study_members as m
        where m.study_id = new.study_id
          and m.id = new.approved_by_member_id
          and m.user_id = (select auth.uid())
          and m.status = 'active'
      ) then
        raise exception 'an AOI set is approved by the signed-in member' using errcode = '42501';
      end if;
      new.reviewed_at := old.reviewed_at;
      new.approved_at := now();
    end if;

    if not v_geometry_changed then
      if new.edited_by_member_id is distinct from old.edited_by_member_id then
        raise exception 'the editor changes only with the geometry' using errcode = '23514';
      end if;
      new.edited_at := old.edited_at;
      return new;
    end if;
  end if;

  -- ------------------------------------------------------------ the editor
  if v_is_api_request and not exists (
    select 1 from public.study_members as m
    where m.study_id = new.study_id
      and m.id = new.edited_by_member_id
      and m.user_id = (select auth.uid())
      and m.status = 'active'
  ) then
    raise exception 'an AOI geometry is edited by the signed-in member' using errcode = '42501';
  end if;
  new.edited_at := now();

  -- ------------------------------------------------------------ geometry structure
  for v_region in select r.value from jsonb_array_elements(new.regions) as r loop
    if jsonb_typeof(v_region) <> 'object'
       or (v_region - array['id', 'category', 'shape', 'points', 'normalized']) <> '{}'::jsonb
       or jsonb_typeof(v_region -> 'id') is distinct from 'string'
       or jsonb_typeof(v_region -> 'points') is distinct from 'array'
       or jsonb_typeof(v_region -> 'normalized') is distinct from 'array' then
      raise exception 'an AOI region is not well formed' using errcode = '23514';
    end if;
    v_id := v_region ->> 'id';
    v_shape := v_region ->> 'shape';
    if v_id !~ '^R[1-9][0-9]{0,3}$' or v_id = any (v_ids) then
      raise exception 'AOI region identifiers are unique' using errcode = '23514';
    end if;
    v_ids := v_ids || v_id;
    if (v_region ->> 'category') is null
       or (v_region ->> 'category') not in ('print', 'illustration', 'other_print', 'other_page', 'ignore')
       or v_shape is null or v_shape not in ('rectangle', 'polygon') then
      raise exception 'an AOI region has a known category and shape' using errcode = '23514';
    end if;
    v_count := jsonb_array_length(v_region -> 'points');
    if (v_shape = 'rectangle' and v_count <> 2)
       or (v_shape = 'polygon' and (v_count < 3 or v_count > 500))
       or jsonb_array_length(v_region -> 'normalized') <> v_count then
      raise exception 'an AOI region has the points of its shape' using errcode = '23514';
    end if;
    for v_index in 0 .. v_count - 1 loop
      v_point := v_region -> 'points' -> v_index;
      v_normal := v_region -> 'normalized' -> v_index;
      if jsonb_typeof(v_point) <> 'object' or jsonb_typeof(v_normal) <> 'object'
         or (v_point - array['x', 'y']) <> '{}'::jsonb or (v_normal - array['x', 'y']) <> '{}'::jsonb
         or jsonb_typeof(v_point -> 'x') is distinct from 'number'
         or jsonb_typeof(v_point -> 'y') is distinct from 'number'
         or jsonb_typeof(v_normal -> 'x') is distinct from 'number'
         or jsonb_typeof(v_normal -> 'y') is distinct from 'number' then
        raise exception 'an AOI point is not well formed' using errcode = '23514';
      end if;
      v_x := (v_point ->> 'x')::numeric;
      v_y := (v_point ->> 'y')::numeric;
      -- Vertices lie on pixel edges of the original image, inside it.
      if v_x <> trunc(v_x) or v_y <> trunc(v_y)
         or v_x < 0 or v_x > new.image_width_px or v_y < 0 or v_y > new.image_height_px then
        raise exception 'AOI vertices are whole pixels inside the image' using errcode = '23514';
      end if;
      if (v_normal ->> 'x')::numeric <> round(v_x / new.image_width_px, 9)
         or (v_normal ->> 'y')::numeric <> round(v_y / new.image_height_px, 9) then
        raise exception 'the normalised AOI points follow the pixel points' using errcode = '23514';
      end if;
      if v_index = 0 then
        v_first_x := v_x;
        v_first_y := v_y;
      elsif v_shape = 'rectangle' and (v_x <= v_first_x or v_y <= v_first_y) then
        raise exception 'a rectangle is stored by its top-left and bottom-right corners'
          using errcode = '23514';
      end if;
    end loop;
  end loop;

  for v_resolution in select r.value from jsonb_array_elements(new.resolutions) as r loop
    if jsonb_typeof(v_resolution) <> 'object'
       or (v_resolution - array['regionA', 'regionB', 'winner']) <> '{}'::jsonb
       or jsonb_typeof(v_resolution -> 'regionA') is distinct from 'string'
       or jsonb_typeof(v_resolution -> 'regionB') is distinct from 'string'
       or jsonb_typeof(v_resolution -> 'winner') is distinct from 'string' then
      raise exception 'an AOI overlap resolution is not well formed' using errcode = '23514';
    end if;
    v_a := v_resolution ->> 'regionA';
    v_b := v_resolution ->> 'regionB';
    if not (v_a = any (v_ids)) or not (v_b = any (v_ids))
       or substr(v_a, 2)::integer >= substr(v_b, 2)::integer
       or (v_resolution ->> 'winner') not in (v_a, v_b)
       or (v_a || '|' || v_b) = any (v_pairs) then
      raise exception 'an AOI overlap resolution names two regions of the set once'
        using errcode = '23514';
    end if;
    v_pairs := v_pairs || (v_a || '|' || v_b);
  end loop;
  return new;
end;
$$;

-- At commit: a superseded set names an approved (or later superseded) newer
-- version of the same image, so an approval and the supersession it causes are
-- saved together or not at all.
create function private.check_aoi_set_succession()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if not exists (
    select 1 from public.aoi_sets as s
    where s.study_id = new.study_id
      and s.id = new.superseded_by_set_id
      and s.reference_image_id = new.reference_image_id
      and s.version_number > new.version_number
      and s.status in ('approved', 'superseded')
  ) then
    raise exception 'a superseded AOI set names its approved successor' using errcode = '23514';
  end if;
  return null;
end;
$$;

create trigger aoi_sets_10_protect before update on public.aoi_sets
  for each row execute function private.protect_columns(
    'id', 'study_id', 'reference_image_id', 'version_number', 'image_sha256', 'image_width_px',
    'image_height_px', 'based_on_set_id', 'created_by_member_id'
  );
create trigger aoi_sets_20_guard before insert or update on public.aoi_sets
  for each row execute function private.guard_aoi_set();
create trigger aoi_sets_30_guard_archive before insert or update on public.aoi_sets
  for each row execute function private.guard_archive();
create trigger aoi_sets_90_stamp before insert or update on public.aoi_sets
  for each row execute function private.stamp_row();
create trigger aoi_sets_audit after insert or update or delete on public.aoi_sets
  for each row execute function private.write_audit();
create constraint trigger aoi_sets_95_succession after insert or update on public.aoi_sets
  deferrable initially deferred
  for each row when (new.status = 'superseded')
  execute function private.check_aoi_set_succession();

create policy aoi_sets_select_member on public.aoi_sets
  for select to authenticated
  using (study_id = any ((select private.readable_study_ids())::uuid[]));

create policy aoi_sets_insert_writer on public.aoi_sets
  for insert to authenticated
  with check (study_id = any ((select private.writable_study_ids())::uuid[]));

create policy aoi_sets_update_writer on public.aoi_sets
  for update to authenticated
  using (study_id = any ((select private.writable_study_ids())::uuid[]))
  with check (study_id = any ((select private.writable_study_ids())::uuid[]));

revoke all on table public.aoi_sets from public, anon, authenticated, service_role;
grant select, insert, update on table public.aoi_sets to authenticated;
grant select, insert, update on table public.aoi_sets to service_role;

revoke all on function private.guard_aoi_set() from public, anon, authenticated;
revoke all on function private.check_aoi_set_succession() from public, anon, authenticated;

-- ---------------------------------------------------------------- save function

create or replace function public.save_study_changes(p_study_id uuid, p_operations jsonb)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  c_max_operations constant integer := 2000;
  v_op jsonb;
  v_entity text;
  v_kind text;
  v_id uuid;
  v_version integer;
  v_values jsonb;
  v_count integer;
  v_exists boolean;
  v_created_sessions uuid[] := '{}';
  v_participant public.participants;
  v_session public.sessions;
  v_condition public.experimental_conditions;
  v_recording public.recordings;
  v_questionnaire public.questionnaires;
  v_task public.tasks;
  v_coding public.page_turn_codings;
  v_decision public.h3_decisions;
  v_edition public.stimulus_editions;
  v_image public.reference_images;
  v_segment public.spread_segments;
  v_run public.analysis_runs;
  v_source public.analysis_source_files;
  v_aoi public.analysis_aoi_versions;
  v_label public.analysis_label_assignments;
  v_confirmation public.analysis_reference_confirmations;
  v_review public.analysis_section_reviews;
  v_choice public.analysis_session_choices;
  v_export public.analysis_exports;
  v_aoi_set public.aoi_sets;
begin
  if p_study_id is null or p_operations is null or jsonb_typeof(p_operations) <> 'array' then
    raise exception 'malformed change set' using errcode = '22023';
  end if;
  if jsonb_array_length(p_operations) = 0 or jsonb_array_length(p_operations) > c_max_operations then
    raise exception 'a change set holds between 1 and % operations', c_max_operations
      using errcode = '22023';
  end if;

  -- The role comes from the membership in the database, never from the request.
  if not (p_study_id = any ((select private.writable_study_ids())::uuid[])) then
    raise exception 'no write access to this study' using errcode = '42501';
  end if;

  for v_op in select o.value from jsonb_array_elements(p_operations) as o loop
    if jsonb_typeof(v_op) <> 'object' then
      raise exception 'malformed operation' using errcode = '22023';
    end if;
    v_entity := v_op ->> 'entity';
    v_kind := v_op ->> 'kind';
    v_id := (v_op ->> 'id')::uuid;
    v_version := (v_op ->> 'version')::integer;
    v_values := coalesce(v_op -> 'values', '{}'::jsonb);
    if jsonb_typeof(v_values) <> 'object' then
      raise exception 'malformed operation values' using errcode = '22023';
    end if;
    if v_kind in ('update', 'archive') and (v_id is null or v_version is null) then
      raise exception 'an update names the record and the version it was based on'
        using errcode = '22023';
    end if;
    if v_kind = 'create' and v_id is null then
      raise exception 'a new record needs an identifier' using errcode = '22023';
    end if;

    v_count := null;

    -- ---------------------------------------------------------------- participants
    if v_entity = 'participant' and v_kind = 'create' then
      v_participant := jsonb_populate_record(null::public.participants, v_values);
      insert into public.participants (
        id, study_id, role, participant_code, dyad_code, family_code, sex,
        language_exposure, status, registered_on
      ) values (
        v_id, p_study_id, v_participant.role, v_participant.participant_code,
        v_participant.dyad_code, v_participant.family_code, v_participant.sex,
        v_participant.language_exposure, v_participant.status, v_participant.registered_on
      );

    elsif v_entity = 'participant' and v_kind = 'update' then
      v_participant := jsonb_populate_record(null::public.participants, v_values);
      if jsonb_typeof(v_values -> 'archived') is distinct from 'boolean' then
        raise exception 'a participant update states whether the record is archived'
          using errcode = '22023';
      end if;
      update public.participants as p set
        participant_code = v_participant.participant_code,
        family_code = v_participant.family_code,
        sex = v_participant.sex,
        language_exposure = v_participant.language_exposure,
        status = v_participant.status,
        registered_on = v_participant.registered_on,
        -- The archive guard sets the time and actor and requires an administrator
        -- when the archive state changes.
        archived_at = case
          when (v_values ->> 'archived')::boolean then coalesce(p.archived_at, now())
          else null
        end
      where p.id = v_id and p.study_id = p_study_id and p.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- sessions
    elsif v_entity = 'session' and v_kind = 'create' then
      v_session := jsonb_populate_record(null::public.sessions, v_values);
      -- The three expected condition rows are created by the trigger of 0001.
      insert into public.sessions (
        id, study_id, participant_id, sequence_number, status, experiment_date, age_months,
        researcher_member_id, protocol_version, assigned_order, participation,
        completion_reason, interruption_reasons
      ) values (
        v_id, p_study_id, v_session.participant_id, v_session.sequence_number, v_session.status,
        v_session.experiment_date, v_session.age_months, v_session.researcher_member_id,
        v_session.protocol_version, v_session.assigned_order, v_session.participation,
        v_session.completion_reason, v_session.interruption_reasons
      );
      v_created_sessions := v_created_sessions || v_id;

    elsif v_entity = 'session' and v_kind = 'update' then
      v_session := jsonb_populate_record(null::public.sessions, v_values);
      update public.sessions as s set
        status = v_session.status,
        experiment_date = v_session.experiment_date,
        age_months = v_session.age_months,
        researcher_member_id = v_session.researcher_member_id,
        protocol_version = v_session.protocol_version,
        assigned_order = v_session.assigned_order,
        participation = v_session.participation,
        completion_reason = v_session.completion_reason,
        interruption_reasons = v_session.interruption_reasons
      where s.id = v_id and s.study_id = p_study_id and s.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- conditions
    elsif v_entity = 'condition' and v_kind = 'update' then
      v_condition := jsonb_populate_record(null::public.experimental_conditions, v_values);
      update public.experimental_conditions as c set
        story_id = v_condition.story_id,
        printed_language = v_condition.printed_language,
        presentation_order = v_condition.presentation_order,
        participation = v_condition.participation,
        spreads_presented = v_condition.spreads_presented,
        interruption_reason = v_condition.interruption_reason
      where c.id = v_id and c.study_id = p_study_id and c.version = v_version;
      get diagnostics v_count = row_count;

    elsif v_entity = 'condition' and v_kind = 'initialize' then
      -- The observed values of a condition of a session created earlier in this
      -- same change set. The row was created by the database a moment ago, so it
      -- is identified by session and type instead of by a version.
      v_condition := jsonb_populate_record(null::public.experimental_conditions, v_values);
      if v_condition.session_id is null or not (v_condition.session_id = any (v_created_sessions)) then
        raise exception 'conditions can be initialised only for a session created in the same change set'
          using errcode = '22023';
      end if;
      update public.experimental_conditions as c set
        story_id = v_condition.story_id,
        printed_language = v_condition.printed_language,
        presentation_order = v_condition.presentation_order,
        participation = v_condition.participation,
        spreads_presented = v_condition.spreads_presented,
        interruption_reason = v_condition.interruption_reason
      where c.study_id = p_study_id
        and c.session_id = v_condition.session_id
        and c.condition_type = v_condition.condition_type;
      get diagnostics v_count = row_count;
      if v_count <> 1 then
        raise exception 'unknown condition type' using errcode = '22023';
      end if;

    -- ---------------------------------------------------------------- recordings
    elsif v_entity = 'recording' and v_kind = 'create' then
      v_recording := jsonb_populate_record(null::public.recordings, v_values);
      -- 0009: a create without a classification (for example from the Edge
      -- Function pupil-sync-recordings of Phase 10A) is "pending".
      insert into public.recordings (
        id, study_id, session_id, condition_id, pupil_cloud_recording_id, recorded_at,
        duration_seconds, availability, quality_review, mapping_status, aoi_status,
        quality_flags, classification_status, observed_story_id, observed_printed_language
      ) values (
        v_id, p_study_id, v_recording.session_id, v_recording.condition_id,
        v_recording.pupil_cloud_recording_id, v_recording.recorded_at,
        v_recording.duration_seconds, v_recording.availability, v_recording.quality_review,
        v_recording.mapping_status, v_recording.aoi_status, v_recording.quality_flags,
        coalesce(v_recording.classification_status, 'pending'),
        v_recording.observed_story_id, v_recording.observed_printed_language
      );

    elsif v_entity = 'recording' and v_kind = 'update' then
      v_recording := jsonb_populate_record(null::public.recordings, v_values);
      -- 0007: an update states the condition explicitly (NULL = not classified),
      -- so that a payload without the key cannot clear a classification.
      if not (v_values ? 'condition_id') then
        raise exception 'a recording update states its condition' using errcode = '22023';
      end if;
      -- The session and the start time stay as created; the composite foreign
      -- key keeps the condition in the session of the recording.
      update public.recordings as r set
        condition_id = v_recording.condition_id,
        pupil_cloud_recording_id = v_recording.pupil_cloud_recording_id,
        duration_seconds = v_recording.duration_seconds,
        availability = v_recording.availability,
        quality_review = v_recording.quality_review,
        mapping_status = v_recording.mapping_status,
        aoi_status = v_recording.aoi_status,
        quality_flags = v_recording.quality_flags,
        -- 0009: the classification review is written only when the update states
        -- it, all three columns together; an update without it (an earlier
        -- build) keeps them as they are. The check constraint
        -- recordings_classification_consistent keeps them consistent with the
        -- condition.
        classification_status = case when v_values ? 'classification_status'
          then v_recording.classification_status else r.classification_status end,
        observed_story_id = case when v_values ? 'classification_status'
          then v_recording.observed_story_id else r.observed_story_id end,
        observed_printed_language = case when v_values ? 'classification_status'
          then v_recording.observed_printed_language else r.observed_printed_language end
      where r.id = v_id and r.study_id = p_study_id and r.version = v_version;
      get diagnostics v_count = row_count;

    elsif v_entity = 'recording' and v_kind = 'archive' then
      -- Removing a recording reference keeps the row: it is archived, which only
      -- an administrator may do (archive guard).
      update public.recordings as r set archived_at = now()
      where r.id = v_id and r.study_id = p_study_id and r.version = v_version
        and r.archived_at is null;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- questionnaires
    elsif v_entity = 'questionnaire' and v_kind = 'create' then
      v_questionnaire := jsonb_populate_record(null::public.questionnaires, v_values);
      insert into public.questionnaires (
        id, study_id, participant_id, session_id, questionnaire_type, questionnaire_version,
        status, completed_on, vocabulary_score, grammatical_complexity_score, language_use_score
      ) values (
        v_id, p_study_id, v_questionnaire.participant_id, v_questionnaire.session_id,
        v_questionnaire.questionnaire_type, v_questionnaire.questionnaire_version,
        v_questionnaire.status, v_questionnaire.completed_on, v_questionnaire.vocabulary_score,
        v_questionnaire.grammatical_complexity_score, v_questionnaire.language_use_score
      );

    elsif v_entity = 'questionnaire' and v_kind = 'update' then
      v_questionnaire := jsonb_populate_record(null::public.questionnaires, v_values);
      update public.questionnaires as q set
        questionnaire_version = v_questionnaire.questionnaire_version,
        status = v_questionnaire.status,
        completed_on = v_questionnaire.completed_on,
        vocabulary_score = v_questionnaire.vocabulary_score,
        grammatical_complexity_score = v_questionnaire.grammatical_complexity_score,
        language_use_score = v_questionnaire.language_use_score
      where q.id = v_id and q.study_id = p_study_id and q.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- tasks
    elsif v_entity = 'task' and v_kind = 'create' then
      v_task := jsonb_populate_record(null::public.tasks, v_values);
      insert into public.tasks (
        id, study_id, title, category, status, due_on, assignee_member_id, participant_id,
        recording_id
      ) values (
        v_id, p_study_id, v_task.title, v_task.category, v_task.status, v_task.due_on,
        v_task.assignee_member_id, v_task.participant_id, v_task.recording_id
      );

    elsif v_entity = 'task' and v_kind = 'update' then
      v_task := jsonb_populate_record(null::public.tasks, v_values);
      update public.tasks as t set
        title = v_task.title,
        category = v_task.category,
        status = v_task.status,
        due_on = v_task.due_on,
        assignee_member_id = v_task.assignee_member_id,
        participant_id = v_task.participant_id,
        recording_id = v_task.recording_id
      where t.id = v_id and t.study_id = p_study_id and t.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- page-turn codings (0008)
    elsif v_entity = 'page_turn_coding' and v_kind = 'create' then
      v_coding := jsonb_populate_record(null::public.page_turn_codings, v_values);
      -- 0010: start_captured and assistance (coding version 2). reviewed_at is
      -- set by the review guard, never by the request.
      insert into public.page_turn_codings (
        id, study_id, condition_id, recording_id, direction, presented_open_at_middle,
        first_turn_time_ms, coder_member_id, coding_version, coded_on, start_captured,
        assistance
      ) values (
        v_id, p_study_id, v_coding.condition_id, v_coding.recording_id, v_coding.direction,
        v_coding.presented_open_at_middle, v_coding.first_turn_time_ms, v_coding.coder_member_id,
        v_coding.coding_version, v_coding.coded_on, v_coding.start_captured, v_coding.assistance
      );

    elsif v_entity = 'page_turn_coding' and v_kind = 'update' then
      v_coding := jsonb_populate_record(null::public.page_turn_codings, v_values);
      if jsonb_typeof(v_values -> 'archived') is distinct from 'boolean' then
        raise exception 'a page-turn coding update states whether the record is archived'
          using errcode = '22023';
      end if;
      -- The condition and the coding version stay as created (protect trigger).
      update public.page_turn_codings as k set
        recording_id = v_coding.recording_id,
        direction = v_coding.direction,
        presented_open_at_middle = v_coding.presented_open_at_middle,
        first_turn_time_ms = v_coding.first_turn_time_ms,
        coder_member_id = v_coding.coder_member_id,
        coded_on = v_coding.coded_on,
        -- 0010: written only when the update states them (an earlier build keeps
        -- them); the check constraint requires them from coding version 2.
        start_captured = case when v_values ? 'start_captured'
          then v_coding.start_captured else k.start_captured end,
        assistance = case when v_values ? 'assistance'
          then v_coding.assistance else k.assistance end,
        -- The archive guard sets the time and actor and requires an administrator
        -- when the archive state changes.
        archived_at = case
          when (v_values ->> 'archived')::boolean then coalesce(k.archived_at, now())
          else null
        end
      where k.id = v_id and k.study_id = p_study_id and k.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- H3 decisions (0010)
    elsif v_entity = 'h3_decision' and v_kind = 'create' then
      v_decision := jsonb_populate_record(null::public.h3_decisions, v_values);
      -- decided_at is set by the guard; decided_by_member_id must be the caller.
      insert into public.h3_decisions (
        id, study_id, participant_id, outcome, coding_id, reason, decided_by_member_id
      ) values (
        v_id, p_study_id, v_decision.participant_id, v_decision.outcome, v_decision.coding_id,
        v_decision.reason, v_decision.decided_by_member_id
      );

    elsif v_entity = 'h3_decision' and v_kind = 'update' then
      v_decision := jsonb_populate_record(null::public.h3_decisions, v_values);
      if jsonb_typeof(v_values -> 'archived') is distinct from 'boolean' then
        raise exception 'an H3 decision update states whether the record is archived'
          using errcode = '22023';
      end if;
      -- The child stays as created (protect trigger). A correction is a new
      -- decision of the caller, at the time of the save.
      update public.h3_decisions as d set
        outcome = v_decision.outcome,
        coding_id = v_decision.coding_id,
        reason = v_decision.reason,
        decided_by_member_id = v_decision.decided_by_member_id,
        archived_at = case
          when (v_values ->> 'archived')::boolean then coalesce(d.archived_at, now())
          else null
        end
      where d.id = v_id and d.study_id = p_study_id and d.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- stimulus editions (0011)
    elsif v_entity = 'stimulus_edition' and v_kind = 'create' then
      v_edition := jsonb_populate_record(null::public.stimulus_editions, v_values);
      insert into public.stimulus_editions (
        id, study_id, story_id, printed_language, edition_code
      ) values (
        v_id, p_study_id, v_edition.story_id, v_edition.printed_language, v_edition.edition_code
      );

    elsif v_entity = 'stimulus_edition' and v_kind = 'update' then
      if jsonb_typeof(v_values -> 'archived') is distinct from 'boolean' then
        raise exception 'an edition update states whether the record is archived'
          using errcode = '22023';
      end if;
      -- The story, language and code stay as created (protect trigger); only the
      -- archive state changes, which the archive guard allows administrators only.
      update public.stimulus_editions as e set
        archived_at = case
          when (v_values ->> 'archived')::boolean then coalesce(e.archived_at, now())
          else null
        end
      where e.id = v_id and e.study_id = p_study_id and e.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- reference images (0011)
    elsif v_entity = 'reference_image' and v_kind = 'create' then
      -- A revision is created only; there is no update branch. Metadata and the
      -- SHA-256 only: no image, file name or path is ever sent.
      v_image := jsonb_populate_record(null::public.reference_images, v_values);
      insert into public.reference_images (
        id, study_id, edition_id, sequence_position, image_kind, revision, content_sha256,
        width_px, height_px, byte_size, page_label
      ) values (
        v_id, p_study_id, v_image.edition_id, v_image.sequence_position, v_image.image_kind,
        v_image.revision, v_image.content_sha256, v_image.width_px, v_image.height_px,
        v_image.byte_size, v_image.page_label
      );

    -- ---------------------------------------------------------------- spread segments (0011)
    elsif v_entity = 'spread_segment' and v_kind = 'create' then
      v_segment := jsonb_populate_record(null::public.spread_segments, v_values);
      -- reviewed_at is set by the guard; reviewer_member_id must be the caller.
      -- The timebase is fixed (scene_video_ms) and not taken from the request.
      insert into public.spread_segments (
        id, study_id, recording_id, reference_image_id, start_ms, end_ms, reviewer_member_id
      ) values (
        v_id, p_study_id, v_segment.recording_id, v_segment.reference_image_id,
        v_segment.start_ms, v_segment.end_ms, v_segment.reviewer_member_id
      );

    elsif v_entity = 'spread_segment' and v_kind = 'update' then
      v_segment := jsonb_populate_record(null::public.spread_segments, v_values);
      if jsonb_typeof(v_values -> 'archived') is distinct from 'boolean' then
        raise exception 'a segment update states whether the record is archived'
          using errcode = '22023';
      end if;
      -- The recording stays as created (protect trigger). A correction is a
      -- review of the caller, at the time of the save.
      update public.spread_segments as g set
        reference_image_id = v_segment.reference_image_id,
        start_ms = v_segment.start_ms,
        end_ms = v_segment.end_ms,
        reviewer_member_id = v_segment.reviewer_member_id,
        archived_at = case
          when (v_values ->> 'archived')::boolean then coalesce(g.archived_at, now())
          else null
        end
      where g.id = v_id and g.study_id = p_study_id and g.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- analysis runs (0012)
    elsif v_entity = 'analysis_run' and v_kind = 'create' then
      v_run := jsonb_populate_record(null::public.analysis_runs, v_values);
      -- decided_at is set by the guard; decided_by_member_id must be the caller.
      insert into public.analysis_runs (
        id, study_id, code, duration_unit, start_unit, metrics_unit, fixation_columns,
        metrics_columns, cdi_scoring_verified, decided_by_member_id
      ) values (
        v_id, p_study_id, v_run.code, v_run.duration_unit, v_run.start_unit, v_run.metrics_unit,
        coalesce(v_run.fixation_columns, '{}'::jsonb), coalesce(v_run.metrics_columns, '{}'::jsonb),
        coalesce(v_run.cdi_scoring_verified, false), v_run.decided_by_member_id
      );

    elsif v_entity = 'analysis_run' and v_kind = 'update' then
      v_run := jsonb_populate_record(null::public.analysis_runs, v_values);
      if jsonb_typeof(v_values -> 'archived') is distinct from 'boolean' then
        raise exception 'an analysis run update states whether the record is archived'
          using errcode = '22023';
      end if;
      -- The code stays as created (protect trigger). The archive guard requires an
      -- administrator when the archive state changes.
      update public.analysis_runs as a set
        duration_unit = v_run.duration_unit,
        start_unit = v_run.start_unit,
        metrics_unit = v_run.metrics_unit,
        fixation_columns = coalesce(v_run.fixation_columns, '{}'::jsonb),
        metrics_columns = coalesce(v_run.metrics_columns, '{}'::jsonb),
        cdi_scoring_verified = coalesce(v_run.cdi_scoring_verified, false),
        decided_by_member_id = v_run.decided_by_member_id,
        archived_at = case
          when (v_values ->> 'archived')::boolean then coalesce(a.archived_at, now())
          else null
        end
      where a.id = v_id and a.study_id = p_study_id and a.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- analysis source files (0012)
    elsif v_entity = 'analysis_source_file' and v_kind = 'create' then
      -- Created only: a recorded file never changes. Hash, kind, size and rows only.
      v_source := jsonb_populate_record(null::public.analysis_source_files, v_values);
      insert into public.analysis_source_files (
        id, study_id, run_id, sha256, file_kind, byte_size, row_count, group_sha256,
        decided_by_member_id
      ) values (
        v_id, p_study_id, v_source.run_id, v_source.sha256, v_source.file_kind, v_source.byte_size,
        v_source.row_count, v_source.group_sha256, v_source.decided_by_member_id
      );

    -- ---------------------------------------------------------------- AOI versions (0012)
    elsif v_entity = 'analysis_aoi_version' and v_kind = 'create' then
      -- Created only: a changed AOI definition is a new version.
      v_aoi := jsonb_populate_record(null::public.analysis_aoi_versions, v_values);
      insert into public.analysis_aoi_versions (
        id, study_id, reference_image_id, code, decided_by_member_id
      ) values (
        v_id, p_study_id, v_aoi.reference_image_id, v_aoi.code, v_aoi.decided_by_member_id
      );

    -- ---------------------------------------------------------------- label assignments (0012)
    elsif v_entity = 'analysis_label_assignment' and v_kind = 'create' then
      v_label := jsonb_populate_record(null::public.analysis_label_assignments, v_values);
      insert into public.analysis_label_assignments (
        id, study_id, run_id, label_kind, label_sha256, assignment, decided_by_member_id
      ) values (
        v_id, p_study_id, v_label.run_id, v_label.label_kind, v_label.label_sha256,
        v_label.assignment, v_label.decided_by_member_id
      );

    elsif v_entity = 'analysis_label_assignment' and v_kind = 'update' then
      v_label := jsonb_populate_record(null::public.analysis_label_assignments, v_values);
      -- The run, kind and label stay as created (protect trigger).
      update public.analysis_label_assignments as l set
        assignment = v_label.assignment,
        decided_by_member_id = v_label.decided_by_member_id
      where l.id = v_id and l.study_id = p_study_id and l.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- reference confirmations (0012)
    elsif v_entity = 'analysis_reference_confirmation' and v_kind = 'create' then
      v_confirmation := jsonb_populate_record(null::public.analysis_reference_confirmations, v_values);
      insert into public.analysis_reference_confirmations (
        id, study_id, run_id, group_sha256, reference_image_id, basis, export_image_sha256,
        decided_by_member_id
      ) values (
        v_id, p_study_id, v_confirmation.run_id, v_confirmation.group_sha256,
        v_confirmation.reference_image_id, v_confirmation.basis, v_confirmation.export_image_sha256,
        v_confirmation.decided_by_member_id
      );

    elsif v_entity = 'analysis_reference_confirmation' and v_kind = 'update' then
      v_confirmation := jsonb_populate_record(null::public.analysis_reference_confirmations, v_values);
      -- The run and the folder stay as created (protect trigger).
      update public.analysis_reference_confirmations as f set
        reference_image_id = v_confirmation.reference_image_id,
        basis = v_confirmation.basis,
        export_image_sha256 = v_confirmation.export_image_sha256,
        decided_by_member_id = v_confirmation.decided_by_member_id
      where f.id = v_id and f.study_id = p_study_id and f.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- section reviews (0012)
    elsif v_entity = 'analysis_section_review' and v_kind = 'create' then
      v_review := jsonb_populate_record(null::public.analysis_section_reviews, v_values);
      insert into public.analysis_section_reviews (
        id, study_id, run_id, section_sha256, logical_sha256, origin, group_sha256, recording_id,
        session_id, condition_id, printed_language, decision, reason_code, reference_image_id,
        aoi_version_id, source_file_sha256s, label_sha256s, context_sha256, configuration_sha256,
        data_sha256, row_count, quarantined_row_count, print_ms, print_count, illustration_ms,
        illustration_count, other_print_ms, other_print_count, other_page_ms, other_page_count,
        off_book_ms, off_book_count, mapping_missing_ms, mapping_missing_count, unknown_ms,
        unknown_count, flag_codes, quarantine_codes, decided_by_member_id
      ) values (
        v_id, p_study_id, v_review.run_id, v_review.section_sha256, v_review.logical_sha256,
        v_review.origin, v_review.group_sha256, v_review.recording_id, v_review.session_id,
        v_review.condition_id, v_review.printed_language, v_review.decision, v_review.reason_code,
        v_review.reference_image_id, v_review.aoi_version_id, v_review.source_file_sha256s,
        coalesce(v_review.label_sha256s, '{}'), v_review.context_sha256,
        v_review.configuration_sha256, v_review.data_sha256, v_review.row_count,
        v_review.quarantined_row_count, v_review.print_ms, v_review.print_count,
        v_review.illustration_ms, v_review.illustration_count, v_review.other_print_ms,
        v_review.other_print_count, v_review.other_page_ms, v_review.other_page_count,
        v_review.off_book_ms, v_review.off_book_count, v_review.mapping_missing_ms,
        v_review.mapping_missing_count, v_review.unknown_ms, v_review.unknown_count,
        coalesce(v_review.flag_codes, '{}'), coalesce(v_review.quarantine_codes, '{}'),
        v_review.decided_by_member_id
      );

    elsif v_entity = 'analysis_section_review' and v_kind = 'update' then
      v_review := jsonb_populate_record(null::public.analysis_section_reviews, v_values);
      -- The run, the section and its recording stay as created (protect trigger).
      -- A new decision is a decision of the caller, at the time of the save.
      update public.analysis_section_reviews as s set
        session_id = v_review.session_id,
        condition_id = v_review.condition_id,
        printed_language = v_review.printed_language,
        decision = v_review.decision,
        reason_code = v_review.reason_code,
        reference_image_id = v_review.reference_image_id,
        aoi_version_id = v_review.aoi_version_id,
        source_file_sha256s = v_review.source_file_sha256s,
        label_sha256s = coalesce(v_review.label_sha256s, '{}'),
        context_sha256 = v_review.context_sha256,
        configuration_sha256 = v_review.configuration_sha256,
        data_sha256 = v_review.data_sha256,
        row_count = v_review.row_count,
        quarantined_row_count = v_review.quarantined_row_count,
        print_ms = v_review.print_ms,
        print_count = v_review.print_count,
        illustration_ms = v_review.illustration_ms,
        illustration_count = v_review.illustration_count,
        other_print_ms = v_review.other_print_ms,
        other_print_count = v_review.other_print_count,
        other_page_ms = v_review.other_page_ms,
        other_page_count = v_review.other_page_count,
        off_book_ms = v_review.off_book_ms,
        off_book_count = v_review.off_book_count,
        mapping_missing_ms = v_review.mapping_missing_ms,
        mapping_missing_count = v_review.mapping_missing_count,
        unknown_ms = v_review.unknown_ms,
        unknown_count = v_review.unknown_count,
        flag_codes = coalesce(v_review.flag_codes, '{}'),
        quarantine_codes = coalesce(v_review.quarantine_codes, '{}'),
        decided_by_member_id = v_review.decided_by_member_id
      where s.id = v_id and s.study_id = p_study_id and s.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- session choices (0012)
    elsif v_entity = 'analysis_session_choice' and v_kind = 'create' then
      v_choice := jsonb_populate_record(null::public.analysis_session_choices, v_values);
      insert into public.analysis_session_choices (
        id, study_id, run_id, participant_id, session_id, decided_by_member_id
      ) values (
        v_id, p_study_id, v_choice.run_id, v_choice.participant_id, v_choice.session_id,
        v_choice.decided_by_member_id
      );

    elsif v_entity = 'analysis_session_choice' and v_kind = 'update' then
      v_choice := jsonb_populate_record(null::public.analysis_session_choices, v_values);
      -- The run and the child stay as created (protect trigger).
      update public.analysis_session_choices as k set
        session_id = v_choice.session_id,
        decided_by_member_id = v_choice.decided_by_member_id
      where k.id = v_id and k.study_id = p_study_id and k.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- analysis exports (0012)
    elsif v_entity = 'analysis_export' and v_kind = 'create' then
      -- Created only, by an administrator while the study's switch is on (guard
      -- and insert policy). exported_at is set by the guard.
      v_export := jsonb_populate_record(null::public.analysis_exports, v_values);
      insert into public.analysis_exports (
        id, study_id, run_id, analysis_state_sha256, spec_version, file_names, file_sha256s,
        file_row_counts, warning_codes, warning_counts, child_count, h1_count, h2_count, h3_count,
        exported_by_member_id
      ) values (
        v_id, p_study_id, v_export.run_id, v_export.analysis_state_sha256, v_export.spec_version,
        v_export.file_names, v_export.file_sha256s, v_export.file_row_counts,
        coalesce(v_export.warning_codes, '{}'), coalesce(v_export.warning_counts, '{}'),
        v_export.child_count, v_export.h1_count, v_export.h2_count, v_export.h3_count,
        v_export.exported_by_member_id
      );

    -- ---------------------------------------------------------------- AOI sets (0013)
    elsif v_entity = 'aoi_set' and v_kind = 'create' then
      v_aoi_set := jsonb_populate_record(null::public.aoi_sets, v_values);
      -- A new version is an active draft (the status is not taken from the
      -- request). The guard binds it to its reference image revision, checks its
      -- number and geometry, and records the caller as its author; the times
      -- are set by the database.
      insert into public.aoi_sets (
        id, study_id, reference_image_id, version_number, image_sha256, image_width_px,
        image_height_px, regions, resolutions, geometry_sha256, based_on_set_id,
        created_by_member_id, edited_by_member_id
      ) values (
        v_id, p_study_id, v_aoi_set.reference_image_id, v_aoi_set.version_number,
        v_aoi_set.image_sha256, v_aoi_set.image_width_px, v_aoi_set.image_height_px,
        v_aoi_set.regions, v_aoi_set.resolutions, v_aoi_set.geometry_sha256,
        v_aoi_set.based_on_set_id, v_aoi_set.created_by_member_id, v_aoi_set.edited_by_member_id
      );

    elsif v_entity = 'aoi_set' and v_kind = 'update' then
      v_aoi_set := jsonb_populate_record(null::public.aoi_sets, v_values);
      if jsonb_typeof(v_values -> 'archived') is distinct from 'boolean' then
        raise exception 'an AOI set update states whether the record is archived'
          using errcode = '22023';
      end if;
      -- The image binding, number and author stay as created (protect trigger).
      -- The guard allows only the documented status changes, keeps approved and
      -- superseded sets as they are and sets every time.
      update public.aoi_sets as a set
        status = v_aoi_set.status,
        regions = v_aoi_set.regions,
        resolutions = v_aoi_set.resolutions,
        geometry_sha256 = v_aoi_set.geometry_sha256,
        edited_by_member_id = v_aoi_set.edited_by_member_id,
        reviewed_by_member_id = v_aoi_set.reviewed_by_member_id,
        approved_by_member_id = v_aoi_set.approved_by_member_id,
        superseded_by_set_id = v_aoi_set.superseded_by_set_id,
        archived_at = case
          when (v_values ->> 'archived')::boolean then coalesce(a.archived_at, now())
          else null
        end
      where a.id = v_id and a.study_id = p_study_id and a.version = v_version;
      get diagnostics v_count = row_count;

    else
      raise exception 'unknown operation' using errcode = '22023';
    end if;

    -- An update or archive that changed no row: either someone else saved the
    -- record first (version conflict), or the record is not in this study.
    if v_kind in ('update', 'archive') and v_count = 0 then
      v_exists := case v_entity
        when 'participant' then exists (
          select 1 from public.participants as x where x.id = v_id and x.study_id = p_study_id)
        when 'session' then exists (
          select 1 from public.sessions as x where x.id = v_id and x.study_id = p_study_id)
        when 'condition' then exists (
          select 1 from public.experimental_conditions as x where x.id = v_id and x.study_id = p_study_id)
        when 'recording' then exists (
          select 1 from public.recordings as x where x.id = v_id and x.study_id = p_study_id)
        when 'questionnaire' then exists (
          select 1 from public.questionnaires as x where x.id = v_id and x.study_id = p_study_id)
        when 'task' then exists (
          select 1 from public.tasks as x where x.id = v_id and x.study_id = p_study_id)
        when 'page_turn_coding' then exists (
          select 1 from public.page_turn_codings as x where x.id = v_id and x.study_id = p_study_id)
        when 'h3_decision' then exists (
          select 1 from public.h3_decisions as x where x.id = v_id and x.study_id = p_study_id)
        when 'stimulus_edition' then exists (
          select 1 from public.stimulus_editions as x where x.id = v_id and x.study_id = p_study_id)
        when 'spread_segment' then exists (
          select 1 from public.spread_segments as x where x.id = v_id and x.study_id = p_study_id)
        when 'analysis_run' then exists (
          select 1 from public.analysis_runs as x where x.id = v_id and x.study_id = p_study_id)
        when 'analysis_label_assignment' then exists (
          select 1 from public.analysis_label_assignments as x where x.id = v_id and x.study_id = p_study_id)
        when 'analysis_reference_confirmation' then exists (
          select 1 from public.analysis_reference_confirmations as x where x.id = v_id and x.study_id = p_study_id)
        when 'analysis_section_review' then exists (
          select 1 from public.analysis_section_reviews as x where x.id = v_id and x.study_id = p_study_id)
        when 'analysis_session_choice' then exists (
          select 1 from public.analysis_session_choices as x where x.id = v_id and x.study_id = p_study_id)
        when 'aoi_set' then exists (
          select 1 from public.aoi_sets as x where x.id = v_id and x.study_id = p_study_id)
        else false
      end;
      if v_exists then
        raise exception 'version conflict: the record was changed by someone else'
          using errcode = 'RLC01', detail = v_entity || ':' || v_id::text;
      end if;
      raise exception 'record not found in this study'
        using errcode = 'RLN01', detail = v_entity || ':' || v_id::text;
    end if;
  end loop;
end;
$$;

comment on function public.save_study_changes(uuid, jsonb) is
  'Applies the rows of one user action in one transaction, under the caller''s own rights (RLS). Create, update and archive only; versioned updates. 0007: recorded_at on create, condition_id on update. 0008: page-turn codings. 0009: classification review of recordings. 0010: page-turn observations (coding version 2) and H3 decisions. 0011: stimulus editions, reference image revisions (create only) and spread segments. 0012: analysis runs, source files and AOI versions (create only), label assignments, reference confirmations, section reviews, session choices and analysis exports (create only, administrators while enabled). 0013: AOI geometry sets of reference images (versioned: draft, reviewed, approved, superseded).';

-- CREATE OR REPLACE keeps the existing privileges; they are stated again so
-- that this file is correct on its own.
revoke all on function public.save_study_changes(uuid, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.save_study_changes(uuid, jsonb) to authenticated;

notify pgrst, 'reload schema';

-- ############################################################################
-- ## 0014_local_aoi_measurement_source.sql
-- ############################################################################

-- =============================================================================
-- Reading Lab – migration 0014: local AOIs as a measurement source (Phase 18B)
-- =============================================================================
-- Requires migrations 0001–0013. Adds columns to analysis_runs and
-- analysis_section_reviews, two tables with their policies, grants, triggers
-- and audit, and redefines one guard function and the transactional save
-- function. Every existing run and section review becomes 'pupil_aoi', which is
-- what it was. No recorded decision, total or fingerprint is changed, so no
-- preflight query is needed.
--
-- Why (Phase 18B, docs/data-model.md, "Local AOI measurement source")
--   An analysis run states where the category of a fixation comes from:
--     pupil_aoi   the AOI assignment of the Pupil Cloud export;
--     local_aoi   the approved AOI geometry of the study (aoi_sets), applied to
--                 the mapped reference image coordinates of the export.
--   The source is chosen when the run is created and never changes.
--
--   analysis_coordinate_verifications   the explicit confirmation of a member
--       that the coordinates of one export folder lie on its reference image as
--       assumed (origin top left, y downwards, whole image pixels). One active
--       verification per run and folder. It is never edited: it is withdrawn and
--       a new one is recorded.
--   analysis_section_review_history     the previous state of a section
--       decision, written by a trigger whenever a decision is replaced or
--       withdrawn. Append only.
--   analysis_section_reviews            for a local_aoi run an approval names the
--       approved AOI set, its version number, geometry hash and image hash, the
--       active coordinate verification and the classification algorithm, and
--       holds the totals of the two local categories (ignore, outside all AOIs).
--
--   No fixation row, coordinate, image, file name, path or free text is stored.
--
-- Errors: 42501 for a change of the measurement source, of a verification or of
-- a history row, or a record on behalf of another member; 23514 for a local
-- approval without an approved AOI set, matching hashes or an active matching
-- verification, or whose source differs from its run; 23502 for a run without a
-- stated source; 23505 for a second active verification of a folder; otherwise
-- as 0004.
-- =============================================================================


-- ---------------------------------------------------------------- runs

-- The default fills the existing rows only and is then dropped: a new run has
-- to state its source.
alter table public.analysis_runs
  add column measurement_source text not null default 'pupil_aoi',
  add constraint analysis_runs_source_valid check (measurement_source in ('pupil_aoi', 'local_aoi'));
alter table public.analysis_runs alter column measurement_source drop default;

comment on column public.analysis_runs.measurement_source is
  'Where the category of a fixation comes from: pupil_aoi (Pupil Cloud export) or local_aoi (approved AOI geometry of the study). Chosen at creation; never changes.';

drop trigger analysis_runs_10_protect on public.analysis_runs;
create trigger analysis_runs_10_protect before update on public.analysis_runs
  for each row execute function private.protect_columns('id', 'study_id', 'code', 'measurement_source');

-- ---------------------------------------------------------------- coordinate verifications

create table public.analysis_coordinate_verifications (
  id uuid primary key default gen_random_uuid(),
  study_id uuid not null references public.studies (id),
  run_id uuid not null,
  -- The export folder (as in analysis_reference_confirmations).
  group_sha256 text not null,
  reference_image_id uuid not null,
  -- The image of the stimulus library and the image of the export.
  library_image_sha256 text not null,
  export_image_sha256 text not null,
  image_width_px integer not null,
  image_height_px integer not null,
  -- content: the two images are identical; confirmed_dimensions: the same
  -- width and height only.
  dimension_basis text not null,
  source_format text not null,
  coordinate_convention text not null,
  -- The checks the member confirmed (all of them are required).
  check_codes text[] not null,
  -- Quadrant of the image → match | no_points.
  known_points jsonb not null,
  decided_by_member_id uuid not null,
  decided_at timestamptz not null default now(),
  withdrawn_by_member_id uuid,
  withdrawn_at timestamptz,
  created_at timestamptz not null default now(),
  created_by uuid references public.profiles (id),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles (id),
  version integer not null default 1,
  constraint analysis_coordinate_verifications_run_fkey
    foreign key (study_id, run_id)
    references public.analysis_runs (study_id, id),
  constraint analysis_coordinate_verifications_image_fkey
    foreign key (study_id, reference_image_id)
    references public.reference_images (study_id, id),
  constraint analysis_coordinate_verifications_decided_by_fkey
    foreign key (study_id, decided_by_member_id)
    references public.study_members (study_id, id),
  constraint analysis_coordinate_verifications_withdrawn_by_fkey
    foreign key (study_id, withdrawn_by_member_id)
    references public.study_members (study_id, id),
  constraint analysis_coordinate_verifications_hashes_valid check (
    group_sha256 ~ '^[0-9a-f]{64}$'
    and library_image_sha256 ~ '^[0-9a-f]{64}$'
    and export_image_sha256 ~ '^[0-9a-f]{64}$'
  ),
  constraint analysis_coordinate_verifications_size_valid check (
    image_width_px between 1 and 20000 and image_height_px between 1 and 20000
  ),
  constraint analysis_coordinate_verifications_basis_valid check (
    (dimension_basis = 'content' and library_image_sha256 = export_image_sha256)
    or (dimension_basis = 'confirmed_dimensions' and library_image_sha256 <> export_image_sha256)
  ),
  constraint analysis_coordinate_verifications_format_valid
    check (source_format = 'pupil_reference_image_fixations'),
  constraint analysis_coordinate_verifications_convention_valid
    check (coordinate_convention = 'top_left_y_down_px'),
  constraint analysis_coordinate_verifications_checks_valid check (
    cardinality(check_codes) = 5
    and check_codes @> array['source_format', 'image_identity', 'horizontal_orientation',
                             'vertical_orientation', 'scale']
  ),
  -- Two opposite quadrants are matched: points in one quadrant, or in two
  -- neighbouring ones, cannot rule out a mirrored axis.
  constraint analysis_coordinate_verifications_points_valid check (
    jsonb_typeof(known_points) = 'object'
    and known_points ?& array['top_left', 'top_right', 'bottom_left', 'bottom_right']
    and known_points - array['top_left', 'top_right', 'bottom_left', 'bottom_right'] = '{}'::jsonb
    and known_points ->> 'top_left' in ('match', 'no_points')
    and known_points ->> 'top_right' in ('match', 'no_points')
    and known_points ->> 'bottom_left' in ('match', 'no_points')
    and known_points ->> 'bottom_right' in ('match', 'no_points')
    and (
      (known_points ->> 'top_left' = 'match' and known_points ->> 'bottom_right' = 'match')
      or (known_points ->> 'top_right' = 'match' and known_points ->> 'bottom_left' = 'match')
    )
  ),
  constraint analysis_coordinate_verifications_withdrawal_consistent
    check ((withdrawn_by_member_id is null) = (withdrawn_at is null)),
  constraint analysis_coordinate_verifications_version_positive check (version >= 1),
  constraint analysis_coordinate_verifications_study_id_id_key unique (study_id, id)
);

comment on table public.analysis_coordinate_verifications is
  'Who confirmed, and when, that the mapped fixation coordinates of an export folder lie on its reference image as assumed. Hashes, dimensions and codes only; no coordinate or image. Never edited: withdrawn and recorded again.';

create unique index analysis_coordinate_verifications_one_active
  on public.analysis_coordinate_verifications (study_id, run_id, group_sha256)
  where withdrawn_at is null;
create index analysis_coordinate_verifications_image_idx
  on public.analysis_coordinate_verifications (study_id, reference_image_id);

create function private.guard_coordinate_verification()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_is_api_request boolean := current_user in ('authenticated', 'anon');
  v_actor uuid;
begin
  if tg_op = 'INSERT' then
    if new.withdrawn_by_member_id is not null then
      raise exception 'a new coordinate verification is not withdrawn' using errcode = '23514';
    end if;
    new.decided_at := now();
    new.withdrawn_at := null;
    v_actor := new.decided_by_member_id;

    if not exists (
      select 1 from public.analysis_runs as r
      where r.study_id = new.study_id and r.id = new.run_id
        and r.measurement_source = 'local_aoi' and r.archived_at is null
    ) then
      raise exception 'a coordinate verification belongs to an open local_aoi run' using errcode = '23514';
    end if;
    if not exists (
      select 1 from public.analysis_reference_confirmations as f
      where f.study_id = new.study_id and f.run_id = new.run_id
        and f.group_sha256 = new.group_sha256
        and f.reference_image_id = new.reference_image_id
        and f.export_image_sha256 = new.export_image_sha256
    ) then
      raise exception 'a coordinate verification follows the confirmed reference image of its folder'
        using errcode = '23514';
    end if;
    if not exists (
      select 1 from public.reference_images as i
      where i.study_id = new.study_id and i.id = new.reference_image_id
        and i.content_sha256 = new.library_image_sha256
        and i.width_px = new.image_width_px and i.height_px = new.image_height_px
    ) then
      raise exception 'a coordinate verification matches the reference image of the library'
        using errcode = '23514';
    end if;
  else
    if old.withdrawn_at is not null then
      raise exception 'a withdrawn coordinate verification does not change' using errcode = '42501';
    end if;
    if new.withdrawn_by_member_id is null then
      raise exception 'a coordinate verification is only withdrawn' using errcode = '42501';
    end if;
    if exists (
      select 1 from public.analysis_runs as r
      where r.study_id = new.study_id and r.id = new.run_id and r.archived_at is not null
    ) then
      raise exception 'an archived analysis run receives no new record' using errcode = '23514';
    end if;
    new.withdrawn_at := now();
    v_actor := new.withdrawn_by_member_id;
  end if;

  if v_is_api_request and not exists (
    select 1 from public.study_members as m
    where m.study_id = new.study_id
      and m.id = v_actor
      and m.user_id = (select auth.uid())
      and m.status = 'active'
  ) then
    raise exception 'an analysis record is recorded by the signed-in member' using errcode = '42501';
  end if;
  return new;
end;
$$;

alter table public.analysis_coordinate_verifications enable row level security;

create trigger analysis_coordinate_verifications_10_protect before update on public.analysis_coordinate_verifications
  for each row execute function private.protect_columns(
    'id', 'study_id', 'run_id', 'group_sha256', 'reference_image_id', 'library_image_sha256',
    'export_image_sha256', 'image_width_px', 'image_height_px', 'dimension_basis', 'source_format',
    'coordinate_convention', 'check_codes', 'known_points', 'decided_by_member_id', 'decided_at');
create trigger analysis_coordinate_verifications_20_guard before insert or update on public.analysis_coordinate_verifications
  for each row execute function private.guard_coordinate_verification();
create trigger analysis_coordinate_verifications_90_stamp before insert or update on public.analysis_coordinate_verifications
  for each row execute function private.stamp_row();
create trigger analysis_coordinate_verifications_audit after insert or update or delete on public.analysis_coordinate_verifications
  for each row execute function private.write_audit();

create policy analysis_coordinate_verifications_select_member on public.analysis_coordinate_verifications
  for select to authenticated
  using (study_id = any ((select private.readable_study_ids())::uuid[]));
create policy analysis_coordinate_verifications_insert_writer on public.analysis_coordinate_verifications
  for insert to authenticated
  with check (study_id = any ((select private.writable_study_ids())::uuid[]));
create policy analysis_coordinate_verifications_update_writer on public.analysis_coordinate_verifications
  for update to authenticated
  using (study_id = any ((select private.writable_study_ids())::uuid[]))
  with check (study_id = any ((select private.writable_study_ids())::uuid[]));

revoke all on table public.analysis_coordinate_verifications from public, anon, authenticated, service_role;
grant select, insert, update on table public.analysis_coordinate_verifications to authenticated;
grant select, insert, update on table public.analysis_coordinate_verifications to service_role;

-- ---------------------------------------------------------------- section reviews

alter table public.analysis_section_reviews
  add column measurement_source text not null default 'pupil_aoi',
  add column aoi_set_id uuid,
  add column aoi_set_version integer,
  add column aoi_geometry_sha256 text,
  add column aoi_image_sha256 text,
  add column coordinate_verification_id uuid,
  add column classification_algorithm text,
  add column ignore_ms numeric(16, 3),
  add column ignore_count integer,
  add column outside_all_aois_ms numeric(16, 3),
  add column outside_all_aois_count integer;
alter table public.analysis_section_reviews alter column measurement_source drop default;

alter table public.analysis_section_reviews
  drop constraint analysis_section_reviews_decision_consistent,
  add constraint analysis_section_reviews_aoi_set_fkey
    foreign key (study_id, aoi_set_id)
    references public.aoi_sets (study_id, id),
  add constraint analysis_section_reviews_verification_fkey
    foreign key (study_id, coordinate_verification_id)
    references public.analysis_coordinate_verifications (study_id, id),
  add constraint analysis_section_reviews_source_valid
    check (measurement_source in ('pupil_aoi', 'local_aoi')),
  -- As in 0012, and by source: a pupil_aoi approval names a version code of the
  -- Pupil Cloud AOIs, a local_aoi approval an AOI set and a verification.
  add constraint analysis_section_reviews_decision_consistent check (
    (decision = 'approved' and reason_code is null and condition_id is not null
      and reference_image_id is not null
      and (
        (measurement_source = 'pupil_aoi' and aoi_version_id is not null)
        or (measurement_source = 'local_aoi' and aoi_set_id is not null
          and coordinate_verification_id is not null)
      ))
    or (decision = 'rejected' and reason_code is not null)
    or (decision = 'withdrawn' and reason_code is null)
  ),
  add constraint analysis_section_reviews_local_consistent check (
    (measurement_source = 'pupil_aoi'
      and num_nonnulls(aoi_set_id, aoi_set_version, aoi_geometry_sha256, aoi_image_sha256,
        coordinate_verification_id, classification_algorithm, ignore_ms, ignore_count,
        outside_all_aois_ms, outside_all_aois_count) = 0)
    or (measurement_source = 'local_aoi'
      and origin = 'pupil_native'
      and aoi_version_id is null
      and cardinality(label_sha256s) = 0
      and num_nonnulls(aoi_set_id, aoi_set_version, aoi_geometry_sha256, aoi_image_sha256) in (0, 4)
      and num_nonnulls(classification_algorithm, ignore_ms, ignore_count,
        outside_all_aois_ms, outside_all_aois_count) = 5)
  ),
  add constraint analysis_section_reviews_local_valid check (
    (aoi_set_version is null or aoi_set_version >= 1)
    and (aoi_geometry_sha256 is null or aoi_geometry_sha256 ~ '^[0-9a-f]{64}$')
    and (aoi_image_sha256 is null or aoi_image_sha256 ~ '^[0-9a-f]{64}$')
    and (classification_algorithm is null or classification_algorithm ~ '^[a-z0-9][a-z0-9._-]{0,63}$')
    and coalesce(ignore_ms, 0) >= 0 and coalesce(ignore_count, 0) >= 0
    and coalesce(outside_all_aois_ms, 0) >= 0 and coalesce(outside_all_aois_count, 0) >= 0
  );

create index analysis_section_reviews_aoi_set_idx
  on public.analysis_section_reviews (study_id, aoi_set_id);
create index analysis_section_reviews_verification_idx
  on public.analysis_section_reviews (study_id, coordinate_verification_id);

drop trigger analysis_section_reviews_10_protect on public.analysis_section_reviews;
create trigger analysis_section_reviews_10_protect before update on public.analysis_section_reviews
  for each row execute function private.protect_columns(
    'id', 'study_id', 'run_id', 'section_sha256', 'logical_sha256', 'origin', 'group_sha256',
    'recording_id', 'measurement_source');

-- As in 0012, with the measurement source of the run and, for a local_aoi
-- approval, the approved AOI set and the active coordinate verification.
create or replace function private.guard_analysis_section_review()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_relevant boolean;
begin
  if tg_op = 'INSERT' and not exists (
    select 1 from public.analysis_runs as r
    where r.study_id = new.study_id and r.id = new.run_id
      and r.measurement_source = new.measurement_source
  ) then
    raise exception 'a section decision has the measurement source of its run' using errcode = '23514';
  end if;

  if new.decision <> 'approved' then
    return new;
  end if;
  if tg_op = 'INSERT' then
    v_relevant := true;
  else
    v_relevant := (new.decision, new.session_id, new.condition_id, new.printed_language,
                   new.reference_image_id, new.aoi_version_id, new.source_file_sha256s,
                   new.context_sha256, new.configuration_sha256, new.data_sha256,
                   new.aoi_set_id, new.aoi_set_version, new.aoi_geometry_sha256,
                   new.aoi_image_sha256, new.coordinate_verification_id,
                   new.classification_algorithm)
      is distinct from (old.decision, old.session_id, old.condition_id, old.printed_language,
                        old.reference_image_id, old.aoi_version_id, old.source_file_sha256s,
                        old.context_sha256, old.configuration_sha256, old.data_sha256,
                        old.aoi_set_id, old.aoi_set_version, old.aoi_geometry_sha256,
                        old.aoi_image_sha256, old.coordinate_verification_id,
                        old.classification_algorithm);
  end if;
  if not v_relevant then
    return new;
  end if;

  if not exists (
    select 1
    from public.recordings as r
    join public.experimental_conditions as c
      on c.study_id = r.study_id and c.id = r.condition_id
    where r.study_id = new.study_id
      and r.id = new.recording_id
      and r.archived_at is null
      and r.session_id = new.session_id
      and r.condition_id = new.condition_id
      and c.printed_language is not distinct from new.printed_language
  ) then
    raise exception 'an approved section matches the current classification of its recording'
      using errcode = '23514';
  end if;

  if new.measurement_source = 'pupil_aoi' then
    if not exists (
      select 1 from public.analysis_aoi_versions as a
      where a.study_id = new.study_id
        and a.id = new.aoi_version_id
        and a.reference_image_id = new.reference_image_id
    ) then
      raise exception 'the AOI version of an approval belongs to its reference image' using errcode = '23514';
    end if;
  else
    if not exists (
      select 1
      from public.aoi_sets as s
      join public.reference_images as i
        on i.study_id = s.study_id and i.id = s.reference_image_id
      where s.study_id = new.study_id
        and s.id = new.aoi_set_id
        and s.reference_image_id = new.reference_image_id
        and s.status = 'approved'
        and s.archived_at is null
        and s.version_number = new.aoi_set_version
        and s.geometry_sha256 = new.aoi_geometry_sha256
        and s.image_sha256 = new.aoi_image_sha256
        and i.content_sha256 = new.aoi_image_sha256
    ) then
      raise exception 'a local_aoi approval uses the approved AOI set of its reference image'
        using errcode = '23514';
    end if;
    if not exists (
      select 1 from public.analysis_coordinate_verifications as c
      where c.study_id = new.study_id
        and c.id = new.coordinate_verification_id
        and c.run_id = new.run_id
        and c.group_sha256 = new.group_sha256
        and c.reference_image_id = new.reference_image_id
        and c.library_image_sha256 = new.aoi_image_sha256
        and c.withdrawn_at is null
    ) then
      raise exception 'a local_aoi approval needs an active coordinate verification of its folder'
        using errcode = '23514';
    end if;
  end if;

  if exists (
    select 1
    from unnest(new.source_file_sha256s) as s (sha)
    where not exists (
      select 1 from public.analysis_source_files as f
      where f.study_id = new.study_id and f.run_id = new.run_id and f.sha256 = s.sha
    )
  ) then
    raise exception 'the source files of an approval are registered in its run' using errcode = '23514';
  end if;
  return new;
end;
$$;

-- ---------------------------------------------------------------- history of decisions

create table public.analysis_section_review_history (
  id uuid primary key default gen_random_uuid(),
  study_id uuid not null references public.studies (id),
  run_id uuid not null,
  review_id uuid not null,
  -- The version of the review this state was.
  review_version integer not null,
  -- The review row as it was, without the study and the bookkeeping columns:
  -- identifiers, hashes, codes, counts and totals only.
  snapshot jsonb not null,
  replaced_by_member_id uuid not null,
  replaced_at timestamptz not null default now(),
  version integer not null default 1,
  constraint analysis_section_review_history_run_fkey
    foreign key (study_id, run_id)
    references public.analysis_runs (study_id, id),
  constraint analysis_section_review_history_review_fkey
    foreign key (study_id, review_id)
    references public.analysis_section_reviews (study_id, id),
  constraint analysis_section_review_history_replaced_by_fkey
    foreign key (study_id, replaced_by_member_id)
    references public.study_members (study_id, id),
  constraint analysis_section_review_history_version_valid check (review_version >= 1 and version = 1),
  constraint analysis_section_review_history_unique unique (study_id, review_id, review_version),
  constraint analysis_section_review_history_study_id_id_key unique (study_id, id)
);

comment on table public.analysis_section_review_history is
  'Superseded states of section decisions: written by a trigger when a decision is replaced or withdrawn. Append only; no API role can write it.';

create index analysis_section_review_history_run_idx
  on public.analysis_section_review_history (study_id, run_id);

-- SECURITY DEFINER: no API role holds INSERT on the history. It runs only as the
-- trigger of an update that the caller was already allowed to make.
create function private.record_section_review_history()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_bookkeeping constant text[] := array[
    'created_at', 'created_by', 'updated_at', 'updated_by', 'version', 'decided_at'
  ];
begin
  if (to_jsonb(new) - v_bookkeeping) is distinct from (to_jsonb(old) - v_bookkeeping) then
    insert into public.analysis_section_review_history (
      study_id, run_id, review_id, review_version, snapshot, replaced_by_member_id, replaced_at
    ) values (
      old.study_id, old.run_id, old.id, old.version,
      to_jsonb(old) - array['study_id', 'created_at', 'created_by', 'updated_at', 'updated_by'],
      new.decided_by_member_id, now()
    );
  end if;
  return null;
end;
$$;

alter table public.analysis_section_review_history enable row level security;

create trigger analysis_section_reviews_history after update on public.analysis_section_reviews
  for each row execute function private.record_section_review_history();
create trigger analysis_section_review_history_10_immutable before update on public.analysis_section_review_history
  for each row execute function private.reject_row_change();
create trigger analysis_section_review_history_audit after insert or update or delete on public.analysis_section_review_history
  for each row execute function private.write_audit();

create policy analysis_section_review_history_select_member on public.analysis_section_review_history
  for select to authenticated
  using (study_id = any ((select private.readable_study_ids())::uuid[]));

revoke all on table public.analysis_section_review_history from public, anon, authenticated, service_role;
grant select on table public.analysis_section_review_history to authenticated;
grant select on table public.analysis_section_review_history to service_role;

revoke all on function private.guard_coordinate_verification() from public, anon, authenticated;
revoke all on function private.guard_analysis_section_review() from public, anon, authenticated;
revoke all on function private.record_section_review_history() from public, anon, authenticated;

-- ---------------------------------------------------------------- save function

create or replace function public.save_study_changes(p_study_id uuid, p_operations jsonb)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  c_max_operations constant integer := 2000;
  v_op jsonb;
  v_entity text;
  v_kind text;
  v_id uuid;
  v_version integer;
  v_values jsonb;
  v_count integer;
  v_exists boolean;
  v_created_sessions uuid[] := '{}';
  v_participant public.participants;
  v_session public.sessions;
  v_condition public.experimental_conditions;
  v_recording public.recordings;
  v_questionnaire public.questionnaires;
  v_task public.tasks;
  v_coding public.page_turn_codings;
  v_decision public.h3_decisions;
  v_edition public.stimulus_editions;
  v_image public.reference_images;
  v_segment public.spread_segments;
  v_run public.analysis_runs;
  v_source public.analysis_source_files;
  v_aoi public.analysis_aoi_versions;
  v_label public.analysis_label_assignments;
  v_confirmation public.analysis_reference_confirmations;
  v_review public.analysis_section_reviews;
  v_choice public.analysis_session_choices;
  v_export public.analysis_exports;
  v_aoi_set public.aoi_sets;
  v_verification public.analysis_coordinate_verifications;
begin
  if p_study_id is null or p_operations is null or jsonb_typeof(p_operations) <> 'array' then
    raise exception 'malformed change set' using errcode = '22023';
  end if;
  if jsonb_array_length(p_operations) = 0 or jsonb_array_length(p_operations) > c_max_operations then
    raise exception 'a change set holds between 1 and % operations', c_max_operations
      using errcode = '22023';
  end if;

  -- The role comes from the membership in the database, never from the request.
  if not (p_study_id = any ((select private.writable_study_ids())::uuid[])) then
    raise exception 'no write access to this study' using errcode = '42501';
  end if;

  for v_op in select o.value from jsonb_array_elements(p_operations) as o loop
    if jsonb_typeof(v_op) <> 'object' then
      raise exception 'malformed operation' using errcode = '22023';
    end if;
    v_entity := v_op ->> 'entity';
    v_kind := v_op ->> 'kind';
    v_id := (v_op ->> 'id')::uuid;
    v_version := (v_op ->> 'version')::integer;
    v_values := coalesce(v_op -> 'values', '{}'::jsonb);
    if jsonb_typeof(v_values) <> 'object' then
      raise exception 'malformed operation values' using errcode = '22023';
    end if;
    if v_kind in ('update', 'archive') and (v_id is null or v_version is null) then
      raise exception 'an update names the record and the version it was based on'
        using errcode = '22023';
    end if;
    if v_kind = 'create' and v_id is null then
      raise exception 'a new record needs an identifier' using errcode = '22023';
    end if;

    v_count := null;

    -- ---------------------------------------------------------------- participants
    if v_entity = 'participant' and v_kind = 'create' then
      v_participant := jsonb_populate_record(null::public.participants, v_values);
      insert into public.participants (
        id, study_id, role, participant_code, dyad_code, family_code, sex,
        language_exposure, status, registered_on
      ) values (
        v_id, p_study_id, v_participant.role, v_participant.participant_code,
        v_participant.dyad_code, v_participant.family_code, v_participant.sex,
        v_participant.language_exposure, v_participant.status, v_participant.registered_on
      );

    elsif v_entity = 'participant' and v_kind = 'update' then
      v_participant := jsonb_populate_record(null::public.participants, v_values);
      if jsonb_typeof(v_values -> 'archived') is distinct from 'boolean' then
        raise exception 'a participant update states whether the record is archived'
          using errcode = '22023';
      end if;
      update public.participants as p set
        participant_code = v_participant.participant_code,
        family_code = v_participant.family_code,
        sex = v_participant.sex,
        language_exposure = v_participant.language_exposure,
        status = v_participant.status,
        registered_on = v_participant.registered_on,
        -- The archive guard sets the time and actor and requires an administrator
        -- when the archive state changes.
        archived_at = case
          when (v_values ->> 'archived')::boolean then coalesce(p.archived_at, now())
          else null
        end
      where p.id = v_id and p.study_id = p_study_id and p.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- sessions
    elsif v_entity = 'session' and v_kind = 'create' then
      v_session := jsonb_populate_record(null::public.sessions, v_values);
      -- The three expected condition rows are created by the trigger of 0001.
      insert into public.sessions (
        id, study_id, participant_id, sequence_number, status, experiment_date, age_months,
        researcher_member_id, protocol_version, assigned_order, participation,
        completion_reason, interruption_reasons
      ) values (
        v_id, p_study_id, v_session.participant_id, v_session.sequence_number, v_session.status,
        v_session.experiment_date, v_session.age_months, v_session.researcher_member_id,
        v_session.protocol_version, v_session.assigned_order, v_session.participation,
        v_session.completion_reason, v_session.interruption_reasons
      );
      v_created_sessions := v_created_sessions || v_id;

    elsif v_entity = 'session' and v_kind = 'update' then
      v_session := jsonb_populate_record(null::public.sessions, v_values);
      update public.sessions as s set
        status = v_session.status,
        experiment_date = v_session.experiment_date,
        age_months = v_session.age_months,
        researcher_member_id = v_session.researcher_member_id,
        protocol_version = v_session.protocol_version,
        assigned_order = v_session.assigned_order,
        participation = v_session.participation,
        completion_reason = v_session.completion_reason,
        interruption_reasons = v_session.interruption_reasons
      where s.id = v_id and s.study_id = p_study_id and s.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- conditions
    elsif v_entity = 'condition' and v_kind = 'update' then
      v_condition := jsonb_populate_record(null::public.experimental_conditions, v_values);
      update public.experimental_conditions as c set
        story_id = v_condition.story_id,
        printed_language = v_condition.printed_language,
        presentation_order = v_condition.presentation_order,
        participation = v_condition.participation,
        spreads_presented = v_condition.spreads_presented,
        interruption_reason = v_condition.interruption_reason
      where c.id = v_id and c.study_id = p_study_id and c.version = v_version;
      get diagnostics v_count = row_count;

    elsif v_entity = 'condition' and v_kind = 'initialize' then
      -- The observed values of a condition of a session created earlier in this
      -- same change set. The row was created by the database a moment ago, so it
      -- is identified by session and type instead of by a version.
      v_condition := jsonb_populate_record(null::public.experimental_conditions, v_values);
      if v_condition.session_id is null or not (v_condition.session_id = any (v_created_sessions)) then
        raise exception 'conditions can be initialised only for a session created in the same change set'
          using errcode = '22023';
      end if;
      update public.experimental_conditions as c set
        story_id = v_condition.story_id,
        printed_language = v_condition.printed_language,
        presentation_order = v_condition.presentation_order,
        participation = v_condition.participation,
        spreads_presented = v_condition.spreads_presented,
        interruption_reason = v_condition.interruption_reason
      where c.study_id = p_study_id
        and c.session_id = v_condition.session_id
        and c.condition_type = v_condition.condition_type;
      get diagnostics v_count = row_count;
      if v_count <> 1 then
        raise exception 'unknown condition type' using errcode = '22023';
      end if;

    -- ---------------------------------------------------------------- recordings
    elsif v_entity = 'recording' and v_kind = 'create' then
      v_recording := jsonb_populate_record(null::public.recordings, v_values);
      -- 0009: a create without a classification (for example from the Edge
      -- Function pupil-sync-recordings of Phase 10A) is "pending".
      insert into public.recordings (
        id, study_id, session_id, condition_id, pupil_cloud_recording_id, recorded_at,
        duration_seconds, availability, quality_review, mapping_status, aoi_status,
        quality_flags, classification_status, observed_story_id, observed_printed_language
      ) values (
        v_id, p_study_id, v_recording.session_id, v_recording.condition_id,
        v_recording.pupil_cloud_recording_id, v_recording.recorded_at,
        v_recording.duration_seconds, v_recording.availability, v_recording.quality_review,
        v_recording.mapping_status, v_recording.aoi_status, v_recording.quality_flags,
        coalesce(v_recording.classification_status, 'pending'),
        v_recording.observed_story_id, v_recording.observed_printed_language
      );

    elsif v_entity = 'recording' and v_kind = 'update' then
      v_recording := jsonb_populate_record(null::public.recordings, v_values);
      -- 0007: an update states the condition explicitly (NULL = not classified),
      -- so that a payload without the key cannot clear a classification.
      if not (v_values ? 'condition_id') then
        raise exception 'a recording update states its condition' using errcode = '22023';
      end if;
      -- The session and the start time stay as created; the composite foreign
      -- key keeps the condition in the session of the recording.
      update public.recordings as r set
        condition_id = v_recording.condition_id,
        pupil_cloud_recording_id = v_recording.pupil_cloud_recording_id,
        duration_seconds = v_recording.duration_seconds,
        availability = v_recording.availability,
        quality_review = v_recording.quality_review,
        mapping_status = v_recording.mapping_status,
        aoi_status = v_recording.aoi_status,
        quality_flags = v_recording.quality_flags,
        -- 0009: the classification review is written only when the update states
        -- it, all three columns together; an update without it (an earlier
        -- build) keeps them as they are. The check constraint
        -- recordings_classification_consistent keeps them consistent with the
        -- condition.
        classification_status = case when v_values ? 'classification_status'
          then v_recording.classification_status else r.classification_status end,
        observed_story_id = case when v_values ? 'classification_status'
          then v_recording.observed_story_id else r.observed_story_id end,
        observed_printed_language = case when v_values ? 'classification_status'
          then v_recording.observed_printed_language else r.observed_printed_language end
      where r.id = v_id and r.study_id = p_study_id and r.version = v_version;
      get diagnostics v_count = row_count;

    elsif v_entity = 'recording' and v_kind = 'archive' then
      -- Removing a recording reference keeps the row: it is archived, which only
      -- an administrator may do (archive guard).
      update public.recordings as r set archived_at = now()
      where r.id = v_id and r.study_id = p_study_id and r.version = v_version
        and r.archived_at is null;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- questionnaires
    elsif v_entity = 'questionnaire' and v_kind = 'create' then
      v_questionnaire := jsonb_populate_record(null::public.questionnaires, v_values);
      insert into public.questionnaires (
        id, study_id, participant_id, session_id, questionnaire_type, questionnaire_version,
        status, completed_on, vocabulary_score, grammatical_complexity_score, language_use_score
      ) values (
        v_id, p_study_id, v_questionnaire.participant_id, v_questionnaire.session_id,
        v_questionnaire.questionnaire_type, v_questionnaire.questionnaire_version,
        v_questionnaire.status, v_questionnaire.completed_on, v_questionnaire.vocabulary_score,
        v_questionnaire.grammatical_complexity_score, v_questionnaire.language_use_score
      );

    elsif v_entity = 'questionnaire' and v_kind = 'update' then
      v_questionnaire := jsonb_populate_record(null::public.questionnaires, v_values);
      update public.questionnaires as q set
        questionnaire_version = v_questionnaire.questionnaire_version,
        status = v_questionnaire.status,
        completed_on = v_questionnaire.completed_on,
        vocabulary_score = v_questionnaire.vocabulary_score,
        grammatical_complexity_score = v_questionnaire.grammatical_complexity_score,
        language_use_score = v_questionnaire.language_use_score
      where q.id = v_id and q.study_id = p_study_id and q.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- tasks
    elsif v_entity = 'task' and v_kind = 'create' then
      v_task := jsonb_populate_record(null::public.tasks, v_values);
      insert into public.tasks (
        id, study_id, title, category, status, due_on, assignee_member_id, participant_id,
        recording_id
      ) values (
        v_id, p_study_id, v_task.title, v_task.category, v_task.status, v_task.due_on,
        v_task.assignee_member_id, v_task.participant_id, v_task.recording_id
      );

    elsif v_entity = 'task' and v_kind = 'update' then
      v_task := jsonb_populate_record(null::public.tasks, v_values);
      update public.tasks as t set
        title = v_task.title,
        category = v_task.category,
        status = v_task.status,
        due_on = v_task.due_on,
        assignee_member_id = v_task.assignee_member_id,
        participant_id = v_task.participant_id,
        recording_id = v_task.recording_id
      where t.id = v_id and t.study_id = p_study_id and t.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- page-turn codings (0008)
    elsif v_entity = 'page_turn_coding' and v_kind = 'create' then
      v_coding := jsonb_populate_record(null::public.page_turn_codings, v_values);
      -- 0010: start_captured and assistance (coding version 2). reviewed_at is
      -- set by the review guard, never by the request.
      insert into public.page_turn_codings (
        id, study_id, condition_id, recording_id, direction, presented_open_at_middle,
        first_turn_time_ms, coder_member_id, coding_version, coded_on, start_captured,
        assistance
      ) values (
        v_id, p_study_id, v_coding.condition_id, v_coding.recording_id, v_coding.direction,
        v_coding.presented_open_at_middle, v_coding.first_turn_time_ms, v_coding.coder_member_id,
        v_coding.coding_version, v_coding.coded_on, v_coding.start_captured, v_coding.assistance
      );

    elsif v_entity = 'page_turn_coding' and v_kind = 'update' then
      v_coding := jsonb_populate_record(null::public.page_turn_codings, v_values);
      if jsonb_typeof(v_values -> 'archived') is distinct from 'boolean' then
        raise exception 'a page-turn coding update states whether the record is archived'
          using errcode = '22023';
      end if;
      -- The condition and the coding version stay as created (protect trigger).
      update public.page_turn_codings as k set
        recording_id = v_coding.recording_id,
        direction = v_coding.direction,
        presented_open_at_middle = v_coding.presented_open_at_middle,
        first_turn_time_ms = v_coding.first_turn_time_ms,
        coder_member_id = v_coding.coder_member_id,
        coded_on = v_coding.coded_on,
        -- 0010: written only when the update states them (an earlier build keeps
        -- them); the check constraint requires them from coding version 2.
        start_captured = case when v_values ? 'start_captured'
          then v_coding.start_captured else k.start_captured end,
        assistance = case when v_values ? 'assistance'
          then v_coding.assistance else k.assistance end,
        -- The archive guard sets the time and actor and requires an administrator
        -- when the archive state changes.
        archived_at = case
          when (v_values ->> 'archived')::boolean then coalesce(k.archived_at, now())
          else null
        end
      where k.id = v_id and k.study_id = p_study_id and k.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- H3 decisions (0010)
    elsif v_entity = 'h3_decision' and v_kind = 'create' then
      v_decision := jsonb_populate_record(null::public.h3_decisions, v_values);
      -- decided_at is set by the guard; decided_by_member_id must be the caller.
      insert into public.h3_decisions (
        id, study_id, participant_id, outcome, coding_id, reason, decided_by_member_id
      ) values (
        v_id, p_study_id, v_decision.participant_id, v_decision.outcome, v_decision.coding_id,
        v_decision.reason, v_decision.decided_by_member_id
      );

    elsif v_entity = 'h3_decision' and v_kind = 'update' then
      v_decision := jsonb_populate_record(null::public.h3_decisions, v_values);
      if jsonb_typeof(v_values -> 'archived') is distinct from 'boolean' then
        raise exception 'an H3 decision update states whether the record is archived'
          using errcode = '22023';
      end if;
      -- The child stays as created (protect trigger). A correction is a new
      -- decision of the caller, at the time of the save.
      update public.h3_decisions as d set
        outcome = v_decision.outcome,
        coding_id = v_decision.coding_id,
        reason = v_decision.reason,
        decided_by_member_id = v_decision.decided_by_member_id,
        archived_at = case
          when (v_values ->> 'archived')::boolean then coalesce(d.archived_at, now())
          else null
        end
      where d.id = v_id and d.study_id = p_study_id and d.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- stimulus editions (0011)
    elsif v_entity = 'stimulus_edition' and v_kind = 'create' then
      v_edition := jsonb_populate_record(null::public.stimulus_editions, v_values);
      insert into public.stimulus_editions (
        id, study_id, story_id, printed_language, edition_code
      ) values (
        v_id, p_study_id, v_edition.story_id, v_edition.printed_language, v_edition.edition_code
      );

    elsif v_entity = 'stimulus_edition' and v_kind = 'update' then
      if jsonb_typeof(v_values -> 'archived') is distinct from 'boolean' then
        raise exception 'an edition update states whether the record is archived'
          using errcode = '22023';
      end if;
      -- The story, language and code stay as created (protect trigger); only the
      -- archive state changes, which the archive guard allows administrators only.
      update public.stimulus_editions as e set
        archived_at = case
          when (v_values ->> 'archived')::boolean then coalesce(e.archived_at, now())
          else null
        end
      where e.id = v_id and e.study_id = p_study_id and e.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- reference images (0011)
    elsif v_entity = 'reference_image' and v_kind = 'create' then
      -- A revision is created only; there is no update branch. Metadata and the
      -- SHA-256 only: no image, file name or path is ever sent.
      v_image := jsonb_populate_record(null::public.reference_images, v_values);
      insert into public.reference_images (
        id, study_id, edition_id, sequence_position, image_kind, revision, content_sha256,
        width_px, height_px, byte_size, page_label
      ) values (
        v_id, p_study_id, v_image.edition_id, v_image.sequence_position, v_image.image_kind,
        v_image.revision, v_image.content_sha256, v_image.width_px, v_image.height_px,
        v_image.byte_size, v_image.page_label
      );

    -- ---------------------------------------------------------------- spread segments (0011)
    elsif v_entity = 'spread_segment' and v_kind = 'create' then
      v_segment := jsonb_populate_record(null::public.spread_segments, v_values);
      -- reviewed_at is set by the guard; reviewer_member_id must be the caller.
      -- The timebase is fixed (scene_video_ms) and not taken from the request.
      insert into public.spread_segments (
        id, study_id, recording_id, reference_image_id, start_ms, end_ms, reviewer_member_id
      ) values (
        v_id, p_study_id, v_segment.recording_id, v_segment.reference_image_id,
        v_segment.start_ms, v_segment.end_ms, v_segment.reviewer_member_id
      );

    elsif v_entity = 'spread_segment' and v_kind = 'update' then
      v_segment := jsonb_populate_record(null::public.spread_segments, v_values);
      if jsonb_typeof(v_values -> 'archived') is distinct from 'boolean' then
        raise exception 'a segment update states whether the record is archived'
          using errcode = '22023';
      end if;
      -- The recording stays as created (protect trigger). A correction is a
      -- review of the caller, at the time of the save.
      update public.spread_segments as g set
        reference_image_id = v_segment.reference_image_id,
        start_ms = v_segment.start_ms,
        end_ms = v_segment.end_ms,
        reviewer_member_id = v_segment.reviewer_member_id,
        archived_at = case
          when (v_values ->> 'archived')::boolean then coalesce(g.archived_at, now())
          else null
        end
      where g.id = v_id and g.study_id = p_study_id and g.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- analysis runs (0012)
    elsif v_entity = 'analysis_run' and v_kind = 'create' then
      v_run := jsonb_populate_record(null::public.analysis_runs, v_values);
      -- decided_at is set by the guard; decided_by_member_id must be the caller.
      insert into public.analysis_runs (
        id, study_id, code, duration_unit, start_unit, metrics_unit, fixation_columns,
        metrics_columns, cdi_scoring_verified, measurement_source, decided_by_member_id
      ) values (
        v_id, p_study_id, v_run.code, v_run.duration_unit, v_run.start_unit, v_run.metrics_unit,
        coalesce(v_run.fixation_columns, '{}'::jsonb), coalesce(v_run.metrics_columns, '{}'::jsonb),
        coalesce(v_run.cdi_scoring_verified, false), v_run.measurement_source, v_run.decided_by_member_id
      );

    elsif v_entity = 'analysis_run' and v_kind = 'update' then
      v_run := jsonb_populate_record(null::public.analysis_runs, v_values);
      if jsonb_typeof(v_values -> 'archived') is distinct from 'boolean' then
        raise exception 'an analysis run update states whether the record is archived'
          using errcode = '22023';
      end if;
      -- The code and the measurement source stay as created (protect trigger).
      -- The archive guard requires an
      -- administrator when the archive state changes.
      update public.analysis_runs as a set
        duration_unit = v_run.duration_unit,
        start_unit = v_run.start_unit,
        metrics_unit = v_run.metrics_unit,
        fixation_columns = coalesce(v_run.fixation_columns, '{}'::jsonb),
        metrics_columns = coalesce(v_run.metrics_columns, '{}'::jsonb),
        cdi_scoring_verified = coalesce(v_run.cdi_scoring_verified, false),
        decided_by_member_id = v_run.decided_by_member_id,
        archived_at = case
          when (v_values ->> 'archived')::boolean then coalesce(a.archived_at, now())
          else null
        end
      where a.id = v_id and a.study_id = p_study_id and a.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- analysis source files (0012)
    elsif v_entity = 'analysis_source_file' and v_kind = 'create' then
      -- Created only: a recorded file never changes. Hash, kind, size and rows only.
      v_source := jsonb_populate_record(null::public.analysis_source_files, v_values);
      insert into public.analysis_source_files (
        id, study_id, run_id, sha256, file_kind, byte_size, row_count, group_sha256,
        decided_by_member_id
      ) values (
        v_id, p_study_id, v_source.run_id, v_source.sha256, v_source.file_kind, v_source.byte_size,
        v_source.row_count, v_source.group_sha256, v_source.decided_by_member_id
      );

    -- ---------------------------------------------------------------- AOI versions (0012)
    elsif v_entity = 'analysis_aoi_version' and v_kind = 'create' then
      -- Created only: a changed AOI definition is a new version.
      v_aoi := jsonb_populate_record(null::public.analysis_aoi_versions, v_values);
      insert into public.analysis_aoi_versions (
        id, study_id, reference_image_id, code, decided_by_member_id
      ) values (
        v_id, p_study_id, v_aoi.reference_image_id, v_aoi.code, v_aoi.decided_by_member_id
      );

    -- ---------------------------------------------------------------- label assignments (0012)
    elsif v_entity = 'analysis_label_assignment' and v_kind = 'create' then
      v_label := jsonb_populate_record(null::public.analysis_label_assignments, v_values);
      insert into public.analysis_label_assignments (
        id, study_id, run_id, label_kind, label_sha256, assignment, decided_by_member_id
      ) values (
        v_id, p_study_id, v_label.run_id, v_label.label_kind, v_label.label_sha256,
        v_label.assignment, v_label.decided_by_member_id
      );

    elsif v_entity = 'analysis_label_assignment' and v_kind = 'update' then
      v_label := jsonb_populate_record(null::public.analysis_label_assignments, v_values);
      -- The run, kind and label stay as created (protect trigger).
      update public.analysis_label_assignments as l set
        assignment = v_label.assignment,
        decided_by_member_id = v_label.decided_by_member_id
      where l.id = v_id and l.study_id = p_study_id and l.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- reference confirmations (0012)
    elsif v_entity = 'analysis_reference_confirmation' and v_kind = 'create' then
      v_confirmation := jsonb_populate_record(null::public.analysis_reference_confirmations, v_values);
      insert into public.analysis_reference_confirmations (
        id, study_id, run_id, group_sha256, reference_image_id, basis, export_image_sha256,
        decided_by_member_id
      ) values (
        v_id, p_study_id, v_confirmation.run_id, v_confirmation.group_sha256,
        v_confirmation.reference_image_id, v_confirmation.basis, v_confirmation.export_image_sha256,
        v_confirmation.decided_by_member_id
      );

    elsif v_entity = 'analysis_reference_confirmation' and v_kind = 'update' then
      v_confirmation := jsonb_populate_record(null::public.analysis_reference_confirmations, v_values);
      -- The run and the folder stay as created (protect trigger).
      update public.analysis_reference_confirmations as f set
        reference_image_id = v_confirmation.reference_image_id,
        basis = v_confirmation.basis,
        export_image_sha256 = v_confirmation.export_image_sha256,
        decided_by_member_id = v_confirmation.decided_by_member_id
      where f.id = v_id and f.study_id = p_study_id and f.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- coordinate verifications (0014)
    elsif v_entity = 'analysis_coordinate_verification' and v_kind = 'create' then
      v_verification := jsonb_populate_record(null::public.analysis_coordinate_verifications, v_values);
      insert into public.analysis_coordinate_verifications (
        id, study_id, run_id, group_sha256, reference_image_id, library_image_sha256,
        export_image_sha256, image_width_px, image_height_px, dimension_basis, source_format,
        coordinate_convention, check_codes, known_points, decided_by_member_id
      ) values (
        v_id, p_study_id, v_verification.run_id, v_verification.group_sha256,
        v_verification.reference_image_id, v_verification.library_image_sha256,
        v_verification.export_image_sha256, v_verification.image_width_px,
        v_verification.image_height_px, v_verification.dimension_basis,
        v_verification.source_format, v_verification.coordinate_convention,
        v_verification.check_codes, v_verification.known_points,
        v_verification.decided_by_member_id
      );

    elsif v_entity = 'analysis_coordinate_verification' and v_kind = 'update' then
      v_verification := jsonb_populate_record(null::public.analysis_coordinate_verifications, v_values);
      -- A verification is only withdrawn; everything else stays as recorded.
      update public.analysis_coordinate_verifications as c set
        withdrawn_by_member_id = v_verification.withdrawn_by_member_id
      where c.id = v_id and c.study_id = p_study_id and c.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- section reviews (0012, 0014)
    elsif v_entity = 'analysis_section_review' and v_kind = 'create' then
      v_review := jsonb_populate_record(null::public.analysis_section_reviews, v_values);
      insert into public.analysis_section_reviews (
        id, study_id, run_id, section_sha256, logical_sha256, origin, group_sha256, recording_id,
        session_id, condition_id, printed_language, decision, reason_code, reference_image_id,
        aoi_version_id, source_file_sha256s, label_sha256s, context_sha256, configuration_sha256,
        data_sha256, row_count, quarantined_row_count, print_ms, print_count, illustration_ms,
        illustration_count, other_print_ms, other_print_count, other_page_ms, other_page_count,
        off_book_ms, off_book_count, mapping_missing_ms, mapping_missing_count, unknown_ms,
        unknown_count, flag_codes, quarantine_codes, measurement_source, aoi_set_id,
        aoi_set_version, aoi_geometry_sha256, aoi_image_sha256, coordinate_verification_id,
        classification_algorithm, ignore_ms, ignore_count, outside_all_aois_ms,
        outside_all_aois_count, decided_by_member_id
      ) values (
        v_id, p_study_id, v_review.run_id, v_review.section_sha256, v_review.logical_sha256,
        v_review.origin, v_review.group_sha256, v_review.recording_id, v_review.session_id,
        v_review.condition_id, v_review.printed_language, v_review.decision, v_review.reason_code,
        v_review.reference_image_id, v_review.aoi_version_id, v_review.source_file_sha256s,
        coalesce(v_review.label_sha256s, '{}'), v_review.context_sha256,
        v_review.configuration_sha256, v_review.data_sha256, v_review.row_count,
        v_review.quarantined_row_count, v_review.print_ms, v_review.print_count,
        v_review.illustration_ms, v_review.illustration_count, v_review.other_print_ms,
        v_review.other_print_count, v_review.other_page_ms, v_review.other_page_count,
        v_review.off_book_ms, v_review.off_book_count, v_review.mapping_missing_ms,
        v_review.mapping_missing_count, v_review.unknown_ms, v_review.unknown_count,
        coalesce(v_review.flag_codes, '{}'), coalesce(v_review.quarantine_codes, '{}'),
        v_review.measurement_source, v_review.aoi_set_id, v_review.aoi_set_version,
        v_review.aoi_geometry_sha256, v_review.aoi_image_sha256,
        v_review.coordinate_verification_id, v_review.classification_algorithm,
        v_review.ignore_ms, v_review.ignore_count, v_review.outside_all_aois_ms,
        v_review.outside_all_aois_count, v_review.decided_by_member_id
      );

    elsif v_entity = 'analysis_section_review' and v_kind = 'update' then
      v_review := jsonb_populate_record(null::public.analysis_section_reviews, v_values);
      -- The run, the section and its recording stay as created (protect trigger).
      -- A new decision is a decision of the caller, at the time of the save.
      update public.analysis_section_reviews as s set
        session_id = v_review.session_id,
        condition_id = v_review.condition_id,
        printed_language = v_review.printed_language,
        decision = v_review.decision,
        reason_code = v_review.reason_code,
        reference_image_id = v_review.reference_image_id,
        aoi_version_id = v_review.aoi_version_id,
        source_file_sha256s = v_review.source_file_sha256s,
        label_sha256s = coalesce(v_review.label_sha256s, '{}'),
        context_sha256 = v_review.context_sha256,
        configuration_sha256 = v_review.configuration_sha256,
        data_sha256 = v_review.data_sha256,
        row_count = v_review.row_count,
        quarantined_row_count = v_review.quarantined_row_count,
        print_ms = v_review.print_ms,
        print_count = v_review.print_count,
        illustration_ms = v_review.illustration_ms,
        illustration_count = v_review.illustration_count,
        other_print_ms = v_review.other_print_ms,
        other_print_count = v_review.other_print_count,
        other_page_ms = v_review.other_page_ms,
        other_page_count = v_review.other_page_count,
        off_book_ms = v_review.off_book_ms,
        off_book_count = v_review.off_book_count,
        mapping_missing_ms = v_review.mapping_missing_ms,
        mapping_missing_count = v_review.mapping_missing_count,
        unknown_ms = v_review.unknown_ms,
        unknown_count = v_review.unknown_count,
        flag_codes = coalesce(v_review.flag_codes, '{}'),
        quarantine_codes = coalesce(v_review.quarantine_codes, '{}'),
        aoi_set_id = v_review.aoi_set_id,
        aoi_set_version = v_review.aoi_set_version,
        aoi_geometry_sha256 = v_review.aoi_geometry_sha256,
        aoi_image_sha256 = v_review.aoi_image_sha256,
        coordinate_verification_id = v_review.coordinate_verification_id,
        classification_algorithm = v_review.classification_algorithm,
        ignore_ms = v_review.ignore_ms,
        ignore_count = v_review.ignore_count,
        outside_all_aois_ms = v_review.outside_all_aois_ms,
        outside_all_aois_count = v_review.outside_all_aois_count,
        decided_by_member_id = v_review.decided_by_member_id
      where s.id = v_id and s.study_id = p_study_id and s.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- session choices (0012)
    elsif v_entity = 'analysis_session_choice' and v_kind = 'create' then
      v_choice := jsonb_populate_record(null::public.analysis_session_choices, v_values);
      insert into public.analysis_session_choices (
        id, study_id, run_id, participant_id, session_id, decided_by_member_id
      ) values (
        v_id, p_study_id, v_choice.run_id, v_choice.participant_id, v_choice.session_id,
        v_choice.decided_by_member_id
      );

    elsif v_entity = 'analysis_session_choice' and v_kind = 'update' then
      v_choice := jsonb_populate_record(null::public.analysis_session_choices, v_values);
      -- The run and the child stay as created (protect trigger).
      update public.analysis_session_choices as k set
        session_id = v_choice.session_id,
        decided_by_member_id = v_choice.decided_by_member_id
      where k.id = v_id and k.study_id = p_study_id and k.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- analysis exports (0012)
    elsif v_entity = 'analysis_export' and v_kind = 'create' then
      -- Created only, by an administrator while the study's switch is on (guard
      -- and insert policy). exported_at is set by the guard.
      v_export := jsonb_populate_record(null::public.analysis_exports, v_values);
      insert into public.analysis_exports (
        id, study_id, run_id, analysis_state_sha256, spec_version, file_names, file_sha256s,
        file_row_counts, warning_codes, warning_counts, child_count, h1_count, h2_count, h3_count,
        exported_by_member_id
      ) values (
        v_id, p_study_id, v_export.run_id, v_export.analysis_state_sha256, v_export.spec_version,
        v_export.file_names, v_export.file_sha256s, v_export.file_row_counts,
        coalesce(v_export.warning_codes, '{}'), coalesce(v_export.warning_counts, '{}'),
        v_export.child_count, v_export.h1_count, v_export.h2_count, v_export.h3_count,
        v_export.exported_by_member_id
      );

    -- ---------------------------------------------------------------- AOI sets (0013)
    elsif v_entity = 'aoi_set' and v_kind = 'create' then
      v_aoi_set := jsonb_populate_record(null::public.aoi_sets, v_values);
      -- A new version is an active draft (the status is not taken from the
      -- request). The guard binds it to its reference image revision, checks its
      -- number and geometry, and records the caller as its author; the times
      -- are set by the database.
      insert into public.aoi_sets (
        id, study_id, reference_image_id, version_number, image_sha256, image_width_px,
        image_height_px, regions, resolutions, geometry_sha256, based_on_set_id,
        created_by_member_id, edited_by_member_id
      ) values (
        v_id, p_study_id, v_aoi_set.reference_image_id, v_aoi_set.version_number,
        v_aoi_set.image_sha256, v_aoi_set.image_width_px, v_aoi_set.image_height_px,
        v_aoi_set.regions, v_aoi_set.resolutions, v_aoi_set.geometry_sha256,
        v_aoi_set.based_on_set_id, v_aoi_set.created_by_member_id, v_aoi_set.edited_by_member_id
      );

    elsif v_entity = 'aoi_set' and v_kind = 'update' then
      v_aoi_set := jsonb_populate_record(null::public.aoi_sets, v_values);
      if jsonb_typeof(v_values -> 'archived') is distinct from 'boolean' then
        raise exception 'an AOI set update states whether the record is archived'
          using errcode = '22023';
      end if;
      -- The image binding, number and author stay as created (protect trigger).
      -- The guard allows only the documented status changes, keeps approved and
      -- superseded sets as they are and sets every time.
      update public.aoi_sets as a set
        status = v_aoi_set.status,
        regions = v_aoi_set.regions,
        resolutions = v_aoi_set.resolutions,
        geometry_sha256 = v_aoi_set.geometry_sha256,
        edited_by_member_id = v_aoi_set.edited_by_member_id,
        reviewed_by_member_id = v_aoi_set.reviewed_by_member_id,
        approved_by_member_id = v_aoi_set.approved_by_member_id,
        superseded_by_set_id = v_aoi_set.superseded_by_set_id,
        archived_at = case
          when (v_values ->> 'archived')::boolean then coalesce(a.archived_at, now())
          else null
        end
      where a.id = v_id and a.study_id = p_study_id and a.version = v_version;
      get diagnostics v_count = row_count;

    else
      raise exception 'unknown operation' using errcode = '22023';
    end if;

    -- An update or archive that changed no row: either someone else saved the
    -- record first (version conflict), or the record is not in this study.
    if v_kind in ('update', 'archive') and v_count = 0 then
      v_exists := case v_entity
        when 'participant' then exists (
          select 1 from public.participants as x where x.id = v_id and x.study_id = p_study_id)
        when 'session' then exists (
          select 1 from public.sessions as x where x.id = v_id and x.study_id = p_study_id)
        when 'condition' then exists (
          select 1 from public.experimental_conditions as x where x.id = v_id and x.study_id = p_study_id)
        when 'recording' then exists (
          select 1 from public.recordings as x where x.id = v_id and x.study_id = p_study_id)
        when 'questionnaire' then exists (
          select 1 from public.questionnaires as x where x.id = v_id and x.study_id = p_study_id)
        when 'task' then exists (
          select 1 from public.tasks as x where x.id = v_id and x.study_id = p_study_id)
        when 'page_turn_coding' then exists (
          select 1 from public.page_turn_codings as x where x.id = v_id and x.study_id = p_study_id)
        when 'h3_decision' then exists (
          select 1 from public.h3_decisions as x where x.id = v_id and x.study_id = p_study_id)
        when 'stimulus_edition' then exists (
          select 1 from public.stimulus_editions as x where x.id = v_id and x.study_id = p_study_id)
        when 'spread_segment' then exists (
          select 1 from public.spread_segments as x where x.id = v_id and x.study_id = p_study_id)
        when 'analysis_run' then exists (
          select 1 from public.analysis_runs as x where x.id = v_id and x.study_id = p_study_id)
        when 'analysis_label_assignment' then exists (
          select 1 from public.analysis_label_assignments as x where x.id = v_id and x.study_id = p_study_id)
        when 'analysis_reference_confirmation' then exists (
          select 1 from public.analysis_reference_confirmations as x where x.id = v_id and x.study_id = p_study_id)
        when 'analysis_coordinate_verification' then exists (
          select 1 from public.analysis_coordinate_verifications as x where x.id = v_id and x.study_id = p_study_id)
        when 'analysis_section_review' then exists (
          select 1 from public.analysis_section_reviews as x where x.id = v_id and x.study_id = p_study_id)
        when 'analysis_session_choice' then exists (
          select 1 from public.analysis_session_choices as x where x.id = v_id and x.study_id = p_study_id)
        when 'aoi_set' then exists (
          select 1 from public.aoi_sets as x where x.id = v_id and x.study_id = p_study_id)
        else false
      end;
      if v_exists then
        raise exception 'version conflict: the record was changed by someone else'
          using errcode = 'RLC01', detail = v_entity || ':' || v_id::text;
      end if;
      raise exception 'record not found in this study'
        using errcode = 'RLN01', detail = v_entity || ':' || v_id::text;
    end if;
  end loop;
end;
$$;

comment on function public.save_study_changes(uuid, jsonb) is
  'Applies the rows of one user action in one transaction, under the caller''s own rights (RLS). Create, update and archive only; versioned updates. 0007: recorded_at on create, condition_id on update. 0008: page-turn codings. 0009: classification review of recordings. 0010: page-turn observations (coding version 2) and H3 decisions. 0011: stimulus editions, reference image revisions (create only) and spread segments. 0012: analysis runs, source files and AOI versions (create only), label assignments, reference confirmations, section reviews, session choices and analysis exports (create only, administrators while enabled). 0013: AOI geometry sets of reference images (versioned: draft, reviewed, approved, superseded). 0014: measurement source of analysis runs, coordinate verifications (create and withdraw) and the local AOI provenance of section reviews.';

-- CREATE OR REPLACE keeps the existing privileges; they are stated again so
-- that this file is correct on its own.
revoke all on function public.save_study_changes(uuid, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.save_study_changes(uuid, jsonb) to authenticated;

notify pgrst, 'reload schema';

-- ############################################################################
-- ## 0015_research_file_storage.sql
-- ############################################################################

-- =============================================================================
-- Reading Lab – migration 0015: research file storage (Phase 18C)
-- =============================================================================
-- Requires migrations 0001–0014. Creates three PRIVATE storage buckets with their
-- policies, three tables (research_files, research_file_recordings,
-- research_enrichments), three switches on studies (all off), and redefines
-- private.guard_study and the transactional save function. No existing record is
-- changed, so no preflight query is needed.
--
-- Why (Phase 18C, docs/research-file-storage.md)
--   The team authorised keeping COPIES of necessary research materials in this
--   Supabase project. Nothing here reads, changes or deletes anything in Pupil
--   Cloud.
--
--   studies.stimulus_storage_enabled, enrichment_storage_enabled,
--   eye_tracking_storage_enabled   one switch per material category. Off by
--       default, changed by hand in the SQL Editor only, refused through the API.
--   research_files            one row per stored file (one content, one kind).
--       The bucket and the path are set by the database: <study id>/<file id>,
--       with no participant code, file name or other description.
--   research_file_recordings  the recordings a file holds data of.
--   research_enrichments      one Pupil Cloud enrichment export: the hashes of
--       the files that make it up. Files are found by hash, so a file shared by
--       two exports is stored once.
--
-- Life of a file
--   reserved   the row exists; the browser may upload the object, once.
--   stored     confirmed: the database found the object, with the stated size.
--   failed     the upload was given up. Final; a new attempt is a new row.
--   missing    the object of a stored file is gone (for example after an
--              authorised deletion). The database checks that it really is.
--   A file is never overwritten. A replacement is a new row that names the row
--   it replaces, with the next version number.
--
-- Access to the objects follows the registry
--   upload     administrators and researchers of an open study, to the path of a
--              reserved row, while the switch of its category is on.
--   download   administrators and researchers; for reference images of the
--              printed books, every active member. Viewers never reach
--              eye-tracking files or enrichment exports.
--   Nobody updates or deletes an object through the API. Authorised deletion is
--   a manual procedure (docs/research-file-storage.md).
--
-- Not included: scene videos. They need a capacity review and a migration of
-- their own.
--
-- What the database cannot check: the content hash of an object. The
-- application verifies it on every download and refuses a file that differs.
--
-- Errors: 42501 for a closed switch, a missing role, a change on behalf of
-- another member or of a fixed column; 23514 for a record that contradicts its
-- sources; 23505 for a content already stored; RLF01 when the object is not in
-- the bucket; RLF02 when its size differs; otherwise as 0004.
-- =============================================================================


-- ---------------------------------------------------------------- switches

alter table public.studies
  add column stimulus_storage_enabled boolean not null default false,
  add column enrichment_storage_enabled boolean not null default false,
  add column eye_tracking_storage_enabled boolean not null default false;

comment on column public.studies.stimulus_storage_enabled is
  'Reference images of the printed books may be uploaded. Changed by hand in the SQL Editor only.';
comment on column public.studies.enrichment_storage_enabled is
  'Pupil Cloud enrichment exports may be uploaded. Changed by hand in the SQL Editor only.';
comment on column public.studies.eye_tracking_storage_enabled is
  'Raw fixation and gaze files of recordings may be uploaded. Changed by hand in the SQL Editor only.';

-- As in 0012, with the storage switches.
create or replace function private.guard_study()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_user in ('authenticated', 'anon')
     and new.data_origin is distinct from old.data_origin then
    raise exception 'the data classification of a study cannot be changed through the API'
      using errcode = '42501';
  end if;
  if current_user in ('authenticated', 'anon')
     and new.analysis_exports_enabled is distinct from old.analysis_exports_enabled then
    raise exception 'the analysis export switch of a study cannot be changed through the API'
      using errcode = '42501';
  end if;
  if current_user in ('authenticated', 'anon')
     and (new.stimulus_storage_enabled, new.enrichment_storage_enabled, new.eye_tracking_storage_enabled)
       is distinct from
       (old.stimulus_storage_enabled, old.enrichment_storage_enabled, old.eye_tracking_storage_enabled) then
    raise exception 'the storage switches of a study cannot be changed through the API'
      using errcode = '42501';
  end if;
  return new;
end;
$$;

revoke all on function private.guard_study() from public, anon, authenticated;

-- ---------------------------------------------------------------- buckets

-- Private buckets. 50,000,000 bytes is within the per-file limit of a Supabase
-- Free project (50 MB). An existing bucket of the same name is made private.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
  ('study-stimuli', 'study-stimuli', false, 50000000, array['image/png']),
  ('study-enrichments', 'study-enrichments', false, 50000000, array['text/csv', 'image/png', 'image/jpeg']),
  ('study-eye-tracking', 'study-eye-tracking', false, 50000000, array['text/csv'])
on conflict (id) do update set
  public = false,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

-- ---------------------------------------------------------------- files

create table public.research_files (
  id uuid primary key default gen_random_uuid(),
  study_id uuid not null references public.studies (id),
  file_kind text not null,
  -- Set by the guard, never by the request.
  bucket_id text not null,
  object_path text not null,
  sha256 text not null,
  byte_size bigint not null,
  mime_type text not null,
  source_type text not null,
  -- 1 for a first file, one more than the replaced file otherwise.
  version_number integer not null default 1,
  replaces_file_id uuid,
  -- The library image of a stimulus file. Its edition follows from it.
  reference_image_id uuid,
  mapper_variant text,
  row_count integer,
  image_width_px integer,
  image_height_px integer,
  upload_status text not null default 'reserved',
  validation_status text not null,
  processing_status text not null,
  uploaded_by_member_id uuid not null,
  reserved_at timestamptz not null default now(),
  stored_at timestamptz,
  archived_at timestamptz,
  archived_by uuid references public.profiles (id),
  created_at timestamptz not null default now(),
  created_by uuid references public.profiles (id),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles (id),
  version integer not null default 1,
  constraint research_files_study_id_id_key unique (study_id, id),
  constraint research_files_object_unique unique (bucket_id, object_path),
  constraint research_files_replaces_fkey
    foreign key (study_id, replaces_file_id)
    references public.research_files (study_id, id),
  constraint research_files_reference_image_fkey
    foreign key (study_id, reference_image_id)
    references public.reference_images (study_id, id),
  constraint research_files_uploaded_by_fkey
    foreign key (study_id, uploaded_by_member_id)
    references public.study_members (study_id, id),
  constraint research_files_kind_valid check (file_kind in (
    'stimulus_image',
    'mapped_fixations', 'aoi_fixations', 'aoi_metrics', 'sections', 'mapped_gaze',
    'export_reference_image',
    'raw_fixations', 'raw_gaze'
  )),
  constraint research_files_bucket_valid check (
    bucket_id = case
      when file_kind = 'stimulus_image' then 'study-stimuli'
      when file_kind in ('raw_fixations', 'raw_gaze') then 'study-eye-tracking'
      else 'study-enrichments'
    end
  ),
  constraint research_files_path_valid check (object_path = study_id::text || '/' || id::text),
  constraint research_files_sha256_valid check (sha256 ~ '^[0-9a-f]{64}$'),
  constraint research_files_size_valid check (byte_size between 0 and 50000000),
  constraint research_files_mime_valid check (
    case
      when file_kind = 'stimulus_image' then mime_type = 'image/png'
      when file_kind = 'export_reference_image' then mime_type in ('image/png', 'image/jpeg')
      else mime_type = 'text/csv'
    end
  ),
  constraint research_files_source_valid check (
    case
      when file_kind = 'stimulus_image' then source_type in ('stimulus_set', 'single_image')
      when file_kind in ('raw_fixations', 'raw_gaze') then source_type = 'pupil_recording_export'
      else source_type = 'pupil_enrichment_export'
    end
  ),
  constraint research_files_version_number_valid check (
    version_number >= 1 and (version_number = 1) = (replaces_file_id is null)
  ),
  constraint research_files_reference_image_consistent
    check ((file_kind = 'stimulus_image') = (reference_image_id is not null)),
  constraint research_files_mapper_valid
    check (mapper_variant is null or mapper_variant in ('reference_image', 'surface', 'manual')),
  constraint research_files_row_count_valid check (row_count is null or row_count >= 0),
  constraint research_files_image_size_valid check (
    case
      when file_kind in ('stimulus_image', 'export_reference_image') then
        num_nonnulls(image_width_px, image_height_px) = 2
        and image_width_px between 1 and 20000 and image_height_px between 1 and 20000
      else num_nonnulls(image_width_px, image_height_px) = 0
    end
  ),
  constraint research_files_upload_status_valid
    check (upload_status in ('reserved', 'stored', 'failed', 'missing')),
  constraint research_files_stored_at_consistent
    check ((stored_at is not null) = (upload_status in ('stored', 'missing'))),
  -- valid: recognised and read before the upload; unverified: header and
  -- identifiers only; invalid: a download did not match the hash.
  constraint research_files_validation_status_valid
    check (validation_status in ('valid', 'unverified', 'invalid')),
  -- processed: the application reads the rows; not_processed: kept for a later phase.
  constraint research_files_processing_status_valid
    check (processing_status in ('processed', 'not_processed', 'failed')),
  constraint research_files_version_positive check (version >= 1)
);

comment on table public.research_files is
  'Registry of stored copies of research files: kind, private location, hash, size, provenance and state. No file name, participant code or content. Never deleted: replaced by a new version, archived, or marked missing.';

-- One active copy of a content per kind and study.
create unique index research_files_one_active_content
  on public.research_files (study_id, file_kind, sha256)
  where upload_status in ('reserved', 'stored') and archived_at is null
    -- A copy found damaged does not block storing the content again.
    and validation_status <> 'invalid';
-- A file is replaced by one other file at most.
create unique index research_files_one_replacement
  on public.research_files (study_id, replaces_file_id)
  where replaces_file_id is not null and upload_status in ('reserved', 'stored') and archived_at is null
    and validation_status <> 'invalid';
create index research_files_reference_image_idx on public.research_files (study_id, reference_image_id);
create index research_files_uploaded_by_idx on public.research_files (study_id, uploaded_by_member_id);

-- ---------------------------------------------------------------- recordings of a file

create table public.research_file_recordings (
  id uuid primary key default gen_random_uuid(),
  study_id uuid not null references public.studies (id),
  file_id uuid not null,
  recording_id uuid not null,
  created_at timestamptz not null default now(),
  created_by uuid references public.profiles (id),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles (id),
  version integer not null default 1,
  constraint research_file_recordings_file_fkey
    foreign key (study_id, file_id)
    references public.research_files (study_id, id),
  constraint research_file_recordings_recording_fkey
    foreign key (study_id, recording_id)
    references public.recordings (study_id, id),
  constraint research_file_recordings_once unique (study_id, file_id, recording_id)
);

comment on table public.research_file_recordings is
  'The recordings whose data a stored file holds. Written with the reservation of the file; never changed.';

create index research_file_recordings_recording_idx
  on public.research_file_recordings (study_id, recording_id);

-- ---------------------------------------------------------------- enrichment exports

create table public.research_enrichments (
  id uuid primary key default gen_random_uuid(),
  study_id uuid not null references public.studies (id),
  -- The identity of the export folder, as in the analysis tables (group_sha256),
  -- and the hashes it was computed from.
  group_sha256 text not null,
  member_sha256s text[] not null,
  -- The hashes of the files that were stored.
  file_sha256s text[] not null,
  mapper_variant text,
  version_number integer not null default 1,
  replaces_enrichment_id uuid,
  stored_by_member_id uuid not null,
  archived_at timestamptz,
  archived_by uuid references public.profiles (id),
  created_at timestamptz not null default now(),
  created_by uuid references public.profiles (id),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles (id),
  version integer not null default 1,
  constraint research_enrichments_study_id_id_key unique (study_id, id),
  constraint research_enrichments_replaces_fkey
    foreign key (study_id, replaces_enrichment_id)
    references public.research_enrichments (study_id, id),
  constraint research_enrichments_stored_by_fkey
    foreign key (study_id, stored_by_member_id)
    references public.study_members (study_id, id),
  constraint research_enrichments_group_valid check (group_sha256 ~ '^[0-9a-f]{64}$'),
  constraint research_enrichments_members_valid check (
    cardinality(member_sha256s) between 1 and 1000
    and array_position(member_sha256s, null) is null
    and array_to_string(member_sha256s, ',') ~ '^[0-9a-f]{64}(,[0-9a-f]{64})*$'
  ),
  constraint research_enrichments_files_valid check (
    cardinality(file_sha256s) between 1 and 1000
    and array_position(file_sha256s, null) is null
    and array_to_string(file_sha256s, ',') ~ '^[0-9a-f]{64}(,[0-9a-f]{64})*$'
  ),
  constraint research_enrichments_mapper_valid
    check (mapper_variant is null or mapper_variant in ('reference_image', 'surface', 'manual')),
  constraint research_enrichments_version_number_valid check (
    version_number >= 1 and (version_number = 1) = (replaces_enrichment_id is null)
  ),
  constraint research_enrichments_version_positive check (version >= 1)
);

comment on table public.research_enrichments is
  'One stored Pupil Cloud enrichment export: its identity and the hashes of its files. Recorded after every named file was confirmed as stored. An export that replaces another names it; analysis approvals based on the replaced export are then outdated in the application.';

create unique index research_enrichments_one_active
  on public.research_enrichments (study_id, group_sha256)
  where archived_at is null;
create unique index research_enrichments_one_replacement
  on public.research_enrichments (study_id, replaces_enrichment_id)
  where replaces_enrichment_id is not null and archived_at is null;
create index research_enrichments_stored_by_idx on public.research_enrichments (study_id, stored_by_member_id);

-- ---------------------------------------------------------------- helpers

create function private.research_reader_study_ids()
returns uuid[]
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(array_agg(m.study_id), '{}'::uuid[])
  from public.study_members as m
  where m.user_id = (select auth.uid())
    and m.status = 'active'
    and m.role in ('admin', 'researcher')
    and coalesce(((select auth.jwt()) ->> 'is_anonymous')::boolean, false) = false;
$$;

comment on function private.research_reader_study_ids() is
  'Studies, archived ones included, in which the current user is an active admin or researcher: who may read raw research files.';

create function private.research_storage_enabled(p_study_id uuid, p_file_kind text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((
    select case
      when p_file_kind = 'stimulus_image' then s.stimulus_storage_enabled
      when p_file_kind in ('raw_fixations', 'raw_gaze') then s.eye_tracking_storage_enabled
      else s.enrichment_storage_enabled
    end
    from public.studies as s
    where s.id = p_study_id and s.id = any (private.readable_study_ids())
  ), false);
$$;

-- The two functions the storage policies call. They answer only about files of
-- the caller's own studies.
create function private.can_upload_research_object(p_bucket_id text, p_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.research_files as f
    where f.bucket_id = p_bucket_id
      and f.object_path = p_name
      and f.upload_status = 'reserved'
      and f.archived_at is null
      and f.study_id = any (private.writable_study_ids())
      and private.research_storage_enabled(f.study_id, f.file_kind)
  );
$$;

create function private.can_read_research_object(p_bucket_id text, p_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.research_files as f
    where f.bucket_id = p_bucket_id
      and f.object_path = p_name
      and f.upload_status = 'stored'
      and (
        f.study_id = any (private.research_reader_study_ids())
        or (f.file_kind = 'stimulus_image' and f.study_id = any (private.readable_study_ids()))
      )
  );
$$;

-- The size of the stored object of a file, null when there is none. Reads the
-- records of Storage; it never changes them.
create function private.research_object_size(p_file_id uuid)
returns bigint
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((o.metadata ->> 'size')::bigint, -1)
  from public.research_files as f
  join storage.objects as o on o.bucket_id = f.bucket_id and o.name = f.object_path
  where f.id = p_file_id
    and (auth.uid() is null or f.study_id = any (private.research_reader_study_ids()));
$$;

-- ---------------------------------------------------------------- guards

create function private.guard_research_file()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_is_api_request boolean := current_user in ('authenticated', 'anon');
  v_size bigint;
begin
  if tg_op = 'INSERT' then
    -- A file starts as a reservation; location, version and times are not taken
    -- from the request.
    new.bucket_id := case
      when new.file_kind = 'stimulus_image' then 'study-stimuli'
      when new.file_kind in ('raw_fixations', 'raw_gaze') then 'study-eye-tracking'
      else 'study-enrichments'
    end;
    new.object_path := new.study_id::text || '/' || new.id::text;
    new.upload_status := 'reserved';
    new.reserved_at := now();
    new.stored_at := null;
    new.version_number := 1;
    if new.validation_status = 'invalid' then
      raise exception 'an invalid file is not stored' using errcode = '23514';
    end if;
    if v_is_api_request and not private.research_storage_enabled(new.study_id, new.file_kind) then
      raise exception 'storage of this material category is not enabled in the study' using errcode = '42501';
    end if;
    if new.file_kind = 'stimulus_image' and not exists (
      select 1 from public.reference_images as i
      where i.study_id = new.study_id and i.id = new.reference_image_id
        and i.content_sha256 = new.sha256 and i.byte_size = new.byte_size
        and i.width_px = new.image_width_px and i.height_px = new.image_height_px
    ) then
      raise exception 'a stimulus file has the content of its reference image' using errcode = '23514';
    end if;
    if new.replaces_file_id is not null then
      select f.version_number + 1 into new.version_number
      from public.research_files as f
      where f.study_id = new.study_id and f.id = new.replaces_file_id
        and f.file_kind = new.file_kind and f.upload_status in ('stored', 'missing');
      if new.version_number is null then
        raise exception 'a file replaces a stored file of the same kind' using errcode = '23514';
      end if;
    end if;
  else
    if new.upload_status is distinct from old.upload_status then
      if not (
        (old.upload_status = 'reserved' and new.upload_status in ('stored', 'failed'))
        or (old.upload_status = 'stored' and new.upload_status = 'missing')
        or (old.upload_status = 'missing' and new.upload_status = 'stored')
      ) then
        raise exception 'this change of the upload status is not possible' using errcode = '23514';
      end if;
      v_size := private.research_object_size(new.id);
      if new.upload_status = 'stored' then
        if v_size is null then
          raise exception 'the object is not in the bucket' using errcode = 'RLF01';
        end if;
        if v_size <> new.byte_size then
          raise exception 'the size of the object differs from the registry' using errcode = 'RLF02';
        end if;
        -- Data of a child is stored only when its recordings are known.
        if new.file_kind in ('mapped_fixations', 'mapped_gaze', 'raw_fixations', 'raw_gaze') and not exists (
          select 1 from public.research_file_recordings as r
          where r.study_id = new.study_id and r.file_id = new.id
        ) then
          raise exception 'a file with gaze data names its recordings' using errcode = '23514';
        end if;
      elsif new.upload_status = 'missing' and v_size is not null then
        raise exception 'the object is still in the bucket' using errcode = '23514';
      end if;
    end if;
    new.stored_at := case
      when new.upload_status = 'stored' and old.stored_at is null then now()
      else old.stored_at
    end;
  end if;

  -- The uploader is the signed-in member, at the reservation and when another
  -- member completes an interrupted upload.
  if v_is_api_request
     and (tg_op = 'INSERT' or new.uploaded_by_member_id is distinct from old.uploaded_by_member_id)
     and not exists (
       select 1 from public.study_members as m
       where m.study_id = new.study_id and m.id = new.uploaded_by_member_id
         and m.user_id = (select auth.uid()) and m.status = 'active'
     ) then
    raise exception 'a file is recorded by the signed-in member' using errcode = '42501';
  end if;
  if tg_op = 'UPDATE' and old.upload_status <> 'reserved'
     and new.uploaded_by_member_id is distinct from old.uploaded_by_member_id then
    raise exception 'the uploader of a stored file does not change' using errcode = '42501';
  end if;
  return new;
end;
$$;

create function private.guard_research_file_recording()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if not exists (
    select 1 from public.research_files as f
    where f.study_id = new.study_id and f.id = new.file_id and f.upload_status = 'reserved'
      and f.file_kind <> 'stimulus_image'
  ) then
    raise exception 'the recordings of a file are stated when it is reserved' using errcode = '23514';
  end if;
  return new;
end;
$$;

create function private.guard_research_enrichment()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_is_api_request boolean := current_user in ('authenticated', 'anon');
begin
  if tg_op = 'INSERT' then
    new.version_number := 1;
    if new.replaces_enrichment_id is not null then
      select e.version_number + 1 into new.version_number
      from public.research_enrichments as e
      where e.study_id = new.study_id and e.id = new.replaces_enrichment_id
        and e.archived_at is null and e.group_sha256 <> new.group_sha256;
      if new.version_number is null then
        raise exception 'an export replaces another active export' using errcode = '23514';
      end if;
    end if;
    if v_is_api_request and not private.research_storage_enabled(new.study_id, 'mapped_fixations') then
      raise exception 'storage of enrichment exports is not enabled in the study' using errcode = '42501';
    end if;
    if v_is_api_request and not exists (
      select 1 from public.study_members as m
      where m.study_id = new.study_id and m.id = new.stored_by_member_id
        and m.user_id = (select auth.uid()) and m.status = 'active'
    ) then
      raise exception 'an export is recorded by the signed-in member' using errcode = '42501';
    end if;
  elsif not (new.file_sha256s @> old.file_sha256s) then
    raise exception 'files are added to a stored export, never removed' using errcode = '42501';
  end if;

  if (tg_op = 'INSERT' or new.file_sha256s is distinct from old.file_sha256s) and exists (
    select 1 from unnest(new.file_sha256s) as h (sha)
    where not exists (
      select 1 from public.research_files as f
      where f.study_id = new.study_id and f.sha256 = h.sha and f.bucket_id = 'study-enrichments'
        and f.upload_status = 'stored' and f.archived_at is null and f.validation_status <> 'invalid'
    )
  ) then
    raise exception 'every file of an export is stored before the export is recorded' using errcode = '23514';
  end if;
  return new;
end;
$$;

-- ---------------------------------------------------------------- triggers

create trigger research_files_10_protect before update on public.research_files
  for each row execute function private.protect_columns(
    'id', 'study_id', 'file_kind', 'bucket_id', 'object_path', 'sha256', 'byte_size', 'mime_type',
    'source_type', 'version_number', 'replaces_file_id', 'reference_image_id', 'mapper_variant',
    'row_count', 'image_width_px', 'image_height_px', 'reserved_at');
create trigger research_files_20_guard before insert or update on public.research_files
  for each row execute function private.guard_research_file();
create trigger research_files_30_guard_archive before insert or update on public.research_files
  for each row execute function private.guard_archive();
create trigger research_files_90_stamp before insert or update on public.research_files
  for each row execute function private.stamp_row();
create trigger research_files_audit after insert or update or delete on public.research_files
  for each row execute function private.write_audit();

create trigger research_file_recordings_20_guard before insert on public.research_file_recordings
  for each row execute function private.guard_research_file_recording();
create trigger research_file_recordings_30_fixed before update or delete on public.research_file_recordings
  for each row execute function private.reject_row_change();
create trigger research_file_recordings_90_stamp before insert on public.research_file_recordings
  for each row execute function private.stamp_row();
create trigger research_file_recordings_audit after insert or update or delete on public.research_file_recordings
  for each row execute function private.write_audit();

create trigger research_enrichments_10_protect before update on public.research_enrichments
  for each row execute function private.protect_columns(
    'id', 'study_id', 'group_sha256', 'member_sha256s', 'mapper_variant', 'version_number',
    'replaces_enrichment_id', 'stored_by_member_id');
create trigger research_enrichments_20_guard before insert or update on public.research_enrichments
  for each row execute function private.guard_research_enrichment();
create trigger research_enrichments_30_guard_archive before insert or update on public.research_enrichments
  for each row execute function private.guard_archive();
create trigger research_enrichments_90_stamp before insert or update on public.research_enrichments
  for each row execute function private.stamp_row();
create trigger research_enrichments_audit after insert or update or delete on public.research_enrichments
  for each row execute function private.write_audit();

-- ---------------------------------------------------------------- policies: registry

alter table public.research_files enable row level security;
alter table public.research_file_recordings enable row level security;
alter table public.research_enrichments enable row level security;

create policy research_files_select_reader on public.research_files
  for select to authenticated
  using (
    study_id = any ((select private.research_reader_study_ids())::uuid[])
    or (file_kind = 'stimulus_image' and study_id = any ((select private.readable_study_ids())::uuid[]))
  );
create policy research_files_insert_writer on public.research_files
  for insert to authenticated
  with check (study_id = any ((select private.writable_study_ids())::uuid[]));
create policy research_files_update_writer on public.research_files
  for update to authenticated
  using (study_id = any ((select private.writable_study_ids())::uuid[]))
  with check (study_id = any ((select private.writable_study_ids())::uuid[]));

create policy research_file_recordings_select_reader on public.research_file_recordings
  for select to authenticated
  using (study_id = any ((select private.research_reader_study_ids())::uuid[]));
create policy research_file_recordings_insert_writer on public.research_file_recordings
  for insert to authenticated
  with check (study_id = any ((select private.writable_study_ids())::uuid[]));

create policy research_enrichments_select_reader on public.research_enrichments
  for select to authenticated
  using (study_id = any ((select private.research_reader_study_ids())::uuid[]));
create policy research_enrichments_insert_writer on public.research_enrichments
  for insert to authenticated
  with check (study_id = any ((select private.writable_study_ids())::uuid[]));
create policy research_enrichments_update_writer on public.research_enrichments
  for update to authenticated
  using (study_id = any ((select private.writable_study_ids())::uuid[]))
  with check (study_id = any ((select private.writable_study_ids())::uuid[]));

-- ---------------------------------------------------------------- policies: objects

-- Row Level Security is already enabled on storage.objects in a Supabase
-- project. There is no update and no delete policy: an object is written once.
create policy reading_lab_research_objects_select on storage.objects
  for select to authenticated
  using (
    bucket_id in ('study-stimuli', 'study-enrichments', 'study-eye-tracking')
    and private.can_read_research_object(bucket_id, name)
  );
create policy reading_lab_research_objects_insert on storage.objects
  for insert to authenticated
  with check (
    bucket_id in ('study-stimuli', 'study-enrichments', 'study-eye-tracking')
    and private.can_upload_research_object(bucket_id, name)
  );

-- ---------------------------------------------------------------- privileges

revoke all on table public.research_files from public, anon, authenticated, service_role;
grant select, insert, update on table public.research_files to authenticated;
grant select, insert, update on table public.research_files to service_role;
revoke all on table public.research_file_recordings from public, anon, authenticated, service_role;
grant select, insert on table public.research_file_recordings to authenticated;
grant select, insert on table public.research_file_recordings to service_role;
revoke all on table public.research_enrichments from public, anon, authenticated, service_role;
grant select, insert, update on table public.research_enrichments to authenticated;
grant select, insert, update on table public.research_enrichments to service_role;

revoke all on function private.guard_research_file() from public, anon, authenticated;
revoke all on function private.guard_research_file_recording() from public, anon, authenticated;
revoke all on function private.guard_research_enrichment() from public, anon, authenticated;
revoke all on function private.research_reader_study_ids() from public, anon, authenticated;
revoke all on function private.research_storage_enabled(uuid, text) from public, anon, authenticated;
revoke all on function private.can_upload_research_object(text, text) from public, anon, authenticated;
revoke all on function private.can_read_research_object(text, text) from public, anon, authenticated;
revoke all on function private.research_object_size(uuid) from public, anon, authenticated;
grant execute on function private.research_reader_study_ids() to authenticated;
grant execute on function private.research_storage_enabled(uuid, text) to authenticated;
grant execute on function private.can_upload_research_object(text, text) to authenticated;
grant execute on function private.can_read_research_object(text, text) to authenticated;
grant execute on function private.research_object_size(uuid) to authenticated;

-- ---------------------------------------------------------------- save function

create or replace function public.save_study_changes(p_study_id uuid, p_operations jsonb)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  c_max_operations constant integer := 2000;
  v_op jsonb;
  v_entity text;
  v_kind text;
  v_id uuid;
  v_version integer;
  v_values jsonb;
  v_count integer;
  v_exists boolean;
  v_created_sessions uuid[] := '{}';
  v_participant public.participants;
  v_session public.sessions;
  v_condition public.experimental_conditions;
  v_recording public.recordings;
  v_questionnaire public.questionnaires;
  v_task public.tasks;
  v_coding public.page_turn_codings;
  v_decision public.h3_decisions;
  v_edition public.stimulus_editions;
  v_image public.reference_images;
  v_segment public.spread_segments;
  v_run public.analysis_runs;
  v_source public.analysis_source_files;
  v_aoi public.analysis_aoi_versions;
  v_label public.analysis_label_assignments;
  v_confirmation public.analysis_reference_confirmations;
  v_review public.analysis_section_reviews;
  v_choice public.analysis_session_choices;
  v_export public.analysis_exports;
  v_aoi_set public.aoi_sets;
  v_verification public.analysis_coordinate_verifications;
  v_file public.research_files;
  v_enrichment public.research_enrichments;
begin
  if p_study_id is null or p_operations is null or jsonb_typeof(p_operations) <> 'array' then
    raise exception 'malformed change set' using errcode = '22023';
  end if;
  if jsonb_array_length(p_operations) = 0 or jsonb_array_length(p_operations) > c_max_operations then
    raise exception 'a change set holds between 1 and % operations', c_max_operations
      using errcode = '22023';
  end if;

  -- The role comes from the membership in the database, never from the request.
  if not (p_study_id = any ((select private.writable_study_ids())::uuid[])) then
    raise exception 'no write access to this study' using errcode = '42501';
  end if;

  for v_op in select o.value from jsonb_array_elements(p_operations) as o loop
    if jsonb_typeof(v_op) <> 'object' then
      raise exception 'malformed operation' using errcode = '22023';
    end if;
    v_entity := v_op ->> 'entity';
    v_kind := v_op ->> 'kind';
    v_id := (v_op ->> 'id')::uuid;
    v_version := (v_op ->> 'version')::integer;
    v_values := coalesce(v_op -> 'values', '{}'::jsonb);
    if jsonb_typeof(v_values) <> 'object' then
      raise exception 'malformed operation values' using errcode = '22023';
    end if;
    if v_kind in ('update', 'archive') and (v_id is null or v_version is null) then
      raise exception 'an update names the record and the version it was based on'
        using errcode = '22023';
    end if;
    if v_kind = 'create' and v_id is null then
      raise exception 'a new record needs an identifier' using errcode = '22023';
    end if;

    v_count := null;

    -- ---------------------------------------------------------------- participants
    if v_entity = 'participant' and v_kind = 'create' then
      v_participant := jsonb_populate_record(null::public.participants, v_values);
      insert into public.participants (
        id, study_id, role, participant_code, dyad_code, family_code, sex,
        language_exposure, status, registered_on
      ) values (
        v_id, p_study_id, v_participant.role, v_participant.participant_code,
        v_participant.dyad_code, v_participant.family_code, v_participant.sex,
        v_participant.language_exposure, v_participant.status, v_participant.registered_on
      );

    elsif v_entity = 'participant' and v_kind = 'update' then
      v_participant := jsonb_populate_record(null::public.participants, v_values);
      if jsonb_typeof(v_values -> 'archived') is distinct from 'boolean' then
        raise exception 'a participant update states whether the record is archived'
          using errcode = '22023';
      end if;
      update public.participants as p set
        participant_code = v_participant.participant_code,
        family_code = v_participant.family_code,
        sex = v_participant.sex,
        language_exposure = v_participant.language_exposure,
        status = v_participant.status,
        registered_on = v_participant.registered_on,
        -- The archive guard sets the time and actor and requires an administrator
        -- when the archive state changes.
        archived_at = case
          when (v_values ->> 'archived')::boolean then coalesce(p.archived_at, now())
          else null
        end
      where p.id = v_id and p.study_id = p_study_id and p.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- sessions
    elsif v_entity = 'session' and v_kind = 'create' then
      v_session := jsonb_populate_record(null::public.sessions, v_values);
      -- The three expected condition rows are created by the trigger of 0001.
      insert into public.sessions (
        id, study_id, participant_id, sequence_number, status, experiment_date, age_months,
        researcher_member_id, protocol_version, assigned_order, participation,
        completion_reason, interruption_reasons
      ) values (
        v_id, p_study_id, v_session.participant_id, v_session.sequence_number, v_session.status,
        v_session.experiment_date, v_session.age_months, v_session.researcher_member_id,
        v_session.protocol_version, v_session.assigned_order, v_session.participation,
        v_session.completion_reason, v_session.interruption_reasons
      );
      v_created_sessions := v_created_sessions || v_id;

    elsif v_entity = 'session' and v_kind = 'update' then
      v_session := jsonb_populate_record(null::public.sessions, v_values);
      update public.sessions as s set
        status = v_session.status,
        experiment_date = v_session.experiment_date,
        age_months = v_session.age_months,
        researcher_member_id = v_session.researcher_member_id,
        protocol_version = v_session.protocol_version,
        assigned_order = v_session.assigned_order,
        participation = v_session.participation,
        completion_reason = v_session.completion_reason,
        interruption_reasons = v_session.interruption_reasons
      where s.id = v_id and s.study_id = p_study_id and s.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- conditions
    elsif v_entity = 'condition' and v_kind = 'update' then
      v_condition := jsonb_populate_record(null::public.experimental_conditions, v_values);
      update public.experimental_conditions as c set
        story_id = v_condition.story_id,
        printed_language = v_condition.printed_language,
        presentation_order = v_condition.presentation_order,
        participation = v_condition.participation,
        spreads_presented = v_condition.spreads_presented,
        interruption_reason = v_condition.interruption_reason
      where c.id = v_id and c.study_id = p_study_id and c.version = v_version;
      get diagnostics v_count = row_count;

    elsif v_entity = 'condition' and v_kind = 'initialize' then
      -- The observed values of a condition of a session created earlier in this
      -- same change set. The row was created by the database a moment ago, so it
      -- is identified by session and type instead of by a version.
      v_condition := jsonb_populate_record(null::public.experimental_conditions, v_values);
      if v_condition.session_id is null or not (v_condition.session_id = any (v_created_sessions)) then
        raise exception 'conditions can be initialised only for a session created in the same change set'
          using errcode = '22023';
      end if;
      update public.experimental_conditions as c set
        story_id = v_condition.story_id,
        printed_language = v_condition.printed_language,
        presentation_order = v_condition.presentation_order,
        participation = v_condition.participation,
        spreads_presented = v_condition.spreads_presented,
        interruption_reason = v_condition.interruption_reason
      where c.study_id = p_study_id
        and c.session_id = v_condition.session_id
        and c.condition_type = v_condition.condition_type;
      get diagnostics v_count = row_count;
      if v_count <> 1 then
        raise exception 'unknown condition type' using errcode = '22023';
      end if;

    -- ---------------------------------------------------------------- recordings
    elsif v_entity = 'recording' and v_kind = 'create' then
      v_recording := jsonb_populate_record(null::public.recordings, v_values);
      -- 0009: a create without a classification (for example from the Edge
      -- Function pupil-sync-recordings of Phase 10A) is "pending".
      insert into public.recordings (
        id, study_id, session_id, condition_id, pupil_cloud_recording_id, recorded_at,
        duration_seconds, availability, quality_review, mapping_status, aoi_status,
        quality_flags, classification_status, observed_story_id, observed_printed_language
      ) values (
        v_id, p_study_id, v_recording.session_id, v_recording.condition_id,
        v_recording.pupil_cloud_recording_id, v_recording.recorded_at,
        v_recording.duration_seconds, v_recording.availability, v_recording.quality_review,
        v_recording.mapping_status, v_recording.aoi_status, v_recording.quality_flags,
        coalesce(v_recording.classification_status, 'pending'),
        v_recording.observed_story_id, v_recording.observed_printed_language
      );

    elsif v_entity = 'recording' and v_kind = 'update' then
      v_recording := jsonb_populate_record(null::public.recordings, v_values);
      -- 0007: an update states the condition explicitly (NULL = not classified),
      -- so that a payload without the key cannot clear a classification.
      if not (v_values ? 'condition_id') then
        raise exception 'a recording update states its condition' using errcode = '22023';
      end if;
      -- The session and the start time stay as created; the composite foreign
      -- key keeps the condition in the session of the recording.
      update public.recordings as r set
        condition_id = v_recording.condition_id,
        pupil_cloud_recording_id = v_recording.pupil_cloud_recording_id,
        duration_seconds = v_recording.duration_seconds,
        availability = v_recording.availability,
        quality_review = v_recording.quality_review,
        mapping_status = v_recording.mapping_status,
        aoi_status = v_recording.aoi_status,
        quality_flags = v_recording.quality_flags,
        -- 0009: the classification review is written only when the update states
        -- it, all three columns together; an update without it (an earlier
        -- build) keeps them as they are. The check constraint
        -- recordings_classification_consistent keeps them consistent with the
        -- condition.
        classification_status = case when v_values ? 'classification_status'
          then v_recording.classification_status else r.classification_status end,
        observed_story_id = case when v_values ? 'classification_status'
          then v_recording.observed_story_id else r.observed_story_id end,
        observed_printed_language = case when v_values ? 'classification_status'
          then v_recording.observed_printed_language else r.observed_printed_language end
      where r.id = v_id and r.study_id = p_study_id and r.version = v_version;
      get diagnostics v_count = row_count;

    elsif v_entity = 'recording' and v_kind = 'archive' then
      -- Removing a recording reference keeps the row: it is archived, which only
      -- an administrator may do (archive guard).
      update public.recordings as r set archived_at = now()
      where r.id = v_id and r.study_id = p_study_id and r.version = v_version
        and r.archived_at is null;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- questionnaires
    elsif v_entity = 'questionnaire' and v_kind = 'create' then
      v_questionnaire := jsonb_populate_record(null::public.questionnaires, v_values);
      insert into public.questionnaires (
        id, study_id, participant_id, session_id, questionnaire_type, questionnaire_version,
        status, completed_on, vocabulary_score, grammatical_complexity_score, language_use_score
      ) values (
        v_id, p_study_id, v_questionnaire.participant_id, v_questionnaire.session_id,
        v_questionnaire.questionnaire_type, v_questionnaire.questionnaire_version,
        v_questionnaire.status, v_questionnaire.completed_on, v_questionnaire.vocabulary_score,
        v_questionnaire.grammatical_complexity_score, v_questionnaire.language_use_score
      );

    elsif v_entity = 'questionnaire' and v_kind = 'update' then
      v_questionnaire := jsonb_populate_record(null::public.questionnaires, v_values);
      update public.questionnaires as q set
        questionnaire_version = v_questionnaire.questionnaire_version,
        status = v_questionnaire.status,
        completed_on = v_questionnaire.completed_on,
        vocabulary_score = v_questionnaire.vocabulary_score,
        grammatical_complexity_score = v_questionnaire.grammatical_complexity_score,
        language_use_score = v_questionnaire.language_use_score
      where q.id = v_id and q.study_id = p_study_id and q.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- tasks
    elsif v_entity = 'task' and v_kind = 'create' then
      v_task := jsonb_populate_record(null::public.tasks, v_values);
      insert into public.tasks (
        id, study_id, title, category, status, due_on, assignee_member_id, participant_id,
        recording_id
      ) values (
        v_id, p_study_id, v_task.title, v_task.category, v_task.status, v_task.due_on,
        v_task.assignee_member_id, v_task.participant_id, v_task.recording_id
      );

    elsif v_entity = 'task' and v_kind = 'update' then
      v_task := jsonb_populate_record(null::public.tasks, v_values);
      update public.tasks as t set
        title = v_task.title,
        category = v_task.category,
        status = v_task.status,
        due_on = v_task.due_on,
        assignee_member_id = v_task.assignee_member_id,
        participant_id = v_task.participant_id,
        recording_id = v_task.recording_id
      where t.id = v_id and t.study_id = p_study_id and t.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- page-turn codings (0008)
    elsif v_entity = 'page_turn_coding' and v_kind = 'create' then
      v_coding := jsonb_populate_record(null::public.page_turn_codings, v_values);
      -- 0010: start_captured and assistance (coding version 2). reviewed_at is
      -- set by the review guard, never by the request.
      insert into public.page_turn_codings (
        id, study_id, condition_id, recording_id, direction, presented_open_at_middle,
        first_turn_time_ms, coder_member_id, coding_version, coded_on, start_captured,
        assistance
      ) values (
        v_id, p_study_id, v_coding.condition_id, v_coding.recording_id, v_coding.direction,
        v_coding.presented_open_at_middle, v_coding.first_turn_time_ms, v_coding.coder_member_id,
        v_coding.coding_version, v_coding.coded_on, v_coding.start_captured, v_coding.assistance
      );

    elsif v_entity = 'page_turn_coding' and v_kind = 'update' then
      v_coding := jsonb_populate_record(null::public.page_turn_codings, v_values);
      if jsonb_typeof(v_values -> 'archived') is distinct from 'boolean' then
        raise exception 'a page-turn coding update states whether the record is archived'
          using errcode = '22023';
      end if;
      -- The condition and the coding version stay as created (protect trigger).
      update public.page_turn_codings as k set
        recording_id = v_coding.recording_id,
        direction = v_coding.direction,
        presented_open_at_middle = v_coding.presented_open_at_middle,
        first_turn_time_ms = v_coding.first_turn_time_ms,
        coder_member_id = v_coding.coder_member_id,
        coded_on = v_coding.coded_on,
        -- 0010: written only when the update states them (an earlier build keeps
        -- them); the check constraint requires them from coding version 2.
        start_captured = case when v_values ? 'start_captured'
          then v_coding.start_captured else k.start_captured end,
        assistance = case when v_values ? 'assistance'
          then v_coding.assistance else k.assistance end,
        -- The archive guard sets the time and actor and requires an administrator
        -- when the archive state changes.
        archived_at = case
          when (v_values ->> 'archived')::boolean then coalesce(k.archived_at, now())
          else null
        end
      where k.id = v_id and k.study_id = p_study_id and k.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- H3 decisions (0010)
    elsif v_entity = 'h3_decision' and v_kind = 'create' then
      v_decision := jsonb_populate_record(null::public.h3_decisions, v_values);
      -- decided_at is set by the guard; decided_by_member_id must be the caller.
      insert into public.h3_decisions (
        id, study_id, participant_id, outcome, coding_id, reason, decided_by_member_id
      ) values (
        v_id, p_study_id, v_decision.participant_id, v_decision.outcome, v_decision.coding_id,
        v_decision.reason, v_decision.decided_by_member_id
      );

    elsif v_entity = 'h3_decision' and v_kind = 'update' then
      v_decision := jsonb_populate_record(null::public.h3_decisions, v_values);
      if jsonb_typeof(v_values -> 'archived') is distinct from 'boolean' then
        raise exception 'an H3 decision update states whether the record is archived'
          using errcode = '22023';
      end if;
      -- The child stays as created (protect trigger). A correction is a new
      -- decision of the caller, at the time of the save.
      update public.h3_decisions as d set
        outcome = v_decision.outcome,
        coding_id = v_decision.coding_id,
        reason = v_decision.reason,
        decided_by_member_id = v_decision.decided_by_member_id,
        archived_at = case
          when (v_values ->> 'archived')::boolean then coalesce(d.archived_at, now())
          else null
        end
      where d.id = v_id and d.study_id = p_study_id and d.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- stimulus editions (0011)
    elsif v_entity = 'stimulus_edition' and v_kind = 'create' then
      v_edition := jsonb_populate_record(null::public.stimulus_editions, v_values);
      insert into public.stimulus_editions (
        id, study_id, story_id, printed_language, edition_code
      ) values (
        v_id, p_study_id, v_edition.story_id, v_edition.printed_language, v_edition.edition_code
      );

    elsif v_entity = 'stimulus_edition' and v_kind = 'update' then
      if jsonb_typeof(v_values -> 'archived') is distinct from 'boolean' then
        raise exception 'an edition update states whether the record is archived'
          using errcode = '22023';
      end if;
      -- The story, language and code stay as created (protect trigger); only the
      -- archive state changes, which the archive guard allows administrators only.
      update public.stimulus_editions as e set
        archived_at = case
          when (v_values ->> 'archived')::boolean then coalesce(e.archived_at, now())
          else null
        end
      where e.id = v_id and e.study_id = p_study_id and e.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- reference images (0011)
    elsif v_entity = 'reference_image' and v_kind = 'create' then
      -- A revision is created only; there is no update branch. Metadata and the
      -- SHA-256 only: no image, file name or path is ever sent.
      v_image := jsonb_populate_record(null::public.reference_images, v_values);
      insert into public.reference_images (
        id, study_id, edition_id, sequence_position, image_kind, revision, content_sha256,
        width_px, height_px, byte_size, page_label
      ) values (
        v_id, p_study_id, v_image.edition_id, v_image.sequence_position, v_image.image_kind,
        v_image.revision, v_image.content_sha256, v_image.width_px, v_image.height_px,
        v_image.byte_size, v_image.page_label
      );

    -- ---------------------------------------------------------------- spread segments (0011)
    elsif v_entity = 'spread_segment' and v_kind = 'create' then
      v_segment := jsonb_populate_record(null::public.spread_segments, v_values);
      -- reviewed_at is set by the guard; reviewer_member_id must be the caller.
      -- The timebase is fixed (scene_video_ms) and not taken from the request.
      insert into public.spread_segments (
        id, study_id, recording_id, reference_image_id, start_ms, end_ms, reviewer_member_id
      ) values (
        v_id, p_study_id, v_segment.recording_id, v_segment.reference_image_id,
        v_segment.start_ms, v_segment.end_ms, v_segment.reviewer_member_id
      );

    elsif v_entity = 'spread_segment' and v_kind = 'update' then
      v_segment := jsonb_populate_record(null::public.spread_segments, v_values);
      if jsonb_typeof(v_values -> 'archived') is distinct from 'boolean' then
        raise exception 'a segment update states whether the record is archived'
          using errcode = '22023';
      end if;
      -- The recording stays as created (protect trigger). A correction is a
      -- review of the caller, at the time of the save.
      update public.spread_segments as g set
        reference_image_id = v_segment.reference_image_id,
        start_ms = v_segment.start_ms,
        end_ms = v_segment.end_ms,
        reviewer_member_id = v_segment.reviewer_member_id,
        archived_at = case
          when (v_values ->> 'archived')::boolean then coalesce(g.archived_at, now())
          else null
        end
      where g.id = v_id and g.study_id = p_study_id and g.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- analysis runs (0012)
    elsif v_entity = 'analysis_run' and v_kind = 'create' then
      v_run := jsonb_populate_record(null::public.analysis_runs, v_values);
      -- decided_at is set by the guard; decided_by_member_id must be the caller.
      insert into public.analysis_runs (
        id, study_id, code, duration_unit, start_unit, metrics_unit, fixation_columns,
        metrics_columns, cdi_scoring_verified, measurement_source, decided_by_member_id
      ) values (
        v_id, p_study_id, v_run.code, v_run.duration_unit, v_run.start_unit, v_run.metrics_unit,
        coalesce(v_run.fixation_columns, '{}'::jsonb), coalesce(v_run.metrics_columns, '{}'::jsonb),
        coalesce(v_run.cdi_scoring_verified, false), v_run.measurement_source, v_run.decided_by_member_id
      );

    elsif v_entity = 'analysis_run' and v_kind = 'update' then
      v_run := jsonb_populate_record(null::public.analysis_runs, v_values);
      if jsonb_typeof(v_values -> 'archived') is distinct from 'boolean' then
        raise exception 'an analysis run update states whether the record is archived'
          using errcode = '22023';
      end if;
      -- The code and the measurement source stay as created (protect trigger).
      -- The archive guard requires an
      -- administrator when the archive state changes.
      update public.analysis_runs as a set
        duration_unit = v_run.duration_unit,
        start_unit = v_run.start_unit,
        metrics_unit = v_run.metrics_unit,
        fixation_columns = coalesce(v_run.fixation_columns, '{}'::jsonb),
        metrics_columns = coalesce(v_run.metrics_columns, '{}'::jsonb),
        cdi_scoring_verified = coalesce(v_run.cdi_scoring_verified, false),
        decided_by_member_id = v_run.decided_by_member_id,
        archived_at = case
          when (v_values ->> 'archived')::boolean then coalesce(a.archived_at, now())
          else null
        end
      where a.id = v_id and a.study_id = p_study_id and a.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- analysis source files (0012)
    elsif v_entity = 'analysis_source_file' and v_kind = 'create' then
      -- Created only: a recorded file never changes. Hash, kind, size and rows only.
      v_source := jsonb_populate_record(null::public.analysis_source_files, v_values);
      insert into public.analysis_source_files (
        id, study_id, run_id, sha256, file_kind, byte_size, row_count, group_sha256,
        decided_by_member_id
      ) values (
        v_id, p_study_id, v_source.run_id, v_source.sha256, v_source.file_kind, v_source.byte_size,
        v_source.row_count, v_source.group_sha256, v_source.decided_by_member_id
      );

    -- ---------------------------------------------------------------- AOI versions (0012)
    elsif v_entity = 'analysis_aoi_version' and v_kind = 'create' then
      -- Created only: a changed AOI definition is a new version.
      v_aoi := jsonb_populate_record(null::public.analysis_aoi_versions, v_values);
      insert into public.analysis_aoi_versions (
        id, study_id, reference_image_id, code, decided_by_member_id
      ) values (
        v_id, p_study_id, v_aoi.reference_image_id, v_aoi.code, v_aoi.decided_by_member_id
      );

    -- ---------------------------------------------------------------- label assignments (0012)
    elsif v_entity = 'analysis_label_assignment' and v_kind = 'create' then
      v_label := jsonb_populate_record(null::public.analysis_label_assignments, v_values);
      insert into public.analysis_label_assignments (
        id, study_id, run_id, label_kind, label_sha256, assignment, decided_by_member_id
      ) values (
        v_id, p_study_id, v_label.run_id, v_label.label_kind, v_label.label_sha256,
        v_label.assignment, v_label.decided_by_member_id
      );

    elsif v_entity = 'analysis_label_assignment' and v_kind = 'update' then
      v_label := jsonb_populate_record(null::public.analysis_label_assignments, v_values);
      -- The run, kind and label stay as created (protect trigger).
      update public.analysis_label_assignments as l set
        assignment = v_label.assignment,
        decided_by_member_id = v_label.decided_by_member_id
      where l.id = v_id and l.study_id = p_study_id and l.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- reference confirmations (0012)
    elsif v_entity = 'analysis_reference_confirmation' and v_kind = 'create' then
      v_confirmation := jsonb_populate_record(null::public.analysis_reference_confirmations, v_values);
      insert into public.analysis_reference_confirmations (
        id, study_id, run_id, group_sha256, reference_image_id, basis, export_image_sha256,
        decided_by_member_id
      ) values (
        v_id, p_study_id, v_confirmation.run_id, v_confirmation.group_sha256,
        v_confirmation.reference_image_id, v_confirmation.basis, v_confirmation.export_image_sha256,
        v_confirmation.decided_by_member_id
      );

    elsif v_entity = 'analysis_reference_confirmation' and v_kind = 'update' then
      v_confirmation := jsonb_populate_record(null::public.analysis_reference_confirmations, v_values);
      -- The run and the folder stay as created (protect trigger).
      update public.analysis_reference_confirmations as f set
        reference_image_id = v_confirmation.reference_image_id,
        basis = v_confirmation.basis,
        export_image_sha256 = v_confirmation.export_image_sha256,
        decided_by_member_id = v_confirmation.decided_by_member_id
      where f.id = v_id and f.study_id = p_study_id and f.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- coordinate verifications (0014)
    elsif v_entity = 'analysis_coordinate_verification' and v_kind = 'create' then
      v_verification := jsonb_populate_record(null::public.analysis_coordinate_verifications, v_values);
      insert into public.analysis_coordinate_verifications (
        id, study_id, run_id, group_sha256, reference_image_id, library_image_sha256,
        export_image_sha256, image_width_px, image_height_px, dimension_basis, source_format,
        coordinate_convention, check_codes, known_points, decided_by_member_id
      ) values (
        v_id, p_study_id, v_verification.run_id, v_verification.group_sha256,
        v_verification.reference_image_id, v_verification.library_image_sha256,
        v_verification.export_image_sha256, v_verification.image_width_px,
        v_verification.image_height_px, v_verification.dimension_basis,
        v_verification.source_format, v_verification.coordinate_convention,
        v_verification.check_codes, v_verification.known_points,
        v_verification.decided_by_member_id
      );

    elsif v_entity = 'analysis_coordinate_verification' and v_kind = 'update' then
      v_verification := jsonb_populate_record(null::public.analysis_coordinate_verifications, v_values);
      -- A verification is only withdrawn; everything else stays as recorded.
      update public.analysis_coordinate_verifications as c set
        withdrawn_by_member_id = v_verification.withdrawn_by_member_id
      where c.id = v_id and c.study_id = p_study_id and c.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- section reviews (0012, 0014)
    elsif v_entity = 'analysis_section_review' and v_kind = 'create' then
      v_review := jsonb_populate_record(null::public.analysis_section_reviews, v_values);
      insert into public.analysis_section_reviews (
        id, study_id, run_id, section_sha256, logical_sha256, origin, group_sha256, recording_id,
        session_id, condition_id, printed_language, decision, reason_code, reference_image_id,
        aoi_version_id, source_file_sha256s, label_sha256s, context_sha256, configuration_sha256,
        data_sha256, row_count, quarantined_row_count, print_ms, print_count, illustration_ms,
        illustration_count, other_print_ms, other_print_count, other_page_ms, other_page_count,
        off_book_ms, off_book_count, mapping_missing_ms, mapping_missing_count, unknown_ms,
        unknown_count, flag_codes, quarantine_codes, measurement_source, aoi_set_id,
        aoi_set_version, aoi_geometry_sha256, aoi_image_sha256, coordinate_verification_id,
        classification_algorithm, ignore_ms, ignore_count, outside_all_aois_ms,
        outside_all_aois_count, decided_by_member_id
      ) values (
        v_id, p_study_id, v_review.run_id, v_review.section_sha256, v_review.logical_sha256,
        v_review.origin, v_review.group_sha256, v_review.recording_id, v_review.session_id,
        v_review.condition_id, v_review.printed_language, v_review.decision, v_review.reason_code,
        v_review.reference_image_id, v_review.aoi_version_id, v_review.source_file_sha256s,
        coalesce(v_review.label_sha256s, '{}'), v_review.context_sha256,
        v_review.configuration_sha256, v_review.data_sha256, v_review.row_count,
        v_review.quarantined_row_count, v_review.print_ms, v_review.print_count,
        v_review.illustration_ms, v_review.illustration_count, v_review.other_print_ms,
        v_review.other_print_count, v_review.other_page_ms, v_review.other_page_count,
        v_review.off_book_ms, v_review.off_book_count, v_review.mapping_missing_ms,
        v_review.mapping_missing_count, v_review.unknown_ms, v_review.unknown_count,
        coalesce(v_review.flag_codes, '{}'), coalesce(v_review.quarantine_codes, '{}'),
        v_review.measurement_source, v_review.aoi_set_id, v_review.aoi_set_version,
        v_review.aoi_geometry_sha256, v_review.aoi_image_sha256,
        v_review.coordinate_verification_id, v_review.classification_algorithm,
        v_review.ignore_ms, v_review.ignore_count, v_review.outside_all_aois_ms,
        v_review.outside_all_aois_count, v_review.decided_by_member_id
      );

    elsif v_entity = 'analysis_section_review' and v_kind = 'update' then
      v_review := jsonb_populate_record(null::public.analysis_section_reviews, v_values);
      -- The run, the section and its recording stay as created (protect trigger).
      -- A new decision is a decision of the caller, at the time of the save.
      update public.analysis_section_reviews as s set
        session_id = v_review.session_id,
        condition_id = v_review.condition_id,
        printed_language = v_review.printed_language,
        decision = v_review.decision,
        reason_code = v_review.reason_code,
        reference_image_id = v_review.reference_image_id,
        aoi_version_id = v_review.aoi_version_id,
        source_file_sha256s = v_review.source_file_sha256s,
        label_sha256s = coalesce(v_review.label_sha256s, '{}'),
        context_sha256 = v_review.context_sha256,
        configuration_sha256 = v_review.configuration_sha256,
        data_sha256 = v_review.data_sha256,
        row_count = v_review.row_count,
        quarantined_row_count = v_review.quarantined_row_count,
        print_ms = v_review.print_ms,
        print_count = v_review.print_count,
        illustration_ms = v_review.illustration_ms,
        illustration_count = v_review.illustration_count,
        other_print_ms = v_review.other_print_ms,
        other_print_count = v_review.other_print_count,
        other_page_ms = v_review.other_page_ms,
        other_page_count = v_review.other_page_count,
        off_book_ms = v_review.off_book_ms,
        off_book_count = v_review.off_book_count,
        mapping_missing_ms = v_review.mapping_missing_ms,
        mapping_missing_count = v_review.mapping_missing_count,
        unknown_ms = v_review.unknown_ms,
        unknown_count = v_review.unknown_count,
        flag_codes = coalesce(v_review.flag_codes, '{}'),
        quarantine_codes = coalesce(v_review.quarantine_codes, '{}'),
        aoi_set_id = v_review.aoi_set_id,
        aoi_set_version = v_review.aoi_set_version,
        aoi_geometry_sha256 = v_review.aoi_geometry_sha256,
        aoi_image_sha256 = v_review.aoi_image_sha256,
        coordinate_verification_id = v_review.coordinate_verification_id,
        classification_algorithm = v_review.classification_algorithm,
        ignore_ms = v_review.ignore_ms,
        ignore_count = v_review.ignore_count,
        outside_all_aois_ms = v_review.outside_all_aois_ms,
        outside_all_aois_count = v_review.outside_all_aois_count,
        decided_by_member_id = v_review.decided_by_member_id
      where s.id = v_id and s.study_id = p_study_id and s.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- session choices (0012)
    elsif v_entity = 'analysis_session_choice' and v_kind = 'create' then
      v_choice := jsonb_populate_record(null::public.analysis_session_choices, v_values);
      insert into public.analysis_session_choices (
        id, study_id, run_id, participant_id, session_id, decided_by_member_id
      ) values (
        v_id, p_study_id, v_choice.run_id, v_choice.participant_id, v_choice.session_id,
        v_choice.decided_by_member_id
      );

    elsif v_entity = 'analysis_session_choice' and v_kind = 'update' then
      v_choice := jsonb_populate_record(null::public.analysis_session_choices, v_values);
      -- The run and the child stay as created (protect trigger).
      update public.analysis_session_choices as k set
        session_id = v_choice.session_id,
        decided_by_member_id = v_choice.decided_by_member_id
      where k.id = v_id and k.study_id = p_study_id and k.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- analysis exports (0012)
    elsif v_entity = 'analysis_export' and v_kind = 'create' then
      -- Created only, by an administrator while the study's switch is on (guard
      -- and insert policy). exported_at is set by the guard.
      v_export := jsonb_populate_record(null::public.analysis_exports, v_values);
      insert into public.analysis_exports (
        id, study_id, run_id, analysis_state_sha256, spec_version, file_names, file_sha256s,
        file_row_counts, warning_codes, warning_counts, child_count, h1_count, h2_count, h3_count,
        exported_by_member_id
      ) values (
        v_id, p_study_id, v_export.run_id, v_export.analysis_state_sha256, v_export.spec_version,
        v_export.file_names, v_export.file_sha256s, v_export.file_row_counts,
        coalesce(v_export.warning_codes, '{}'), coalesce(v_export.warning_counts, '{}'),
        v_export.child_count, v_export.h1_count, v_export.h2_count, v_export.h3_count,
        v_export.exported_by_member_id
      );

    -- ---------------------------------------------------------------- AOI sets (0013)
    elsif v_entity = 'aoi_set' and v_kind = 'create' then
      v_aoi_set := jsonb_populate_record(null::public.aoi_sets, v_values);
      -- A new version is an active draft (the status is not taken from the
      -- request). The guard binds it to its reference image revision, checks its
      -- number and geometry, and records the caller as its author; the times
      -- are set by the database.
      insert into public.aoi_sets (
        id, study_id, reference_image_id, version_number, image_sha256, image_width_px,
        image_height_px, regions, resolutions, geometry_sha256, based_on_set_id,
        created_by_member_id, edited_by_member_id
      ) values (
        v_id, p_study_id, v_aoi_set.reference_image_id, v_aoi_set.version_number,
        v_aoi_set.image_sha256, v_aoi_set.image_width_px, v_aoi_set.image_height_px,
        v_aoi_set.regions, v_aoi_set.resolutions, v_aoi_set.geometry_sha256,
        v_aoi_set.based_on_set_id, v_aoi_set.created_by_member_id, v_aoi_set.edited_by_member_id
      );

    elsif v_entity = 'aoi_set' and v_kind = 'update' then
      v_aoi_set := jsonb_populate_record(null::public.aoi_sets, v_values);
      if jsonb_typeof(v_values -> 'archived') is distinct from 'boolean' then
        raise exception 'an AOI set update states whether the record is archived'
          using errcode = '22023';
      end if;
      -- The image binding, number and author stay as created (protect trigger).
      -- The guard allows only the documented status changes, keeps approved and
      -- superseded sets as they are and sets every time.
      update public.aoi_sets as a set
        status = v_aoi_set.status,
        regions = v_aoi_set.regions,
        resolutions = v_aoi_set.resolutions,
        geometry_sha256 = v_aoi_set.geometry_sha256,
        edited_by_member_id = v_aoi_set.edited_by_member_id,
        reviewed_by_member_id = v_aoi_set.reviewed_by_member_id,
        approved_by_member_id = v_aoi_set.approved_by_member_id,
        superseded_by_set_id = v_aoi_set.superseded_by_set_id,
        archived_at = case
          when (v_values ->> 'archived')::boolean then coalesce(a.archived_at, now())
          else null
        end
      where a.id = v_id and a.study_id = p_study_id and a.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- research files (0015)
    elsif v_entity = 'research_file' and v_kind = 'create' then
      v_file := jsonb_populate_record(null::public.research_files, v_values);
      if jsonb_typeof(coalesce(v_values -> 'recording_ids', '[]'::jsonb)) <> 'array' then
        raise exception 'malformed operation values' using errcode = '22023';
      end if;
      -- A reservation. The guard sets the bucket, path, version and status.
      insert into public.research_files (
        id, study_id, file_kind, sha256, byte_size, mime_type, source_type, replaces_file_id,
        reference_image_id, mapper_variant, row_count, image_width_px, image_height_px,
        validation_status, processing_status, uploaded_by_member_id
      ) values (
        v_id, p_study_id, v_file.file_kind, v_file.sha256, v_file.byte_size, v_file.mime_type,
        v_file.source_type, v_file.replaces_file_id, v_file.reference_image_id,
        v_file.mapper_variant, v_file.row_count, v_file.image_width_px, v_file.image_height_px,
        v_file.validation_status, v_file.processing_status, v_file.uploaded_by_member_id
      );
      insert into public.research_file_recordings (study_id, file_id, recording_id)
      select distinct p_study_id, v_id, r.value::uuid
      from jsonb_array_elements_text(coalesce(v_values -> 'recording_ids', '[]'::jsonb)) as r;

    elsif v_entity = 'research_file' and v_kind = 'update' then
      v_file := jsonb_populate_record(null::public.research_files, v_values);
      if jsonb_typeof(v_values -> 'archived') is distinct from 'boolean' then
        raise exception 'a research file update states whether the record is archived'
          using errcode = '22023';
      end if;
      -- Everything else stays as reserved (protect trigger). The guard checks the
      -- status against the stored object.
      update public.research_files as f set
        upload_status = v_file.upload_status,
        validation_status = v_file.validation_status,
        processing_status = v_file.processing_status,
        uploaded_by_member_id = coalesce(v_file.uploaded_by_member_id, f.uploaded_by_member_id),
        archived_at = case
          when (v_values ->> 'archived')::boolean then coalesce(f.archived_at, now())
          else null
        end
      where f.id = v_id and f.study_id = p_study_id and f.version = v_version;
      get diagnostics v_count = row_count;

    elsif v_entity = 'research_enrichment' and v_kind = 'create' then
      v_enrichment := jsonb_populate_record(null::public.research_enrichments, v_values);
      insert into public.research_enrichments (
        id, study_id, group_sha256, member_sha256s, file_sha256s, mapper_variant,
        replaces_enrichment_id, stored_by_member_id
      ) values (
        v_id, p_study_id, v_enrichment.group_sha256, v_enrichment.member_sha256s,
        v_enrichment.file_sha256s, v_enrichment.mapper_variant,
        v_enrichment.replaces_enrichment_id, v_enrichment.stored_by_member_id
      );

    elsif v_entity = 'research_enrichment' and v_kind = 'update' then
      v_enrichment := jsonb_populate_record(null::public.research_enrichments, v_values);
      if jsonb_typeof(v_values -> 'archived') is distinct from 'boolean' then
        raise exception 'an export update states whether the record is archived'
          using errcode = '22023';
      end if;
      update public.research_enrichments as e set
        file_sha256s = v_enrichment.file_sha256s,
        archived_at = case
          when (v_values ->> 'archived')::boolean then coalesce(e.archived_at, now())
          else null
        end
      where e.id = v_id and e.study_id = p_study_id and e.version = v_version;
      get diagnostics v_count = row_count;

    else
      raise exception 'unknown operation' using errcode = '22023';
    end if;

    -- An update or archive that changed no row: either someone else saved the
    -- record first (version conflict), or the record is not in this study.
    if v_kind in ('update', 'archive') and v_count = 0 then
      v_exists := case v_entity
        when 'participant' then exists (
          select 1 from public.participants as x where x.id = v_id and x.study_id = p_study_id)
        when 'session' then exists (
          select 1 from public.sessions as x where x.id = v_id and x.study_id = p_study_id)
        when 'condition' then exists (
          select 1 from public.experimental_conditions as x where x.id = v_id and x.study_id = p_study_id)
        when 'recording' then exists (
          select 1 from public.recordings as x where x.id = v_id and x.study_id = p_study_id)
        when 'questionnaire' then exists (
          select 1 from public.questionnaires as x where x.id = v_id and x.study_id = p_study_id)
        when 'task' then exists (
          select 1 from public.tasks as x where x.id = v_id and x.study_id = p_study_id)
        when 'page_turn_coding' then exists (
          select 1 from public.page_turn_codings as x where x.id = v_id and x.study_id = p_study_id)
        when 'h3_decision' then exists (
          select 1 from public.h3_decisions as x where x.id = v_id and x.study_id = p_study_id)
        when 'stimulus_edition' then exists (
          select 1 from public.stimulus_editions as x where x.id = v_id and x.study_id = p_study_id)
        when 'spread_segment' then exists (
          select 1 from public.spread_segments as x where x.id = v_id and x.study_id = p_study_id)
        when 'analysis_run' then exists (
          select 1 from public.analysis_runs as x where x.id = v_id and x.study_id = p_study_id)
        when 'analysis_label_assignment' then exists (
          select 1 from public.analysis_label_assignments as x where x.id = v_id and x.study_id = p_study_id)
        when 'analysis_reference_confirmation' then exists (
          select 1 from public.analysis_reference_confirmations as x where x.id = v_id and x.study_id = p_study_id)
        when 'analysis_coordinate_verification' then exists (
          select 1 from public.analysis_coordinate_verifications as x where x.id = v_id and x.study_id = p_study_id)
        when 'analysis_section_review' then exists (
          select 1 from public.analysis_section_reviews as x where x.id = v_id and x.study_id = p_study_id)
        when 'analysis_session_choice' then exists (
          select 1 from public.analysis_session_choices as x where x.id = v_id and x.study_id = p_study_id)
        when 'aoi_set' then exists (
          select 1 from public.aoi_sets as x where x.id = v_id and x.study_id = p_study_id)
        when 'research_file' then exists (
          select 1 from public.research_files as x where x.id = v_id and x.study_id = p_study_id)
        when 'research_enrichment' then exists (
          select 1 from public.research_enrichments as x where x.id = v_id and x.study_id = p_study_id)
        else false
      end;
      if v_exists then
        raise exception 'version conflict: the record was changed by someone else'
          using errcode = 'RLC01', detail = v_entity || ':' || v_id::text;
      end if;
      raise exception 'record not found in this study'
        using errcode = 'RLN01', detail = v_entity || ':' || v_id::text;
    end if;
  end loop;
end;
$$;

comment on function public.save_study_changes(uuid, jsonb) is
  'Applies the rows of one user action in one transaction, under the caller''s own rights (RLS). Create, update and archive only; versioned updates. 0007: recorded_at on create, condition_id on update. 0008: page-turn codings. 0009: classification review of recordings. 0010: page-turn observations (coding version 2) and H3 decisions. 0011: stimulus editions, reference image revisions (create only) and spread segments. 0012: analysis runs, source files and AOI versions (create only), label assignments, reference confirmations, section reviews, session choices and analysis exports (create only, administrators while enabled). 0013: AOI geometry sets of reference images (versioned: draft, reviewed, approved, superseded). 0014: measurement source of analysis runs, coordinate verifications (create and withdraw) and the local AOI provenance of section reviews. 0015: research files (reservation, confirmation and state) and stored enrichment exports.';

-- CREATE OR REPLACE keeps the existing privileges; they are stated again so
-- that this file is correct on its own.
revoke all on function public.save_study_changes(uuid, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.save_study_changes(uuid, jsonb) to authenticated;

notify pgrst, 'reload schema';

-- ############################################################################
-- ## 0016_research_data_acquisition.sql
-- ############################################################################

-- =============================================================================
-- Reading Lab – 0016: research data acquisition from Pupil Cloud (Phase 18D)
-- =============================================================================
-- Run after 0015. Adds what the acquisition of recording data needs in the
-- registry of 0015. No bucket, switch or policy of Storage changes.
--
-- File kinds
--   raw_events, raw_blinks, raw_saccades, scene_timestamps
--       CSV files of a recording export, in the bucket study-eye-tracking and
--       under the switch eye_tracking_storage_enabled. As with every file that
--       holds data of a child, the recordings are named before it is confirmed.
--
-- research_acquisitions
--   One row per pull from Pupil Cloud: what was asked for, the hash and size of
--   the archive that arrived, how many files were stored, and a fixed reason
--   code when it did not succeed. Append only. It holds no name, address, header
--   or content. Viewers do not read it. The counts are reported by the
--   application; the files themselves are proven by research_files.
--
-- Existing rows: the three replaced constraints accept every value they accepted
-- before, so no preflight query is needed.
--
-- Errors: 42501 for a missing role or a record on behalf of another member;
-- 23514 for a contradicting record; otherwise as 0015.
-- =============================================================================


-- ---------------------------------------------------------------- file kinds

alter table public.research_files
  drop constraint research_files_kind_valid,
  drop constraint research_files_bucket_valid,
  drop constraint research_files_source_valid,
  add constraint research_files_kind_valid check (file_kind in (
    'stimulus_image',
    'mapped_fixations', 'aoi_fixations', 'aoi_metrics', 'sections', 'mapped_gaze',
    'export_reference_image',
    'raw_fixations', 'raw_gaze', 'raw_events', 'raw_blinks', 'raw_saccades', 'scene_timestamps'
  )),
  add constraint research_files_bucket_valid check (
    bucket_id = case
      when file_kind = 'stimulus_image' then 'study-stimuli'
      when file_kind in ('raw_fixations', 'raw_gaze', 'raw_events', 'raw_blinks', 'raw_saccades', 'scene_timestamps') then 'study-eye-tracking'
      else 'study-enrichments'
    end
  ),
  add constraint research_files_source_valid check (
    case
      when file_kind = 'stimulus_image' then source_type in ('stimulus_set', 'single_image')
      when file_kind in ('raw_fixations', 'raw_gaze', 'raw_events', 'raw_blinks', 'raw_saccades', 'scene_timestamps')
        then source_type = 'pupil_recording_export'
      else source_type = 'pupil_enrichment_export'
    end
  );

-- As in 0015, with the new kinds.
create or replace function private.research_storage_enabled(p_study_id uuid, p_file_kind text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((
    select case
      when p_file_kind = 'stimulus_image' then s.stimulus_storage_enabled
      when p_file_kind in ('raw_fixations', 'raw_gaze', 'raw_events', 'raw_blinks', 'raw_saccades', 'scene_timestamps') then s.eye_tracking_storage_enabled
      else s.enrichment_storage_enabled
    end
    from public.studies as s
    where s.id = p_study_id and s.id = any (private.readable_study_ids())
  ), false);
$$;

-- As in 0015, with the new kinds.
create or replace function private.guard_research_file()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_is_api_request boolean := current_user in ('authenticated', 'anon');
  v_size bigint;
begin
  if tg_op = 'INSERT' then
    -- A file starts as a reservation; location, version and times are not taken
    -- from the request.
    new.bucket_id := case
      when new.file_kind = 'stimulus_image' then 'study-stimuli'
      when new.file_kind in ('raw_fixations', 'raw_gaze', 'raw_events', 'raw_blinks', 'raw_saccades', 'scene_timestamps') then 'study-eye-tracking'
      else 'study-enrichments'
    end;
    new.object_path := new.study_id::text || '/' || new.id::text;
    new.upload_status := 'reserved';
    new.reserved_at := now();
    new.stored_at := null;
    new.version_number := 1;
    if new.validation_status = 'invalid' then
      raise exception 'an invalid file is not stored' using errcode = '23514';
    end if;
    if v_is_api_request and not private.research_storage_enabled(new.study_id, new.file_kind) then
      raise exception 'storage of this material category is not enabled in the study' using errcode = '42501';
    end if;
    if new.file_kind = 'stimulus_image' and not exists (
      select 1 from public.reference_images as i
      where i.study_id = new.study_id and i.id = new.reference_image_id
        and i.content_sha256 = new.sha256 and i.byte_size = new.byte_size
        and i.width_px = new.image_width_px and i.height_px = new.image_height_px
    ) then
      raise exception 'a stimulus file has the content of its reference image' using errcode = '23514';
    end if;
    if new.replaces_file_id is not null then
      select f.version_number + 1 into new.version_number
      from public.research_files as f
      where f.study_id = new.study_id and f.id = new.replaces_file_id
        and f.file_kind = new.file_kind and f.upload_status in ('stored', 'missing');
      if new.version_number is null then
        raise exception 'a file replaces a stored file of the same kind' using errcode = '23514';
      end if;
    end if;
  else
    if new.upload_status is distinct from old.upload_status then
      if not (
        (old.upload_status = 'reserved' and new.upload_status in ('stored', 'failed'))
        or (old.upload_status = 'stored' and new.upload_status = 'missing')
        or (old.upload_status = 'missing' and new.upload_status = 'stored')
      ) then
        raise exception 'this change of the upload status is not possible' using errcode = '23514';
      end if;
      v_size := private.research_object_size(new.id);
      if new.upload_status = 'stored' then
        if v_size is null then
          raise exception 'the object is not in the bucket' using errcode = 'RLF01';
        end if;
        if v_size <> new.byte_size then
          raise exception 'the size of the object differs from the registry' using errcode = 'RLF02';
        end if;
        -- Data of a child is stored only when its recordings are known.
        if new.file_kind in (
          'mapped_fixations', 'mapped_gaze', 'raw_fixations', 'raw_gaze', 'raw_events', 'raw_blinks',
          'raw_saccades', 'scene_timestamps'
        ) and not exists (
          select 1 from public.research_file_recordings as r
          where r.study_id = new.study_id and r.file_id = new.id
        ) then
          raise exception 'a file with data of a recording names its recordings' using errcode = '23514';
        end if;
      elsif new.upload_status = 'missing' and v_size is not null then
        raise exception 'the object is still in the bucket' using errcode = '23514';
      end if;
    end if;
    new.stored_at := case
      when new.upload_status = 'stored' and old.stored_at is null then now()
      else old.stored_at
    end;
  end if;

  -- The uploader is the signed-in member, at the reservation and when another
  -- member completes an interrupted upload.
  if v_is_api_request
     and (tg_op = 'INSERT' or new.uploaded_by_member_id is distinct from old.uploaded_by_member_id)
     and not exists (
       select 1 from public.study_members as m
       where m.study_id = new.study_id and m.id = new.uploaded_by_member_id
         and m.user_id = (select auth.uid()) and m.status = 'active'
     ) then
    raise exception 'a file is recorded by the signed-in member' using errcode = '42501';
  end if;
  if tg_op = 'UPDATE' and old.upload_status <> 'reserved'
     and new.uploaded_by_member_id is distinct from old.uploaded_by_member_id then
    raise exception 'the uploader of a stored file does not change' using errcode = '42501';
  end if;
  return new;
end;
$$;

-- ---------------------------------------------------------------- acquisitions

create table public.research_acquisitions (
  id uuid primary key default gen_random_uuid(),
  study_id uuid not null references public.studies (id),
  source_kind text not null,
  -- specification: the address is in the Pupil Cloud API specification.
  -- official_example: it appears in example code of Pupil Labs only.
  evidence text not null,
  recording_id uuid,
  pupil_enrichment_id uuid,
  archive_sha256 text,
  archive_bytes bigint,
  found_count integer not null default 0,
  stored_count integer not null default 0,
  already_stored_count integer not null default 0,
  failed_count integer not null default 0,
  outcome text not null,
  reason_code text,
  acquired_by_member_id uuid not null,
  created_at timestamptz not null default now(),
  created_by uuid references public.profiles (id),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles (id),
  version integer not null default 1,
  constraint research_acquisitions_recording_fkey
    foreign key (study_id, recording_id)
    references public.recordings (study_id, id),
  constraint research_acquisitions_member_fkey
    foreign key (study_id, acquired_by_member_id)
    references public.study_members (study_id, id),
  constraint research_acquisitions_source_valid check (
    case source_kind
      when 'recording_data' then
        evidence = 'specification' and recording_id is not null and pupil_enrichment_id is null
      when 'enrichment_export' then
        evidence = 'official_example' and recording_id is null and pupil_enrichment_id is not null
      else false
    end
  ),
  constraint research_acquisitions_archive_valid check (
    num_nonnulls(archive_sha256, archive_bytes) in (0, 2)
    and (archive_sha256 is null or archive_sha256 ~ '^[0-9a-f]{64}$')
    and (archive_bytes is null or archive_bytes between 1 and 1073741824)
  ),
  constraint research_acquisitions_counts_valid check (
    least(found_count, stored_count, already_stored_count, failed_count) >= 0
    and stored_count + already_stored_count + failed_count <= found_count
    and found_count <= 1000
  ),
  -- Files are counted only when an archive arrived.
  constraint research_acquisitions_outcome_valid check (
    case outcome
      when 'stored' then archive_sha256 is not null and stored_count > 0 and failed_count = 0
      when 'partial' then archive_sha256 is not null and failed_count > 0
      when 'nothing_new' then archive_sha256 is not null and stored_count = 0 and failed_count = 0
      when 'failed' then stored_count = 0
      when 'cancelled' then true
      else false
    end
  ),
  constraint research_acquisitions_reason_valid
    check (reason_code is null or reason_code ~ '^[a-z][a-z_]{1,39}$'),
  constraint research_acquisitions_reason_consistent
    check (outcome <> 'failed' or reason_code is not null)
);

comment on table public.research_acquisitions is
  'History of pulls from Pupil Cloud: source, archive hash and size, counts and outcome codes. Append only; no names, addresses or content.';

create index research_acquisitions_recording_idx
  on public.research_acquisitions (study_id, recording_id, created_at desc);
create index research_acquisitions_member_idx
  on public.research_acquisitions (study_id, acquired_by_member_id);

create function private.guard_research_acquisition()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_user in ('authenticated', 'anon') and not exists (
    select 1 from public.study_members as m
    where m.study_id = new.study_id and m.id = new.acquired_by_member_id
      and m.user_id = (select auth.uid()) and m.status = 'active'
  ) then
    raise exception 'an acquisition is recorded by the signed-in member' using errcode = '42501';
  end if;
  -- The time comes from the database.
  new.created_at := now();
  return new;
end;
$$;

create trigger research_acquisitions_20_guard before insert on public.research_acquisitions
  for each row execute function private.guard_research_acquisition();
create trigger research_acquisitions_30_fixed before update or delete on public.research_acquisitions
  for each row execute function private.reject_row_change();
create trigger research_acquisitions_90_stamp before insert on public.research_acquisitions
  for each row execute function private.stamp_row();
create trigger research_acquisitions_audit after insert or update or delete on public.research_acquisitions
  for each row execute function private.write_audit();

alter table public.research_acquisitions enable row level security;

create policy research_acquisitions_select_reader on public.research_acquisitions
  for select to authenticated
  using (study_id = any ((select private.research_reader_study_ids())::uuid[]));
create policy research_acquisitions_insert_writer on public.research_acquisitions
  for insert to authenticated
  with check (study_id = any ((select private.writable_study_ids())::uuid[]));

revoke all on table public.research_acquisitions from public, anon, authenticated, service_role;
grant select, insert on table public.research_acquisitions to authenticated;
grant select, insert on table public.research_acquisitions to service_role;

revoke all on function private.guard_research_acquisition() from public, anon, authenticated;
revoke all on function private.guard_research_file() from public, anon, authenticated;
revoke all on function private.research_storage_enabled(uuid, text) from public, anon, authenticated;
grant execute on function private.research_storage_enabled(uuid, text) to authenticated;

-- ---------------------------------------------------------------- save function

-- As in 0015, with the acquisitions.
create or replace function public.save_study_changes(p_study_id uuid, p_operations jsonb)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  c_max_operations constant integer := 2000;
  v_op jsonb;
  v_entity text;
  v_kind text;
  v_id uuid;
  v_version integer;
  v_values jsonb;
  v_count integer;
  v_exists boolean;
  v_created_sessions uuid[] := '{}';
  v_participant public.participants;
  v_session public.sessions;
  v_condition public.experimental_conditions;
  v_recording public.recordings;
  v_questionnaire public.questionnaires;
  v_task public.tasks;
  v_coding public.page_turn_codings;
  v_decision public.h3_decisions;
  v_edition public.stimulus_editions;
  v_image public.reference_images;
  v_segment public.spread_segments;
  v_run public.analysis_runs;
  v_source public.analysis_source_files;
  v_aoi public.analysis_aoi_versions;
  v_label public.analysis_label_assignments;
  v_confirmation public.analysis_reference_confirmations;
  v_review public.analysis_section_reviews;
  v_choice public.analysis_session_choices;
  v_export public.analysis_exports;
  v_aoi_set public.aoi_sets;
  v_verification public.analysis_coordinate_verifications;
  v_file public.research_files;
  v_enrichment public.research_enrichments;
  v_acquisition public.research_acquisitions;
begin
  if p_study_id is null or p_operations is null or jsonb_typeof(p_operations) <> 'array' then
    raise exception 'malformed change set' using errcode = '22023';
  end if;
  if jsonb_array_length(p_operations) = 0 or jsonb_array_length(p_operations) > c_max_operations then
    raise exception 'a change set holds between 1 and % operations', c_max_operations
      using errcode = '22023';
  end if;

  -- The role comes from the membership in the database, never from the request.
  if not (p_study_id = any ((select private.writable_study_ids())::uuid[])) then
    raise exception 'no write access to this study' using errcode = '42501';
  end if;

  for v_op in select o.value from jsonb_array_elements(p_operations) as o loop
    if jsonb_typeof(v_op) <> 'object' then
      raise exception 'malformed operation' using errcode = '22023';
    end if;
    v_entity := v_op ->> 'entity';
    v_kind := v_op ->> 'kind';
    v_id := (v_op ->> 'id')::uuid;
    v_version := (v_op ->> 'version')::integer;
    v_values := coalesce(v_op -> 'values', '{}'::jsonb);
    if jsonb_typeof(v_values) <> 'object' then
      raise exception 'malformed operation values' using errcode = '22023';
    end if;
    if v_kind in ('update', 'archive') and (v_id is null or v_version is null) then
      raise exception 'an update names the record and the version it was based on'
        using errcode = '22023';
    end if;
    if v_kind = 'create' and v_id is null then
      raise exception 'a new record needs an identifier' using errcode = '22023';
    end if;

    v_count := null;

    -- ---------------------------------------------------------------- participants
    if v_entity = 'participant' and v_kind = 'create' then
      v_participant := jsonb_populate_record(null::public.participants, v_values);
      insert into public.participants (
        id, study_id, role, participant_code, dyad_code, family_code, sex,
        language_exposure, status, registered_on
      ) values (
        v_id, p_study_id, v_participant.role, v_participant.participant_code,
        v_participant.dyad_code, v_participant.family_code, v_participant.sex,
        v_participant.language_exposure, v_participant.status, v_participant.registered_on
      );

    elsif v_entity = 'participant' and v_kind = 'update' then
      v_participant := jsonb_populate_record(null::public.participants, v_values);
      if jsonb_typeof(v_values -> 'archived') is distinct from 'boolean' then
        raise exception 'a participant update states whether the record is archived'
          using errcode = '22023';
      end if;
      update public.participants as p set
        participant_code = v_participant.participant_code,
        family_code = v_participant.family_code,
        sex = v_participant.sex,
        language_exposure = v_participant.language_exposure,
        status = v_participant.status,
        registered_on = v_participant.registered_on,
        -- The archive guard sets the time and actor and requires an administrator
        -- when the archive state changes.
        archived_at = case
          when (v_values ->> 'archived')::boolean then coalesce(p.archived_at, now())
          else null
        end
      where p.id = v_id and p.study_id = p_study_id and p.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- sessions
    elsif v_entity = 'session' and v_kind = 'create' then
      v_session := jsonb_populate_record(null::public.sessions, v_values);
      -- The three expected condition rows are created by the trigger of 0001.
      insert into public.sessions (
        id, study_id, participant_id, sequence_number, status, experiment_date, age_months,
        researcher_member_id, protocol_version, assigned_order, participation,
        completion_reason, interruption_reasons
      ) values (
        v_id, p_study_id, v_session.participant_id, v_session.sequence_number, v_session.status,
        v_session.experiment_date, v_session.age_months, v_session.researcher_member_id,
        v_session.protocol_version, v_session.assigned_order, v_session.participation,
        v_session.completion_reason, v_session.interruption_reasons
      );
      v_created_sessions := v_created_sessions || v_id;

    elsif v_entity = 'session' and v_kind = 'update' then
      v_session := jsonb_populate_record(null::public.sessions, v_values);
      update public.sessions as s set
        status = v_session.status,
        experiment_date = v_session.experiment_date,
        age_months = v_session.age_months,
        researcher_member_id = v_session.researcher_member_id,
        protocol_version = v_session.protocol_version,
        assigned_order = v_session.assigned_order,
        participation = v_session.participation,
        completion_reason = v_session.completion_reason,
        interruption_reasons = v_session.interruption_reasons
      where s.id = v_id and s.study_id = p_study_id and s.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- conditions
    elsif v_entity = 'condition' and v_kind = 'update' then
      v_condition := jsonb_populate_record(null::public.experimental_conditions, v_values);
      update public.experimental_conditions as c set
        story_id = v_condition.story_id,
        printed_language = v_condition.printed_language,
        presentation_order = v_condition.presentation_order,
        participation = v_condition.participation,
        spreads_presented = v_condition.spreads_presented,
        interruption_reason = v_condition.interruption_reason
      where c.id = v_id and c.study_id = p_study_id and c.version = v_version;
      get diagnostics v_count = row_count;

    elsif v_entity = 'condition' and v_kind = 'initialize' then
      -- The observed values of a condition of a session created earlier in this
      -- same change set. The row was created by the database a moment ago, so it
      -- is identified by session and type instead of by a version.
      v_condition := jsonb_populate_record(null::public.experimental_conditions, v_values);
      if v_condition.session_id is null or not (v_condition.session_id = any (v_created_sessions)) then
        raise exception 'conditions can be initialised only for a session created in the same change set'
          using errcode = '22023';
      end if;
      update public.experimental_conditions as c set
        story_id = v_condition.story_id,
        printed_language = v_condition.printed_language,
        presentation_order = v_condition.presentation_order,
        participation = v_condition.participation,
        spreads_presented = v_condition.spreads_presented,
        interruption_reason = v_condition.interruption_reason
      where c.study_id = p_study_id
        and c.session_id = v_condition.session_id
        and c.condition_type = v_condition.condition_type;
      get diagnostics v_count = row_count;
      if v_count <> 1 then
        raise exception 'unknown condition type' using errcode = '22023';
      end if;

    -- ---------------------------------------------------------------- recordings
    elsif v_entity = 'recording' and v_kind = 'create' then
      v_recording := jsonb_populate_record(null::public.recordings, v_values);
      -- 0009: a create without a classification (for example from the Edge
      -- Function pupil-sync-recordings of Phase 10A) is "pending".
      insert into public.recordings (
        id, study_id, session_id, condition_id, pupil_cloud_recording_id, recorded_at,
        duration_seconds, availability, quality_review, mapping_status, aoi_status,
        quality_flags, classification_status, observed_story_id, observed_printed_language
      ) values (
        v_id, p_study_id, v_recording.session_id, v_recording.condition_id,
        v_recording.pupil_cloud_recording_id, v_recording.recorded_at,
        v_recording.duration_seconds, v_recording.availability, v_recording.quality_review,
        v_recording.mapping_status, v_recording.aoi_status, v_recording.quality_flags,
        coalesce(v_recording.classification_status, 'pending'),
        v_recording.observed_story_id, v_recording.observed_printed_language
      );

    elsif v_entity = 'recording' and v_kind = 'update' then
      v_recording := jsonb_populate_record(null::public.recordings, v_values);
      -- 0007: an update states the condition explicitly (NULL = not classified),
      -- so that a payload without the key cannot clear a classification.
      if not (v_values ? 'condition_id') then
        raise exception 'a recording update states its condition' using errcode = '22023';
      end if;
      -- The session and the start time stay as created; the composite foreign
      -- key keeps the condition in the session of the recording.
      update public.recordings as r set
        condition_id = v_recording.condition_id,
        pupil_cloud_recording_id = v_recording.pupil_cloud_recording_id,
        duration_seconds = v_recording.duration_seconds,
        availability = v_recording.availability,
        quality_review = v_recording.quality_review,
        mapping_status = v_recording.mapping_status,
        aoi_status = v_recording.aoi_status,
        quality_flags = v_recording.quality_flags,
        -- 0009: the classification review is written only when the update states
        -- it, all three columns together; an update without it (an earlier
        -- build) keeps them as they are. The check constraint
        -- recordings_classification_consistent keeps them consistent with the
        -- condition.
        classification_status = case when v_values ? 'classification_status'
          then v_recording.classification_status else r.classification_status end,
        observed_story_id = case when v_values ? 'classification_status'
          then v_recording.observed_story_id else r.observed_story_id end,
        observed_printed_language = case when v_values ? 'classification_status'
          then v_recording.observed_printed_language else r.observed_printed_language end
      where r.id = v_id and r.study_id = p_study_id and r.version = v_version;
      get diagnostics v_count = row_count;

    elsif v_entity = 'recording' and v_kind = 'archive' then
      -- Removing a recording reference keeps the row: it is archived, which only
      -- an administrator may do (archive guard).
      update public.recordings as r set archived_at = now()
      where r.id = v_id and r.study_id = p_study_id and r.version = v_version
        and r.archived_at is null;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- questionnaires
    elsif v_entity = 'questionnaire' and v_kind = 'create' then
      v_questionnaire := jsonb_populate_record(null::public.questionnaires, v_values);
      insert into public.questionnaires (
        id, study_id, participant_id, session_id, questionnaire_type, questionnaire_version,
        status, completed_on, vocabulary_score, grammatical_complexity_score, language_use_score
      ) values (
        v_id, p_study_id, v_questionnaire.participant_id, v_questionnaire.session_id,
        v_questionnaire.questionnaire_type, v_questionnaire.questionnaire_version,
        v_questionnaire.status, v_questionnaire.completed_on, v_questionnaire.vocabulary_score,
        v_questionnaire.grammatical_complexity_score, v_questionnaire.language_use_score
      );

    elsif v_entity = 'questionnaire' and v_kind = 'update' then
      v_questionnaire := jsonb_populate_record(null::public.questionnaires, v_values);
      update public.questionnaires as q set
        questionnaire_version = v_questionnaire.questionnaire_version,
        status = v_questionnaire.status,
        completed_on = v_questionnaire.completed_on,
        vocabulary_score = v_questionnaire.vocabulary_score,
        grammatical_complexity_score = v_questionnaire.grammatical_complexity_score,
        language_use_score = v_questionnaire.language_use_score
      where q.id = v_id and q.study_id = p_study_id and q.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- tasks
    elsif v_entity = 'task' and v_kind = 'create' then
      v_task := jsonb_populate_record(null::public.tasks, v_values);
      insert into public.tasks (
        id, study_id, title, category, status, due_on, assignee_member_id, participant_id,
        recording_id
      ) values (
        v_id, p_study_id, v_task.title, v_task.category, v_task.status, v_task.due_on,
        v_task.assignee_member_id, v_task.participant_id, v_task.recording_id
      );

    elsif v_entity = 'task' and v_kind = 'update' then
      v_task := jsonb_populate_record(null::public.tasks, v_values);
      update public.tasks as t set
        title = v_task.title,
        category = v_task.category,
        status = v_task.status,
        due_on = v_task.due_on,
        assignee_member_id = v_task.assignee_member_id,
        participant_id = v_task.participant_id,
        recording_id = v_task.recording_id
      where t.id = v_id and t.study_id = p_study_id and t.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- page-turn codings (0008)
    elsif v_entity = 'page_turn_coding' and v_kind = 'create' then
      v_coding := jsonb_populate_record(null::public.page_turn_codings, v_values);
      -- 0010: start_captured and assistance (coding version 2). reviewed_at is
      -- set by the review guard, never by the request.
      insert into public.page_turn_codings (
        id, study_id, condition_id, recording_id, direction, presented_open_at_middle,
        first_turn_time_ms, coder_member_id, coding_version, coded_on, start_captured,
        assistance
      ) values (
        v_id, p_study_id, v_coding.condition_id, v_coding.recording_id, v_coding.direction,
        v_coding.presented_open_at_middle, v_coding.first_turn_time_ms, v_coding.coder_member_id,
        v_coding.coding_version, v_coding.coded_on, v_coding.start_captured, v_coding.assistance
      );

    elsif v_entity = 'page_turn_coding' and v_kind = 'update' then
      v_coding := jsonb_populate_record(null::public.page_turn_codings, v_values);
      if jsonb_typeof(v_values -> 'archived') is distinct from 'boolean' then
        raise exception 'a page-turn coding update states whether the record is archived'
          using errcode = '22023';
      end if;
      -- The condition and the coding version stay as created (protect trigger).
      update public.page_turn_codings as k set
        recording_id = v_coding.recording_id,
        direction = v_coding.direction,
        presented_open_at_middle = v_coding.presented_open_at_middle,
        first_turn_time_ms = v_coding.first_turn_time_ms,
        coder_member_id = v_coding.coder_member_id,
        coded_on = v_coding.coded_on,
        -- 0010: written only when the update states them (an earlier build keeps
        -- them); the check constraint requires them from coding version 2.
        start_captured = case when v_values ? 'start_captured'
          then v_coding.start_captured else k.start_captured end,
        assistance = case when v_values ? 'assistance'
          then v_coding.assistance else k.assistance end,
        -- The archive guard sets the time and actor and requires an administrator
        -- when the archive state changes.
        archived_at = case
          when (v_values ->> 'archived')::boolean then coalesce(k.archived_at, now())
          else null
        end
      where k.id = v_id and k.study_id = p_study_id and k.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- H3 decisions (0010)
    elsif v_entity = 'h3_decision' and v_kind = 'create' then
      v_decision := jsonb_populate_record(null::public.h3_decisions, v_values);
      -- decided_at is set by the guard; decided_by_member_id must be the caller.
      insert into public.h3_decisions (
        id, study_id, participant_id, outcome, coding_id, reason, decided_by_member_id
      ) values (
        v_id, p_study_id, v_decision.participant_id, v_decision.outcome, v_decision.coding_id,
        v_decision.reason, v_decision.decided_by_member_id
      );

    elsif v_entity = 'h3_decision' and v_kind = 'update' then
      v_decision := jsonb_populate_record(null::public.h3_decisions, v_values);
      if jsonb_typeof(v_values -> 'archived') is distinct from 'boolean' then
        raise exception 'an H3 decision update states whether the record is archived'
          using errcode = '22023';
      end if;
      -- The child stays as created (protect trigger). A correction is a new
      -- decision of the caller, at the time of the save.
      update public.h3_decisions as d set
        outcome = v_decision.outcome,
        coding_id = v_decision.coding_id,
        reason = v_decision.reason,
        decided_by_member_id = v_decision.decided_by_member_id,
        archived_at = case
          when (v_values ->> 'archived')::boolean then coalesce(d.archived_at, now())
          else null
        end
      where d.id = v_id and d.study_id = p_study_id and d.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- stimulus editions (0011)
    elsif v_entity = 'stimulus_edition' and v_kind = 'create' then
      v_edition := jsonb_populate_record(null::public.stimulus_editions, v_values);
      insert into public.stimulus_editions (
        id, study_id, story_id, printed_language, edition_code
      ) values (
        v_id, p_study_id, v_edition.story_id, v_edition.printed_language, v_edition.edition_code
      );

    elsif v_entity = 'stimulus_edition' and v_kind = 'update' then
      if jsonb_typeof(v_values -> 'archived') is distinct from 'boolean' then
        raise exception 'an edition update states whether the record is archived'
          using errcode = '22023';
      end if;
      -- The story, language and code stay as created (protect trigger); only the
      -- archive state changes, which the archive guard allows administrators only.
      update public.stimulus_editions as e set
        archived_at = case
          when (v_values ->> 'archived')::boolean then coalesce(e.archived_at, now())
          else null
        end
      where e.id = v_id and e.study_id = p_study_id and e.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- reference images (0011)
    elsif v_entity = 'reference_image' and v_kind = 'create' then
      -- A revision is created only; there is no update branch. Metadata and the
      -- SHA-256 only: no image, file name or path is ever sent.
      v_image := jsonb_populate_record(null::public.reference_images, v_values);
      insert into public.reference_images (
        id, study_id, edition_id, sequence_position, image_kind, revision, content_sha256,
        width_px, height_px, byte_size, page_label
      ) values (
        v_id, p_study_id, v_image.edition_id, v_image.sequence_position, v_image.image_kind,
        v_image.revision, v_image.content_sha256, v_image.width_px, v_image.height_px,
        v_image.byte_size, v_image.page_label
      );

    -- ---------------------------------------------------------------- spread segments (0011)
    elsif v_entity = 'spread_segment' and v_kind = 'create' then
      v_segment := jsonb_populate_record(null::public.spread_segments, v_values);
      -- reviewed_at is set by the guard; reviewer_member_id must be the caller.
      -- The timebase is fixed (scene_video_ms) and not taken from the request.
      insert into public.spread_segments (
        id, study_id, recording_id, reference_image_id, start_ms, end_ms, reviewer_member_id
      ) values (
        v_id, p_study_id, v_segment.recording_id, v_segment.reference_image_id,
        v_segment.start_ms, v_segment.end_ms, v_segment.reviewer_member_id
      );

    elsif v_entity = 'spread_segment' and v_kind = 'update' then
      v_segment := jsonb_populate_record(null::public.spread_segments, v_values);
      if jsonb_typeof(v_values -> 'archived') is distinct from 'boolean' then
        raise exception 'a segment update states whether the record is archived'
          using errcode = '22023';
      end if;
      -- The recording stays as created (protect trigger). A correction is a
      -- review of the caller, at the time of the save.
      update public.spread_segments as g set
        reference_image_id = v_segment.reference_image_id,
        start_ms = v_segment.start_ms,
        end_ms = v_segment.end_ms,
        reviewer_member_id = v_segment.reviewer_member_id,
        archived_at = case
          when (v_values ->> 'archived')::boolean then coalesce(g.archived_at, now())
          else null
        end
      where g.id = v_id and g.study_id = p_study_id and g.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- analysis runs (0012)
    elsif v_entity = 'analysis_run' and v_kind = 'create' then
      v_run := jsonb_populate_record(null::public.analysis_runs, v_values);
      -- decided_at is set by the guard; decided_by_member_id must be the caller.
      insert into public.analysis_runs (
        id, study_id, code, duration_unit, start_unit, metrics_unit, fixation_columns,
        metrics_columns, cdi_scoring_verified, measurement_source, decided_by_member_id
      ) values (
        v_id, p_study_id, v_run.code, v_run.duration_unit, v_run.start_unit, v_run.metrics_unit,
        coalesce(v_run.fixation_columns, '{}'::jsonb), coalesce(v_run.metrics_columns, '{}'::jsonb),
        coalesce(v_run.cdi_scoring_verified, false), v_run.measurement_source, v_run.decided_by_member_id
      );

    elsif v_entity = 'analysis_run' and v_kind = 'update' then
      v_run := jsonb_populate_record(null::public.analysis_runs, v_values);
      if jsonb_typeof(v_values -> 'archived') is distinct from 'boolean' then
        raise exception 'an analysis run update states whether the record is archived'
          using errcode = '22023';
      end if;
      -- The code and the measurement source stay as created (protect trigger).
      -- The archive guard requires an
      -- administrator when the archive state changes.
      update public.analysis_runs as a set
        duration_unit = v_run.duration_unit,
        start_unit = v_run.start_unit,
        metrics_unit = v_run.metrics_unit,
        fixation_columns = coalesce(v_run.fixation_columns, '{}'::jsonb),
        metrics_columns = coalesce(v_run.metrics_columns, '{}'::jsonb),
        cdi_scoring_verified = coalesce(v_run.cdi_scoring_verified, false),
        decided_by_member_id = v_run.decided_by_member_id,
        archived_at = case
          when (v_values ->> 'archived')::boolean then coalesce(a.archived_at, now())
          else null
        end
      where a.id = v_id and a.study_id = p_study_id and a.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- analysis source files (0012)
    elsif v_entity = 'analysis_source_file' and v_kind = 'create' then
      -- Created only: a recorded file never changes. Hash, kind, size and rows only.
      v_source := jsonb_populate_record(null::public.analysis_source_files, v_values);
      insert into public.analysis_source_files (
        id, study_id, run_id, sha256, file_kind, byte_size, row_count, group_sha256,
        decided_by_member_id
      ) values (
        v_id, p_study_id, v_source.run_id, v_source.sha256, v_source.file_kind, v_source.byte_size,
        v_source.row_count, v_source.group_sha256, v_source.decided_by_member_id
      );

    -- ---------------------------------------------------------------- AOI versions (0012)
    elsif v_entity = 'analysis_aoi_version' and v_kind = 'create' then
      -- Created only: a changed AOI definition is a new version.
      v_aoi := jsonb_populate_record(null::public.analysis_aoi_versions, v_values);
      insert into public.analysis_aoi_versions (
        id, study_id, reference_image_id, code, decided_by_member_id
      ) values (
        v_id, p_study_id, v_aoi.reference_image_id, v_aoi.code, v_aoi.decided_by_member_id
      );

    -- ---------------------------------------------------------------- label assignments (0012)
    elsif v_entity = 'analysis_label_assignment' and v_kind = 'create' then
      v_label := jsonb_populate_record(null::public.analysis_label_assignments, v_values);
      insert into public.analysis_label_assignments (
        id, study_id, run_id, label_kind, label_sha256, assignment, decided_by_member_id
      ) values (
        v_id, p_study_id, v_label.run_id, v_label.label_kind, v_label.label_sha256,
        v_label.assignment, v_label.decided_by_member_id
      );

    elsif v_entity = 'analysis_label_assignment' and v_kind = 'update' then
      v_label := jsonb_populate_record(null::public.analysis_label_assignments, v_values);
      -- The run, kind and label stay as created (protect trigger).
      update public.analysis_label_assignments as l set
        assignment = v_label.assignment,
        decided_by_member_id = v_label.decided_by_member_id
      where l.id = v_id and l.study_id = p_study_id and l.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- reference confirmations (0012)
    elsif v_entity = 'analysis_reference_confirmation' and v_kind = 'create' then
      v_confirmation := jsonb_populate_record(null::public.analysis_reference_confirmations, v_values);
      insert into public.analysis_reference_confirmations (
        id, study_id, run_id, group_sha256, reference_image_id, basis, export_image_sha256,
        decided_by_member_id
      ) values (
        v_id, p_study_id, v_confirmation.run_id, v_confirmation.group_sha256,
        v_confirmation.reference_image_id, v_confirmation.basis, v_confirmation.export_image_sha256,
        v_confirmation.decided_by_member_id
      );

    elsif v_entity = 'analysis_reference_confirmation' and v_kind = 'update' then
      v_confirmation := jsonb_populate_record(null::public.analysis_reference_confirmations, v_values);
      -- The run and the folder stay as created (protect trigger).
      update public.analysis_reference_confirmations as f set
        reference_image_id = v_confirmation.reference_image_id,
        basis = v_confirmation.basis,
        export_image_sha256 = v_confirmation.export_image_sha256,
        decided_by_member_id = v_confirmation.decided_by_member_id
      where f.id = v_id and f.study_id = p_study_id and f.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- coordinate verifications (0014)
    elsif v_entity = 'analysis_coordinate_verification' and v_kind = 'create' then
      v_verification := jsonb_populate_record(null::public.analysis_coordinate_verifications, v_values);
      insert into public.analysis_coordinate_verifications (
        id, study_id, run_id, group_sha256, reference_image_id, library_image_sha256,
        export_image_sha256, image_width_px, image_height_px, dimension_basis, source_format,
        coordinate_convention, check_codes, known_points, decided_by_member_id
      ) values (
        v_id, p_study_id, v_verification.run_id, v_verification.group_sha256,
        v_verification.reference_image_id, v_verification.library_image_sha256,
        v_verification.export_image_sha256, v_verification.image_width_px,
        v_verification.image_height_px, v_verification.dimension_basis,
        v_verification.source_format, v_verification.coordinate_convention,
        v_verification.check_codes, v_verification.known_points,
        v_verification.decided_by_member_id
      );

    elsif v_entity = 'analysis_coordinate_verification' and v_kind = 'update' then
      v_verification := jsonb_populate_record(null::public.analysis_coordinate_verifications, v_values);
      -- A verification is only withdrawn; everything else stays as recorded.
      update public.analysis_coordinate_verifications as c set
        withdrawn_by_member_id = v_verification.withdrawn_by_member_id
      where c.id = v_id and c.study_id = p_study_id and c.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- section reviews (0012, 0014)
    elsif v_entity = 'analysis_section_review' and v_kind = 'create' then
      v_review := jsonb_populate_record(null::public.analysis_section_reviews, v_values);
      insert into public.analysis_section_reviews (
        id, study_id, run_id, section_sha256, logical_sha256, origin, group_sha256, recording_id,
        session_id, condition_id, printed_language, decision, reason_code, reference_image_id,
        aoi_version_id, source_file_sha256s, label_sha256s, context_sha256, configuration_sha256,
        data_sha256, row_count, quarantined_row_count, print_ms, print_count, illustration_ms,
        illustration_count, other_print_ms, other_print_count, other_page_ms, other_page_count,
        off_book_ms, off_book_count, mapping_missing_ms, mapping_missing_count, unknown_ms,
        unknown_count, flag_codes, quarantine_codes, measurement_source, aoi_set_id,
        aoi_set_version, aoi_geometry_sha256, aoi_image_sha256, coordinate_verification_id,
        classification_algorithm, ignore_ms, ignore_count, outside_all_aois_ms,
        outside_all_aois_count, decided_by_member_id
      ) values (
        v_id, p_study_id, v_review.run_id, v_review.section_sha256, v_review.logical_sha256,
        v_review.origin, v_review.group_sha256, v_review.recording_id, v_review.session_id,
        v_review.condition_id, v_review.printed_language, v_review.decision, v_review.reason_code,
        v_review.reference_image_id, v_review.aoi_version_id, v_review.source_file_sha256s,
        coalesce(v_review.label_sha256s, '{}'), v_review.context_sha256,
        v_review.configuration_sha256, v_review.data_sha256, v_review.row_count,
        v_review.quarantined_row_count, v_review.print_ms, v_review.print_count,
        v_review.illustration_ms, v_review.illustration_count, v_review.other_print_ms,
        v_review.other_print_count, v_review.other_page_ms, v_review.other_page_count,
        v_review.off_book_ms, v_review.off_book_count, v_review.mapping_missing_ms,
        v_review.mapping_missing_count, v_review.unknown_ms, v_review.unknown_count,
        coalesce(v_review.flag_codes, '{}'), coalesce(v_review.quarantine_codes, '{}'),
        v_review.measurement_source, v_review.aoi_set_id, v_review.aoi_set_version,
        v_review.aoi_geometry_sha256, v_review.aoi_image_sha256,
        v_review.coordinate_verification_id, v_review.classification_algorithm,
        v_review.ignore_ms, v_review.ignore_count, v_review.outside_all_aois_ms,
        v_review.outside_all_aois_count, v_review.decided_by_member_id
      );

    elsif v_entity = 'analysis_section_review' and v_kind = 'update' then
      v_review := jsonb_populate_record(null::public.analysis_section_reviews, v_values);
      -- The run, the section and its recording stay as created (protect trigger).
      -- A new decision is a decision of the caller, at the time of the save.
      update public.analysis_section_reviews as s set
        session_id = v_review.session_id,
        condition_id = v_review.condition_id,
        printed_language = v_review.printed_language,
        decision = v_review.decision,
        reason_code = v_review.reason_code,
        reference_image_id = v_review.reference_image_id,
        aoi_version_id = v_review.aoi_version_id,
        source_file_sha256s = v_review.source_file_sha256s,
        label_sha256s = coalesce(v_review.label_sha256s, '{}'),
        context_sha256 = v_review.context_sha256,
        configuration_sha256 = v_review.configuration_sha256,
        data_sha256 = v_review.data_sha256,
        row_count = v_review.row_count,
        quarantined_row_count = v_review.quarantined_row_count,
        print_ms = v_review.print_ms,
        print_count = v_review.print_count,
        illustration_ms = v_review.illustration_ms,
        illustration_count = v_review.illustration_count,
        other_print_ms = v_review.other_print_ms,
        other_print_count = v_review.other_print_count,
        other_page_ms = v_review.other_page_ms,
        other_page_count = v_review.other_page_count,
        off_book_ms = v_review.off_book_ms,
        off_book_count = v_review.off_book_count,
        mapping_missing_ms = v_review.mapping_missing_ms,
        mapping_missing_count = v_review.mapping_missing_count,
        unknown_ms = v_review.unknown_ms,
        unknown_count = v_review.unknown_count,
        flag_codes = coalesce(v_review.flag_codes, '{}'),
        quarantine_codes = coalesce(v_review.quarantine_codes, '{}'),
        aoi_set_id = v_review.aoi_set_id,
        aoi_set_version = v_review.aoi_set_version,
        aoi_geometry_sha256 = v_review.aoi_geometry_sha256,
        aoi_image_sha256 = v_review.aoi_image_sha256,
        coordinate_verification_id = v_review.coordinate_verification_id,
        classification_algorithm = v_review.classification_algorithm,
        ignore_ms = v_review.ignore_ms,
        ignore_count = v_review.ignore_count,
        outside_all_aois_ms = v_review.outside_all_aois_ms,
        outside_all_aois_count = v_review.outside_all_aois_count,
        decided_by_member_id = v_review.decided_by_member_id
      where s.id = v_id and s.study_id = p_study_id and s.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- session choices (0012)
    elsif v_entity = 'analysis_session_choice' and v_kind = 'create' then
      v_choice := jsonb_populate_record(null::public.analysis_session_choices, v_values);
      insert into public.analysis_session_choices (
        id, study_id, run_id, participant_id, session_id, decided_by_member_id
      ) values (
        v_id, p_study_id, v_choice.run_id, v_choice.participant_id, v_choice.session_id,
        v_choice.decided_by_member_id
      );

    elsif v_entity = 'analysis_session_choice' and v_kind = 'update' then
      v_choice := jsonb_populate_record(null::public.analysis_session_choices, v_values);
      -- The run and the child stay as created (protect trigger).
      update public.analysis_session_choices as k set
        session_id = v_choice.session_id,
        decided_by_member_id = v_choice.decided_by_member_id
      where k.id = v_id and k.study_id = p_study_id and k.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- analysis exports (0012)
    elsif v_entity = 'analysis_export' and v_kind = 'create' then
      -- Created only, by an administrator while the study's switch is on (guard
      -- and insert policy). exported_at is set by the guard.
      v_export := jsonb_populate_record(null::public.analysis_exports, v_values);
      insert into public.analysis_exports (
        id, study_id, run_id, analysis_state_sha256, spec_version, file_names, file_sha256s,
        file_row_counts, warning_codes, warning_counts, child_count, h1_count, h2_count, h3_count,
        exported_by_member_id
      ) values (
        v_id, p_study_id, v_export.run_id, v_export.analysis_state_sha256, v_export.spec_version,
        v_export.file_names, v_export.file_sha256s, v_export.file_row_counts,
        coalesce(v_export.warning_codes, '{}'), coalesce(v_export.warning_counts, '{}'),
        v_export.child_count, v_export.h1_count, v_export.h2_count, v_export.h3_count,
        v_export.exported_by_member_id
      );

    -- ---------------------------------------------------------------- AOI sets (0013)
    elsif v_entity = 'aoi_set' and v_kind = 'create' then
      v_aoi_set := jsonb_populate_record(null::public.aoi_sets, v_values);
      -- A new version is an active draft (the status is not taken from the
      -- request). The guard binds it to its reference image revision, checks its
      -- number and geometry, and records the caller as its author; the times
      -- are set by the database.
      insert into public.aoi_sets (
        id, study_id, reference_image_id, version_number, image_sha256, image_width_px,
        image_height_px, regions, resolutions, geometry_sha256, based_on_set_id,
        created_by_member_id, edited_by_member_id
      ) values (
        v_id, p_study_id, v_aoi_set.reference_image_id, v_aoi_set.version_number,
        v_aoi_set.image_sha256, v_aoi_set.image_width_px, v_aoi_set.image_height_px,
        v_aoi_set.regions, v_aoi_set.resolutions, v_aoi_set.geometry_sha256,
        v_aoi_set.based_on_set_id, v_aoi_set.created_by_member_id, v_aoi_set.edited_by_member_id
      );

    elsif v_entity = 'aoi_set' and v_kind = 'update' then
      v_aoi_set := jsonb_populate_record(null::public.aoi_sets, v_values);
      if jsonb_typeof(v_values -> 'archived') is distinct from 'boolean' then
        raise exception 'an AOI set update states whether the record is archived'
          using errcode = '22023';
      end if;
      -- The image binding, number and author stay as created (protect trigger).
      -- The guard allows only the documented status changes, keeps approved and
      -- superseded sets as they are and sets every time.
      update public.aoi_sets as a set
        status = v_aoi_set.status,
        regions = v_aoi_set.regions,
        resolutions = v_aoi_set.resolutions,
        geometry_sha256 = v_aoi_set.geometry_sha256,
        edited_by_member_id = v_aoi_set.edited_by_member_id,
        reviewed_by_member_id = v_aoi_set.reviewed_by_member_id,
        approved_by_member_id = v_aoi_set.approved_by_member_id,
        superseded_by_set_id = v_aoi_set.superseded_by_set_id,
        archived_at = case
          when (v_values ->> 'archived')::boolean then coalesce(a.archived_at, now())
          else null
        end
      where a.id = v_id and a.study_id = p_study_id and a.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- research files (0015)
    elsif v_entity = 'research_file' and v_kind = 'create' then
      v_file := jsonb_populate_record(null::public.research_files, v_values);
      if jsonb_typeof(coalesce(v_values -> 'recording_ids', '[]'::jsonb)) <> 'array' then
        raise exception 'malformed operation values' using errcode = '22023';
      end if;
      -- A reservation. The guard sets the bucket, path, version and status.
      insert into public.research_files (
        id, study_id, file_kind, sha256, byte_size, mime_type, source_type, replaces_file_id,
        reference_image_id, mapper_variant, row_count, image_width_px, image_height_px,
        validation_status, processing_status, uploaded_by_member_id
      ) values (
        v_id, p_study_id, v_file.file_kind, v_file.sha256, v_file.byte_size, v_file.mime_type,
        v_file.source_type, v_file.replaces_file_id, v_file.reference_image_id,
        v_file.mapper_variant, v_file.row_count, v_file.image_width_px, v_file.image_height_px,
        v_file.validation_status, v_file.processing_status, v_file.uploaded_by_member_id
      );
      insert into public.research_file_recordings (study_id, file_id, recording_id)
      select distinct p_study_id, v_id, r.value::uuid
      from jsonb_array_elements_text(coalesce(v_values -> 'recording_ids', '[]'::jsonb)) as r;

    elsif v_entity = 'research_file' and v_kind = 'update' then
      v_file := jsonb_populate_record(null::public.research_files, v_values);
      if jsonb_typeof(v_values -> 'archived') is distinct from 'boolean' then
        raise exception 'a research file update states whether the record is archived'
          using errcode = '22023';
      end if;
      -- Everything else stays as reserved (protect trigger). The guard checks the
      -- status against the stored object.
      update public.research_files as f set
        upload_status = v_file.upload_status,
        validation_status = v_file.validation_status,
        processing_status = v_file.processing_status,
        uploaded_by_member_id = coalesce(v_file.uploaded_by_member_id, f.uploaded_by_member_id),
        archived_at = case
          when (v_values ->> 'archived')::boolean then coalesce(f.archived_at, now())
          else null
        end
      where f.id = v_id and f.study_id = p_study_id and f.version = v_version;
      get diagnostics v_count = row_count;

    elsif v_entity = 'research_enrichment' and v_kind = 'create' then
      v_enrichment := jsonb_populate_record(null::public.research_enrichments, v_values);
      insert into public.research_enrichments (
        id, study_id, group_sha256, member_sha256s, file_sha256s, mapper_variant,
        replaces_enrichment_id, stored_by_member_id
      ) values (
        v_id, p_study_id, v_enrichment.group_sha256, v_enrichment.member_sha256s,
        v_enrichment.file_sha256s, v_enrichment.mapper_variant,
        v_enrichment.replaces_enrichment_id, v_enrichment.stored_by_member_id
      );

    elsif v_entity = 'research_enrichment' and v_kind = 'update' then
      v_enrichment := jsonb_populate_record(null::public.research_enrichments, v_values);
      if jsonb_typeof(v_values -> 'archived') is distinct from 'boolean' then
        raise exception 'an export update states whether the record is archived'
          using errcode = '22023';
      end if;
      update public.research_enrichments as e set
        file_sha256s = v_enrichment.file_sha256s,
        archived_at = case
          when (v_values ->> 'archived')::boolean then coalesce(e.archived_at, now())
          else null
        end
      where e.id = v_id and e.study_id = p_study_id and e.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- acquisitions (0016)
    elsif v_entity = 'research_acquisition' and v_kind = 'create' then
      v_acquisition := jsonb_populate_record(null::public.research_acquisitions, v_values);
      insert into public.research_acquisitions (
        id, study_id, source_kind, evidence, recording_id, pupil_enrichment_id, archive_sha256,
        archive_bytes, found_count, stored_count, already_stored_count, failed_count, outcome,
        reason_code, acquired_by_member_id
      ) values (
        v_id, p_study_id, v_acquisition.source_kind, v_acquisition.evidence, v_acquisition.recording_id,
        v_acquisition.pupil_enrichment_id, v_acquisition.archive_sha256, v_acquisition.archive_bytes,
        v_acquisition.found_count, v_acquisition.stored_count, v_acquisition.already_stored_count,
        v_acquisition.failed_count, v_acquisition.outcome, v_acquisition.reason_code,
        v_acquisition.acquired_by_member_id
      );

    else
      raise exception 'unknown operation' using errcode = '22023';
    end if;

    -- An update or archive that changed no row: either someone else saved the
    -- record first (version conflict), or the record is not in this study.
    if v_kind in ('update', 'archive') and v_count = 0 then
      v_exists := case v_entity
        when 'participant' then exists (
          select 1 from public.participants as x where x.id = v_id and x.study_id = p_study_id)
        when 'session' then exists (
          select 1 from public.sessions as x where x.id = v_id and x.study_id = p_study_id)
        when 'condition' then exists (
          select 1 from public.experimental_conditions as x where x.id = v_id and x.study_id = p_study_id)
        when 'recording' then exists (
          select 1 from public.recordings as x where x.id = v_id and x.study_id = p_study_id)
        when 'questionnaire' then exists (
          select 1 from public.questionnaires as x where x.id = v_id and x.study_id = p_study_id)
        when 'task' then exists (
          select 1 from public.tasks as x where x.id = v_id and x.study_id = p_study_id)
        when 'page_turn_coding' then exists (
          select 1 from public.page_turn_codings as x where x.id = v_id and x.study_id = p_study_id)
        when 'h3_decision' then exists (
          select 1 from public.h3_decisions as x where x.id = v_id and x.study_id = p_study_id)
        when 'stimulus_edition' then exists (
          select 1 from public.stimulus_editions as x where x.id = v_id and x.study_id = p_study_id)
        when 'spread_segment' then exists (
          select 1 from public.spread_segments as x where x.id = v_id and x.study_id = p_study_id)
        when 'analysis_run' then exists (
          select 1 from public.analysis_runs as x where x.id = v_id and x.study_id = p_study_id)
        when 'analysis_label_assignment' then exists (
          select 1 from public.analysis_label_assignments as x where x.id = v_id and x.study_id = p_study_id)
        when 'analysis_reference_confirmation' then exists (
          select 1 from public.analysis_reference_confirmations as x where x.id = v_id and x.study_id = p_study_id)
        when 'analysis_coordinate_verification' then exists (
          select 1 from public.analysis_coordinate_verifications as x where x.id = v_id and x.study_id = p_study_id)
        when 'analysis_section_review' then exists (
          select 1 from public.analysis_section_reviews as x where x.id = v_id and x.study_id = p_study_id)
        when 'analysis_session_choice' then exists (
          select 1 from public.analysis_session_choices as x where x.id = v_id and x.study_id = p_study_id)
        when 'aoi_set' then exists (
          select 1 from public.aoi_sets as x where x.id = v_id and x.study_id = p_study_id)
        when 'research_file' then exists (
          select 1 from public.research_files as x where x.id = v_id and x.study_id = p_study_id)
        when 'research_enrichment' then exists (
          select 1 from public.research_enrichments as x where x.id = v_id and x.study_id = p_study_id)
        when 'research_acquisition' then exists (
          select 1 from public.research_acquisitions as x where x.id = v_id and x.study_id = p_study_id)
        else false
      end;
      if v_exists then
        raise exception 'version conflict: the record was changed by someone else'
          using errcode = 'RLC01', detail = v_entity || ':' || v_id::text;
      end if;
      raise exception 'record not found in this study'
        using errcode = 'RLN01', detail = v_entity || ':' || v_id::text;
    end if;
  end loop;
end;
$$;

comment on function public.save_study_changes(uuid, jsonb) is
  'Applies the rows of one user action in one transaction, under the caller''s own rights (RLS). Create, update and archive only; versioned updates. 0007: recorded_at on create, condition_id on update. 0008: page-turn codings. 0009: classification review of recordings. 0010: page-turn observations (coding version 2) and H3 decisions. 0011: stimulus editions, reference image revisions (create only) and spread segments. 0012: analysis runs, source files and AOI versions (create only), label assignments, reference confirmations, section reviews, session choices and analysis exports (create only, administrators while enabled). 0013: AOI geometry sets of reference images (versioned: draft, reviewed, approved, superseded). 0014: measurement source of analysis runs, coordinate verifications (create and withdraw) and the local AOI provenance of section reviews. 0015: research files (reservation, confirmation and state) and stored enrichment exports. 0016: acquisitions from Pupil Cloud (create only).';

-- CREATE OR REPLACE keeps the existing privileges; they are stated again so
-- that this file is correct on its own.
revoke all on function public.save_study_changes(uuid, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.save_study_changes(uuid, jsonb) to authenticated;

notify pgrst, 'reload schema';

-- ############################################################################
-- ## 0017_observation_exports.sql
-- ############################################################################

-- Reading Lab – migration 0017: observation-level export files.
--
-- Phase 18E adds export files at the level of a single fixation. An export is
-- still recorded in public.analysis_exports before anything is downloaded, by
-- an administrator, while the study's switch is on (0012). Only the list of
-- permitted file names changes:
--   * new approved files: Fixations.csv, AOI_Metrics.csv;
--   * new descriptive files: Recording_Quality.csv, Measurement_Provenance.csv,
--     Fixation_Data_Dictionary.csv;
--   * new files that are not primary research exports: Exploratory_*.csv and
--     Quality_Control_Fixations.csv.
-- One record never holds both a primary research file and an exploratory or
-- quality-control file, so that the two can not be confused later.
--
-- Every existing row satisfies the new constraint (it accepts everything that
-- 0012 accepted), so no preflight query is needed. No row, privilege, policy or
-- switch is changed.


alter table public.analysis_exports drop constraint analysis_exports_files_valid;

alter table public.analysis_exports add constraint analysis_exports_files_valid check (
  cardinality(file_names) between 1 and 14
  and cardinality(file_sha256s) = cardinality(file_names)
  and cardinality(file_row_counts) = cardinality(file_names)
  and array_position(file_names, null) is null
  and array_position(file_row_counts, null) is null
  and file_names <@ array[
    'H1_Paired_T_Test.csv', 'H2_Multiple_Regression.csv', 'H3_Binomial_Test.csv',
    'Daniel_Test_Master.csv', 'Exclusions.csv', 'Data_Dictionary.csv',
    'Recording_Metrics.csv', 'Spread_Metrics.csv', 'Analysis_Manifest.json',
    'Fixations.csv', 'AOI_Metrics.csv', 'Recording_Quality.csv',
    'Measurement_Provenance.csv', 'Fixation_Data_Dictionary.csv',
    'Exploratory_Fixations.csv', 'Exploratory_AOI_Metrics.csv',
    'Exploratory_Raw_Fixations.csv', 'Quality_Control_Fixations.csv'
  ]::text[]
  and not (
    file_names && array[
      'H1_Paired_T_Test.csv', 'H2_Multiple_Regression.csv', 'H3_Binomial_Test.csv',
      'Daniel_Test_Master.csv', 'Exclusions.csv', 'Data_Dictionary.csv',
      'Recording_Metrics.csv', 'Spread_Metrics.csv', 'Fixations.csv', 'AOI_Metrics.csv'
    ]::text[]
    and file_names && array[
      'Exploratory_Fixations.csv', 'Exploratory_AOI_Metrics.csv',
      'Exploratory_Raw_Fixations.csv', 'Quality_Control_Fixations.csv'
    ]::text[]
  )
  and array_to_string(file_sha256s, ',') ~ '^[0-9a-f]{64}(,[0-9a-f]{64})*$'
  and 0 <= all (file_row_counts)
);

comment on column public.analysis_exports.file_names is
  'Files of the export. Names beginning with Exploratory or Quality_Control are not primary research exports and are never recorded together with one.';

-- ############################################################################
-- ## 0018_scene_video_copies.sql
-- ############################################################################

-- =============================================================================
-- Reading Lab – migration 0018: private copies of scene videos (Phase 18F)
-- =============================================================================
-- Requires migrations 0001–0017. Creates one PRIVATE storage bucket with its
-- policies, one table (scene_videos), one switch on studies (off), and redefines
-- private.guard_study and the transactional save function. No existing record is
-- changed, so no preflight query is needed.
--
-- Why (Phase 18F, docs/scene-video-storage.md)
--   The team wants to watch recordings in the application without downloading them
--   to a computer. Pupil Cloud documents no secure way to play a video remotely, so
--   the Edge Function pupil-copy-scene-video copies the scene video of ONE recording
--   into this bucket. Pupil Cloud is only read; nothing here changes or deletes
--   anything in it.
--
--   studies.video_storage_enabled   off by default, changed by hand in the SQL
--       Editor only, refused through the API. While it is off nothing can be copied
--       AND nothing that was copied can be watched.
--   scene_videos   one row per copy. The path is <study id>/<row id>, set by the
--       database. No file name, participant code, address or content.
--
-- Life of a copy: reserved -> stored | failed; stored <-> missing, as in 0015.
--   One active copy per recording. Size and CRC-32 are stated when it is confirmed;
--   the database compares the size with the stored object.
--
-- Access: administrators and researchers. Viewers see neither the videos nor their
-- registry. Nobody updates or deletes an object through the API; an authorised
-- deletion is a manual procedure.
--
-- Errors: as 0015. RLV01 when the child has withdrawn from the study.
-- =============================================================================


alter table public.studies
  add column video_storage_enabled boolean not null default false;

comment on column public.studies.video_storage_enabled is
  'Scene videos may be copied into the private bucket and watched. Changed by hand in the SQL Editor only.';

-- As in 0015, with the video switch.
create or replace function private.guard_study()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_user in ('authenticated', 'anon')
     and new.data_origin is distinct from old.data_origin then
    raise exception 'the data classification of a study cannot be changed through the API'
      using errcode = '42501';
  end if;
  if current_user in ('authenticated', 'anon')
     and new.analysis_exports_enabled is distinct from old.analysis_exports_enabled then
    raise exception 'the analysis export switch of a study cannot be changed through the API'
      using errcode = '42501';
  end if;
  if current_user in ('authenticated', 'anon')
     and (new.stimulus_storage_enabled, new.enrichment_storage_enabled, new.eye_tracking_storage_enabled,
          new.video_storage_enabled)
       is distinct from
       (old.stimulus_storage_enabled, old.enrichment_storage_enabled, old.eye_tracking_storage_enabled,
        old.video_storage_enabled) then
    raise exception 'the storage switches of a study cannot be changed through the API'
      using errcode = '42501';
  end if;
  return new;
end;
$$;

revoke all on function private.guard_study() from public, anon, authenticated;

-- ---------------------------------------------------------------- bucket

-- Private. 2,000,000,000 bytes; the limit of the project applies as well (50 MB on
-- a Supabase Free project, which is too small for most videos).
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
  ('study-recordings', 'study-recordings', false, 2000000000, array['video/mp4'])
on conflict (id) do update set
  public = false,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

-- ---------------------------------------------------------------- copies

create table public.scene_videos (
  id uuid primary key default gen_random_uuid(),
  study_id uuid not null references public.studies (id),
  recording_id uuid not null,
  -- Set by the guard, never by the request.
  object_path text not null,
  byte_size bigint,
  -- CRC-32 of the copied bytes, equal to the value the export states for the video.
  crc32 text,
  upload_status text not null default 'reserved',
  copied_by_member_id uuid not null,
  reserved_at timestamptz not null default now(),
  stored_at timestamptz,
  archived_at timestamptz,
  archived_by uuid references public.profiles (id),
  created_at timestamptz not null default now(),
  created_by uuid references public.profiles (id),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles (id),
  version integer not null default 1,
  constraint scene_videos_study_id_id_key unique (study_id, id),
  constraint scene_videos_object_unique unique (object_path),
  constraint scene_videos_recording_fkey
    foreign key (study_id, recording_id)
    references public.recordings (study_id, id),
  constraint scene_videos_copied_by_fkey
    foreign key (study_id, copied_by_member_id)
    references public.study_members (study_id, id),
  constraint scene_videos_path_valid check (object_path = study_id::text || '/' || id::text),
  constraint scene_videos_size_valid check (byte_size is null or byte_size between 1 and 2000000000),
  constraint scene_videos_crc32_valid check (crc32 is null or crc32 ~ '^[0-9a-f]{8}$'),
  constraint scene_videos_status_valid
    check (upload_status in ('reserved', 'stored', 'failed', 'missing')),
  constraint scene_videos_stored_consistent check (
    case
      when upload_status in ('stored', 'missing') then num_nonnulls(byte_size, crc32, stored_at) = 3
      else num_nonnulls(byte_size, crc32, stored_at) = 0
    end
  ),
  constraint scene_videos_version_positive check (version >= 1)
);

comment on table public.scene_videos is
  'Registry of private copies of scene videos: recording, private location, size, CRC-32 and state. No file name, participant code, address or content. Never deleted: archived, or marked missing.';

create unique index scene_videos_one_active
  on public.scene_videos (study_id, recording_id)
  where upload_status in ('reserved', 'stored') and archived_at is null;
create index scene_videos_recording_idx on public.scene_videos (study_id, recording_id);
create index scene_videos_copied_by_idx on public.scene_videos (study_id, copied_by_member_id);

-- ---------------------------------------------------------------- helpers

create function private.video_storage_enabled(p_study_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((
    select s.video_storage_enabled
    from public.studies as s
    where s.id = p_study_id and s.id = any (private.readable_study_ids())
  ), false);
$$;

create function private.can_upload_scene_video(p_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.scene_videos as v
    where v.object_path = p_name
      and v.upload_status = 'reserved'
      and v.archived_at is null
      and v.study_id = any (private.writable_study_ids())
      and private.video_storage_enabled(v.study_id)
  );
$$;

create function private.can_read_scene_video(p_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.scene_videos as v
    where v.object_path = p_name
      and v.upload_status = 'stored'
      and v.archived_at is null
      and v.study_id = any (private.research_reader_study_ids())
      and private.video_storage_enabled(v.study_id)
  );
$$;

-- The size of the stored object of a copy, null when there is none.
create function private.scene_video_size(p_video_id uuid)
returns bigint
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((o.metadata ->> 'size')::bigint, -1)
  from public.scene_videos as v
  join storage.objects as o on o.bucket_id = 'study-recordings' and o.name = v.object_path
  where v.id = p_video_id
    and (auth.uid() is null or v.study_id = any (private.research_reader_study_ids()));
$$;

-- ---------------------------------------------------------------- guard

create function private.guard_scene_video()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_is_api_request boolean := current_user in ('authenticated', 'anon');
  v_size bigint;
begin
  if tg_op = 'INSERT' then
    -- A copy starts as a reservation; everything but the recording comes from here.
    new.object_path := new.study_id::text || '/' || new.id::text;
    new.upload_status := 'reserved';
    new.byte_size := null;
    new.crc32 := null;
    new.reserved_at := now();
    new.stored_at := null;
    if v_is_api_request then
      -- The member is the signed-in one, whatever the request says.
      select m.id into new.copied_by_member_id
      from public.study_members as m
      where m.study_id = new.study_id and m.user_id = (select auth.uid()) and m.status = 'active';
      if new.copied_by_member_id is null then
        raise exception 'a copy is recorded by the signed-in member' using errcode = '42501';
      end if;
      if not private.video_storage_enabled(new.study_id) then
        raise exception 'storage of scene videos is not enabled in the study' using errcode = '42501';
      end if;
    end if;
    if exists (
      select 1 from public.recordings as r
      join public.sessions as s on s.study_id = r.study_id and s.id = r.session_id
      join public.participants as p on p.study_id = s.study_id and p.id = s.participant_id
      where r.study_id = new.study_id and r.id = new.recording_id and p.status = 'withdrawn'
    ) then
      raise exception 'the child has withdrawn from the study' using errcode = 'RLV01';
    end if;
  elsif new.upload_status is distinct from old.upload_status then
    if not (
      (old.upload_status = 'reserved' and new.upload_status in ('stored', 'failed'))
      or (old.upload_status = 'stored' and new.upload_status = 'missing')
      or (old.upload_status = 'missing' and new.upload_status = 'stored')
    ) then
      raise exception 'this change of the upload status is not possible' using errcode = '23514';
    end if;
    if old.upload_status <> 'reserved'
       and (new.byte_size, new.crc32) is distinct from (old.byte_size, old.crc32) then
      raise exception 'the content of a stored copy does not change' using errcode = '42501';
    end if;
    v_size := private.scene_video_size(new.id);
    if new.upload_status = 'stored' then
      if v_size is null then
        raise exception 'the object is not in the bucket' using errcode = 'RLF01';
      end if;
      if v_size is distinct from new.byte_size then
        raise exception 'the size of the object differs from the registry' using errcode = 'RLF02';
      end if;
    elsif new.upload_status = 'missing' and v_size is not null then
      raise exception 'the object is still in the bucket' using errcode = '23514';
    end if;
    new.stored_at := case when new.upload_status = 'stored' and old.stored_at is null then now() else old.stored_at end;
  elsif (new.byte_size, new.crc32) is distinct from (old.byte_size, old.crc32) then
    raise exception 'the content of a stored copy does not change' using errcode = '42501';
  else
    new.stored_at := old.stored_at;
  end if;
  return new;
end;
$$;

create trigger scene_videos_10_protect before update on public.scene_videos
  for each row execute function private.protect_columns(
    'id', 'study_id', 'recording_id', 'object_path', 'copied_by_member_id', 'reserved_at');
create trigger scene_videos_20_guard before insert or update on public.scene_videos
  for each row execute function private.guard_scene_video();
create trigger scene_videos_30_guard_archive before insert or update on public.scene_videos
  for each row execute function private.guard_archive();
create trigger scene_videos_90_stamp before insert or update on public.scene_videos
  for each row execute function private.stamp_row();
create trigger scene_videos_audit after insert or update or delete on public.scene_videos
  for each row execute function private.write_audit();

-- ---------------------------------------------------------------- policies and privileges

alter table public.scene_videos enable row level security;

create policy scene_videos_select_reader on public.scene_videos
  for select to authenticated
  using (study_id = any ((select private.research_reader_study_ids())::uuid[]));
create policy scene_videos_insert_writer on public.scene_videos
  for insert to authenticated
  with check (study_id = any ((select private.writable_study_ids())::uuid[]));
create policy scene_videos_update_writer on public.scene_videos
  for update to authenticated
  using (study_id = any ((select private.writable_study_ids())::uuid[]))
  with check (study_id = any ((select private.writable_study_ids())::uuid[]));

-- No update and no delete policy: an object is written once.
create policy reading_lab_scene_videos_select on storage.objects
  for select to authenticated
  using (bucket_id = 'study-recordings' and private.can_read_scene_video(name));
create policy reading_lab_scene_videos_insert on storage.objects
  for insert to authenticated
  with check (bucket_id = 'study-recordings' and private.can_upload_scene_video(name));

revoke all on table public.scene_videos from public, anon, authenticated, service_role;
grant select, insert, update on table public.scene_videos to authenticated;
grant select, insert, update on table public.scene_videos to service_role;

revoke all on function private.guard_scene_video() from public, anon, authenticated;
revoke all on function private.video_storage_enabled(uuid) from public, anon, authenticated;
revoke all on function private.can_upload_scene_video(text) from public, anon, authenticated;
revoke all on function private.can_read_scene_video(text) from public, anon, authenticated;
revoke all on function private.scene_video_size(uuid) from public, anon, authenticated;
grant execute on function private.video_storage_enabled(uuid) to authenticated;
grant execute on function private.can_upload_scene_video(text) to authenticated;
grant execute on function private.can_read_scene_video(text) to authenticated;
grant execute on function private.scene_video_size(uuid) to authenticated;

-- ---------------------------------------------------------------- save function

-- As in 0016, with the scene videos.
create or replace function public.save_study_changes(p_study_id uuid, p_operations jsonb)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  c_max_operations constant integer := 2000;
  v_op jsonb;
  v_entity text;
  v_kind text;
  v_id uuid;
  v_version integer;
  v_values jsonb;
  v_count integer;
  v_exists boolean;
  v_created_sessions uuid[] := '{}';
  v_participant public.participants;
  v_session public.sessions;
  v_condition public.experimental_conditions;
  v_recording public.recordings;
  v_questionnaire public.questionnaires;
  v_task public.tasks;
  v_coding public.page_turn_codings;
  v_decision public.h3_decisions;
  v_edition public.stimulus_editions;
  v_image public.reference_images;
  v_segment public.spread_segments;
  v_run public.analysis_runs;
  v_source public.analysis_source_files;
  v_aoi public.analysis_aoi_versions;
  v_label public.analysis_label_assignments;
  v_confirmation public.analysis_reference_confirmations;
  v_review public.analysis_section_reviews;
  v_choice public.analysis_session_choices;
  v_export public.analysis_exports;
  v_aoi_set public.aoi_sets;
  v_verification public.analysis_coordinate_verifications;
  v_file public.research_files;
  v_enrichment public.research_enrichments;
  v_acquisition public.research_acquisitions;
  v_video public.scene_videos;
begin
  if p_study_id is null or p_operations is null or jsonb_typeof(p_operations) <> 'array' then
    raise exception 'malformed change set' using errcode = '22023';
  end if;
  if jsonb_array_length(p_operations) = 0 or jsonb_array_length(p_operations) > c_max_operations then
    raise exception 'a change set holds between 1 and % operations', c_max_operations
      using errcode = '22023';
  end if;

  -- The role comes from the membership in the database, never from the request.
  if not (p_study_id = any ((select private.writable_study_ids())::uuid[])) then
    raise exception 'no write access to this study' using errcode = '42501';
  end if;

  for v_op in select o.value from jsonb_array_elements(p_operations) as o loop
    if jsonb_typeof(v_op) <> 'object' then
      raise exception 'malformed operation' using errcode = '22023';
    end if;
    v_entity := v_op ->> 'entity';
    v_kind := v_op ->> 'kind';
    v_id := (v_op ->> 'id')::uuid;
    v_version := (v_op ->> 'version')::integer;
    v_values := coalesce(v_op -> 'values', '{}'::jsonb);
    if jsonb_typeof(v_values) <> 'object' then
      raise exception 'malformed operation values' using errcode = '22023';
    end if;
    if v_kind in ('update', 'archive') and (v_id is null or v_version is null) then
      raise exception 'an update names the record and the version it was based on'
        using errcode = '22023';
    end if;
    if v_kind = 'create' and v_id is null then
      raise exception 'a new record needs an identifier' using errcode = '22023';
    end if;

    v_count := null;

    -- ---------------------------------------------------------------- participants
    if v_entity = 'participant' and v_kind = 'create' then
      v_participant := jsonb_populate_record(null::public.participants, v_values);
      insert into public.participants (
        id, study_id, role, participant_code, dyad_code, family_code, sex,
        language_exposure, status, registered_on
      ) values (
        v_id, p_study_id, v_participant.role, v_participant.participant_code,
        v_participant.dyad_code, v_participant.family_code, v_participant.sex,
        v_participant.language_exposure, v_participant.status, v_participant.registered_on
      );

    elsif v_entity = 'participant' and v_kind = 'update' then
      v_participant := jsonb_populate_record(null::public.participants, v_values);
      if jsonb_typeof(v_values -> 'archived') is distinct from 'boolean' then
        raise exception 'a participant update states whether the record is archived'
          using errcode = '22023';
      end if;
      update public.participants as p set
        participant_code = v_participant.participant_code,
        family_code = v_participant.family_code,
        sex = v_participant.sex,
        language_exposure = v_participant.language_exposure,
        status = v_participant.status,
        registered_on = v_participant.registered_on,
        -- The archive guard sets the time and actor and requires an administrator
        -- when the archive state changes.
        archived_at = case
          when (v_values ->> 'archived')::boolean then coalesce(p.archived_at, now())
          else null
        end
      where p.id = v_id and p.study_id = p_study_id and p.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- sessions
    elsif v_entity = 'session' and v_kind = 'create' then
      v_session := jsonb_populate_record(null::public.sessions, v_values);
      -- The three expected condition rows are created by the trigger of 0001.
      insert into public.sessions (
        id, study_id, participant_id, sequence_number, status, experiment_date, age_months,
        researcher_member_id, protocol_version, assigned_order, participation,
        completion_reason, interruption_reasons
      ) values (
        v_id, p_study_id, v_session.participant_id, v_session.sequence_number, v_session.status,
        v_session.experiment_date, v_session.age_months, v_session.researcher_member_id,
        v_session.protocol_version, v_session.assigned_order, v_session.participation,
        v_session.completion_reason, v_session.interruption_reasons
      );
      v_created_sessions := v_created_sessions || v_id;

    elsif v_entity = 'session' and v_kind = 'update' then
      v_session := jsonb_populate_record(null::public.sessions, v_values);
      update public.sessions as s set
        status = v_session.status,
        experiment_date = v_session.experiment_date,
        age_months = v_session.age_months,
        researcher_member_id = v_session.researcher_member_id,
        protocol_version = v_session.protocol_version,
        assigned_order = v_session.assigned_order,
        participation = v_session.participation,
        completion_reason = v_session.completion_reason,
        interruption_reasons = v_session.interruption_reasons
      where s.id = v_id and s.study_id = p_study_id and s.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- conditions
    elsif v_entity = 'condition' and v_kind = 'update' then
      v_condition := jsonb_populate_record(null::public.experimental_conditions, v_values);
      update public.experimental_conditions as c set
        story_id = v_condition.story_id,
        printed_language = v_condition.printed_language,
        presentation_order = v_condition.presentation_order,
        participation = v_condition.participation,
        spreads_presented = v_condition.spreads_presented,
        interruption_reason = v_condition.interruption_reason
      where c.id = v_id and c.study_id = p_study_id and c.version = v_version;
      get diagnostics v_count = row_count;

    elsif v_entity = 'condition' and v_kind = 'initialize' then
      -- The observed values of a condition of a session created earlier in this
      -- same change set. The row was created by the database a moment ago, so it
      -- is identified by session and type instead of by a version.
      v_condition := jsonb_populate_record(null::public.experimental_conditions, v_values);
      if v_condition.session_id is null or not (v_condition.session_id = any (v_created_sessions)) then
        raise exception 'conditions can be initialised only for a session created in the same change set'
          using errcode = '22023';
      end if;
      update public.experimental_conditions as c set
        story_id = v_condition.story_id,
        printed_language = v_condition.printed_language,
        presentation_order = v_condition.presentation_order,
        participation = v_condition.participation,
        spreads_presented = v_condition.spreads_presented,
        interruption_reason = v_condition.interruption_reason
      where c.study_id = p_study_id
        and c.session_id = v_condition.session_id
        and c.condition_type = v_condition.condition_type;
      get diagnostics v_count = row_count;
      if v_count <> 1 then
        raise exception 'unknown condition type' using errcode = '22023';
      end if;

    -- ---------------------------------------------------------------- recordings
    elsif v_entity = 'recording' and v_kind = 'create' then
      v_recording := jsonb_populate_record(null::public.recordings, v_values);
      -- 0009: a create without a classification (for example from the Edge
      -- Function pupil-sync-recordings of Phase 10A) is "pending".
      insert into public.recordings (
        id, study_id, session_id, condition_id, pupil_cloud_recording_id, recorded_at,
        duration_seconds, availability, quality_review, mapping_status, aoi_status,
        quality_flags, classification_status, observed_story_id, observed_printed_language
      ) values (
        v_id, p_study_id, v_recording.session_id, v_recording.condition_id,
        v_recording.pupil_cloud_recording_id, v_recording.recorded_at,
        v_recording.duration_seconds, v_recording.availability, v_recording.quality_review,
        v_recording.mapping_status, v_recording.aoi_status, v_recording.quality_flags,
        coalesce(v_recording.classification_status, 'pending'),
        v_recording.observed_story_id, v_recording.observed_printed_language
      );

    elsif v_entity = 'recording' and v_kind = 'update' then
      v_recording := jsonb_populate_record(null::public.recordings, v_values);
      -- 0007: an update states the condition explicitly (NULL = not classified),
      -- so that a payload without the key cannot clear a classification.
      if not (v_values ? 'condition_id') then
        raise exception 'a recording update states its condition' using errcode = '22023';
      end if;
      -- The session and the start time stay as created; the composite foreign
      -- key keeps the condition in the session of the recording.
      update public.recordings as r set
        condition_id = v_recording.condition_id,
        pupil_cloud_recording_id = v_recording.pupil_cloud_recording_id,
        duration_seconds = v_recording.duration_seconds,
        availability = v_recording.availability,
        quality_review = v_recording.quality_review,
        mapping_status = v_recording.mapping_status,
        aoi_status = v_recording.aoi_status,
        quality_flags = v_recording.quality_flags,
        -- 0009: the classification review is written only when the update states
        -- it, all three columns together; an update without it (an earlier
        -- build) keeps them as they are. The check constraint
        -- recordings_classification_consistent keeps them consistent with the
        -- condition.
        classification_status = case when v_values ? 'classification_status'
          then v_recording.classification_status else r.classification_status end,
        observed_story_id = case when v_values ? 'classification_status'
          then v_recording.observed_story_id else r.observed_story_id end,
        observed_printed_language = case when v_values ? 'classification_status'
          then v_recording.observed_printed_language else r.observed_printed_language end
      where r.id = v_id and r.study_id = p_study_id and r.version = v_version;
      get diagnostics v_count = row_count;

    elsif v_entity = 'recording' and v_kind = 'archive' then
      -- Removing a recording reference keeps the row: it is archived, which only
      -- an administrator may do (archive guard).
      update public.recordings as r set archived_at = now()
      where r.id = v_id and r.study_id = p_study_id and r.version = v_version
        and r.archived_at is null;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- questionnaires
    elsif v_entity = 'questionnaire' and v_kind = 'create' then
      v_questionnaire := jsonb_populate_record(null::public.questionnaires, v_values);
      insert into public.questionnaires (
        id, study_id, participant_id, session_id, questionnaire_type, questionnaire_version,
        status, completed_on, vocabulary_score, grammatical_complexity_score, language_use_score
      ) values (
        v_id, p_study_id, v_questionnaire.participant_id, v_questionnaire.session_id,
        v_questionnaire.questionnaire_type, v_questionnaire.questionnaire_version,
        v_questionnaire.status, v_questionnaire.completed_on, v_questionnaire.vocabulary_score,
        v_questionnaire.grammatical_complexity_score, v_questionnaire.language_use_score
      );

    elsif v_entity = 'questionnaire' and v_kind = 'update' then
      v_questionnaire := jsonb_populate_record(null::public.questionnaires, v_values);
      update public.questionnaires as q set
        questionnaire_version = v_questionnaire.questionnaire_version,
        status = v_questionnaire.status,
        completed_on = v_questionnaire.completed_on,
        vocabulary_score = v_questionnaire.vocabulary_score,
        grammatical_complexity_score = v_questionnaire.grammatical_complexity_score,
        language_use_score = v_questionnaire.language_use_score
      where q.id = v_id and q.study_id = p_study_id and q.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- tasks
    elsif v_entity = 'task' and v_kind = 'create' then
      v_task := jsonb_populate_record(null::public.tasks, v_values);
      insert into public.tasks (
        id, study_id, title, category, status, due_on, assignee_member_id, participant_id,
        recording_id
      ) values (
        v_id, p_study_id, v_task.title, v_task.category, v_task.status, v_task.due_on,
        v_task.assignee_member_id, v_task.participant_id, v_task.recording_id
      );

    elsif v_entity = 'task' and v_kind = 'update' then
      v_task := jsonb_populate_record(null::public.tasks, v_values);
      update public.tasks as t set
        title = v_task.title,
        category = v_task.category,
        status = v_task.status,
        due_on = v_task.due_on,
        assignee_member_id = v_task.assignee_member_id,
        participant_id = v_task.participant_id,
        recording_id = v_task.recording_id
      where t.id = v_id and t.study_id = p_study_id and t.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- page-turn codings (0008)
    elsif v_entity = 'page_turn_coding' and v_kind = 'create' then
      v_coding := jsonb_populate_record(null::public.page_turn_codings, v_values);
      -- 0010: start_captured and assistance (coding version 2). reviewed_at is
      -- set by the review guard, never by the request.
      insert into public.page_turn_codings (
        id, study_id, condition_id, recording_id, direction, presented_open_at_middle,
        first_turn_time_ms, coder_member_id, coding_version, coded_on, start_captured,
        assistance
      ) values (
        v_id, p_study_id, v_coding.condition_id, v_coding.recording_id, v_coding.direction,
        v_coding.presented_open_at_middle, v_coding.first_turn_time_ms, v_coding.coder_member_id,
        v_coding.coding_version, v_coding.coded_on, v_coding.start_captured, v_coding.assistance
      );

    elsif v_entity = 'page_turn_coding' and v_kind = 'update' then
      v_coding := jsonb_populate_record(null::public.page_turn_codings, v_values);
      if jsonb_typeof(v_values -> 'archived') is distinct from 'boolean' then
        raise exception 'a page-turn coding update states whether the record is archived'
          using errcode = '22023';
      end if;
      -- The condition and the coding version stay as created (protect trigger).
      update public.page_turn_codings as k set
        recording_id = v_coding.recording_id,
        direction = v_coding.direction,
        presented_open_at_middle = v_coding.presented_open_at_middle,
        first_turn_time_ms = v_coding.first_turn_time_ms,
        coder_member_id = v_coding.coder_member_id,
        coded_on = v_coding.coded_on,
        -- 0010: written only when the update states them (an earlier build keeps
        -- them); the check constraint requires them from coding version 2.
        start_captured = case when v_values ? 'start_captured'
          then v_coding.start_captured else k.start_captured end,
        assistance = case when v_values ? 'assistance'
          then v_coding.assistance else k.assistance end,
        -- The archive guard sets the time and actor and requires an administrator
        -- when the archive state changes.
        archived_at = case
          when (v_values ->> 'archived')::boolean then coalesce(k.archived_at, now())
          else null
        end
      where k.id = v_id and k.study_id = p_study_id and k.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- H3 decisions (0010)
    elsif v_entity = 'h3_decision' and v_kind = 'create' then
      v_decision := jsonb_populate_record(null::public.h3_decisions, v_values);
      -- decided_at is set by the guard; decided_by_member_id must be the caller.
      insert into public.h3_decisions (
        id, study_id, participant_id, outcome, coding_id, reason, decided_by_member_id
      ) values (
        v_id, p_study_id, v_decision.participant_id, v_decision.outcome, v_decision.coding_id,
        v_decision.reason, v_decision.decided_by_member_id
      );

    elsif v_entity = 'h3_decision' and v_kind = 'update' then
      v_decision := jsonb_populate_record(null::public.h3_decisions, v_values);
      if jsonb_typeof(v_values -> 'archived') is distinct from 'boolean' then
        raise exception 'an H3 decision update states whether the record is archived'
          using errcode = '22023';
      end if;
      -- The child stays as created (protect trigger). A correction is a new
      -- decision of the caller, at the time of the save.
      update public.h3_decisions as d set
        outcome = v_decision.outcome,
        coding_id = v_decision.coding_id,
        reason = v_decision.reason,
        decided_by_member_id = v_decision.decided_by_member_id,
        archived_at = case
          when (v_values ->> 'archived')::boolean then coalesce(d.archived_at, now())
          else null
        end
      where d.id = v_id and d.study_id = p_study_id and d.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- stimulus editions (0011)
    elsif v_entity = 'stimulus_edition' and v_kind = 'create' then
      v_edition := jsonb_populate_record(null::public.stimulus_editions, v_values);
      insert into public.stimulus_editions (
        id, study_id, story_id, printed_language, edition_code
      ) values (
        v_id, p_study_id, v_edition.story_id, v_edition.printed_language, v_edition.edition_code
      );

    elsif v_entity = 'stimulus_edition' and v_kind = 'update' then
      if jsonb_typeof(v_values -> 'archived') is distinct from 'boolean' then
        raise exception 'an edition update states whether the record is archived'
          using errcode = '22023';
      end if;
      -- The story, language and code stay as created (protect trigger); only the
      -- archive state changes, which the archive guard allows administrators only.
      update public.stimulus_editions as e set
        archived_at = case
          when (v_values ->> 'archived')::boolean then coalesce(e.archived_at, now())
          else null
        end
      where e.id = v_id and e.study_id = p_study_id and e.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- reference images (0011)
    elsif v_entity = 'reference_image' and v_kind = 'create' then
      -- A revision is created only; there is no update branch. Metadata and the
      -- SHA-256 only: no image, file name or path is ever sent.
      v_image := jsonb_populate_record(null::public.reference_images, v_values);
      insert into public.reference_images (
        id, study_id, edition_id, sequence_position, image_kind, revision, content_sha256,
        width_px, height_px, byte_size, page_label
      ) values (
        v_id, p_study_id, v_image.edition_id, v_image.sequence_position, v_image.image_kind,
        v_image.revision, v_image.content_sha256, v_image.width_px, v_image.height_px,
        v_image.byte_size, v_image.page_label
      );

    -- ---------------------------------------------------------------- spread segments (0011)
    elsif v_entity = 'spread_segment' and v_kind = 'create' then
      v_segment := jsonb_populate_record(null::public.spread_segments, v_values);
      -- reviewed_at is set by the guard; reviewer_member_id must be the caller.
      -- The timebase is fixed (scene_video_ms) and not taken from the request.
      insert into public.spread_segments (
        id, study_id, recording_id, reference_image_id, start_ms, end_ms, reviewer_member_id
      ) values (
        v_id, p_study_id, v_segment.recording_id, v_segment.reference_image_id,
        v_segment.start_ms, v_segment.end_ms, v_segment.reviewer_member_id
      );

    elsif v_entity = 'spread_segment' and v_kind = 'update' then
      v_segment := jsonb_populate_record(null::public.spread_segments, v_values);
      if jsonb_typeof(v_values -> 'archived') is distinct from 'boolean' then
        raise exception 'a segment update states whether the record is archived'
          using errcode = '22023';
      end if;
      -- The recording stays as created (protect trigger). A correction is a
      -- review of the caller, at the time of the save.
      update public.spread_segments as g set
        reference_image_id = v_segment.reference_image_id,
        start_ms = v_segment.start_ms,
        end_ms = v_segment.end_ms,
        reviewer_member_id = v_segment.reviewer_member_id,
        archived_at = case
          when (v_values ->> 'archived')::boolean then coalesce(g.archived_at, now())
          else null
        end
      where g.id = v_id and g.study_id = p_study_id and g.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- analysis runs (0012)
    elsif v_entity = 'analysis_run' and v_kind = 'create' then
      v_run := jsonb_populate_record(null::public.analysis_runs, v_values);
      -- decided_at is set by the guard; decided_by_member_id must be the caller.
      insert into public.analysis_runs (
        id, study_id, code, duration_unit, start_unit, metrics_unit, fixation_columns,
        metrics_columns, cdi_scoring_verified, measurement_source, decided_by_member_id
      ) values (
        v_id, p_study_id, v_run.code, v_run.duration_unit, v_run.start_unit, v_run.metrics_unit,
        coalesce(v_run.fixation_columns, '{}'::jsonb), coalesce(v_run.metrics_columns, '{}'::jsonb),
        coalesce(v_run.cdi_scoring_verified, false), v_run.measurement_source, v_run.decided_by_member_id
      );

    elsif v_entity = 'analysis_run' and v_kind = 'update' then
      v_run := jsonb_populate_record(null::public.analysis_runs, v_values);
      if jsonb_typeof(v_values -> 'archived') is distinct from 'boolean' then
        raise exception 'an analysis run update states whether the record is archived'
          using errcode = '22023';
      end if;
      -- The code and the measurement source stay as created (protect trigger).
      -- The archive guard requires an
      -- administrator when the archive state changes.
      update public.analysis_runs as a set
        duration_unit = v_run.duration_unit,
        start_unit = v_run.start_unit,
        metrics_unit = v_run.metrics_unit,
        fixation_columns = coalesce(v_run.fixation_columns, '{}'::jsonb),
        metrics_columns = coalesce(v_run.metrics_columns, '{}'::jsonb),
        cdi_scoring_verified = coalesce(v_run.cdi_scoring_verified, false),
        decided_by_member_id = v_run.decided_by_member_id,
        archived_at = case
          when (v_values ->> 'archived')::boolean then coalesce(a.archived_at, now())
          else null
        end
      where a.id = v_id and a.study_id = p_study_id and a.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- analysis source files (0012)
    elsif v_entity = 'analysis_source_file' and v_kind = 'create' then
      -- Created only: a recorded file never changes. Hash, kind, size and rows only.
      v_source := jsonb_populate_record(null::public.analysis_source_files, v_values);
      insert into public.analysis_source_files (
        id, study_id, run_id, sha256, file_kind, byte_size, row_count, group_sha256,
        decided_by_member_id
      ) values (
        v_id, p_study_id, v_source.run_id, v_source.sha256, v_source.file_kind, v_source.byte_size,
        v_source.row_count, v_source.group_sha256, v_source.decided_by_member_id
      );

    -- ---------------------------------------------------------------- AOI versions (0012)
    elsif v_entity = 'analysis_aoi_version' and v_kind = 'create' then
      -- Created only: a changed AOI definition is a new version.
      v_aoi := jsonb_populate_record(null::public.analysis_aoi_versions, v_values);
      insert into public.analysis_aoi_versions (
        id, study_id, reference_image_id, code, decided_by_member_id
      ) values (
        v_id, p_study_id, v_aoi.reference_image_id, v_aoi.code, v_aoi.decided_by_member_id
      );

    -- ---------------------------------------------------------------- label assignments (0012)
    elsif v_entity = 'analysis_label_assignment' and v_kind = 'create' then
      v_label := jsonb_populate_record(null::public.analysis_label_assignments, v_values);
      insert into public.analysis_label_assignments (
        id, study_id, run_id, label_kind, label_sha256, assignment, decided_by_member_id
      ) values (
        v_id, p_study_id, v_label.run_id, v_label.label_kind, v_label.label_sha256,
        v_label.assignment, v_label.decided_by_member_id
      );

    elsif v_entity = 'analysis_label_assignment' and v_kind = 'update' then
      v_label := jsonb_populate_record(null::public.analysis_label_assignments, v_values);
      -- The run, kind and label stay as created (protect trigger).
      update public.analysis_label_assignments as l set
        assignment = v_label.assignment,
        decided_by_member_id = v_label.decided_by_member_id
      where l.id = v_id and l.study_id = p_study_id and l.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- reference confirmations (0012)
    elsif v_entity = 'analysis_reference_confirmation' and v_kind = 'create' then
      v_confirmation := jsonb_populate_record(null::public.analysis_reference_confirmations, v_values);
      insert into public.analysis_reference_confirmations (
        id, study_id, run_id, group_sha256, reference_image_id, basis, export_image_sha256,
        decided_by_member_id
      ) values (
        v_id, p_study_id, v_confirmation.run_id, v_confirmation.group_sha256,
        v_confirmation.reference_image_id, v_confirmation.basis, v_confirmation.export_image_sha256,
        v_confirmation.decided_by_member_id
      );

    elsif v_entity = 'analysis_reference_confirmation' and v_kind = 'update' then
      v_confirmation := jsonb_populate_record(null::public.analysis_reference_confirmations, v_values);
      -- The run and the folder stay as created (protect trigger).
      update public.analysis_reference_confirmations as f set
        reference_image_id = v_confirmation.reference_image_id,
        basis = v_confirmation.basis,
        export_image_sha256 = v_confirmation.export_image_sha256,
        decided_by_member_id = v_confirmation.decided_by_member_id
      where f.id = v_id and f.study_id = p_study_id and f.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- coordinate verifications (0014)
    elsif v_entity = 'analysis_coordinate_verification' and v_kind = 'create' then
      v_verification := jsonb_populate_record(null::public.analysis_coordinate_verifications, v_values);
      insert into public.analysis_coordinate_verifications (
        id, study_id, run_id, group_sha256, reference_image_id, library_image_sha256,
        export_image_sha256, image_width_px, image_height_px, dimension_basis, source_format,
        coordinate_convention, check_codes, known_points, decided_by_member_id
      ) values (
        v_id, p_study_id, v_verification.run_id, v_verification.group_sha256,
        v_verification.reference_image_id, v_verification.library_image_sha256,
        v_verification.export_image_sha256, v_verification.image_width_px,
        v_verification.image_height_px, v_verification.dimension_basis,
        v_verification.source_format, v_verification.coordinate_convention,
        v_verification.check_codes, v_verification.known_points,
        v_verification.decided_by_member_id
      );

    elsif v_entity = 'analysis_coordinate_verification' and v_kind = 'update' then
      v_verification := jsonb_populate_record(null::public.analysis_coordinate_verifications, v_values);
      -- A verification is only withdrawn; everything else stays as recorded.
      update public.analysis_coordinate_verifications as c set
        withdrawn_by_member_id = v_verification.withdrawn_by_member_id
      where c.id = v_id and c.study_id = p_study_id and c.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- section reviews (0012, 0014)
    elsif v_entity = 'analysis_section_review' and v_kind = 'create' then
      v_review := jsonb_populate_record(null::public.analysis_section_reviews, v_values);
      insert into public.analysis_section_reviews (
        id, study_id, run_id, section_sha256, logical_sha256, origin, group_sha256, recording_id,
        session_id, condition_id, printed_language, decision, reason_code, reference_image_id,
        aoi_version_id, source_file_sha256s, label_sha256s, context_sha256, configuration_sha256,
        data_sha256, row_count, quarantined_row_count, print_ms, print_count, illustration_ms,
        illustration_count, other_print_ms, other_print_count, other_page_ms, other_page_count,
        off_book_ms, off_book_count, mapping_missing_ms, mapping_missing_count, unknown_ms,
        unknown_count, flag_codes, quarantine_codes, measurement_source, aoi_set_id,
        aoi_set_version, aoi_geometry_sha256, aoi_image_sha256, coordinate_verification_id,
        classification_algorithm, ignore_ms, ignore_count, outside_all_aois_ms,
        outside_all_aois_count, decided_by_member_id
      ) values (
        v_id, p_study_id, v_review.run_id, v_review.section_sha256, v_review.logical_sha256,
        v_review.origin, v_review.group_sha256, v_review.recording_id, v_review.session_id,
        v_review.condition_id, v_review.printed_language, v_review.decision, v_review.reason_code,
        v_review.reference_image_id, v_review.aoi_version_id, v_review.source_file_sha256s,
        coalesce(v_review.label_sha256s, '{}'), v_review.context_sha256,
        v_review.configuration_sha256, v_review.data_sha256, v_review.row_count,
        v_review.quarantined_row_count, v_review.print_ms, v_review.print_count,
        v_review.illustration_ms, v_review.illustration_count, v_review.other_print_ms,
        v_review.other_print_count, v_review.other_page_ms, v_review.other_page_count,
        v_review.off_book_ms, v_review.off_book_count, v_review.mapping_missing_ms,
        v_review.mapping_missing_count, v_review.unknown_ms, v_review.unknown_count,
        coalesce(v_review.flag_codes, '{}'), coalesce(v_review.quarantine_codes, '{}'),
        v_review.measurement_source, v_review.aoi_set_id, v_review.aoi_set_version,
        v_review.aoi_geometry_sha256, v_review.aoi_image_sha256,
        v_review.coordinate_verification_id, v_review.classification_algorithm,
        v_review.ignore_ms, v_review.ignore_count, v_review.outside_all_aois_ms,
        v_review.outside_all_aois_count, v_review.decided_by_member_id
      );

    elsif v_entity = 'analysis_section_review' and v_kind = 'update' then
      v_review := jsonb_populate_record(null::public.analysis_section_reviews, v_values);
      -- The run, the section and its recording stay as created (protect trigger).
      -- A new decision is a decision of the caller, at the time of the save.
      update public.analysis_section_reviews as s set
        session_id = v_review.session_id,
        condition_id = v_review.condition_id,
        printed_language = v_review.printed_language,
        decision = v_review.decision,
        reason_code = v_review.reason_code,
        reference_image_id = v_review.reference_image_id,
        aoi_version_id = v_review.aoi_version_id,
        source_file_sha256s = v_review.source_file_sha256s,
        label_sha256s = coalesce(v_review.label_sha256s, '{}'),
        context_sha256 = v_review.context_sha256,
        configuration_sha256 = v_review.configuration_sha256,
        data_sha256 = v_review.data_sha256,
        row_count = v_review.row_count,
        quarantined_row_count = v_review.quarantined_row_count,
        print_ms = v_review.print_ms,
        print_count = v_review.print_count,
        illustration_ms = v_review.illustration_ms,
        illustration_count = v_review.illustration_count,
        other_print_ms = v_review.other_print_ms,
        other_print_count = v_review.other_print_count,
        other_page_ms = v_review.other_page_ms,
        other_page_count = v_review.other_page_count,
        off_book_ms = v_review.off_book_ms,
        off_book_count = v_review.off_book_count,
        mapping_missing_ms = v_review.mapping_missing_ms,
        mapping_missing_count = v_review.mapping_missing_count,
        unknown_ms = v_review.unknown_ms,
        unknown_count = v_review.unknown_count,
        flag_codes = coalesce(v_review.flag_codes, '{}'),
        quarantine_codes = coalesce(v_review.quarantine_codes, '{}'),
        aoi_set_id = v_review.aoi_set_id,
        aoi_set_version = v_review.aoi_set_version,
        aoi_geometry_sha256 = v_review.aoi_geometry_sha256,
        aoi_image_sha256 = v_review.aoi_image_sha256,
        coordinate_verification_id = v_review.coordinate_verification_id,
        classification_algorithm = v_review.classification_algorithm,
        ignore_ms = v_review.ignore_ms,
        ignore_count = v_review.ignore_count,
        outside_all_aois_ms = v_review.outside_all_aois_ms,
        outside_all_aois_count = v_review.outside_all_aois_count,
        decided_by_member_id = v_review.decided_by_member_id
      where s.id = v_id and s.study_id = p_study_id and s.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- session choices (0012)
    elsif v_entity = 'analysis_session_choice' and v_kind = 'create' then
      v_choice := jsonb_populate_record(null::public.analysis_session_choices, v_values);
      insert into public.analysis_session_choices (
        id, study_id, run_id, participant_id, session_id, decided_by_member_id
      ) values (
        v_id, p_study_id, v_choice.run_id, v_choice.participant_id, v_choice.session_id,
        v_choice.decided_by_member_id
      );

    elsif v_entity = 'analysis_session_choice' and v_kind = 'update' then
      v_choice := jsonb_populate_record(null::public.analysis_session_choices, v_values);
      -- The run and the child stay as created (protect trigger).
      update public.analysis_session_choices as k set
        session_id = v_choice.session_id,
        decided_by_member_id = v_choice.decided_by_member_id
      where k.id = v_id and k.study_id = p_study_id and k.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- analysis exports (0012)
    elsif v_entity = 'analysis_export' and v_kind = 'create' then
      -- Created only, by an administrator while the study's switch is on (guard
      -- and insert policy). exported_at is set by the guard.
      v_export := jsonb_populate_record(null::public.analysis_exports, v_values);
      insert into public.analysis_exports (
        id, study_id, run_id, analysis_state_sha256, spec_version, file_names, file_sha256s,
        file_row_counts, warning_codes, warning_counts, child_count, h1_count, h2_count, h3_count,
        exported_by_member_id
      ) values (
        v_id, p_study_id, v_export.run_id, v_export.analysis_state_sha256, v_export.spec_version,
        v_export.file_names, v_export.file_sha256s, v_export.file_row_counts,
        coalesce(v_export.warning_codes, '{}'), coalesce(v_export.warning_counts, '{}'),
        v_export.child_count, v_export.h1_count, v_export.h2_count, v_export.h3_count,
        v_export.exported_by_member_id
      );

    -- ---------------------------------------------------------------- AOI sets (0013)
    elsif v_entity = 'aoi_set' and v_kind = 'create' then
      v_aoi_set := jsonb_populate_record(null::public.aoi_sets, v_values);
      -- A new version is an active draft (the status is not taken from the
      -- request). The guard binds it to its reference image revision, checks its
      -- number and geometry, and records the caller as its author; the times
      -- are set by the database.
      insert into public.aoi_sets (
        id, study_id, reference_image_id, version_number, image_sha256, image_width_px,
        image_height_px, regions, resolutions, geometry_sha256, based_on_set_id,
        created_by_member_id, edited_by_member_id
      ) values (
        v_id, p_study_id, v_aoi_set.reference_image_id, v_aoi_set.version_number,
        v_aoi_set.image_sha256, v_aoi_set.image_width_px, v_aoi_set.image_height_px,
        v_aoi_set.regions, v_aoi_set.resolutions, v_aoi_set.geometry_sha256,
        v_aoi_set.based_on_set_id, v_aoi_set.created_by_member_id, v_aoi_set.edited_by_member_id
      );

    elsif v_entity = 'aoi_set' and v_kind = 'update' then
      v_aoi_set := jsonb_populate_record(null::public.aoi_sets, v_values);
      if jsonb_typeof(v_values -> 'archived') is distinct from 'boolean' then
        raise exception 'an AOI set update states whether the record is archived'
          using errcode = '22023';
      end if;
      -- The image binding, number and author stay as created (protect trigger).
      -- The guard allows only the documented status changes, keeps approved and
      -- superseded sets as they are and sets every time.
      update public.aoi_sets as a set
        status = v_aoi_set.status,
        regions = v_aoi_set.regions,
        resolutions = v_aoi_set.resolutions,
        geometry_sha256 = v_aoi_set.geometry_sha256,
        edited_by_member_id = v_aoi_set.edited_by_member_id,
        reviewed_by_member_id = v_aoi_set.reviewed_by_member_id,
        approved_by_member_id = v_aoi_set.approved_by_member_id,
        superseded_by_set_id = v_aoi_set.superseded_by_set_id,
        archived_at = case
          when (v_values ->> 'archived')::boolean then coalesce(a.archived_at, now())
          else null
        end
      where a.id = v_id and a.study_id = p_study_id and a.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- research files (0015)
    elsif v_entity = 'research_file' and v_kind = 'create' then
      v_file := jsonb_populate_record(null::public.research_files, v_values);
      if jsonb_typeof(coalesce(v_values -> 'recording_ids', '[]'::jsonb)) <> 'array' then
        raise exception 'malformed operation values' using errcode = '22023';
      end if;
      -- A reservation. The guard sets the bucket, path, version and status.
      insert into public.research_files (
        id, study_id, file_kind, sha256, byte_size, mime_type, source_type, replaces_file_id,
        reference_image_id, mapper_variant, row_count, image_width_px, image_height_px,
        validation_status, processing_status, uploaded_by_member_id
      ) values (
        v_id, p_study_id, v_file.file_kind, v_file.sha256, v_file.byte_size, v_file.mime_type,
        v_file.source_type, v_file.replaces_file_id, v_file.reference_image_id,
        v_file.mapper_variant, v_file.row_count, v_file.image_width_px, v_file.image_height_px,
        v_file.validation_status, v_file.processing_status, v_file.uploaded_by_member_id
      );
      insert into public.research_file_recordings (study_id, file_id, recording_id)
      select distinct p_study_id, v_id, r.value::uuid
      from jsonb_array_elements_text(coalesce(v_values -> 'recording_ids', '[]'::jsonb)) as r;

    elsif v_entity = 'research_file' and v_kind = 'update' then
      v_file := jsonb_populate_record(null::public.research_files, v_values);
      if jsonb_typeof(v_values -> 'archived') is distinct from 'boolean' then
        raise exception 'a research file update states whether the record is archived'
          using errcode = '22023';
      end if;
      -- Everything else stays as reserved (protect trigger). The guard checks the
      -- status against the stored object.
      update public.research_files as f set
        upload_status = v_file.upload_status,
        validation_status = v_file.validation_status,
        processing_status = v_file.processing_status,
        uploaded_by_member_id = coalesce(v_file.uploaded_by_member_id, f.uploaded_by_member_id),
        archived_at = case
          when (v_values ->> 'archived')::boolean then coalesce(f.archived_at, now())
          else null
        end
      where f.id = v_id and f.study_id = p_study_id and f.version = v_version;
      get diagnostics v_count = row_count;

    elsif v_entity = 'research_enrichment' and v_kind = 'create' then
      v_enrichment := jsonb_populate_record(null::public.research_enrichments, v_values);
      insert into public.research_enrichments (
        id, study_id, group_sha256, member_sha256s, file_sha256s, mapper_variant,
        replaces_enrichment_id, stored_by_member_id
      ) values (
        v_id, p_study_id, v_enrichment.group_sha256, v_enrichment.member_sha256s,
        v_enrichment.file_sha256s, v_enrichment.mapper_variant,
        v_enrichment.replaces_enrichment_id, v_enrichment.stored_by_member_id
      );

    elsif v_entity = 'research_enrichment' and v_kind = 'update' then
      v_enrichment := jsonb_populate_record(null::public.research_enrichments, v_values);
      if jsonb_typeof(v_values -> 'archived') is distinct from 'boolean' then
        raise exception 'an export update states whether the record is archived'
          using errcode = '22023';
      end if;
      update public.research_enrichments as e set
        file_sha256s = v_enrichment.file_sha256s,
        archived_at = case
          when (v_values ->> 'archived')::boolean then coalesce(e.archived_at, now())
          else null
        end
      where e.id = v_id and e.study_id = p_study_id and e.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- acquisitions (0016)
    elsif v_entity = 'research_acquisition' and v_kind = 'create' then
      v_acquisition := jsonb_populate_record(null::public.research_acquisitions, v_values);
      insert into public.research_acquisitions (
        id, study_id, source_kind, evidence, recording_id, pupil_enrichment_id, archive_sha256,
        archive_bytes, found_count, stored_count, already_stored_count, failed_count, outcome,
        reason_code, acquired_by_member_id
      ) values (
        v_id, p_study_id, v_acquisition.source_kind, v_acquisition.evidence, v_acquisition.recording_id,
        v_acquisition.pupil_enrichment_id, v_acquisition.archive_sha256, v_acquisition.archive_bytes,
        v_acquisition.found_count, v_acquisition.stored_count, v_acquisition.already_stored_count,
        v_acquisition.failed_count, v_acquisition.outcome, v_acquisition.reason_code,
        v_acquisition.acquired_by_member_id
      );

    -- ---------------------------------------------------------------- scene videos (0018)
    elsif v_entity = 'scene_video' and v_kind = 'create' then
      -- A reservation. The guard sets the path, the member, the time and the status.
      insert into public.scene_videos (id, study_id, recording_id)
      values (v_id, p_study_id, (v_values ->> 'recording_id')::uuid);

    elsif v_entity = 'scene_video' and v_kind = 'update' then
      v_video := jsonb_populate_record(null::public.scene_videos, v_values);
      if jsonb_typeof(v_values -> 'archived') is distinct from 'boolean' then
        raise exception 'a scene video update states whether the record is archived'
          using errcode = '22023';
      end if;
      update public.scene_videos as v set
        upload_status = v_video.upload_status,
        byte_size = v_video.byte_size,
        crc32 = v_video.crc32,
        archived_at = case
          when (v_values ->> 'archived')::boolean then coalesce(v.archived_at, now())
          else null
        end
      where v.id = v_id and v.study_id = p_study_id and v.version = v_version;
      get diagnostics v_count = row_count;

    else
      raise exception 'unknown operation' using errcode = '22023';
    end if;

    -- An update or archive that changed no row: either someone else saved the
    -- record first (version conflict), or the record is not in this study.
    if v_kind in ('update', 'archive') and v_count = 0 then
      v_exists := case v_entity
        when 'participant' then exists (
          select 1 from public.participants as x where x.id = v_id and x.study_id = p_study_id)
        when 'session' then exists (
          select 1 from public.sessions as x where x.id = v_id and x.study_id = p_study_id)
        when 'condition' then exists (
          select 1 from public.experimental_conditions as x where x.id = v_id and x.study_id = p_study_id)
        when 'recording' then exists (
          select 1 from public.recordings as x where x.id = v_id and x.study_id = p_study_id)
        when 'questionnaire' then exists (
          select 1 from public.questionnaires as x where x.id = v_id and x.study_id = p_study_id)
        when 'task' then exists (
          select 1 from public.tasks as x where x.id = v_id and x.study_id = p_study_id)
        when 'page_turn_coding' then exists (
          select 1 from public.page_turn_codings as x where x.id = v_id and x.study_id = p_study_id)
        when 'h3_decision' then exists (
          select 1 from public.h3_decisions as x where x.id = v_id and x.study_id = p_study_id)
        when 'stimulus_edition' then exists (
          select 1 from public.stimulus_editions as x where x.id = v_id and x.study_id = p_study_id)
        when 'spread_segment' then exists (
          select 1 from public.spread_segments as x where x.id = v_id and x.study_id = p_study_id)
        when 'analysis_run' then exists (
          select 1 from public.analysis_runs as x where x.id = v_id and x.study_id = p_study_id)
        when 'analysis_label_assignment' then exists (
          select 1 from public.analysis_label_assignments as x where x.id = v_id and x.study_id = p_study_id)
        when 'analysis_reference_confirmation' then exists (
          select 1 from public.analysis_reference_confirmations as x where x.id = v_id and x.study_id = p_study_id)
        when 'analysis_coordinate_verification' then exists (
          select 1 from public.analysis_coordinate_verifications as x where x.id = v_id and x.study_id = p_study_id)
        when 'analysis_section_review' then exists (
          select 1 from public.analysis_section_reviews as x where x.id = v_id and x.study_id = p_study_id)
        when 'analysis_session_choice' then exists (
          select 1 from public.analysis_session_choices as x where x.id = v_id and x.study_id = p_study_id)
        when 'aoi_set' then exists (
          select 1 from public.aoi_sets as x where x.id = v_id and x.study_id = p_study_id)
        when 'research_file' then exists (
          select 1 from public.research_files as x where x.id = v_id and x.study_id = p_study_id)
        when 'research_enrichment' then exists (
          select 1 from public.research_enrichments as x where x.id = v_id and x.study_id = p_study_id)
        when 'research_acquisition' then exists (
          select 1 from public.research_acquisitions as x where x.id = v_id and x.study_id = p_study_id)
        when 'scene_video' then exists (
          select 1 from public.scene_videos as x where x.id = v_id and x.study_id = p_study_id)
        else false
      end;
      if v_exists then
        raise exception 'version conflict: the record was changed by someone else'
          using errcode = 'RLC01', detail = v_entity || ':' || v_id::text;
      end if;
      raise exception 'record not found in this study'
        using errcode = 'RLN01', detail = v_entity || ':' || v_id::text;
    end if;
  end loop;
end;
$$;

comment on function public.save_study_changes(uuid, jsonb) is
  'Applies the rows of one user action in one transaction, under the caller''s own rights (RLS). Create, update and archive only; versioned updates. 0007: recorded_at on create, condition_id on update. 0008: page-turn codings. 0009: classification review of recordings. 0010: page-turn observations (coding version 2) and H3 decisions. 0011: stimulus editions, reference image revisions (create only) and spread segments. 0012: analysis runs, source files and AOI versions (create only), label assignments, reference confirmations, section reviews, session choices and analysis exports (create only, administrators while enabled). 0013: AOI geometry sets of reference images (versioned: draft, reviewed, approved, superseded). 0014: measurement source of analysis runs, coordinate verifications (create and withdraw) and the local AOI provenance of section reviews. 0015: research files (reservation, confirmation and state) and stored enrichment exports. 0016: acquisitions from Pupil Cloud (create only). 0018: private copies of scene videos (reservation, confirmation and state).';

-- CREATE OR REPLACE keeps the existing privileges; they are stated again so
-- that this file is correct on its own.
revoke all on function public.save_study_changes(uuid, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.save_study_changes(uuid, jsonb) to authenticated;

notify pgrst, 'reload schema';

-- ############################################################################
-- ## 0019_book_packages.sql
-- ############################################################################

-- =============================================================================
-- Reading Lab – migration 0019: persistent book library (Phase 19A)
-- =============================================================================
-- Requires migrations 0001–0018. Creates one PRIVATE storage bucket with its
-- policies and two tables (book_packages, book_package_parts), and redefines the
-- transactional save function. No existing record is changed, so no preflight
-- query is needed. No switch is added: studies.stimulus_storage_enabled (0015)
-- covers the images and the packages of the books, and stays as it is.
--
-- Why (Phase 19A, docs/research-file-storage.md)
--   A book is uploaded once and opened from any device. Its images are stored one by
--   one in study-stimuli (0015). This migration records the upload of a whole book
--   and keeps the original archive. The project owner authorised storing validated
--   book packages only, not archives in general.
--
--   book_packages        one row per uploaded set of images of an edition: the
--       reference image revisions it consists of, its checksum and its state.
--   book_package_parts   the manifest of the original archives. A ZIP is split into
--       parts because a file is limited to 50 MB on a Supabase Free project; each part
--       has its own size and SHA-256, and states those of the whole archive.
--       archive_count = 0: no archive is kept, and a ZIP is built from the images.
--
-- Life of a part: reserved -> stored; stored <-> missing. A missing part may be
--   uploaded again. A package is marked complete by the database only: every image has
--   a stored file with the same SHA-256, and every archive has all its parts.
--
-- What the database can not check: that an archive holds nothing but the index and the
-- listed images. The application checks it before the upload.
--
-- Access: administrators and researchers. Viewers read the images of the books (0015),
-- never the packages. Nobody updates or deletes an object through the API.
--
-- No file name, folder name, address or content is kept.
--
-- Errors: RLF01, RLF02 as 0015. RLB01 when a package is not complete.
-- =============================================================================


-- ---------------------------------------------------------------- bucket

-- Private. The limit of one part, not of a book; the application sends parts of up to
-- 6 MiB, the size Supabase recommends for standard uploads.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
  ('study-book-packages', 'study-book-packages', false, 20000000, array['application/octet-stream'])
on conflict (id) do update set
  public = false,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

-- ---------------------------------------------------------------- packages

create table public.book_packages (
  id uuid primary key default gen_random_uuid(),
  study_id uuid not null references public.studies (id),
  edition_id uuid not null,
  -- Set by the guard: 1 for the first package of an edition.
  version_number integer not null,
  source_type text not null,
  -- SHA-256 of the ordered list of positions, kinds, labels and image hashes.
  content_sha256 text not null,
  reference_image_ids uuid[] not null,
  archive_count smallint not null default 0,
  package_status text not null default 'incomplete',
  created_by_member_id uuid not null,
  completed_at timestamptz,
  archived_at timestamptz,
  archived_by uuid references public.profiles (id),
  created_at timestamptz not null default now(),
  created_by uuid references public.profiles (id),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles (id),
  version integer not null default 1,
  constraint book_packages_study_id_id_key unique (study_id, id),
  constraint book_packages_edition_fkey
    foreign key (study_id, edition_id)
    references public.stimulus_editions (study_id, id),
  constraint book_packages_member_fkey
    foreign key (study_id, created_by_member_id)
    references public.study_members (study_id, id),
  constraint book_packages_version_unique unique (study_id, edition_id, version_number),
  constraint book_packages_version_number_positive check (version_number >= 1),
  constraint book_packages_source_valid
    check (source_type in ('single_zip', 'complementary_zips', 'folder')),
  constraint book_packages_sha256_valid check (content_sha256 ~ '^[0-9a-f]{64}$'),
  constraint book_packages_images_valid
    check (cardinality(reference_image_ids) between 1 and 300 and array_position(reference_image_ids, null) is null),
  constraint book_packages_archives_valid check (
    archive_count between 0 and 4
    and (archive_count = 0 or source_type in ('single_zip', 'complementary_zips'))
  ),
  constraint book_packages_status_valid check (package_status in ('incomplete', 'complete')),
  constraint book_packages_completed_consistent
    check ((package_status = 'complete') = (completed_at is not null)),
  constraint book_packages_version_positive check (version >= 1)
);

comment on table public.book_packages is
  'Uploaded image sets of book editions: revisions, checksum, kept archives and state. No file or folder name. Never deleted: archived.';

-- Two researchers who upload the same book at the same time share one record.
create unique index book_packages_one_active
  on public.book_packages (study_id, edition_id, content_sha256)
  where archived_at is null;
create index book_packages_created_by_idx on public.book_packages (study_id, created_by_member_id);

create table public.book_package_parts (
  id uuid primary key default gen_random_uuid(),
  study_id uuid not null references public.studies (id),
  package_id uuid not null,
  archive_number smallint not null,
  archive_sha256 text not null,
  archive_byte_size bigint not null,
  part_number integer not null,
  part_count integer not null,
  sha256 text not null,
  byte_size bigint not null,
  -- Set by the guard, never by the request.
  object_path text not null,
  upload_status text not null default 'reserved',
  uploaded_by_member_id uuid not null,
  stored_at timestamptz,
  created_at timestamptz not null default now(),
  created_by uuid references public.profiles (id),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles (id),
  version integer not null default 1,
  constraint book_package_parts_study_id_id_key unique (study_id, id),
  constraint book_package_parts_object_unique unique (object_path),
  constraint book_package_parts_position_unique unique (study_id, package_id, archive_number, part_number),
  constraint book_package_parts_package_fkey
    foreign key (study_id, package_id)
    references public.book_packages (study_id, id),
  constraint book_package_parts_uploaded_by_fkey
    foreign key (study_id, uploaded_by_member_id)
    references public.study_members (study_id, id),
  constraint book_package_parts_path_valid check (object_path = study_id::text || '/' || id::text),
  constraint book_package_parts_archive_valid check (
    archive_number between 1 and 4
    and archive_sha256 ~ '^[0-9a-f]{64}$'
    and archive_byte_size between 1 and 536870912
  ),
  constraint book_package_parts_position_valid
    check (part_count between 1 and 200 and part_number between 1 and part_count),
  constraint book_package_parts_content_valid check (
    sha256 ~ '^[0-9a-f]{64}$' and byte_size between 1 and 20000000 and byte_size <= archive_byte_size
  ),
  constraint book_package_parts_status_valid check (upload_status in ('reserved', 'stored', 'missing')),
  constraint book_package_parts_stored_consistent
    check ((upload_status = 'reserved') = (stored_at is null)),
  constraint book_package_parts_version_positive check (version >= 1)
);

comment on table public.book_package_parts is
  'Manifest of the original archives of book packages: order, size and SHA-256 of every part and of the whole archive, private location and state. No file name.';

create index book_package_parts_uploaded_by_idx on public.book_package_parts (study_id, uploaded_by_member_id);

-- ---------------------------------------------------------------- helpers

create function private.can_upload_book_part(p_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.book_package_parts as t
    join public.book_packages as b on b.study_id = t.study_id and b.id = t.package_id
    where t.object_path = p_name
      and t.upload_status in ('reserved', 'missing')
      and b.archived_at is null
      and t.study_id = any (private.writable_study_ids())
      and private.research_storage_enabled(t.study_id, 'stimulus_image')
  );
$$;

create function private.can_read_book_part(p_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.book_package_parts as t
    join public.book_packages as b on b.study_id = t.study_id and b.id = t.package_id
    where t.object_path = p_name
      and t.upload_status = 'stored'
      and b.archived_at is null
      and t.study_id = any (private.research_reader_study_ids())
  );
$$;

-- The size of the stored object of a part, null when there is none.
create function private.book_part_size(p_part_id uuid)
returns bigint
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((o.metadata ->> 'size')::bigint, -1)
  from public.book_package_parts as t
  join storage.objects as o on o.bucket_id = 'study-book-packages' and o.name = t.object_path
  where t.id = p_part_id
    and (auth.uid() is null or t.study_id = any (private.research_reader_study_ids()));
$$;

-- The active membership of the signed-in user in a study.
create function private.current_member_id(p_study_id uuid)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select m.id from public.study_members as m
  where m.study_id = p_study_id and m.user_id = (select auth.uid()) and m.status = 'active';
$$;

-- ---------------------------------------------------------------- guards

create function private.guard_book_package()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_is_api_request boolean := current_user in ('authenticated', 'anon');
begin
  if tg_op = 'INSERT' then
    new.package_status := 'incomplete';
    new.completed_at := null;
    if v_is_api_request then
      new.created_by_member_id := private.current_member_id(new.study_id);
      if new.created_by_member_id is null then
        raise exception 'a package is recorded by the signed-in member' using errcode = '42501';
      end if;
      if not private.research_storage_enabled(new.study_id, 'stimulus_image') then
        raise exception 'storage of books is not enabled in the study' using errcode = '42501';
      end if;
    end if;
    -- One package of an edition at a time, so that the version is unique.
    perform pg_advisory_xact_lock(hashtextextended(new.edition_id::text, 19));
    select coalesce(max(b.version_number), 0) + 1 into new.version_number
    from public.book_packages as b
    where b.study_id = new.study_id and b.edition_id = new.edition_id;
    -- One revision for every position of the edition: a part of a book is not a package.
    if (
      select count(*) is distinct from cardinality(new.reference_image_ids)
        or count(distinct i.sequence_position) is distinct from cardinality(new.reference_image_ids)
      from public.reference_images as i
      where i.study_id = new.study_id and i.edition_id = new.edition_id
        and i.id = any (new.reference_image_ids)
    ) or (
      select count(distinct i.sequence_position) from public.reference_images as i
      where i.study_id = new.study_id and i.edition_id = new.edition_id
    ) is distinct from cardinality(new.reference_image_ids)::bigint then
      raise exception 'a package holds one revision of every position of its edition'
        using errcode = '23514';
    end if;
    return new;
  end if;

  if new.package_status is distinct from old.package_status then
    if new.package_status <> 'complete' then
      raise exception 'a complete package does not change' using errcode = '23514';
    end if;
    if exists (
      select 1 from public.reference_images as i
      where i.study_id = new.study_id and i.id = any (new.reference_image_ids)
        and not exists (
          select 1 from public.research_files as f
          where f.study_id = i.study_id and f.file_kind = 'stimulus_image'
            and f.sha256 = i.content_sha256 and f.upload_status = 'stored'
            and f.validation_status <> 'invalid' and f.archived_at is null
        )
    ) then
      raise exception 'an image of the package is not stored' using errcode = 'RLB01';
    end if;
    if (
      select count(*) from (
        select t.archive_number
        from public.book_package_parts as t
        where t.study_id = new.study_id and t.package_id = new.id
        group by t.archive_number
        having count(*) = min(t.part_count)
          and min(t.part_count) = max(t.part_count)
          and count(distinct t.archive_sha256) = 1
          and min(t.archive_byte_size) = max(t.archive_byte_size)
          and sum(t.byte_size) = min(t.archive_byte_size)
          and bool_and(t.upload_status = 'stored')
      ) as whole
    ) is distinct from new.archive_count::bigint then
      raise exception 'an archive of the package is not stored completely' using errcode = 'RLB01';
    end if;
    new.completed_at := now();
  else
    new.completed_at := old.completed_at;
  end if;
  return new;
end;
$$;

create function private.guard_book_package_part()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_is_api_request boolean := current_user in ('authenticated', 'anon');
  v_member uuid;
  v_archives smallint;
  v_size bigint;
begin
  if v_is_api_request then
    v_member := private.current_member_id(new.study_id);
    if v_member is null then
      raise exception 'a part is recorded by the signed-in member' using errcode = '42501';
    end if;
  end if;
  if tg_op = 'INSERT' then
    new.object_path := new.study_id::text || '/' || new.id::text;
    new.upload_status := 'reserved';
    new.stored_at := null;
    if v_is_api_request then
      new.uploaded_by_member_id := v_member;
    end if;
    select b.archive_count into v_archives
    from public.book_packages as b
    where b.study_id = new.study_id and b.id = new.package_id
      and b.package_status = 'incomplete' and b.archived_at is null;
    if v_archives is null or new.archive_number > v_archives then
      raise exception 'the package takes no such part' using errcode = '23514';
    end if;
    return new;
  end if;

  new.uploaded_by_member_id := old.uploaded_by_member_id;
  new.stored_at := old.stored_at;
  if new.upload_status is distinct from old.upload_status then
    if new.upload_status = 'reserved' or (old.upload_status = 'reserved' and new.upload_status = 'missing') then
      raise exception 'this change of the upload status is not possible' using errcode = '23514';
    end if;
    v_size := private.book_part_size(new.id);
    if new.upload_status = 'stored' then
      if v_size is null then
        raise exception 'the object is not in the bucket' using errcode = 'RLF01';
      end if;
      if v_size is distinct from new.byte_size then
        raise exception 'the size of the object differs from the manifest' using errcode = 'RLF02';
      end if;
      new.stored_at := now();
      new.uploaded_by_member_id := coalesce(v_member, old.uploaded_by_member_id);
    elsif v_size is not null then
      raise exception 'the object is still in the bucket' using errcode = '23514';
    end if;
  end if;
  return new;
end;
$$;

create trigger book_packages_10_protect before update on public.book_packages
  for each row execute function private.protect_columns(
    'id', 'study_id', 'edition_id', 'version_number', 'source_type', 'content_sha256',
    'reference_image_ids', 'archive_count', 'created_by_member_id');
create trigger book_packages_20_guard before insert or update on public.book_packages
  for each row execute function private.guard_book_package();
create trigger book_packages_30_guard_archive before insert or update on public.book_packages
  for each row execute function private.guard_archive();
create trigger book_packages_90_stamp before insert or update on public.book_packages
  for each row execute function private.stamp_row();
create trigger book_packages_audit after insert or update or delete on public.book_packages
  for each row execute function private.write_audit();

create trigger book_package_parts_10_protect before update on public.book_package_parts
  for each row execute function private.protect_columns(
    'id', 'study_id', 'package_id', 'archive_number', 'archive_sha256', 'archive_byte_size',
    'part_number', 'part_count', 'sha256', 'byte_size', 'object_path');
create trigger book_package_parts_20_guard before insert or update on public.book_package_parts
  for each row execute function private.guard_book_package_part();
create trigger book_package_parts_90_stamp before insert or update on public.book_package_parts
  for each row execute function private.stamp_row();
create trigger book_package_parts_audit after insert or update or delete on public.book_package_parts
  for each row execute function private.write_audit();

-- ---------------------------------------------------------------- policies and privileges

alter table public.book_packages enable row level security;
alter table public.book_package_parts enable row level security;

create policy book_packages_select_reader on public.book_packages
  for select to authenticated
  using (study_id = any ((select private.research_reader_study_ids())::uuid[]));
create policy book_packages_insert_writer on public.book_packages
  for insert to authenticated
  with check (study_id = any ((select private.writable_study_ids())::uuid[]));
create policy book_packages_update_writer on public.book_packages
  for update to authenticated
  using (study_id = any ((select private.writable_study_ids())::uuid[]))
  with check (study_id = any ((select private.writable_study_ids())::uuid[]));

create policy book_package_parts_select_reader on public.book_package_parts
  for select to authenticated
  using (study_id = any ((select private.research_reader_study_ids())::uuid[]));
create policy book_package_parts_insert_writer on public.book_package_parts
  for insert to authenticated
  with check (study_id = any ((select private.writable_study_ids())::uuid[]));
create policy book_package_parts_update_writer on public.book_package_parts
  for update to authenticated
  using (study_id = any ((select private.writable_study_ids())::uuid[]))
  with check (study_id = any ((select private.writable_study_ids())::uuid[]));

-- No update and no delete policy: an object is written once.
create policy reading_lab_book_packages_select on storage.objects
  for select to authenticated
  using (bucket_id = 'study-book-packages' and private.can_read_book_part(name));
create policy reading_lab_book_packages_insert on storage.objects
  for insert to authenticated
  with check (bucket_id = 'study-book-packages' and private.can_upload_book_part(name));

revoke all on table public.book_packages, public.book_package_parts from public, anon, authenticated, service_role;
grant select, insert, update on table public.book_packages, public.book_package_parts to authenticated;
grant select, insert, update on table public.book_packages, public.book_package_parts to service_role;

revoke all on function private.guard_book_package() from public, anon, authenticated;
revoke all on function private.guard_book_package_part() from public, anon, authenticated;
revoke all on function private.can_upload_book_part(text) from public, anon, authenticated;
revoke all on function private.can_read_book_part(text) from public, anon, authenticated;
revoke all on function private.book_part_size(uuid) from public, anon, authenticated;
revoke all on function private.current_member_id(uuid) from public, anon, authenticated;
grant execute on function private.can_upload_book_part(text) to authenticated;
grant execute on function private.can_read_book_part(text) to authenticated;
grant execute on function private.book_part_size(uuid) to authenticated;
grant execute on function private.current_member_id(uuid) to authenticated;

-- ---------------------------------------------------------------- save function

-- As in 0018, with the book packages.
create or replace function public.save_study_changes(p_study_id uuid, p_operations jsonb)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  c_max_operations constant integer := 2000;
  v_op jsonb;
  v_entity text;
  v_kind text;
  v_id uuid;
  v_version integer;
  v_values jsonb;
  v_count integer;
  v_exists boolean;
  v_created_sessions uuid[] := '{}';
  v_participant public.participants;
  v_session public.sessions;
  v_condition public.experimental_conditions;
  v_recording public.recordings;
  v_questionnaire public.questionnaires;
  v_task public.tasks;
  v_coding public.page_turn_codings;
  v_decision public.h3_decisions;
  v_edition public.stimulus_editions;
  v_image public.reference_images;
  v_segment public.spread_segments;
  v_run public.analysis_runs;
  v_source public.analysis_source_files;
  v_aoi public.analysis_aoi_versions;
  v_label public.analysis_label_assignments;
  v_confirmation public.analysis_reference_confirmations;
  v_review public.analysis_section_reviews;
  v_choice public.analysis_session_choices;
  v_export public.analysis_exports;
  v_aoi_set public.aoi_sets;
  v_verification public.analysis_coordinate_verifications;
  v_file public.research_files;
  v_enrichment public.research_enrichments;
  v_acquisition public.research_acquisitions;
  v_video public.scene_videos;
  v_package public.book_packages;
  v_part public.book_package_parts;
begin
  if p_study_id is null or p_operations is null or jsonb_typeof(p_operations) <> 'array' then
    raise exception 'malformed change set' using errcode = '22023';
  end if;
  if jsonb_array_length(p_operations) = 0 or jsonb_array_length(p_operations) > c_max_operations then
    raise exception 'a change set holds between 1 and % operations', c_max_operations
      using errcode = '22023';
  end if;

  -- The role comes from the membership in the database, never from the request.
  if not (p_study_id = any ((select private.writable_study_ids())::uuid[])) then
    raise exception 'no write access to this study' using errcode = '42501';
  end if;

  for v_op in select o.value from jsonb_array_elements(p_operations) as o loop
    if jsonb_typeof(v_op) <> 'object' then
      raise exception 'malformed operation' using errcode = '22023';
    end if;
    v_entity := v_op ->> 'entity';
    v_kind := v_op ->> 'kind';
    v_id := (v_op ->> 'id')::uuid;
    v_version := (v_op ->> 'version')::integer;
    v_values := coalesce(v_op -> 'values', '{}'::jsonb);
    if jsonb_typeof(v_values) <> 'object' then
      raise exception 'malformed operation values' using errcode = '22023';
    end if;
    if v_kind in ('update', 'archive') and (v_id is null or v_version is null) then
      raise exception 'an update names the record and the version it was based on'
        using errcode = '22023';
    end if;
    if v_kind = 'create' and v_id is null then
      raise exception 'a new record needs an identifier' using errcode = '22023';
    end if;

    v_count := null;

    -- ---------------------------------------------------------------- participants
    if v_entity = 'participant' and v_kind = 'create' then
      v_participant := jsonb_populate_record(null::public.participants, v_values);
      insert into public.participants (
        id, study_id, role, participant_code, dyad_code, family_code, sex,
        language_exposure, status, registered_on
      ) values (
        v_id, p_study_id, v_participant.role, v_participant.participant_code,
        v_participant.dyad_code, v_participant.family_code, v_participant.sex,
        v_participant.language_exposure, v_participant.status, v_participant.registered_on
      );

    elsif v_entity = 'participant' and v_kind = 'update' then
      v_participant := jsonb_populate_record(null::public.participants, v_values);
      if jsonb_typeof(v_values -> 'archived') is distinct from 'boolean' then
        raise exception 'a participant update states whether the record is archived'
          using errcode = '22023';
      end if;
      update public.participants as p set
        participant_code = v_participant.participant_code,
        family_code = v_participant.family_code,
        sex = v_participant.sex,
        language_exposure = v_participant.language_exposure,
        status = v_participant.status,
        registered_on = v_participant.registered_on,
        -- The archive guard sets the time and actor and requires an administrator
        -- when the archive state changes.
        archived_at = case
          when (v_values ->> 'archived')::boolean then coalesce(p.archived_at, now())
          else null
        end
      where p.id = v_id and p.study_id = p_study_id and p.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- sessions
    elsif v_entity = 'session' and v_kind = 'create' then
      v_session := jsonb_populate_record(null::public.sessions, v_values);
      -- The three expected condition rows are created by the trigger of 0001.
      insert into public.sessions (
        id, study_id, participant_id, sequence_number, status, experiment_date, age_months,
        researcher_member_id, protocol_version, assigned_order, participation,
        completion_reason, interruption_reasons
      ) values (
        v_id, p_study_id, v_session.participant_id, v_session.sequence_number, v_session.status,
        v_session.experiment_date, v_session.age_months, v_session.researcher_member_id,
        v_session.protocol_version, v_session.assigned_order, v_session.participation,
        v_session.completion_reason, v_session.interruption_reasons
      );
      v_created_sessions := v_created_sessions || v_id;

    elsif v_entity = 'session' and v_kind = 'update' then
      v_session := jsonb_populate_record(null::public.sessions, v_values);
      update public.sessions as s set
        status = v_session.status,
        experiment_date = v_session.experiment_date,
        age_months = v_session.age_months,
        researcher_member_id = v_session.researcher_member_id,
        protocol_version = v_session.protocol_version,
        assigned_order = v_session.assigned_order,
        participation = v_session.participation,
        completion_reason = v_session.completion_reason,
        interruption_reasons = v_session.interruption_reasons
      where s.id = v_id and s.study_id = p_study_id and s.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- conditions
    elsif v_entity = 'condition' and v_kind = 'update' then
      v_condition := jsonb_populate_record(null::public.experimental_conditions, v_values);
      update public.experimental_conditions as c set
        story_id = v_condition.story_id,
        printed_language = v_condition.printed_language,
        presentation_order = v_condition.presentation_order,
        participation = v_condition.participation,
        spreads_presented = v_condition.spreads_presented,
        interruption_reason = v_condition.interruption_reason
      where c.id = v_id and c.study_id = p_study_id and c.version = v_version;
      get diagnostics v_count = row_count;

    elsif v_entity = 'condition' and v_kind = 'initialize' then
      -- The observed values of a condition of a session created earlier in this
      -- same change set. The row was created by the database a moment ago, so it
      -- is identified by session and type instead of by a version.
      v_condition := jsonb_populate_record(null::public.experimental_conditions, v_values);
      if v_condition.session_id is null or not (v_condition.session_id = any (v_created_sessions)) then
        raise exception 'conditions can be initialised only for a session created in the same change set'
          using errcode = '22023';
      end if;
      update public.experimental_conditions as c set
        story_id = v_condition.story_id,
        printed_language = v_condition.printed_language,
        presentation_order = v_condition.presentation_order,
        participation = v_condition.participation,
        spreads_presented = v_condition.spreads_presented,
        interruption_reason = v_condition.interruption_reason
      where c.study_id = p_study_id
        and c.session_id = v_condition.session_id
        and c.condition_type = v_condition.condition_type;
      get diagnostics v_count = row_count;
      if v_count <> 1 then
        raise exception 'unknown condition type' using errcode = '22023';
      end if;

    -- ---------------------------------------------------------------- recordings
    elsif v_entity = 'recording' and v_kind = 'create' then
      v_recording := jsonb_populate_record(null::public.recordings, v_values);
      -- 0009: a create without a classification (for example from the Edge
      -- Function pupil-sync-recordings of Phase 10A) is "pending".
      insert into public.recordings (
        id, study_id, session_id, condition_id, pupil_cloud_recording_id, recorded_at,
        duration_seconds, availability, quality_review, mapping_status, aoi_status,
        quality_flags, classification_status, observed_story_id, observed_printed_language
      ) values (
        v_id, p_study_id, v_recording.session_id, v_recording.condition_id,
        v_recording.pupil_cloud_recording_id, v_recording.recorded_at,
        v_recording.duration_seconds, v_recording.availability, v_recording.quality_review,
        v_recording.mapping_status, v_recording.aoi_status, v_recording.quality_flags,
        coalesce(v_recording.classification_status, 'pending'),
        v_recording.observed_story_id, v_recording.observed_printed_language
      );

    elsif v_entity = 'recording' and v_kind = 'update' then
      v_recording := jsonb_populate_record(null::public.recordings, v_values);
      -- 0007: an update states the condition explicitly (NULL = not classified),
      -- so that a payload without the key cannot clear a classification.
      if not (v_values ? 'condition_id') then
        raise exception 'a recording update states its condition' using errcode = '22023';
      end if;
      -- The session and the start time stay as created; the composite foreign
      -- key keeps the condition in the session of the recording.
      update public.recordings as r set
        condition_id = v_recording.condition_id,
        pupil_cloud_recording_id = v_recording.pupil_cloud_recording_id,
        duration_seconds = v_recording.duration_seconds,
        availability = v_recording.availability,
        quality_review = v_recording.quality_review,
        mapping_status = v_recording.mapping_status,
        aoi_status = v_recording.aoi_status,
        quality_flags = v_recording.quality_flags,
        -- 0009: the classification review is written only when the update states
        -- it, all three columns together; an update without it (an earlier
        -- build) keeps them as they are. The check constraint
        -- recordings_classification_consistent keeps them consistent with the
        -- condition.
        classification_status = case when v_values ? 'classification_status'
          then v_recording.classification_status else r.classification_status end,
        observed_story_id = case when v_values ? 'classification_status'
          then v_recording.observed_story_id else r.observed_story_id end,
        observed_printed_language = case when v_values ? 'classification_status'
          then v_recording.observed_printed_language else r.observed_printed_language end
      where r.id = v_id and r.study_id = p_study_id and r.version = v_version;
      get diagnostics v_count = row_count;

    elsif v_entity = 'recording' and v_kind = 'archive' then
      -- Removing a recording reference keeps the row: it is archived, which only
      -- an administrator may do (archive guard).
      update public.recordings as r set archived_at = now()
      where r.id = v_id and r.study_id = p_study_id and r.version = v_version
        and r.archived_at is null;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- questionnaires
    elsif v_entity = 'questionnaire' and v_kind = 'create' then
      v_questionnaire := jsonb_populate_record(null::public.questionnaires, v_values);
      insert into public.questionnaires (
        id, study_id, participant_id, session_id, questionnaire_type, questionnaire_version,
        status, completed_on, vocabulary_score, grammatical_complexity_score, language_use_score
      ) values (
        v_id, p_study_id, v_questionnaire.participant_id, v_questionnaire.session_id,
        v_questionnaire.questionnaire_type, v_questionnaire.questionnaire_version,
        v_questionnaire.status, v_questionnaire.completed_on, v_questionnaire.vocabulary_score,
        v_questionnaire.grammatical_complexity_score, v_questionnaire.language_use_score
      );

    elsif v_entity = 'questionnaire' and v_kind = 'update' then
      v_questionnaire := jsonb_populate_record(null::public.questionnaires, v_values);
      update public.questionnaires as q set
        questionnaire_version = v_questionnaire.questionnaire_version,
        status = v_questionnaire.status,
        completed_on = v_questionnaire.completed_on,
        vocabulary_score = v_questionnaire.vocabulary_score,
        grammatical_complexity_score = v_questionnaire.grammatical_complexity_score,
        language_use_score = v_questionnaire.language_use_score
      where q.id = v_id and q.study_id = p_study_id and q.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- tasks
    elsif v_entity = 'task' and v_kind = 'create' then
      v_task := jsonb_populate_record(null::public.tasks, v_values);
      insert into public.tasks (
        id, study_id, title, category, status, due_on, assignee_member_id, participant_id,
        recording_id
      ) values (
        v_id, p_study_id, v_task.title, v_task.category, v_task.status, v_task.due_on,
        v_task.assignee_member_id, v_task.participant_id, v_task.recording_id
      );

    elsif v_entity = 'task' and v_kind = 'update' then
      v_task := jsonb_populate_record(null::public.tasks, v_values);
      update public.tasks as t set
        title = v_task.title,
        category = v_task.category,
        status = v_task.status,
        due_on = v_task.due_on,
        assignee_member_id = v_task.assignee_member_id,
        participant_id = v_task.participant_id,
        recording_id = v_task.recording_id
      where t.id = v_id and t.study_id = p_study_id and t.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- page-turn codings (0008)
    elsif v_entity = 'page_turn_coding' and v_kind = 'create' then
      v_coding := jsonb_populate_record(null::public.page_turn_codings, v_values);
      -- 0010: start_captured and assistance (coding version 2). reviewed_at is
      -- set by the review guard, never by the request.
      insert into public.page_turn_codings (
        id, study_id, condition_id, recording_id, direction, presented_open_at_middle,
        first_turn_time_ms, coder_member_id, coding_version, coded_on, start_captured,
        assistance
      ) values (
        v_id, p_study_id, v_coding.condition_id, v_coding.recording_id, v_coding.direction,
        v_coding.presented_open_at_middle, v_coding.first_turn_time_ms, v_coding.coder_member_id,
        v_coding.coding_version, v_coding.coded_on, v_coding.start_captured, v_coding.assistance
      );

    elsif v_entity = 'page_turn_coding' and v_kind = 'update' then
      v_coding := jsonb_populate_record(null::public.page_turn_codings, v_values);
      if jsonb_typeof(v_values -> 'archived') is distinct from 'boolean' then
        raise exception 'a page-turn coding update states whether the record is archived'
          using errcode = '22023';
      end if;
      -- The condition and the coding version stay as created (protect trigger).
      update public.page_turn_codings as k set
        recording_id = v_coding.recording_id,
        direction = v_coding.direction,
        presented_open_at_middle = v_coding.presented_open_at_middle,
        first_turn_time_ms = v_coding.first_turn_time_ms,
        coder_member_id = v_coding.coder_member_id,
        coded_on = v_coding.coded_on,
        -- 0010: written only when the update states them (an earlier build keeps
        -- them); the check constraint requires them from coding version 2.
        start_captured = case when v_values ? 'start_captured'
          then v_coding.start_captured else k.start_captured end,
        assistance = case when v_values ? 'assistance'
          then v_coding.assistance else k.assistance end,
        -- The archive guard sets the time and actor and requires an administrator
        -- when the archive state changes.
        archived_at = case
          when (v_values ->> 'archived')::boolean then coalesce(k.archived_at, now())
          else null
        end
      where k.id = v_id and k.study_id = p_study_id and k.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- H3 decisions (0010)
    elsif v_entity = 'h3_decision' and v_kind = 'create' then
      v_decision := jsonb_populate_record(null::public.h3_decisions, v_values);
      -- decided_at is set by the guard; decided_by_member_id must be the caller.
      insert into public.h3_decisions (
        id, study_id, participant_id, outcome, coding_id, reason, decided_by_member_id
      ) values (
        v_id, p_study_id, v_decision.participant_id, v_decision.outcome, v_decision.coding_id,
        v_decision.reason, v_decision.decided_by_member_id
      );

    elsif v_entity = 'h3_decision' and v_kind = 'update' then
      v_decision := jsonb_populate_record(null::public.h3_decisions, v_values);
      if jsonb_typeof(v_values -> 'archived') is distinct from 'boolean' then
        raise exception 'an H3 decision update states whether the record is archived'
          using errcode = '22023';
      end if;
      -- The child stays as created (protect trigger). A correction is a new
      -- decision of the caller, at the time of the save.
      update public.h3_decisions as d set
        outcome = v_decision.outcome,
        coding_id = v_decision.coding_id,
        reason = v_decision.reason,
        decided_by_member_id = v_decision.decided_by_member_id,
        archived_at = case
          when (v_values ->> 'archived')::boolean then coalesce(d.archived_at, now())
          else null
        end
      where d.id = v_id and d.study_id = p_study_id and d.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- stimulus editions (0011)
    elsif v_entity = 'stimulus_edition' and v_kind = 'create' then
      v_edition := jsonb_populate_record(null::public.stimulus_editions, v_values);
      insert into public.stimulus_editions (
        id, study_id, story_id, printed_language, edition_code
      ) values (
        v_id, p_study_id, v_edition.story_id, v_edition.printed_language, v_edition.edition_code
      );

    elsif v_entity = 'stimulus_edition' and v_kind = 'update' then
      if jsonb_typeof(v_values -> 'archived') is distinct from 'boolean' then
        raise exception 'an edition update states whether the record is archived'
          using errcode = '22023';
      end if;
      -- The story, language and code stay as created (protect trigger); only the
      -- archive state changes, which the archive guard allows administrators only.
      update public.stimulus_editions as e set
        archived_at = case
          when (v_values ->> 'archived')::boolean then coalesce(e.archived_at, now())
          else null
        end
      where e.id = v_id and e.study_id = p_study_id and e.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- reference images (0011)
    elsif v_entity = 'reference_image' and v_kind = 'create' then
      -- A revision is created only; there is no update branch. Metadata and the
      -- SHA-256 only: no image, file name or path is ever sent.
      v_image := jsonb_populate_record(null::public.reference_images, v_values);
      insert into public.reference_images (
        id, study_id, edition_id, sequence_position, image_kind, revision, content_sha256,
        width_px, height_px, byte_size, page_label
      ) values (
        v_id, p_study_id, v_image.edition_id, v_image.sequence_position, v_image.image_kind,
        v_image.revision, v_image.content_sha256, v_image.width_px, v_image.height_px,
        v_image.byte_size, v_image.page_label
      );

    -- ---------------------------------------------------------------- spread segments (0011)
    elsif v_entity = 'spread_segment' and v_kind = 'create' then
      v_segment := jsonb_populate_record(null::public.spread_segments, v_values);
      -- reviewed_at is set by the guard; reviewer_member_id must be the caller.
      -- The timebase is fixed (scene_video_ms) and not taken from the request.
      insert into public.spread_segments (
        id, study_id, recording_id, reference_image_id, start_ms, end_ms, reviewer_member_id
      ) values (
        v_id, p_study_id, v_segment.recording_id, v_segment.reference_image_id,
        v_segment.start_ms, v_segment.end_ms, v_segment.reviewer_member_id
      );

    elsif v_entity = 'spread_segment' and v_kind = 'update' then
      v_segment := jsonb_populate_record(null::public.spread_segments, v_values);
      if jsonb_typeof(v_values -> 'archived') is distinct from 'boolean' then
        raise exception 'a segment update states whether the record is archived'
          using errcode = '22023';
      end if;
      -- The recording stays as created (protect trigger). A correction is a
      -- review of the caller, at the time of the save.
      update public.spread_segments as g set
        reference_image_id = v_segment.reference_image_id,
        start_ms = v_segment.start_ms,
        end_ms = v_segment.end_ms,
        reviewer_member_id = v_segment.reviewer_member_id,
        archived_at = case
          when (v_values ->> 'archived')::boolean then coalesce(g.archived_at, now())
          else null
        end
      where g.id = v_id and g.study_id = p_study_id and g.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- analysis runs (0012)
    elsif v_entity = 'analysis_run' and v_kind = 'create' then
      v_run := jsonb_populate_record(null::public.analysis_runs, v_values);
      -- decided_at is set by the guard; decided_by_member_id must be the caller.
      insert into public.analysis_runs (
        id, study_id, code, duration_unit, start_unit, metrics_unit, fixation_columns,
        metrics_columns, cdi_scoring_verified, measurement_source, decided_by_member_id
      ) values (
        v_id, p_study_id, v_run.code, v_run.duration_unit, v_run.start_unit, v_run.metrics_unit,
        coalesce(v_run.fixation_columns, '{}'::jsonb), coalesce(v_run.metrics_columns, '{}'::jsonb),
        coalesce(v_run.cdi_scoring_verified, false), v_run.measurement_source, v_run.decided_by_member_id
      );

    elsif v_entity = 'analysis_run' and v_kind = 'update' then
      v_run := jsonb_populate_record(null::public.analysis_runs, v_values);
      if jsonb_typeof(v_values -> 'archived') is distinct from 'boolean' then
        raise exception 'an analysis run update states whether the record is archived'
          using errcode = '22023';
      end if;
      -- The code and the measurement source stay as created (protect trigger).
      -- The archive guard requires an
      -- administrator when the archive state changes.
      update public.analysis_runs as a set
        duration_unit = v_run.duration_unit,
        start_unit = v_run.start_unit,
        metrics_unit = v_run.metrics_unit,
        fixation_columns = coalesce(v_run.fixation_columns, '{}'::jsonb),
        metrics_columns = coalesce(v_run.metrics_columns, '{}'::jsonb),
        cdi_scoring_verified = coalesce(v_run.cdi_scoring_verified, false),
        decided_by_member_id = v_run.decided_by_member_id,
        archived_at = case
          when (v_values ->> 'archived')::boolean then coalesce(a.archived_at, now())
          else null
        end
      where a.id = v_id and a.study_id = p_study_id and a.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- analysis source files (0012)
    elsif v_entity = 'analysis_source_file' and v_kind = 'create' then
      -- Created only: a recorded file never changes. Hash, kind, size and rows only.
      v_source := jsonb_populate_record(null::public.analysis_source_files, v_values);
      insert into public.analysis_source_files (
        id, study_id, run_id, sha256, file_kind, byte_size, row_count, group_sha256,
        decided_by_member_id
      ) values (
        v_id, p_study_id, v_source.run_id, v_source.sha256, v_source.file_kind, v_source.byte_size,
        v_source.row_count, v_source.group_sha256, v_source.decided_by_member_id
      );

    -- ---------------------------------------------------------------- AOI versions (0012)
    elsif v_entity = 'analysis_aoi_version' and v_kind = 'create' then
      -- Created only: a changed AOI definition is a new version.
      v_aoi := jsonb_populate_record(null::public.analysis_aoi_versions, v_values);
      insert into public.analysis_aoi_versions (
        id, study_id, reference_image_id, code, decided_by_member_id
      ) values (
        v_id, p_study_id, v_aoi.reference_image_id, v_aoi.code, v_aoi.decided_by_member_id
      );

    -- ---------------------------------------------------------------- label assignments (0012)
    elsif v_entity = 'analysis_label_assignment' and v_kind = 'create' then
      v_label := jsonb_populate_record(null::public.analysis_label_assignments, v_values);
      insert into public.analysis_label_assignments (
        id, study_id, run_id, label_kind, label_sha256, assignment, decided_by_member_id
      ) values (
        v_id, p_study_id, v_label.run_id, v_label.label_kind, v_label.label_sha256,
        v_label.assignment, v_label.decided_by_member_id
      );

    elsif v_entity = 'analysis_label_assignment' and v_kind = 'update' then
      v_label := jsonb_populate_record(null::public.analysis_label_assignments, v_values);
      -- The run, kind and label stay as created (protect trigger).
      update public.analysis_label_assignments as l set
        assignment = v_label.assignment,
        decided_by_member_id = v_label.decided_by_member_id
      where l.id = v_id and l.study_id = p_study_id and l.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- reference confirmations (0012)
    elsif v_entity = 'analysis_reference_confirmation' and v_kind = 'create' then
      v_confirmation := jsonb_populate_record(null::public.analysis_reference_confirmations, v_values);
      insert into public.analysis_reference_confirmations (
        id, study_id, run_id, group_sha256, reference_image_id, basis, export_image_sha256,
        decided_by_member_id
      ) values (
        v_id, p_study_id, v_confirmation.run_id, v_confirmation.group_sha256,
        v_confirmation.reference_image_id, v_confirmation.basis, v_confirmation.export_image_sha256,
        v_confirmation.decided_by_member_id
      );

    elsif v_entity = 'analysis_reference_confirmation' and v_kind = 'update' then
      v_confirmation := jsonb_populate_record(null::public.analysis_reference_confirmations, v_values);
      -- The run and the folder stay as created (protect trigger).
      update public.analysis_reference_confirmations as f set
        reference_image_id = v_confirmation.reference_image_id,
        basis = v_confirmation.basis,
        export_image_sha256 = v_confirmation.export_image_sha256,
        decided_by_member_id = v_confirmation.decided_by_member_id
      where f.id = v_id and f.study_id = p_study_id and f.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- coordinate verifications (0014)
    elsif v_entity = 'analysis_coordinate_verification' and v_kind = 'create' then
      v_verification := jsonb_populate_record(null::public.analysis_coordinate_verifications, v_values);
      insert into public.analysis_coordinate_verifications (
        id, study_id, run_id, group_sha256, reference_image_id, library_image_sha256,
        export_image_sha256, image_width_px, image_height_px, dimension_basis, source_format,
        coordinate_convention, check_codes, known_points, decided_by_member_id
      ) values (
        v_id, p_study_id, v_verification.run_id, v_verification.group_sha256,
        v_verification.reference_image_id, v_verification.library_image_sha256,
        v_verification.export_image_sha256, v_verification.image_width_px,
        v_verification.image_height_px, v_verification.dimension_basis,
        v_verification.source_format, v_verification.coordinate_convention,
        v_verification.check_codes, v_verification.known_points,
        v_verification.decided_by_member_id
      );

    elsif v_entity = 'analysis_coordinate_verification' and v_kind = 'update' then
      v_verification := jsonb_populate_record(null::public.analysis_coordinate_verifications, v_values);
      -- A verification is only withdrawn; everything else stays as recorded.
      update public.analysis_coordinate_verifications as c set
        withdrawn_by_member_id = v_verification.withdrawn_by_member_id
      where c.id = v_id and c.study_id = p_study_id and c.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- section reviews (0012, 0014)
    elsif v_entity = 'analysis_section_review' and v_kind = 'create' then
      v_review := jsonb_populate_record(null::public.analysis_section_reviews, v_values);
      insert into public.analysis_section_reviews (
        id, study_id, run_id, section_sha256, logical_sha256, origin, group_sha256, recording_id,
        session_id, condition_id, printed_language, decision, reason_code, reference_image_id,
        aoi_version_id, source_file_sha256s, label_sha256s, context_sha256, configuration_sha256,
        data_sha256, row_count, quarantined_row_count, print_ms, print_count, illustration_ms,
        illustration_count, other_print_ms, other_print_count, other_page_ms, other_page_count,
        off_book_ms, off_book_count, mapping_missing_ms, mapping_missing_count, unknown_ms,
        unknown_count, flag_codes, quarantine_codes, measurement_source, aoi_set_id,
        aoi_set_version, aoi_geometry_sha256, aoi_image_sha256, coordinate_verification_id,
        classification_algorithm, ignore_ms, ignore_count, outside_all_aois_ms,
        outside_all_aois_count, decided_by_member_id
      ) values (
        v_id, p_study_id, v_review.run_id, v_review.section_sha256, v_review.logical_sha256,
        v_review.origin, v_review.group_sha256, v_review.recording_id, v_review.session_id,
        v_review.condition_id, v_review.printed_language, v_review.decision, v_review.reason_code,
        v_review.reference_image_id, v_review.aoi_version_id, v_review.source_file_sha256s,
        coalesce(v_review.label_sha256s, '{}'), v_review.context_sha256,
        v_review.configuration_sha256, v_review.data_sha256, v_review.row_count,
        v_review.quarantined_row_count, v_review.print_ms, v_review.print_count,
        v_review.illustration_ms, v_review.illustration_count, v_review.other_print_ms,
        v_review.other_print_count, v_review.other_page_ms, v_review.other_page_count,
        v_review.off_book_ms, v_review.off_book_count, v_review.mapping_missing_ms,
        v_review.mapping_missing_count, v_review.unknown_ms, v_review.unknown_count,
        coalesce(v_review.flag_codes, '{}'), coalesce(v_review.quarantine_codes, '{}'),
        v_review.measurement_source, v_review.aoi_set_id, v_review.aoi_set_version,
        v_review.aoi_geometry_sha256, v_review.aoi_image_sha256,
        v_review.coordinate_verification_id, v_review.classification_algorithm,
        v_review.ignore_ms, v_review.ignore_count, v_review.outside_all_aois_ms,
        v_review.outside_all_aois_count, v_review.decided_by_member_id
      );

    elsif v_entity = 'analysis_section_review' and v_kind = 'update' then
      v_review := jsonb_populate_record(null::public.analysis_section_reviews, v_values);
      -- The run, the section and its recording stay as created (protect trigger).
      -- A new decision is a decision of the caller, at the time of the save.
      update public.analysis_section_reviews as s set
        session_id = v_review.session_id,
        condition_id = v_review.condition_id,
        printed_language = v_review.printed_language,
        decision = v_review.decision,
        reason_code = v_review.reason_code,
        reference_image_id = v_review.reference_image_id,
        aoi_version_id = v_review.aoi_version_id,
        source_file_sha256s = v_review.source_file_sha256s,
        label_sha256s = coalesce(v_review.label_sha256s, '{}'),
        context_sha256 = v_review.context_sha256,
        configuration_sha256 = v_review.configuration_sha256,
        data_sha256 = v_review.data_sha256,
        row_count = v_review.row_count,
        quarantined_row_count = v_review.quarantined_row_count,
        print_ms = v_review.print_ms,
        print_count = v_review.print_count,
        illustration_ms = v_review.illustration_ms,
        illustration_count = v_review.illustration_count,
        other_print_ms = v_review.other_print_ms,
        other_print_count = v_review.other_print_count,
        other_page_ms = v_review.other_page_ms,
        other_page_count = v_review.other_page_count,
        off_book_ms = v_review.off_book_ms,
        off_book_count = v_review.off_book_count,
        mapping_missing_ms = v_review.mapping_missing_ms,
        mapping_missing_count = v_review.mapping_missing_count,
        unknown_ms = v_review.unknown_ms,
        unknown_count = v_review.unknown_count,
        flag_codes = coalesce(v_review.flag_codes, '{}'),
        quarantine_codes = coalesce(v_review.quarantine_codes, '{}'),
        aoi_set_id = v_review.aoi_set_id,
        aoi_set_version = v_review.aoi_set_version,
        aoi_geometry_sha256 = v_review.aoi_geometry_sha256,
        aoi_image_sha256 = v_review.aoi_image_sha256,
        coordinate_verification_id = v_review.coordinate_verification_id,
        classification_algorithm = v_review.classification_algorithm,
        ignore_ms = v_review.ignore_ms,
        ignore_count = v_review.ignore_count,
        outside_all_aois_ms = v_review.outside_all_aois_ms,
        outside_all_aois_count = v_review.outside_all_aois_count,
        decided_by_member_id = v_review.decided_by_member_id
      where s.id = v_id and s.study_id = p_study_id and s.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- session choices (0012)
    elsif v_entity = 'analysis_session_choice' and v_kind = 'create' then
      v_choice := jsonb_populate_record(null::public.analysis_session_choices, v_values);
      insert into public.analysis_session_choices (
        id, study_id, run_id, participant_id, session_id, decided_by_member_id
      ) values (
        v_id, p_study_id, v_choice.run_id, v_choice.participant_id, v_choice.session_id,
        v_choice.decided_by_member_id
      );

    elsif v_entity = 'analysis_session_choice' and v_kind = 'update' then
      v_choice := jsonb_populate_record(null::public.analysis_session_choices, v_values);
      -- The run and the child stay as created (protect trigger).
      update public.analysis_session_choices as k set
        session_id = v_choice.session_id,
        decided_by_member_id = v_choice.decided_by_member_id
      where k.id = v_id and k.study_id = p_study_id and k.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- analysis exports (0012)
    elsif v_entity = 'analysis_export' and v_kind = 'create' then
      -- Created only, by an administrator while the study's switch is on (guard
      -- and insert policy). exported_at is set by the guard.
      v_export := jsonb_populate_record(null::public.analysis_exports, v_values);
      insert into public.analysis_exports (
        id, study_id, run_id, analysis_state_sha256, spec_version, file_names, file_sha256s,
        file_row_counts, warning_codes, warning_counts, child_count, h1_count, h2_count, h3_count,
        exported_by_member_id
      ) values (
        v_id, p_study_id, v_export.run_id, v_export.analysis_state_sha256, v_export.spec_version,
        v_export.file_names, v_export.file_sha256s, v_export.file_row_counts,
        coalesce(v_export.warning_codes, '{}'), coalesce(v_export.warning_counts, '{}'),
        v_export.child_count, v_export.h1_count, v_export.h2_count, v_export.h3_count,
        v_export.exported_by_member_id
      );

    -- ---------------------------------------------------------------- AOI sets (0013)
    elsif v_entity = 'aoi_set' and v_kind = 'create' then
      v_aoi_set := jsonb_populate_record(null::public.aoi_sets, v_values);
      -- A new version is an active draft (the status is not taken from the
      -- request). The guard binds it to its reference image revision, checks its
      -- number and geometry, and records the caller as its author; the times
      -- are set by the database.
      insert into public.aoi_sets (
        id, study_id, reference_image_id, version_number, image_sha256, image_width_px,
        image_height_px, regions, resolutions, geometry_sha256, based_on_set_id,
        created_by_member_id, edited_by_member_id
      ) values (
        v_id, p_study_id, v_aoi_set.reference_image_id, v_aoi_set.version_number,
        v_aoi_set.image_sha256, v_aoi_set.image_width_px, v_aoi_set.image_height_px,
        v_aoi_set.regions, v_aoi_set.resolutions, v_aoi_set.geometry_sha256,
        v_aoi_set.based_on_set_id, v_aoi_set.created_by_member_id, v_aoi_set.edited_by_member_id
      );

    elsif v_entity = 'aoi_set' and v_kind = 'update' then
      v_aoi_set := jsonb_populate_record(null::public.aoi_sets, v_values);
      if jsonb_typeof(v_values -> 'archived') is distinct from 'boolean' then
        raise exception 'an AOI set update states whether the record is archived'
          using errcode = '22023';
      end if;
      -- The image binding, number and author stay as created (protect trigger).
      -- The guard allows only the documented status changes, keeps approved and
      -- superseded sets as they are and sets every time.
      update public.aoi_sets as a set
        status = v_aoi_set.status,
        regions = v_aoi_set.regions,
        resolutions = v_aoi_set.resolutions,
        geometry_sha256 = v_aoi_set.geometry_sha256,
        edited_by_member_id = v_aoi_set.edited_by_member_id,
        reviewed_by_member_id = v_aoi_set.reviewed_by_member_id,
        approved_by_member_id = v_aoi_set.approved_by_member_id,
        superseded_by_set_id = v_aoi_set.superseded_by_set_id,
        archived_at = case
          when (v_values ->> 'archived')::boolean then coalesce(a.archived_at, now())
          else null
        end
      where a.id = v_id and a.study_id = p_study_id and a.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- research files (0015)
    elsif v_entity = 'research_file' and v_kind = 'create' then
      v_file := jsonb_populate_record(null::public.research_files, v_values);
      if jsonb_typeof(coalesce(v_values -> 'recording_ids', '[]'::jsonb)) <> 'array' then
        raise exception 'malformed operation values' using errcode = '22023';
      end if;
      -- A reservation. The guard sets the bucket, path, version and status.
      insert into public.research_files (
        id, study_id, file_kind, sha256, byte_size, mime_type, source_type, replaces_file_id,
        reference_image_id, mapper_variant, row_count, image_width_px, image_height_px,
        validation_status, processing_status, uploaded_by_member_id
      ) values (
        v_id, p_study_id, v_file.file_kind, v_file.sha256, v_file.byte_size, v_file.mime_type,
        v_file.source_type, v_file.replaces_file_id, v_file.reference_image_id,
        v_file.mapper_variant, v_file.row_count, v_file.image_width_px, v_file.image_height_px,
        v_file.validation_status, v_file.processing_status, v_file.uploaded_by_member_id
      );
      insert into public.research_file_recordings (study_id, file_id, recording_id)
      select distinct p_study_id, v_id, r.value::uuid
      from jsonb_array_elements_text(coalesce(v_values -> 'recording_ids', '[]'::jsonb)) as r;

    elsif v_entity = 'research_file' and v_kind = 'update' then
      v_file := jsonb_populate_record(null::public.research_files, v_values);
      if jsonb_typeof(v_values -> 'archived') is distinct from 'boolean' then
        raise exception 'a research file update states whether the record is archived'
          using errcode = '22023';
      end if;
      -- Everything else stays as reserved (protect trigger). The guard checks the
      -- status against the stored object.
      update public.research_files as f set
        upload_status = v_file.upload_status,
        validation_status = v_file.validation_status,
        processing_status = v_file.processing_status,
        uploaded_by_member_id = coalesce(v_file.uploaded_by_member_id, f.uploaded_by_member_id),
        archived_at = case
          when (v_values ->> 'archived')::boolean then coalesce(f.archived_at, now())
          else null
        end
      where f.id = v_id and f.study_id = p_study_id and f.version = v_version;
      get diagnostics v_count = row_count;

    elsif v_entity = 'research_enrichment' and v_kind = 'create' then
      v_enrichment := jsonb_populate_record(null::public.research_enrichments, v_values);
      insert into public.research_enrichments (
        id, study_id, group_sha256, member_sha256s, file_sha256s, mapper_variant,
        replaces_enrichment_id, stored_by_member_id
      ) values (
        v_id, p_study_id, v_enrichment.group_sha256, v_enrichment.member_sha256s,
        v_enrichment.file_sha256s, v_enrichment.mapper_variant,
        v_enrichment.replaces_enrichment_id, v_enrichment.stored_by_member_id
      );

    elsif v_entity = 'research_enrichment' and v_kind = 'update' then
      v_enrichment := jsonb_populate_record(null::public.research_enrichments, v_values);
      if jsonb_typeof(v_values -> 'archived') is distinct from 'boolean' then
        raise exception 'an export update states whether the record is archived'
          using errcode = '22023';
      end if;
      update public.research_enrichments as e set
        file_sha256s = v_enrichment.file_sha256s,
        archived_at = case
          when (v_values ->> 'archived')::boolean then coalesce(e.archived_at, now())
          else null
        end
      where e.id = v_id and e.study_id = p_study_id and e.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- acquisitions (0016)
    elsif v_entity = 'research_acquisition' and v_kind = 'create' then
      v_acquisition := jsonb_populate_record(null::public.research_acquisitions, v_values);
      insert into public.research_acquisitions (
        id, study_id, source_kind, evidence, recording_id, pupil_enrichment_id, archive_sha256,
        archive_bytes, found_count, stored_count, already_stored_count, failed_count, outcome,
        reason_code, acquired_by_member_id
      ) values (
        v_id, p_study_id, v_acquisition.source_kind, v_acquisition.evidence, v_acquisition.recording_id,
        v_acquisition.pupil_enrichment_id, v_acquisition.archive_sha256, v_acquisition.archive_bytes,
        v_acquisition.found_count, v_acquisition.stored_count, v_acquisition.already_stored_count,
        v_acquisition.failed_count, v_acquisition.outcome, v_acquisition.reason_code,
        v_acquisition.acquired_by_member_id
      );

    -- ---------------------------------------------------------------- scene videos (0018)
    elsif v_entity = 'scene_video' and v_kind = 'create' then
      -- A reservation. The guard sets the path, the member, the time and the status.
      insert into public.scene_videos (id, study_id, recording_id)
      values (v_id, p_study_id, (v_values ->> 'recording_id')::uuid);

    elsif v_entity = 'scene_video' and v_kind = 'update' then
      v_video := jsonb_populate_record(null::public.scene_videos, v_values);
      if jsonb_typeof(v_values -> 'archived') is distinct from 'boolean' then
        raise exception 'a scene video update states whether the record is archived'
          using errcode = '22023';
      end if;
      update public.scene_videos as v set
        upload_status = v_video.upload_status,
        byte_size = v_video.byte_size,
        crc32 = v_video.crc32,
        archived_at = case
          when (v_values ->> 'archived')::boolean then coalesce(v.archived_at, now())
          else null
        end
      where v.id = v_id and v.study_id = p_study_id and v.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- book packages (0019)
    elsif v_entity = 'book_package' and v_kind = 'create' then
      v_package := jsonb_populate_record(null::public.book_packages, v_values);
      if jsonb_typeof(coalesce(v_values -> 'parts', '[]'::jsonb)) <> 'array' then
        raise exception 'malformed operation values' using errcode = '22023';
      end if;
      -- A reservation with the complete manifest of its archives, in one transaction.
      -- The guards set the version, the paths, the member, the times and the status.
      insert into public.book_packages (
        id, study_id, edition_id, source_type, content_sha256, reference_image_ids, archive_count
      ) values (
        v_id, p_study_id, v_package.edition_id, v_package.source_type, v_package.content_sha256,
        v_package.reference_image_ids, v_package.archive_count
      );
      insert into public.book_package_parts (
        id, study_id, package_id, archive_number, archive_sha256, archive_byte_size, part_number,
        part_count, sha256, byte_size
      )
      select p.id, p_study_id, v_id, p.archive_number, p.archive_sha256, p.archive_byte_size,
        p.part_number, p.part_count, p.sha256, p.byte_size
      from jsonb_populate_recordset(
        null::public.book_package_parts, coalesce(v_values -> 'parts', '[]'::jsonb)) as p;

    elsif v_entity = 'book_package' and v_kind = 'update' then
      v_package := jsonb_populate_record(null::public.book_packages, v_values);
      if jsonb_typeof(v_values -> 'archived') is distinct from 'boolean' then
        raise exception 'a book package update states whether the record is archived'
          using errcode = '22023';
      end if;
      update public.book_packages as b set
        package_status = v_package.package_status,
        archived_at = case
          when (v_values ->> 'archived')::boolean then coalesce(b.archived_at, now())
          else null
        end
      where b.id = v_id and b.study_id = p_study_id and b.version = v_version;
      get diagnostics v_count = row_count;

    elsif v_entity = 'book_package_part' and v_kind = 'update' then
      v_part := jsonb_populate_record(null::public.book_package_parts, v_values);
      update public.book_package_parts as t set upload_status = v_part.upload_status
      where t.id = v_id and t.study_id = p_study_id and t.version = v_version;
      get diagnostics v_count = row_count;

    else
      raise exception 'unknown operation' using errcode = '22023';
    end if;

    -- An update or archive that changed no row: either someone else saved the
    -- record first (version conflict), or the record is not in this study.
    if v_kind in ('update', 'archive') and v_count = 0 then
      v_exists := case v_entity
        when 'participant' then exists (
          select 1 from public.participants as x where x.id = v_id and x.study_id = p_study_id)
        when 'session' then exists (
          select 1 from public.sessions as x where x.id = v_id and x.study_id = p_study_id)
        when 'condition' then exists (
          select 1 from public.experimental_conditions as x where x.id = v_id and x.study_id = p_study_id)
        when 'recording' then exists (
          select 1 from public.recordings as x where x.id = v_id and x.study_id = p_study_id)
        when 'questionnaire' then exists (
          select 1 from public.questionnaires as x where x.id = v_id and x.study_id = p_study_id)
        when 'task' then exists (
          select 1 from public.tasks as x where x.id = v_id and x.study_id = p_study_id)
        when 'page_turn_coding' then exists (
          select 1 from public.page_turn_codings as x where x.id = v_id and x.study_id = p_study_id)
        when 'h3_decision' then exists (
          select 1 from public.h3_decisions as x where x.id = v_id and x.study_id = p_study_id)
        when 'stimulus_edition' then exists (
          select 1 from public.stimulus_editions as x where x.id = v_id and x.study_id = p_study_id)
        when 'spread_segment' then exists (
          select 1 from public.spread_segments as x where x.id = v_id and x.study_id = p_study_id)
        when 'analysis_run' then exists (
          select 1 from public.analysis_runs as x where x.id = v_id and x.study_id = p_study_id)
        when 'analysis_label_assignment' then exists (
          select 1 from public.analysis_label_assignments as x where x.id = v_id and x.study_id = p_study_id)
        when 'analysis_reference_confirmation' then exists (
          select 1 from public.analysis_reference_confirmations as x where x.id = v_id and x.study_id = p_study_id)
        when 'analysis_coordinate_verification' then exists (
          select 1 from public.analysis_coordinate_verifications as x where x.id = v_id and x.study_id = p_study_id)
        when 'analysis_section_review' then exists (
          select 1 from public.analysis_section_reviews as x where x.id = v_id and x.study_id = p_study_id)
        when 'analysis_session_choice' then exists (
          select 1 from public.analysis_session_choices as x where x.id = v_id and x.study_id = p_study_id)
        when 'aoi_set' then exists (
          select 1 from public.aoi_sets as x where x.id = v_id and x.study_id = p_study_id)
        when 'research_file' then exists (
          select 1 from public.research_files as x where x.id = v_id and x.study_id = p_study_id)
        when 'research_enrichment' then exists (
          select 1 from public.research_enrichments as x where x.id = v_id and x.study_id = p_study_id)
        when 'research_acquisition' then exists (
          select 1 from public.research_acquisitions as x where x.id = v_id and x.study_id = p_study_id)
        when 'scene_video' then exists (
          select 1 from public.scene_videos as x where x.id = v_id and x.study_id = p_study_id)
        when 'book_package' then exists (
          select 1 from public.book_packages as x where x.id = v_id and x.study_id = p_study_id)
        when 'book_package_part' then exists (
          select 1 from public.book_package_parts as x where x.id = v_id and x.study_id = p_study_id)
        else false
      end;
      if v_exists then
        raise exception 'version conflict: the record was changed by someone else'
          using errcode = 'RLC01', detail = v_entity || ':' || v_id::text;
      end if;
      raise exception 'record not found in this study'
        using errcode = 'RLN01', detail = v_entity || ':' || v_id::text;
    end if;
  end loop;
end;
$$;

comment on function public.save_study_changes(uuid, jsonb) is
  'Applies the rows of one user action in one transaction, under the caller''s own rights (RLS). Create, update and archive only; versioned updates. 0007: recorded_at on create, condition_id on update. 0008: page-turn codings. 0009: classification review of recordings. 0010: page-turn observations (coding version 2) and H3 decisions. 0011: stimulus editions, reference image revisions (create only) and spread segments. 0012: analysis runs, source files and AOI versions (create only), label assignments, reference confirmations, section reviews, session choices and analysis exports (create only, administrators while enabled). 0013: AOI geometry sets of reference images (versioned: draft, reviewed, approved, superseded). 0014: measurement source of analysis runs, coordinate verifications (create and withdraw) and the local AOI provenance of section reviews. 0015: research files (reservation, confirmation and state) and stored enrichment exports. 0016: acquisitions from Pupil Cloud (create only). 0018: private copies of scene videos (reservation, confirmation and state). 0019: book packages (manifest, confirmation of parts, completion).';

-- CREATE OR REPLACE keeps the existing privileges; they are stated again so
-- that this file is correct on its own.
revoke all on function public.save_study_changes(uuid, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.save_study_changes(uuid, jsonb) to authenticated;

notify pgrst, 'reload schema';

-- ############################################################################
-- ## 0020_spread_decisions_and_operational_exports.sql
-- ############################################################################

-- Reading Lab – migration 0020: spread decisions and operational exports.
--
-- Phase 21A shows which spreads of an assigned book were presented, mapped,
-- verified and approved. Until now only a presentation could be documented (a
-- segment of the spread timeline). This migration adds:
--   * public.spread_decisions: an explicit decision of a member that one spread
--     was presented, was not presented, or is excluded from the coverage of one
--     experimental condition. Append-only: a changed decision is a new
--     revision, "withdrawn" returns the spread to undecided, and nothing is
--     updated or deleted. A decision changes no gaze total, approval or
--     eligibility;
--   * the save function: one more record type (create only);
--   * four operational files in the list of recordable export files. They are
--     never recorded together with a primary research file or an exploratory one.
--
-- Run after 0019. No existing row, privilege, policy or switch is changed, and
-- no preflight query is needed. The application works without this migration:
-- decisions and the operational export are then shown as not available.


create table public.spread_decisions (
  id uuid primary key default gen_random_uuid(),
  study_id uuid not null references public.studies (id),
  condition_id uuid not null,
  edition_id uuid not null,
  -- The position of the spread in the edition (reference_images.sequence_position).
  sequence_position integer not null,
  -- 1, 2, ... for one spread of one condition. The highest revision applies.
  revision integer not null,
  decision text not null,
  reason_code text,
  decided_by_member_id uuid not null,
  decided_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  created_by uuid references public.profiles (id),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles (id),
  version integer not null default 1,
  constraint spread_decisions_condition_fkey
    foreign key (study_id, condition_id)
    references public.experimental_conditions (study_id, id),
  constraint spread_decisions_edition_fkey
    foreign key (study_id, edition_id)
    references public.stimulus_editions (study_id, id),
  constraint spread_decisions_decided_by_fkey
    foreign key (study_id, decided_by_member_id)
    references public.study_members (study_id, id),
  constraint spread_decisions_position_valid check (sequence_position between 1 and 999),
  constraint spread_decisions_revision_valid check (revision between 1 and 9999),
  constraint spread_decisions_decision_valid
    check (decision in ('presented', 'not_presented', 'excluded', 'withdrawn')),
  -- A reason is required exactly where a spread leaves the expected set.
  constraint spread_decisions_reason_valid check (
    (decision in ('presented', 'withdrawn') and reason_code is null)
    or (decision = 'not_presented' and reason_code is not null and reason_code in
        ('reading_ended_early', 'pages_turned_together', 'spread_skipped', 'other'))
    or (decision = 'excluded' and reason_code is not null and reason_code in
        ('recording_fault', 'mapping_not_possible', 'protocol_deviation', 'other'))
  ),
  constraint spread_decisions_version_positive check (version >= 1),
  constraint spread_decisions_study_id_id_key unique (study_id, id),
  constraint spread_decisions_revision_unique
    unique (study_id, condition_id, edition_id, sequence_position, revision)
);

comment on table public.spread_decisions is
  'Explicit decisions of members about one spread of one experimental condition: presented, not presented, excluded or withdrawn. Append-only; the highest revision applies. Codes only, no free text. Never changes a measurement.';

create index spread_decisions_edition_idx on public.spread_decisions (study_id, edition_id);

create function private.guard_spread_decision()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_is_api_request boolean := current_user in ('authenticated', 'anon');
  v_last integer;
begin
  if tg_op = 'UPDATE' then
    raise exception 'a spread decision does not change: a new revision is recorded'
      using errcode = '42501';
  end if;
  new.decided_at := now();

  if not exists (
    select 1 from public.reference_images as i
    where i.study_id = new.study_id and i.edition_id = new.edition_id
      and i.sequence_position = new.sequence_position and i.image_kind = 'spread'
  ) then
    raise exception 'a spread decision names a spread of the edition' using errcode = '23514';
  end if;
  if not exists (
    select 1 from public.experimental_conditions as c
    where c.study_id = new.study_id and c.id = new.condition_id
      and c.condition_type <> 'fictional_script'
  ) then
    raise exception 'a spread decision belongs to a shared-reading condition' using errcode = '23514';
  end if;

  select max(d.revision) into v_last from public.spread_decisions as d
  where d.study_id = new.study_id and d.condition_id = new.condition_id
    and d.edition_id = new.edition_id and d.sequence_position = new.sequence_position;
  if new.revision <> coalesce(v_last, 0) + 1 then
    -- Someone else recorded a decision first (or the client is out of date).
    raise exception 'another decision of this spread was recorded' using errcode = '23505';
  end if;
  if new.decision = 'withdrawn' and v_last is null then
    raise exception 'there is no decision to withdraw' using errcode = '23514';
  end if;

  if v_is_api_request and not exists (
    select 1 from public.study_members as m
    where m.study_id = new.study_id
      and m.id = new.decided_by_member_id
      and m.user_id = (select auth.uid())
      and m.status = 'active'
  ) then
    raise exception 'a spread decision is recorded by the signed-in member' using errcode = '42501';
  end if;
  return new;
end;
$$;

revoke all on function private.guard_spread_decision() from public, anon, authenticated;

alter table public.spread_decisions enable row level security;

create trigger spread_decisions_20_guard before insert or update on public.spread_decisions
  for each row execute function private.guard_spread_decision();
create trigger spread_decisions_90_stamp before insert or update on public.spread_decisions
  for each row execute function private.stamp_row();
create trigger spread_decisions_audit after insert or update or delete on public.spread_decisions
  for each row execute function private.write_audit();

create policy spread_decisions_select_member on public.spread_decisions
  for select to authenticated
  using (study_id = any ((select private.readable_study_ids())::uuid[]));
create policy spread_decisions_insert_writer on public.spread_decisions
  for insert to authenticated
  with check (study_id = any ((select private.writable_study_ids())::uuid[]));

revoke all on table public.spread_decisions from public, anon, authenticated, service_role;
grant select, insert on table public.spread_decisions to authenticated;
grant select, insert on table public.spread_decisions to service_role;

-- ---------------------------------------------------------------- export files

alter table public.analysis_exports drop constraint analysis_exports_files_valid;

alter table public.analysis_exports add constraint analysis_exports_files_valid check (
  cardinality(file_names) between 1 and 14
  and cardinality(file_sha256s) = cardinality(file_names)
  and cardinality(file_row_counts) = cardinality(file_names)
  and array_position(file_names, null) is null
  and array_position(file_row_counts, null) is null
  and file_names <@ array[
    'H1_Paired_T_Test.csv', 'H2_Multiple_Regression.csv', 'H3_Binomial_Test.csv',
    'Daniel_Test_Master.csv', 'Exclusions.csv', 'Data_Dictionary.csv',
    'Recording_Metrics.csv', 'Spread_Metrics.csv', 'Analysis_Manifest.json',
    'Fixations.csv', 'AOI_Metrics.csv', 'Recording_Quality.csv',
    'Measurement_Provenance.csv', 'Fixation_Data_Dictionary.csv',
    'Exploratory_Fixations.csv', 'Exploratory_AOI_Metrics.csv',
    'Exploratory_Raw_Fixations.csv', 'Quality_Control_Fixations.csv',
    'Research_Coverage.csv', 'Participant_Readiness.csv',
    'Enrichment_Inventory.csv', 'Outstanding_Findings.csv'
  ]::text[]
  and not (
    file_names && array[
      'H1_Paired_T_Test.csv', 'H2_Multiple_Regression.csv', 'H3_Binomial_Test.csv',
      'Daniel_Test_Master.csv', 'Exclusions.csv', 'Data_Dictionary.csv',
      'Recording_Metrics.csv', 'Spread_Metrics.csv', 'Fixations.csv', 'AOI_Metrics.csv'
    ]::text[]
    and file_names && array[
      'Exploratory_Fixations.csv', 'Exploratory_AOI_Metrics.csv',
      'Exploratory_Raw_Fixations.csv', 'Quality_Control_Fixations.csv'
    ]::text[]
  )
  -- The operational files are recorded with the manifest only.
  and (
    not file_names && array[
      'Research_Coverage.csv', 'Participant_Readiness.csv',
      'Enrichment_Inventory.csv', 'Outstanding_Findings.csv'
    ]::text[]
    or file_names <@ array[
      'Research_Coverage.csv', 'Participant_Readiness.csv',
      'Enrichment_Inventory.csv', 'Outstanding_Findings.csv', 'Analysis_Manifest.json'
    ]::text[]
  )
  and array_to_string(file_sha256s, ',') ~ '^[0-9a-f]{64}(,[0-9a-f]{64})*$'
  and 0 <= all (file_row_counts)
);

comment on column public.analysis_exports.file_names is
  'Files of the export. Names beginning with Exploratory or Quality_Control are not primary research exports and are never recorded together with one. Research_Coverage, Participant_Readiness, Enrichment_Inventory and Outstanding_Findings are operational files, recorded with the manifest only.';

-- ---------------------------------------------------------------- save function

create or replace function public.save_study_changes(p_study_id uuid, p_operations jsonb)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  c_max_operations constant integer := 2000;
  v_op jsonb;
  v_entity text;
  v_kind text;
  v_id uuid;
  v_version integer;
  v_values jsonb;
  v_count integer;
  v_exists boolean;
  v_created_sessions uuid[] := '{}';
  v_participant public.participants;
  v_session public.sessions;
  v_condition public.experimental_conditions;
  v_recording public.recordings;
  v_questionnaire public.questionnaires;
  v_task public.tasks;
  v_coding public.page_turn_codings;
  v_decision public.h3_decisions;
  v_edition public.stimulus_editions;
  v_image public.reference_images;
  v_segment public.spread_segments;
  v_run public.analysis_runs;
  v_source public.analysis_source_files;
  v_aoi public.analysis_aoi_versions;
  v_label public.analysis_label_assignments;
  v_confirmation public.analysis_reference_confirmations;
  v_review public.analysis_section_reviews;
  v_choice public.analysis_session_choices;
  v_export public.analysis_exports;
  v_aoi_set public.aoi_sets;
  v_verification public.analysis_coordinate_verifications;
  v_file public.research_files;
  v_enrichment public.research_enrichments;
  v_acquisition public.research_acquisitions;
  v_video public.scene_videos;
  v_package public.book_packages;
  v_part public.book_package_parts;
  v_spread public.spread_decisions;
begin
  if p_study_id is null or p_operations is null or jsonb_typeof(p_operations) <> 'array' then
    raise exception 'malformed change set' using errcode = '22023';
  end if;
  if jsonb_array_length(p_operations) = 0 or jsonb_array_length(p_operations) > c_max_operations then
    raise exception 'a change set holds between 1 and % operations', c_max_operations
      using errcode = '22023';
  end if;

  -- The role comes from the membership in the database, never from the request.
  if not (p_study_id = any ((select private.writable_study_ids())::uuid[])) then
    raise exception 'no write access to this study' using errcode = '42501';
  end if;

  for v_op in select o.value from jsonb_array_elements(p_operations) as o loop
    if jsonb_typeof(v_op) <> 'object' then
      raise exception 'malformed operation' using errcode = '22023';
    end if;
    v_entity := v_op ->> 'entity';
    v_kind := v_op ->> 'kind';
    v_id := (v_op ->> 'id')::uuid;
    v_version := (v_op ->> 'version')::integer;
    v_values := coalesce(v_op -> 'values', '{}'::jsonb);
    if jsonb_typeof(v_values) <> 'object' then
      raise exception 'malformed operation values' using errcode = '22023';
    end if;
    if v_kind in ('update', 'archive') and (v_id is null or v_version is null) then
      raise exception 'an update names the record and the version it was based on'
        using errcode = '22023';
    end if;
    if v_kind = 'create' and v_id is null then
      raise exception 'a new record needs an identifier' using errcode = '22023';
    end if;

    v_count := null;

    -- ---------------------------------------------------------------- participants
    if v_entity = 'participant' and v_kind = 'create' then
      v_participant := jsonb_populate_record(null::public.participants, v_values);
      insert into public.participants (
        id, study_id, role, participant_code, dyad_code, family_code, sex,
        language_exposure, status, registered_on
      ) values (
        v_id, p_study_id, v_participant.role, v_participant.participant_code,
        v_participant.dyad_code, v_participant.family_code, v_participant.sex,
        v_participant.language_exposure, v_participant.status, v_participant.registered_on
      );

    elsif v_entity = 'participant' and v_kind = 'update' then
      v_participant := jsonb_populate_record(null::public.participants, v_values);
      if jsonb_typeof(v_values -> 'archived') is distinct from 'boolean' then
        raise exception 'a participant update states whether the record is archived'
          using errcode = '22023';
      end if;
      update public.participants as p set
        participant_code = v_participant.participant_code,
        family_code = v_participant.family_code,
        sex = v_participant.sex,
        language_exposure = v_participant.language_exposure,
        status = v_participant.status,
        registered_on = v_participant.registered_on,
        -- The archive guard sets the time and actor and requires an administrator
        -- when the archive state changes.
        archived_at = case
          when (v_values ->> 'archived')::boolean then coalesce(p.archived_at, now())
          else null
        end
      where p.id = v_id and p.study_id = p_study_id and p.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- sessions
    elsif v_entity = 'session' and v_kind = 'create' then
      v_session := jsonb_populate_record(null::public.sessions, v_values);
      -- The three expected condition rows are created by the trigger of 0001.
      insert into public.sessions (
        id, study_id, participant_id, sequence_number, status, experiment_date, age_months,
        researcher_member_id, protocol_version, assigned_order, participation,
        completion_reason, interruption_reasons
      ) values (
        v_id, p_study_id, v_session.participant_id, v_session.sequence_number, v_session.status,
        v_session.experiment_date, v_session.age_months, v_session.researcher_member_id,
        v_session.protocol_version, v_session.assigned_order, v_session.participation,
        v_session.completion_reason, v_session.interruption_reasons
      );
      v_created_sessions := v_created_sessions || v_id;

    elsif v_entity = 'session' and v_kind = 'update' then
      v_session := jsonb_populate_record(null::public.sessions, v_values);
      update public.sessions as s set
        status = v_session.status,
        experiment_date = v_session.experiment_date,
        age_months = v_session.age_months,
        researcher_member_id = v_session.researcher_member_id,
        protocol_version = v_session.protocol_version,
        assigned_order = v_session.assigned_order,
        participation = v_session.participation,
        completion_reason = v_session.completion_reason,
        interruption_reasons = v_session.interruption_reasons
      where s.id = v_id and s.study_id = p_study_id and s.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- conditions
    elsif v_entity = 'condition' and v_kind = 'update' then
      v_condition := jsonb_populate_record(null::public.experimental_conditions, v_values);
      update public.experimental_conditions as c set
        story_id = v_condition.story_id,
        printed_language = v_condition.printed_language,
        presentation_order = v_condition.presentation_order,
        participation = v_condition.participation,
        spreads_presented = v_condition.spreads_presented,
        interruption_reason = v_condition.interruption_reason
      where c.id = v_id and c.study_id = p_study_id and c.version = v_version;
      get diagnostics v_count = row_count;

    elsif v_entity = 'condition' and v_kind = 'initialize' then
      -- The observed values of a condition of a session created earlier in this
      -- same change set. The row was created by the database a moment ago, so it
      -- is identified by session and type instead of by a version.
      v_condition := jsonb_populate_record(null::public.experimental_conditions, v_values);
      if v_condition.session_id is null or not (v_condition.session_id = any (v_created_sessions)) then
        raise exception 'conditions can be initialised only for a session created in the same change set'
          using errcode = '22023';
      end if;
      update public.experimental_conditions as c set
        story_id = v_condition.story_id,
        printed_language = v_condition.printed_language,
        presentation_order = v_condition.presentation_order,
        participation = v_condition.participation,
        spreads_presented = v_condition.spreads_presented,
        interruption_reason = v_condition.interruption_reason
      where c.study_id = p_study_id
        and c.session_id = v_condition.session_id
        and c.condition_type = v_condition.condition_type;
      get diagnostics v_count = row_count;
      if v_count <> 1 then
        raise exception 'unknown condition type' using errcode = '22023';
      end if;

    -- ---------------------------------------------------------------- recordings
    elsif v_entity = 'recording' and v_kind = 'create' then
      v_recording := jsonb_populate_record(null::public.recordings, v_values);
      -- 0009: a create without a classification (for example from the Edge
      -- Function pupil-sync-recordings of Phase 10A) is "pending".
      insert into public.recordings (
        id, study_id, session_id, condition_id, pupil_cloud_recording_id, recorded_at,
        duration_seconds, availability, quality_review, mapping_status, aoi_status,
        quality_flags, classification_status, observed_story_id, observed_printed_language
      ) values (
        v_id, p_study_id, v_recording.session_id, v_recording.condition_id,
        v_recording.pupil_cloud_recording_id, v_recording.recorded_at,
        v_recording.duration_seconds, v_recording.availability, v_recording.quality_review,
        v_recording.mapping_status, v_recording.aoi_status, v_recording.quality_flags,
        coalesce(v_recording.classification_status, 'pending'),
        v_recording.observed_story_id, v_recording.observed_printed_language
      );

    elsif v_entity = 'recording' and v_kind = 'update' then
      v_recording := jsonb_populate_record(null::public.recordings, v_values);
      -- 0007: an update states the condition explicitly (NULL = not classified),
      -- so that a payload without the key cannot clear a classification.
      if not (v_values ? 'condition_id') then
        raise exception 'a recording update states its condition' using errcode = '22023';
      end if;
      -- The session and the start time stay as created; the composite foreign
      -- key keeps the condition in the session of the recording.
      update public.recordings as r set
        condition_id = v_recording.condition_id,
        pupil_cloud_recording_id = v_recording.pupil_cloud_recording_id,
        duration_seconds = v_recording.duration_seconds,
        availability = v_recording.availability,
        quality_review = v_recording.quality_review,
        mapping_status = v_recording.mapping_status,
        aoi_status = v_recording.aoi_status,
        quality_flags = v_recording.quality_flags,
        -- 0009: the classification review is written only when the update states
        -- it, all three columns together; an update without it (an earlier
        -- build) keeps them as they are. The check constraint
        -- recordings_classification_consistent keeps them consistent with the
        -- condition.
        classification_status = case when v_values ? 'classification_status'
          then v_recording.classification_status else r.classification_status end,
        observed_story_id = case when v_values ? 'classification_status'
          then v_recording.observed_story_id else r.observed_story_id end,
        observed_printed_language = case when v_values ? 'classification_status'
          then v_recording.observed_printed_language else r.observed_printed_language end
      where r.id = v_id and r.study_id = p_study_id and r.version = v_version;
      get diagnostics v_count = row_count;

    elsif v_entity = 'recording' and v_kind = 'archive' then
      -- Removing a recording reference keeps the row: it is archived, which only
      -- an administrator may do (archive guard).
      update public.recordings as r set archived_at = now()
      where r.id = v_id and r.study_id = p_study_id and r.version = v_version
        and r.archived_at is null;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- questionnaires
    elsif v_entity = 'questionnaire' and v_kind = 'create' then
      v_questionnaire := jsonb_populate_record(null::public.questionnaires, v_values);
      insert into public.questionnaires (
        id, study_id, participant_id, session_id, questionnaire_type, questionnaire_version,
        status, completed_on, vocabulary_score, grammatical_complexity_score, language_use_score
      ) values (
        v_id, p_study_id, v_questionnaire.participant_id, v_questionnaire.session_id,
        v_questionnaire.questionnaire_type, v_questionnaire.questionnaire_version,
        v_questionnaire.status, v_questionnaire.completed_on, v_questionnaire.vocabulary_score,
        v_questionnaire.grammatical_complexity_score, v_questionnaire.language_use_score
      );

    elsif v_entity = 'questionnaire' and v_kind = 'update' then
      v_questionnaire := jsonb_populate_record(null::public.questionnaires, v_values);
      update public.questionnaires as q set
        questionnaire_version = v_questionnaire.questionnaire_version,
        status = v_questionnaire.status,
        completed_on = v_questionnaire.completed_on,
        vocabulary_score = v_questionnaire.vocabulary_score,
        grammatical_complexity_score = v_questionnaire.grammatical_complexity_score,
        language_use_score = v_questionnaire.language_use_score
      where q.id = v_id and q.study_id = p_study_id and q.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- tasks
    elsif v_entity = 'task' and v_kind = 'create' then
      v_task := jsonb_populate_record(null::public.tasks, v_values);
      insert into public.tasks (
        id, study_id, title, category, status, due_on, assignee_member_id, participant_id,
        recording_id
      ) values (
        v_id, p_study_id, v_task.title, v_task.category, v_task.status, v_task.due_on,
        v_task.assignee_member_id, v_task.participant_id, v_task.recording_id
      );

    elsif v_entity = 'task' and v_kind = 'update' then
      v_task := jsonb_populate_record(null::public.tasks, v_values);
      update public.tasks as t set
        title = v_task.title,
        category = v_task.category,
        status = v_task.status,
        due_on = v_task.due_on,
        assignee_member_id = v_task.assignee_member_id,
        participant_id = v_task.participant_id,
        recording_id = v_task.recording_id
      where t.id = v_id and t.study_id = p_study_id and t.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- page-turn codings (0008)
    elsif v_entity = 'page_turn_coding' and v_kind = 'create' then
      v_coding := jsonb_populate_record(null::public.page_turn_codings, v_values);
      -- 0010: start_captured and assistance (coding version 2). reviewed_at is
      -- set by the review guard, never by the request.
      insert into public.page_turn_codings (
        id, study_id, condition_id, recording_id, direction, presented_open_at_middle,
        first_turn_time_ms, coder_member_id, coding_version, coded_on, start_captured,
        assistance
      ) values (
        v_id, p_study_id, v_coding.condition_id, v_coding.recording_id, v_coding.direction,
        v_coding.presented_open_at_middle, v_coding.first_turn_time_ms, v_coding.coder_member_id,
        v_coding.coding_version, v_coding.coded_on, v_coding.start_captured, v_coding.assistance
      );

    elsif v_entity = 'page_turn_coding' and v_kind = 'update' then
      v_coding := jsonb_populate_record(null::public.page_turn_codings, v_values);
      if jsonb_typeof(v_values -> 'archived') is distinct from 'boolean' then
        raise exception 'a page-turn coding update states whether the record is archived'
          using errcode = '22023';
      end if;
      -- The condition and the coding version stay as created (protect trigger).
      update public.page_turn_codings as k set
        recording_id = v_coding.recording_id,
        direction = v_coding.direction,
        presented_open_at_middle = v_coding.presented_open_at_middle,
        first_turn_time_ms = v_coding.first_turn_time_ms,
        coder_member_id = v_coding.coder_member_id,
        coded_on = v_coding.coded_on,
        -- 0010: written only when the update states them (an earlier build keeps
        -- them); the check constraint requires them from coding version 2.
        start_captured = case when v_values ? 'start_captured'
          then v_coding.start_captured else k.start_captured end,
        assistance = case when v_values ? 'assistance'
          then v_coding.assistance else k.assistance end,
        -- The archive guard sets the time and actor and requires an administrator
        -- when the archive state changes.
        archived_at = case
          when (v_values ->> 'archived')::boolean then coalesce(k.archived_at, now())
          else null
        end
      where k.id = v_id and k.study_id = p_study_id and k.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- H3 decisions (0010)
    elsif v_entity = 'h3_decision' and v_kind = 'create' then
      v_decision := jsonb_populate_record(null::public.h3_decisions, v_values);
      -- decided_at is set by the guard; decided_by_member_id must be the caller.
      insert into public.h3_decisions (
        id, study_id, participant_id, outcome, coding_id, reason, decided_by_member_id
      ) values (
        v_id, p_study_id, v_decision.participant_id, v_decision.outcome, v_decision.coding_id,
        v_decision.reason, v_decision.decided_by_member_id
      );

    elsif v_entity = 'h3_decision' and v_kind = 'update' then
      v_decision := jsonb_populate_record(null::public.h3_decisions, v_values);
      if jsonb_typeof(v_values -> 'archived') is distinct from 'boolean' then
        raise exception 'an H3 decision update states whether the record is archived'
          using errcode = '22023';
      end if;
      -- The child stays as created (protect trigger). A correction is a new
      -- decision of the caller, at the time of the save.
      update public.h3_decisions as d set
        outcome = v_decision.outcome,
        coding_id = v_decision.coding_id,
        reason = v_decision.reason,
        decided_by_member_id = v_decision.decided_by_member_id,
        archived_at = case
          when (v_values ->> 'archived')::boolean then coalesce(d.archived_at, now())
          else null
        end
      where d.id = v_id and d.study_id = p_study_id and d.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- stimulus editions (0011)
    elsif v_entity = 'stimulus_edition' and v_kind = 'create' then
      v_edition := jsonb_populate_record(null::public.stimulus_editions, v_values);
      insert into public.stimulus_editions (
        id, study_id, story_id, printed_language, edition_code
      ) values (
        v_id, p_study_id, v_edition.story_id, v_edition.printed_language, v_edition.edition_code
      );

    elsif v_entity = 'stimulus_edition' and v_kind = 'update' then
      if jsonb_typeof(v_values -> 'archived') is distinct from 'boolean' then
        raise exception 'an edition update states whether the record is archived'
          using errcode = '22023';
      end if;
      -- The story, language and code stay as created (protect trigger); only the
      -- archive state changes, which the archive guard allows administrators only.
      update public.stimulus_editions as e set
        archived_at = case
          when (v_values ->> 'archived')::boolean then coalesce(e.archived_at, now())
          else null
        end
      where e.id = v_id and e.study_id = p_study_id and e.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- reference images (0011)
    elsif v_entity = 'reference_image' and v_kind = 'create' then
      -- A revision is created only; there is no update branch. Metadata and the
      -- SHA-256 only: no image, file name or path is ever sent.
      v_image := jsonb_populate_record(null::public.reference_images, v_values);
      insert into public.reference_images (
        id, study_id, edition_id, sequence_position, image_kind, revision, content_sha256,
        width_px, height_px, byte_size, page_label
      ) values (
        v_id, p_study_id, v_image.edition_id, v_image.sequence_position, v_image.image_kind,
        v_image.revision, v_image.content_sha256, v_image.width_px, v_image.height_px,
        v_image.byte_size, v_image.page_label
      );

    -- ---------------------------------------------------------------- spread segments (0011)
    elsif v_entity = 'spread_segment' and v_kind = 'create' then
      v_segment := jsonb_populate_record(null::public.spread_segments, v_values);
      -- reviewed_at is set by the guard; reviewer_member_id must be the caller.
      -- The timebase is fixed (scene_video_ms) and not taken from the request.
      insert into public.spread_segments (
        id, study_id, recording_id, reference_image_id, start_ms, end_ms, reviewer_member_id
      ) values (
        v_id, p_study_id, v_segment.recording_id, v_segment.reference_image_id,
        v_segment.start_ms, v_segment.end_ms, v_segment.reviewer_member_id
      );

    elsif v_entity = 'spread_segment' and v_kind = 'update' then
      v_segment := jsonb_populate_record(null::public.spread_segments, v_values);
      if jsonb_typeof(v_values -> 'archived') is distinct from 'boolean' then
        raise exception 'a segment update states whether the record is archived'
          using errcode = '22023';
      end if;
      -- The recording stays as created (protect trigger). A correction is a
      -- review of the caller, at the time of the save.
      update public.spread_segments as g set
        reference_image_id = v_segment.reference_image_id,
        start_ms = v_segment.start_ms,
        end_ms = v_segment.end_ms,
        reviewer_member_id = v_segment.reviewer_member_id,
        archived_at = case
          when (v_values ->> 'archived')::boolean then coalesce(g.archived_at, now())
          else null
        end
      where g.id = v_id and g.study_id = p_study_id and g.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- analysis runs (0012)
    elsif v_entity = 'analysis_run' and v_kind = 'create' then
      v_run := jsonb_populate_record(null::public.analysis_runs, v_values);
      -- decided_at is set by the guard; decided_by_member_id must be the caller.
      insert into public.analysis_runs (
        id, study_id, code, duration_unit, start_unit, metrics_unit, fixation_columns,
        metrics_columns, cdi_scoring_verified, measurement_source, decided_by_member_id
      ) values (
        v_id, p_study_id, v_run.code, v_run.duration_unit, v_run.start_unit, v_run.metrics_unit,
        coalesce(v_run.fixation_columns, '{}'::jsonb), coalesce(v_run.metrics_columns, '{}'::jsonb),
        coalesce(v_run.cdi_scoring_verified, false), v_run.measurement_source, v_run.decided_by_member_id
      );

    elsif v_entity = 'analysis_run' and v_kind = 'update' then
      v_run := jsonb_populate_record(null::public.analysis_runs, v_values);
      if jsonb_typeof(v_values -> 'archived') is distinct from 'boolean' then
        raise exception 'an analysis run update states whether the record is archived'
          using errcode = '22023';
      end if;
      -- The code and the measurement source stay as created (protect trigger).
      -- The archive guard requires an
      -- administrator when the archive state changes.
      update public.analysis_runs as a set
        duration_unit = v_run.duration_unit,
        start_unit = v_run.start_unit,
        metrics_unit = v_run.metrics_unit,
        fixation_columns = coalesce(v_run.fixation_columns, '{}'::jsonb),
        metrics_columns = coalesce(v_run.metrics_columns, '{}'::jsonb),
        cdi_scoring_verified = coalesce(v_run.cdi_scoring_verified, false),
        decided_by_member_id = v_run.decided_by_member_id,
        archived_at = case
          when (v_values ->> 'archived')::boolean then coalesce(a.archived_at, now())
          else null
        end
      where a.id = v_id and a.study_id = p_study_id and a.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- analysis source files (0012)
    elsif v_entity = 'analysis_source_file' and v_kind = 'create' then
      -- Created only: a recorded file never changes. Hash, kind, size and rows only.
      v_source := jsonb_populate_record(null::public.analysis_source_files, v_values);
      insert into public.analysis_source_files (
        id, study_id, run_id, sha256, file_kind, byte_size, row_count, group_sha256,
        decided_by_member_id
      ) values (
        v_id, p_study_id, v_source.run_id, v_source.sha256, v_source.file_kind, v_source.byte_size,
        v_source.row_count, v_source.group_sha256, v_source.decided_by_member_id
      );

    -- ---------------------------------------------------------------- AOI versions (0012)
    elsif v_entity = 'analysis_aoi_version' and v_kind = 'create' then
      -- Created only: a changed AOI definition is a new version.
      v_aoi := jsonb_populate_record(null::public.analysis_aoi_versions, v_values);
      insert into public.analysis_aoi_versions (
        id, study_id, reference_image_id, code, decided_by_member_id
      ) values (
        v_id, p_study_id, v_aoi.reference_image_id, v_aoi.code, v_aoi.decided_by_member_id
      );

    -- ---------------------------------------------------------------- label assignments (0012)
    elsif v_entity = 'analysis_label_assignment' and v_kind = 'create' then
      v_label := jsonb_populate_record(null::public.analysis_label_assignments, v_values);
      insert into public.analysis_label_assignments (
        id, study_id, run_id, label_kind, label_sha256, assignment, decided_by_member_id
      ) values (
        v_id, p_study_id, v_label.run_id, v_label.label_kind, v_label.label_sha256,
        v_label.assignment, v_label.decided_by_member_id
      );

    elsif v_entity = 'analysis_label_assignment' and v_kind = 'update' then
      v_label := jsonb_populate_record(null::public.analysis_label_assignments, v_values);
      -- The run, kind and label stay as created (protect trigger).
      update public.analysis_label_assignments as l set
        assignment = v_label.assignment,
        decided_by_member_id = v_label.decided_by_member_id
      where l.id = v_id and l.study_id = p_study_id and l.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- reference confirmations (0012)
    elsif v_entity = 'analysis_reference_confirmation' and v_kind = 'create' then
      v_confirmation := jsonb_populate_record(null::public.analysis_reference_confirmations, v_values);
      insert into public.analysis_reference_confirmations (
        id, study_id, run_id, group_sha256, reference_image_id, basis, export_image_sha256,
        decided_by_member_id
      ) values (
        v_id, p_study_id, v_confirmation.run_id, v_confirmation.group_sha256,
        v_confirmation.reference_image_id, v_confirmation.basis, v_confirmation.export_image_sha256,
        v_confirmation.decided_by_member_id
      );

    elsif v_entity = 'analysis_reference_confirmation' and v_kind = 'update' then
      v_confirmation := jsonb_populate_record(null::public.analysis_reference_confirmations, v_values);
      -- The run and the folder stay as created (protect trigger).
      update public.analysis_reference_confirmations as f set
        reference_image_id = v_confirmation.reference_image_id,
        basis = v_confirmation.basis,
        export_image_sha256 = v_confirmation.export_image_sha256,
        decided_by_member_id = v_confirmation.decided_by_member_id
      where f.id = v_id and f.study_id = p_study_id and f.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- coordinate verifications (0014)
    elsif v_entity = 'analysis_coordinate_verification' and v_kind = 'create' then
      v_verification := jsonb_populate_record(null::public.analysis_coordinate_verifications, v_values);
      insert into public.analysis_coordinate_verifications (
        id, study_id, run_id, group_sha256, reference_image_id, library_image_sha256,
        export_image_sha256, image_width_px, image_height_px, dimension_basis, source_format,
        coordinate_convention, check_codes, known_points, decided_by_member_id
      ) values (
        v_id, p_study_id, v_verification.run_id, v_verification.group_sha256,
        v_verification.reference_image_id, v_verification.library_image_sha256,
        v_verification.export_image_sha256, v_verification.image_width_px,
        v_verification.image_height_px, v_verification.dimension_basis,
        v_verification.source_format, v_verification.coordinate_convention,
        v_verification.check_codes, v_verification.known_points,
        v_verification.decided_by_member_id
      );

    elsif v_entity = 'analysis_coordinate_verification' and v_kind = 'update' then
      v_verification := jsonb_populate_record(null::public.analysis_coordinate_verifications, v_values);
      -- A verification is only withdrawn; everything else stays as recorded.
      update public.analysis_coordinate_verifications as c set
        withdrawn_by_member_id = v_verification.withdrawn_by_member_id
      where c.id = v_id and c.study_id = p_study_id and c.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- section reviews (0012, 0014)
    elsif v_entity = 'analysis_section_review' and v_kind = 'create' then
      v_review := jsonb_populate_record(null::public.analysis_section_reviews, v_values);
      insert into public.analysis_section_reviews (
        id, study_id, run_id, section_sha256, logical_sha256, origin, group_sha256, recording_id,
        session_id, condition_id, printed_language, decision, reason_code, reference_image_id,
        aoi_version_id, source_file_sha256s, label_sha256s, context_sha256, configuration_sha256,
        data_sha256, row_count, quarantined_row_count, print_ms, print_count, illustration_ms,
        illustration_count, other_print_ms, other_print_count, other_page_ms, other_page_count,
        off_book_ms, off_book_count, mapping_missing_ms, mapping_missing_count, unknown_ms,
        unknown_count, flag_codes, quarantine_codes, measurement_source, aoi_set_id,
        aoi_set_version, aoi_geometry_sha256, aoi_image_sha256, coordinate_verification_id,
        classification_algorithm, ignore_ms, ignore_count, outside_all_aois_ms,
        outside_all_aois_count, decided_by_member_id
      ) values (
        v_id, p_study_id, v_review.run_id, v_review.section_sha256, v_review.logical_sha256,
        v_review.origin, v_review.group_sha256, v_review.recording_id, v_review.session_id,
        v_review.condition_id, v_review.printed_language, v_review.decision, v_review.reason_code,
        v_review.reference_image_id, v_review.aoi_version_id, v_review.source_file_sha256s,
        coalesce(v_review.label_sha256s, '{}'), v_review.context_sha256,
        v_review.configuration_sha256, v_review.data_sha256, v_review.row_count,
        v_review.quarantined_row_count, v_review.print_ms, v_review.print_count,
        v_review.illustration_ms, v_review.illustration_count, v_review.other_print_ms,
        v_review.other_print_count, v_review.other_page_ms, v_review.other_page_count,
        v_review.off_book_ms, v_review.off_book_count, v_review.mapping_missing_ms,
        v_review.mapping_missing_count, v_review.unknown_ms, v_review.unknown_count,
        coalesce(v_review.flag_codes, '{}'), coalesce(v_review.quarantine_codes, '{}'),
        v_review.measurement_source, v_review.aoi_set_id, v_review.aoi_set_version,
        v_review.aoi_geometry_sha256, v_review.aoi_image_sha256,
        v_review.coordinate_verification_id, v_review.classification_algorithm,
        v_review.ignore_ms, v_review.ignore_count, v_review.outside_all_aois_ms,
        v_review.outside_all_aois_count, v_review.decided_by_member_id
      );

    elsif v_entity = 'analysis_section_review' and v_kind = 'update' then
      v_review := jsonb_populate_record(null::public.analysis_section_reviews, v_values);
      -- The run, the section and its recording stay as created (protect trigger).
      -- A new decision is a decision of the caller, at the time of the save.
      update public.analysis_section_reviews as s set
        session_id = v_review.session_id,
        condition_id = v_review.condition_id,
        printed_language = v_review.printed_language,
        decision = v_review.decision,
        reason_code = v_review.reason_code,
        reference_image_id = v_review.reference_image_id,
        aoi_version_id = v_review.aoi_version_id,
        source_file_sha256s = v_review.source_file_sha256s,
        label_sha256s = coalesce(v_review.label_sha256s, '{}'),
        context_sha256 = v_review.context_sha256,
        configuration_sha256 = v_review.configuration_sha256,
        data_sha256 = v_review.data_sha256,
        row_count = v_review.row_count,
        quarantined_row_count = v_review.quarantined_row_count,
        print_ms = v_review.print_ms,
        print_count = v_review.print_count,
        illustration_ms = v_review.illustration_ms,
        illustration_count = v_review.illustration_count,
        other_print_ms = v_review.other_print_ms,
        other_print_count = v_review.other_print_count,
        other_page_ms = v_review.other_page_ms,
        other_page_count = v_review.other_page_count,
        off_book_ms = v_review.off_book_ms,
        off_book_count = v_review.off_book_count,
        mapping_missing_ms = v_review.mapping_missing_ms,
        mapping_missing_count = v_review.mapping_missing_count,
        unknown_ms = v_review.unknown_ms,
        unknown_count = v_review.unknown_count,
        flag_codes = coalesce(v_review.flag_codes, '{}'),
        quarantine_codes = coalesce(v_review.quarantine_codes, '{}'),
        aoi_set_id = v_review.aoi_set_id,
        aoi_set_version = v_review.aoi_set_version,
        aoi_geometry_sha256 = v_review.aoi_geometry_sha256,
        aoi_image_sha256 = v_review.aoi_image_sha256,
        coordinate_verification_id = v_review.coordinate_verification_id,
        classification_algorithm = v_review.classification_algorithm,
        ignore_ms = v_review.ignore_ms,
        ignore_count = v_review.ignore_count,
        outside_all_aois_ms = v_review.outside_all_aois_ms,
        outside_all_aois_count = v_review.outside_all_aois_count,
        decided_by_member_id = v_review.decided_by_member_id
      where s.id = v_id and s.study_id = p_study_id and s.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- session choices (0012)
    elsif v_entity = 'analysis_session_choice' and v_kind = 'create' then
      v_choice := jsonb_populate_record(null::public.analysis_session_choices, v_values);
      insert into public.analysis_session_choices (
        id, study_id, run_id, participant_id, session_id, decided_by_member_id
      ) values (
        v_id, p_study_id, v_choice.run_id, v_choice.participant_id, v_choice.session_id,
        v_choice.decided_by_member_id
      );

    elsif v_entity = 'analysis_session_choice' and v_kind = 'update' then
      v_choice := jsonb_populate_record(null::public.analysis_session_choices, v_values);
      -- The run and the child stay as created (protect trigger).
      update public.analysis_session_choices as k set
        session_id = v_choice.session_id,
        decided_by_member_id = v_choice.decided_by_member_id
      where k.id = v_id and k.study_id = p_study_id and k.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- analysis exports (0012)
    elsif v_entity = 'analysis_export' and v_kind = 'create' then
      -- Created only, by an administrator while the study's switch is on (guard
      -- and insert policy). exported_at is set by the guard.
      v_export := jsonb_populate_record(null::public.analysis_exports, v_values);
      insert into public.analysis_exports (
        id, study_id, run_id, analysis_state_sha256, spec_version, file_names, file_sha256s,
        file_row_counts, warning_codes, warning_counts, child_count, h1_count, h2_count, h3_count,
        exported_by_member_id
      ) values (
        v_id, p_study_id, v_export.run_id, v_export.analysis_state_sha256, v_export.spec_version,
        v_export.file_names, v_export.file_sha256s, v_export.file_row_counts,
        coalesce(v_export.warning_codes, '{}'), coalesce(v_export.warning_counts, '{}'),
        v_export.child_count, v_export.h1_count, v_export.h2_count, v_export.h3_count,
        v_export.exported_by_member_id
      );

    -- ---------------------------------------------------------------- AOI sets (0013)
    elsif v_entity = 'aoi_set' and v_kind = 'create' then
      v_aoi_set := jsonb_populate_record(null::public.aoi_sets, v_values);
      -- A new version is an active draft (the status is not taken from the
      -- request). The guard binds it to its reference image revision, checks its
      -- number and geometry, and records the caller as its author; the times
      -- are set by the database.
      insert into public.aoi_sets (
        id, study_id, reference_image_id, version_number, image_sha256, image_width_px,
        image_height_px, regions, resolutions, geometry_sha256, based_on_set_id,
        created_by_member_id, edited_by_member_id
      ) values (
        v_id, p_study_id, v_aoi_set.reference_image_id, v_aoi_set.version_number,
        v_aoi_set.image_sha256, v_aoi_set.image_width_px, v_aoi_set.image_height_px,
        v_aoi_set.regions, v_aoi_set.resolutions, v_aoi_set.geometry_sha256,
        v_aoi_set.based_on_set_id, v_aoi_set.created_by_member_id, v_aoi_set.edited_by_member_id
      );

    elsif v_entity = 'aoi_set' and v_kind = 'update' then
      v_aoi_set := jsonb_populate_record(null::public.aoi_sets, v_values);
      if jsonb_typeof(v_values -> 'archived') is distinct from 'boolean' then
        raise exception 'an AOI set update states whether the record is archived'
          using errcode = '22023';
      end if;
      -- The image binding, number and author stay as created (protect trigger).
      -- The guard allows only the documented status changes, keeps approved and
      -- superseded sets as they are and sets every time.
      update public.aoi_sets as a set
        status = v_aoi_set.status,
        regions = v_aoi_set.regions,
        resolutions = v_aoi_set.resolutions,
        geometry_sha256 = v_aoi_set.geometry_sha256,
        edited_by_member_id = v_aoi_set.edited_by_member_id,
        reviewed_by_member_id = v_aoi_set.reviewed_by_member_id,
        approved_by_member_id = v_aoi_set.approved_by_member_id,
        superseded_by_set_id = v_aoi_set.superseded_by_set_id,
        archived_at = case
          when (v_values ->> 'archived')::boolean then coalesce(a.archived_at, now())
          else null
        end
      where a.id = v_id and a.study_id = p_study_id and a.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- research files (0015)
    elsif v_entity = 'research_file' and v_kind = 'create' then
      v_file := jsonb_populate_record(null::public.research_files, v_values);
      if jsonb_typeof(coalesce(v_values -> 'recording_ids', '[]'::jsonb)) <> 'array' then
        raise exception 'malformed operation values' using errcode = '22023';
      end if;
      -- A reservation. The guard sets the bucket, path, version and status.
      insert into public.research_files (
        id, study_id, file_kind, sha256, byte_size, mime_type, source_type, replaces_file_id,
        reference_image_id, mapper_variant, row_count, image_width_px, image_height_px,
        validation_status, processing_status, uploaded_by_member_id
      ) values (
        v_id, p_study_id, v_file.file_kind, v_file.sha256, v_file.byte_size, v_file.mime_type,
        v_file.source_type, v_file.replaces_file_id, v_file.reference_image_id,
        v_file.mapper_variant, v_file.row_count, v_file.image_width_px, v_file.image_height_px,
        v_file.validation_status, v_file.processing_status, v_file.uploaded_by_member_id
      );
      insert into public.research_file_recordings (study_id, file_id, recording_id)
      select distinct p_study_id, v_id, r.value::uuid
      from jsonb_array_elements_text(coalesce(v_values -> 'recording_ids', '[]'::jsonb)) as r;

    elsif v_entity = 'research_file' and v_kind = 'update' then
      v_file := jsonb_populate_record(null::public.research_files, v_values);
      if jsonb_typeof(v_values -> 'archived') is distinct from 'boolean' then
        raise exception 'a research file update states whether the record is archived'
          using errcode = '22023';
      end if;
      -- Everything else stays as reserved (protect trigger). The guard checks the
      -- status against the stored object.
      update public.research_files as f set
        upload_status = v_file.upload_status,
        validation_status = v_file.validation_status,
        processing_status = v_file.processing_status,
        uploaded_by_member_id = coalesce(v_file.uploaded_by_member_id, f.uploaded_by_member_id),
        archived_at = case
          when (v_values ->> 'archived')::boolean then coalesce(f.archived_at, now())
          else null
        end
      where f.id = v_id and f.study_id = p_study_id and f.version = v_version;
      get diagnostics v_count = row_count;

    elsif v_entity = 'research_enrichment' and v_kind = 'create' then
      v_enrichment := jsonb_populate_record(null::public.research_enrichments, v_values);
      insert into public.research_enrichments (
        id, study_id, group_sha256, member_sha256s, file_sha256s, mapper_variant,
        replaces_enrichment_id, stored_by_member_id
      ) values (
        v_id, p_study_id, v_enrichment.group_sha256, v_enrichment.member_sha256s,
        v_enrichment.file_sha256s, v_enrichment.mapper_variant,
        v_enrichment.replaces_enrichment_id, v_enrichment.stored_by_member_id
      );

    elsif v_entity = 'research_enrichment' and v_kind = 'update' then
      v_enrichment := jsonb_populate_record(null::public.research_enrichments, v_values);
      if jsonb_typeof(v_values -> 'archived') is distinct from 'boolean' then
        raise exception 'an export update states whether the record is archived'
          using errcode = '22023';
      end if;
      update public.research_enrichments as e set
        file_sha256s = v_enrichment.file_sha256s,
        archived_at = case
          when (v_values ->> 'archived')::boolean then coalesce(e.archived_at, now())
          else null
        end
      where e.id = v_id and e.study_id = p_study_id and e.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- acquisitions (0016)
    elsif v_entity = 'research_acquisition' and v_kind = 'create' then
      v_acquisition := jsonb_populate_record(null::public.research_acquisitions, v_values);
      insert into public.research_acquisitions (
        id, study_id, source_kind, evidence, recording_id, pupil_enrichment_id, archive_sha256,
        archive_bytes, found_count, stored_count, already_stored_count, failed_count, outcome,
        reason_code, acquired_by_member_id
      ) values (
        v_id, p_study_id, v_acquisition.source_kind, v_acquisition.evidence, v_acquisition.recording_id,
        v_acquisition.pupil_enrichment_id, v_acquisition.archive_sha256, v_acquisition.archive_bytes,
        v_acquisition.found_count, v_acquisition.stored_count, v_acquisition.already_stored_count,
        v_acquisition.failed_count, v_acquisition.outcome, v_acquisition.reason_code,
        v_acquisition.acquired_by_member_id
      );

    -- ---------------------------------------------------------------- scene videos (0018)
    elsif v_entity = 'scene_video' and v_kind = 'create' then
      -- A reservation. The guard sets the path, the member, the time and the status.
      insert into public.scene_videos (id, study_id, recording_id)
      values (v_id, p_study_id, (v_values ->> 'recording_id')::uuid);

    elsif v_entity = 'scene_video' and v_kind = 'update' then
      v_video := jsonb_populate_record(null::public.scene_videos, v_values);
      if jsonb_typeof(v_values -> 'archived') is distinct from 'boolean' then
        raise exception 'a scene video update states whether the record is archived'
          using errcode = '22023';
      end if;
      update public.scene_videos as v set
        upload_status = v_video.upload_status,
        byte_size = v_video.byte_size,
        crc32 = v_video.crc32,
        archived_at = case
          when (v_values ->> 'archived')::boolean then coalesce(v.archived_at, now())
          else null
        end
      where v.id = v_id and v.study_id = p_study_id and v.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- book packages (0019)
    elsif v_entity = 'book_package' and v_kind = 'create' then
      v_package := jsonb_populate_record(null::public.book_packages, v_values);
      if jsonb_typeof(coalesce(v_values -> 'parts', '[]'::jsonb)) <> 'array' then
        raise exception 'malformed operation values' using errcode = '22023';
      end if;
      -- A reservation with the complete manifest of its archives, in one transaction.
      -- The guards set the version, the paths, the member, the times and the status.
      insert into public.book_packages (
        id, study_id, edition_id, source_type, content_sha256, reference_image_ids, archive_count
      ) values (
        v_id, p_study_id, v_package.edition_id, v_package.source_type, v_package.content_sha256,
        v_package.reference_image_ids, v_package.archive_count
      );
      insert into public.book_package_parts (
        id, study_id, package_id, archive_number, archive_sha256, archive_byte_size, part_number,
        part_count, sha256, byte_size
      )
      select p.id, p_study_id, v_id, p.archive_number, p.archive_sha256, p.archive_byte_size,
        p.part_number, p.part_count, p.sha256, p.byte_size
      from jsonb_populate_recordset(
        null::public.book_package_parts, coalesce(v_values -> 'parts', '[]'::jsonb)) as p;

    elsif v_entity = 'book_package' and v_kind = 'update' then
      v_package := jsonb_populate_record(null::public.book_packages, v_values);
      if jsonb_typeof(v_values -> 'archived') is distinct from 'boolean' then
        raise exception 'a book package update states whether the record is archived'
          using errcode = '22023';
      end if;
      update public.book_packages as b set
        package_status = v_package.package_status,
        archived_at = case
          when (v_values ->> 'archived')::boolean then coalesce(b.archived_at, now())
          else null
        end
      where b.id = v_id and b.study_id = p_study_id and b.version = v_version;
      get diagnostics v_count = row_count;

    elsif v_entity = 'book_package_part' and v_kind = 'update' then
      v_part := jsonb_populate_record(null::public.book_package_parts, v_values);
      update public.book_package_parts as t set upload_status = v_part.upload_status
      where t.id = v_id and t.study_id = p_study_id and t.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- spread decisions (0020)
    elsif v_entity = 'spread_decision' and v_kind = 'create' then
      -- Create only: a changed decision is the next revision, and there is no
      -- update branch. decided_at is set by the guard.
      v_spread := jsonb_populate_record(null::public.spread_decisions, v_values);
      insert into public.spread_decisions (
        id, study_id, condition_id, edition_id, sequence_position, revision, decision,
        reason_code, decided_by_member_id
      ) values (
        v_id, p_study_id, v_spread.condition_id, v_spread.edition_id, v_spread.sequence_position,
        v_spread.revision, v_spread.decision, v_spread.reason_code, v_spread.decided_by_member_id
      );

    else
      raise exception 'unknown operation' using errcode = '22023';
    end if;

    -- An update or archive that changed no row: either someone else saved the
    -- record first (version conflict), or the record is not in this study.
    if v_kind in ('update', 'archive') and v_count = 0 then
      v_exists := case v_entity
        when 'participant' then exists (
          select 1 from public.participants as x where x.id = v_id and x.study_id = p_study_id)
        when 'session' then exists (
          select 1 from public.sessions as x where x.id = v_id and x.study_id = p_study_id)
        when 'condition' then exists (
          select 1 from public.experimental_conditions as x where x.id = v_id and x.study_id = p_study_id)
        when 'recording' then exists (
          select 1 from public.recordings as x where x.id = v_id and x.study_id = p_study_id)
        when 'questionnaire' then exists (
          select 1 from public.questionnaires as x where x.id = v_id and x.study_id = p_study_id)
        when 'task' then exists (
          select 1 from public.tasks as x where x.id = v_id and x.study_id = p_study_id)
        when 'page_turn_coding' then exists (
          select 1 from public.page_turn_codings as x where x.id = v_id and x.study_id = p_study_id)
        when 'h3_decision' then exists (
          select 1 from public.h3_decisions as x where x.id = v_id and x.study_id = p_study_id)
        when 'stimulus_edition' then exists (
          select 1 from public.stimulus_editions as x where x.id = v_id and x.study_id = p_study_id)
        when 'spread_segment' then exists (
          select 1 from public.spread_segments as x where x.id = v_id and x.study_id = p_study_id)
        when 'analysis_run' then exists (
          select 1 from public.analysis_runs as x where x.id = v_id and x.study_id = p_study_id)
        when 'analysis_label_assignment' then exists (
          select 1 from public.analysis_label_assignments as x where x.id = v_id and x.study_id = p_study_id)
        when 'analysis_reference_confirmation' then exists (
          select 1 from public.analysis_reference_confirmations as x where x.id = v_id and x.study_id = p_study_id)
        when 'analysis_coordinate_verification' then exists (
          select 1 from public.analysis_coordinate_verifications as x where x.id = v_id and x.study_id = p_study_id)
        when 'analysis_section_review' then exists (
          select 1 from public.analysis_section_reviews as x where x.id = v_id and x.study_id = p_study_id)
        when 'analysis_session_choice' then exists (
          select 1 from public.analysis_session_choices as x where x.id = v_id and x.study_id = p_study_id)
        when 'aoi_set' then exists (
          select 1 from public.aoi_sets as x where x.id = v_id and x.study_id = p_study_id)
        when 'research_file' then exists (
          select 1 from public.research_files as x where x.id = v_id and x.study_id = p_study_id)
        when 'research_enrichment' then exists (
          select 1 from public.research_enrichments as x where x.id = v_id and x.study_id = p_study_id)
        when 'research_acquisition' then exists (
          select 1 from public.research_acquisitions as x where x.id = v_id and x.study_id = p_study_id)
        when 'scene_video' then exists (
          select 1 from public.scene_videos as x where x.id = v_id and x.study_id = p_study_id)
        when 'book_package' then exists (
          select 1 from public.book_packages as x where x.id = v_id and x.study_id = p_study_id)
        when 'book_package_part' then exists (
          select 1 from public.book_package_parts as x where x.id = v_id and x.study_id = p_study_id)
        else false
      end;
      if v_exists then
        raise exception 'version conflict: the record was changed by someone else'
          using errcode = 'RLC01', detail = v_entity || ':' || v_id::text;
      end if;
      raise exception 'record not found in this study'
        using errcode = 'RLN01', detail = v_entity || ':' || v_id::text;
    end if;
  end loop;
end;
$$;

comment on function public.save_study_changes(uuid, jsonb) is
  'Applies the rows of one user action in one transaction, under the caller''s own rights (RLS). Create, update and archive only; versioned updates. 0007: recorded_at on create, condition_id on update. 0008: page-turn codings. 0009: classification review of recordings. 0010: page-turn observations (coding version 2) and H3 decisions. 0011: stimulus editions, reference image revisions (create only) and spread segments. 0012: analysis runs, source files and AOI versions (create only), label assignments, reference confirmations, section reviews, session choices and analysis exports (create only, administrators while enabled). 0013: AOI geometry sets of reference images (versioned: draft, reviewed, approved, superseded). 0014: measurement source of analysis runs, coordinate verifications (create and withdraw) and the local AOI provenance of section reviews. 0015: research files (reservation, confirmation and state) and stored enrichment exports. 0016: acquisitions from Pupil Cloud (create only). 0018: private copies of scene videos (reservation, confirmation and state). 0019: book packages (manifest, confirmation of parts, completion). 0020: spread decisions (create only).';

-- CREATE OR REPLACE keeps the existing privileges; they are stated again so
-- that this file is correct on its own.
revoke all on function public.save_study_changes(uuid, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.save_study_changes(uuid, jsonb) to authenticated;

notify pgrst, 'reload schema';

-- ############################################################################
-- ## 0021_edition_structures_and_integrity_decisions.sql
-- ############################################################################

-- Reading Lab – migration 0021: research structure of editions and integrity decisions.
--
-- Phase 21B makes coverage, measurements and exports describe the same data.
-- This migration adds two append-only tables:
--   * public.edition_structures: what every image of an edition is (cover,
--     endpapers, title page, story spread, ...), the research number of a
--     story spread and whether it belongs to the expected coverage. Recorded by
--     administrators only. The physical sequence, the images, their hashes and
--     revisions, AOI versions and approvals are never changed by it;
--   * public.integrity_decisions: an explicit decision of a member about one
--     finding: the coverage of one visit to a spread, or that data stay as they
--     are despite a finding. It holds the hash of the finding and of the
--     evidence it was given on, codes and the member. Never a measurement;
-- and two create-only record types in the save function.
--
-- Run after 0020. No existing row, privilege, policy, constraint or switch is
-- changed, and no preflight query is needed. The application works without this
-- migration: the numbering and the decisions are then shown as not available.


-- ------------------------------------------------------- edition structures

create table public.edition_structures (
  id uuid primary key default gen_random_uuid(),
  study_id uuid not null references public.studies (id),
  edition_id uuid not null,
  -- 1, 2, ... for one edition. The highest revision applies.
  revision integer not null,
  -- One object for every sequence position of the edition:
  -- { sequence, role, research_number, is_expected }.
  entries jsonb not null,
  decided_by_member_id uuid not null,
  decided_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  created_by uuid references public.profiles (id),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles (id),
  version integer not null default 1,
  constraint edition_structures_edition_fkey
    foreign key (study_id, edition_id)
    references public.stimulus_editions (study_id, id),
  constraint edition_structures_decided_by_fkey
    foreign key (study_id, decided_by_member_id)
    references public.study_members (study_id, id),
  constraint edition_structures_revision_valid check (revision between 1 and 9999),
  constraint edition_structures_entries_valid check (
    jsonb_typeof(entries) = 'array' and pg_column_size(entries) <= 262144
  ),
  constraint edition_structures_version_positive check (version >= 1),
  constraint edition_structures_study_id_id_key unique (study_id, id),
  constraint edition_structures_revision_unique unique (study_id, edition_id, revision)
);

comment on table public.edition_structures is
  'Research structure of a printed edition: role of every image, research number of story spreads and the expected coverage. Append-only; the highest revision applies. A layer over reference_images, which it never changes.';

create function private.guard_edition_structure()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_is_api_request boolean := current_user in ('authenticated', 'anon');
  v_last integer;
  v_entry jsonb;
  v_kind text;
  v_number text;
  v_sequence integer;
  v_sequences integer[] := '{}';
  v_numbers integer[] := '{}';
  v_positions integer;
begin
  if tg_op = 'UPDATE' then
    raise exception 'an edition structure does not change: a new revision is recorded'
      using errcode = '42501';
  end if;
  new.decided_at := now();

  if v_is_api_request and not private.is_study_admin(new.study_id) then
    raise exception 'only a study administrator may define the structure of an edition'
      using errcode = '42501';
  end if;
  if v_is_api_request and not exists (
    select 1 from public.study_members as m
    where m.study_id = new.study_id
      and m.id = new.decided_by_member_id
      and m.user_id = (select auth.uid())
      and m.status = 'active'
  ) then
    raise exception 'an edition structure is recorded by the signed-in member' using errcode = '42501';
  end if;

  -- The checks below read the entries, so the constraint is anticipated here.
  if jsonb_typeof(new.entries) is distinct from 'array' then
    raise exception 'the entries of an edition structure are a list' using errcode = '23514';
  end if;
  for v_entry in select e from jsonb_array_elements(new.entries) as t(e) loop
    if jsonb_typeof(v_entry) <> 'object'
      or not v_entry ?& array['sequence', 'role', 'research_number', 'is_expected']
      or (select count(*) from jsonb_object_keys(v_entry)) <> 4
      or jsonb_typeof(v_entry -> 'sequence') <> 'number'
      or (v_entry ->> 'sequence') !~ '^[1-9][0-9]{0,2}$'
      or jsonb_typeof(v_entry -> 'is_expected') <> 'boolean'
      or jsonb_typeof(v_entry -> 'research_number') not in ('number', 'null')
      or coalesce(v_entry ->> 'role', '') not in (
        'front_cover', 'opening_endpapers', 'title_page', 'story_spread',
        'closing_endpapers', 'back_cover', 'other')
    then
      raise exception 'an entry of the edition structure is not valid' using errcode = '23514';
    end if;
    v_sequence := (v_entry ->> 'sequence')::integer;
    v_number := v_entry ->> 'research_number';
    select r.image_kind into v_kind from public.reference_images as r
    where r.study_id = new.study_id and r.edition_id = new.edition_id
      and r.sequence_position = v_sequence
    limit 1;
    if not found then
      raise exception 'the edition has no image at a listed position' using errcode = '23514';
    end if;
    if v_entry ->> 'role' = 'story_spread' and v_kind <> 'spread' then
      raise exception 'a story spread is an image of kind spread' using errcode = '23514';
    end if;
    if v_number is not null then
      if v_number !~ '^[1-9][0-9]{0,2}$' or v_entry ->> 'role' <> 'story_spread' then
        raise exception 'a research number belongs to a story spread' using errcode = '23514';
      end if;
      v_numbers := v_numbers || v_number::integer;
    elsif (v_entry ->> 'is_expected')::boolean then
      raise exception 'an expected spread has a research number' using errcode = '23514';
    end if;
    v_sequences := v_sequences || v_sequence;
  end loop;

  if (select count(distinct n) from unnest(v_numbers) as u(n)) <> cardinality(v_numbers) then
    raise exception 'a research number is unique within the edition' using errcode = '23514';
  end if;
  select count(distinct r.sequence_position) into v_positions from public.reference_images as r
  where r.study_id = new.study_id and r.edition_id = new.edition_id;
  if v_positions = 0
    or cardinality(v_sequences) <> v_positions
    or (select count(distinct s) from unnest(v_sequences) as u(s)) <> v_positions
  then
    raise exception 'the structure lists every position of the edition once' using errcode = '23514';
  end if;

  select max(s.revision) into v_last from public.edition_structures as s
  where s.study_id = new.study_id and s.edition_id = new.edition_id;
  if new.revision <> coalesce(v_last, 0) + 1 then
    raise exception 'another structure of this edition was recorded' using errcode = '23505';
  end if;
  return new;
end;
$$;

revoke all on function private.guard_edition_structure() from public, anon, authenticated;

alter table public.edition_structures enable row level security;

create trigger edition_structures_20_guard before insert or update on public.edition_structures
  for each row execute function private.guard_edition_structure();
create trigger edition_structures_90_stamp before insert or update on public.edition_structures
  for each row execute function private.stamp_row();
create trigger edition_structures_audit after insert or update or delete on public.edition_structures
  for each row execute function private.write_audit();

create policy edition_structures_select_member on public.edition_structures
  for select to authenticated
  using (study_id = any ((select private.readable_study_ids())::uuid[]));
create policy edition_structures_insert_admin on public.edition_structures
  for insert to authenticated
  with check (
    study_id = any ((select private.writable_study_ids())::uuid[])
    and study_id = any ((select private.admin_study_ids())::uuid[])
  );

revoke all on table public.edition_structures from public, anon, authenticated, service_role;
grant select, insert on table public.edition_structures to authenticated;
grant select, insert on table public.edition_structures to service_role;

-- ------------------------------------------------------ integrity decisions

create table public.integrity_decisions (
  id uuid primary key default gen_random_uuid(),
  study_id uuid not null references public.studies (id),
  finding_type text not null,
  -- SHA-256 of the identity of the finding and of the evidence it was decided
  -- on. When the evidence changes, the decision no longer applies.
  subject_sha256 text not null,
  evidence_sha256 text not null,
  condition_id uuid,
  recording_id uuid,
  run_id uuid,
  -- 1, 2, ... for one finding. The highest revision applies.
  revision integer not null,
  resolution text not null,
  reason_code text,
  decided_by_member_id uuid not null,
  decided_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  created_by uuid references public.profiles (id),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles (id),
  version integer not null default 1,
  constraint integrity_decisions_condition_fkey
    foreign key (study_id, condition_id)
    references public.experimental_conditions (study_id, id),
  constraint integrity_decisions_recording_fkey
    foreign key (study_id, recording_id)
    references public.recordings (study_id, id),
  constraint integrity_decisions_run_fkey
    foreign key (study_id, run_id)
    references public.analysis_runs (study_id, id),
  constraint integrity_decisions_decided_by_fkey
    foreign key (study_id, decided_by_member_id)
    references public.study_members (study_id, id),
  constraint integrity_decisions_finding_valid check (finding_type in (
    'visit_coverage', 'excluded_but_counted', 'not_presented_but_counted',
    'excluded_visit_counted', 'unexpected_but_counted', 'possible_duplicate_measurement',
    'measurement_outside_spreads', 'outside_recording', 'segment_inconsistent')),
  constraint integrity_decisions_hashes_valid check (
    subject_sha256 ~ '^[0-9a-f]{64}$' and evidence_sha256 ~ '^[0-9a-f]{64}$'
  ),
  constraint integrity_decisions_revision_valid check (revision between 1 and 9999),
  constraint integrity_decisions_resolution_valid check (
    (resolution = 'withdrawn' and reason_code is null)
    or (finding_type = 'visit_coverage' and reason_code is not null and (
      (resolution in ('visit_complete', 'visit_partial')
        and reason_code in ('video_compared', 'section_bounds_known', 'other'))
      or (resolution = 'visit_excluded'
        and reason_code in ('recording_fault', 'mapping_not_possible', 'protocol_deviation', 'other'))
    ))
    or (finding_type <> 'visit_coverage' and resolution = 'keep' and reason_code is not null
      and reason_code in ('distinct_measurements', 'exclusion_scope_differs', 'source_checked',
        'protocol_decision', 'other'))
  ),
  constraint integrity_decisions_version_positive check (version >= 1),
  constraint integrity_decisions_study_id_id_key unique (study_id, id),
  constraint integrity_decisions_revision_unique unique (study_id, subject_sha256, revision)
);

comment on table public.integrity_decisions is
  'Explicit decisions of members about integrity findings. Append-only; the highest revision applies, and only while the evidence hash is unchanged. Codes and hashes only, no free text. Never changes a measurement or an approval.';

create index integrity_decisions_condition_idx on public.integrity_decisions (study_id, condition_id);
create index integrity_decisions_recording_idx on public.integrity_decisions (study_id, recording_id);
create index integrity_decisions_run_idx on public.integrity_decisions (study_id, run_id);

create function private.guard_integrity_decision()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_is_api_request boolean := current_user in ('authenticated', 'anon');
  v_last integer;
  v_type text;
begin
  if tg_op = 'UPDATE' then
    raise exception 'an integrity decision does not change: a new revision is recorded'
      using errcode = '42501';
  end if;
  new.decided_at := now();

  if v_is_api_request and not exists (
    select 1 from public.study_members as m
    where m.study_id = new.study_id
      and m.id = new.decided_by_member_id
      and m.user_id = (select auth.uid())
      and m.status = 'active'
  ) then
    raise exception 'an integrity decision is recorded by the signed-in member' using errcode = '42501';
  end if;

  select d.revision, d.finding_type into v_last, v_type from public.integrity_decisions as d
  where d.study_id = new.study_id and d.subject_sha256 = new.subject_sha256
  order by d.revision desc
  limit 1;
  if new.revision <> coalesce(v_last, 0) + 1 then
    raise exception 'another decision of this finding was recorded' using errcode = '23505';
  end if;
  if v_last is null and new.resolution = 'withdrawn' then
    raise exception 'there is no decision to withdraw' using errcode = '23514';
  end if;
  if v_last is not null and v_type <> new.finding_type then
    raise exception 'a finding keeps its type' using errcode = '23514';
  end if;
  return new;
end;
$$;

revoke all on function private.guard_integrity_decision() from public, anon, authenticated;

alter table public.integrity_decisions enable row level security;

create trigger integrity_decisions_20_guard before insert or update on public.integrity_decisions
  for each row execute function private.guard_integrity_decision();
create trigger integrity_decisions_90_stamp before insert or update on public.integrity_decisions
  for each row execute function private.stamp_row();
create trigger integrity_decisions_audit after insert or update or delete on public.integrity_decisions
  for each row execute function private.write_audit();

create policy integrity_decisions_select_member on public.integrity_decisions
  for select to authenticated
  using (study_id = any ((select private.readable_study_ids())::uuid[]));
create policy integrity_decisions_insert_writer on public.integrity_decisions
  for insert to authenticated
  with check (study_id = any ((select private.writable_study_ids())::uuid[]));

revoke all on table public.integrity_decisions from public, anon, authenticated, service_role;
grant select, insert on table public.integrity_decisions to authenticated;
grant select, insert on table public.integrity_decisions to service_role;

-- ---------------------------------------------------------------- save function

create or replace function public.save_study_changes(p_study_id uuid, p_operations jsonb)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  c_max_operations constant integer := 2000;
  v_op jsonb;
  v_entity text;
  v_kind text;
  v_id uuid;
  v_version integer;
  v_values jsonb;
  v_count integer;
  v_exists boolean;
  v_created_sessions uuid[] := '{}';
  v_participant public.participants;
  v_session public.sessions;
  v_condition public.experimental_conditions;
  v_recording public.recordings;
  v_questionnaire public.questionnaires;
  v_task public.tasks;
  v_coding public.page_turn_codings;
  v_decision public.h3_decisions;
  v_edition public.stimulus_editions;
  v_image public.reference_images;
  v_segment public.spread_segments;
  v_run public.analysis_runs;
  v_source public.analysis_source_files;
  v_aoi public.analysis_aoi_versions;
  v_label public.analysis_label_assignments;
  v_confirmation public.analysis_reference_confirmations;
  v_review public.analysis_section_reviews;
  v_choice public.analysis_session_choices;
  v_export public.analysis_exports;
  v_aoi_set public.aoi_sets;
  v_verification public.analysis_coordinate_verifications;
  v_file public.research_files;
  v_enrichment public.research_enrichments;
  v_acquisition public.research_acquisitions;
  v_video public.scene_videos;
  v_package public.book_packages;
  v_part public.book_package_parts;
  v_spread public.spread_decisions;
  v_structure public.edition_structures;
  v_integrity public.integrity_decisions;
begin
  if p_study_id is null or p_operations is null or jsonb_typeof(p_operations) <> 'array' then
    raise exception 'malformed change set' using errcode = '22023';
  end if;
  if jsonb_array_length(p_operations) = 0 or jsonb_array_length(p_operations) > c_max_operations then
    raise exception 'a change set holds between 1 and % operations', c_max_operations
      using errcode = '22023';
  end if;

  -- The role comes from the membership in the database, never from the request.
  if not (p_study_id = any ((select private.writable_study_ids())::uuid[])) then
    raise exception 'no write access to this study' using errcode = '42501';
  end if;

  for v_op in select o.value from jsonb_array_elements(p_operations) as o loop
    if jsonb_typeof(v_op) <> 'object' then
      raise exception 'malformed operation' using errcode = '22023';
    end if;
    v_entity := v_op ->> 'entity';
    v_kind := v_op ->> 'kind';
    v_id := (v_op ->> 'id')::uuid;
    v_version := (v_op ->> 'version')::integer;
    v_values := coalesce(v_op -> 'values', '{}'::jsonb);
    if jsonb_typeof(v_values) <> 'object' then
      raise exception 'malformed operation values' using errcode = '22023';
    end if;
    if v_kind in ('update', 'archive') and (v_id is null or v_version is null) then
      raise exception 'an update names the record and the version it was based on'
        using errcode = '22023';
    end if;
    if v_kind = 'create' and v_id is null then
      raise exception 'a new record needs an identifier' using errcode = '22023';
    end if;

    v_count := null;

    -- ---------------------------------------------------------------- participants
    if v_entity = 'participant' and v_kind = 'create' then
      v_participant := jsonb_populate_record(null::public.participants, v_values);
      insert into public.participants (
        id, study_id, role, participant_code, dyad_code, family_code, sex,
        language_exposure, status, registered_on
      ) values (
        v_id, p_study_id, v_participant.role, v_participant.participant_code,
        v_participant.dyad_code, v_participant.family_code, v_participant.sex,
        v_participant.language_exposure, v_participant.status, v_participant.registered_on
      );

    elsif v_entity = 'participant' and v_kind = 'update' then
      v_participant := jsonb_populate_record(null::public.participants, v_values);
      if jsonb_typeof(v_values -> 'archived') is distinct from 'boolean' then
        raise exception 'a participant update states whether the record is archived'
          using errcode = '22023';
      end if;
      update public.participants as p set
        participant_code = v_participant.participant_code,
        family_code = v_participant.family_code,
        sex = v_participant.sex,
        language_exposure = v_participant.language_exposure,
        status = v_participant.status,
        registered_on = v_participant.registered_on,
        -- The archive guard sets the time and actor and requires an administrator
        -- when the archive state changes.
        archived_at = case
          when (v_values ->> 'archived')::boolean then coalesce(p.archived_at, now())
          else null
        end
      where p.id = v_id and p.study_id = p_study_id and p.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- sessions
    elsif v_entity = 'session' and v_kind = 'create' then
      v_session := jsonb_populate_record(null::public.sessions, v_values);
      -- The three expected condition rows are created by the trigger of 0001.
      insert into public.sessions (
        id, study_id, participant_id, sequence_number, status, experiment_date, age_months,
        researcher_member_id, protocol_version, assigned_order, participation,
        completion_reason, interruption_reasons
      ) values (
        v_id, p_study_id, v_session.participant_id, v_session.sequence_number, v_session.status,
        v_session.experiment_date, v_session.age_months, v_session.researcher_member_id,
        v_session.protocol_version, v_session.assigned_order, v_session.participation,
        v_session.completion_reason, v_session.interruption_reasons
      );
      v_created_sessions := v_created_sessions || v_id;

    elsif v_entity = 'session' and v_kind = 'update' then
      v_session := jsonb_populate_record(null::public.sessions, v_values);
      update public.sessions as s set
        status = v_session.status,
        experiment_date = v_session.experiment_date,
        age_months = v_session.age_months,
        researcher_member_id = v_session.researcher_member_id,
        protocol_version = v_session.protocol_version,
        assigned_order = v_session.assigned_order,
        participation = v_session.participation,
        completion_reason = v_session.completion_reason,
        interruption_reasons = v_session.interruption_reasons
      where s.id = v_id and s.study_id = p_study_id and s.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- conditions
    elsif v_entity = 'condition' and v_kind = 'update' then
      v_condition := jsonb_populate_record(null::public.experimental_conditions, v_values);
      update public.experimental_conditions as c set
        story_id = v_condition.story_id,
        printed_language = v_condition.printed_language,
        presentation_order = v_condition.presentation_order,
        participation = v_condition.participation,
        spreads_presented = v_condition.spreads_presented,
        interruption_reason = v_condition.interruption_reason
      where c.id = v_id and c.study_id = p_study_id and c.version = v_version;
      get diagnostics v_count = row_count;

    elsif v_entity = 'condition' and v_kind = 'initialize' then
      -- The observed values of a condition of a session created earlier in this
      -- same change set. The row was created by the database a moment ago, so it
      -- is identified by session and type instead of by a version.
      v_condition := jsonb_populate_record(null::public.experimental_conditions, v_values);
      if v_condition.session_id is null or not (v_condition.session_id = any (v_created_sessions)) then
        raise exception 'conditions can be initialised only for a session created in the same change set'
          using errcode = '22023';
      end if;
      update public.experimental_conditions as c set
        story_id = v_condition.story_id,
        printed_language = v_condition.printed_language,
        presentation_order = v_condition.presentation_order,
        participation = v_condition.participation,
        spreads_presented = v_condition.spreads_presented,
        interruption_reason = v_condition.interruption_reason
      where c.study_id = p_study_id
        and c.session_id = v_condition.session_id
        and c.condition_type = v_condition.condition_type;
      get diagnostics v_count = row_count;
      if v_count <> 1 then
        raise exception 'unknown condition type' using errcode = '22023';
      end if;

    -- ---------------------------------------------------------------- recordings
    elsif v_entity = 'recording' and v_kind = 'create' then
      v_recording := jsonb_populate_record(null::public.recordings, v_values);
      -- 0009: a create without a classification (for example from the Edge
      -- Function pupil-sync-recordings of Phase 10A) is "pending".
      insert into public.recordings (
        id, study_id, session_id, condition_id, pupil_cloud_recording_id, recorded_at,
        duration_seconds, availability, quality_review, mapping_status, aoi_status,
        quality_flags, classification_status, observed_story_id, observed_printed_language
      ) values (
        v_id, p_study_id, v_recording.session_id, v_recording.condition_id,
        v_recording.pupil_cloud_recording_id, v_recording.recorded_at,
        v_recording.duration_seconds, v_recording.availability, v_recording.quality_review,
        v_recording.mapping_status, v_recording.aoi_status, v_recording.quality_flags,
        coalesce(v_recording.classification_status, 'pending'),
        v_recording.observed_story_id, v_recording.observed_printed_language
      );

    elsif v_entity = 'recording' and v_kind = 'update' then
      v_recording := jsonb_populate_record(null::public.recordings, v_values);
      -- 0007: an update states the condition explicitly (NULL = not classified),
      -- so that a payload without the key cannot clear a classification.
      if not (v_values ? 'condition_id') then
        raise exception 'a recording update states its condition' using errcode = '22023';
      end if;
      -- The session and the start time stay as created; the composite foreign
      -- key keeps the condition in the session of the recording.
      update public.recordings as r set
        condition_id = v_recording.condition_id,
        pupil_cloud_recording_id = v_recording.pupil_cloud_recording_id,
        duration_seconds = v_recording.duration_seconds,
        availability = v_recording.availability,
        quality_review = v_recording.quality_review,
        mapping_status = v_recording.mapping_status,
        aoi_status = v_recording.aoi_status,
        quality_flags = v_recording.quality_flags,
        -- 0009: the classification review is written only when the update states
        -- it, all three columns together; an update without it (an earlier
        -- build) keeps them as they are. The check constraint
        -- recordings_classification_consistent keeps them consistent with the
        -- condition.
        classification_status = case when v_values ? 'classification_status'
          then v_recording.classification_status else r.classification_status end,
        observed_story_id = case when v_values ? 'classification_status'
          then v_recording.observed_story_id else r.observed_story_id end,
        observed_printed_language = case when v_values ? 'classification_status'
          then v_recording.observed_printed_language else r.observed_printed_language end
      where r.id = v_id and r.study_id = p_study_id and r.version = v_version;
      get diagnostics v_count = row_count;

    elsif v_entity = 'recording' and v_kind = 'archive' then
      -- Removing a recording reference keeps the row: it is archived, which only
      -- an administrator may do (archive guard).
      update public.recordings as r set archived_at = now()
      where r.id = v_id and r.study_id = p_study_id and r.version = v_version
        and r.archived_at is null;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- questionnaires
    elsif v_entity = 'questionnaire' and v_kind = 'create' then
      v_questionnaire := jsonb_populate_record(null::public.questionnaires, v_values);
      insert into public.questionnaires (
        id, study_id, participant_id, session_id, questionnaire_type, questionnaire_version,
        status, completed_on, vocabulary_score, grammatical_complexity_score, language_use_score
      ) values (
        v_id, p_study_id, v_questionnaire.participant_id, v_questionnaire.session_id,
        v_questionnaire.questionnaire_type, v_questionnaire.questionnaire_version,
        v_questionnaire.status, v_questionnaire.completed_on, v_questionnaire.vocabulary_score,
        v_questionnaire.grammatical_complexity_score, v_questionnaire.language_use_score
      );

    elsif v_entity = 'questionnaire' and v_kind = 'update' then
      v_questionnaire := jsonb_populate_record(null::public.questionnaires, v_values);
      update public.questionnaires as q set
        questionnaire_version = v_questionnaire.questionnaire_version,
        status = v_questionnaire.status,
        completed_on = v_questionnaire.completed_on,
        vocabulary_score = v_questionnaire.vocabulary_score,
        grammatical_complexity_score = v_questionnaire.grammatical_complexity_score,
        language_use_score = v_questionnaire.language_use_score
      where q.id = v_id and q.study_id = p_study_id and q.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- tasks
    elsif v_entity = 'task' and v_kind = 'create' then
      v_task := jsonb_populate_record(null::public.tasks, v_values);
      insert into public.tasks (
        id, study_id, title, category, status, due_on, assignee_member_id, participant_id,
        recording_id
      ) values (
        v_id, p_study_id, v_task.title, v_task.category, v_task.status, v_task.due_on,
        v_task.assignee_member_id, v_task.participant_id, v_task.recording_id
      );

    elsif v_entity = 'task' and v_kind = 'update' then
      v_task := jsonb_populate_record(null::public.tasks, v_values);
      update public.tasks as t set
        title = v_task.title,
        category = v_task.category,
        status = v_task.status,
        due_on = v_task.due_on,
        assignee_member_id = v_task.assignee_member_id,
        participant_id = v_task.participant_id,
        recording_id = v_task.recording_id
      where t.id = v_id and t.study_id = p_study_id and t.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- page-turn codings (0008)
    elsif v_entity = 'page_turn_coding' and v_kind = 'create' then
      v_coding := jsonb_populate_record(null::public.page_turn_codings, v_values);
      -- 0010: start_captured and assistance (coding version 2). reviewed_at is
      -- set by the review guard, never by the request.
      insert into public.page_turn_codings (
        id, study_id, condition_id, recording_id, direction, presented_open_at_middle,
        first_turn_time_ms, coder_member_id, coding_version, coded_on, start_captured,
        assistance
      ) values (
        v_id, p_study_id, v_coding.condition_id, v_coding.recording_id, v_coding.direction,
        v_coding.presented_open_at_middle, v_coding.first_turn_time_ms, v_coding.coder_member_id,
        v_coding.coding_version, v_coding.coded_on, v_coding.start_captured, v_coding.assistance
      );

    elsif v_entity = 'page_turn_coding' and v_kind = 'update' then
      v_coding := jsonb_populate_record(null::public.page_turn_codings, v_values);
      if jsonb_typeof(v_values -> 'archived') is distinct from 'boolean' then
        raise exception 'a page-turn coding update states whether the record is archived'
          using errcode = '22023';
      end if;
      -- The condition and the coding version stay as created (protect trigger).
      update public.page_turn_codings as k set
        recording_id = v_coding.recording_id,
        direction = v_coding.direction,
        presented_open_at_middle = v_coding.presented_open_at_middle,
        first_turn_time_ms = v_coding.first_turn_time_ms,
        coder_member_id = v_coding.coder_member_id,
        coded_on = v_coding.coded_on,
        -- 0010: written only when the update states them (an earlier build keeps
        -- them); the check constraint requires them from coding version 2.
        start_captured = case when v_values ? 'start_captured'
          then v_coding.start_captured else k.start_captured end,
        assistance = case when v_values ? 'assistance'
          then v_coding.assistance else k.assistance end,
        -- The archive guard sets the time and actor and requires an administrator
        -- when the archive state changes.
        archived_at = case
          when (v_values ->> 'archived')::boolean then coalesce(k.archived_at, now())
          else null
        end
      where k.id = v_id and k.study_id = p_study_id and k.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- H3 decisions (0010)
    elsif v_entity = 'h3_decision' and v_kind = 'create' then
      v_decision := jsonb_populate_record(null::public.h3_decisions, v_values);
      -- decided_at is set by the guard; decided_by_member_id must be the caller.
      insert into public.h3_decisions (
        id, study_id, participant_id, outcome, coding_id, reason, decided_by_member_id
      ) values (
        v_id, p_study_id, v_decision.participant_id, v_decision.outcome, v_decision.coding_id,
        v_decision.reason, v_decision.decided_by_member_id
      );

    elsif v_entity = 'h3_decision' and v_kind = 'update' then
      v_decision := jsonb_populate_record(null::public.h3_decisions, v_values);
      if jsonb_typeof(v_values -> 'archived') is distinct from 'boolean' then
        raise exception 'an H3 decision update states whether the record is archived'
          using errcode = '22023';
      end if;
      -- The child stays as created (protect trigger). A correction is a new
      -- decision of the caller, at the time of the save.
      update public.h3_decisions as d set
        outcome = v_decision.outcome,
        coding_id = v_decision.coding_id,
        reason = v_decision.reason,
        decided_by_member_id = v_decision.decided_by_member_id,
        archived_at = case
          when (v_values ->> 'archived')::boolean then coalesce(d.archived_at, now())
          else null
        end
      where d.id = v_id and d.study_id = p_study_id and d.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- stimulus editions (0011)
    elsif v_entity = 'stimulus_edition' and v_kind = 'create' then
      v_edition := jsonb_populate_record(null::public.stimulus_editions, v_values);
      insert into public.stimulus_editions (
        id, study_id, story_id, printed_language, edition_code
      ) values (
        v_id, p_study_id, v_edition.story_id, v_edition.printed_language, v_edition.edition_code
      );

    elsif v_entity = 'stimulus_edition' and v_kind = 'update' then
      if jsonb_typeof(v_values -> 'archived') is distinct from 'boolean' then
        raise exception 'an edition update states whether the record is archived'
          using errcode = '22023';
      end if;
      -- The story, language and code stay as created (protect trigger); only the
      -- archive state changes, which the archive guard allows administrators only.
      update public.stimulus_editions as e set
        archived_at = case
          when (v_values ->> 'archived')::boolean then coalesce(e.archived_at, now())
          else null
        end
      where e.id = v_id and e.study_id = p_study_id and e.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- reference images (0011)
    elsif v_entity = 'reference_image' and v_kind = 'create' then
      -- A revision is created only; there is no update branch. Metadata and the
      -- SHA-256 only: no image, file name or path is ever sent.
      v_image := jsonb_populate_record(null::public.reference_images, v_values);
      insert into public.reference_images (
        id, study_id, edition_id, sequence_position, image_kind, revision, content_sha256,
        width_px, height_px, byte_size, page_label
      ) values (
        v_id, p_study_id, v_image.edition_id, v_image.sequence_position, v_image.image_kind,
        v_image.revision, v_image.content_sha256, v_image.width_px, v_image.height_px,
        v_image.byte_size, v_image.page_label
      );

    -- ---------------------------------------------------------------- spread segments (0011)
    elsif v_entity = 'spread_segment' and v_kind = 'create' then
      v_segment := jsonb_populate_record(null::public.spread_segments, v_values);
      -- reviewed_at is set by the guard; reviewer_member_id must be the caller.
      -- The timebase is fixed (scene_video_ms) and not taken from the request.
      insert into public.spread_segments (
        id, study_id, recording_id, reference_image_id, start_ms, end_ms, reviewer_member_id
      ) values (
        v_id, p_study_id, v_segment.recording_id, v_segment.reference_image_id,
        v_segment.start_ms, v_segment.end_ms, v_segment.reviewer_member_id
      );

    elsif v_entity = 'spread_segment' and v_kind = 'update' then
      v_segment := jsonb_populate_record(null::public.spread_segments, v_values);
      if jsonb_typeof(v_values -> 'archived') is distinct from 'boolean' then
        raise exception 'a segment update states whether the record is archived'
          using errcode = '22023';
      end if;
      -- The recording stays as created (protect trigger). A correction is a
      -- review of the caller, at the time of the save.
      update public.spread_segments as g set
        reference_image_id = v_segment.reference_image_id,
        start_ms = v_segment.start_ms,
        end_ms = v_segment.end_ms,
        reviewer_member_id = v_segment.reviewer_member_id,
        archived_at = case
          when (v_values ->> 'archived')::boolean then coalesce(g.archived_at, now())
          else null
        end
      where g.id = v_id and g.study_id = p_study_id and g.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- analysis runs (0012)
    elsif v_entity = 'analysis_run' and v_kind = 'create' then
      v_run := jsonb_populate_record(null::public.analysis_runs, v_values);
      -- decided_at is set by the guard; decided_by_member_id must be the caller.
      insert into public.analysis_runs (
        id, study_id, code, duration_unit, start_unit, metrics_unit, fixation_columns,
        metrics_columns, cdi_scoring_verified, measurement_source, decided_by_member_id
      ) values (
        v_id, p_study_id, v_run.code, v_run.duration_unit, v_run.start_unit, v_run.metrics_unit,
        coalesce(v_run.fixation_columns, '{}'::jsonb), coalesce(v_run.metrics_columns, '{}'::jsonb),
        coalesce(v_run.cdi_scoring_verified, false), v_run.measurement_source, v_run.decided_by_member_id
      );

    elsif v_entity = 'analysis_run' and v_kind = 'update' then
      v_run := jsonb_populate_record(null::public.analysis_runs, v_values);
      if jsonb_typeof(v_values -> 'archived') is distinct from 'boolean' then
        raise exception 'an analysis run update states whether the record is archived'
          using errcode = '22023';
      end if;
      -- The code and the measurement source stay as created (protect trigger).
      -- The archive guard requires an
      -- administrator when the archive state changes.
      update public.analysis_runs as a set
        duration_unit = v_run.duration_unit,
        start_unit = v_run.start_unit,
        metrics_unit = v_run.metrics_unit,
        fixation_columns = coalesce(v_run.fixation_columns, '{}'::jsonb),
        metrics_columns = coalesce(v_run.metrics_columns, '{}'::jsonb),
        cdi_scoring_verified = coalesce(v_run.cdi_scoring_verified, false),
        decided_by_member_id = v_run.decided_by_member_id,
        archived_at = case
          when (v_values ->> 'archived')::boolean then coalesce(a.archived_at, now())
          else null
        end
      where a.id = v_id and a.study_id = p_study_id and a.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- analysis source files (0012)
    elsif v_entity = 'analysis_source_file' and v_kind = 'create' then
      -- Created only: a recorded file never changes. Hash, kind, size and rows only.
      v_source := jsonb_populate_record(null::public.analysis_source_files, v_values);
      insert into public.analysis_source_files (
        id, study_id, run_id, sha256, file_kind, byte_size, row_count, group_sha256,
        decided_by_member_id
      ) values (
        v_id, p_study_id, v_source.run_id, v_source.sha256, v_source.file_kind, v_source.byte_size,
        v_source.row_count, v_source.group_sha256, v_source.decided_by_member_id
      );

    -- ---------------------------------------------------------------- AOI versions (0012)
    elsif v_entity = 'analysis_aoi_version' and v_kind = 'create' then
      -- Created only: a changed AOI definition is a new version.
      v_aoi := jsonb_populate_record(null::public.analysis_aoi_versions, v_values);
      insert into public.analysis_aoi_versions (
        id, study_id, reference_image_id, code, decided_by_member_id
      ) values (
        v_id, p_study_id, v_aoi.reference_image_id, v_aoi.code, v_aoi.decided_by_member_id
      );

    -- ---------------------------------------------------------------- label assignments (0012)
    elsif v_entity = 'analysis_label_assignment' and v_kind = 'create' then
      v_label := jsonb_populate_record(null::public.analysis_label_assignments, v_values);
      insert into public.analysis_label_assignments (
        id, study_id, run_id, label_kind, label_sha256, assignment, decided_by_member_id
      ) values (
        v_id, p_study_id, v_label.run_id, v_label.label_kind, v_label.label_sha256,
        v_label.assignment, v_label.decided_by_member_id
      );

    elsif v_entity = 'analysis_label_assignment' and v_kind = 'update' then
      v_label := jsonb_populate_record(null::public.analysis_label_assignments, v_values);
      -- The run, kind and label stay as created (protect trigger).
      update public.analysis_label_assignments as l set
        assignment = v_label.assignment,
        decided_by_member_id = v_label.decided_by_member_id
      where l.id = v_id and l.study_id = p_study_id and l.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- reference confirmations (0012)
    elsif v_entity = 'analysis_reference_confirmation' and v_kind = 'create' then
      v_confirmation := jsonb_populate_record(null::public.analysis_reference_confirmations, v_values);
      insert into public.analysis_reference_confirmations (
        id, study_id, run_id, group_sha256, reference_image_id, basis, export_image_sha256,
        decided_by_member_id
      ) values (
        v_id, p_study_id, v_confirmation.run_id, v_confirmation.group_sha256,
        v_confirmation.reference_image_id, v_confirmation.basis, v_confirmation.export_image_sha256,
        v_confirmation.decided_by_member_id
      );

    elsif v_entity = 'analysis_reference_confirmation' and v_kind = 'update' then
      v_confirmation := jsonb_populate_record(null::public.analysis_reference_confirmations, v_values);
      -- The run and the folder stay as created (protect trigger).
      update public.analysis_reference_confirmations as f set
        reference_image_id = v_confirmation.reference_image_id,
        basis = v_confirmation.basis,
        export_image_sha256 = v_confirmation.export_image_sha256,
        decided_by_member_id = v_confirmation.decided_by_member_id
      where f.id = v_id and f.study_id = p_study_id and f.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- coordinate verifications (0014)
    elsif v_entity = 'analysis_coordinate_verification' and v_kind = 'create' then
      v_verification := jsonb_populate_record(null::public.analysis_coordinate_verifications, v_values);
      insert into public.analysis_coordinate_verifications (
        id, study_id, run_id, group_sha256, reference_image_id, library_image_sha256,
        export_image_sha256, image_width_px, image_height_px, dimension_basis, source_format,
        coordinate_convention, check_codes, known_points, decided_by_member_id
      ) values (
        v_id, p_study_id, v_verification.run_id, v_verification.group_sha256,
        v_verification.reference_image_id, v_verification.library_image_sha256,
        v_verification.export_image_sha256, v_verification.image_width_px,
        v_verification.image_height_px, v_verification.dimension_basis,
        v_verification.source_format, v_verification.coordinate_convention,
        v_verification.check_codes, v_verification.known_points,
        v_verification.decided_by_member_id
      );

    elsif v_entity = 'analysis_coordinate_verification' and v_kind = 'update' then
      v_verification := jsonb_populate_record(null::public.analysis_coordinate_verifications, v_values);
      -- A verification is only withdrawn; everything else stays as recorded.
      update public.analysis_coordinate_verifications as c set
        withdrawn_by_member_id = v_verification.withdrawn_by_member_id
      where c.id = v_id and c.study_id = p_study_id and c.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- section reviews (0012, 0014)
    elsif v_entity = 'analysis_section_review' and v_kind = 'create' then
      v_review := jsonb_populate_record(null::public.analysis_section_reviews, v_values);
      insert into public.analysis_section_reviews (
        id, study_id, run_id, section_sha256, logical_sha256, origin, group_sha256, recording_id,
        session_id, condition_id, printed_language, decision, reason_code, reference_image_id,
        aoi_version_id, source_file_sha256s, label_sha256s, context_sha256, configuration_sha256,
        data_sha256, row_count, quarantined_row_count, print_ms, print_count, illustration_ms,
        illustration_count, other_print_ms, other_print_count, other_page_ms, other_page_count,
        off_book_ms, off_book_count, mapping_missing_ms, mapping_missing_count, unknown_ms,
        unknown_count, flag_codes, quarantine_codes, measurement_source, aoi_set_id,
        aoi_set_version, aoi_geometry_sha256, aoi_image_sha256, coordinate_verification_id,
        classification_algorithm, ignore_ms, ignore_count, outside_all_aois_ms,
        outside_all_aois_count, decided_by_member_id
      ) values (
        v_id, p_study_id, v_review.run_id, v_review.section_sha256, v_review.logical_sha256,
        v_review.origin, v_review.group_sha256, v_review.recording_id, v_review.session_id,
        v_review.condition_id, v_review.printed_language, v_review.decision, v_review.reason_code,
        v_review.reference_image_id, v_review.aoi_version_id, v_review.source_file_sha256s,
        coalesce(v_review.label_sha256s, '{}'), v_review.context_sha256,
        v_review.configuration_sha256, v_review.data_sha256, v_review.row_count,
        v_review.quarantined_row_count, v_review.print_ms, v_review.print_count,
        v_review.illustration_ms, v_review.illustration_count, v_review.other_print_ms,
        v_review.other_print_count, v_review.other_page_ms, v_review.other_page_count,
        v_review.off_book_ms, v_review.off_book_count, v_review.mapping_missing_ms,
        v_review.mapping_missing_count, v_review.unknown_ms, v_review.unknown_count,
        coalesce(v_review.flag_codes, '{}'), coalesce(v_review.quarantine_codes, '{}'),
        v_review.measurement_source, v_review.aoi_set_id, v_review.aoi_set_version,
        v_review.aoi_geometry_sha256, v_review.aoi_image_sha256,
        v_review.coordinate_verification_id, v_review.classification_algorithm,
        v_review.ignore_ms, v_review.ignore_count, v_review.outside_all_aois_ms,
        v_review.outside_all_aois_count, v_review.decided_by_member_id
      );

    elsif v_entity = 'analysis_section_review' and v_kind = 'update' then
      v_review := jsonb_populate_record(null::public.analysis_section_reviews, v_values);
      -- The run, the section and its recording stay as created (protect trigger).
      -- A new decision is a decision of the caller, at the time of the save.
      update public.analysis_section_reviews as s set
        session_id = v_review.session_id,
        condition_id = v_review.condition_id,
        printed_language = v_review.printed_language,
        decision = v_review.decision,
        reason_code = v_review.reason_code,
        reference_image_id = v_review.reference_image_id,
        aoi_version_id = v_review.aoi_version_id,
        source_file_sha256s = v_review.source_file_sha256s,
        label_sha256s = coalesce(v_review.label_sha256s, '{}'),
        context_sha256 = v_review.context_sha256,
        configuration_sha256 = v_review.configuration_sha256,
        data_sha256 = v_review.data_sha256,
        row_count = v_review.row_count,
        quarantined_row_count = v_review.quarantined_row_count,
        print_ms = v_review.print_ms,
        print_count = v_review.print_count,
        illustration_ms = v_review.illustration_ms,
        illustration_count = v_review.illustration_count,
        other_print_ms = v_review.other_print_ms,
        other_print_count = v_review.other_print_count,
        other_page_ms = v_review.other_page_ms,
        other_page_count = v_review.other_page_count,
        off_book_ms = v_review.off_book_ms,
        off_book_count = v_review.off_book_count,
        mapping_missing_ms = v_review.mapping_missing_ms,
        mapping_missing_count = v_review.mapping_missing_count,
        unknown_ms = v_review.unknown_ms,
        unknown_count = v_review.unknown_count,
        flag_codes = coalesce(v_review.flag_codes, '{}'),
        quarantine_codes = coalesce(v_review.quarantine_codes, '{}'),
        aoi_set_id = v_review.aoi_set_id,
        aoi_set_version = v_review.aoi_set_version,
        aoi_geometry_sha256 = v_review.aoi_geometry_sha256,
        aoi_image_sha256 = v_review.aoi_image_sha256,
        coordinate_verification_id = v_review.coordinate_verification_id,
        classification_algorithm = v_review.classification_algorithm,
        ignore_ms = v_review.ignore_ms,
        ignore_count = v_review.ignore_count,
        outside_all_aois_ms = v_review.outside_all_aois_ms,
        outside_all_aois_count = v_review.outside_all_aois_count,
        decided_by_member_id = v_review.decided_by_member_id
      where s.id = v_id and s.study_id = p_study_id and s.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- session choices (0012)
    elsif v_entity = 'analysis_session_choice' and v_kind = 'create' then
      v_choice := jsonb_populate_record(null::public.analysis_session_choices, v_values);
      insert into public.analysis_session_choices (
        id, study_id, run_id, participant_id, session_id, decided_by_member_id
      ) values (
        v_id, p_study_id, v_choice.run_id, v_choice.participant_id, v_choice.session_id,
        v_choice.decided_by_member_id
      );

    elsif v_entity = 'analysis_session_choice' and v_kind = 'update' then
      v_choice := jsonb_populate_record(null::public.analysis_session_choices, v_values);
      -- The run and the child stay as created (protect trigger).
      update public.analysis_session_choices as k set
        session_id = v_choice.session_id,
        decided_by_member_id = v_choice.decided_by_member_id
      where k.id = v_id and k.study_id = p_study_id and k.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- analysis exports (0012)
    elsif v_entity = 'analysis_export' and v_kind = 'create' then
      -- Created only, by an administrator while the study's switch is on (guard
      -- and insert policy). exported_at is set by the guard.
      v_export := jsonb_populate_record(null::public.analysis_exports, v_values);
      insert into public.analysis_exports (
        id, study_id, run_id, analysis_state_sha256, spec_version, file_names, file_sha256s,
        file_row_counts, warning_codes, warning_counts, child_count, h1_count, h2_count, h3_count,
        exported_by_member_id
      ) values (
        v_id, p_study_id, v_export.run_id, v_export.analysis_state_sha256, v_export.spec_version,
        v_export.file_names, v_export.file_sha256s, v_export.file_row_counts,
        coalesce(v_export.warning_codes, '{}'), coalesce(v_export.warning_counts, '{}'),
        v_export.child_count, v_export.h1_count, v_export.h2_count, v_export.h3_count,
        v_export.exported_by_member_id
      );

    -- ---------------------------------------------------------------- AOI sets (0013)
    elsif v_entity = 'aoi_set' and v_kind = 'create' then
      v_aoi_set := jsonb_populate_record(null::public.aoi_sets, v_values);
      -- A new version is an active draft (the status is not taken from the
      -- request). The guard binds it to its reference image revision, checks its
      -- number and geometry, and records the caller as its author; the times
      -- are set by the database.
      insert into public.aoi_sets (
        id, study_id, reference_image_id, version_number, image_sha256, image_width_px,
        image_height_px, regions, resolutions, geometry_sha256, based_on_set_id,
        created_by_member_id, edited_by_member_id
      ) values (
        v_id, p_study_id, v_aoi_set.reference_image_id, v_aoi_set.version_number,
        v_aoi_set.image_sha256, v_aoi_set.image_width_px, v_aoi_set.image_height_px,
        v_aoi_set.regions, v_aoi_set.resolutions, v_aoi_set.geometry_sha256,
        v_aoi_set.based_on_set_id, v_aoi_set.created_by_member_id, v_aoi_set.edited_by_member_id
      );

    elsif v_entity = 'aoi_set' and v_kind = 'update' then
      v_aoi_set := jsonb_populate_record(null::public.aoi_sets, v_values);
      if jsonb_typeof(v_values -> 'archived') is distinct from 'boolean' then
        raise exception 'an AOI set update states whether the record is archived'
          using errcode = '22023';
      end if;
      -- The image binding, number and author stay as created (protect trigger).
      -- The guard allows only the documented status changes, keeps approved and
      -- superseded sets as they are and sets every time.
      update public.aoi_sets as a set
        status = v_aoi_set.status,
        regions = v_aoi_set.regions,
        resolutions = v_aoi_set.resolutions,
        geometry_sha256 = v_aoi_set.geometry_sha256,
        edited_by_member_id = v_aoi_set.edited_by_member_id,
        reviewed_by_member_id = v_aoi_set.reviewed_by_member_id,
        approved_by_member_id = v_aoi_set.approved_by_member_id,
        superseded_by_set_id = v_aoi_set.superseded_by_set_id,
        archived_at = case
          when (v_values ->> 'archived')::boolean then coalesce(a.archived_at, now())
          else null
        end
      where a.id = v_id and a.study_id = p_study_id and a.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- research files (0015)
    elsif v_entity = 'research_file' and v_kind = 'create' then
      v_file := jsonb_populate_record(null::public.research_files, v_values);
      if jsonb_typeof(coalesce(v_values -> 'recording_ids', '[]'::jsonb)) <> 'array' then
        raise exception 'malformed operation values' using errcode = '22023';
      end if;
      -- A reservation. The guard sets the bucket, path, version and status.
      insert into public.research_files (
        id, study_id, file_kind, sha256, byte_size, mime_type, source_type, replaces_file_id,
        reference_image_id, mapper_variant, row_count, image_width_px, image_height_px,
        validation_status, processing_status, uploaded_by_member_id
      ) values (
        v_id, p_study_id, v_file.file_kind, v_file.sha256, v_file.byte_size, v_file.mime_type,
        v_file.source_type, v_file.replaces_file_id, v_file.reference_image_id,
        v_file.mapper_variant, v_file.row_count, v_file.image_width_px, v_file.image_height_px,
        v_file.validation_status, v_file.processing_status, v_file.uploaded_by_member_id
      );
      insert into public.research_file_recordings (study_id, file_id, recording_id)
      select distinct p_study_id, v_id, r.value::uuid
      from jsonb_array_elements_text(coalesce(v_values -> 'recording_ids', '[]'::jsonb)) as r;

    elsif v_entity = 'research_file' and v_kind = 'update' then
      v_file := jsonb_populate_record(null::public.research_files, v_values);
      if jsonb_typeof(v_values -> 'archived') is distinct from 'boolean' then
        raise exception 'a research file update states whether the record is archived'
          using errcode = '22023';
      end if;
      -- Everything else stays as reserved (protect trigger). The guard checks the
      -- status against the stored object.
      update public.research_files as f set
        upload_status = v_file.upload_status,
        validation_status = v_file.validation_status,
        processing_status = v_file.processing_status,
        uploaded_by_member_id = coalesce(v_file.uploaded_by_member_id, f.uploaded_by_member_id),
        archived_at = case
          when (v_values ->> 'archived')::boolean then coalesce(f.archived_at, now())
          else null
        end
      where f.id = v_id and f.study_id = p_study_id and f.version = v_version;
      get diagnostics v_count = row_count;

    elsif v_entity = 'research_enrichment' and v_kind = 'create' then
      v_enrichment := jsonb_populate_record(null::public.research_enrichments, v_values);
      insert into public.research_enrichments (
        id, study_id, group_sha256, member_sha256s, file_sha256s, mapper_variant,
        replaces_enrichment_id, stored_by_member_id
      ) values (
        v_id, p_study_id, v_enrichment.group_sha256, v_enrichment.member_sha256s,
        v_enrichment.file_sha256s, v_enrichment.mapper_variant,
        v_enrichment.replaces_enrichment_id, v_enrichment.stored_by_member_id
      );

    elsif v_entity = 'research_enrichment' and v_kind = 'update' then
      v_enrichment := jsonb_populate_record(null::public.research_enrichments, v_values);
      if jsonb_typeof(v_values -> 'archived') is distinct from 'boolean' then
        raise exception 'an export update states whether the record is archived'
          using errcode = '22023';
      end if;
      update public.research_enrichments as e set
        file_sha256s = v_enrichment.file_sha256s,
        archived_at = case
          when (v_values ->> 'archived')::boolean then coalesce(e.archived_at, now())
          else null
        end
      where e.id = v_id and e.study_id = p_study_id and e.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- acquisitions (0016)
    elsif v_entity = 'research_acquisition' and v_kind = 'create' then
      v_acquisition := jsonb_populate_record(null::public.research_acquisitions, v_values);
      insert into public.research_acquisitions (
        id, study_id, source_kind, evidence, recording_id, pupil_enrichment_id, archive_sha256,
        archive_bytes, found_count, stored_count, already_stored_count, failed_count, outcome,
        reason_code, acquired_by_member_id
      ) values (
        v_id, p_study_id, v_acquisition.source_kind, v_acquisition.evidence, v_acquisition.recording_id,
        v_acquisition.pupil_enrichment_id, v_acquisition.archive_sha256, v_acquisition.archive_bytes,
        v_acquisition.found_count, v_acquisition.stored_count, v_acquisition.already_stored_count,
        v_acquisition.failed_count, v_acquisition.outcome, v_acquisition.reason_code,
        v_acquisition.acquired_by_member_id
      );

    -- ---------------------------------------------------------------- scene videos (0018)
    elsif v_entity = 'scene_video' and v_kind = 'create' then
      -- A reservation. The guard sets the path, the member, the time and the status.
      insert into public.scene_videos (id, study_id, recording_id)
      values (v_id, p_study_id, (v_values ->> 'recording_id')::uuid);

    elsif v_entity = 'scene_video' and v_kind = 'update' then
      v_video := jsonb_populate_record(null::public.scene_videos, v_values);
      if jsonb_typeof(v_values -> 'archived') is distinct from 'boolean' then
        raise exception 'a scene video update states whether the record is archived'
          using errcode = '22023';
      end if;
      update public.scene_videos as v set
        upload_status = v_video.upload_status,
        byte_size = v_video.byte_size,
        crc32 = v_video.crc32,
        archived_at = case
          when (v_values ->> 'archived')::boolean then coalesce(v.archived_at, now())
          else null
        end
      where v.id = v_id and v.study_id = p_study_id and v.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- book packages (0019)
    elsif v_entity = 'book_package' and v_kind = 'create' then
      v_package := jsonb_populate_record(null::public.book_packages, v_values);
      if jsonb_typeof(coalesce(v_values -> 'parts', '[]'::jsonb)) <> 'array' then
        raise exception 'malformed operation values' using errcode = '22023';
      end if;
      -- A reservation with the complete manifest of its archives, in one transaction.
      -- The guards set the version, the paths, the member, the times and the status.
      insert into public.book_packages (
        id, study_id, edition_id, source_type, content_sha256, reference_image_ids, archive_count
      ) values (
        v_id, p_study_id, v_package.edition_id, v_package.source_type, v_package.content_sha256,
        v_package.reference_image_ids, v_package.archive_count
      );
      insert into public.book_package_parts (
        id, study_id, package_id, archive_number, archive_sha256, archive_byte_size, part_number,
        part_count, sha256, byte_size
      )
      select p.id, p_study_id, v_id, p.archive_number, p.archive_sha256, p.archive_byte_size,
        p.part_number, p.part_count, p.sha256, p.byte_size
      from jsonb_populate_recordset(
        null::public.book_package_parts, coalesce(v_values -> 'parts', '[]'::jsonb)) as p;

    elsif v_entity = 'book_package' and v_kind = 'update' then
      v_package := jsonb_populate_record(null::public.book_packages, v_values);
      if jsonb_typeof(v_values -> 'archived') is distinct from 'boolean' then
        raise exception 'a book package update states whether the record is archived'
          using errcode = '22023';
      end if;
      update public.book_packages as b set
        package_status = v_package.package_status,
        archived_at = case
          when (v_values ->> 'archived')::boolean then coalesce(b.archived_at, now())
          else null
        end
      where b.id = v_id and b.study_id = p_study_id and b.version = v_version;
      get diagnostics v_count = row_count;

    elsif v_entity = 'book_package_part' and v_kind = 'update' then
      v_part := jsonb_populate_record(null::public.book_package_parts, v_values);
      update public.book_package_parts as t set upload_status = v_part.upload_status
      where t.id = v_id and t.study_id = p_study_id and t.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- spread decisions (0020)
    elsif v_entity = 'spread_decision' and v_kind = 'create' then
      -- Create only: a changed decision is the next revision, and there is no
      -- update branch. decided_at is set by the guard.
      v_spread := jsonb_populate_record(null::public.spread_decisions, v_values);
      insert into public.spread_decisions (
        id, study_id, condition_id, edition_id, sequence_position, revision, decision,
        reason_code, decided_by_member_id
      ) values (
        v_id, p_study_id, v_spread.condition_id, v_spread.edition_id, v_spread.sequence_position,
        v_spread.revision, v_spread.decision, v_spread.reason_code, v_spread.decided_by_member_id
      );

    elsif v_entity = 'edition_structure' and v_kind = 'create' then
      -- Create only: a changed structure is the next revision of the edition.
      v_structure := jsonb_populate_record(null::public.edition_structures, v_values);
      insert into public.edition_structures (
        id, study_id, edition_id, revision, entries, decided_by_member_id
      ) values (
        v_id, p_study_id, v_structure.edition_id, v_structure.revision, v_structure.entries,
        v_structure.decided_by_member_id
      );

    elsif v_entity = 'integrity_decision' and v_kind = 'create' then
      -- Create only: a changed decision is the next revision of the finding.
      v_integrity := jsonb_populate_record(null::public.integrity_decisions, v_values);
      insert into public.integrity_decisions (
        id, study_id, finding_type, subject_sha256, evidence_sha256, condition_id, recording_id,
        run_id, revision, resolution, reason_code, decided_by_member_id
      ) values (
        v_id, p_study_id, v_integrity.finding_type, v_integrity.subject_sha256,
        v_integrity.evidence_sha256, v_integrity.condition_id, v_integrity.recording_id,
        v_integrity.run_id, v_integrity.revision, v_integrity.resolution, v_integrity.reason_code,
        v_integrity.decided_by_member_id
      );

    else
      raise exception 'unknown operation' using errcode = '22023';
    end if;

    -- An update or archive that changed no row: either someone else saved the
    -- record first (version conflict), or the record is not in this study.
    if v_kind in ('update', 'archive') and v_count = 0 then
      v_exists := case v_entity
        when 'participant' then exists (
          select 1 from public.participants as x where x.id = v_id and x.study_id = p_study_id)
        when 'session' then exists (
          select 1 from public.sessions as x where x.id = v_id and x.study_id = p_study_id)
        when 'condition' then exists (
          select 1 from public.experimental_conditions as x where x.id = v_id and x.study_id = p_study_id)
        when 'recording' then exists (
          select 1 from public.recordings as x where x.id = v_id and x.study_id = p_study_id)
        when 'questionnaire' then exists (
          select 1 from public.questionnaires as x where x.id = v_id and x.study_id = p_study_id)
        when 'task' then exists (
          select 1 from public.tasks as x where x.id = v_id and x.study_id = p_study_id)
        when 'page_turn_coding' then exists (
          select 1 from public.page_turn_codings as x where x.id = v_id and x.study_id = p_study_id)
        when 'h3_decision' then exists (
          select 1 from public.h3_decisions as x where x.id = v_id and x.study_id = p_study_id)
        when 'stimulus_edition' then exists (
          select 1 from public.stimulus_editions as x where x.id = v_id and x.study_id = p_study_id)
        when 'spread_segment' then exists (
          select 1 from public.spread_segments as x where x.id = v_id and x.study_id = p_study_id)
        when 'analysis_run' then exists (
          select 1 from public.analysis_runs as x where x.id = v_id and x.study_id = p_study_id)
        when 'analysis_label_assignment' then exists (
          select 1 from public.analysis_label_assignments as x where x.id = v_id and x.study_id = p_study_id)
        when 'analysis_reference_confirmation' then exists (
          select 1 from public.analysis_reference_confirmations as x where x.id = v_id and x.study_id = p_study_id)
        when 'analysis_coordinate_verification' then exists (
          select 1 from public.analysis_coordinate_verifications as x where x.id = v_id and x.study_id = p_study_id)
        when 'analysis_section_review' then exists (
          select 1 from public.analysis_section_reviews as x where x.id = v_id and x.study_id = p_study_id)
        when 'analysis_session_choice' then exists (
          select 1 from public.analysis_session_choices as x where x.id = v_id and x.study_id = p_study_id)
        when 'aoi_set' then exists (
          select 1 from public.aoi_sets as x where x.id = v_id and x.study_id = p_study_id)
        when 'research_file' then exists (
          select 1 from public.research_files as x where x.id = v_id and x.study_id = p_study_id)
        when 'research_enrichment' then exists (
          select 1 from public.research_enrichments as x where x.id = v_id and x.study_id = p_study_id)
        when 'research_acquisition' then exists (
          select 1 from public.research_acquisitions as x where x.id = v_id and x.study_id = p_study_id)
        when 'scene_video' then exists (
          select 1 from public.scene_videos as x where x.id = v_id and x.study_id = p_study_id)
        when 'book_package' then exists (
          select 1 from public.book_packages as x where x.id = v_id and x.study_id = p_study_id)
        when 'book_package_part' then exists (
          select 1 from public.book_package_parts as x where x.id = v_id and x.study_id = p_study_id)
        else false
      end;
      if v_exists then
        raise exception 'version conflict: the record was changed by someone else'
          using errcode = 'RLC01', detail = v_entity || ':' || v_id::text;
      end if;
      raise exception 'record not found in this study'
        using errcode = 'RLN01', detail = v_entity || ':' || v_id::text;
    end if;
  end loop;
end;
$$;

comment on function public.save_study_changes(uuid, jsonb) is
  'Applies the rows of one user action in one transaction, under the caller''s own rights (RLS). Create, update and archive only; versioned updates. 0007: recorded_at on create, condition_id on update. 0008: page-turn codings. 0009: classification review of recordings. 0010: page-turn observations (coding version 2) and H3 decisions. 0011: stimulus editions, reference image revisions (create only) and spread segments. 0012: analysis runs, source files and AOI versions (create only), label assignments, reference confirmations, section reviews, session choices and analysis exports (create only, administrators while enabled). 0013: AOI geometry sets of reference images (versioned: draft, reviewed, approved, superseded). 0014: measurement source of analysis runs, coordinate verifications (create and withdraw) and the local AOI provenance of section reviews. 0015: research files (reservation, confirmation and state) and stored enrichment exports. 0016: acquisitions from Pupil Cloud (create only). 0018: private copies of scene videos (reservation, confirmation and state). 0019: book packages (manifest, confirmation of parts, completion). 0020: spread decisions (create only). 0021: edition structures (create only, administrators) and integrity decisions (create only).';

-- CREATE OR REPLACE keeps the existing privileges; they are stated again so
-- that this file is correct on its own.
revoke all on function public.save_study_changes(uuid, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.save_study_changes(uuid, jsonb) to authenticated;

notify pgrst, 'reload schema';

-- ############################################################################
-- ## 0022_enrichment_collection.sql
-- ############################################################################

-- =============================================================================
-- Reading Lab – 0022: collection of Pupil Cloud enrichments in batches (Phase 22A)
-- =============================================================================
-- Run after 0021. Adds three tables and the operations that write them. No
-- bucket, switch, policy of Storage or existing row changes, so no preflight
-- query is needed.
--
-- enrichment_batches, enrichment_batch_items
--   Checkpoints of a batch import. The work itself is done by the browser of a
--   signed-in member, one archive per request; these rows say what was asked for,
--   what was finished and why something was not. A refresh of the browser loses no
--   finished work. At most one open item per enrichment and study: a second
--   concurrent batch of the same enrichment is refused by a unique index.
--   An item is claimed for a limited time (lease, database clock). Another member
--   may continue it only after the lease ended.
--   Rows hold identifiers of Pupil Cloud enrichments, hashes, counts and fixed
--   codes. No name, address, header, archive or content is stored.
--
-- enrichment_reference_approvals
--   An explicit decision of a member that the reference image of an export (by its
--   SHA-256) is one revision of an image of the book library. It is reused for
--   every export that carries the identical image. Append only, in revisions. It
--   approves no section and no measurement.
--
-- Viewers read none of the three tables, as with research_acquisitions.
--
-- Errors: 42501 for a missing role, a record on behalf of another member or a
-- refused change; 23505 for an enrichment that is already being collected or a
-- concurrent decision; 23514 for a contradicting record; RLC01 for an item that
-- another member is working on or a changed version.
-- =============================================================================


-- ---------------------------------------------------------------- batches

create table public.enrichment_batches (
  id uuid primary key default gen_random_uuid(),
  study_id uuid not null references public.studies (id),
  -- Enrichments in the project when the batch started. NULL: not known.
  discovered_count integer,
  started_by_member_id uuid not null,
  started_at timestamptz not null default now(),
  cancelled_by_member_id uuid,
  cancelled_at timestamptz,
  created_at timestamptz not null default now(),
  created_by uuid references public.profiles (id),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles (id),
  version integer not null default 1,
  constraint enrichment_batches_started_by_fkey
    foreign key (study_id, started_by_member_id)
    references public.study_members (study_id, id),
  constraint enrichment_batches_cancelled_by_fkey
    foreign key (study_id, cancelled_by_member_id)
    references public.study_members (study_id, id),
  constraint enrichment_batches_count_valid
    check (discovered_count is null or discovered_count between 0 and 100000),
  constraint enrichment_batches_cancelled_consistent
    check (num_nonnulls(cancelled_by_member_id, cancelled_at) in (0, 2)),
  constraint enrichment_batches_version_positive check (version >= 1),
  constraint enrichment_batches_study_id_id_key unique (study_id, id)
);

comment on table public.enrichment_batches is
  'Batch imports of Pupil Cloud enrichments. The state of a batch is derived from its items.';

create index enrichment_batches_started_by_idx on public.enrichment_batches (study_id, started_by_member_id);
create index enrichment_batches_cancelled_by_idx on public.enrichment_batches (study_id, cancelled_by_member_id);

create table public.enrichment_batch_items (
  id uuid primary key default gen_random_uuid(),
  study_id uuid not null references public.studies (id),
  batch_id uuid not null,
  pupil_enrichment_id uuid not null,
  item_status text not null default 'queued',
  -- Attempts since the item was queued by a person.
  attempt_count integer not null default 0,
  -- Not before this time (rate limit, pause between attempts).
  next_attempt_at timestamptz,
  claimed_by_member_id uuid,
  claimed_until timestamptz,
  archive_sha256 text,
  archive_bytes bigint,
  -- Identity of the content, as in research_enrichments.
  group_sha256 text,
  enrichment_id uuid,
  -- A stored export that the content may replace: what the review is about.
  candidate_enrichment_id uuid,
  result text,
  reason_code text,
  recording_count integer,
  unmatched_count integer,
  parser_version text,
  -- Decision of a member on a reviewed item, bound to group_sha256.
  decision text,
  decided_by_member_id uuid,
  decided_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  created_by uuid references public.profiles (id),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles (id),
  version integer not null default 1,
  constraint enrichment_batch_items_batch_fkey
    foreign key (study_id, batch_id)
    references public.enrichment_batches (study_id, id),
  constraint enrichment_batch_items_claimed_by_fkey
    foreign key (study_id, claimed_by_member_id)
    references public.study_members (study_id, id),
  constraint enrichment_batch_items_decided_by_fkey
    foreign key (study_id, decided_by_member_id)
    references public.study_members (study_id, id),
  constraint enrichment_batch_items_enrichment_fkey
    foreign key (study_id, enrichment_id)
    references public.research_enrichments (study_id, id),
  constraint enrichment_batch_items_candidate_fkey
    foreign key (study_id, candidate_enrichment_id)
    references public.research_enrichments (study_id, id),
  constraint enrichment_batch_items_status_valid check (item_status in (
    'queued', 'running', 'imported', 'needs_review', 'failed', 'cancelled')),
  constraint enrichment_batch_items_attempts_valid check (attempt_count between 0 and 100),
  constraint enrichment_batch_items_claim_consistent check (
    case when item_status = 'running' then num_nonnulls(claimed_by_member_id, claimed_until) = 2
      else claimed_until is null end
  ),
  constraint enrichment_batch_items_archive_valid check (
    num_nonnulls(archive_sha256, archive_bytes) in (0, 2)
    and (archive_sha256 is null or archive_sha256 ~ '^[0-9a-f]{64}$')
    and (archive_bytes is null or archive_bytes between 1 and 1073741824)
  ),
  constraint enrichment_batch_items_group_valid
    check (group_sha256 is null or group_sha256 ~ '^[0-9a-f]{64}$'),
  constraint enrichment_batch_items_result_valid check (
    case when item_status = 'imported'
      then result in ('imported', 'already_imported', 'revision') and result is not null
        and num_nonnulls(enrichment_id, group_sha256, archive_sha256, parser_version) = 4
      else result is null and enrichment_id is null end
  ),
  constraint enrichment_batch_items_reason_valid
    check (reason_code is null or reason_code ~ '^[a-z][a-z_]{1,39}$'),
  constraint enrichment_batch_items_reason_consistent
    check (item_status not in ('failed', 'needs_review') or reason_code is not null),
  constraint enrichment_batch_items_counts_valid check (
    (recording_count is null or recording_count between 0 and 10000)
    and (unmatched_count is null or unmatched_count between 0 and 10000)
  ),
  constraint enrichment_batch_items_parser_valid
    check (parser_version is null or parser_version ~ '^[a-z0-9][a-z0-9._-]{0,39}$'),
  constraint enrichment_batch_items_decision_valid check (
    num_nonnulls(decision, decided_by_member_id, decided_at) in (0, 3)
    and (decision is null or (decision in ('replace', 'separate') and group_sha256 is not null))
    and (decision is distinct from 'replace' or candidate_enrichment_id is not null)
  ),
  constraint enrichment_batch_items_completed_consistent check (
    (item_status in ('queued', 'running')) = (completed_at is null)),
  constraint enrichment_batch_items_version_positive check (version >= 1),
  constraint enrichment_batch_items_batch_enrichment_unique unique (batch_id, pupil_enrichment_id)
);

comment on table public.enrichment_batch_items is
  'One enrichment of a batch import: progress, lease, hashes, counts and reason codes. No names, addresses or content. Imported items do not change.';

-- One open item per enrichment: two batches never collect the same enrichment at once.
create unique index enrichment_batch_items_one_open
  on public.enrichment_batch_items (study_id, pupil_enrichment_id)
  where item_status in ('queued', 'running');
create index enrichment_batch_items_batch_idx on public.enrichment_batch_items (study_id, batch_id);
create index enrichment_batch_items_claimed_by_idx on public.enrichment_batch_items (study_id, claimed_by_member_id);
create index enrichment_batch_items_decided_by_idx on public.enrichment_batch_items (study_id, decided_by_member_id);
create index enrichment_batch_items_enrichment_idx on public.enrichment_batch_items (study_id, enrichment_id);
create index enrichment_batch_items_candidate_idx on public.enrichment_batch_items (study_id, candidate_enrichment_id);

-- ---------------------------------------------------------------- reference approvals

create table public.enrichment_reference_approvals (
  id uuid primary key default gen_random_uuid(),
  study_id uuid not null references public.studies (id),
  -- The reference image of an export, by content.
  export_image_sha256 text not null,
  image_width_px integer not null,
  image_height_px integer not null,
  -- 1, 2, ... for one image. The highest revision applies.
  revision integer not null,
  -- NULL: the previous approval was withdrawn.
  reference_image_id uuid,
  -- Set by the guard from the library.
  library_image_sha256 text,
  basis text,
  decided_by_member_id uuid not null,
  decided_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  created_by uuid references public.profiles (id),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles (id),
  version integer not null default 1,
  constraint enrichment_reference_approvals_image_fkey
    foreign key (study_id, reference_image_id)
    references public.reference_images (study_id, id),
  constraint enrichment_reference_approvals_decided_by_fkey
    foreign key (study_id, decided_by_member_id)
    references public.study_members (study_id, id),
  constraint enrichment_reference_approvals_hash_valid check (
    export_image_sha256 ~ '^[0-9a-f]{64}$'
    and (library_image_sha256 is null or library_image_sha256 ~ '^[0-9a-f]{64}$')
  ),
  constraint enrichment_reference_approvals_size_valid
    check (image_width_px between 1 and 20000 and image_height_px between 1 and 20000),
  constraint enrichment_reference_approvals_revision_valid check (revision between 1 and 9999),
  constraint enrichment_reference_approvals_basis_valid check (
    num_nonnulls(reference_image_id, library_image_sha256, basis) in (0, 3)
    and (basis is null or basis in ('content', 'visual'))
  ),
  constraint enrichment_reference_approvals_version_positive check (version >= 1),
  constraint enrichment_reference_approvals_revision_unique
    unique (study_id, export_image_sha256, revision)
);

comment on table public.enrichment_reference_approvals is
  'Explicit decisions that the reference image of an export is one revision of a library image, reused for identical images. Append only; the highest revision applies. Approves no section and no measurement.';

create index enrichment_reference_approvals_image_idx
  on public.enrichment_reference_approvals (study_id, reference_image_id);
create index enrichment_reference_approvals_decided_by_idx
  on public.enrichment_reference_approvals (study_id, decided_by_member_id);

-- ---------------------------------------------------------------- guards

create function private.guard_enrichment_batch()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_is_api_request boolean := current_user in ('authenticated', 'anon');
begin
  if tg_op = 'INSERT' then
    if v_is_api_request then
      new.started_by_member_id := private.current_member_id(new.study_id);
      if not private.research_storage_enabled(new.study_id, 'mapped_fixations') then
        raise exception 'storage of enrichment exports is not enabled in the study' using errcode = '42501';
      end if;
    end if;
    new.started_at := now();
    new.cancelled_at := null;
    new.cancelled_by_member_id := null;
    return new;
  end if;
  if old.cancelled_at is not null then
    raise exception 'a cancelled batch does not change' using errcode = '42501';
  end if;
  if new.cancelled_at is not null then
    new.cancelled_at := now();
    if v_is_api_request then
      new.cancelled_by_member_id := private.current_member_id(new.study_id);
    end if;
  end if;
  return new;
end;
$$;

-- Cancelling a batch closes its open items in the same transaction, so that the
-- enrichments are free for another batch. What was imported stays.
create function private.close_cancelled_batch()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if old.cancelled_at is null and new.cancelled_at is not null then
    update public.enrichment_batch_items set item_status = 'cancelled'
    where study_id = new.study_id and batch_id = new.id and item_status in ('queued', 'running');
  end if;
  return null;
end;
$$;

create function private.guard_enrichment_batch_item()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  c_lease constant interval := interval '10 minutes';
  v_is_api_request boolean := current_user in ('authenticated', 'anon');
  v_member uuid;
  v_is_holder boolean;
  v_cancelled timestamptz;
begin
  if tg_op = 'INSERT' then
    new.item_status := 'queued';
    new.attempt_count := 0;
    new.next_attempt_at := null;
    new.claimed_by_member_id := null;
    new.claimed_until := null;
    new.archive_sha256 := null;
    new.archive_bytes := null;
    new.group_sha256 := null;
    new.enrichment_id := null;
    new.candidate_enrichment_id := null;
    new.result := null;
    new.reason_code := null;
    new.recording_count := null;
    new.unmatched_count := null;
    new.parser_version := null;
    new.decision := null;
    new.decided_by_member_id := null;
    new.decided_at := null;
    new.completed_at := null;
    return new;
  end if;

  select b.cancelled_at into v_cancelled from public.enrichment_batches as b
  where b.study_id = old.study_id and b.id = old.batch_id;
  if v_is_api_request then
    v_member := private.current_member_id(old.study_id);
  else
    v_member := coalesce(new.claimed_by_member_id, old.claimed_by_member_id);
  end if;
  v_is_holder := old.claimed_by_member_id is not distinct from v_member;

  if not (case old.item_status
    when 'queued' then new.item_status in ('running', 'cancelled')
    when 'running' then true
    when 'failed' then new.item_status = 'queued'
    when 'needs_review' then new.item_status in ('queued', 'cancelled')
    else false
  end) then
    raise exception 'an item does not go from % to %', old.item_status, new.item_status using errcode = '42501';
  end if;
  if v_cancelled is not null and new.item_status <> 'cancelled' then
    raise exception 'the batch was cancelled' using errcode = '42501';
  end if;

  -- The times, the member and the attempts are never taken from the request.
  new.claimed_by_member_id := old.claimed_by_member_id;
  new.claimed_until := null;
  new.completed_at := null;
  new.attempt_count := old.attempt_count;

  if new.item_status = 'running' then
    if old.item_status = 'running' and not v_is_holder and old.claimed_until > now() then
      raise exception 'another member is working on this enrichment' using errcode = 'RLC01';
    end if;
    if old.item_status = 'queued' and old.next_attempt_at > now() then
      raise exception 'the next attempt is not due yet' using errcode = 'RLC01';
    end if;
    if old.item_status = 'queued' or not v_is_holder or old.claimed_until <= now() then
      new.attempt_count := old.attempt_count + 1;
    end if;
    new.claimed_by_member_id := v_member;
    new.claimed_until := now() + c_lease;
    new.next_attempt_at := null;
    -- A claim reports nothing; the reviewed content and its decision stay.
    new.group_sha256 := old.group_sha256;
    new.candidate_enrichment_id := old.candidate_enrichment_id;
    new.decision := old.decision;
    new.decided_by_member_id := old.decided_by_member_id;
    new.decided_at := old.decided_at;
    new.reason_code := null;
    return new;
  end if;

  if old.item_status = 'running' and new.item_status <> 'cancelled' and not v_is_holder then
    raise exception 'another member is working on this enrichment' using errcode = 'RLC01';
  end if;

  if new.item_status = 'queued' then
    if old.item_status in ('failed', 'needs_review') then
      new.attempt_count := 0;
      new.next_attempt_at := null;
      new.group_sha256 := old.group_sha256;
      new.candidate_enrichment_id := old.candidate_enrichment_id;
      if new.decision is not null then
        if old.item_status <> 'needs_review' or old.reason_code not in ('changed_revision', 'possible_revision') then
          raise exception 'a decision answers a reviewed revision' using errcode = '23514';
        end if;
        new.decided_by_member_id := coalesce(v_member, new.decided_by_member_id);
        new.decided_at := now();
      end if;
    else
      -- Returned by the member who worked on it: a pause before the next attempt.
      new.decision := old.decision;
      new.decided_by_member_id := old.decided_by_member_id;
      new.decided_at := old.decided_at;
      new.group_sha256 := old.group_sha256;
      new.candidate_enrichment_id := old.candidate_enrichment_id;
    end if;
    return new;
  end if;

  new.next_attempt_at := null;
  new.completed_at := now();
  if new.item_status = 'imported' then
    new.decision := old.decision;
    new.decided_by_member_id := old.decided_by_member_id;
    new.decided_at := old.decided_at;
    if not exists (
      select 1 from public.research_enrichments as e
      where e.study_id = new.study_id and e.id = new.enrichment_id
        and e.group_sha256 = new.group_sha256 and e.archived_at is null
    ) then
      raise exception 'an item is imported only when its export is stored' using errcode = '23514';
    end if;
  else
    -- A decision applies to the content it was made on, and is used once.
    new.decision := null;
    new.decided_by_member_id := null;
    new.decided_at := null;
  end if;
  return new;
end;
$$;

create function private.guard_enrichment_reference_approval()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_is_api_request boolean := current_user in ('authenticated', 'anon');
  v_last integer;
  v_last_image uuid;
begin
  if tg_op = 'UPDATE' then
    raise exception 'an approval does not change: a new revision is recorded' using errcode = '42501';
  end if;
  new.decided_at := now();
  if v_is_api_request then
    new.decided_by_member_id := private.current_member_id(new.study_id);
  end if;

  select a.revision, a.reference_image_id into v_last, v_last_image
  from public.enrichment_reference_approvals as a
  where a.study_id = new.study_id and a.export_image_sha256 = new.export_image_sha256
  order by a.revision desc
  limit 1;
  if new.revision <> coalesce(v_last, 0) + 1 then
    raise exception 'another decision on this image was recorded' using errcode = '23505';
  end if;
  if new.reference_image_id is null and v_last_image is null then
    raise exception 'there is no approval to withdraw' using errcode = '23514';
  end if;

  -- Only an image that a stored export of the study carries, with its dimensions.
  if not exists (
    select 1 from public.research_files as f
    where f.study_id = new.study_id and f.file_kind = 'export_reference_image'
      and f.sha256 = new.export_image_sha256 and f.upload_status = 'stored'
      and f.image_width_px = new.image_width_px and f.image_height_px = new.image_height_px
  ) then
    raise exception 'the reference image of a stored export is approved' using errcode = '23514';
  end if;

  if new.reference_image_id is null then
    new.library_image_sha256 := null;
    new.basis := null;
  else
    select i.content_sha256 into new.library_image_sha256
    from public.reference_images as i
    where i.study_id = new.study_id and i.id = new.reference_image_id;
    if new.library_image_sha256 is null then
      raise exception 'the library image is not in this study' using errcode = '23503';
    end if;
    new.basis := case when new.library_image_sha256 = new.export_image_sha256 then 'content' else 'visual' end;
  end if;
  return new;
end;
$$;

revoke all on function private.guard_enrichment_batch() from public, anon, authenticated;
revoke all on function private.close_cancelled_batch() from public, anon, authenticated;
revoke all on function private.guard_enrichment_batch_item() from public, anon, authenticated;
revoke all on function private.guard_enrichment_reference_approval() from public, anon, authenticated;

create trigger enrichment_batches_10_protect before update on public.enrichment_batches
  for each row execute function private.protect_columns(
    'id', 'study_id', 'discovered_count', 'started_by_member_id', 'started_at');
create trigger enrichment_batches_20_guard before insert or update on public.enrichment_batches
  for each row execute function private.guard_enrichment_batch();
create trigger enrichment_batches_90_stamp before insert or update on public.enrichment_batches
  for each row execute function private.stamp_row();
create trigger enrichment_batches_95_close after update on public.enrichment_batches
  for each row execute function private.close_cancelled_batch();
create trigger enrichment_batches_audit after insert or update or delete on public.enrichment_batches
  for each row execute function private.write_audit();

create trigger enrichment_batch_items_10_protect before update on public.enrichment_batch_items
  for each row execute function private.protect_columns('id', 'study_id', 'batch_id', 'pupil_enrichment_id');
create trigger enrichment_batch_items_20_guard before insert or update on public.enrichment_batch_items
  for each row execute function private.guard_enrichment_batch_item();
create trigger enrichment_batch_items_90_stamp before insert or update on public.enrichment_batch_items
  for each row execute function private.stamp_row();
create trigger enrichment_batch_items_audit after insert or update or delete on public.enrichment_batch_items
  for each row execute function private.write_audit();

create trigger enrichment_reference_approvals_20_guard before insert or update on public.enrichment_reference_approvals
  for each row execute function private.guard_enrichment_reference_approval();
create trigger enrichment_reference_approvals_90_stamp before insert or update on public.enrichment_reference_approvals
  for each row execute function private.stamp_row();
create trigger enrichment_reference_approvals_audit after insert or update or delete on public.enrichment_reference_approvals
  for each row execute function private.write_audit();

-- ---------------------------------------------------------------- access

alter table public.enrichment_batches enable row level security;
alter table public.enrichment_batch_items enable row level security;
alter table public.enrichment_reference_approvals enable row level security;

create policy enrichment_batches_select_reader on public.enrichment_batches
  for select to authenticated
  using (study_id = any ((select private.research_reader_study_ids())::uuid[]));
create policy enrichment_batches_insert_writer on public.enrichment_batches
  for insert to authenticated
  with check (study_id = any ((select private.writable_study_ids())::uuid[]));
create policy enrichment_batches_update_writer on public.enrichment_batches
  for update to authenticated
  using (study_id = any ((select private.writable_study_ids())::uuid[]))
  with check (study_id = any ((select private.writable_study_ids())::uuid[]));

create policy enrichment_batch_items_select_reader on public.enrichment_batch_items
  for select to authenticated
  using (study_id = any ((select private.research_reader_study_ids())::uuid[]));
create policy enrichment_batch_items_insert_writer on public.enrichment_batch_items
  for insert to authenticated
  with check (study_id = any ((select private.writable_study_ids())::uuid[]));
create policy enrichment_batch_items_update_writer on public.enrichment_batch_items
  for update to authenticated
  using (study_id = any ((select private.writable_study_ids())::uuid[]))
  with check (study_id = any ((select private.writable_study_ids())::uuid[]));

create policy enrichment_reference_approvals_select_reader on public.enrichment_reference_approvals
  for select to authenticated
  using (study_id = any ((select private.research_reader_study_ids())::uuid[]));
create policy enrichment_reference_approvals_insert_writer on public.enrichment_reference_approvals
  for insert to authenticated
  with check (study_id = any ((select private.writable_study_ids())::uuid[]));

revoke all on table public.enrichment_batches, public.enrichment_batch_items, public.enrichment_reference_approvals
  from public, anon, authenticated, service_role;
grant select, insert, update on table public.enrichment_batches to authenticated;
grant select, insert, update on table public.enrichment_batch_items to authenticated;
grant select, insert on table public.enrichment_reference_approvals to authenticated;
grant select, insert, update on table public.enrichment_batches to service_role;
grant select, insert, update on table public.enrichment_batch_items to service_role;
grant select, insert on table public.enrichment_reference_approvals to service_role;

-- ---------------------------------------------------------------- save function

create or replace function public.save_study_changes(p_study_id uuid, p_operations jsonb)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  c_max_operations constant integer := 2000;
  v_op jsonb;
  v_entity text;
  v_kind text;
  v_id uuid;
  v_version integer;
  v_values jsonb;
  v_count integer;
  v_exists boolean;
  v_created_sessions uuid[] := '{}';
  v_participant public.participants;
  v_session public.sessions;
  v_condition public.experimental_conditions;
  v_recording public.recordings;
  v_questionnaire public.questionnaires;
  v_task public.tasks;
  v_coding public.page_turn_codings;
  v_decision public.h3_decisions;
  v_edition public.stimulus_editions;
  v_image public.reference_images;
  v_segment public.spread_segments;
  v_run public.analysis_runs;
  v_source public.analysis_source_files;
  v_aoi public.analysis_aoi_versions;
  v_label public.analysis_label_assignments;
  v_confirmation public.analysis_reference_confirmations;
  v_review public.analysis_section_reviews;
  v_choice public.analysis_session_choices;
  v_export public.analysis_exports;
  v_aoi_set public.aoi_sets;
  v_verification public.analysis_coordinate_verifications;
  v_file public.research_files;
  v_enrichment public.research_enrichments;
  v_acquisition public.research_acquisitions;
  v_video public.scene_videos;
  v_package public.book_packages;
  v_part public.book_package_parts;
  v_spread public.spread_decisions;
  v_structure public.edition_structures;
  v_integrity public.integrity_decisions;
  v_batch public.enrichment_batches;
  v_item public.enrichment_batch_items;
  v_approval public.enrichment_reference_approvals;
begin
  if p_study_id is null or p_operations is null or jsonb_typeof(p_operations) <> 'array' then
    raise exception 'malformed change set' using errcode = '22023';
  end if;
  if jsonb_array_length(p_operations) = 0 or jsonb_array_length(p_operations) > c_max_operations then
    raise exception 'a change set holds between 1 and % operations', c_max_operations
      using errcode = '22023';
  end if;

  -- The role comes from the membership in the database, never from the request.
  if not (p_study_id = any ((select private.writable_study_ids())::uuid[])) then
    raise exception 'no write access to this study' using errcode = '42501';
  end if;

  for v_op in select o.value from jsonb_array_elements(p_operations) as o loop
    if jsonb_typeof(v_op) <> 'object' then
      raise exception 'malformed operation' using errcode = '22023';
    end if;
    v_entity := v_op ->> 'entity';
    v_kind := v_op ->> 'kind';
    v_id := (v_op ->> 'id')::uuid;
    v_version := (v_op ->> 'version')::integer;
    v_values := coalesce(v_op -> 'values', '{}'::jsonb);
    if jsonb_typeof(v_values) <> 'object' then
      raise exception 'malformed operation values' using errcode = '22023';
    end if;
    if v_kind in ('update', 'archive') and (v_id is null or v_version is null) then
      raise exception 'an update names the record and the version it was based on'
        using errcode = '22023';
    end if;
    if v_kind = 'create' and v_id is null then
      raise exception 'a new record needs an identifier' using errcode = '22023';
    end if;

    v_count := null;

    -- ---------------------------------------------------------------- participants
    if v_entity = 'participant' and v_kind = 'create' then
      v_participant := jsonb_populate_record(null::public.participants, v_values);
      insert into public.participants (
        id, study_id, role, participant_code, dyad_code, family_code, sex,
        language_exposure, status, registered_on
      ) values (
        v_id, p_study_id, v_participant.role, v_participant.participant_code,
        v_participant.dyad_code, v_participant.family_code, v_participant.sex,
        v_participant.language_exposure, v_participant.status, v_participant.registered_on
      );

    elsif v_entity = 'participant' and v_kind = 'update' then
      v_participant := jsonb_populate_record(null::public.participants, v_values);
      if jsonb_typeof(v_values -> 'archived') is distinct from 'boolean' then
        raise exception 'a participant update states whether the record is archived'
          using errcode = '22023';
      end if;
      update public.participants as p set
        participant_code = v_participant.participant_code,
        family_code = v_participant.family_code,
        sex = v_participant.sex,
        language_exposure = v_participant.language_exposure,
        status = v_participant.status,
        registered_on = v_participant.registered_on,
        -- The archive guard sets the time and actor and requires an administrator
        -- when the archive state changes.
        archived_at = case
          when (v_values ->> 'archived')::boolean then coalesce(p.archived_at, now())
          else null
        end
      where p.id = v_id and p.study_id = p_study_id and p.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- sessions
    elsif v_entity = 'session' and v_kind = 'create' then
      v_session := jsonb_populate_record(null::public.sessions, v_values);
      -- The three expected condition rows are created by the trigger of 0001.
      insert into public.sessions (
        id, study_id, participant_id, sequence_number, status, experiment_date, age_months,
        researcher_member_id, protocol_version, assigned_order, participation,
        completion_reason, interruption_reasons
      ) values (
        v_id, p_study_id, v_session.participant_id, v_session.sequence_number, v_session.status,
        v_session.experiment_date, v_session.age_months, v_session.researcher_member_id,
        v_session.protocol_version, v_session.assigned_order, v_session.participation,
        v_session.completion_reason, v_session.interruption_reasons
      );
      v_created_sessions := v_created_sessions || v_id;

    elsif v_entity = 'session' and v_kind = 'update' then
      v_session := jsonb_populate_record(null::public.sessions, v_values);
      update public.sessions as s set
        status = v_session.status,
        experiment_date = v_session.experiment_date,
        age_months = v_session.age_months,
        researcher_member_id = v_session.researcher_member_id,
        protocol_version = v_session.protocol_version,
        assigned_order = v_session.assigned_order,
        participation = v_session.participation,
        completion_reason = v_session.completion_reason,
        interruption_reasons = v_session.interruption_reasons
      where s.id = v_id and s.study_id = p_study_id and s.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- conditions
    elsif v_entity = 'condition' and v_kind = 'update' then
      v_condition := jsonb_populate_record(null::public.experimental_conditions, v_values);
      update public.experimental_conditions as c set
        story_id = v_condition.story_id,
        printed_language = v_condition.printed_language,
        presentation_order = v_condition.presentation_order,
        participation = v_condition.participation,
        spreads_presented = v_condition.spreads_presented,
        interruption_reason = v_condition.interruption_reason
      where c.id = v_id and c.study_id = p_study_id and c.version = v_version;
      get diagnostics v_count = row_count;

    elsif v_entity = 'condition' and v_kind = 'initialize' then
      -- The observed values of a condition of a session created earlier in this
      -- same change set. The row was created by the database a moment ago, so it
      -- is identified by session and type instead of by a version.
      v_condition := jsonb_populate_record(null::public.experimental_conditions, v_values);
      if v_condition.session_id is null or not (v_condition.session_id = any (v_created_sessions)) then
        raise exception 'conditions can be initialised only for a session created in the same change set'
          using errcode = '22023';
      end if;
      update public.experimental_conditions as c set
        story_id = v_condition.story_id,
        printed_language = v_condition.printed_language,
        presentation_order = v_condition.presentation_order,
        participation = v_condition.participation,
        spreads_presented = v_condition.spreads_presented,
        interruption_reason = v_condition.interruption_reason
      where c.study_id = p_study_id
        and c.session_id = v_condition.session_id
        and c.condition_type = v_condition.condition_type;
      get diagnostics v_count = row_count;
      if v_count <> 1 then
        raise exception 'unknown condition type' using errcode = '22023';
      end if;

    -- ---------------------------------------------------------------- recordings
    elsif v_entity = 'recording' and v_kind = 'create' then
      v_recording := jsonb_populate_record(null::public.recordings, v_values);
      -- 0009: a create without a classification (for example from the Edge
      -- Function pupil-sync-recordings of Phase 10A) is "pending".
      insert into public.recordings (
        id, study_id, session_id, condition_id, pupil_cloud_recording_id, recorded_at,
        duration_seconds, availability, quality_review, mapping_status, aoi_status,
        quality_flags, classification_status, observed_story_id, observed_printed_language
      ) values (
        v_id, p_study_id, v_recording.session_id, v_recording.condition_id,
        v_recording.pupil_cloud_recording_id, v_recording.recorded_at,
        v_recording.duration_seconds, v_recording.availability, v_recording.quality_review,
        v_recording.mapping_status, v_recording.aoi_status, v_recording.quality_flags,
        coalesce(v_recording.classification_status, 'pending'),
        v_recording.observed_story_id, v_recording.observed_printed_language
      );

    elsif v_entity = 'recording' and v_kind = 'update' then
      v_recording := jsonb_populate_record(null::public.recordings, v_values);
      -- 0007: an update states the condition explicitly (NULL = not classified),
      -- so that a payload without the key cannot clear a classification.
      if not (v_values ? 'condition_id') then
        raise exception 'a recording update states its condition' using errcode = '22023';
      end if;
      -- The session and the start time stay as created; the composite foreign
      -- key keeps the condition in the session of the recording.
      update public.recordings as r set
        condition_id = v_recording.condition_id,
        pupil_cloud_recording_id = v_recording.pupil_cloud_recording_id,
        duration_seconds = v_recording.duration_seconds,
        availability = v_recording.availability,
        quality_review = v_recording.quality_review,
        mapping_status = v_recording.mapping_status,
        aoi_status = v_recording.aoi_status,
        quality_flags = v_recording.quality_flags,
        -- 0009: the classification review is written only when the update states
        -- it, all three columns together; an update without it (an earlier
        -- build) keeps them as they are. The check constraint
        -- recordings_classification_consistent keeps them consistent with the
        -- condition.
        classification_status = case when v_values ? 'classification_status'
          then v_recording.classification_status else r.classification_status end,
        observed_story_id = case when v_values ? 'classification_status'
          then v_recording.observed_story_id else r.observed_story_id end,
        observed_printed_language = case when v_values ? 'classification_status'
          then v_recording.observed_printed_language else r.observed_printed_language end
      where r.id = v_id and r.study_id = p_study_id and r.version = v_version;
      get diagnostics v_count = row_count;

    elsif v_entity = 'recording' and v_kind = 'archive' then
      -- Removing a recording reference keeps the row: it is archived, which only
      -- an administrator may do (archive guard).
      update public.recordings as r set archived_at = now()
      where r.id = v_id and r.study_id = p_study_id and r.version = v_version
        and r.archived_at is null;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- questionnaires
    elsif v_entity = 'questionnaire' and v_kind = 'create' then
      v_questionnaire := jsonb_populate_record(null::public.questionnaires, v_values);
      insert into public.questionnaires (
        id, study_id, participant_id, session_id, questionnaire_type, questionnaire_version,
        status, completed_on, vocabulary_score, grammatical_complexity_score, language_use_score
      ) values (
        v_id, p_study_id, v_questionnaire.participant_id, v_questionnaire.session_id,
        v_questionnaire.questionnaire_type, v_questionnaire.questionnaire_version,
        v_questionnaire.status, v_questionnaire.completed_on, v_questionnaire.vocabulary_score,
        v_questionnaire.grammatical_complexity_score, v_questionnaire.language_use_score
      );

    elsif v_entity = 'questionnaire' and v_kind = 'update' then
      v_questionnaire := jsonb_populate_record(null::public.questionnaires, v_values);
      update public.questionnaires as q set
        questionnaire_version = v_questionnaire.questionnaire_version,
        status = v_questionnaire.status,
        completed_on = v_questionnaire.completed_on,
        vocabulary_score = v_questionnaire.vocabulary_score,
        grammatical_complexity_score = v_questionnaire.grammatical_complexity_score,
        language_use_score = v_questionnaire.language_use_score
      where q.id = v_id and q.study_id = p_study_id and q.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- tasks
    elsif v_entity = 'task' and v_kind = 'create' then
      v_task := jsonb_populate_record(null::public.tasks, v_values);
      insert into public.tasks (
        id, study_id, title, category, status, due_on, assignee_member_id, participant_id,
        recording_id
      ) values (
        v_id, p_study_id, v_task.title, v_task.category, v_task.status, v_task.due_on,
        v_task.assignee_member_id, v_task.participant_id, v_task.recording_id
      );

    elsif v_entity = 'task' and v_kind = 'update' then
      v_task := jsonb_populate_record(null::public.tasks, v_values);
      update public.tasks as t set
        title = v_task.title,
        category = v_task.category,
        status = v_task.status,
        due_on = v_task.due_on,
        assignee_member_id = v_task.assignee_member_id,
        participant_id = v_task.participant_id,
        recording_id = v_task.recording_id
      where t.id = v_id and t.study_id = p_study_id and t.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- page-turn codings (0008)
    elsif v_entity = 'page_turn_coding' and v_kind = 'create' then
      v_coding := jsonb_populate_record(null::public.page_turn_codings, v_values);
      -- 0010: start_captured and assistance (coding version 2). reviewed_at is
      -- set by the review guard, never by the request.
      insert into public.page_turn_codings (
        id, study_id, condition_id, recording_id, direction, presented_open_at_middle,
        first_turn_time_ms, coder_member_id, coding_version, coded_on, start_captured,
        assistance
      ) values (
        v_id, p_study_id, v_coding.condition_id, v_coding.recording_id, v_coding.direction,
        v_coding.presented_open_at_middle, v_coding.first_turn_time_ms, v_coding.coder_member_id,
        v_coding.coding_version, v_coding.coded_on, v_coding.start_captured, v_coding.assistance
      );

    elsif v_entity = 'page_turn_coding' and v_kind = 'update' then
      v_coding := jsonb_populate_record(null::public.page_turn_codings, v_values);
      if jsonb_typeof(v_values -> 'archived') is distinct from 'boolean' then
        raise exception 'a page-turn coding update states whether the record is archived'
          using errcode = '22023';
      end if;
      -- The condition and the coding version stay as created (protect trigger).
      update public.page_turn_codings as k set
        recording_id = v_coding.recording_id,
        direction = v_coding.direction,
        presented_open_at_middle = v_coding.presented_open_at_middle,
        first_turn_time_ms = v_coding.first_turn_time_ms,
        coder_member_id = v_coding.coder_member_id,
        coded_on = v_coding.coded_on,
        -- 0010: written only when the update states them (an earlier build keeps
        -- them); the check constraint requires them from coding version 2.
        start_captured = case when v_values ? 'start_captured'
          then v_coding.start_captured else k.start_captured end,
        assistance = case when v_values ? 'assistance'
          then v_coding.assistance else k.assistance end,
        -- The archive guard sets the time and actor and requires an administrator
        -- when the archive state changes.
        archived_at = case
          when (v_values ->> 'archived')::boolean then coalesce(k.archived_at, now())
          else null
        end
      where k.id = v_id and k.study_id = p_study_id and k.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- H3 decisions (0010)
    elsif v_entity = 'h3_decision' and v_kind = 'create' then
      v_decision := jsonb_populate_record(null::public.h3_decisions, v_values);
      -- decided_at is set by the guard; decided_by_member_id must be the caller.
      insert into public.h3_decisions (
        id, study_id, participant_id, outcome, coding_id, reason, decided_by_member_id
      ) values (
        v_id, p_study_id, v_decision.participant_id, v_decision.outcome, v_decision.coding_id,
        v_decision.reason, v_decision.decided_by_member_id
      );

    elsif v_entity = 'h3_decision' and v_kind = 'update' then
      v_decision := jsonb_populate_record(null::public.h3_decisions, v_values);
      if jsonb_typeof(v_values -> 'archived') is distinct from 'boolean' then
        raise exception 'an H3 decision update states whether the record is archived'
          using errcode = '22023';
      end if;
      -- The child stays as created (protect trigger). A correction is a new
      -- decision of the caller, at the time of the save.
      update public.h3_decisions as d set
        outcome = v_decision.outcome,
        coding_id = v_decision.coding_id,
        reason = v_decision.reason,
        decided_by_member_id = v_decision.decided_by_member_id,
        archived_at = case
          when (v_values ->> 'archived')::boolean then coalesce(d.archived_at, now())
          else null
        end
      where d.id = v_id and d.study_id = p_study_id and d.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- stimulus editions (0011)
    elsif v_entity = 'stimulus_edition' and v_kind = 'create' then
      v_edition := jsonb_populate_record(null::public.stimulus_editions, v_values);
      insert into public.stimulus_editions (
        id, study_id, story_id, printed_language, edition_code
      ) values (
        v_id, p_study_id, v_edition.story_id, v_edition.printed_language, v_edition.edition_code
      );

    elsif v_entity = 'stimulus_edition' and v_kind = 'update' then
      if jsonb_typeof(v_values -> 'archived') is distinct from 'boolean' then
        raise exception 'an edition update states whether the record is archived'
          using errcode = '22023';
      end if;
      -- The story, language and code stay as created (protect trigger); only the
      -- archive state changes, which the archive guard allows administrators only.
      update public.stimulus_editions as e set
        archived_at = case
          when (v_values ->> 'archived')::boolean then coalesce(e.archived_at, now())
          else null
        end
      where e.id = v_id and e.study_id = p_study_id and e.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- reference images (0011)
    elsif v_entity = 'reference_image' and v_kind = 'create' then
      -- A revision is created only; there is no update branch. Metadata and the
      -- SHA-256 only: no image, file name or path is ever sent.
      v_image := jsonb_populate_record(null::public.reference_images, v_values);
      insert into public.reference_images (
        id, study_id, edition_id, sequence_position, image_kind, revision, content_sha256,
        width_px, height_px, byte_size, page_label
      ) values (
        v_id, p_study_id, v_image.edition_id, v_image.sequence_position, v_image.image_kind,
        v_image.revision, v_image.content_sha256, v_image.width_px, v_image.height_px,
        v_image.byte_size, v_image.page_label
      );

    -- ---------------------------------------------------------------- spread segments (0011)
    elsif v_entity = 'spread_segment' and v_kind = 'create' then
      v_segment := jsonb_populate_record(null::public.spread_segments, v_values);
      -- reviewed_at is set by the guard; reviewer_member_id must be the caller.
      -- The timebase is fixed (scene_video_ms) and not taken from the request.
      insert into public.spread_segments (
        id, study_id, recording_id, reference_image_id, start_ms, end_ms, reviewer_member_id
      ) values (
        v_id, p_study_id, v_segment.recording_id, v_segment.reference_image_id,
        v_segment.start_ms, v_segment.end_ms, v_segment.reviewer_member_id
      );

    elsif v_entity = 'spread_segment' and v_kind = 'update' then
      v_segment := jsonb_populate_record(null::public.spread_segments, v_values);
      if jsonb_typeof(v_values -> 'archived') is distinct from 'boolean' then
        raise exception 'a segment update states whether the record is archived'
          using errcode = '22023';
      end if;
      -- The recording stays as created (protect trigger). A correction is a
      -- review of the caller, at the time of the save.
      update public.spread_segments as g set
        reference_image_id = v_segment.reference_image_id,
        start_ms = v_segment.start_ms,
        end_ms = v_segment.end_ms,
        reviewer_member_id = v_segment.reviewer_member_id,
        archived_at = case
          when (v_values ->> 'archived')::boolean then coalesce(g.archived_at, now())
          else null
        end
      where g.id = v_id and g.study_id = p_study_id and g.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- analysis runs (0012)
    elsif v_entity = 'analysis_run' and v_kind = 'create' then
      v_run := jsonb_populate_record(null::public.analysis_runs, v_values);
      -- decided_at is set by the guard; decided_by_member_id must be the caller.
      insert into public.analysis_runs (
        id, study_id, code, duration_unit, start_unit, metrics_unit, fixation_columns,
        metrics_columns, cdi_scoring_verified, measurement_source, decided_by_member_id
      ) values (
        v_id, p_study_id, v_run.code, v_run.duration_unit, v_run.start_unit, v_run.metrics_unit,
        coalesce(v_run.fixation_columns, '{}'::jsonb), coalesce(v_run.metrics_columns, '{}'::jsonb),
        coalesce(v_run.cdi_scoring_verified, false), v_run.measurement_source, v_run.decided_by_member_id
      );

    elsif v_entity = 'analysis_run' and v_kind = 'update' then
      v_run := jsonb_populate_record(null::public.analysis_runs, v_values);
      if jsonb_typeof(v_values -> 'archived') is distinct from 'boolean' then
        raise exception 'an analysis run update states whether the record is archived'
          using errcode = '22023';
      end if;
      -- The code and the measurement source stay as created (protect trigger).
      -- The archive guard requires an
      -- administrator when the archive state changes.
      update public.analysis_runs as a set
        duration_unit = v_run.duration_unit,
        start_unit = v_run.start_unit,
        metrics_unit = v_run.metrics_unit,
        fixation_columns = coalesce(v_run.fixation_columns, '{}'::jsonb),
        metrics_columns = coalesce(v_run.metrics_columns, '{}'::jsonb),
        cdi_scoring_verified = coalesce(v_run.cdi_scoring_verified, false),
        decided_by_member_id = v_run.decided_by_member_id,
        archived_at = case
          when (v_values ->> 'archived')::boolean then coalesce(a.archived_at, now())
          else null
        end
      where a.id = v_id and a.study_id = p_study_id and a.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- analysis source files (0012)
    elsif v_entity = 'analysis_source_file' and v_kind = 'create' then
      -- Created only: a recorded file never changes. Hash, kind, size and rows only.
      v_source := jsonb_populate_record(null::public.analysis_source_files, v_values);
      insert into public.analysis_source_files (
        id, study_id, run_id, sha256, file_kind, byte_size, row_count, group_sha256,
        decided_by_member_id
      ) values (
        v_id, p_study_id, v_source.run_id, v_source.sha256, v_source.file_kind, v_source.byte_size,
        v_source.row_count, v_source.group_sha256, v_source.decided_by_member_id
      );

    -- ---------------------------------------------------------------- AOI versions (0012)
    elsif v_entity = 'analysis_aoi_version' and v_kind = 'create' then
      -- Created only: a changed AOI definition is a new version.
      v_aoi := jsonb_populate_record(null::public.analysis_aoi_versions, v_values);
      insert into public.analysis_aoi_versions (
        id, study_id, reference_image_id, code, decided_by_member_id
      ) values (
        v_id, p_study_id, v_aoi.reference_image_id, v_aoi.code, v_aoi.decided_by_member_id
      );

    -- ---------------------------------------------------------------- label assignments (0012)
    elsif v_entity = 'analysis_label_assignment' and v_kind = 'create' then
      v_label := jsonb_populate_record(null::public.analysis_label_assignments, v_values);
      insert into public.analysis_label_assignments (
        id, study_id, run_id, label_kind, label_sha256, assignment, decided_by_member_id
      ) values (
        v_id, p_study_id, v_label.run_id, v_label.label_kind, v_label.label_sha256,
        v_label.assignment, v_label.decided_by_member_id
      );

    elsif v_entity = 'analysis_label_assignment' and v_kind = 'update' then
      v_label := jsonb_populate_record(null::public.analysis_label_assignments, v_values);
      -- The run, kind and label stay as created (protect trigger).
      update public.analysis_label_assignments as l set
        assignment = v_label.assignment,
        decided_by_member_id = v_label.decided_by_member_id
      where l.id = v_id and l.study_id = p_study_id and l.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- reference confirmations (0012)
    elsif v_entity = 'analysis_reference_confirmation' and v_kind = 'create' then
      v_confirmation := jsonb_populate_record(null::public.analysis_reference_confirmations, v_values);
      insert into public.analysis_reference_confirmations (
        id, study_id, run_id, group_sha256, reference_image_id, basis, export_image_sha256,
        decided_by_member_id
      ) values (
        v_id, p_study_id, v_confirmation.run_id, v_confirmation.group_sha256,
        v_confirmation.reference_image_id, v_confirmation.basis, v_confirmation.export_image_sha256,
        v_confirmation.decided_by_member_id
      );

    elsif v_entity = 'analysis_reference_confirmation' and v_kind = 'update' then
      v_confirmation := jsonb_populate_record(null::public.analysis_reference_confirmations, v_values);
      -- The run and the folder stay as created (protect trigger).
      update public.analysis_reference_confirmations as f set
        reference_image_id = v_confirmation.reference_image_id,
        basis = v_confirmation.basis,
        export_image_sha256 = v_confirmation.export_image_sha256,
        decided_by_member_id = v_confirmation.decided_by_member_id
      where f.id = v_id and f.study_id = p_study_id and f.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- coordinate verifications (0014)
    elsif v_entity = 'analysis_coordinate_verification' and v_kind = 'create' then
      v_verification := jsonb_populate_record(null::public.analysis_coordinate_verifications, v_values);
      insert into public.analysis_coordinate_verifications (
        id, study_id, run_id, group_sha256, reference_image_id, library_image_sha256,
        export_image_sha256, image_width_px, image_height_px, dimension_basis, source_format,
        coordinate_convention, check_codes, known_points, decided_by_member_id
      ) values (
        v_id, p_study_id, v_verification.run_id, v_verification.group_sha256,
        v_verification.reference_image_id, v_verification.library_image_sha256,
        v_verification.export_image_sha256, v_verification.image_width_px,
        v_verification.image_height_px, v_verification.dimension_basis,
        v_verification.source_format, v_verification.coordinate_convention,
        v_verification.check_codes, v_verification.known_points,
        v_verification.decided_by_member_id
      );

    elsif v_entity = 'analysis_coordinate_verification' and v_kind = 'update' then
      v_verification := jsonb_populate_record(null::public.analysis_coordinate_verifications, v_values);
      -- A verification is only withdrawn; everything else stays as recorded.
      update public.analysis_coordinate_verifications as c set
        withdrawn_by_member_id = v_verification.withdrawn_by_member_id
      where c.id = v_id and c.study_id = p_study_id and c.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- section reviews (0012, 0014)
    elsif v_entity = 'analysis_section_review' and v_kind = 'create' then
      v_review := jsonb_populate_record(null::public.analysis_section_reviews, v_values);
      insert into public.analysis_section_reviews (
        id, study_id, run_id, section_sha256, logical_sha256, origin, group_sha256, recording_id,
        session_id, condition_id, printed_language, decision, reason_code, reference_image_id,
        aoi_version_id, source_file_sha256s, label_sha256s, context_sha256, configuration_sha256,
        data_sha256, row_count, quarantined_row_count, print_ms, print_count, illustration_ms,
        illustration_count, other_print_ms, other_print_count, other_page_ms, other_page_count,
        off_book_ms, off_book_count, mapping_missing_ms, mapping_missing_count, unknown_ms,
        unknown_count, flag_codes, quarantine_codes, measurement_source, aoi_set_id,
        aoi_set_version, aoi_geometry_sha256, aoi_image_sha256, coordinate_verification_id,
        classification_algorithm, ignore_ms, ignore_count, outside_all_aois_ms,
        outside_all_aois_count, decided_by_member_id
      ) values (
        v_id, p_study_id, v_review.run_id, v_review.section_sha256, v_review.logical_sha256,
        v_review.origin, v_review.group_sha256, v_review.recording_id, v_review.session_id,
        v_review.condition_id, v_review.printed_language, v_review.decision, v_review.reason_code,
        v_review.reference_image_id, v_review.aoi_version_id, v_review.source_file_sha256s,
        coalesce(v_review.label_sha256s, '{}'), v_review.context_sha256,
        v_review.configuration_sha256, v_review.data_sha256, v_review.row_count,
        v_review.quarantined_row_count, v_review.print_ms, v_review.print_count,
        v_review.illustration_ms, v_review.illustration_count, v_review.other_print_ms,
        v_review.other_print_count, v_review.other_page_ms, v_review.other_page_count,
        v_review.off_book_ms, v_review.off_book_count, v_review.mapping_missing_ms,
        v_review.mapping_missing_count, v_review.unknown_ms, v_review.unknown_count,
        coalesce(v_review.flag_codes, '{}'), coalesce(v_review.quarantine_codes, '{}'),
        v_review.measurement_source, v_review.aoi_set_id, v_review.aoi_set_version,
        v_review.aoi_geometry_sha256, v_review.aoi_image_sha256,
        v_review.coordinate_verification_id, v_review.classification_algorithm,
        v_review.ignore_ms, v_review.ignore_count, v_review.outside_all_aois_ms,
        v_review.outside_all_aois_count, v_review.decided_by_member_id
      );

    elsif v_entity = 'analysis_section_review' and v_kind = 'update' then
      v_review := jsonb_populate_record(null::public.analysis_section_reviews, v_values);
      -- The run, the section and its recording stay as created (protect trigger).
      -- A new decision is a decision of the caller, at the time of the save.
      update public.analysis_section_reviews as s set
        session_id = v_review.session_id,
        condition_id = v_review.condition_id,
        printed_language = v_review.printed_language,
        decision = v_review.decision,
        reason_code = v_review.reason_code,
        reference_image_id = v_review.reference_image_id,
        aoi_version_id = v_review.aoi_version_id,
        source_file_sha256s = v_review.source_file_sha256s,
        label_sha256s = coalesce(v_review.label_sha256s, '{}'),
        context_sha256 = v_review.context_sha256,
        configuration_sha256 = v_review.configuration_sha256,
        data_sha256 = v_review.data_sha256,
        row_count = v_review.row_count,
        quarantined_row_count = v_review.quarantined_row_count,
        print_ms = v_review.print_ms,
        print_count = v_review.print_count,
        illustration_ms = v_review.illustration_ms,
        illustration_count = v_review.illustration_count,
        other_print_ms = v_review.other_print_ms,
        other_print_count = v_review.other_print_count,
        other_page_ms = v_review.other_page_ms,
        other_page_count = v_review.other_page_count,
        off_book_ms = v_review.off_book_ms,
        off_book_count = v_review.off_book_count,
        mapping_missing_ms = v_review.mapping_missing_ms,
        mapping_missing_count = v_review.mapping_missing_count,
        unknown_ms = v_review.unknown_ms,
        unknown_count = v_review.unknown_count,
        flag_codes = coalesce(v_review.flag_codes, '{}'),
        quarantine_codes = coalesce(v_review.quarantine_codes, '{}'),
        aoi_set_id = v_review.aoi_set_id,
        aoi_set_version = v_review.aoi_set_version,
        aoi_geometry_sha256 = v_review.aoi_geometry_sha256,
        aoi_image_sha256 = v_review.aoi_image_sha256,
        coordinate_verification_id = v_review.coordinate_verification_id,
        classification_algorithm = v_review.classification_algorithm,
        ignore_ms = v_review.ignore_ms,
        ignore_count = v_review.ignore_count,
        outside_all_aois_ms = v_review.outside_all_aois_ms,
        outside_all_aois_count = v_review.outside_all_aois_count,
        decided_by_member_id = v_review.decided_by_member_id
      where s.id = v_id and s.study_id = p_study_id and s.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- session choices (0012)
    elsif v_entity = 'analysis_session_choice' and v_kind = 'create' then
      v_choice := jsonb_populate_record(null::public.analysis_session_choices, v_values);
      insert into public.analysis_session_choices (
        id, study_id, run_id, participant_id, session_id, decided_by_member_id
      ) values (
        v_id, p_study_id, v_choice.run_id, v_choice.participant_id, v_choice.session_id,
        v_choice.decided_by_member_id
      );

    elsif v_entity = 'analysis_session_choice' and v_kind = 'update' then
      v_choice := jsonb_populate_record(null::public.analysis_session_choices, v_values);
      -- The run and the child stay as created (protect trigger).
      update public.analysis_session_choices as k set
        session_id = v_choice.session_id,
        decided_by_member_id = v_choice.decided_by_member_id
      where k.id = v_id and k.study_id = p_study_id and k.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- analysis exports (0012)
    elsif v_entity = 'analysis_export' and v_kind = 'create' then
      -- Created only, by an administrator while the study's switch is on (guard
      -- and insert policy). exported_at is set by the guard.
      v_export := jsonb_populate_record(null::public.analysis_exports, v_values);
      insert into public.analysis_exports (
        id, study_id, run_id, analysis_state_sha256, spec_version, file_names, file_sha256s,
        file_row_counts, warning_codes, warning_counts, child_count, h1_count, h2_count, h3_count,
        exported_by_member_id
      ) values (
        v_id, p_study_id, v_export.run_id, v_export.analysis_state_sha256, v_export.spec_version,
        v_export.file_names, v_export.file_sha256s, v_export.file_row_counts,
        coalesce(v_export.warning_codes, '{}'), coalesce(v_export.warning_counts, '{}'),
        v_export.child_count, v_export.h1_count, v_export.h2_count, v_export.h3_count,
        v_export.exported_by_member_id
      );

    -- ---------------------------------------------------------------- AOI sets (0013)
    elsif v_entity = 'aoi_set' and v_kind = 'create' then
      v_aoi_set := jsonb_populate_record(null::public.aoi_sets, v_values);
      -- A new version is an active draft (the status is not taken from the
      -- request). The guard binds it to its reference image revision, checks its
      -- number and geometry, and records the caller as its author; the times
      -- are set by the database.
      insert into public.aoi_sets (
        id, study_id, reference_image_id, version_number, image_sha256, image_width_px,
        image_height_px, regions, resolutions, geometry_sha256, based_on_set_id,
        created_by_member_id, edited_by_member_id
      ) values (
        v_id, p_study_id, v_aoi_set.reference_image_id, v_aoi_set.version_number,
        v_aoi_set.image_sha256, v_aoi_set.image_width_px, v_aoi_set.image_height_px,
        v_aoi_set.regions, v_aoi_set.resolutions, v_aoi_set.geometry_sha256,
        v_aoi_set.based_on_set_id, v_aoi_set.created_by_member_id, v_aoi_set.edited_by_member_id
      );

    elsif v_entity = 'aoi_set' and v_kind = 'update' then
      v_aoi_set := jsonb_populate_record(null::public.aoi_sets, v_values);
      if jsonb_typeof(v_values -> 'archived') is distinct from 'boolean' then
        raise exception 'an AOI set update states whether the record is archived'
          using errcode = '22023';
      end if;
      -- The image binding, number and author stay as created (protect trigger).
      -- The guard allows only the documented status changes, keeps approved and
      -- superseded sets as they are and sets every time.
      update public.aoi_sets as a set
        status = v_aoi_set.status,
        regions = v_aoi_set.regions,
        resolutions = v_aoi_set.resolutions,
        geometry_sha256 = v_aoi_set.geometry_sha256,
        edited_by_member_id = v_aoi_set.edited_by_member_id,
        reviewed_by_member_id = v_aoi_set.reviewed_by_member_id,
        approved_by_member_id = v_aoi_set.approved_by_member_id,
        superseded_by_set_id = v_aoi_set.superseded_by_set_id,
        archived_at = case
          when (v_values ->> 'archived')::boolean then coalesce(a.archived_at, now())
          else null
        end
      where a.id = v_id and a.study_id = p_study_id and a.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- research files (0015)
    elsif v_entity = 'research_file' and v_kind = 'create' then
      v_file := jsonb_populate_record(null::public.research_files, v_values);
      if jsonb_typeof(coalesce(v_values -> 'recording_ids', '[]'::jsonb)) <> 'array' then
        raise exception 'malformed operation values' using errcode = '22023';
      end if;
      -- A reservation. The guard sets the bucket, path, version and status.
      insert into public.research_files (
        id, study_id, file_kind, sha256, byte_size, mime_type, source_type, replaces_file_id,
        reference_image_id, mapper_variant, row_count, image_width_px, image_height_px,
        validation_status, processing_status, uploaded_by_member_id
      ) values (
        v_id, p_study_id, v_file.file_kind, v_file.sha256, v_file.byte_size, v_file.mime_type,
        v_file.source_type, v_file.replaces_file_id, v_file.reference_image_id,
        v_file.mapper_variant, v_file.row_count, v_file.image_width_px, v_file.image_height_px,
        v_file.validation_status, v_file.processing_status, v_file.uploaded_by_member_id
      );
      insert into public.research_file_recordings (study_id, file_id, recording_id)
      select distinct p_study_id, v_id, r.value::uuid
      from jsonb_array_elements_text(coalesce(v_values -> 'recording_ids', '[]'::jsonb)) as r;

    elsif v_entity = 'research_file' and v_kind = 'update' then
      v_file := jsonb_populate_record(null::public.research_files, v_values);
      if jsonb_typeof(v_values -> 'archived') is distinct from 'boolean' then
        raise exception 'a research file update states whether the record is archived'
          using errcode = '22023';
      end if;
      -- Everything else stays as reserved (protect trigger). The guard checks the
      -- status against the stored object.
      update public.research_files as f set
        upload_status = v_file.upload_status,
        validation_status = v_file.validation_status,
        processing_status = v_file.processing_status,
        uploaded_by_member_id = coalesce(v_file.uploaded_by_member_id, f.uploaded_by_member_id),
        archived_at = case
          when (v_values ->> 'archived')::boolean then coalesce(f.archived_at, now())
          else null
        end
      where f.id = v_id and f.study_id = p_study_id and f.version = v_version;
      get diagnostics v_count = row_count;

    elsif v_entity = 'research_enrichment' and v_kind = 'create' then
      v_enrichment := jsonb_populate_record(null::public.research_enrichments, v_values);
      insert into public.research_enrichments (
        id, study_id, group_sha256, member_sha256s, file_sha256s, mapper_variant,
        replaces_enrichment_id, stored_by_member_id
      ) values (
        v_id, p_study_id, v_enrichment.group_sha256, v_enrichment.member_sha256s,
        v_enrichment.file_sha256s, v_enrichment.mapper_variant,
        v_enrichment.replaces_enrichment_id, v_enrichment.stored_by_member_id
      );

    elsif v_entity = 'research_enrichment' and v_kind = 'update' then
      v_enrichment := jsonb_populate_record(null::public.research_enrichments, v_values);
      if jsonb_typeof(v_values -> 'archived') is distinct from 'boolean' then
        raise exception 'an export update states whether the record is archived'
          using errcode = '22023';
      end if;
      update public.research_enrichments as e set
        file_sha256s = v_enrichment.file_sha256s,
        archived_at = case
          when (v_values ->> 'archived')::boolean then coalesce(e.archived_at, now())
          else null
        end
      where e.id = v_id and e.study_id = p_study_id and e.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- acquisitions (0016)
    elsif v_entity = 'research_acquisition' and v_kind = 'create' then
      v_acquisition := jsonb_populate_record(null::public.research_acquisitions, v_values);
      insert into public.research_acquisitions (
        id, study_id, source_kind, evidence, recording_id, pupil_enrichment_id, archive_sha256,
        archive_bytes, found_count, stored_count, already_stored_count, failed_count, outcome,
        reason_code, acquired_by_member_id
      ) values (
        v_id, p_study_id, v_acquisition.source_kind, v_acquisition.evidence, v_acquisition.recording_id,
        v_acquisition.pupil_enrichment_id, v_acquisition.archive_sha256, v_acquisition.archive_bytes,
        v_acquisition.found_count, v_acquisition.stored_count, v_acquisition.already_stored_count,
        v_acquisition.failed_count, v_acquisition.outcome, v_acquisition.reason_code,
        v_acquisition.acquired_by_member_id
      );

    -- ---------------------------------------------------------------- scene videos (0018)
    elsif v_entity = 'scene_video' and v_kind = 'create' then
      -- A reservation. The guard sets the path, the member, the time and the status.
      insert into public.scene_videos (id, study_id, recording_id)
      values (v_id, p_study_id, (v_values ->> 'recording_id')::uuid);

    elsif v_entity = 'scene_video' and v_kind = 'update' then
      v_video := jsonb_populate_record(null::public.scene_videos, v_values);
      if jsonb_typeof(v_values -> 'archived') is distinct from 'boolean' then
        raise exception 'a scene video update states whether the record is archived'
          using errcode = '22023';
      end if;
      update public.scene_videos as v set
        upload_status = v_video.upload_status,
        byte_size = v_video.byte_size,
        crc32 = v_video.crc32,
        archived_at = case
          when (v_values ->> 'archived')::boolean then coalesce(v.archived_at, now())
          else null
        end
      where v.id = v_id and v.study_id = p_study_id and v.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- book packages (0019)
    elsif v_entity = 'book_package' and v_kind = 'create' then
      v_package := jsonb_populate_record(null::public.book_packages, v_values);
      if jsonb_typeof(coalesce(v_values -> 'parts', '[]'::jsonb)) <> 'array' then
        raise exception 'malformed operation values' using errcode = '22023';
      end if;
      -- A reservation with the complete manifest of its archives, in one transaction.
      -- The guards set the version, the paths, the member, the times and the status.
      insert into public.book_packages (
        id, study_id, edition_id, source_type, content_sha256, reference_image_ids, archive_count
      ) values (
        v_id, p_study_id, v_package.edition_id, v_package.source_type, v_package.content_sha256,
        v_package.reference_image_ids, v_package.archive_count
      );
      insert into public.book_package_parts (
        id, study_id, package_id, archive_number, archive_sha256, archive_byte_size, part_number,
        part_count, sha256, byte_size
      )
      select p.id, p_study_id, v_id, p.archive_number, p.archive_sha256, p.archive_byte_size,
        p.part_number, p.part_count, p.sha256, p.byte_size
      from jsonb_populate_recordset(
        null::public.book_package_parts, coalesce(v_values -> 'parts', '[]'::jsonb)) as p;

    elsif v_entity = 'book_package' and v_kind = 'update' then
      v_package := jsonb_populate_record(null::public.book_packages, v_values);
      if jsonb_typeof(v_values -> 'archived') is distinct from 'boolean' then
        raise exception 'a book package update states whether the record is archived'
          using errcode = '22023';
      end if;
      update public.book_packages as b set
        package_status = v_package.package_status,
        archived_at = case
          when (v_values ->> 'archived')::boolean then coalesce(b.archived_at, now())
          else null
        end
      where b.id = v_id and b.study_id = p_study_id and b.version = v_version;
      get diagnostics v_count = row_count;

    elsif v_entity = 'book_package_part' and v_kind = 'update' then
      v_part := jsonb_populate_record(null::public.book_package_parts, v_values);
      update public.book_package_parts as t set upload_status = v_part.upload_status
      where t.id = v_id and t.study_id = p_study_id and t.version = v_version;
      get diagnostics v_count = row_count;

    -- ---------------------------------------------------------------- spread decisions (0020)
    elsif v_entity = 'spread_decision' and v_kind = 'create' then
      -- Create only: a changed decision is the next revision, and there is no
      -- update branch. decided_at is set by the guard.
      v_spread := jsonb_populate_record(null::public.spread_decisions, v_values);
      insert into public.spread_decisions (
        id, study_id, condition_id, edition_id, sequence_position, revision, decision,
        reason_code, decided_by_member_id
      ) values (
        v_id, p_study_id, v_spread.condition_id, v_spread.edition_id, v_spread.sequence_position,
        v_spread.revision, v_spread.decision, v_spread.reason_code, v_spread.decided_by_member_id
      );

    elsif v_entity = 'edition_structure' and v_kind = 'create' then
      -- Create only: a changed structure is the next revision of the edition.
      v_structure := jsonb_populate_record(null::public.edition_structures, v_values);
      insert into public.edition_structures (
        id, study_id, edition_id, revision, entries, decided_by_member_id
      ) values (
        v_id, p_study_id, v_structure.edition_id, v_structure.revision, v_structure.entries,
        v_structure.decided_by_member_id
      );

    elsif v_entity = 'integrity_decision' and v_kind = 'create' then
      -- Create only: a changed decision is the next revision of the finding.
      v_integrity := jsonb_populate_record(null::public.integrity_decisions, v_values);
      insert into public.integrity_decisions (
        id, study_id, finding_type, subject_sha256, evidence_sha256, condition_id, recording_id,
        run_id, revision, resolution, reason_code, decided_by_member_id
      ) values (
        v_id, p_study_id, v_integrity.finding_type, v_integrity.subject_sha256,
        v_integrity.evidence_sha256, v_integrity.condition_id, v_integrity.recording_id,
        v_integrity.run_id, v_integrity.revision, v_integrity.resolution, v_integrity.reason_code,
        v_integrity.decided_by_member_id
      );

    -- ---------------------------------------------------------------- enrichment collection (0022)
    elsif v_entity = 'enrichment_batch' and v_kind = 'create' then
      v_batch := jsonb_populate_record(null::public.enrichment_batches, v_values);
      if jsonb_typeof(v_values -> 'items') is distinct from 'array'
        or jsonb_array_length(v_values -> 'items') not between 1 and 1000 then
        raise exception 'a batch holds between 1 and 1000 enrichments' using errcode = '22023';
      end if;
      insert into public.enrichment_batches (id, study_id, discovered_count, started_by_member_id)
      values (v_id, p_study_id, v_batch.discovered_count, v_batch.started_by_member_id);
      -- The guard queues every item.
      insert into public.enrichment_batch_items (id, study_id, batch_id, pupil_enrichment_id)
      select i.id, p_study_id, v_id, i.pupil_enrichment_id
      from jsonb_populate_recordset(null::public.enrichment_batch_items, v_values -> 'items') as i;

    elsif v_entity = 'enrichment_batch' and v_kind = 'update' then
      if (v_values -> 'cancelled') is distinct from 'true'::jsonb then
        raise exception 'the only change of a batch is its cancellation' using errcode = '22023';
      end if;
      update public.enrichment_batches as b set
        cancelled_at = now(),
        cancelled_by_member_id = coalesce(b.cancelled_by_member_id, b.started_by_member_id)
      where b.id = v_id and b.study_id = p_study_id and b.version = v_version;
      get diagnostics v_count = row_count;

    elsif v_entity = 'enrichment_batch_item' and v_kind = 'update' then
      v_item := jsonb_populate_record(null::public.enrichment_batch_items, v_values);
      -- The guard decides which changes are allowed, and sets the member, the lease,
      -- the attempts and the times. A pause is given in seconds, by the database clock.
      update public.enrichment_batch_items as i set
        item_status = v_item.item_status,
        next_attempt_at = now() + make_interval(secs =>
          least(greatest(coalesce((v_values ->> 'retry_after_seconds')::integer, 0), 0), 86400)),
        archive_sha256 = coalesce(v_item.archive_sha256, i.archive_sha256),
        archive_bytes = coalesce(v_item.archive_bytes, i.archive_bytes),
        group_sha256 = coalesce(v_item.group_sha256, i.group_sha256),
        enrichment_id = v_item.enrichment_id,
        candidate_enrichment_id = v_item.candidate_enrichment_id,
        result = v_item.result,
        reason_code = v_item.reason_code,
        recording_count = coalesce(v_item.recording_count, i.recording_count),
        unmatched_count = coalesce(v_item.unmatched_count, i.unmatched_count),
        parser_version = coalesce(v_item.parser_version, i.parser_version),
        decision = v_item.decision,
        decided_by_member_id = case when v_item.decision is null then null else i.claimed_by_member_id end,
        decided_at = case when v_item.decision is null then null else now() end
      where i.id = v_id and i.study_id = p_study_id and i.version = v_version;
      get diagnostics v_count = row_count;

    elsif v_entity = 'enrichment_reference_approval' and v_kind = 'create' then
      -- Create only: a changed approval is the next revision of the image.
      v_approval := jsonb_populate_record(null::public.enrichment_reference_approvals, v_values);
      insert into public.enrichment_reference_approvals (
        id, study_id, export_image_sha256, image_width_px, image_height_px, revision,
        reference_image_id, decided_by_member_id
      ) values (
        v_id, p_study_id, v_approval.export_image_sha256, v_approval.image_width_px,
        v_approval.image_height_px, v_approval.revision, v_approval.reference_image_id,
        v_approval.decided_by_member_id
      );

    else
      raise exception 'unknown operation' using errcode = '22023';
    end if;

    -- An update or archive that changed no row: either someone else saved the
    -- record first (version conflict), or the record is not in this study.
    if v_kind in ('update', 'archive') and v_count = 0 then
      v_exists := case v_entity
        when 'participant' then exists (
          select 1 from public.participants as x where x.id = v_id and x.study_id = p_study_id)
        when 'session' then exists (
          select 1 from public.sessions as x where x.id = v_id and x.study_id = p_study_id)
        when 'condition' then exists (
          select 1 from public.experimental_conditions as x where x.id = v_id and x.study_id = p_study_id)
        when 'recording' then exists (
          select 1 from public.recordings as x where x.id = v_id and x.study_id = p_study_id)
        when 'questionnaire' then exists (
          select 1 from public.questionnaires as x where x.id = v_id and x.study_id = p_study_id)
        when 'task' then exists (
          select 1 from public.tasks as x where x.id = v_id and x.study_id = p_study_id)
        when 'page_turn_coding' then exists (
          select 1 from public.page_turn_codings as x where x.id = v_id and x.study_id = p_study_id)
        when 'h3_decision' then exists (
          select 1 from public.h3_decisions as x where x.id = v_id and x.study_id = p_study_id)
        when 'stimulus_edition' then exists (
          select 1 from public.stimulus_editions as x where x.id = v_id and x.study_id = p_study_id)
        when 'spread_segment' then exists (
          select 1 from public.spread_segments as x where x.id = v_id and x.study_id = p_study_id)
        when 'analysis_run' then exists (
          select 1 from public.analysis_runs as x where x.id = v_id and x.study_id = p_study_id)
        when 'analysis_label_assignment' then exists (
          select 1 from public.analysis_label_assignments as x where x.id = v_id and x.study_id = p_study_id)
        when 'analysis_reference_confirmation' then exists (
          select 1 from public.analysis_reference_confirmations as x where x.id = v_id and x.study_id = p_study_id)
        when 'analysis_coordinate_verification' then exists (
          select 1 from public.analysis_coordinate_verifications as x where x.id = v_id and x.study_id = p_study_id)
        when 'analysis_section_review' then exists (
          select 1 from public.analysis_section_reviews as x where x.id = v_id and x.study_id = p_study_id)
        when 'analysis_session_choice' then exists (
          select 1 from public.analysis_session_choices as x where x.id = v_id and x.study_id = p_study_id)
        when 'aoi_set' then exists (
          select 1 from public.aoi_sets as x where x.id = v_id and x.study_id = p_study_id)
        when 'research_file' then exists (
          select 1 from public.research_files as x where x.id = v_id and x.study_id = p_study_id)
        when 'research_enrichment' then exists (
          select 1 from public.research_enrichments as x where x.id = v_id and x.study_id = p_study_id)
        when 'research_acquisition' then exists (
          select 1 from public.research_acquisitions as x where x.id = v_id and x.study_id = p_study_id)
        when 'scene_video' then exists (
          select 1 from public.scene_videos as x where x.id = v_id and x.study_id = p_study_id)
        when 'book_package' then exists (
          select 1 from public.book_packages as x where x.id = v_id and x.study_id = p_study_id)
        when 'book_package_part' then exists (
          select 1 from public.book_package_parts as x where x.id = v_id and x.study_id = p_study_id)
        when 'enrichment_batch' then exists (
          select 1 from public.enrichment_batches as x where x.id = v_id and x.study_id = p_study_id)
        when 'enrichment_batch_item' then exists (
          select 1 from public.enrichment_batch_items as x where x.id = v_id and x.study_id = p_study_id)
        else false
      end;
      if v_exists then
        raise exception 'version conflict: the record was changed by someone else'
          using errcode = 'RLC01', detail = v_entity || ':' || v_id::text;
      end if;
      raise exception 'record not found in this study'
        using errcode = 'RLN01', detail = v_entity || ':' || v_id::text;
    end if;
  end loop;
end;
$$;

comment on function public.save_study_changes(uuid, jsonb) is
  'Applies the rows of one user action in one transaction, under the caller''s own rights (RLS). Create, update and archive only; versioned updates. 0007: recorded_at on create, condition_id on update. 0008: page-turn codings. 0009: classification review of recordings. 0010: page-turn observations (coding version 2) and H3 decisions. 0011: stimulus editions, reference image revisions (create only) and spread segments. 0012: analysis runs, source files and AOI versions (create only), label assignments, reference confirmations, section reviews, session choices and analysis exports (create only, administrators while enabled). 0013: AOI geometry sets of reference images (versioned: draft, reviewed, approved, superseded). 0014: measurement source of analysis runs, coordinate verifications (create and withdraw) and the local AOI provenance of section reviews. 0015: research files (reservation, confirmation and state) and stored enrichment exports. 0016: acquisitions from Pupil Cloud (create only). 0018: private copies of scene videos (reservation, confirmation and state). 0019: book packages (manifest, confirmation of parts, completion). 0020: spread decisions (create only). 0021: edition structures (create only, administrators) and integrity decisions (create only). 0022: batches of enrichments (create, cancel), their items (update only) and reference approvals (create only).';

-- CREATE OR REPLACE keeps the existing privileges; they are stated again so
-- that this file is correct on its own.
revoke all on function public.save_study_changes(uuid, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.save_study_changes(uuid, jsonb) to authenticated;

notify pgrst, 'reload schema';

commit;
