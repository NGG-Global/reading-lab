-- =============================================================================
-- Reading Lab – 0022: collection of Pupil Cloud enrichments in batches (Phase 22A)
-- =============================================================================
-- Run after 0021. Adds three tables and the operations that write them. No
-- bucket, switch, policy of Storage or existing row changes, so no preflight
-- query is needed.
--
-- enrichment_batches, enrichment_batch_items
--   Checkpoints of a batch import. The work itself is done by the browser of a
--   signed-in member, one archive per request; these rows say what was asked for,
--   what was finished and why something was not. A refresh of the browser loses no
--   finished work. At most one open item per enrichment and study: a second
--   concurrent batch of the same enrichment is refused by a unique index.
--   An item is claimed for a limited time (lease, database clock). Another member
--   may continue it only after the lease ended.
--   Rows hold identifiers of Pupil Cloud enrichments, hashes, counts and fixed
--   codes. No name, address, header, archive or content is stored.
--
-- enrichment_reference_approvals
--   An explicit decision of a member that the reference image of an export (by its
--   SHA-256) is one revision of an image of the book library. It is reused for
--   every export that carries the identical image. Append only, in revisions. It
--   approves no section and no measurement.
--
-- Viewers read none of the three tables, as with research_acquisitions.
--
-- Errors: 42501 for a missing role, a record on behalf of another member or a
-- refused change; 23505 for an enrichment that is already being collected or a
-- concurrent decision; 23514 for a contradicting record; RLC01 for an item that
-- another member is working on or a changed version.
-- =============================================================================

begin;

-- ---------------------------------------------------------------- batches

create table public.enrichment_batches (
  id uuid primary key default gen_random_uuid(),
  study_id uuid not null references public.studies (id),
  -- Enrichments in the project when the batch started. NULL: not known.
  discovered_count integer,
  started_by_member_id uuid not null,
  started_at timestamptz not null default now(),
  cancelled_by_member_id uuid,
  cancelled_at timestamptz,
  created_at timestamptz not null default now(),
  created_by uuid references public.profiles (id),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles (id),
  version integer not null default 1,
  constraint enrichment_batches_started_by_fkey
    foreign key (study_id, started_by_member_id)
    references public.study_members (study_id, id),
  constraint enrichment_batches_cancelled_by_fkey
    foreign key (study_id, cancelled_by_member_id)
    references public.study_members (study_id, id),
  constraint enrichment_batches_count_valid
    check (discovered_count is null or discovered_count between 0 and 100000),
  constraint enrichment_batches_cancelled_consistent
    check (num_nonnulls(cancelled_by_member_id, cancelled_at) in (0, 2)),
  constraint enrichment_batches_version_positive check (version >= 1),
  constraint enrichment_batches_study_id_id_key unique (study_id, id)
);

comment on table public.enrichment_batches is
  'Batch imports of Pupil Cloud enrichments. The state of a batch is derived from its items.';

create index enrichment_batches_started_by_idx on public.enrichment_batches (study_id, started_by_member_id);
create index enrichment_batches_cancelled_by_idx on public.enrichment_batches (study_id, cancelled_by_member_id);

