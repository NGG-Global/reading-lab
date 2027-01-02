#!/usr/bin/env bash
# Runs the database migrations and tests against a DISPOSABLE LOCAL PostgreSQL.
#
#   PGHOST=127.0.0.1 PGPORT=5432 PGUSER=postgres npm run test:db
#
# The connection must be a superuser of a local server that holds nothing of
# value: the script creates roles and two scratch databases, and drops the
# scratch databases when it starts and when it ends. It never connects to
# Supabase and needs no credentials of any hosted project.
#
# What it verifies
#   1. Migrations 0001-0022 apply cleanly, as a non-superuser owner role.
#   2. After 0001 alone the API roles have no access (no window between files).
#   3. supabase/setup.sql produces exactly the same schema as the migrations.
#   4. supabase/tests/rls-tests.sql passes on both installations.
#   5. A user created by the auth service role receives a profile.
#   6. supabase/bootstrap-admin.example.sql: placeholder refusal, first
#      administrator, idempotence, refusal of a second run for another user.
#   7. Migration 0006 and its read-only preflight: the preflight lists planted
#      duplicates, 0006 then fails without changing anything, and the preflight
#      is empty on the migrated databases.
#   8. Migration 0010 and its read-only preflight: the preflight lists a planted
#      coding of another version, 0010 then fails without changing anything,
#      and the preflight is empty on the migrated databases.
set -euo pipefail

cd "$(dirname "$0")/.."

OWNER=reading_lab_test_owner
DB_MIGRATIONS=reading_lab_test_migrations
DB_SETUP=reading_lab_test_setup
DB_PREFLIGHT=reading_lab_test_preflight
DB_PREFLIGHT_0010=reading_lab_test_preflight_0010
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

super() { psql -X -q -v ON_ERROR_STOP=1 "$@"; }
# Statements run as the non-superuser owner, as the Supabase SQL Editor does.
as_owner() { local db="$1"; shift; super -d "$db" -c "set session authorization $OWNER" "$@"; }
fail() { echo "FAILED: $1" >&2; exit 1; }

