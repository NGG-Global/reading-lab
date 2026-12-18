-- =============================================================================
-- Reading Lab – migration 0003: audit log and indexes
-- =============================================================================
-- Requires migrations 0001 and 0002.
--
-- The audit log records who did what to which record, and when. It stores the
-- NAMES of the columns that changed, not their values, so that research data is
-- not duplicated into the log. The only values kept are the role and status of a
-- membership, which are needed to review changes of access rights.
--
-- The log is written by triggers only and is append-only: API roles have no
-- write privilege, and UPDATE, DELETE and TRUNCATE are rejected for every role.
-- =============================================================================

begin;

-- =============================================================================
-- 10. audit_log
-- =============================================================================
create table public.audit_log (
  id uuid primary key default gen_random_uuid(),
  occurred_at timestamptz not null default now(),
  -- No foreign keys: an audit entry must outlive the record it describes.
  study_id uuid,
  -- The authenticated user. NULL – the change was made without one (SQL Editor,
  -- server-side job).
  actor_id uuid,
  -- The database role that made the change, e.g. authenticated, postgres.
  actor_db_role text not null,
  action text not null,
  -- Table name of the changed record.
  entity_type text not null,
  record_id uuid not null,
  -- Version of the record after the change.
  record_version integer,
  -- Names of the columns that changed (updates only). No values.
  changed_columns text[],
  -- Membership role and status transitions only. NULL for every other entity.
  details jsonb,
  constraint audit_log_action_valid
    check (action in ('insert', 'update', 'archive', 'restore', 'delete'))
);

comment on table public.audit_log is
  'Append-only record of changes: actor, time, action, entity and record. Column names only, no research values.';

alter table public.audit_log enable row level security;

revoke all on table public.audit_log from public, anon, authenticated;

-- Writes one audit entry per changed row. Runs with the rights of its owner, so
-- no client role needs (or has) a write privilege on audit_log.
create function private.write_audit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_old jsonb;
  v_new jsonb;
  v_row jsonb;
  v_action text;
  v_changed text[];
  v_details jsonb;
  v_role text := nullif(current_setting('role', true), 'none');
begin
  if tg_op = 'INSERT' then
    v_new := to_jsonb(new);
    v_row := v_new;
    v_action := 'insert';
  elsif tg_op = 'UPDATE' then
    v_old := to_jsonb(old);
    v_new := to_jsonb(new);
    v_row := v_new;

    select array_agg(changed.key order by changed.key)
    into v_changed
    from jsonb_each(v_new) as changed
    where changed.key not in ('updated_at', 'updated_by', 'version')
      and changed.value is distinct from (v_old -> changed.key);

    if v_changed is null then
      -- Nothing but the bookkeeping columns changed.
      return null;
    end if;

    if (v_old ? 'archived_at')
       and jsonb_typeof(v_old -> 'archived_at') = 'null'
       and jsonb_typeof(v_new -> 'archived_at') <> 'null' then
      v_action := 'archive';
    elsif (v_old ? 'archived_at')
       and jsonb_typeof(v_old -> 'archived_at') <> 'null'
       and jsonb_typeof(v_new -> 'archived_at') = 'null' then
      v_action := 'restore';
    else
      v_action := 'update';
    end if;
  else
    v_old := to_jsonb(old);
    v_row := v_old;
    v_action := 'delete';
  end if;

  -- Access rights are the one place where the values themselves are recorded.
  if tg_table_name = 'study_members' then
    if tg_op = 'UPDATE' then
      v_details := jsonb_strip_nulls(jsonb_build_object(
        'member_user_id', v_new -> 'user_id',
        'role', case when (v_new -> 'role') is distinct from (v_old -> 'role')
          then jsonb_build_object('from', v_old -> 'role', 'to', v_new -> 'role') end,
        'status', case when (v_new -> 'status') is distinct from (v_old -> 'status')
          then jsonb_build_object('from', v_old -> 'status', 'to', v_new -> 'status') end
      ));
    else
      v_details := jsonb_build_object(
        'member_user_id', v_row -> 'user_id',
        'role', v_row -> 'role',
        'status', v_row -> 'status'
      );
    end if;
  end if;

  insert into public.audit_log (
    study_id, actor_id, actor_db_role, action, entity_type,
    record_id, record_version, changed_columns, details
  )
  values (
    case when tg_table_name = 'studies' then (v_row ->> 'id')::uuid else (v_row ->> 'study_id')::uuid end,
    auth.uid(),
    coalesce(v_role, session_user::text),
    v_action,
    tg_table_name,
    (v_row ->> 'id')::uuid,
    (v_row ->> 'version')::integer,
    v_changed,
    v_details
  );
  return null;
end;
$$;

create trigger studies_audit after insert or update or delete on public.studies
  for each row execute function private.write_audit();
create trigger study_members_audit after insert or update or delete on public.study_members
  for each row execute function private.write_audit();
create trigger stories_audit after insert or update or delete on public.stories
  for each row execute function private.write_audit();