create table public.enrichment_batch_items (
  id uuid primary key default gen_random_uuid(),
  study_id uuid not null references public.studies (id),
  batch_id uuid not null,
  pupil_enrichment_id uuid not null,
  item_status text not null default 'queued',
  -- Attempts since the item was queued by a person.
  attempt_count integer not null default 0,
  -- Not before this time (rate limit, pause between attempts).
  next_attempt_at timestamptz,
  claimed_by_member_id uuid,
  claimed_until timestamptz,
  archive_sha256 text,
  archive_bytes bigint,
  -- Identity of the content, as in research_enrichments.
  group_sha256 text,
  enrichment_id uuid,
  -- A stored export that the content may replace: what the review is about.
  candidate_enrichment_id uuid,
  result text,
  reason_code text,
  recording_count integer,
  unmatched_count integer,
  parser_version text,
  -- Decision of a member on a reviewed item, bound to group_sha256.
  decision text,
  decided_by_member_id uuid,
  decided_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  created_by uuid references public.profiles (id),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles (id),
  version integer not null default 1,
  constraint enrichment_batch_items_batch_fkey
    foreign key (study_id, batch_id)
    references public.enrichment_batches (study_id, id),
  constraint enrichment_batch_items_claimed_by_fkey
    foreign key (study_id, claimed_by_member_id)
    references public.study_members (study_id, id),
  constraint enrichment_batch_items_decided_by_fkey
    foreign key (study_id, decided_by_member_id)
    references public.study_members (study_id, id),
  constraint enrichment_batch_items_enrichment_fkey
    foreign key (study_id, enrichment_id)
    references public.research_enrichments (study_id, id),
  constraint enrichment_batch_items_candidate_fkey
    foreign key (study_id, candidate_enrichment_id)
    references public.research_enrichments (study_id, id),
  constraint enrichment_batch_items_status_valid check (item_status in (
    'queued', 'running', 'imported', 'needs_review', 'failed', 'cancelled')),
  constraint enrichment_batch_items_attempts_valid check (attempt_count between 0 and 100),
  constraint enrichment_batch_items_claim_consistent check (
    case when item_status = 'running' then num_nonnulls(claimed_by_member_id, claimed_until) = 2
      else claimed_until is null end
  ),
  constraint enrichment_batch_items_archive_valid check (
    num_nonnulls(archive_sha256, archive_bytes) in (0, 2)
    and (archive_sha256 is null or archive_sha256 ~ '^[0-9a-f]{64}$')
    and (archive_bytes is null or archive_bytes between 1 and 1073741824)
  ),
  constraint enrichment_batch_items_group_valid
    check (group_sha256 is null or group_sha256 ~ '^[0-9a-f]{64}$'),
  constraint enrichment_batch_items_result_valid check (
    case when item_status = 'imported'
      then result in ('imported', 'already_imported', 'revision') and result is not null
        and num_nonnulls(enrichment_id, group_sha256, archive_sha256, parser_version) = 4
      else result is null and enrichment_id is null end
  ),
  constraint enrichment_batch_items_reason_valid
    check (reason_code is null or reason_code ~ '^[a-z][a-z_]{1,39}$'),
  constraint enrichment_batch_items_reason_consistent
    check (item_status not in ('failed', 'needs_review') or reason_code is not null),
  constraint enrichment_batch_items_counts_valid check (
    (recording_count is null or recording_count between 0 and 10000)
    and (unmatched_count is null or unmatched_count between 0 and 10000)
  ),
  constraint enrichment_batch_items_parser_valid
    check (parser_version is null or parser_version ~ '^[a-z0-9][a-z0-9._-]{0,39}$'),
  constraint enrichment_batch_items_decision_valid check (
    num_nonnulls(decision, decided_by_member_id, decided_at) in (0, 3)
    and (decision is null or (decision in ('replace', 'separate') and group_sha256 is not null))
    and (decision is distinct from 'replace' or candidate_enrichment_id is not null)
  ),
  constraint enrichment_batch_items_completed_consistent check (
    (item_status in ('queued', 'running')) = (completed_at is null)),
  constraint enrichment_batch_items_version_positive check (version >= 1),
  constraint enrichment_batch_items_batch_enrichment_unique unique (batch_id, pupil_enrichment_id)
);

comment on table public.enrichment_batch_items is
  'One enrichment of a batch import: progress, lease, hashes, counts and reason codes. No names, addresses or content. Imported items do not change.';

-- One open item per enrichment: two batches never collect the same enrichment at once.
create unique index enrichment_batch_items_one_open
  on public.enrichment_batch_items (study_id, pupil_enrichment_id)
  where item_status in ('queued', 'running');
create index enrichment_batch_items_batch_idx on public.enrichment_batch_items (study_id, batch_id);
create index enrichment_batch_items_claimed_by_idx on public.enrichment_batch_items (study_id, claimed_by_member_id);
create index enrichment_batch_items_decided_by_idx on public.enrichment_batch_items (study_id, decided_by_member_id);
create index enrichment_batch_items_enrichment_idx on public.enrichment_batch_items (study_id, enrichment_id);
create index enrichment_batch_items_candidate_idx on public.enrichment_batch_items (study_id, candidate_enrichment_id);

