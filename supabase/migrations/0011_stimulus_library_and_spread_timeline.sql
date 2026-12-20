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

begin;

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

commit;
