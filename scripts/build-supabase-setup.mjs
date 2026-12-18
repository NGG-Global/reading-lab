// Builds supabase/setup.sql from the migrations, so the two can never drift apart.
//
//   node scripts/build-supabase-setup.mjs          writes supabase/setup.sql
//   node scripts/build-supabase-setup.mjs --check  fails when the file is out of date
//
// Each migration is its own transaction (begin; ... commit;). The combined file
// runs all of them in ONE transaction: either the whole schema is installed, or
// nothing is.
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
export const MIGRATIONS_DIR = join(root, 'supabase', 'migrations');
export const SETUP_FILE = join(root, 'supabase', 'setup.sql');

const HEADER = `-- =============================================================================
-- Reading Lab – complete database setup for a NEW Supabase project
-- =============================================================================
-- GENERATED FILE – do not edit. Source: supabase/migrations/*.sql
-- Regenerate with: npm run build:supabase-setup
--
-- How to use: paste this whole file into the Supabase SQL Editor of a fresh
-- project and run it once. It installs, in order:
--   {{FILES}}
--
-- Run EITHER this file OR the individual migrations – never both.
-- The file is one transaction: if any statement fails, nothing is installed.
-- It contains no data, no users, no passwords and no keys.
--
-- Afterwards: supabase/bootstrap-admin.example.sql, then supabase/tests/rls-tests.sql.
-- Instructions (Hebrew): docs/supabase-setup.md
-- =============================================================================
`;

export function listMigrations() {
  return readdirSync(MIGRATIONS_DIR)
    .filter((name) => /^\d{4}_[a-z0-9_]+\.sql$/.test(name))
    .sort();
}

/** Removes the transaction wrapper of a single migration. */
export function stripTransaction(sql, name) {
  const lines = sql.replace(/\r\n/g, '\n').split('\n');
  const begins = lines.filter((line) => line.trim() === 'begin;').length;
  const commits = lines.filter((line) => line.trim() === 'commit;').length;
  if (begins !== 1 || commits !== 1) {
    throw new Error(`${name}: expected exactly one "begin;" and one "commit;" line`);
  }
  return lines
    .filter((line) => line.trim() !== 'begin;' && line.trim() !== 'commit;')
    .join('\n')
    .trim();
}

export function buildSetupSql() {
  const names = listMigrations();
  if (names.length === 0) throw new Error('no migrations found');
  const parts = names.map((name) => {
    const body = stripTransaction(readFileSync(join(MIGRATIONS_DIR, name), 'utf8'), name);
    const rule = '-- ' + '#'.repeat(76);
    return `${rule}\n-- ## ${name}\n${rule}\n\n${body}\n`;
  });
  const header = HEADER.replace('{{FILES}}', names.join('\n--   '));
  return `${header}\nbegin;\n\n${parts.join('\n')}\ncommit;\n`;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const expected = buildSetupSql();
  if (process.argv.includes('--check')) {
    const current = existsSync(SETUP_FILE) ? readFileSync(SETUP_FILE, 'utf8') : '';
    if (current !== expected) {
      console.error('supabase/setup.sql is out of date. Run: npm run build:supabase-setup');
      process.exit(1);
    }
    console.log('supabase/setup.sql is up to date.');
  } else {
    writeFileSync(SETUP_FILE, expected);
    console.log(`Wrote supabase/setup.sql from ${listMigrations().length} migrations.`);
  }
}
