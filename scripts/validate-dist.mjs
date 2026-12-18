#!/usr/bin/env node
/**
 * Validates the production build before it is published to GitHub Pages.
 *
 * The check is an allow-list: only file types the application is known to need
 * may be published. Anything else – data files, media, archives, documents,
 * source maps, configuration – fails the build. It also scans the published
 * text files for credentials, source-map references, contact details and
 * references to the eye-tracking cloud service, and confirms that every asset
 * referenced by index.html exists under the expected base path.
 *
 * Usage: node scripts/validate-dist.mjs [dist-directory]
 * The expected base path comes from PAGES_BASE_PATH, or else from the
 * `homepage` field in package.json.
 */
import { existsSync, lstatSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { extname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

/** File types the application needs. Extend deliberately, never to "make the build pass". */
export const ALLOWED_EXTENSIONS = new Set(['.html', '.js', '.css', '.svg', '.woff', '.woff2']);

export const MAX_FILE_BYTES = 2 * 1024 * 1024;
export const MAX_TOTAL_BYTES = 10 * 1024 * 1024;

const TEXT_EXTENSIONS = new Set(['.html', '.js', '.css', '.svg']);

/** Explanations for file types that most likely indicate research material or secrets. */
const FORBIDDEN_CATEGORIES = [
  {
    reason: 'data file – research data must never be published',
    extensions: [
      '.csv', '.tsv', '.xlsx', '.xls', '.ods', '.json', '.jsonl', '.ndjson', '.xml', '.yaml', '.yml',
      '.parquet', '.feather', '.sav', '.por', '.dta', '.rds', '.rdata', '.mat', '.npy', '.npz',
      '.pkl', '.h5', '.hdf5', '.sqlite', '.db', '.raw', '.time', '.pldata', '.bin',
    ],
  },
  {
    reason: 'audio, video or image file – may contain recordings of participants',
    extensions: [
      '.mp4', '.mov', '.avi', '.mkv', '.webm', '.mjpeg', '.mp3', '.wav', '.m4a', '.ogg',
      '.jpg', '.jpeg', '.png', '.gif', '.webp', '.heic', '.bmp', '.tif', '.tiff',
    ],
  },
  { reason: 'archive – contents cannot be inspected', extensions: ['.zip', '.tar', '.gz', '.tgz', '.7z', '.rar'] },
  { reason: 'document', extensions: ['.pdf', '.doc', '.docx', '.ppt', '.pptx', '.rtf', '.txt', '.md'] },
  { reason: 'source map – exposes the original source code', extensions: ['.map'] },
  { reason: 'credential or configuration file', extensions: ['.env', '.pem', '.key', '.p12', '.pfx', '.crt', '.cer'] },
];

const FORBIDDEN_REASONS = new Map(
  FORBIDDEN_CATEGORIES.flatMap(({ reason, extensions }) => extensions.map((extension) => [extension, reason])),
);

/** Patterns that must not appear in any published text file. */
const CONTENT_RULES = [
  { name: 'source-map reference', pattern: /sourceMappingURL=/ },
  { name: 'private key', pattern: /-----BEGIN [A-Z ]*PRIVATE KEY-----/ },
  { name: 'GitHub token', pattern: /\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{50,})/ },
  { name: 'AWS access key', pattern: /\bAKIA[0-9A-Z]{16}\b/ },
  { name: 'Google API key', pattern: /\bAIza[0-9A-Za-z_-]{35}\b/ },
  { name: 'Slack token', pattern: /\bxox[abprs]-[A-Za-z0-9-]{10,}/ },
  { name: 'JSON Web Token', pattern: /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/ },
  { name: 'bearer credential', pattern: /Bearer\s+[A-Za-z0-9._~+/-]{20,}/ },
  { name: 'reference to the Pupil Labs cloud service', pattern: /pupil-labs\.com/i },
  { name: 'e-mail address', pattern: /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}\b/ },
];

/** @param {string} directory @returns {string[]} absolute paths of every file below `directory` */
function listFiles(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isSymbolicLink()) return [path];
    return entry.isDirectory() ? listFiles(path) : [path];
  });
}

/** @param {string} base */
export function normalizeBase(base) {
  const trimmed = base.replace(/^\/+|\/+$/g, '');
  return trimmed ? `/${trimmed}/` : '/';
}

/**
 * @param {string} html
 * @returns {string[]} every src / href value in the document
 */
function extractReferences(html) {
  return Array.from(html.matchAll(/\s(?:src|href)\s*=\s*["']([^"']*)["']/gi), (match) => match[1] ?? '');
}

/**
 * @param {string} distDirectory
 * @param {{ base?: string }} [options]
 * @returns {{ files: { path: string, bytes: number }[], totalBytes: number, problems: string[] }}
 */
