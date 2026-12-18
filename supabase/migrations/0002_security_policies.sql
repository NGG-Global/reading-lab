-- =============================================================================
-- Reading Lab – migration 0002: authorisation
-- =============================================================================
-- Membership helpers, guard triggers, Row Level Security policies and grants.
-- Requires migration 0001.
--
-- Access model
--   * No anonymous access: the `anon` role has no privilege on any table.
--   * Authentication alone grants nothing. Every policy requires an ACTIVE
--     membership of the study that owns the row.
--   * viewer      – reads study records.
--   * researcher  – reads, creates and updates study records.
--   * admin       – as researcher, and also manages memberships, the story
--                   catalogue and archiving, and reads the audit log.
--   * Nobody deletes research records through the API: there is no DELETE
--     privilege and no DELETE policy. Records are archived instead.
--   * Nobody changes their own membership.
--
-- The rules are enforced in the database. Role checks in the frontend are a
-- convenience for the user interface only.
-- =============================================================================

begin;

-- -----------------------------------------------------------------------------
-- Membership helpers
-- -----------------------------------------------------------------------------
-- The helpers read study_members with the rights of their owner, so the policies
-- on study_members do not have to query study_members themselves – this is what
-- keeps the policies free of recursion. They live in the non-exposed `private`
-- schema, have a fixed empty search_path and reference every object by its full
-- name. They return only identifiers of studies the calling user already belongs
-- to, so calling them reveals nothing new.
--
-- Users who signed in through Supabase "anonymous sign-in" carry the
-- `authenticated` role; they are excluded explicitly.

create function private.readable_study_ids()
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
    and coalesce(((select auth.jwt()) ->> 'is_anonymous')::boolean, false) = false;
$$;

comment on function private.readable_study_ids() is
  'Studies in which the current user is an active member (any role).';

create function private.writable_study_ids()
returns uuid[]
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(array_agg(m.study_id), '{}'::uuid[])
  from public.study_members as m
  join public.studies as s on s.id = m.study_id
  where m.user_id = (select auth.uid())
    and m.status = 'active'
    and m.role in ('admin', 'researcher')
    -- An archived study is read-only.
    and s.archived_at is null
    and coalesce(((select auth.jwt()) ->> 'is_anonymous')::boolean, false) = false;
$$;

comment on function private.writable_study_ids() is
  'Open studies in which the current user is an active admin or researcher.';

create function private.admin_study_ids()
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
    and m.role = 'admin'
    and coalesce(((select auth.jwt()) ->> 'is_anonymous')::boolean, false) = false;
$$;

comment on function private.admin_study_ids() is
  'Studies in which the current user is an active admin.';