-- ---------------------------------------------------------------- reference approvals

create table public.enrichment_reference_approvals (
  id uuid primary key default gen_random_uuid(),
  study_id uuid not null references public.studies (id),
  -- The reference image of an export, by content.
  export_image_sha256 text not null,
  image_width_px integer not null,
  image_height_px integer not null,
  -- 1, 2, ... for one image. The highest revision applies.
  revision integer not null,
  -- NULL: the previous approval was withdrawn.
  reference_image_id uuid,
  -- Set by the guard from the library.
  library_image_sha256 text,
  basis text,
  decided_by_member_id uuid not null,
  decided_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  created_by uuid references public.profiles (id),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles (id),
  version integer not null default 1,
  constraint enrichment_reference_approvals_image_fkey
    foreign key (study_id, reference_image_id)
    references public.reference_images (study_id, id),
  constraint enrichment_reference_approvals_decided_by_fkey
    foreign key (study_id, decided_by_member_id)
    references public.study_members (study_id, id),
  constraint enrichment_reference_approvals_hash_valid check (
    export_image_sha256 ~ '^[0-9a-f]{64}$'
    and (library_image_sha256 is null or library_image_sha256 ~ '^[0-9a-f]{64}$')
  ),
  constraint enrichment_reference_approvals_size_valid
    check (image_width_px between 1 and 20000 and image_height_px between 1 and 20000),
  constraint enrichment_reference_approvals_revision_valid check (revision between 1 and 9999),
  constraint enrichment_reference_approvals_basis_valid check (
    num_nonnulls(reference_image_id, library_image_sha256, basis) in (0, 3)
    and (basis is null or basis in ('content', 'visual'))
  ),
  constraint enrichment_reference_approvals_version_positive check (version >= 1),
  constraint enrichment_reference_approvals_revision_unique
    unique (study_id, export_image_sha256, revision)
);

comment on table public.enrichment_reference_approvals is
  'Explicit decisions that the reference image of an export is one revision of a library image, reused for identical images. Append only; the highest revision applies. Approves no section and no measurement.';

create index enrichment_reference_approvals_image_idx
  on public.enrichment_reference_approvals (study_id, reference_image_id);
create index enrichment_reference_approvals_decided_by_idx
  on public.enrichment_reference_approvals (study_id, decided_by_member_id);

-- ---------------------------------------------------------------- guards

create function private.guard_enrichment_batch()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_is_api_request boolean := current_user in ('authenticated', 'anon');
begin
  if tg_op = 'INSERT' then
    if v_is_api_request then
      new.started_by_member_id := private.current_member_id(new.study_id);
      if not private.research_storage_enabled(new.study_id, 'mapped_fixations') then
        raise exception 'storage of enrichment exports is not enabled in the study' using errcode = '42501';
      end if;
    end if;
    new.started_at := now();
    new.cancelled_at := null;
    new.cancelled_by_member_id := null;
    return new;
  end if;
  if old.cancelled_at is not null then
    raise exception 'a cancelled batch does not change' using errcode = '42501';
  end if;
  if new.cancelled_at is not null then
    new.cancelled_at := now();
    if v_is_api_request then
      new.cancelled_by_member_id := private.current_member_id(new.study_id);
    end if;
  end if;
  return new;
end;
$$;

-- Cancelling a batch closes its open items in the same transaction, so that the
-- enrichments are free for another batch. What was imported stays.
create function private.close_cancelled_batch()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if old.cancelled_at is null and new.cancelled_at is not null then
    update public.enrichment_batch_items set item_status = 'cancelled'
    where study_id = new.study_id and batch_id = new.id and item_status in ('queued', 'running');
  end if;
  return null;
end;
$$;

create function private.guard_enrichment_batch_item()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  c_lease constant interval := interval '10 minutes';
  v_is_api_request boolean := current_user in ('authenticated', 'anon');
  v_member uuid;
  v_is_holder boolean;
  v_cancelled timestamptz;
