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

begin;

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

commit;