create function private.is_study_admin(p_study_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_study_id is not null and p_study_id = any (private.admin_study_ids());
$$;

-- -----------------------------------------------------------------------------
-- Guard triggers
-- -----------------------------------------------------------------------------
-- Policies decide which rows a user may touch; they cannot compare the old and
-- the new value of a column. The guards below cover those rules. They run with
-- the rights of the calling role (SECURITY INVOKER), so `current_user` tells an
-- API request (`authenticated`, `anon`) from the SQL Editor or a server-side job.

-- Archiving and restoring are reserved for study administrators. The archive
-- time and actor are set by the server.
create function private.guard_archive()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_is_api_request boolean := current_user in ('authenticated', 'anon');
  v_study_id uuid;
  v_changed boolean;
begin
  if tg_op = 'INSERT' then
    v_changed := new.archived_at is not null;
  else
    v_changed := (new.archived_at is null) is distinct from (old.archived_at is null);
  end if;

  if not v_changed then
    -- The archive columns are not editable on their own.
    if tg_op = 'UPDATE' then
      new.archived_at := old.archived_at;
      new.archived_by := old.archived_by;
    else
      new.archived_by := null;
    end if;
    return new;
  end if;

  if v_is_api_request then
    if tg_table_name = 'studies' then
      v_study_id := new.id;
    else
      v_study_id := new.study_id;
    end if;
    if not private.is_study_admin(v_study_id) then
      raise exception 'only a study administrator may archive or restore records'
        using errcode = '42501';
    end if;
  end if;

  if new.archived_at is null then
    new.archived_by := null;
  else
    if v_is_api_request then
      new.archived_at := now();
    end if;
    -- Without an authenticated user (SQL Editor) a supplied actor is kept.
    new.archived_by := coalesce(auth.uid(), new.archived_by);
  end if;
  return new;
end;
$$;

-- Membership changes: administrators only, and never one's own membership.
-- The policies already enforce this; the trigger repeats it so that a future
-- change to a policy cannot open a path to role escalation.
create function private.guard_study_member()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
begin
  if current_user not in ('authenticated', 'anon') then
    return new;
  end if;

  if new.user_id = v_actor or (tg_op = 'UPDATE' and old.user_id = v_actor) then
    raise exception 'members may not create or change their own membership'
      using errcode = '42501';
  end if;
  if not private.is_study_admin(new.study_id) then
    raise exception 'only a study administrator may manage memberships'
      using errcode = '42501';
  end if;
  return new;
end;
$$;

-- The data classification of a study is not changed from a browser.
create function private.guard_study()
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
  return new;
end;
$$;

create trigger studies_20_guard before update on public.studies
  for each row execute function private.guard_study();
create trigger studies_30_guard_archive before insert or update on public.studies
  for each row execute function private.guard_archive();

create trigger study_members_20_guard before insert or update on public.study_members
  for each row execute function private.guard_study_member();

create trigger participants_30_guard_archive before insert or update on public.participants
  for each row execute function private.guard_archive();
create trigger sessions_30_guard_archive before insert or update on public.sessions
  for each row execute function private.guard_archive();
create trigger recordings_30_guard_archive before insert or update on public.recordings
  for each row execute function private.guard_archive();
create trigger questionnaires_30_guard_archive before insert or update on public.questionnaires
  for each row execute function private.guard_archive();
create trigger tasks_30_guard_archive before insert or update on public.tasks
  for each row execute function private.guard_archive();

-- -----------------------------------------------------------------------------
-- Row Level Security
-- -----------------------------------------------------------------------------
-- RLS was enabled on every table in migration 0001. Each policy names its role
-- explicitly. The helper call is wrapped in a scalar sub-select so that it is
-- evaluated once per statement, not once per row.

-- profiles: a user reads only their own profile. Profiles are created by a
-- trigger and have no editable column, so there is no write policy.
create policy profiles_select_own on public.profiles
  for select to authenticated
  using (id = (select auth.uid()));

-- studies: members read; administrators rename and archive. Studies are created
-- from the SQL Editor only (see bootstrap-admin.example.sql).
create policy studies_select_member on public.studies
  for select to authenticated
  using (id = any ((select private.readable_study_ids())::uuid[]));

create policy studies_update_admin on public.studies
  for update to authenticated
  using (id = any ((select private.admin_study_ids())::uuid[]))
  with check (id = any ((select private.admin_study_ids())::uuid[]));

-- study_members: members see the team of their study; every user sees their own
-- membership rows, so the interface can explain a suspended membership.
create policy study_members_select_member on public.study_members
  for select to authenticated
  using (
    study_id = any ((select private.readable_study_ids())::uuid[])
    or user_id = (select auth.uid())
  );

create policy study_members_insert_admin on public.study_members
  for insert to authenticated
  with check (
    study_id = any ((select private.admin_study_ids())::uuid[])
    and user_id <> (select auth.uid())
  );

create policy study_members_update_admin on public.study_members
  for update to authenticated
  using (
    study_id = any ((select private.admin_study_ids())::uuid[])
    and user_id <> (select auth.uid())
  )
  with check (
    study_id = any ((select private.admin_study_ids())::uuid[])
    and user_id <> (select auth.uid())
  );

-- stories: members read; administrators maintain the catalogue.
create policy stories_select_member on public.stories
  for select to authenticated
  using (study_id = any ((select private.readable_study_ids())::uuid[]));

create policy stories_insert_admin on public.stories
  for insert to authenticated
  with check (study_id = any ((select private.admin_study_ids())::uuid[]));

create policy stories_update_admin on public.stories
  for update to authenticated
  using (study_id = any ((select private.admin_study_ids())::uuid[]))
  with check (study_id = any ((select private.admin_study_ids())::uuid[]));

-- participants
create policy participants_select_member on public.participants
  for select to authenticated
  using (study_id = any ((select private.readable_study_ids())::uuid[]));

create policy participants_insert_writer on public.participants
  for insert to authenticated
  with check (study_id = any ((select private.writable_study_ids())::uuid[]));

create policy participants_update_writer on public.participants
  for update to authenticated
  using (study_id = any ((select private.writable_study_ids())::uuid[]))
  with check (study_id = any ((select private.writable_study_ids())::uuid[]));

-- sessions
create policy sessions_select_member on public.sessions
  for select to authenticated
  using (study_id = any ((select private.readable_study_ids())::uuid[]));

create policy sessions_insert_writer on public.sessions
  for insert to authenticated
  with check (study_id = any ((select private.writable_study_ids())::uuid[]));

create policy sessions_update_writer on public.sessions
  for update to authenticated
  using (study_id = any ((select private.writable_study_ids())::uuid[]))
  with check (study_id = any ((select private.writable_study_ids())::uuid[]));

-- experimental_conditions: rows are created by the database with the session,
-- so there is no INSERT policy. Researchers record what was observed.
create policy experimental_conditions_select_member on public.experimental_conditions
  for select to authenticated
  using (study_id = any ((select private.readable_study_ids())::uuid[]));

create policy experimental_conditions_update_writer on public.experimental_conditions
  for update to authenticated
  using (study_id = any ((select private.writable_study_ids())::uuid[]))
  with check (study_id = any ((select private.writable_study_ids())::uuid[]));

-- recordings
create policy recordings_select_member on public.recordings
  for select to authenticated
  using (study_id = any ((select private.readable_study_ids())::uuid[]));

create policy recordings_insert_writer on public.recordings
  for insert to authenticated
  with check (study_id = any ((select private.writable_study_ids())::uuid[]));

create policy recordings_update_writer on public.recordings
  for update to authenticated
  using (study_id = any ((select private.writable_study_ids())::uuid[]))
  with check (study_id = any ((select private.writable_study_ids())::uuid[]));

-- questionnaires
create policy questionnaires_select_member on public.questionnaires
  for select to authenticated
  using (study_id = any ((select private.readable_study_ids())::uuid[]));

create policy questionnaires_insert_writer on public.questionnaires
  for insert to authenticated
  with check (study_id = any ((select private.writable_study_ids())::uuid[]));

create policy questionnaires_update_writer on public.questionnaires
  for update to authenticated
  using (study_id = any ((select private.writable_study_ids())::uuid[]))
  with check (study_id = any ((select private.writable_study_ids())::uuid[]));

-- tasks
create policy tasks_select_member on public.tasks
  for select to authenticated
  using (study_id = any ((select private.readable_study_ids())::uuid[]));

create policy tasks_insert_writer on public.tasks
  for insert to authenticated
  with check (study_id = any ((select private.writable_study_ids())::uuid[]));

create policy tasks_update_writer on public.tasks
  for update to authenticated
  using (study_id = any ((select private.writable_study_ids())::uuid[]))
  with check (study_id = any ((select private.writable_study_ids())::uuid[]));

-- -----------------------------------------------------------------------------
-- Grants
-- -----------------------------------------------------------------------------
-- Privileges are granted explicitly and only to `authenticated`. `anon` receives
-- nothing. No table receives DELETE or TRUNCATE. A privilege only opens the door
-- to the policies above; it never replaces them.

-- Start from zero, whatever the project defaults granted.
revoke all on table
  public.profiles,
  public.studies,
  public.study_members,
  public.stories,
  public.participants,
  public.sessions,
  public.experimental_conditions,
  public.recordings,
  public.questionnaires,
  public.tasks
from public, anon, authenticated;

grant usage on schema public to authenticated;

grant select on table public.profiles to authenticated;
grant select, update on table public.studies to authenticated;
grant select, insert, update on table public.study_members to authenticated;
grant select, insert, update on table public.stories to authenticated;
grant select, insert, update on table public.participants to authenticated;
grant select, insert, update on table public.sessions to authenticated;
grant select, update on table public.experimental_conditions to authenticated;
grant select, insert, update on table public.recordings to authenticated;
grant select, insert, update on table public.questionnaires to authenticated;
grant select, insert, update on table public.tasks to authenticated;

-- Functions: nothing is executable by default.
revoke all on schema private from public, anon;
revoke all on all functions in schema private from public, anon, authenticated;

-- `authenticated` may reach only the functions that policies, guards and CHECK
-- constraints call on its behalf. The schema is not exposed through the Data
-- API, so none of them can be called as a remote procedure.
grant usage on schema private to authenticated;
grant execute on function private.readable_study_ids() to authenticated;
grant execute on function private.writable_study_ids() to authenticated;
grant execute on function private.admin_study_ids() to authenticated;
grant execute on function private.is_study_admin(uuid) to authenticated;
grant execute on function private.is_valid_language_exposure(jsonb) to authenticated;

-- The server-side role (`service_role`) is never used in the browser and bypasses
-- Row Level Security. No server-side component exists yet; its privileges are
-- still set explicitly, without DELETE and TRUNCATE, so that physical deletion is
-- possible only for the database owner (SQL Editor).
revoke all on table
  public.profiles,
  public.studies,
  public.study_members,
  public.stories,
  public.participants,
  public.sessions,
  public.experimental_conditions,
  public.recordings,
  public.questionnaires,
  public.tasks
from service_role;

grant select on table public.profiles to service_role;
grant select, insert, update on table
  public.studies,
  public.study_members,
  public.stories,
  public.participants,
  public.sessions,
  public.recordings,
  public.questionnaires,
  public.tasks
to service_role;
grant select, update on table public.experimental_conditions to service_role;

-- It needs the helper that the CHECK constraint on participants calls.
grant usage on schema private to service_role;
grant execute on function private.is_valid_language_exposure(jsonb) to service_role;

commit;
