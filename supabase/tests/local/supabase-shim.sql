-- =============================================================================
-- LOCAL TESTING ONLY – never run this file on Supabase.
-- =============================================================================
-- A plain PostgreSQL server has no `auth` schema and no API roles. This file
-- creates the minimum that the migrations and the tests rely on, so that they
-- can be executed locally (scripts/test-database.sh). It mirrors how a Supabase
-- project behaves:
--   * API requests run as `anon` or `authenticated`; the user comes from the JWT
--     claims of the request (auth.uid(), auth.jwt()).
--   * SQL pasted into the SQL Editor runs as a non-superuser owner role that may
--     switch to the API roles. Here that role is `reading_lab_test_owner`.
--   * The auth schema belongs to a separate role (`supabase_auth_admin`).
--   * New tables in `public` are granted to the API roles by default.
--
-- Run as a superuser of a disposable local server, inside a database owned by
-- `reading_lab_test_owner`.
-- =============================================================================

do $$
begin
  if exists (select 1 from pg_roles where rolname in ('supabase_admin', 'authenticator')) then
    raise exception 'This looks like a Supabase server. The shim is for a plain local PostgreSQL only.';
  end if;
  if exists (select 1 from pg_namespace where nspname = 'auth') then
    raise exception 'The auth schema already exists. The shim is for a fresh local database only.';
  end if;
end;
$$;

create schema auth authorization supabase_auth_admin;

create table auth.users (
  id uuid primary key default gen_random_uuid(),
  email text,
  is_anonymous boolean not null default false
);
alter table auth.users owner to supabase_auth_admin;

create function auth.jwt()
returns jsonb
language sql
stable
as $$
  select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb;
$$;

create function auth.uid()
returns uuid
language sql
stable
as $$
  select nullif(auth.jwt() ->> 'sub', '')::uuid;
$$;

grant usage on schema auth to anon, authenticated, service_role, reading_lab_test_owner;
grant execute on function auth.jwt(), auth.uid() to anon, authenticated, service_role, reading_lab_test_owner;
grant all on table auth.users to reading_lab_test_owner;

-- Default privileges of a Supabase project: tables and functions created in
-- `public` are granted to the API roles. The tests prove that the migrations
-- revoke what must not be granted.
grant usage on schema public to anon, authenticated, service_role;
grant all on schema public to reading_lab_test_owner;
alter default privileges for role reading_lab_test_owner in schema public
  grant all on tables to anon, authenticated, service_role;
alter default privileges for role reading_lab_test_owner in schema public
  grant all on functions to anon, authenticated, service_role;
