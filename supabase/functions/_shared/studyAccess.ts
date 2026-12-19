// Checks, with the caller's own session, that the caller is an active administrator
// of the requested study. Every request carries the caller's JWT and the project's
// publishable key, so Row Level Security applies exactly as in the browser. No
// service-role or secret key is used: the database decides, not the client.

import { fetchJson, type FetchLike } from './boundedFetch.ts';
import type { EnvReader } from './pupilSettings.ts';
import { isJsonObject, isUuid, sameUuid } from './validation.ts';

export interface SupabaseAccessSettings {
  /** Project origin, e.g. https://<project-ref>.supabase.co (provided by the platform). */
  url: string;
  publishableKey: string;
}

/** Roles of an active study membership (study_members.role). */
export type StudyRole = 'admin' | 'researcher' | 'viewer';

/** Classification of a study (studies.data_origin); only `study` may hold real data. */
export type StudyDataOrigin = 'synthetic' | 'imported' | 'study';

export type MembershipFailure =
  | 'not_authenticated'
  | 'not_member'
  | 'not_admin'
  | 'not_writer'
  | 'study_archived'
  | 'membership_check_unavailable';

export type MembershipOutcome =
  | { ok: true; role: StudyRole; dataOrigin: StudyDataOrigin }
  | { ok: false; reason: MembershipFailure };

const HEADER_SAFE = /^[\x21-\x7e]{1,4096}$/;
const JWT_PATTERN = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;
const MAX_JWT_LENGTH = 8192;

function usablePublishableKey(value: unknown): value is string {
  // A secret key must never be used here, even if it was stored by mistake.
  return typeof value === 'string' && HEADER_SAFE.test(value) && !value.startsWith('sb_secret_');
}

/**
 * The project URL and publishable key that the platform provides to every Edge
 * Function: `SUPABASE_PUBLISHABLE_KEYS` (JSON, key `default`), or the single-key
 * fallbacks `SUPABASE_PUBLISHABLE_KEY` and the legacy `SUPABASE_ANON_KEY`.
 */
export function readSupabaseAccessSettings(env: EnvReader): SupabaseAccessSettings | null {
  const rawUrl = env('SUPABASE_URL');
  if (!rawUrl) return null;
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return null;
  }
  if (
    (url.protocol !== 'https:' && url.protocol !== 'http:') ||
    url.username !== '' ||
    url.password !== '' ||
    url.search !== '' ||
    url.hash !== '' ||
    url.pathname !== '/'
  ) {
    return null;
  }

  let publishableKey: string | null = null;
  const keys = env('SUPABASE_PUBLISHABLE_KEYS');
  if (keys) {
    try {
      const parsed: unknown = JSON.parse(keys);
      if (isJsonObject(parsed) && usablePublishableKey(parsed.default)) {
        publishableKey = parsed.default;
      }
    } catch {
      publishableKey = null;
    }
  }
  if (publishableKey === null) {
    for (const name of ['SUPABASE_PUBLISHABLE_KEY', 'SUPABASE_ANON_KEY']) {
      const value = env(name);
      if (usablePublishableKey(value)) {
        publishableKey = value;
        break;
      }
    }
  }
  return publishableKey === null ? null : { url: url.origin, publishableKey };
}

/** The caller's access token from `Authorization: Bearer <jwt>`, or `null`. */
export function readBearerToken(header: string | null): string | null {
  if (header === null) return null;
  const match = /^Bearer ([^\s]+)$/i.exec(header.trim());
  const token = match?.[1];
  if (!token || token.length > MAX_JWT_LENGTH || !JWT_PATTERN.test(token)) return null;
  return token;
}

interface StudyAccessRequest {
  settings: SupabaseAccessSettings;
  accessToken: string;
  /** A validated UUID. */
  studyId: string;
  fetchFn: FetchLike;
  timeoutMs: number;
}

