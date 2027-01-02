// Static checks of the database files. They run with the ordinary test suite and
// need no database. Behaviour is tested by supabase/tests/rls-tests.sql
// (scripts/test-database.sh runs it against a local PostgreSQL).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  buildSetupSql,
  listMigrations,
  MIGRATIONS_DIR,
  SETUP_FILE,
  stripTransaction,
} from './build-supabase-setup.mjs';

const supabaseDir = join(MIGRATIONS_DIR, '..');
const read = (...parts) => readFileSync(join(supabaseDir, ...parts), 'utf8');

const migrations = listMigrations().map((name) => ({ name, sql: read('migrations', name) }));
const setupSql = readFileSync(SETUP_FILE, 'utf8');
const bootstrapSql = read('bootstrap-admin.example.sql');
const testsSql = read('tests', 'rls-tests.sql');

/** SQL without comments, so that prose never satisfies or breaks a rule. */
const code = (sql) => sql.replace(/--.*$/gm, '');

const TABLES = [
  'profiles',
  'studies',
  'study_members',
  'participants',
  'sessions',
  'experimental_conditions',
  'recordings',
  'questionnaires',
  'tasks',
  'audit_log',
  'stories',
  'page_turn_codings',
  'h3_decisions',
  'stimulus_editions',
  'reference_images',
  'spread_segments',
  'analysis_runs',
  'analysis_source_files',
  'analysis_label_assignments',
  'analysis_reference_confirmations',
  'analysis_aoi_versions',
  'analysis_section_reviews',
  'analysis_session_choices',
  'analysis_exports',
  'aoi_sets',
  'analysis_coordinate_verifications',
  'analysis_section_review_history',
  'research_files',
  'research_file_recordings',
  'research_enrichments',
  'research_acquisitions',
  'scene_videos',
  'book_packages',
  'book_package_parts',
  'spread_decisions',
  'edition_structures',
  'integrity_decisions',
  'enrichment_batches',
  'enrichment_batch_items',
  'enrichment_reference_approvals',
];

const allCodeOf = (list) => list.map(({ sql }) => code(sql)).join('\n');

describe('supabase/setup.sql', () => {
  it('is the generated combination of the migrations', () => {
    expect(setupSql).toBe(buildSetupSql());
  });

  it('contains the twenty migrations in order, in a single transaction', () => {
    expect(migrations.map((migration) => migration.name)).toEqual([
      '0001_initial_schema.sql',
      '0002_security_policies.sql',
      '0003_audit_and_indexes.sql',
      '0004_transactional_writes.sql',
      '0005_recording_quality_flags.sql',
      '0006_unique_pupil_recording_ids.sql',
      '0007_recording_start_and_classification.sql',
      '0008_page_turn_coding.sql',
      '0009_recording_classification_review.sql',
      '0010_h3_observations_and_decisions.sql',
      '0011_stimulus_library_and_spread_timeline.sql',
      '0012_persistent_analysis_and_controlled_exports.sql',
      '0013_aoi_geometry.sql',
      '0014_local_aoi_measurement_source.sql',
      '0015_research_file_storage.sql',
      '0016_research_data_acquisition.sql',
      '0017_observation_exports.sql',
      '0018_scene_video_copies.sql',
      '0019_book_packages.sql',
      '0020_spread_decisions_and_operational_exports.sql',
      '0021_edition_structures_and_integrity_decisions.sql',
      '0022_enrichment_collection.sql',
    ]);
    const lines = code(setupSql).split('\n').map((line) => line.trim());
    expect(lines.filter((line) => line === 'begin;')).toHaveLength(1);
    expect(lines.filter((line) => line === 'commit;')).toHaveLength(1);
    expect(lines.filter(Boolean).at(-1)).toBe('commit;');

    const positions = migrations.map((migration) => setupSql.indexOf(`-- ## ${migration.name}`));
    expect(positions.every((position) => position > 0)).toBe(true);
    expect([...positions].sort((a, b) => a - b)).toEqual(positions);
  });

  it('rejects a migration without its own transaction', () => {
    expect(() => stripTransaction('create table x ();', 'x.sql')).toThrow(/begin/);
  });
});