begin
  if tg_op = 'INSERT' then
    new.item_status := 'queued';
    new.attempt_count := 0;
    new.next_attempt_at := null;
    new.claimed_by_member_id := null;
    new.claimed_until := null;
    new.archive_sha256 := null;
    new.archive_bytes := null;
    new.group_sha256 := null;
    new.enrichment_id := null;
    new.candidate_enrichment_id := null;
    new.result := null;
    new.reason_code := null;
    new.recording_count := null;
    new.unmatched_count := null;
    new.parser_version := null;
    new.decision := null;
    new.decided_by_member_id := null;
    new.decided_at := null;
    new.completed_at := null;
    return new;
  end if;

  select b.cancelled_at into v_cancelled from public.enrichment_batches as b
  where b.study_id = old.study_id and b.id = old.batch_id;
  if v_is_api_request then
    v_member := private.current_member_id(old.study_id);
  else
    v_member := coalesce(new.claimed_by_member_id, old.claimed_by_member_id);
  end if;
  v_is_holder := old.claimed_by_member_id is not distinct from v_member;

  if not (case old.item_status
    when 'queued' then new.item_status in ('running', 'cancelled')
    when 'running' then true
    when 'failed' then new.item_status = 'queued'
    when 'needs_review' then new.item_status in ('queued', 'cancelled')
    else false
  end) then
    raise exception 'an item does not go from % to %', old.item_status, new.item_status using errcode = '42501';
  end if;
  if v_cancelled is not null and new.item_status <> 'cancelled' then
    raise exception 'the batch was cancelled' using errcode = '42501';
  end if;

  -- The times, the member and the attempts are never taken from the request.
  new.claimed_by_member_id := old.claimed_by_member_id;
  new.claimed_until := null;
  new.completed_at := null;
  new.attempt_count := old.attempt_count;

  if new.item_status = 'running' then
    if old.item_status = 'running' and not v_is_holder and old.claimed_until > now() then
      raise exception 'another member is working on this enrichment' using errcode = 'RLC01';
    end if;
    if old.item_status = 'queued' and old.next_attempt_at > now() then
      raise exception 'the next attempt is not due yet' using errcode = 'RLC01';
    end if;
    if old.item_status = 'queued' or not v_is_holder or old.claimed_until <= now() then
      new.attempt_count := old.attempt_count + 1;
    end if;
    new.claimed_by_member_id := v_member;
    new.claimed_until := now() + c_lease;
    new.next_attempt_at := null;
    -- A claim reports nothing; the reviewed content and its decision stay.
    new.group_sha256 := old.group_sha256;
    new.candidate_enrichment_id := old.candidate_enrichment_id;
    new.decision := old.decision;
    new.decided_by_member_id := old.decided_by_member_id;
    new.decided_at := old.decided_at;
    new.reason_code := null;
    return new;
  end if;

  if old.item_status = 'running' and new.item_status <> 'cancelled' and not v_is_holder then
    raise exception 'another member is working on this enrichment' using errcode = 'RLC01';
  end if;

  if new.item_status = 'queued' then
    if old.item_status in ('failed', 'needs_review') then
      new.attempt_count := 0;
      new.next_attempt_at := null;
      new.group_sha256 := old.group_sha256;
      new.candidate_enrichment_id := old.candidate_enrichment_id;
      if new.decision is not null then
        if old.item_status <> 'needs_review' or old.reason_code not in ('changed_revision', 'possible_revision') then
          raise exception 'a decision answers a reviewed revision' using errcode = '23514';
        end if;
        new.decided_by_member_id := coalesce(v_member, new.decided_by_member_id);
        new.decided_at := now();
      end if;
    else
      -- Returned by the member who worked on it: a pause before the next attempt.
      new.decision := old.decision;
      new.decided_by_member_id := old.decided_by_member_id;
      new.decided_at := old.decided_at;
      new.group_sha256 := old.group_sha256;
      new.candidate_enrichment_id := old.candidate_enrichment_id;
    end if;
    return new;
  end if;

  new.next_attempt_at := null;
  new.completed_at := now();
  if new.item_status = 'imported' then
    new.decision := old.decision;
    new.decided_by_member_id := old.decided_by_member_id;
    new.decided_at := old.decided_at;
    if not exists (
      select 1 from public.research_enrichments as e
      where e.study_id = new.study_id and e.id = new.enrichment_id
        and e.group_sha256 = new.group_sha256 and e.archived_at is null
    ) then
      raise exception 'an item is imported only when its export is stored' using errcode = '23514';
    end if;
  else
    -- A decision applies to the content it was made on, and is used once.
    new.decision := null;
    new.decided_by_member_id := null;
    new.decided_at := null;
  end if;
  return new;
