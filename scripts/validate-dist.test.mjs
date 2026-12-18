// @vitest-environment node
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  MAX_FILE_BYTES,
  normalizeBase,
  resolveExpectedBase,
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