describe('database security rules', () => {
  const allCode = code(setupSql);

  it('creates the requested tables, including the H3 decisions, the stimulus library, the analysis runs, the AOI sets and the research files', () => {
    const created = [...allCode.matchAll(/create table public\.(\w+)/g)].map((match) => match[1]);
    expect(created.sort()).toEqual([...TABLES].sort());
  });

  it('enables Row Level Security on every table, in the migration that creates it', () => {
    for (const { name, sql } of migrations) {
      const created = [...code(sql).matchAll(/create table public\.(\w+)/g)].map((match) => match[1]);
      for (const table of created) {
        expect(code(sql), `${table} in ${name}`).toContain(
          `alter table public.${table} enable row level security;`,
        );
      }
    }
  });

  it('gives every function an empty search_path, and keeps helpers in the private schema', () => {
    const functions = [
      ...allCode.matchAll(/create (?:or replace )?function (\S+?)\(([\s\S]*?)\bas \$\$/g),
    ];
    expect(functions.length).toBeGreaterThan(10);
    for (const [header, name] of functions) {
      expect(header, name).toContain("set search_path = ''");
      if (name === 'public.save_study_changes') continue;
      expect(name.startsWith('private.'), name).toBe(true);
    }
    const definers = functions.filter(([header]) => /security definer/.test(header));
    expect(definers.length).toBeGreaterThan(0);
  });

  it('exposes one write function only, running with the rights of the caller', () => {
    // 0004 creates the function; 0007 to 0016 redefine it (same name and signature).
    const exposed = [
      ...allCode.matchAll(/create (?:or replace )?function (public\.\w+)\(([\s\S]*?)\bas \$\$/g),
    ];
    expect(exposed.length).toBeGreaterThanOrEqual(2);
    expect(new Set(exposed.map(([, name]) => name))).toEqual(new Set(['public.save_study_changes']));
    for (const [header] of exposed) {
      expect(header).toContain('(p_study_id uuid, p_operations jsonb)');
      expect(header).toMatch(/security invoker/);
      expect(header).not.toMatch(/security definer/);
    }
    expect(allCode).toContain(
      'revoke all on function public.save_study_changes(uuid, jsonb) from public, anon, authenticated, service_role;',
    );
    expect(allCode).toContain(
      'grant execute on function public.save_study_changes(uuid, jsonb) to authenticated;',
    );
    // No dynamic SQL: every statement of every definition is static.
    for (const match of allCode.matchAll(/create (?:or replace )?function public\.save_study_changes/g)) {
      const body = allCode.slice(match.index);
      expect(body.slice(0, body.indexOf('$$;'))).not.toMatch(/\bexecute\b|format\(/i);
    }
    // Each migration that defines the function states its privileges again.
    for (const { name, sql } of migrations) {
      if (!/function public\.save_study_changes\(p_study_id/.test(code(sql))) continue;
      expect(code(sql), name).toContain(
        'revoke all on function public.save_study_changes(uuid, jsonb) from public, anon, authenticated, service_role;',
      );
      expect(code(sql), name).toContain(
        'grant execute on function public.save_study_changes(uuid, jsonb) to authenticated;',
      );
    }
  });

  it('writes policies for the authenticated role only, with USING and WITH CHECK', () => {
    const policies = [...allCode.matchAll(/create policy (\w+) on (?:public\.\w+|storage\.objects)\s+for (\w+) to ([\w, ]+?)\s+(using|with check)([\s\S]*?);/g)];
    expect(policies.length).toBeGreaterThanOrEqual(25);
    for (const [statement, name, command, roles] of policies) {
      expect(roles.trim(), name).toBe('authenticated');
      expect(['select', 'insert', 'update'], name).toContain(command);
      if (command === 'update') {
        expect(statement, name).toMatch(/using \(/);
        expect(statement, name).toMatch(/with check \(/);
      }
      if (command === 'insert') expect(statement, name).toMatch(/with check \(/);
      // A policy that is simply "true" would grant access to every signed-in user.
      expect(statement, name).not.toMatch(/(using|with check) \(\s*true\s*\)/);
    }
    expect(allCode.match(/create policy/g)).toHaveLength(policies.length);
  });

  it('grants nothing to anon or public, and no DELETE or TRUNCATE to anyone', () => {
    const grants = [...allCode.matchAll(/\bgrant\b[\s\S]*?;/g)].map((match) => match[0]);
    expect(grants.length).toBeGreaterThan(10);
    for (const grant of grants) {
      expect(grant).not.toMatch(/\bto\b[\s\S]*\b(anon|public)\b\s*;?/);
      expect(grant).not.toMatch(/\b(delete|truncate|all)\b/);
    }
  });

  it('gives clients no write privilege on the audit log', () => {
    const auditGrants = [...allCode.matchAll(/\bgrant\b[^;]*public\.audit_log[^;]*;/g)].map((match) => match[0]);
    expect(auditGrants).toEqual([
      'grant select on table public.audit_log to authenticated;',
      'grant select on table public.audit_log to service_role;',
    ]);
  });

  it('holds no column for names or contact details', () => {
    const columns = [...allCode.matchAll(/^\s{2}(\w+) (uuid|text|date|timestamptz|integer|smallint|numeric|jsonb|text\[\])/gm)].map(
      (match) => match[1],
    );
    expect(columns.length).toBeGreaterThan(80);
    const forbidden = /(^|_)(first_name|last_name|full_name|email|phone|address|birth|notes?|comment)(_|$)/;
    expect(columns.filter((column) => forbidden.test(column))).toEqual([]);
    expect(columns).not.toContain('name_he');
  });

  it('keeps no file name, path, URL, header or label text in the analysis tables (0012)', () => {
    const migration = migrations.find((entry) => entry.name.startsWith('0012_'));
    expect(migration).toBeDefined();
    const sql = code(migration?.sql ?? '');
    const columns = [...sql.matchAll(/^\s{2}(\w+) (uuid|text|bigint|boolean|timestamptz|integer|numeric|jsonb|text\[\]|integer\[\])/gm)].map(
      (match) => match[1],
    );
    expect(columns.length).toBeGreaterThan(60);
    const forbidden = /(^|_)(file_?name|path|url|uri|header|label_text|label_name|folder|note|notes|comment|title)(_|$)/;
    expect(columns.filter((column) => forbidden.test(column))).toEqual([]);
  });

  it('keeps research analysis exports off by default and out of reach of the API (0012)', () => {
    const migration = migrations.find((entry) => entry.name.startsWith('0012_'));
    const sql = code(migration?.sql ?? '');
    expect(sql).toContain('add column analysis_exports_enabled boolean not null default false;');
    expect(sql).toMatch(/new\.analysis_exports_enabled is distinct from old\.analysis_exports_enabled/);
    // Only the administrator insert policy creates an export record; there is no update.
    expect(sql).toMatch(/create policy analysis_exports_insert_admin on public\.analysis_exports\s+for insert to authenticated\s+with check \(study_id = any \(\(select private\.admin_study_ids\(\)\)::uuid\[\]\)\);/);
    expect(sql).not.toMatch(/policy analysis_exports_update/);
    expect(sql).toContain('grant select, insert on table public.analysis_exports to authenticated;');
    // No statement of any migration turns the switch on.
    expect(allCode).not.toMatch(/analysis_exports_enabled\s*=\s*true/);
  });

  it('keeps no image, file name, path, URL or free text in the AOI sets (0013)', () => {
    const migration = migrations.find((entry) => entry.name.startsWith('0013_'));
    expect(migration).toBeDefined();
    const sql = code(migration?.sql ?? '');
    const table = sql.slice(sql.indexOf('create table public.aoi_sets'), sql.indexOf('alter table public.aoi_sets'));
    const columns = [...table.matchAll(/^\s{2}(\w+) (uuid|text|integer|timestamptz|jsonb)/gm)].map((match) => match[1]);
    expect(columns).toContain('image_sha256');
    expect(columns).toContain('regions');
    const forbidden = /(^|_)(data|pixels?|blob|bytes|file_?name|path|url|uri|folder|note|notes|comment|title|label)(_|$)/;
    expect(columns.filter((column) => forbidden.test(column))).toEqual([]);
    // An approved version never changes; the status comes from the guard, not the request.
    expect(sql).toMatch(/an approved AOI set does not change/);
    expect(sql).toMatch(/create unique index aoi_sets_one_approved/);
    expect(sql).toMatch(/deferrable initially deferred/);
  });

  it('makes a new run state its measurement source, and keeps coordinates and rows out of the tables (0014)', () => {
    const migration = migrations.find((entry) => entry.name.startsWith('0014_'));
    expect(migration).toBeDefined();
    const sql = code(migration?.sql ?? '');
    expect(sql).toContain('alter table public.analysis_runs alter column measurement_source drop default;');
    expect(sql).toContain("private.protect_columns('id', 'study_id', 'code', 'measurement_source')");
    // The history is written by its trigger only.
    expect(sql).toContain('grant select on table public.analysis_section_review_history to authenticated;');
    expect(sql).not.toMatch(/policy analysis_section_review_history_(insert|update)/);
    const columns = [...sql.matchAll(/^\s{2}(?:add column )?(\w+) (uuid|text|text\[\]|integer|timestamptz|jsonb|numeric)/gm)].map(
      (match) => match[1],
    );
    expect(columns).toContain('aoi_geometry_sha256');
    const forbidden = /(^|_)(file_?name|path|url|uri|folder|note|notes|comment|title|label|x|y|coordinates)(_|$)/;
    expect(columns.filter((column) => forbidden.test(column))).toEqual([]);
  });
});

describe('research file storage (0015)', () => {
  const migration = migrations.find((entry) => entry.name.startsWith('0015_'));
  const sql = code(migration?.sql ?? '');

  it('creates private buckets only, and none for videos (0018 adds that one)', () => {
    const buckets = [...sql.matchAll(/^\s+\('(study-[a-z-]+)', '\1', (true|false), (\d+),/gm)];
    expect(buckets.map(([, name, isPublic]) => [name, isPublic])).toEqual([
      ['study-stimuli', 'false'],
      ['study-enrichments', 'false'],
      ['study-eye-tracking', 'false'],
    ]);
    expect(sql).toMatch(/on conflict \(id\) do update set\s+public = false,/);
    expect(sql).not.toMatch(/video\//);
    expect(allCodeOf(migrations)).not.toMatch(/\bpublic = true\b/);
  });

  it('lets an object be read and written once, never changed or deleted', () => {
    const policies = [...sql.matchAll(/create policy (\w+) on storage\.objects\s+for (\w+)/g)].map((match) => match[2]);
    expect(policies.sort()).toEqual(['insert', 'select']);
    // Nothing touches the records of Storage directly.
    expect(sql).not.toMatch(/(delete from|update|insert into) storage\.objects/);
  });

  it('keeps every storage switch off by default and out of reach of the API', () => {
    for (const name of ['stimulus', 'enrichment', 'eye_tracking']) {
      expect(sql).toContain(`add column ${name}_storage_enabled boolean not null default false`);
      expect(allCodeOf(migrations)).not.toMatch(new RegExp(`${name}_storage_enabled\\s*(=|:=)\\s*true`));
    }
    expect(sql).toContain('the storage switches of a study cannot be changed through the API');
  });

  it('builds an opaque path and keeps no file name or label in the registry', () => {
    expect(sql).toContain("check (object_path = study_id::text || '/' || id::text)");
    const columns = [...sql.matchAll(/^\s{2}(\w+) (uuid|text|text\[\]|bigint|integer|timestamptz)/gm)].map((match) => match[1]);
    expect(columns).toContain('sha256');
    const forbidden = /(^|_)(file_?name|url|uri|folder|note|notes|comment|title|label|code)(_|$)/;
    expect(columns.filter((column) => forbidden.test(column))).toEqual([]);
  });
});

describe('research data acquisition (0016)', () => {
  const sql = code(migrations.find((entry) => entry.name.startsWith('0016_'))?.sql ?? '');

  it('changes no bucket, Storage policy or storage switch', () => {
    expect(sql).not.toBe('');
    expect(sql).not.toMatch(/storage\.buckets|on storage\.objects|alter table public\.studies/);
  });

  it('keeps an append-only history without names, addresses or free text', () => {
    const table = sql.slice(sql.indexOf('create table public.research_acquisitions'), sql.indexOf('create function private.guard_research_acquisition'));
    const columns = [...table.matchAll(/^\s{2}(\w+) (uuid|text|bigint|integer|timestamptz)/gm)].map((match) => match[1]);
    expect(columns).toContain('archive_sha256');
    expect(columns.filter((column) => /(^|_)(name|url|uri|folder|note|comment|title|label|message)(_|$)/.test(column))).toEqual([]);
    expect(sql).toContain('grant select, insert on table public.research_acquisitions to authenticated;');
    expect(sql).not.toMatch(/create policy \w+ on public\.research_acquisitions\s+for (update|delete|all)/);
  });

  it('changes nothing in the save function except the acquisitions', () => {
    const save = (name) => {
      const text = code(migrations.find((entry) => entry.name.startsWith(name))?.sql ?? '');
      return text.slice(text.indexOf('function public.save_study_changes'), text.indexOf('comment on function public.save_study_changes')).split('\n');
    };
    const added = save('0016_').filter((line) => !save('0015_').includes(line));
    expect(save('0015_').filter((line) => !save('0016_').includes(line))).toEqual([]);
    expect(added.length).toBeGreaterThan(5);
    expect(added.filter((line) => /update public|delete from/.test(line))).toEqual([]);
  });
});

describe('observation exports (0017)', () => {
  const sql = code(migrations.find((entry) => entry.name.startsWith('0017_'))?.sql ?? '');

  it('changes the list of file names only', () => {
    const statements = sql.split(';').map((line) => line.trim()).filter(Boolean);
    expect(statements.map((line) => line.split(/\s+/).slice(0, 2).join(' '))).toEqual(['begin', 'alter table', 'alter table', 'comment on', 'commit']);
    expect(sql).not.toMatch(/\b(grant|revoke|policy|update|delete|insert|function)\b/);
  });
});

describe('scene video copies (0018)', () => {
  const sql = code(migrations.find((entry) => entry.name.startsWith('0018_'))?.sql ?? '');

  it('adds one private bucket for MP4 files and policies that only read and insert', () => {
    const buckets = [...sql.matchAll(/^\s+\('(study-[a-z-]+)', '\1', (true|false), (\d+), array\[([^\]]+)\]/gm)];
    expect(buckets.map((match) => match.slice(1))).toEqual([['study-recordings', 'false', '2000000000', "'video/mp4'"]]);
    const policies = [...sql.matchAll(/create policy (\w+) on storage\.objects\s+for (\w+)/g)].map((match) => match[2]);
    expect(policies.sort()).toEqual(['insert', 'select']);
    expect(sql).not.toMatch(/(delete from|update|insert into) storage\.objects/);
  });

  it('keeps the switch off by default and out of reach of the API', () => {
    expect(sql).toContain('add column video_storage_enabled boolean not null default false');
    expect(allCodeOf(migrations)).not.toMatch(/video_storage_enabled\s*(=|:=)\s*true/);
    const guard = sql.slice(sql.indexOf('function private.guard_study'), sql.indexOf('revoke all on function private.guard_study'));
    expect(guard.match(/\b(new|old)\.video_storage_enabled/g)).toHaveLength(2);
  });

  it('keeps no file name, address or label, and no viewer reads the registry', () => {
    const table = sql.slice(sql.indexOf('create table public.scene_videos'), sql.indexOf('comment on table public.scene_videos'));
    const columns = [...table.matchAll(/^\s{2}(\w+) (uuid|text|bigint|integer|timestamptz)/gm)].map((match) => match[1]);
    expect(columns).toContain('crc32');
    expect(columns.filter((column) => /(^|_)(name|url|uri|folder|note|comment|title|label|code)(_|$)/.test(column))).toEqual([]);
    expect(sql).toMatch(/scene_videos_select_reader on public\.scene_videos\s+for select to authenticated\s+using \(study_id = any \(\(select private\.research_reader_study_ids/);
    expect(sql).not.toMatch(/create policy \w+ on public\.scene_videos\s+for (delete|all)/);
  });

  it('only adds to the save function', () => {
    const save = (name) => {
      const text = code(migrations.find((entry) => entry.name.startsWith(name))?.sql ?? '');
      return text.slice(text.indexOf('function public.save_study_changes'), text.indexOf('comment on function public.save_study_changes')).split('\n');
    };
    expect(save('0016_').filter((line) => !save('0018_').includes(line))).toEqual([]);
    expect(save('0018_').filter((line) => !save('0016_').includes(line)).join('\n')).not.toMatch(/delete from/);
  });
});

describe('book packages (0019)', () => {
  const sql = code(migrations.find((entry) => entry.name.startsWith('0019_'))?.sql ?? '');

  it('adds one private bucket for parts and policies that only read and insert', () => {
    const buckets = [...sql.matchAll(/^\s+\('(study-[a-z-]+)', '\1', (true|false), (\d+), array\[([^\]]+)\]/gm)];
    expect(buckets.map((match) => match.slice(1))).toEqual([['study-book-packages', 'false', '20000000', "'application/octet-stream'"]]);
    const policies = [...sql.matchAll(/create policy (\w+) on storage\.objects\s+for (\w+)/g)].map((match) => match[2]);
    expect(policies.sort()).toEqual(['insert', 'select']);
    expect(sql).not.toMatch(/(delete from|update|insert into) storage\.objects/);
  });

  it('adds no switch and turns none on', () => {
    expect(sql).not.toMatch(/alter table public\.studies|update public\.studies/);
    expect(allCodeOf(migrations)).not.toMatch(/stimulus_storage_enabled\s*(=|:=)\s*true/);
  });

  it('keeps no file name, address or label, and no viewer reads the packages', () => {
    const tables = sql.slice(sql.indexOf('create table public.book_packages'), sql.indexOf('create function private.can_upload_book_part'));
    const columns = [...tables.matchAll(/^\s{2}(\w+) (uuid|text|bigint|integer|smallint|timestamptz)/gm)].map((match) => match[1]);
    expect(columns).toContain('archive_sha256');
    expect(columns.filter((column) => /(^|_)(name|url|uri|folder|note|comment|title|label)(_|$)/.test(column))).toEqual([]);
    expect([...sql.matchAll(/_select_reader on public\.\w+\s+for select to authenticated\s+using \(study_id = any \(\(select private\.research_reader_study_ids/g)]).toHaveLength(2);
    expect(sql).not.toMatch(/create policy \w+ on public\.\w+\s+for (delete|all)/);
  });

  it('only adds to the save function', () => {
    const save = (name) => {
      const text = code(migrations.find((entry) => entry.name.startsWith(name))?.sql ?? '');
      return text.slice(text.indexOf('function public.save_study_changes'), text.indexOf('comment on function public.save_study_changes')).split('\n');
    };
    expect(save('0018_').filter((line) => !save('0019_').includes(line))).toEqual([]);
    expect(save('0019_').filter((line) => !save('0018_').includes(line)).join('\n')).not.toMatch(/delete from/);
  });
});

describe('spread decisions (0020)', () => {
  const sql = code(migrations.find((entry) => entry.name.startsWith('0020_'))?.sql ?? '');

  it('is append-only and changes no switch, privilege or existing row', () => {
    expect(sql).toContain('grant select, insert on table public.spread_decisions to authenticated;');
    expect(sql).not.toMatch(/grant [^;]*(update|delete)[^;]*spread_decisions/);
    expect(sql).not.toMatch(/create policy \w+ on public\.spread_decisions\s+for (update|delete|all)/);
    expect(sql).not.toMatch(/(update|alter table) public\.studies/);
    expect(sql).not.toMatch(/update public\.spread_decisions/);
  });

  it('only adds to the save function', () => {
    const save = (name) => {
      const text = code(migrations.find((entry) => entry.name.startsWith(name))?.sql ?? '');
      return text.slice(text.indexOf('function public.save_study_changes'), text.indexOf('comment on function public.save_study_changes')).split('\n');
    };
    expect(save('0019_').filter((line) => !save('0020_').includes(line))).toEqual([]);
    expect(save('0020_').filter((line) => !save('0019_').includes(line)).join('\n')).not.toMatch(/delete from|update public/);
  });
});

describe('secrets and personal data', () => {
  const files = { setupSql, bootstrapSql, testsSql, shim: read('tests', 'local', 'supabase-shim.sql') };

  it('contains no keys, tokens, connection strings or passwords', () => {
    for (const [name, sql] of Object.entries(files)) {
      expect(sql, name).not.toMatch(/eyJ[A-Za-z0-9_-]{10,}/); // JWT
      expect(sql, name).not.toMatch(/sb_(secret|publishable)_/);
      expect(sql, name).not.toMatch(/postgres(ql)?:\/\//);
      expect(code(sql), name).not.toMatch(/\bpassword\b/i);
      expect(sql, name).not.toMatch(/\.supabase\.(co|com)\b/);
    }
  });

  it('uses only reserved example addresses', () => {
    for (const [name, sql] of Object.entries(files)) {
      const addresses = sql.match(/[\w.+-]*@[\w-]+(\.[\w-]+)+/g) ?? [];
      expect(addresses.filter((address) => !address.endsWith('@example.invalid')), name).toEqual([]);
    }
  });

  it('keeps the bootstrap script on an explicit placeholder', () => {
    expect(bootstrapSql).toContain("c_admin_user_id constant text := '<ADMIN_USER_UUID>';");
    // No real identifier may be committed in the example.
    expect(code(bootstrapSql)).not.toMatch(/'[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'/i);
    expect(code(bootstrapSql)).toMatch(/'Daniel Test'/);
    expect(code(bootstrapSql)).toMatch(/'synthetic'/);
  });

  it('leaves no fixture behind: the test file commits nothing', () => {
    const lines = code(testsSql).split('\n').map((line) => line.trim()).filter(Boolean);
    expect(lines).not.toContain('commit;');
    expect(lines.at(0)).toBe('begin;');
    expect(lines.at(-1)).toBe('rollback;');
    expect(code(testsSql)).toContain("raise exception using errcode = 'RL002'");
  });
});

describe('edition structures and integrity decisions (0021)', () => {
  const sql = code(migrations.find((entry) => entry.name.startsWith('0021_'))?.sql ?? '');

  it('is append-only and changes no switch, privilege or existing row', () => {
    for (const table of ['edition_structures', 'integrity_decisions']) {
      expect(sql).toContain(`grant select, insert on table public.${table} to authenticated;`);
      expect(sql).not.toMatch(new RegExp(`grant [^;]*(update|delete)[^;]*${table}`));
      expect(sql).not.toMatch(new RegExp(`create policy \\w+ on public\\.${table}\\s+for (update|delete|all)`));
      expect(sql).not.toMatch(new RegExp(`update public\\.${table}`));
    }
    const own = sql.slice(0, sql.indexOf('function public.save_study_changes'));
    expect(own).not.toMatch(/(update|alter table) public\.(studies|reference_images|aoi_sets|analysis_)/);
  });

  it('leaves the structure of an edition to administrators', () => {
    const policy = /create policy edition_structures_insert_admin[^;]*;/.exec(sql)?.[0] ?? '';
    expect(policy).toContain('private.admin_study_ids()');
  });

  it('only adds to the save function', () => {
    const save = (name) => {
      const text = code(migrations.find((entry) => entry.name.startsWith(name))?.sql ?? '');
      return text.slice(text.indexOf('function public.save_study_changes'), text.indexOf('comment on function public.save_study_changes')).split('\n');
    };
    expect(save('0020_').filter((line) => !save('0021_').includes(line))).toEqual([]);
    expect(save('0021_').filter((line) => !save('0020_').includes(line)).join('\n')).not.toMatch(/delete from|update public/);
  });
});

describe('enrichment collection (0022)', () => {
  const sql = code(migrations.find((entry) => entry.name.startsWith('0022_'))?.sql ?? '');

  it('deletes nothing, grants viewers nothing and changes no switch', () => {
    expect(sql).not.toMatch(/grant [^;]*delete[^;]*enrichment_/);
    expect(sql).not.toMatch(/for (delete|all)\b/);
    expect(sql).not.toMatch(/storage\.(objects|buckets)/);
    for (const table of ['enrichment_batches', 'enrichment_batch_items', 'enrichment_reference_approvals']) {
      const select = new RegExp(`create policy \\w+ on public\\.${table}\\s+for select[^;]*;`).exec(sql)?.[0] ?? '';
      expect(select).toContain('private.research_reader_study_ids()');
    }
    const own = sql.slice(0, sql.indexOf('function public.save_study_changes'));
    expect(own).not.toMatch(/(update|alter table) public\.(studies|recordings|research_|analysis_|reference_images)/);
  });

  it('keeps reference approvals append-only', () => {
    expect(sql).toContain('grant select, insert on table public.enrichment_reference_approvals to authenticated;');
    expect(sql).not.toMatch(/update public\.enrichment_reference_approvals/);
  });

  it('allows one open item per enrichment', () => {
    expect(sql).toMatch(/create unique index enrichment_batch_items_one_open[^;]*pupil_enrichment_id[^;]*'queued', 'running'/);
  });

  it('only adds to the save function', () => {
    const save = (name) => {
      const text = code(migrations.find((entry) => entry.name.startsWith(name))?.sql ?? '');
      return text.slice(text.indexOf('function public.save_study_changes'), text.indexOf('comment on function public.save_study_changes')).split('\n');
    };
    expect(save('0021_').filter((line) => !save('0022_').includes(line))).toEqual([]);
    expect(save('0022_').filter((line) => !save('0021_').includes(line)).join('\n')).not.toMatch(/delete from/);
  });
});
