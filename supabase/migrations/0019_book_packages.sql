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

begin;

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

commit;