end;
$$;

create function private.guard_enrichment_reference_approval()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_is_api_request boolean := current_user in ('authenticated', 'anon');
  v_last integer;
  v_last_image uuid;
begin
  if tg_op = 'UPDATE' then
    raise exception 'an approval does not change: a new revision is recorded' using errcode = '42501';
  end if;
  new.decided_at := now();
  if v_is_api_request then
    new.decided_by_member_id := private.current_member_id(new.study_id);
  end if;

  select a.revision, a.reference_image_id into v_last, v_last_image
  from public.enrichment_reference_approvals as a
  where a.study_id = new.study_id and a.export_image_sha256 = new.export_image_sha256
  order by a.revision desc
  limit 1;
  if new.revision <> coalesce(v_last, 0) + 1 then
    raise exception 'another decision on this image was recorded' using errcode = '23505';
  end if;
  if new.reference_image_id is null and v_last_image is null then
    raise exception 'there is no approval to withdraw' using errcode = '23514';
  end if;

  -- Only an image that a stored export of the study carries, with its dimensions.
  if not exists (
    select 1 from public.research_files as f
    where f.study_id = new.study_id and f.file_kind = 'export_reference_image'
      and f.sha256 = new.export_image_sha256 and f.upload_status = 'stored'
      and f.image_width_px = new.image_width_px and f.image_height_px = new.image_height_px
  ) then
    raise exception 'the reference image of a stored export is approved' using errcode = '23514';
  end if;

  if new.reference_image_id is null then
    new.library_image_sha256 := null;
    new.basis := null;
  else
    select i.content_sha256 into new.library_image_sha256
    from public.reference_images as i
    where i.study_id = new.study_id and i.id = new.reference_image_id;
    if new.library_image_sha256 is null then
      raise exception 'the library image is not in this study' using errcode = '23503';
    end if;
    new.basis := case when new.library_image_sha256 = new.export_image_sha256 then 'content' else 'visual' end;
  end if;
  return new;
end;
$$;

revoke all on function private.guard_enrichment_batch() from public, anon, authenticated;
revoke all on function private.close_cancelled_batch() from public, anon, authenticated;
revoke all on function private.guard_enrichment_batch_item() from public, anon, authenticated;
revoke all on function private.guard_enrichment_reference_approval() from public, anon, authenticated;

create trigger enrichment_batches_10_protect before update on public.enrichment_batches
  for each row execute function private.protect_columns(
    'id', 'study_id', 'discovered_count', 'started_by_member_id', 'started_at');
create trigger enrichment_batches_20_guard before insert or update on public.enrichment_batches
  for each row execute function private.guard_enrichment_batch();
create trigger enrichment_batches_90_stamp before insert or update on public.enrichment_batches
  for each row execute function private.stamp_row();
create trigger enrichment_batches_95_close after update on public.enrichment_batches
  for each row execute function private.close_cancelled_batch();
create trigger enrichment_batches_audit after insert or update or delete on public.enrichment_batches
  for each row execute function private.write_audit();

create trigger enrichment_batch_items_10_protect before update on public.enrichment_batch_items
  for each row execute function private.protect_columns('id', 'study_id', 'batch_id', 'pupil_enrichment_id');
create trigger enrichment_batch_items_20_guard before insert or update on public.enrichment_batch_items
  for each row execute function private.guard_enrichment_batch_item();
create trigger enrichment_batch_items_90_stamp before insert or update on public.enrichment_batch_items
  for each row execute function private.stamp_row();
create trigger enrichment_batch_items_audit after insert or update or delete on public.enrichment_batch_items
  for each row execute function private.write_audit();