create trigger participants_audit after insert or update or delete on public.participants
  for each row execute function private.write_audit();
create trigger sessions_audit after insert or update or delete on public.sessions
  for each row execute function private.write_audit();
create trigger experimental_conditions_audit after insert or update or delete on public.experimental_conditions
  for each row execute function private.write_audit();
create trigger recordings_audit after insert or update or delete on public.recordings
  for each row execute function private.write_audit();
create trigger questionnaires_audit after insert or update or delete on public.questionnaires
  for each row execute function private.write_audit();
create trigger tasks_audit after insert or update or delete on public.tasks
  for each row execute function private.write_audit();

-- Append-only: existing entries cannot be changed or removed, by any role.
create function private.reject_audit_change()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'audit_log is append-only: % is not permitted', lower(tg_op)
    using errcode = '42501';
end;
$$;

create trigger audit_log_no_update_or_delete
  before update or delete on public.audit_log
  for each row execute function private.reject_audit_change();

create trigger audit_log_no_truncate
  before truncate on public.audit_log
  for each statement execute function private.reject_audit_change();

-- Study administrators read the audit entries of their study. Nobody writes.
create policy audit_log_select_admin on public.audit_log
  for select to authenticated
  using (study_id = any ((select private.admin_study_ids())::uuid[]));

grant select on table public.audit_log to authenticated;

-- The server-side role reads the log; entries are written by triggers only.
revoke all on table public.audit_log from service_role;
grant select on table public.audit_log to service_role;

-- The functions created in this migration are not executable by any client role.
revoke all on all functions in schema private from public, anon;
revoke execute on function private.write_audit() from authenticated;
revoke execute on function private.reject_audit_change() from authenticated;

-- =============================================================================
-- Indexes
-- =============================================================================
-- Primary keys and UNIQUE constraints already have indexes. The indexes below
-- cover the membership lookup used by every policy, the referencing side of
-- foreign keys and the common list and filter queries of the application.

-- Membership lookup of the policy helpers.
create index study_members_active_user_idx
  on public.study_members (user_id, study_id, role)
  where status = 'active';

-- participants: the table of a study, family grouping, and the search for codes
-- that differ only by leading zeros or letter case (reported, never rejected).
create index participants_active_idx
  on public.participants (study_id, role)
  where archived_at is null;
create index participants_family_idx
  on public.participants (study_id, family_code)
  where family_code is not null;
create index participants_normalized_code_idx
  on public.participants (study_id, upper(regexp_replace(participant_code, '^0+(?=.)', '')))
  where participant_code is not null;

-- sessions: by child (covered by the unique constraint), by date and by status.
create index sessions_study_date_idx on public.sessions (study_id, experiment_date);
create index sessions_study_status_idx on public.sessions (study_id, status);
create index sessions_participant_idx on public.sessions (study_id, participant_id);
create index sessions_researcher_idx
  on public.sessions (study_id, researcher_member_id)
  where researcher_member_id is not null;

-- experimental_conditions: by session (covered by the unique constraint) and story.
create index experimental_conditions_session_idx
  on public.experimental_conditions (study_id, session_id);
create index experimental_conditions_story_idx
  on public.experimental_conditions (study_id, story_id)
  where story_id is not null;

-- recordings: by session and condition, by processing status, by Pupil Cloud identifier.
create index recordings_session_idx on public.recordings (study_id, session_id);
create index recordings_condition_idx
  on public.recordings (condition_id)
  where condition_id is not null;
create index recordings_status_idx
  on public.recordings (study_id, availability, quality_review, mapping_status)
  where archived_at is null;
create index recordings_pupil_cloud_idx
  on public.recordings (study_id, pupil_cloud_recording_id)
  where pupil_cloud_recording_id is not null;

-- questionnaires: by child, by session and by status.
create index questionnaires_participant_idx on public.questionnaires (study_id, participant_id);
create index questionnaires_session_idx
  on public.questionnaires (study_id, session_id)
  where session_id is not null;
create index questionnaires_status_idx on public.questionnaires (study_id, status);

-- tasks: the open list by due date, and the optional links.
create index tasks_open_idx
  on public.tasks (study_id, status, due_on)
  where archived_at is null;
create index tasks_assignee_idx
  on public.tasks (study_id, assignee_member_id)
  where assignee_member_id is not null;
create index tasks_participant_idx
  on public.tasks (study_id, participant_id)
  where participant_id is not null;
create index tasks_recording_idx
  on public.tasks (study_id, recording_id)
  where recording_id is not null;

-- stories: covered by the unique constraint (study_id, code).

-- audit_log: the history of a study, and the history of one record.
create index audit_log_study_time_idx on public.audit_log (study_id, occurred_at desc);
create index audit_log_record_idx on public.audit_log (entity_type, record_id, occurred_at desc);
create index audit_log_actor_idx on public.audit_log (actor_id, occurred_at desc)
  where actor_id is not null;

commit;
