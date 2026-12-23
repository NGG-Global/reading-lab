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

begin;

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

commit;
