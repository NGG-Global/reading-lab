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
 * Supabase: the publishable key (sb_publishable_…) is meant for browsers and may
 * be published. Privileged credentials – secret keys (sb_secret_…), legacy
 * service_role keys, personal access tokens and database connection strings –
 * fail the build. The Content-Security-Policy may allow network requests to the
 * site itself and to the configured Supabase project origin only.
 *
 * Usage: node scripts/validate-dist.mjs [dist-directory]
 * The expected base path comes from PAGES_BASE_PATH, or else from the
 * `homepage` field in package.json. The permitted Supabase origin comes from
 * VITE_SUPABASE_URL (unset or empty: no external origin is permitted).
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

/**
 * The one permitted mention of Pupil Cloud: the fixed address of its web application as the
 * target of a link the user clicks ("צפייה ב-Pupil Cloud"). Any other use of the address – a
 * request, the API host, a path or an identifier after it – still fails the build.
 */
const PUPIL_CLOUD_LINK = /\bhref:(["'`])https:\/\/cloud\.pupil-labs\.com\/\1/g;

/** Patterns that must not appear in any published text file. */
const CONTENT_RULES = [
  { name: 'source-map reference', pattern: /sourceMappingURL=/ },
  { name: 'private key', pattern: /-----BEGIN [A-Z ]*PRIVATE KEY-----/ },
  { name: 'GitHub token', pattern: /\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{50,})/ },
  { name: 'AWS access key', pattern: /\bAKIA[0-9A-Z]{16}\b/ },
  { name: 'Google API key', pattern: /\bAIza[0-9A-Za-z_-]{35}\b/ },
  { name: 'Slack token', pattern: /\bxox[abprs]-[A-Za-z0-9-]{10,}/ },
  { name: 'JSON Web Token', pattern: /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/ },
  // Supabase: privileged credentials. The literal prefix alone (as in a format check
  // inside the client library) is not a key; at least eight key characters must follow.
  { name: 'Supabase secret key', pattern: /\bsb_secret_[A-Za-z0-9_-]{8,}/ },
  { name: 'Supabase personal access token', pattern: /\bsbp_[A-Za-z0-9]{20,}/ },
  {
    name: 'database connection string with a password',
    pattern: /\bpostgres(?:ql)?:\/\/[^\s:@/"'`]+:[^\s@/"'`]+@/i,
  },
  { name: 'bearer credential', pattern: /Bearer\s+[A-Za-z0-9._~+/-]{20,}/ },
  { name: 'reference to the Pupil Labs cloud service', pattern: /pupil-labs\.com/i },
  { name: 'e-mail address', pattern: /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}\b/ },
];

const JWT_TOKEN = /\beyJ[A-Za-z0-9_-]{10,}\.(eyJ[A-Za-z0-9_-]{10,})\.[A-Za-z0-9_-]{10,}/g;

/**
 * Finds legacy Supabase keys whose payload claims the `service_role` role. Such a key
 * bypasses Row Level Security. (Every JWT is rejected anyway; this names the worst case.)
 * @param {string} content
 */
function containsServiceRoleJwt(content) {
  for (const match of content.matchAll(JWT_TOKEN)) {
    try {
      const payload = JSON.parse(Buffer.from(match[1] ?? '', 'base64url').toString('utf-8'));
      if (payload && typeof payload === 'object' && payload.role === 'service_role') return true;
    } catch {
      // Not a decodable token payload: covered by the generic JWT rule.
    }
  }
  return false;
}

/**
 * Decodes the character references an HTML attribute may contain. Vite writes the
 * policy's quotes as `&#39;`; the browser reads them as `'`, and so must the check.
 * @param {string} value
 * @returns {string}
 */
function decodeHtmlEntities(value) {
  const named = { amp: '&', apos: "'", quot: '"', lt: '<', gt: '>' };
  return value.replace(/&(?:#(\d+)|#x([0-9a-f]+)|([a-z]+));/gi, (match, decimal, hex, name) => {
    if (decimal) return String.fromCodePoint(Number(decimal));
    if (hex) return String.fromCodePoint(Number.parseInt(hex, 16));
    const key = String(name).toLowerCase();
    return Object.hasOwn(named, key) ? named[/** @type {keyof typeof named} */ (key)] : match;
  });
}

/**
 * @param {string} html
 * @returns {Map<string, string[]> | null} directives of the Content-Security-Policy meta tag
 */
export function readContentSecurityPolicy(html) {
  const tag = /<meta\b[^>]*http-equiv\s*=\s*["']Content-Security-Policy["'][^>]*>/i.exec(html)?.[0];
  if (!tag) return null;
  const content = /\scontent\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(tag);
  const policy = decodeHtmlEntities(content?.[1] ?? content?.[2] ?? '');
  /** @type {Map<string, string[]>} */
  const directives = new Map();
  for (const part of policy.split(';')) {
    const [name, ...sources] = part.trim().split(/\s+/);
    if (name) directives.set(name.toLowerCase(), sources);
  }
  return directives;
}

/** The one address below the Supabase origin that media may come from (Phase 18F). */
const SCENE_VIDEO_MEDIA_PATH = '/storage/v1/object/sign/study-recordings/';

/**
 * Checks the restrictions of the policy that protect research data: scripts from the
 * site only, no wildcard, no eval, network requests to the site and the configured
 * Supabase origin only, and media from the site or a local `blob:` URL only (the
 * scene video a reviewer opens from the device, Phase 10B.1), or, in a configured
 * build, from the temporary addresses of the private video bucket of the same project
 * (Phase 18F). `blob:` is refused in every other directive.
 * @param {Map<string, string[]>} directives
 * @param {string | null} supabaseOrigin
 * @returns {string[]}
 */
export function checkContentSecurityPolicy(directives, supabaseOrigin) {
  /** @type {string[]} */
  const problems = [];
  const fallback = directives.get('default-src') ?? [];
  const scriptSources = directives.get('script-src') ?? fallback;
  const connectSources = directives.get('connect-src') ?? fallback;
  const mediaSources = directives.get('media-src') ?? fallback;

  for (const [name, sources] of directives) {
    if (name !== 'media-src' && sources.some((source) => source.toLowerCase() === 'blob:')) {
      problems.push(`index.html: Content-Security-Policy ${name} allows blob: (permitted in media-src only)`);
    }
    if (sources.some((source) => source.includes('*'))) {
      problems.push(`index.html: Content-Security-Policy ${name} contains a wildcard`);
    }
    if (sources.includes("'unsafe-eval'")) {
      problems.push(`index.html: Content-Security-Policy ${name} allows 'unsafe-eval'`);
    }
  }
  if (scriptSources.length !== 1 || scriptSources[0] !== "'self'") {
    problems.push("index.html: Content-Security-Policy must allow scripts from 'self' only");
  }
  const permitted = new Set(["'self'", ...(supabaseOrigin ? [supabaseOrigin] : [])]);
  for (const source of connectSources) {
    if (!permitted.has(source)) {
      problems.push(`index.html: Content-Security-Policy allows connections to an unexpected source: ${source}`);
    }
  }
  for (const source of mediaSources) {
    if (source !== "'self'" && source !== 'blob:' && (!supabaseOrigin || source !== `${supabaseOrigin}${SCENE_VIDEO_MEDIA_PATH}`)) {
      problems.push(`index.html: Content-Security-Policy allows media from an unexpected source: ${source}`);
    }
  }
  if (supabaseOrigin && !connectSources.includes(supabaseOrigin)) {
    problems.push(
      `index.html: Content-Security-Policy does not allow the configured Supabase origin ${supabaseOrigin}`,
    );
  }
  return problems;
}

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
 * @param {{ base?: string, supabaseOrigin?: string | null }} [options]
 * @returns {{ files: { path: string, bytes: number }[], totalBytes: number, problems: string[] }}
 */
export function validateDist(distDirectory, options = {}) {
  const root = resolve(distDirectory);
  const base = normalizeBase(options.base ?? '/');
  const supabaseOrigin = options.supabaseOrigin ?? null;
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
      const withoutLink = content.replace(PUPIL_CLOUD_LINK, '');
      for (const rule of CONTENT_RULES) {
        if (rule.pattern.test(withoutLink)) {
          // The matched text is deliberately not printed: it may be the secret itself.
          problems.push(`${file.path}: contains a ${rule.name}`);
        }
      }
      if (containsServiceRoleJwt(content)) {
        problems.push(`${file.path}: contains a Supabase service_role key`);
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
    const policy = readContentSecurityPolicy(html);
    if (!policy) {
      problems.push('index.html: Content-Security-Policy is missing');
    } else {
      problems.push(...checkContentSecurityPolicy(policy, supabaseOrigin));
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

/**
 * The Supabase origin the build is expected to permit, from VITE_SUPABASE_URL.
 * @param {NodeJS.ProcessEnv} env
 * @returns {{ origin: string | null } | { error: string }}
 */
export function resolveExpectedSupabaseOrigin(env) {
  const value = (env.VITE_SUPABASE_URL ?? '').trim();
  if (value === '') return { origin: null };
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') {
      return { error: 'VITE_SUPABASE_URL is not an http(s) URL' };
    }
    return { origin: url.origin };
  } catch {
    return { error: 'VITE_SUPABASE_URL is not a valid URL' };
  }
}

function main() {
  const projectRoot = resolve(fileURLToPath(new URL('..', import.meta.url)));
  const distDirectory = process.argv[2] ?? join(projectRoot, 'dist');
  const base = resolveExpectedBase(process.env, projectRoot);
  const expectedOrigin = resolveExpectedSupabaseOrigin(process.env);
  const supabaseOrigin = 'origin' in expectedOrigin ? expectedOrigin.origin : null;
  const result = validateDist(distDirectory, { base, supabaseOrigin });
  const { files, totalBytes } = result;
  const problems = 'error' in expectedOrigin ? [expectedOrigin.error, ...result.problems] : result.problems;

  console.log(
    `Validating ${files.length} files for publication (base path: ${base}; ` +
      `Supabase origin: ${supabaseOrigin ?? 'none, demo-only build'})`,
  );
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
  console.log(
    '\nBuild validation passed: only allow-listed files, no secrets or privileged keys, ' +
      'no source maps, restricted Content-Security-Policy.',
  );
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
