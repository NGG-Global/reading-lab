// Recording synchronisation (Phase 10A): saves references to recordings of the
// authorized Pupil Cloud project in the study, after explicit approval in the
// application. The browser sends only WHICH recordings go WHERE; every value taken
// from Pupil Cloud (identifier, start time, duration, availability, participant
// code) is read again here, on the server, from the verified project.
//
// Rules
//   * Only a study classified as `study` (real research data) receives real
//     recordings. A synthetic study is refused: nothing is read from the database
//     beyond the membership, and nothing is written.
//   * New participants and new sessions are created only as requested, and only as
//     the recordings show them: the code of a new participant is the wearer name of
//     its recordings, the date of a new session is the local date (Asia/Jerusalem)
//     of its recordings. Nothing is invented: sex, age, questionnaire data and the
//     condition stay unknown.
//   * Recordings are linked without a condition (awaiting book classification).
//   * Idempotent: a recording that is already referenced is skipped; repeating a
//     request creates nothing twice. A participant code or a session date that
//     already exists is reused, exactly as the application would match it.
//   * One call of public.save_study_changes with the caller's JWT: Row Level
//     Security and the write rules of the database apply; all or nothing.

import { fetchJson, type FetchLike } from './boundedFetch.ts';
import { postJson } from './databaseWrite.ts';
import { jsonResponse, preflightResponse, readSmallJsonBody } from './http.ts';
import {
  openIntegrationScope,
  type ScopeFailureReason,
  type ScopeFailureState,
} from './integrationScope.ts';
import type { EnvReader } from './pupilSettings.ts';
import {
  createReaderContext,
  readRecordingsBounded,
  type ProjectRecording,
  type RecordingIssue,
} from './recordingReader.ts';
import type { SupabaseAccessSettings } from './studyAccess.ts';
import { readBearerToken } from './studyAccess.ts';
import { isJsonObject, isUuid } from './validation.ts';

export const MAX_SYNC_RECORDINGS = 25;
export const MAX_SYNC_PARTICIPANTS = 25;
export const MAX_SYNC_SESSIONS = 25;
export const MAX_SYNC_REQUEST_BYTES = 16_384;
export const SYNC_CONCURRENCY = 4;
export const SYNC_READ_BUDGET_MS = 40_000;
export const SYNC_SUPABASE_TIMEOUT_MS = 5_000;
export const SYNC_PUPIL_TIMEOUT_MS = 8_000;
export const SYNC_SAVE_TIMEOUT_MS = 15_000;

const SYNC_CODE_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$/;
const SYNC_DYAD_PATTERN = /^RL-D-\d{3,9}$/;
const SYNC_REF_PATTERN = /^[ps]\d{1,4}$/;
const SYNC_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

type Target = { ref: string } | { id: string };

export interface SyncRequest {
  studyId: string;
  participants: { ref: string; code: string; dyadCode: string }[];
  sessions: { ref: string; participant: Target; localDate: string }[];
  recordings: { recordingId: string; session: Target; manual: boolean }[];
}

export type SyncState =
  | 'synchronized'
  | 'nothing_to_do'
  | 'refused'
  | 'conflict'
  | ScopeFailureState;

export type SyncReason =
  | ScopeFailureReason
  | 'invalid_request'
  | 'recording_refused'
  | 'metadata_unavailable'
  | 'migration_missing'
  | 'study_data_unavailable'
  | 'concurrent_change'
  | 'save_rejected'
  | 'save_outcome_unknown';

export type SyncItemIssue =
  | RecordingIssue
  | 'not_attempted'
  | 'recording_trashed'
  | 'participant_mismatch'
  | 'date_mismatch'
  | 'participant_not_found'
  | 'participant_archived'
  | 'session_not_found'
  | 'session_ambiguous'
  | 'code_conflict';

export interface SyncItemResult {
  recordingId: string;
  outcome: 'created' | 'already_synced' | 'archived_reference' | 'refused' | 'not_saved';
  issue: SyncItemIssue | null;
}

export interface SyncResult {
  state: SyncState;
  reason: SyncReason | null;
  created: { participants: number; sessions: number; recordings: number };
  items: SyncItemResult[];
  retryAfterSeconds: number | null;
  syncedAt: string;
}

