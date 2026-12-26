// @vitest-environment node
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  MAX_FILE_BYTES,
  normalizeBase,
  resolveExpectedBase,
  resolveExpectedSupabaseOrigin,
  validateDist,
} from './validate-dist.mjs';

const BASE = '/reading-lab/';

const INDEX_HTML = `<!doctype html>
<html lang="he" dir="rtl">
  <head>
    <meta http-equiv="Content-Security-Policy" content="default-src 'self'">
    <link rel="icon" href="/reading-lab/favicon.svg" />
    <script type="module" src="/reading-lab/assets/index.js"></script>
    <link rel="stylesheet" href="/reading-lab/assets/index.css">
  </head>
  <body><div id="root"></div></body>
</html>`;

/** @type {string} */
let dist;

/** @param {string} path @param {string | Buffer} content */
function write(path, content) {
  const target = join(dist, path);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, content);
}

function problems() {
  return validateDist(dist, { base: BASE }).problems;
}

/** Synthetic, non-functional values in the shape of Supabase credentials. */
const FAKE_ORIGIN = 'https://abcdefghijklmnopqrst.supabase.co';
const FAKE_PUBLISHABLE_KEY = `sb_publishable_${'x'.repeat(31)}`;

/** @param {Record<string, unknown>} payload */
function fakeJwt(payload) {
  const encode = (/** @type {unknown} */ value) =>
    Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode(payload)}.${'s'.repeat(43)}`;
}

/** @param {string} policy */
function indexWithPolicy(policy) {
  return INDEX_HTML.replace(`content="default-src 'self'"`, `content="${policy}"`);
}

beforeEach(() => {
  dist = mkdtempSync(join(tmpdir(), 'reading-lab-dist-'));
  write('index.html', INDEX_HTML);
  write('404.html', '<!doctype html><title>404</title>');
  write('favicon.svg', '<svg xmlns="http://www.w3.org/2000/svg"></svg>');
  write('assets/index.js', 'console.log("app")');
  write('assets/index.css', 'body{margin:0}');
  write('assets/font.woff2', Buffer.from([0, 1, 2, 3]));
});

afterEach(() => {
  rmSync(dist, { recursive: true, force: true });
});

describe('validateDist', () => {
  it('accepts a clean build and lists every published file', () => {
    const result = validateDist(dist, { base: BASE });
    expect(result.problems).toEqual([]);
    expect(result.files.map((file) => file.path)).toEqual([
      '404.html',
      'assets/font.woff2',
      'assets/index.css',
      'assets/index.js',
      'favicon.svg',
      'index.html',
    ]);
    expect(result.totalBytes).toBeGreaterThan(0);
  });

  it('reports a missing build directory', () => {
    expect(validateDist(join(dist, 'missing'), { base: BASE }).problems).toEqual([
      expect.stringContaining('Build directory not found'),
    ]);
  });

  it.each([
    ['participants.csv', 'data file'],
    ['assets/export.xlsx', 'data file'],
    ['data/sessions.json', 'data file'],
    ['recordings/gaze.raw', 'data file'],
    ['recordings/scene.mp4', 'may contain recordings of participants'],
    ['assets/photo.jpg', 'may contain recordings of participants'],
    ['backup.zip', 'archive'],
    ['consent-form.pdf', 'document'],
    ['assets/index.js.map', 'source map'],
    ['server.pem', 'credential or configuration file'],
    ['assets/unknown.xyz', 'not on the allow-list'],
    ['LICENSE', 'not on the allow-list'],
  ])('rejects %s', (path, reason) => {
    write(path, 'content');
    expect(problems()).toEqual([expect.stringMatching(new RegExp(`^${path}: .*${reason}`))]);
  });

  it('matches file extensions case-insensitively', () => {
    write('Participants.CSV', 'id');
    expect(problems()).toEqual([expect.stringContaining('Participants.CSV: data file')]);
  });

  it('rejects hidden files such as .env', () => {
    write('.env', 'TOKEN=value');
    expect(problems()).toEqual(expect.arrayContaining([expect.stringContaining('.env: hidden file')]));
  });

  it('rejects symbolic links', () => {
    symlinkSync(join(dist, 'index.html'), join(dist, 'link.html'));
    expect(problems()).toEqual([expect.stringContaining('link.html: not a regular file')]);
  });

  it('rejects files above the size limit', () => {
    write('assets/huge.js', Buffer.alloc(MAX_FILE_BYTES + 1, 0x20));
    expect(problems()).toEqual([expect.stringContaining('assets/huge.js')]);
  });

  it.each([
    ['source-map reference', '//# sourceMappingURL=index.js.map'],
    ['private key', '-----BEGIN RSA PRIVATE KEY-----'],
    ['GitHub token', `const t = "ghp_${'a'.repeat(36)}"`],
    ['AWS access key', 'AKIAABCDEFGHIJKLMNOP'],
    ['Google API key', `AIza${'b'.repeat(35)}`],
    ['Slack token', 'xoxb-1234567890-abcdef'],
    ['JSON Web Token', `eyJ${'a'.repeat(12)}.eyJ${'b'.repeat(12)}.${'c'.repeat(12)}`],
    ['bearer credential', `Authorization: Bearer ${'d'.repeat(24)}`],
    ['reference to the Pupil Labs cloud service', 'fetch("https://api.cloud.pupil-labs.com/v2")'],
    ['e-mail address', 'contact: "parent@example.org"'],
  ])('rejects a %s in published code', (name, content) => {
    write('assets/index.js', content);
    expect(problems()).toEqual([`assets/index.js: contains a ${name}`]);
  });

  it.each([
    ['Supabase secret key', `const key = "sb_secret_${'k'.repeat(32)}"`],
    ['Supabase personal access token', `const token = "sbp_${'0a'.repeat(20)}"`],
    [
      'database connection string with a password',
      'const db = "postgresql://postgres:hunter2@localhost:5432/postgres"',
    ],
  ])('rejects a %s in published code', (name, content) => {
    write('assets/index.js', content);
    expect(problems()).toEqual([`assets/index.js: contains a ${name}`]);
  });

  it('permits the Pupil Cloud web address as the target of a link only', () => {
    write('assets/index.js', 'x("a",{href:"https://cloud.pupil-labs.com/",target:"_blank"});y({href:`https://cloud.pupil-labs.com/`})');
    expect(problems()).toEqual([]);
    for (const content of [
      'fetch("https://cloud.pupil-labs.com/")',
      'const base="https://cloud.pupil-labs.com/"',
      'x({href:"https://cloud.pupil-labs.com/workspaces/1"})',
      'x({href:"https://api.cloud.pupil-labs.com/"})',
      'x({href:`https://cloud.pupil-labs.com/${id}`})',
      'x({href:"https://cloud.pupil-labs.com/"});fetch("https://api.cloud.pupil-labs.com/v2")',
    ]) {
      write('assets/index.js', content);
      expect(problems()).toEqual(['assets/index.js: contains a reference to the Pupil Labs cloud service']);
    }
  });

  it('names a legacy Supabase service_role key', () => {
    write('assets/index.js', `const key = "${fakeJwt({ iss: 'supabase', role: 'service_role' })}"`);
    expect(problems()).toEqual([
      'assets/index.js: contains a JSON Web Token',
      'assets/index.js: contains a Supabase service_role key',
    ]);
  });

  it('rejects a legacy anon key as well, since only publishable keys are accepted', () => {
    write('assets/index.js', `const key = "${fakeJwt({ iss: 'supabase', role: 'anon' })}"`);
    expect(problems()).toEqual(['assets/index.js: contains a JSON Web Token']);
  });

  it('accepts the publishable key and the key-format checks inside the client library', () => {
    write(
      'assets/index.js',
      `const k = "${FAKE_PUBLISHABLE_KEY}"; const n = (x) => x.startsWith("sb_publishable_") || x.startsWith("sb_secret_");`,
    );
    expect(problems()).toEqual([]);
  });

  it('never prints the matched secret itself', () => {
    const token = `ghp_${'z'.repeat(36)}`;
    write('assets/index.js', token);
    expect(problems().join('\n')).not.toContain(token);
  });

  it('requires index.html', () => {
    rmSync(join(dist, 'index.html'));
    expect(problems()).toEqual(['index.html is missing']);
  });

  it('requires a Content-Security-Policy in index.html', () => {
    write('index.html', INDEX_HTML.replace(/<meta http-equiv[^>]*>/, ''));
    expect(problems()).toEqual(['index.html: Content-Security-Policy is missing']);
  });

  it('accepts a policy that allows the configured Supabase origin for connections only', () => {
    write('index.html', indexWithPolicy(`default-src 'self'; script-src 'self'; connect-src 'self' ${FAKE_ORIGIN}`));
    expect(validateDist(dist, { base: BASE, supabaseOrigin: FAKE_ORIGIN }).problems).toEqual([]);
  });

  it('requires the configured Supabase origin in connect-src', () => {
    expect(validateDist(dist, { base: BASE, supabaseOrigin: FAKE_ORIGIN }).problems).toEqual([
      `index.html: Content-Security-Policy does not allow the configured Supabase origin ${FAKE_ORIGIN}`,
    ]);
  });

  it('rejects connections to an origin other than the configured one', () => {
    write('index.html', indexWithPolicy(`default-src 'self'; connect-src 'self' ${FAKE_ORIGIN} https://other.example`));
    expect(validateDist(dist, { base: BASE, supabaseOrigin: FAKE_ORIGIN }).problems).toEqual([
      'index.html: Content-Security-Policy allows connections to an unexpected source: https://other.example',
    ]);
  });

  it('reads a policy whose quotes are written as character references, as Vite does', () => {
    const escaped = (policy) => policy.replaceAll("'", '&#39;');
    write('index.html', indexWithPolicy(escaped(`default-src 'self'; script-src 'self'; connect-src 'self' ${FAKE_ORIGIN}`)));
    expect(validateDist(dist, { base: BASE, supabaseOrigin: FAKE_ORIGIN }).problems).toEqual([]);

    write('index.html', indexWithPolicy(escaped("default-src 'self'; script-src 'self' 'unsafe-eval'")));
    expect(problems()).toEqual(expect.arrayContaining([expect.stringContaining("'unsafe-eval'")]));
  });

  it('rejects a Supabase origin in a demo-only build', () => {
    write('index.html', indexWithPolicy(`default-src 'self'; connect-src 'self' ${FAKE_ORIGIN}`));
    expect(problems()).toEqual([
      `index.html: Content-Security-Policy allows connections to an unexpected source: ${FAKE_ORIGIN}`,
    ]);
  });

  it("accepts local media through media-src 'self' blob: (Phase 10B.1)", () => {
    write('index.html', indexWithPolicy("default-src 'self'; script-src 'self'; media-src 'self' blob:"));
    expect(problems()).toEqual([]);
  });

  it('accepts media from the private video bucket of the configured project only (Phase 18F)', () => {
    const path = '/storage/v1/object/sign/study-recordings/';
    const check = (source, supabaseOrigin = FAKE_ORIGIN) => {
      write('index.html', indexWithPolicy(`default-src 'self'; script-src 'self'; ${supabaseOrigin ? `connect-src 'self' ${FAKE_ORIGIN}; ` : ''}media-src 'self' blob: ${source}`));
      return validateDist(dist, { base: BASE, supabaseOrigin }).problems;
    };
    expect(check(`${FAKE_ORIGIN}${path}`)).toEqual([]);
    for (const source of [FAKE_ORIGIN, `${FAKE_ORIGIN}/storage/v1/object/sign/study-eye-tracking/`, `${FAKE_ORIGIN}/storage/v1/object/public/study-recordings/`, `https://other.example${path}`]) {
      expect(check(source)).toEqual([`index.html: Content-Security-Policy allows media from an unexpected source: ${source}`]);
    }
    expect(check(`${FAKE_ORIGIN}${path}`, null)).toHaveLength(1);
  });

  it.each([
    ["default-src 'self'; script-src 'self'; media-src 'self' blob: https://media.example", 'media from an unexpected source: https://media.example'],
    ["default-src 'self'; script-src 'self'; media-src 'self' data:", 'media from an unexpected source: data:'],
    ["default-src 'self'; script-src 'self'; connect-src 'self' blob:", 'connect-src allows blob:'],
    ["default-src 'self'; script-src 'self'; img-src 'self' blob:", 'img-src allows blob:'],
    ["default-src 'self' blob:; script-src 'self'", 'default-src allows blob:'],
  ])('rejects the media or blob: policy "%s"', (policy, problem) => {
    write('index.html', indexWithPolicy(policy));
    expect(problems()).toEqual(expect.arrayContaining([expect.stringContaining(problem)]));
  });

  it.each([
    ["default-src 'self'; connect-src 'self' https://*.supabase.co", 'connect-src contains a wildcard'],
    ["default-src 'self'; script-src 'self' 'unsafe-eval'", "script-src allows 'unsafe-eval'"],
    ["default-src 'self'; script-src 'self' 'unsafe-inline'", "must allow scripts from 'self' only"],
  ])('rejects the weakened policy "%s"', (policy, problem) => {
    write('index.html', indexWithPolicy(policy));
    expect(problems()).toEqual(expect.arrayContaining([expect.stringContaining(problem)]));
  });

  it('rejects assets that are not under the expected base path', () => {
    write('index.html', INDEX_HTML.replaceAll('/reading-lab/', '/'));
    expect(problems()).toHaveLength(3);
    expect(problems()[0]).toContain('is not under the expected base path "/reading-lab/"');
  });

  it('rejects references to files that were not built', () => {
    rmSync(join(dist, 'assets/index.css'));
    expect(problems()).toEqual(['index.html: referenced file does not exist: assets/index.css']);
  });

  it.each(['https://cdn.example.com/lib.js', '//cdn.example.com/lib.js', 'data:text/javascript,1'])(
    'rejects the external reference %s',
    (url) => {
      write('index.html', INDEX_HTML.replace('/reading-lab/assets/index.js', url));
      expect(problems()).toEqual([`index.html: external reference is not allowed: ${url}`]);
    },
  );
});

