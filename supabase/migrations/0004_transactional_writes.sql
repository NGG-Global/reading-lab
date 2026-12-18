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

begin;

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

commit;