create trigger enrichment_reference_approvals_20_guard before insert or update on public.enrichment_reference_approvals
  for each row execute function private.guard_enrichment_reference_approval();
create trigger enrichment_reference_approvals_90_stamp before insert or update on public.enrichment_reference_approvals
  for each row execute function private.stamp_row();
create trigger enrichment_reference_approvals_audit after insert or update or delete on public.enrichment_reference_approvals
  for each row execute function private.write_audit();

-- ---------------------------------------------------------------- access

alter table public.enrichment_batches enable row level security;
alter table public.enrichment_batch_items enable row level security;
alter table public.enrichment_reference_approvals enable row level security;

create policy enrichment_batches_select_reader on public.enrichment_batches
  for select to authenticated
  using (study_id = any ((select private.research_reader_study_ids())::uuid[]));
create policy enrichment_batches_insert_writer on public.enrichment_batches
  for insert to authenticated
  with check (study_id = any ((select private.writable_study_ids())::uuid[]));
create policy enrichment_batches_update_writer on public.enrichment_batches
  for update to authenticated
  using (study_id = any ((select private.writable_study_ids())::uuid[]))
  with check (study_id = any ((select private.writable_study_ids())::uuid[]));

create policy enrichment_batch_items_select_reader on public.enrichment_batch_items
  for select to authenticated
  using (study_id = any ((select private.research_reader_study_ids())::uuid[]));
create policy enrichment_batch_items_insert_writer on public.enrichment_batch_items
  for insert to authenticated
  with check (study_id = any ((select private.writable_study_ids())::uuid[]));
create policy enrichment_batch_items_update_writer on public.enrichment_batch_items
  for update to authenticated
  using (study_id = any ((select private.writable_study_ids())::uuid[]))
  with check (study_id = any ((select private.writable_study_ids())::uuid[]));

create policy enrichment_reference_approvals_select_reader on public.enrichment_reference_approvals
  for select to authenticated
  using (study_id = any ((select private.research_reader_study_ids())::uuid[]));
create policy enrichment_reference_approvals_insert_writer on public.enrichment_reference_approvals
  for insert to authenticated
  with check (study_id = any ((select private.writable_study_ids())::uuid[]));

revoke all on table public.enrichment_batches, public.enrichment_batch_items, public.enrichment_reference_approvals
  from public, anon, authenticated, service_role;
