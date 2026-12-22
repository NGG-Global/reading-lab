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

begin;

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

commit;