export interface SyncDependencies {
  env: EnvReader;
  fetchFn: FetchLike;
  now: () => Date;
  newId: () => string;
  clock?: () => number;
  supabaseTimeoutMs?: number;
  pupilTimeoutMs?: number;
  saveTimeoutMs?: number;
  readBudgetMs?: number;
}

// ------------------------------------------------------------------ request

function exactKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  const present = Object.keys(value).sort();
  const expected = [...keys].sort();
  return present.length === expected.length && present.every((key, index) => key === expected[index]);
}

function parseTarget(value: unknown, refPrefix: 'p' | 's'): Target | null {
  if (!isJsonObject(value)) return null;
  if (exactKeys(value, ['ref']) && typeof value.ref === 'string') {
    return SYNC_REF_PATTERN.test(value.ref) && value.ref.startsWith(refPrefix) ? { ref: value.ref } : null;
  }
  if (exactKeys(value, ['id']) && isUuid(value.id)) return { id: value.id.toLowerCase() };
  return null;
}

function isCalendarDate(value: string): boolean {
  if (!SYNC_DATE_PATTERN.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

/** Strict parsing: unknown keys, duplicates, unused or dangling references reject the request. */
export function parseSyncRequest(body: unknown): SyncRequest | null {
  if (!isJsonObject(body) || !exactKeys(body, ['studyId', 'participants', 'sessions', 'recordings'])) {
    return null;
  }
  const { studyId, participants, sessions, recordings } = body;
  if (!isUuid(studyId) || !Array.isArray(participants) || !Array.isArray(sessions) || !Array.isArray(recordings)) {
    return null;
  }
  if (
    participants.length > MAX_SYNC_PARTICIPANTS ||
    sessions.length > MAX_SYNC_SESSIONS ||
    recordings.length === 0 ||
    recordings.length > MAX_SYNC_RECORDINGS
  ) {
    return null;
  }

  const request: SyncRequest = { studyId, participants: [], sessions: [], recordings: [] };
  const participantRefs = new Set<string>();
  const codes = new Set<string>();
  const dyads = new Set<string>();
  for (const entry of participants as unknown[]) {
    if (!isJsonObject(entry) || !exactKeys(entry, ['ref', 'code', 'dyadCode'])) return null;
    const { ref, code, dyadCode } = entry;
    if (typeof ref !== 'string' || !SYNC_REF_PATTERN.test(ref) || !ref.startsWith('p')) return null;
    if (typeof code !== 'string' || !SYNC_CODE_PATTERN.test(code)) return null;
    if (typeof dyadCode !== 'string' || !SYNC_DYAD_PATTERN.test(dyadCode)) return null;
    if (participantRefs.has(ref) || codes.has(code) || dyads.has(dyadCode)) return null;
    participantRefs.add(ref);
    codes.add(code);
    dyads.add(dyadCode);
    request.participants.push({ ref, code, dyadCode });
  }

  const sessionRefs = new Set<string>();
  const usedParticipantRefs = new Set<string>();
  for (const entry of sessions as unknown[]) {
    if (!isJsonObject(entry) || !exactKeys(entry, ['ref', 'participant', 'localDate'])) return null;
    const { ref, localDate } = entry;
    const participant = parseTarget(entry.participant, 'p');
    if (typeof ref !== 'string' || !SYNC_REF_PATTERN.test(ref) || !ref.startsWith('s')) return null;
    if (typeof localDate !== 'string' || !isCalendarDate(localDate) || participant === null) return null;
    if (sessionRefs.has(ref)) return null;
    if ('ref' in participant) {
      if (!participantRefs.has(participant.ref)) return null;
      usedParticipantRefs.add(participant.ref);
    }
    sessionRefs.add(ref);
    request.sessions.push({ ref, participant, localDate });
  }
  if (usedParticipantRefs.size !== participantRefs.size) return null;

  const recordingIds = new Set<string>();
  const usedSessionRefs = new Set<string>();
  for (const entry of recordings as unknown[]) {
    if (!isJsonObject(entry) || !exactKeys(entry, ['recordingId', 'session', 'manual'])) return null;
    const { recordingId, manual } = entry;
    const session = parseTarget(entry.session, 's');
    if (!isUuid(recordingId) || typeof manual !== 'boolean' || session === null) return null;
    const id = recordingId.toLowerCase();
    if (recordingIds.has(id)) return null;
    if ('ref' in session) {
      if (!sessionRefs.has(session.ref)) return null;
      usedSessionRefs.add(session.ref);
    }
    recordingIds.add(id);
    request.recordings.push({ recordingId: id, session, manual });
  }
  if (usedSessionRefs.size !== sessionRefs.size) return null;
  return request;
}

// ------------------------------------------------------------------ database reads

interface ParticipantRow {
  id: string;
  role: string;
  participant_code: string | null;
  dyad_code: string;
  archived_at: string | null;
}

interface SessionRow {
  id: string;
  participant_id: string;
  experiment_date: string | null;
  sequence_number: number;
  archived_at: string | null;
}

interface ReferenceRow {
  pupil_cloud_recording_id: string;
  archived_at: string | null;
}

type ReadResult<T> = { ok: true; rows: T[] } | { ok: false; status: number | null };

function nullableString(value: unknown): value is string | null {
  return value === null || typeof value === 'string';
}

function isParticipantRow(value: unknown): value is ParticipantRow {
  return (
    isJsonObject(value) &&
    isUuid(value.id) &&
    typeof value.role === 'string' &&
    nullableString(value.participant_code) &&
    typeof value.dyad_code === 'string' &&
    nullableString(value.archived_at)
  );
}

function isSessionRow(value: unknown): value is SessionRow {
  return (
    isJsonObject(value) &&
    isUuid(value.id) &&
    isUuid(value.participant_id) &&
    nullableString(value.experiment_date) &&
    typeof value.sequence_number === 'number' &&
    Number.isSafeInteger(value.sequence_number) &&
    nullableString(value.archived_at)
  );
}

function isReferenceRow(value: unknown): value is ReferenceRow {
  return (
    isJsonObject(value) &&
    typeof value.pupil_cloud_recording_id === 'string' &&
    nullableString(value.archived_at)
  );
}

/** `in.(a,b)` for values that were validated as UUIDs or codes (no quoting needed). */
function inList(values: Iterable<string>): string {
  return `in.(${[...values].join(',')})`;
}

async function readRows<T>(
  supabase: SupabaseAccessSettings,
  accessToken: string,
  table: string,
  params: Record<string, string>,
  isRow: (value: unknown) => value is T,
  fetchFn: FetchLike,
  timeoutMs: number,
): Promise<ReadResult<T>> {
  const query = new URLSearchParams(params).toString();
  const response = await fetchJson(
    fetchFn,
    `${supabase.url}/rest/v1/${table}?${query}`,
    { apikey: supabase.publishableKey, authorization: `Bearer ${accessToken}`, accept: 'application/json' },
    timeoutMs,
  );
  if (response.kind === 'http_error') return { ok: false, status: response.status };
  if (response.kind !== 'ok' || !Array.isArray(response.body)) return { ok: false, status: null };
  const rows = response.body as unknown[];
  if (!rows.every(isRow)) return { ok: false, status: null };
  return { ok: true, rows };
}

// ------------------------------------------------------------------ handler

interface ResolvedParticipant {
  id: string;
  code: string;
  isNew: boolean;
  dyadCode: string;
}

interface ResolvedSession {
  id: string;
  childId: string;
  date: string | null;
  isNew: boolean;
  sequence: number;
}

export async function handleSyncRecordings(request: Request, deps: SyncDependencies): Promise<Response> {
  if (request.method === 'OPTIONS') return preflightResponse();
  const clock = deps.clock ?? (() => Date.now());
  const startedAt = clock();
  const noneCreated = { participants: 0, sessions: 0, recordings: 0 };

  const respond = (
    state: SyncState,
    reason: SyncReason | null,
    httpStatus: number,
    extra: Partial<Pick<SyncResult, 'created' | 'items' | 'retryAfterSeconds'>> = {},
  ): Response => {
    const result: SyncResult = {
      state,
      reason,
      created: extra.created ?? noneCreated,
      items: extra.items ?? [],
      retryAfterSeconds: extra.retryAfterSeconds ?? null,
      syncedAt: deps.now().toISOString(),
    };
    return jsonResponse(result, httpStatus);
  };

  try {
    if (request.method !== 'POST') return respond('error', 'invalid_request', 405);
    const accessToken = readBearerToken(request.headers.get('authorization'));
    if (accessToken === null) return respond('unauthorized', 'not_authenticated', 401);
    const parsed = parseSyncRequest(await readSmallJsonBody(request, MAX_SYNC_REQUEST_BYTES));
    if (parsed === null) return respond('error', 'invalid_request', 400);

    const supabaseTimeoutMs = deps.supabaseTimeoutMs ?? SYNC_SUPABASE_TIMEOUT_MS;
    const pupilTimeoutMs = deps.pupilTimeoutMs ?? SYNC_PUPIL_TIMEOUT_MS;
    const opened = await openIntegrationScope(accessToken, parsed.studyId, {
      env: deps.env,
      fetchFn: deps.fetchFn,
      supabaseTimeoutMs,
      pupilTimeoutMs,
      // Real recordings never enter a study that is not classified as research data.
      requireResearchData: true,
    });
    if (!opened.ok) {
      const { state, reason, httpStatus, retryAfterSeconds } = opened.failure;
      return respond(state, reason, httpStatus, { retryAfterSeconds });
    }
    const { scope } = opened;

    const requestedIds = parsed.recordings.map((entry) => entry.recordingId);
    const refused = (issues: Map<string, SyncItemIssue>, reason: SyncReason, retryAfterSeconds: number | null = null) =>
      respond('refused', reason, 200, {
        items: requestedIds.map((recordingId) => {
          const issue = issues.get(recordingId) ?? null;
          return { recordingId, outcome: issue === null ? 'not_saved' : 'refused', issue };
        }),
        retryAfterSeconds,
      });

    // 1. Every recording must be listed by the verified project.
    const outside = new Map<string, SyncItemIssue>();
    for (const recordingId of requestedIds) {
      if (!scope.project.recordingIds?.has(recordingId)) outside.set(recordingId, 'recording_not_in_project');
    }
    if (outside.size > 0) return refused(outside, 'recording_refused');

    // 2. Metadata from Pupil Cloud, read again on the server.
    const context = createReaderContext({
      token: scope.settings.token,
      workspaceId: scope.settings.workspaceId,
      project: scope.project,
      fetchFn: deps.fetchFn,
      timeoutMs: pupilTimeoutMs,
    });
    const budget = deps.readBudgetMs ?? SYNC_READ_BUDGET_MS;
    const outcomes = await readRecordingsBounded(
      context,
      requestedIds,
      SYNC_CONCURRENCY,
      () => clock() - startedAt < budget,
    );
    const metadata = new Map<string, ProjectRecording>();
    const unreadable = new Map<string, SyncItemIssue>();
    let retryAfterSeconds: number | null = null;
    let rateLimited = false;
    for (const [index, recordingId] of requestedIds.entries()) {
      const outcome = outcomes[index] ?? null;
      if (outcome === null) unreadable.set(recordingId, 'not_attempted');
      else if (outcome.kind === 'rate_limited') {
        rateLimited = true;
        unreadable.set(recordingId, 'not_attempted');
        if (outcome.retryAfterSeconds !== null) {
          retryAfterSeconds = Math.max(retryAfterSeconds ?? 0, outcome.retryAfterSeconds);
        }
      } else if (outcome.kind === 'failed') unreadable.set(recordingId, outcome.issue);
      else metadata.set(recordingId, outcome.recording);
    }
    if (unreadable.size > 0) {
      if (rateLimited) {
        return respond('error', 'rate_limited', 200, {
          items: requestedIds.map((recordingId) => ({ recordingId, outcome: 'not_saved', issue: unreadable.get(recordingId) ?? null })),
          retryAfterSeconds,
        });
      }
      return refused(unreadable, 'metadata_unavailable');
    }

    // 3. The study's current records, read under Row Level Security.
    const read = <T>(table: string, params: Record<string, string>, isRow: (value: unknown) => value is T) =>
      readRows(scope.supabase, accessToken, table, params, isRow, deps.fetchFn, supabaseTimeoutMs);
    const studyFilter = `eq.${parsed.studyId}`;
    const idVariants = requestedIds.flatMap((id) => [id, id.toUpperCase()]);
    // recorded_at is selected so that a database without migration 0007 is noticed here.
    const references = await read('recordings', {
      select: 'pupil_cloud_recording_id,archived_at,recorded_at',
      study_id: studyFilter,
      pupil_cloud_recording_id: inList(idVariants),
    }, isReferenceRow);
    if (!references.ok) {
      return respond('error', references.status === 400 ? 'migration_missing' : 'study_data_unavailable', 503);
    }
    const referenceState = new Map<string, 'active' | 'archived'>();
    for (const row of references.rows) {
      const key = row.pupil_cloud_recording_id.toLowerCase();
      if (row.archived_at === null) referenceState.set(key, 'active');
      else if (!referenceState.has(key)) referenceState.set(key, 'archived');
    }

    const sessionIds = new Set<string>();
    for (const entry of parsed.recordings) if ('id' in entry.session) sessionIds.add(entry.session.id);
    const sessionsById = new Map<string, SessionRow>();
    if (sessionIds.size > 0) {
      const rows = await read('sessions', {
        select: 'id,participant_id,experiment_date,sequence_number,archived_at',
        study_id: studyFilter,
        id: inList(sessionIds),
      }, isSessionRow);
      if (!rows.ok) return respond('error', 'study_data_unavailable', 503);
      for (const row of rows.rows) sessionsById.set(row.id.toLowerCase(), row);
    }

    const participantIds = new Set<string>();
    for (const entry of parsed.sessions) if ('id' in entry.participant) participantIds.add(entry.participant.id);
    for (const row of sessionsById.values()) participantIds.add(row.participant_id.toLowerCase());
    const filters: string[] = [];
    if (participantIds.size > 0) filters.push(`id.${inList(participantIds)}`);
    if (parsed.participants.length > 0) {
      filters.push(`participant_code.${inList(parsed.participants.map((entry) => entry.code))}`);
      filters.push(`dyad_code.${inList(parsed.participants.map((entry) => entry.dyadCode))}`);
    }
    const participantRows: ParticipantRow[] = [];
    if (filters.length > 0) {
      const rows = await read('participants', {
        select: 'id,role,participant_code,dyad_code,archived_at',
        study_id: studyFilter,
        or: `(${filters.join(',')})`,
      }, isParticipantRow);
      if (!rows.ok) return respond('error', 'study_data_unavailable', 503);
      participantRows.push(...rows.rows);
    }
    const participantById = new Map(participantRows.map((row) => [row.id.toLowerCase(), row]));
    const childByCode = new Map(
      participantRows
        .filter((row) => row.role === 'child' && row.participant_code !== null)
        .map((row) => [row.participant_code ?? '', row]),
    );
    const usedDyads = new Set(participantRows.map((row) => row.dyad_code));

    // 4. Resolve participants, sessions and recordings; refuse on any doubt.
    const issues = new Map<string, SyncItemIssue>();
    const callIssue = (issue: SyncItemIssue) => {
      for (const recordingId of requestedIds) if (!issues.has(recordingId)) issues.set(recordingId, issue);
    };
    const participants = new Map<string, ResolvedParticipant>();
    for (const entry of parsed.participants) {
      const existing = childByCode.get(entry.code);
      if (existing) {
        if (existing.archived_at !== null) {
          callIssue('participant_archived');
          continue;
        }
        participants.set(entry.ref, { id: existing.id.toLowerCase(), code: entry.code, isNew: false, dyadCode: existing.dyad_code });
      } else if (usedDyads.has(entry.dyadCode)) {
        callIssue('code_conflict');
      } else {
        participants.set(entry.ref, { id: deps.newId(), code: entry.code, isNew: true, dyadCode: entry.dyadCode });
      }
    }
    const existingParticipant = (id: string): ResolvedParticipant | SyncItemIssue => {
      const row = participantById.get(id);
      if (row?.role !== 'child' || row.participant_code === null) return 'participant_not_found';
      if (row.archived_at !== null) return 'participant_archived';
      return { id, code: row.participant_code, isNew: false, dyadCode: row.dyad_code };
    };

    // Sessions of the children involved: dates for reuse, sequence numbers for new ones.
    const childIds = new Set<string>();
    for (const value of participants.values()) if (!value.isNew) childIds.add(value.id);
    for (const id of participantIds) childIds.add(id);
    const sessionsOfChild = new Map<string, SessionRow[]>();
    if (childIds.size > 0) {
      const rows = await read('sessions', {
        select: 'id,participant_id,experiment_date,sequence_number,archived_at',
        study_id: studyFilter,
        participant_id: inList(childIds),
      }, isSessionRow);
      if (!rows.ok) return respond('error', 'study_data_unavailable', 503);
      for (const row of rows.rows) {
        const key = row.participant_id.toLowerCase();
        sessionsOfChild.set(key, [...(sessionsOfChild.get(key) ?? []), row]);
      }
    }

    const sessions = new Map<string, ResolvedSession>();
    const nextSequence = new Map<string, number>();
    const orderedNewSessions = [...parsed.sessions].sort(
      (a, b) => a.localDate.localeCompare(b.localDate) || a.ref.localeCompare(b.ref),
    );
    for (const entry of orderedNewSessions) {
      const participant =
        'ref' in entry.participant ? participants.get(entry.participant.ref) : existingParticipant(entry.participant.id);
      if (participant === undefined) continue; // already refused above
      if (typeof participant === 'string') {
        callIssue(participant);
        continue;
      }
      const known = sessionsOfChild.get(participant.id) ?? [];
      const onDate = known.filter((row) => row.archived_at === null && row.experiment_date === entry.localDate);
      if (!participant.isNew && onDate.length > 1) {
        callIssue('session_ambiguous');
        continue;
      }
      const [reuse] = onDate;
      if (!participant.isNew && reuse) {
        sessions.set(entry.ref, { id: reuse.id.toLowerCase(), childId: participant.id, date: entry.localDate, isNew: false, sequence: reuse.sequence_number });
        continue;
      }
      const sequence =
        nextSequence.get(participant.id) ?? Math.max(0, ...known.map((row) => row.sequence_number)) + 1;
      nextSequence.set(participant.id, sequence + 1);
      sessions.set(entry.ref, { id: deps.newId(), childId: participant.id, date: entry.localDate, isNew: true, sequence });
    }

    const participantOfChild = new Map<string, ResolvedParticipant>();
    for (const value of participants.values()) participantOfChild.set(value.id, value);
    const toCreate: { recordingId: string; session: ResolvedSession; recording: ProjectRecording }[] = [];
    const skipped = new Map<string, 'already_synced' | 'archived_reference'>();
    for (const entry of parsed.recordings) {
      const { recordingId } = entry;
      if (issues.has(recordingId)) continue;
      const recording = metadata.get(recordingId);
      if (!recording) {
        issues.set(recordingId, 'fetch_failed');
        continue;
      }
      const state = referenceState.get(recordingId);
      if (state) {
        skipped.set(recordingId, state === 'active' ? 'already_synced' : 'archived_reference');
        continue;
      }
      let session: ResolvedSession | undefined;
      if ('ref' in entry.session) {
        session = sessions.get(entry.session.ref);
      } else {
        const row = sessionsById.get(entry.session.id);
        if (row?.archived_at !== null) {
          issues.set(recordingId, 'session_not_found');
          continue;
        }
        session = { id: row.id.toLowerCase(), childId: row.participant_id.toLowerCase(), date: row.experiment_date, isNew: false, sequence: row.sequence_number };
      }
      if (!session) continue; // refused with its session
      let child = participantOfChild.get(session.childId);
      if (!child) {
        const resolved = existingParticipant(session.childId);
        if (typeof resolved === 'string') {
          issues.set(recordingId, resolved);
          continue;
        }
        child = resolved;
      }
      if (recording.availability === 'trashed') {
        issues.set(recordingId, 'recording_trashed');
        continue;
      }
      // The code of a new participant always comes from the wearer name; for an
      // existing participant, a manual decision may override the exact rule.
      if ((child.isNew || !entry.manual) && recording.participantCode !== child.code) {
        issues.set(recordingId, 'participant_mismatch');
        continue;
      }
      // The date of a new session always comes from the recordings.
      if (session.isNew || !entry.manual) {
        if (recording.time === null) {
          issues.set(recordingId, 'recorded_at_missing');
          continue;
        }
        if (session.date === null || recording.time.localDate !== session.date) {
          issues.set(recordingId, 'date_mismatch');
          continue;
        }
      }
      toCreate.push({ recordingId, session, recording });
    }
    if (issues.size > 0) return refused(issues, 'recording_refused');

    const itemResults = (createdOutcome: SyncItemResult['outcome']): SyncItemResult[] =>
      requestedIds.map((recordingId) => ({
        recordingId,
        outcome: skipped.get(recordingId) ?? createdOutcome,
        issue: null,
      }));
    if (toCreate.length === 0) return respond('nothing_to_do', null, 200, { items: itemResults('not_saved') });

    // 5. One transactional save under the caller's rights.
    const usedSessions = new Map<string, ResolvedSession>();
    for (const entry of toCreate) if (entry.session.isNew) usedSessions.set(entry.session.id, entry.session);
    const usedParticipants = new Map<string, ResolvedParticipant>();
    for (const session of usedSessions.values()) {
      const participant = participantOfChild.get(session.childId);
      if (participant?.isNew) usedParticipants.set(participant.id, participant);
    }
    const operations: Record<string, unknown>[] = [];
    for (const participant of usedParticipants.values()) {
      operations.push({
        entity: 'participant',
        kind: 'create',
        id: participant.id,
        values: {
          role: 'child',
          participant_code: participant.code,
          dyad_code: participant.dyadCode,
          family_code: null,
          sex: 'unknown',
          language_exposure: [],
          status: 'registered',
          registered_on: null,
        },
      });
      operations.push({
        entity: 'participant',
        kind: 'create',
        id: deps.newId(),
        values: {
          role: 'caregiver',
          participant_code: null,
          dyad_code: participant.dyadCode,
          family_code: null,
          sex: null,
          language_exposure: null,
          status: 'registered',
          registered_on: null,
        },
      });
    }
    for (const session of usedSessions.values()) {
      operations.push({
        entity: 'session',
        kind: 'create',
        id: session.id,
        values: {
          participant_id: session.childId,
          sequence_number: session.sequence,
          // A recording shows that the session took place; how fully is not known.
          status: 'completed',
          experiment_date: session.date,
          age_months: null,
          researcher_member_id: null,
          protocol_version: null,
          assigned_order: null,
          participation: 'unknown',
          completion_reason: null,
          interruption_reasons: [],
        },
      });
    }
    for (const { session, recording } of toCreate) {
      operations.push({
        entity: 'recording',
        kind: 'create',
        id: deps.newId(),
        values: {
          session_id: session.id,
          // Awaiting book classification: never assigned automatically.
          condition_id: null,
          pupil_cloud_recording_id: recording.recordingId,
          recorded_at: recording.time?.recordedAt ?? null,
          duration_seconds: recording.durationSeconds,
          availability: recording.availability === 'upload_incomplete' ? 'pending_transfer' : 'available',
          quality_review: 'not_reviewed',
          mapping_status: 'not_started',
          aoi_status: 'not_started',
          quality_flags: [],
        },
      });
    }

    const saved = await postJson(
      deps.fetchFn,
      `${scope.supabase.url}/rest/v1/rpc/save_study_changes`,
      {
        apikey: scope.supabase.publishableKey,
        authorization: `Bearer ${accessToken}`,
        accept: 'application/json',
      },
      { p_study_id: parsed.studyId, p_operations: operations },
      deps.saveTimeoutMs ?? SYNC_SAVE_TIMEOUT_MS,
    );
    if (saved.kind === 'ok') {
      return respond('synchronized', null, 200, {
        created: {
          participants: usedParticipants.size,
          sessions: usedSessions.size,
          recordings: toCreate.length,
        },
        items: itemResults('created'),
      });
    }
    const notSaved = itemResults('not_saved');
    if (saved.kind !== 'http_error') {
      // The request may or may not have reached the database: the application
      // reloads the study; repeating the synchronisation is safe.
      return respond('error', 'save_outcome_unknown', 200, { items: notSaved });
    }
    if (saved.status === 401) return respond('unauthorized', 'not_authenticated', 401, { items: notSaved });
    if (saved.errorCode === '42501' || saved.status === 403) {
      return respond('unauthorized', 'not_writer', 403, { items: notSaved });
    }
    if (saved.errorCode === '23505' || saved.errorCode === 'RLC01' || saved.status === 409) {
      return respond('conflict', 'concurrent_change', 409, { items: notSaved });
    }
    if (saved.errorCode === '42703') return respond('error', 'migration_missing', 503, { items: notSaved });
    return respond('refused', 'save_rejected', 200, { items: notSaved });
  } catch {
    // No detail leaves the function, and nothing is logged.
    return respond('error', 'upstream_unavailable', 500);
  }
}
