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

begin;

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

commit;