grant select, insert, update on table public.enrichment_batches to authenticated;
grant select, insert, update on table public.enrichment_batch_items to authenticated;
grant select, insert on table public.enrichment_reference_approvals to authenticated;
grant select, insert, update on table public.enrichment_batches to service_role;
grant select, insert, update on table public.enrichment_batch_items to service_role;
grant select, insert on table public.enrichment_reference_approvals to service_role;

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
  v_batch public.enrichment_batches;
  v_item public.enrichment_batch_items;
  v_approval public.enrichment_reference_approvals;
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

    -- ---------------------------------------------------------------- enrichment collection (0022)
    elsif v_entity = 'enrichment_batch' and v_kind = 'create' then
      v_batch := jsonb_populate_record(null::public.enrichment_batches, v_values);
      if jsonb_typeof(v_values -> 'items') is distinct from 'array'
        or jsonb_array_length(v_values -> 'items') not between 1 and 1000 then
        raise exception 'a batch holds between 1 and 1000 enrichments' using errcode = '22023';
      end if;
      insert into public.enrichment_batches (id, study_id, discovered_count, started_by_member_id)
      values (v_id, p_study_id, v_batch.discovered_count, v_batch.started_by_member_id);
      -- The guard queues every item.
      insert into public.enrichment_batch_items (id, study_id, batch_id, pupil_enrichment_id)
      select i.id, p_study_id, v_id, i.pupil_enrichment_id
      from jsonb_populate_recordset(null::public.enrichment_batch_items, v_values -> 'items') as i;

    elsif v_entity = 'enrichment_batch' and v_kind = 'update' then
      if (v_values -> 'cancelled') is distinct from 'true'::jsonb then
        raise exception 'the only change of a batch is its cancellation' using errcode = '22023';
      end if;
      update public.enrichment_batches as b set
        cancelled_at = now(),
        cancelled_by_member_id = coalesce(b.cancelled_by_member_id, b.started_by_member_id)
      where b.id = v_id and b.study_id = p_study_id and b.version = v_version;
      get diagnostics v_count = row_count;

    elsif v_entity = 'enrichment_batch_item' and v_kind = 'update' then
      v_item := jsonb_populate_record(null::public.enrichment_batch_items, v_values);
      -- The guard decides which changes are allowed, and sets the member, the lease,
      -- the attempts and the times. A pause is given in seconds, by the database clock.
      update public.enrichment_batch_items as i set
        item_status = v_item.item_status,
        next_attempt_at = now() + make_interval(secs =>
          least(greatest(coalesce((v_values ->> 'retry_after_seconds')::integer, 0), 0), 86400)),
        archive_sha256 = coalesce(v_item.archive_sha256, i.archive_sha256),
        archive_bytes = coalesce(v_item.archive_bytes, i.archive_bytes),
        group_sha256 = coalesce(v_item.group_sha256, i.group_sha256),
        enrichment_id = v_item.enrichment_id,
        candidate_enrichment_id = v_item.candidate_enrichment_id,
        result = v_item.result,
        reason_code = v_item.reason_code,
        recording_count = coalesce(v_item.recording_count, i.recording_count),
        unmatched_count = coalesce(v_item.unmatched_count, i.unmatched_count),
        parser_version = coalesce(v_item.parser_version, i.parser_version),
        decision = v_item.decision,
        decided_by_member_id = case when v_item.decision is null then null else i.claimed_by_member_id end,
        decided_at = case when v_item.decision is null then null else now() end
      where i.id = v_id and i.study_id = p_study_id and i.version = v_version;
      get diagnostics v_count = row_count;

    elsif v_entity = 'enrichment_reference_approval' and v_kind = 'create' then
      -- Create only: a changed approval is the next revision of the image.
      v_approval := jsonb_populate_record(null::public.enrichment_reference_approvals, v_values);
      insert into public.enrichment_reference_approvals (
        id, study_id, export_image_sha256, image_width_px, image_height_px, revision,
        reference_image_id, decided_by_member_id
      ) values (
        v_id, p_study_id, v_approval.export_image_sha256, v_approval.image_width_px,
        v_approval.image_height_px, v_approval.revision, v_approval.reference_image_id,
        v_approval.decided_by_member_id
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
        when 'enrichment_batch' then exists (
          select 1 from public.enrichment_batches as x where x.id = v_id and x.study_id = p_study_id)
        when 'enrichment_batch_item' then exists (
          select 1 from public.enrichment_batch_items as x where x.id = v_id and x.study_id = p_study_id)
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
  'Applies the rows of one user action in one transaction, under the caller''s own rights (RLS). Create, update and archive only; versioned updates. 0007: recorded_at on create, condition_id on update. 0008: page-turn codings. 0009: classification review of recordings. 0010: page-turn observations (coding version 2) and H3 decisions. 0011: stimulus editions, reference image revisions (create only) and spread segments. 0012: analysis runs, source files and AOI versions (create only), label assignments, reference confirmations, section reviews, session choices and analysis exports (create only, administrators while enabled). 0013: AOI geometry sets of reference images (versioned: draft, reviewed, approved, superseded). 0014: measurement source of analysis runs, coordinate verifications (create and withdraw) and the local AOI provenance of section reviews. 0015: research files (reservation, confirmation and state) and stored enrichment exports. 0016: acquisitions from Pupil Cloud (create only). 0018: private copies of scene videos (reservation, confirmation and state). 0019: book packages (manifest, confirmation of parts, completion). 0020: spread decisions (create only). 0021: edition structures (create only, administrators) and integrity decisions (create only). 0022: batches of enrichments (create, cancel), their items (update only) and reference approvals (create only).';

-- CREATE OR REPLACE keeps the existing privileges; they are stated again so
-- that this file is correct on its own.
revoke all on function public.save_study_changes(uuid, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.save_study_changes(uuid, jsonb) to authenticated;

notify pgrst, 'reload schema';

commit;