case "${PGHOST:-}" in
  ''|localhost|127.0.0.1|::1|/*) ;;
  *) fail "PGHOST must be a local server (localhost, 127.0.0.1 or a socket directory)." ;;
esac

echo "== Preparing roles and scratch databases"
super -d postgres <<SQL
do \$\$
declare
  v_role text;
begin
  if exists (select 1 from pg_roles where rolname in ('supabase_admin', 'authenticator')) then
    raise exception 'This looks like a Supabase server. Refusing to continue.';
  end if;
  foreach v_role in array array['anon', 'authenticated', 'service_role', 'supabase_auth_admin'] loop
    if not exists (select 1 from pg_roles where rolname = v_role) then
      execute format('create role %I nologin', v_role);
    end if;
  end loop;
  if not exists (select 1 from pg_roles where rolname = '$OWNER') then
    create role $OWNER nologin nosuperuser bypassrls;
  end if;
end;
\$\$;
alter role service_role bypassrls;
grant anon, authenticated, service_role to $OWNER;
drop database if exists $DB_MIGRATIONS;
drop database if exists $DB_SETUP;
drop database if exists $DB_PREFLIGHT;
drop database if exists $DB_PREFLIGHT_0010;
create database $DB_MIGRATIONS owner $OWNER;
create database $DB_SETUP owner $OWNER;
create database $DB_PREFLIGHT owner $OWNER;
create database $DB_PREFLIGHT_0010 owner $OWNER;
SQL

for db in "$DB_MIGRATIONS" "$DB_SETUP" "$DB_PREFLIGHT" "$DB_PREFLIGHT_0010"; do
  super -d "$db" -f supabase/tests/local/supabase-shim.sql
done

echo "== 1. Applying migrations 0001-0022"
as_owner "$DB_MIGRATIONS" -f supabase/migrations/0001_initial_schema.sql

echo "== 2. Access of the API roles after 0001 alone"
open_after_0001="$(super -d "$DB_MIGRATIONS" -At -c "
  select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace, unnest(array['anon', 'authenticated']) as r
  where n.nspname = 'public' and c.relkind = 'r'
    and (not c.relrowsecurity or has_table_privilege(r, c.oid, 'select, insert, update, delete, truncate'))")"
[ "$open_after_0001" = "0" ] || fail "tables are reachable by an API role after migration 0001"

as_owner "$DB_MIGRATIONS" -f supabase/migrations/0002_security_policies.sql
as_owner "$DB_MIGRATIONS" -f supabase/migrations/0003_audit_and_indexes.sql
as_owner "$DB_MIGRATIONS" -f supabase/migrations/0004_transactional_writes.sql
as_owner "$DB_MIGRATIONS" -f supabase/migrations/0005_recording_quality_flags.sql
as_owner "$DB_MIGRATIONS" -f supabase/migrations/0006_unique_pupil_recording_ids.sql
as_owner "$DB_MIGRATIONS" -f supabase/migrations/0007_recording_start_and_classification.sql
as_owner "$DB_MIGRATIONS" -f supabase/migrations/0008_page_turn_coding.sql
as_owner "$DB_MIGRATIONS" -f supabase/migrations/0009_recording_classification_review.sql
as_owner "$DB_MIGRATIONS" -f supabase/migrations/0010_h3_observations_and_decisions.sql
as_owner "$DB_MIGRATIONS" -f supabase/migrations/0011_stimulus_library_and_spread_timeline.sql
as_owner "$DB_MIGRATIONS" -f supabase/migrations/0012_persistent_analysis_and_controlled_exports.sql
as_owner "$DB_MIGRATIONS" -f supabase/migrations/0013_aoi_geometry.sql
as_owner "$DB_MIGRATIONS" -f supabase/migrations/0014_local_aoi_measurement_source.sql
as_owner "$DB_MIGRATIONS" -f supabase/migrations/0015_research_file_storage.sql
as_owner "$DB_MIGRATIONS" -f supabase/migrations/0016_research_data_acquisition.sql
as_owner "$DB_MIGRATIONS" -f supabase/migrations/0017_observation_exports.sql
as_owner "$DB_MIGRATIONS" -f supabase/migrations/0018_scene_video_copies.sql
as_owner "$DB_MIGRATIONS" -f supabase/migrations/0019_book_packages.sql
as_owner "$DB_MIGRATIONS" -f supabase/migrations/0020_spread_decisions_and_operational_exports.sql
as_owner "$DB_MIGRATIONS" -f supabase/migrations/0021_edition_structures_and_integrity_decisions.sql
as_owner "$DB_MIGRATIONS" -f supabase/migrations/0022_enrichment_collection.sql

echo "== 3. setup.sql against the migrations"
as_owner "$DB_SETUP" -f supabase/setup.sql
pg_dump --schema-only --no-comments -d "$DB_MIGRATIONS" | grep -v '^\\\(un\)\?restrict ' > "$WORK/migrations.sql"
pg_dump --schema-only --no-comments -d "$DB_SETUP" | grep -v '^\\\(un\)\?restrict ' > "$WORK/setup.sql"
diff -q "$WORK/migrations.sql" "$WORK/setup.sql" > /dev/null || fail "setup.sql and the migrations produce different schemas"
echo "   identical schemas ($(grep -c '' "$WORK/setup.sql") lines of schema dump)"

echo "== 4. Security and integrity tests"
for db in "$DB_MIGRATIONS" "$DB_SETUP"; do
  as_owner "$db" -At -F ' | ' -f supabase/tests/rls-tests.sql > "$WORK/results-$db.txt"
  summary="$(grep '^0 | SUMMARY' "$WORK/results-$db.txt" || true)"
  echo "   $db: ${summary:-no summary row}"
  if [ -z "$summary" ] || grep -qv ' | PASS$' "$WORK/results-$db.txt"; then
    grep -v ' | PASS$' "$WORK/results-$db.txt" >&2 || true
    fail "database tests did not pass on $db"
  fi
  left="$(super -d "$db" -At -c "select (select count(*) from auth.users) + (select count(*) from public.studies) + (select count(*) from public.audit_log)")"
  [ "$left" = "0" ] || fail "the tests left rows behind in $db"
done

echo "== 5. Profile creation for a user created by the auth service role"
super -d "$DB_SETUP" -c "set role supabase_auth_admin" \
  -c "insert into auth.users (id, email) values ('11111111-1111-4111-8111-111111111111', 'first-admin@example.invalid'), ('22222222-2222-4222-8222-222222222222', 'second-user@example.invalid')"
profiles="$(super -d "$DB_SETUP" -At -c "select count(*) from public.profiles")"
[ "$profiles" = "2" ] || fail "profiles were not created for new users"

echo "== 6. Bootstrap of the first administrator"
if as_owner "$DB_SETUP" -f supabase/bootstrap-admin.example.sql > /dev/null 2> "$WORK/bootstrap-placeholder.txt"; then
  fail "the bootstrap script ran with its placeholder unreplaced"
fi
grep -q 'ADMIN_USER_UUID' "$WORK/bootstrap-placeholder.txt" || fail "the placeholder refusal does not name the placeholder"

sed 's/<ADMIN_USER_UUID>/11111111-1111-4111-8111-111111111111/' supabase/bootstrap-admin.example.sql > "$WORK/bootstrap-first.sql"
sed 's/<ADMIN_USER_UUID>/22222222-2222-4222-8222-222222222222/' supabase/bootstrap-admin.example.sql > "$WORK/bootstrap-second.sql"
sed 's/<ADMIN_USER_UUID>/33333333-3333-4333-8333-333333333333/' supabase/bootstrap-admin.example.sql > "$WORK/bootstrap-unknown.sql"

if as_owner "$DB_SETUP" -f "$WORK/bootstrap-unknown.sql" > /dev/null 2>&1; then
  fail "the bootstrap script accepted a user that does not exist"
fi
as_owner "$DB_SETUP" -f "$WORK/bootstrap-first.sql" > /dev/null
as_owner "$DB_SETUP" -f "$WORK/bootstrap-first.sql" > /dev/null 2>&1 || fail "a repeated bootstrap run for the same user failed"
if as_owner "$DB_SETUP" -f "$WORK/bootstrap-second.sql" > /dev/null 2>&1; then
  fail "the bootstrap script granted a second user access to an existing study"
fi
state="$(super -d "$DB_SETUP" -At -c "
  select (select count(*) from public.studies where name = 'Daniel Test' and data_origin = 'synthetic')
      || '/' || (select count(*) from public.study_members where role = 'admin' and status = 'active'
                   and user_id = '11111111-1111-4111-8111-111111111111')
      || '/' || (select count(*) from public.study_members)
      || '/' || (select count(*) from public.stories)")"
[ "$state" = "1/1/1/2" ] || fail "unexpected state after the bootstrap: $state (expected 1/1/1/2)"
echo "   study, single administrator and story catalogue created; repeated and foreign runs handled"

# The tests must also pass on a database that already holds a study.
as_owner "$DB_SETUP" -At -F ' | ' -f supabase/tests/rls-tests.sql > "$WORK/results-after-bootstrap.txt"
grep -qv ' | PASS$' "$WORK/results-after-bootstrap.txt" && fail "database tests failed on a database with existing data"
echo "   $(grep '^0 | SUMMARY' "$WORK/results-after-bootstrap.txt") (with existing data)"

echo "== 7. Migration 0006 and its read-only preflight"
PREFLIGHT=supabase/preflight/0006_duplicate_pupil_recording_ids.sql
for db in "$DB_MIGRATIONS" "$DB_SETUP"; do
  rows="$(as_owner "$db" -At -f "$PREFLIGHT" | grep -c '|' || true)"
  [ "$rows" = "0" ] || fail "the preflight reports conflicts on $db"
done
for migration in 0001_initial_schema 0002_security_policies 0003_audit_and_indexes \
                 0004_transactional_writes 0005_recording_quality_flags; do
  as_owner "$DB_PREFLIGHT" -f "supabase/migrations/$migration.sql"
done
# Synthetic references: two active ones share an identifier (one in capitals),
# a third pair shares one with an archived reference only.
as_owner "$DB_PREFLIGHT" -f - <<'SQL'
insert into public.studies (id, name) values ('0a000000-0000-4000-8000-000000000001', 'preflight test');
insert into public.participants (id, study_id, role, participant_code, dyad_code, sex, language_exposure)
  values ('0a000000-0000-4000-8000-000000000002', '0a000000-0000-4000-8000-000000000001', 'child', 'P-001', 'D-001', 'unknown', '[]');
insert into public.sessions (id, study_id, participant_id, sequence_number, status)
  values ('0a000000-0000-4000-8000-000000000003', '0a000000-0000-4000-8000-000000000001', '0a000000-0000-4000-8000-000000000002', 1, 'completed');
insert into public.recordings (study_id, session_id, pupil_cloud_recording_id, availability, archived_at) values
  ('0a000000-0000-4000-8000-000000000001', '0a000000-0000-4000-8000-000000000003', 'preflight-dup', 'available', null),
  ('0a000000-0000-4000-8000-000000000001', '0a000000-0000-4000-8000-000000000003', 'PREFLIGHT-DUP', 'available', null),
  ('0a000000-0000-4000-8000-000000000001', '0a000000-0000-4000-8000-000000000003', 'preflight-archived', 'available', null),
  ('0a000000-0000-4000-8000-000000000001', '0a000000-0000-4000-8000-000000000003', 'preflight-archived', 'available', now());
SQL
before="$(super -d "$DB_PREFLIGHT" -At -c "select count(*) || '/' || sum(version) from public.recordings")"
as_owner "$DB_PREFLIGHT" -At -F '|' -f "$PREFLIGHT" > "$WORK/preflight.txt"
grep -q '^t|0a000000-0000-4000-8000-000000000001|preflight-dup|2|2|' "$WORK/preflight.txt" \
  || fail "the preflight did not report the blocking duplicate"
grep -q '^f|0a000000-0000-4000-8000-000000000001|preflight-archived|1|2|' "$WORK/preflight.txt" \
  || fail "the preflight did not report the archived duplicate for information"
[ "$(grep -c '|' "$WORK/preflight.txt")" = "2" ] || fail "the preflight reported unexpected rows"
if as_owner "$DB_PREFLIGHT" -f supabase/migrations/0006_unique_pupil_recording_ids.sql > /dev/null 2>&1; then
  fail "migration 0006 succeeded although duplicates exist"
fi
after="$(super -d "$DB_PREFLIGHT" -At -c "select count(*) || '/' || sum(version) from public.recordings")"
[ "$before" = "$after" ] || fail "the failed migration changed recording references ($before -> $after)"
index="$(super -d "$DB_PREFLIGHT" -At -c "select count(*) from pg_indexes where indexname = 'recordings_pupil_cloud_recording_unique'")"
[ "$index" = "0" ] || fail "the failed migration left the unique index behind"
echo "   preflight lists blocking and archived duplicates; 0006 fails on duplicates and changes nothing"

echo "== 8. Migration 0010 and its read-only preflight"
PREFLIGHT_0010=supabase/preflight/0010_page_turn_coding_versions.sql
for db in "$DB_MIGRATIONS" "$DB_SETUP"; do
  rows="$(as_owner "$db" -At -f "$PREFLIGHT_0010" | grep -c '|' || true)"
  [ "$rows" = "0" ] || fail "the 0010 preflight reports rows on $db"
done
for migration in 0001_initial_schema 0002_security_policies 0003_audit_and_indexes \
                 0004_transactional_writes 0005_recording_quality_flags \
                 0006_unique_pupil_recording_ids 0007_recording_start_and_classification \
                 0008_page_turn_coding 0009_recording_classification_review; do
  as_owner "$DB_PREFLIGHT_0010" -f "supabase/migrations/$migration.sql"
done
# Synthetic codings written directly as the owner: one of version 1 (kept) and
# one of another version without the values 0010 requires.
as_owner "$DB_PREFLIGHT_0010" -f - <<'SQL'
insert into public.studies (id, name) values ('0b000000-0000-4000-8000-000000000001', 'preflight 0010 test');
insert into auth.users (id, email) values ('0b000000-0000-4000-8000-000000000009', 'preflight-coder@example.invalid');
insert into public.study_members (id, study_id, user_id, role, researcher_code)
  values ('0b000000-0000-4000-8000-000000000008', '0b000000-0000-4000-8000-000000000001', '0b000000-0000-4000-8000-000000000009', 'researcher', 'RA-P1');
insert into public.participants (id, study_id, role, participant_code, dyad_code, sex, language_exposure)
  values ('0b000000-0000-4000-8000-000000000002', '0b000000-0000-4000-8000-000000000001', 'child', 'P-010', 'D-010', 'unknown', '[]');
insert into public.sessions (id, study_id, participant_id, sequence_number, status)
  values ('0b000000-0000-4000-8000-000000000003', '0b000000-0000-4000-8000-000000000001', '0b000000-0000-4000-8000-000000000002', 1, 'completed');
insert into public.page_turn_codings (id, study_id, condition_id, direction, coder_member_id, coding_version, coded_on)
  select v.id::uuid, c.study_id, c.id, 'left_to_right', '0b000000-0000-4000-8000-000000000008', v.coding_version, date '2026-01-05'
  from public.experimental_conditions as c,
       (values ('0b000000-0000-4000-8000-000000000004', '1'), ('0b000000-0000-4000-8000-000000000005', '1b')) as v (id, coding_version)
  where c.session_id = '0b000000-0000-4000-8000-000000000003' and c.condition_type = 'fictional_script';
SQL
before="$(super -d "$DB_PREFLIGHT_0010" -At -c "select count(*) || '/' || sum(version) from public.page_turn_codings")"
as_owner "$DB_PREFLIGHT_0010" -At -F '|' -f "$PREFLIGHT_0010" > "$WORK/preflight-0010.txt"
grep -q '^0b000000-0000-4000-8000-000000000001|0b000000-0000-4000-8000-000000000005|1b|f|1$' "$WORK/preflight-0010.txt" \
  || fail "the 0010 preflight did not report the coding of another version"
[ "$(grep -c '|' "$WORK/preflight-0010.txt")" = "1" ] || fail "the 0010 preflight reported unexpected rows"
if as_owner "$DB_PREFLIGHT_0010" -f supabase/migrations/0010_h3_observations_and_decisions.sql > /dev/null 2>&1; then
  fail "migration 0010 succeeded although a coding blocks it"
fi
after="$(super -d "$DB_PREFLIGHT_0010" -At -c "select count(*) || '/' || sum(version) from public.page_turn_codings")"
[ "$before" = "$after" ] || fail "the failed migration changed page-turn codings ($before -> $after)"
table="$(super -d "$DB_PREFLIGHT_0010" -At -c "select count(*) from pg_tables where tablename = 'h3_decisions'")"
[ "$table" = "0" ] || fail "the failed migration left the h3_decisions table behind"
echo "   preflight lists the blocking coding; 0010 fails on it and changes nothing"

super -d postgres -c "drop database $DB_MIGRATIONS" -c "drop database $DB_SETUP" -c "drop database $DB_PREFLIGHT" \
  -c "drop database $DB_PREFLIGHT_0010"
echo "All database checks passed."
