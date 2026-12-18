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

begin;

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

commit;