const STUDY_ROLES: readonly StudyRole[] = ['admin', 'researcher', 'viewer'];
const DATA_ORIGINS: readonly StudyDataOrigin[] = ['synthetic', 'imported', 'study'];

/**
 * 1. `GET /auth/v1/user` – the session is valid and belongs to a signed-in,
 *    non-anonymous user. Only the user id is read.
 * 2. `study_members` – the caller's own membership in the requested study is active
 *    and its role is one of `allowedRoles`.
 * 3. `studies` – the study is readable and not archived; its data classification is
 *    returned for the caller to decide on.
 */
export async function verifyStudyMembership(
  { settings, accessToken, studyId, fetchFn, timeoutMs }: StudyAccessRequest,
  allowedRoles: readonly StudyRole[],
  refusal: 'not_admin' | 'not_writer',
): Promise<MembershipOutcome> {
  const headers = {
    apikey: settings.publishableKey,
    authorization: `Bearer ${accessToken}`,
    accept: 'application/json',
  };
  const unavailable: MembershipOutcome = { ok: false, reason: 'membership_check_unavailable' };
  const notAuthenticated: MembershipOutcome = { ok: false, reason: 'not_authenticated' };
  const notMember: MembershipOutcome = { ok: false, reason: 'not_member' };

  const user = await fetchJson(fetchFn, `${settings.url}/auth/v1/user`, headers, timeoutMs);
  if (user.kind === 'http_error' && (user.status === 401 || user.status === 403)) {
    return notAuthenticated;
  }
  if (user.kind !== 'ok' || !isJsonObject(user.body) || !isUuid(user.body.id)) return unavailable;
  if (user.body.is_anonymous === true) return notAuthenticated;
  const userId = user.body.id;

  const members = await fetchJson(
    fetchFn,
    `${settings.url}/rest/v1/study_members?select=role,status&study_id=eq.${studyId}&user_id=eq.${userId}`,
    headers,
    timeoutMs,
  );
  if (members.kind === 'http_error' && members.status === 401) return notAuthenticated;
  if (members.kind !== 'ok' || !Array.isArray(members.body)) return unavailable;
  if (members.body.length === 0) return notMember;
  const [membership] = members.body as unknown[];
  if (members.body.length > 1 || !isJsonObject(membership)) return unavailable;
  if (membership.status !== 'active') return notMember;
  const role = STUDY_ROLES.find((candidate) => candidate === membership.role);
  if (role === undefined) return unavailable;
  if (!allowedRoles.includes(role)) return { ok: false, reason: refusal };

  const studies = await fetchJson(
    fetchFn,
    `${settings.url}/rest/v1/studies?select=id,archived_at,data_origin&id=eq.${studyId}`,
    headers,
    timeoutMs,
  );
  if (studies.kind === 'http_error' && studies.status === 401) return notAuthenticated;
  if (studies.kind !== 'ok' || !Array.isArray(studies.body)) return unavailable;
  if (studies.body.length === 0) return notMember;
  const [study] = studies.body as unknown[];
  if (studies.body.length > 1 || !isJsonObject(study) || !isUuid(study.id)) return unavailable;
  if (!sameUuid(study.id, studyId)) return unavailable;
  if (study.archived_at !== null) return { ok: false, reason: 'study_archived' };
  const dataOrigin = DATA_ORIGINS.find((candidate) => candidate === study.data_origin);
  if (dataOrigin === undefined) return unavailable;
  return { ok: true, role, dataOrigin };
}

/** The connection test: active administrators only. */
export function verifyStudyAdmin(request: StudyAccessRequest): Promise<MembershipOutcome> {
  return verifyStudyMembership(request, ['admin'], 'not_admin');
}

/** Discovery and synchronisation: members who may change the study's data. */
export function verifyStudyWriter(request: StudyAccessRequest): Promise<MembershipOutcome> {
  return verifyStudyMembership(request, ['admin', 'researcher'], 'not_writer');
}