export function validateDist(distDirectory, options = {}) {
  const root = resolve(distDirectory);
  const base = normalizeBase(options.base ?? '/');
  /** @type {string[]} */
  const problems = [];

  if (!existsSync(root) || !statSync(root).isDirectory()) {
    return { files: [], totalBytes: 0, problems: [`Build directory not found: ${distDirectory}`] };
  }

  const files = listFiles(root)
    .map((absolute) => ({
      absolute,
      path: relative(root, absolute).split(sep).join('/'),
      // lstat reports a symbolic link as a link, so links are rejected rather than followed.
      stats: lstatSync(absolute, { throwIfNoEntry: false }),
    }))
    .sort((a, b) => a.path.localeCompare(b.path));

  let totalBytes = 0;

  for (const file of files) {
    const bytes = file.stats?.size ?? 0;
    totalBytes += bytes;
    const extension = extname(file.path).toLowerCase();

    if (!file.stats?.isFile()) {
      problems.push(`${file.path}: not a regular file (symbolic links are not allowed)`);
      continue;
    }
    if (file.path.split('/').some((segment) => segment.startsWith('.'))) {
      problems.push(`${file.path}: hidden file or directory`);
    }
    if (!ALLOWED_EXTENSIONS.has(extension)) {
      const reason = FORBIDDEN_REASONS.get(extension) ?? 'file type is not on the allow-list';
      problems.push(`${file.path}: ${reason}`);
      continue;
    }
    if (bytes > MAX_FILE_BYTES) {
      problems.push(`${file.path}: ${bytes} bytes exceeds the per-file limit of ${MAX_FILE_BYTES}`);
    }
    if (TEXT_EXTENSIONS.has(extension)) {
      const content = readFileSync(file.absolute, 'utf-8');
      for (const rule of CONTENT_RULES) {
        if (rule.pattern.test(content)) {
          // The matched text is deliberately not printed: it may be the secret itself.
          problems.push(`${file.path}: contains a ${rule.name}`);
        }
      }
    }
  }

  if (totalBytes > MAX_TOTAL_BYTES) {
    problems.push(`Total size ${totalBytes} bytes exceeds the limit of ${MAX_TOTAL_BYTES}`);
  }

  const publishedPaths = new Set(files.map((file) => file.path));
  if (!publishedPaths.has('index.html')) {
    problems.push('index.html is missing');
  } else {
    const html = readFileSync(join(root, 'index.html'), 'utf-8');
    if (!/http-equiv=["']Content-Security-Policy["']/i.test(html)) {
      problems.push('index.html: Content-Security-Policy is missing');
    }
    const references = extractReferences(html);
    if (references.length === 0) {
      problems.push('index.html: no script or stylesheet references found');
    }
    for (const reference of references) {
      if (/^(?:[a-z][a-z0-9+.-]*:)?\/\//i.test(reference) || /^[a-z][a-z0-9+.-]*:/i.test(reference)) {
        problems.push(`index.html: external reference is not allowed: ${reference}`);
      } else if (!reference.startsWith(base)) {
        problems.push(`index.html: "${reference}" is not under the expected base path "${base}"`);
      } else {
        const target = reference.slice(base.length).split(/[?#]/)[0] ?? '';
        if (target !== '' && !publishedPaths.has(target)) {
          problems.push(`index.html: referenced file does not exist: ${target}`);
        }
      }
    }
  }

  return {
    files: files.map((file) => ({ path: file.path, bytes: file.stats?.size ?? 0 })),
    totalBytes,
    problems,
  };
}

/** @param {NodeJS.ProcessEnv} env @param {string} projectRoot */
export function resolveExpectedBase(env, projectRoot) {
  if (env.PAGES_BASE_PATH !== undefined) return normalizeBase(env.PAGES_BASE_PATH);
  const packageJson = JSON.parse(readFileSync(join(projectRoot, 'package.json'), 'utf-8'));
  return normalizeBase(new URL(packageJson.homepage).pathname);
}

function main() {
  const projectRoot = resolve(fileURLToPath(new URL('..', import.meta.url)));
  const distDirectory = process.argv[2] ?? join(projectRoot, 'dist');
  const base = resolveExpectedBase(process.env, projectRoot);
  const { files, totalBytes, problems } = validateDist(distDirectory, { base });

  console.log(`Validating ${files.length} files for publication (base path: ${base})`);
  for (const file of files) {
    console.log(`  ${String(file.bytes).padStart(9)}  ${file.path}`);
  }
  console.log(`  ${String(totalBytes).padStart(9)}  total`);

  if (problems.length > 0) {
    console.error(`\nBuild validation failed with ${problems.length} problem(s):`);
    for (const problem of problems) {
      console.error(`  - ${problem}`);
    }
    console.error('\nNothing was published. See README.md, "Troubleshooting".');
    process.exitCode = 1;
    return;
  }
  console.log('\nBuild validation passed: only allow-listed files, no secrets, no source maps.');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
