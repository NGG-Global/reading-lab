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

begin;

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

commit;
