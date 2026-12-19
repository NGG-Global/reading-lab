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

begin;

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

commit;
