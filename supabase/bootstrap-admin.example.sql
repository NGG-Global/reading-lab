-- =============================================================================
-- Reading Lab – first study and first administrator (example)
-- =============================================================================
-- Run ONCE in the Supabase SQL Editor, after setup.sql and after the first user
-- was created under Authentication > Users.
--
-- Before running: replace <ADMIN_USER_UUID> below with the User UID of that user
-- (Authentication > Users > the user row > copy the UID). The script refuses to
-- run while the placeholder is still in place.
--
-- What it does
--   * creates the study "Daniel Test", marked as synthetic data;
--   * adds the two storybooks of the protocol to the story catalogue;
--   * makes the given user the first administrator of the study.
--
-- What it does not do
--   * It creates no user and stores no e-mail address or password.
--   * It is not a way to change roles: when the study already has a member, the
--     script stops. From then on members are added and roles are changed by an
--     administrator of the study.
--
-- This file can only be run by someone who already controls the project (the SQL
-- Editor). Nothing in it is reachable from the application or the Data API.
-- Keep a copy with a real UID out of git.
-- =============================================================================

do $bootstrap$
declare
  -- >>> Replace <ADMIN_USER_UUID> with the User UID. Keep the quotes. <<<
  c_admin_user_id constant text := '<ADMIN_USER_UUID>';

  c_study_name constant text := 'Daniel Test';
  -- Team code of the administrator in research records (instead of a name).
  c_researcher_code constant text := 'AD-01';

  v_user_id uuid;
  v_study_id uuid;
  v_existing_role text;
  v_existing_status text;
begin
  if c_admin_user_id !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    raise exception 'Replace the placeholder <ADMIN_USER_UUID> with the User UID of the first administrator.';
  end if;
  v_user_id := c_admin_user_id::uuid;

  if not exists (select 1 from auth.users as u where u.id = v_user_id) then
    raise exception 'No user with this UID exists. Create the user under Authentication > Users first.';
  end if;

  -- A user from anonymous sign-in can never hold access to a study.
  if exists (
    select 1 from auth.users as u
    where u.id = v_user_id and coalesce((to_jsonb(u) ->> 'is_anonymous')::boolean, false)
  ) then
    raise exception 'This user was created by anonymous sign-in and cannot be an administrator.';
  end if;

  -- Normally created by the trigger of the schema; repeated here for a user that
  -- existed before the trigger did.
  insert into public.profiles (id) values (v_user_id) on conflict (id) do nothing;

  select s.id into v_study_id from public.studies as s where lower(s.name) = lower(c_study_name);

  if v_study_id is null then
    insert into public.studies (name, data_origin, created_by)
    values (c_study_name, 'synthetic', v_user_id)
    returning id into v_study_id;
  end if;

  select m.role, m.status into v_existing_role, v_existing_status
  from public.study_members as m
  where m.study_id = v_study_id and m.user_id = v_user_id;

  if v_existing_role = 'admin' and v_existing_status = 'active' then
    raise notice 'This user is already the administrator of "%". Nothing was changed.', c_study_name;
  elsif exists (select 1 from public.study_members as m where m.study_id = v_study_id) then
    raise exception 'The study "%" already has members. Members and roles are managed by its administrator, not by this script.', c_study_name;
  else
    insert into public.study_members (study_id, user_id, role, status, researcher_code, created_by)
    values (v_study_id, v_user_id, 'admin', 'active', c_researcher_code, v_user_id);
  end if;

  -- Story catalogue of the protocol. The English title of the second book is
  -- provisional (see docs/data-model.md).
  insert into public.stories (study_id, code, title_he, title_en, created_by)
  values
    (v_study_id, 'no_matter_what', 'לא משנה מה', 'No Matter What', v_user_id),
    (v_study_id, 'best_hug', 'החיבוק הכי שווה', 'The Best Hug', v_user_id)
  on conflict on constraint stories_code_unique do nothing;
end;
$bootstrap$;

-- Verification: one row, role admin, status active, two stories.
select
  s.name as study,
  s.data_origin,
  m.user_id as administrator_user_id,
  m.role,
  m.status,
  m.researcher_code,
  (select count(*) from public.stories as st where st.study_id = s.id) as stories
from public.studies as s
join public.study_members as m on m.study_id = s.id
where lower(s.name) = lower('Daniel Test');
