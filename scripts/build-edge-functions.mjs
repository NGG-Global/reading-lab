// Builds single-file versions of the Edge Functions for deployment from the
// Supabase Dashboard editor, which needs no local computer or CLI.
//
//   node scripts/build-edge-functions.mjs          writes supabase/dashboard/<name>.ts
//   node scripts/build-edge-functions.mjs --check  fails when a file is out of date
//
// The source of truth stays supabase/functions/<name>/index.ts and the modules it
// imports from supabase/functions/_shared/. The generator follows the relative
// imports from the entry file, places each module once, dependencies first, and
// removes the import statements. It accepts relative `.ts` imports only: a remote
// or package import makes it fail, so the bundle never loads code from elsewhere.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
export const FUNCTIONS_DIR = join(root, 'supabase', 'functions');
export const BUNDLE_DIR = join(root, 'supabase', 'dashboard');

/** The functions that get a dashboard bundle. */
export const EDGE_FUNCTIONS = [
  'pupil-connection-test',
  'pupil-discover-recordings',
  'pupil-sync-recordings',
  'pupil-data-diagnostics',
  'pupil-recording-assets',
  'pupil-import-research-data',
  'pupil-enrichment-import',
  'pupil-copy-scene-video',
  'pupil-view-recording',
];

const IMPORT_STATEMENT = /^import\s+(?:type\s+)?\{[^}]*\}\s+from\s+'([^']+)';[ \t]*\r?\n/gm;
const ANY_IMPORT = /^\s*import\b|^\s*export\s+(?:\*|\{[^}]*\})\s+from\b|\bimport\s*\(/m;

const HEADER = `// =============================================================================
// Reading Lab – Supabase Edge Function "{{NAME}}" as a single file
// =============================================================================
// GENERATED FILE – do not edit. Sources:
//   {{FILES}}
// Regenerate with: npm run build:edge-functions
//
// For deployment from the Supabase Dashboard: Edge Functions → Deploy a new
// function → Via Editor, name "{{NAME}}", replace the editor content with this
// whole file, and keep JWT verification enabled.
// It contains no keys, tokens, project URLs or identifiers: every setting is an
// Edge Function secret. Instructions (Hebrew): docs/pupil-edge-functions-setup.md
// =============================================================================
`;

function toPosix(path) {
  return path.split('\\').join('/');
}

/** Relative imports of one module, resolved to absolute paths. */
export function listImports(source, file) {
  const imports = [];
  for (const match of source.matchAll(IMPORT_STATEMENT)) {
    const specifier = match[1];
    if (!specifier.startsWith('./') && !specifier.startsWith('../')) {
      throw new Error(`${toPosix(relative(root, file))}: only relative imports are allowed`);
    }
    if (!specifier.endsWith('.ts')) {
      throw new Error(`${toPosix(relative(root, file))}: imports must name a .ts file`);
    }
    const target = resolve(dirname(file), specifier);
    if (!target.startsWith(FUNCTIONS_DIR)) {
      throw new Error(`${toPosix(relative(root, file))}: import outside supabase/functions`);
    }
    imports.push(target);
  }
  return imports;
}

/** Removes the import statements and fails on any import form it does not handle. */
export function stripImports(source, file) {
  const stripped = source.replace(IMPORT_STATEMENT, '');
  if (ANY_IMPORT.test(stripped)) {
    throw new Error(`${toPosix(relative(root, file))}: unsupported import or re-export`);
  }
  return stripped.trim();
}

/** Modules in dependency order: every module after the modules it imports. */
export function orderModules(entry) {
  const ordered = [];
  const state = new Map();
  const visit = (file) => {
    if (state.get(file) === 'done') return;
    if (state.get(file) === 'visiting') {
      throw new Error(`import cycle at ${toPosix(relative(root, file))}`);
    }
    state.set(file, 'visiting');
    for (const dependency of listImports(readFileSync(file, 'utf8'), file)) visit(dependency);
    state.set(file, 'done');
    ordered.push(file);
  };
  visit(entry);
  return ordered;
}

export function buildBundle(name) {
  const entry = join(FUNCTIONS_DIR, name, 'index.ts');
  const files = orderModules(entry);
  const parts = files.map((file) => {
    const path = toPosix(relative(root, file));
    const body = stripImports(readFileSync(file, 'utf8').replace(/\r\n/g, '\n'), file);
    return `// ---- ${path} ${'-'.repeat(Math.max(4, 72 - path.length))}\n\n${body}\n`;
  });
  const header = HEADER.replaceAll('{{NAME}}', name).replace(
    '{{FILES}}',
    files.map((file) => toPosix(relative(root, file))).join('\n//   '),
  );
  return `${header}\n${parts.join('\n')}`;
}

export function bundlePath(name) {
  return join(BUNDLE_DIR, `${name}.ts`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const check = process.argv.includes('--check');
  let outdated = false;
  for (const name of EDGE_FUNCTIONS) {
    const expected = buildBundle(name);
    const target = bundlePath(name);
    const shown = toPosix(relative(root, target));
    if (check) {
      const current = existsSync(target) ? readFileSync(target, 'utf8') : '';
      if (current !== expected) {
        console.error(`${shown} is out of date. Run: npm run build:edge-functions`);
        outdated = true;
      } else {
        console.log(`${shown} is up to date.`);
      }
    } else {
      mkdirSync(BUNDLE_DIR, { recursive: true });
      writeFileSync(target, expected);
      console.log(`Wrote ${shown}.`);
    }
  }
  if (outdated) process.exit(1);
}
