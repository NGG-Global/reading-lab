import { describe, expect, it } from 'vitest';
import { buildContentSecurityPolicy } from '../utils/contentSecurityPolicy';
import { SUPABASE_CONFIG_PROBLEM_LABELS } from '../utils/labels';
import {
  parseSupabaseConfig,
  SUPABASE_CONFIG_PROBLEM_DESCRIPTIONS,
  SUPABASE_KEY_VARIABLE,
  SUPABASE_URL_VARIABLE,
} from '../utils/supabaseConfig';

// ערכים בדויים בלבד. המפתחות נבנים מחלקים כדי שלא ייראו כמפתחות אמיתיים בקוד.
const URL_VALUE = 'https://abcdefghijklmnopqrst.supabase.co';
const PUBLISHABLE = `sb_publishable_${'x'.repeat(31)}`;
const SECRET = `sb_${'secret'}_${'y'.repeat(31)}`;
const LEGACY_JWT = `eyJ${'a'.repeat(20)}.${'b'.repeat(40)}.${'c'.repeat(43)}`;

function env(url: string | undefined, key: string | undefined) {
  return { [SUPABASE_URL_VARIABLE]: url, [SUPABASE_KEY_VARIABLE]: key };
}

describe('parseSupabaseConfig', () => {
  it('treats two missing or empty variables as a demo-only build', () => {
    expect(parseSupabaseConfig({})).toEqual({ status: 'not_configured' });
    expect(parseSupabaseConfig(env('', '  '))).toEqual({ status: 'not_configured' });
  });

  it('accepts an https project URL and a publishable key', () => {
    expect(parseSupabaseConfig(env(`${URL_VALUE}/`, ` ${PUBLISHABLE} `))).toEqual({
      status: 'configured',
      config: { url: URL_VALUE, origin: URL_VALUE, publishableKey: PUBLISHABLE },
    });
  });

  it('reports a configuration with only one of the two variables as invalid', () => {
    expect(parseSupabaseConfig(env(URL_VALUE, undefined))).toEqual({
      status: 'invalid',
      problems: ['key_missing'],
    });
    expect(parseSupabaseConfig(env(undefined, PUBLISHABLE))).toEqual({
      status: 'invalid',
      problems: ['url_missing'],
    });
  });

  it('refuses secret keys and legacy JWT keys, which may be privileged', () => {
    expect(parseSupabaseConfig(env(URL_VALUE, SECRET))).toEqual({
      status: 'invalid',
      problems: ['key_secret'],
    });
    expect(parseSupabaseConfig(env(URL_VALUE, LEGACY_JWT))).toEqual({
      status: 'invalid',
      problems: ['key_legacy_jwt'],
    });
    expect(parseSupabaseConfig(env(URL_VALUE, 'not-a-key'))).toEqual({
      status: 'invalid',
      problems: ['key_not_publishable'],
    });
  });

  it.each([
    ['not a url', 'url_invalid'],
    ['ftp://example.test', 'url_invalid'],
    ['http://abcdefghijklmnopqrst.supabase.co', 'url_insecure'],
    ['https://user:pass@abcdefghijklmnopqrst.supabase.co', 'url_has_credentials'],
    ['https://abcdefghijklmnopqrst.supabase.co/rest/v1', 'url_has_path'],
    ['https://abcdefghijklmnopqrst.supabase.co/?x=1', 'url_has_path'],
  ])('rejects the project URL %s', (url, problem) => {
    expect(parseSupabaseConfig(env(url, PUBLISHABLE))).toEqual({
      status: 'invalid',
      problems: [problem],
    });
  });

  it('allows plain http only for a local development server', () => {
    const result = parseSupabaseConfig(env('http://127.0.0.1:54321', PUBLISHABLE));
    expect(result).toMatchObject({ status: 'configured', config: { origin: 'http://127.0.0.1:54321' } });
  });

  it('describes every problem in English (build) and Hebrew (screen) without echoing values', () => {
    const result = parseSupabaseConfig(env(`${URL_VALUE}/rest/v1`, SECRET));
    expect(result).toEqual({ status: 'invalid', problems: ['url_has_path', 'key_secret'] });
    if (result.status !== 'invalid') return;
    const messages = result.problems.flatMap((problem) => [
      SUPABASE_CONFIG_PROBLEM_DESCRIPTIONS[problem],
      SUPABASE_CONFIG_PROBLEM_LABELS[problem],
    ]);
    for (const message of messages) {
      expect(message).not.toContain(SECRET);
      expect(message).not.toContain('abcdefghijklmnopqrst');
    }
  });
});

describe('buildContentSecurityPolicy', () => {
  it('restricts every request to the site itself when no project is configured', () => {
    const policy = buildContentSecurityPolicy(null);
    expect(policy).toContain("connect-src 'self';");
    expect(policy).toContain("default-src 'self'");
    expect(policy).toContain("script-src 'self';");
    expect(policy).toContain("form-action 'none'");
    expect(policy).not.toContain('supabase');
  });

  it('allows local media (blob:) in media-src only, without widening connect-src', () => {
    for (const [origin, media] of [
      [null, "media-src 'self' blob:"],
      // שלב 18F: כתובות זמניות של מאגר הווידאו הפרטי בלבד, ולא המקור כולו.
      [URL_VALUE, `media-src 'self' blob: ${URL_VALUE}/storage/v1/object/sign/study-recordings/`],
    ] as const) {
      const directives = buildContentSecurityPolicy(origin).split('; ');
      expect(directives.filter((directive) => directive.includes('blob:'))).toEqual([media]);
    }
  });

  it('adds the origin of the configured project to connect-src only', () => {
    const policy = buildContentSecurityPolicy(URL_VALUE);
    const directives = policy.split('; ');
    expect(directives).toContain(`connect-src 'self' ${URL_VALUE}`);
    expect(directives.filter((directive) => directive.split(' ').includes(URL_VALUE))).toHaveLength(1);
    expect(policy).not.toContain('*');
  });

  it('refuses an origin that could inject further directives', () => {
    expect(() => buildContentSecurityPolicy(`${URL_VALUE}; script-src *`)).toThrow();
    expect(() => buildContentSecurityPolicy(`${URL_VALUE}/path`)).toThrow();
  });
});