describe('base path resolution', () => {
  it('normalises base paths to a leading and trailing slash', () => {
    expect(normalizeBase('/reading-lab')).toBe('/reading-lab/');
    expect(normalizeBase('reading-lab/')).toBe('/reading-lab/');
    expect(normalizeBase('')).toBe('/');
    expect(normalizeBase('/')).toBe('/');
  });

  it('prefers the path reported by the deployment workflow', () => {
    expect(resolveExpectedBase({ PAGES_BASE_PATH: '/other-name' }, process.cwd())).toBe(
      '/other-name/',
    );
    expect(resolveExpectedBase({ PAGES_BASE_PATH: '' }, process.cwd())).toBe('/');
  });

  it('falls back to the homepage declared in package.json', () => {
    expect(resolveExpectedBase({}, process.cwd())).toBe('/reading-lab/');
  });
});

describe('Supabase origin resolution', () => {
  it('permits no external origin when VITE_SUPABASE_URL is unset or empty', () => {
    expect(resolveExpectedSupabaseOrigin({})).toEqual({ origin: null });
    expect(resolveExpectedSupabaseOrigin({ VITE_SUPABASE_URL: '  ' })).toEqual({ origin: null });
  });

  it('reduces the configured URL to its origin', () => {
    expect(resolveExpectedSupabaseOrigin({ VITE_SUPABASE_URL: `${FAKE_ORIGIN}/` })).toEqual({
      origin: FAKE_ORIGIN,
    });
  });

  it('reports an invalid URL', () => {
    expect(resolveExpectedSupabaseOrigin({ VITE_SUPABASE_URL: 'not a url' })).toEqual({
      error: 'VITE_SUPABASE_URL is not a valid URL',
    });
  });
});
