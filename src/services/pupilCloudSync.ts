import type {
  ChildParticipant,
  DatasetChanges,
  DiscoveredRecording,
  ExperimentalCondition,
  IsoDate,
  OnboardingCounters,
  OnboardingDecisions,
  OnboardingParticipant,
  OnboardingPlan,
  OnboardingRecording,
  OnboardingSession,
  ParticipantMatch,
  ParticipantResolution,
  Participant,
  ParticipantStatus,
  Recording,
  RecordingDiscovery,
  RecordingSyncRequest,
  Session,
  SessionDateMatch,
  SessionResolution,
  SimilarCodeReason,
  StudyDataset,
  SyncTarget,
} from '../models';
import { codeCollator } from '../utils/collation';
import { compareRecordedAt } from '../utils/researchTime';
import { excludeArchived } from './archive';
import { createIdAllocator } from './ids';
import {
  buildDyad,
  createChildDraft,
  createDyadNumberAllocator,
  createUnobservedConditions,
} from './participantEditing';
import { listChildren } from './participants';

/**
 * שם התצוגה של פרויקט המחקר ב-Pupil Cloud. הפרויקט מזוהה בצד השרת לפי המזהה שלו
 * (`PUPIL_PROJECT_ID`); השם מוצג בממשק ומשמש בשרת כבדיקת עקביות בלבד.
 */
export const PUPIL_CLOUD_PROJECT_NAME = 'daniel test';

/** המספר המרבי של הקלטות, נבדקים חדשים ומפגשים חדשים בבקשת סנכרון אחת (כמו בשרת). */
export const SYNC_BATCH_LIMIT = 25;

/**
 * הסטטוס השמור של נבדק/ת שנוצר/ה בסנכרון, כמו בשרת (`pupil-sync-recordings`), ללא
 * תאריך רישום – דבר אינו מנוחש. הממשק מציג רק אם הילד/ה פרש/ה, ולכן ערך זה אינו מוצג.
 */
const CREATED_PARTICIPANT_STATUS: ParticipantStatus = 'registered';

/**
 * מפתח ההשוואה של מזהה Pupil Cloud. המזהים הם UUID, ומיגרציה 0006 משווה אותם
 * ללא הבחנה בין אותיות גדולות לקטנות – ולכן גם השיוך כאן.
 */
export function cloudIdKey(cloudId: string): string {
  return cloudId.toLowerCase();
}

/** אין החלטות: דבר אינו נבחר, נוצר או משויך. */
export const EMPTY_ONBOARDING_DECISIONS: OnboardingDecisions = {
  approvedParticipants: new Set(),
  confirmedGroups: new Set(),
  assignments: new Map(),
  sessionChoices: new Map(),
  approvedSessions: new Set(),
  selected: new Set(),
};

/**
 * מפתח להשוואה רופפת של קודים: אותיות גדולות וללא אפסים מובילים. משמש **רק** לזיהוי
 * קודים דומים כדי לסמן לבדיקה – לעולם לא לשיוך. השיוך נעשה בהשוואה מדויקת בלבד.
 */
function looseKey(code: string): string {
  return code.toUpperCase().replace(/^0+(?=\d)/, '');
}

/** קודים במחקר שדומים לקוד, וסיבת הדמיון. הקוד הזהה עצמו אינו נכלל. */
function findSimilarCodes(
  children: readonly ChildParticipant[],
  code: string,
): { codes: string[]; reasons: SimilarCodeReason[] } {
  const key = looseKey(code);
  const codes: string[] = [];
  const reasons = new Set<SimilarCodeReason>();
  for (const child of children) {
    if (child.code === code) continue;
    const childKey = looseKey(child.code);
    if (childKey === key) {
      codes.push(child.code);
      reasons.add(
        child.code.toUpperCase() === code.toUpperCase()
          ? 'code_differs_by_case'
          : 'code_differs_by_leading_zeros',
      );
    } else if (
      childKey.length === key.length + 1 &&
      childKey.startsWith(key) &&
      /[A-Z]$/.test(childKey)
    ) {
      // קוד ללא סיומת, כאשר במחקר יש תאום/ה עם סיומת (9558 מול 9558a).
      codes.push(child.code);
      reasons.add('twin_suffix_missing');
    } else if (key.length === childKey.length + 1 && key.startsWith(childKey) && /[A-Z]$/.test(key)) {
      // קוד עם סיומת, כאשר במחקר רשום/ה רק הקוד ללא סיומת (9558a מול 9558).
      codes.push(child.code);
      reasons.add('twin_suffix_added');
    }
  }
  return { codes: codes.sort(compareCodes), reasons: [...reasons] };
}

function compareCodes(a: string, b: string): number {
  return codeCollator.compare(a, b) || (a < b ? -1 : a > b ? 1 : 0);
}

function groupKeyOf(recording: DiscoveredRecording): string {
  if (recording.participantCode !== null) return `code:${recording.participantCode}`;
  if (recording.wearerRef !== null) return `wearer:${recording.wearerRef}`;
  return `recording:${cloudIdKey(recording.cloudId)}`;
}

function sessionKeyOf(groupKey: string, localDate: IsoDate | null): string {
  return `${groupKey}|${localDate ?? '-'}`;
}

interface Lookup {
  active: StudyDataset;
  children: ChildParticipant[];
  childById: Map<string, ChildParticipant>;
  childByCode: Map<string, ChildParticipant>;
  archivedCodes: Set<string>;
  sessionsByChild: Map<string, Session[]>;
  referenceByCloudKey: Map<string, Recording>;
}

function createLookup(source: StudyDataset): Lookup {
  const active = excludeArchived(source);
  const children = listChildren(active.participants);
  const archivedCodes = new Set(
    listChildren(source.participants)
      .filter((child) => child.archivedOn !== null)
      .map((child) => child.code),
  );
  const sessionsByChild = new Map<string, Session[]>();
  for (const session of active.sessions) {
    sessionsByChild.set(session.childId, [...(sessionsByChild.get(session.childId) ?? []), session]);
  }
  // כל ההפניות, גם של נבדקים בארכיון: הקלטה שכבר יש לה הפניה אינה מסונכרנת שוב.
  const referenceByCloudKey = new Map<string, Recording>();
  for (const recording of source.recordings) {
    if (recording.pupilCloudId === null) continue;
    const key = cloudIdKey(recording.pupilCloudId);
    if (!referenceByCloudKey.has(key)) referenceByCloudKey.set(key, recording);
  }
  return {
    active,
    children,
    childById: new Map(children.map((child) => [child.id, child])),
    childByCode: new Map(children.map((child) => [child.code, child])),
    archivedCodes,
    sessionsByChild,
    referenceByCloudKey,
  };
}

function matchParticipant(lookup: Lookup, code: string | null): ParticipantMatch {
  if (code === null) return { kind: 'unknown' };
  const child = lookup.childByCode.get(code);
  if (child) return { kind: 'existing', childId: child.id, code: child.code };
  if (lookup.archivedCodes.has(code)) return { kind: 'archived', code };
  return { kind: 'new', code };
}

function resolveParticipant(
  lookup: Lookup,
  key: string,
  match: ParticipantMatch,
  reviewRequired: boolean,
  decisions: OnboardingDecisions,
): ParticipantResolution {
  const assignedId = decisions.assignments.get(key);
  const assigned = assignedId === undefined ? undefined : lookup.childById.get(assignedId);
  if (assigned) {
    return { kind: 'existing', childId: assigned.id, code: assigned.code, manual: true };
  }
  const confirmed = !reviewRequired || decisions.confirmedGroups.has(key);
  switch (match.kind) {
    case 'existing':
      return confirmed
        ? { kind: 'existing', childId: match.childId, code: match.code, manual: false }
        : { kind: 'needs_review' };
    case 'new':
      if (!confirmed) return { kind: 'needs_review' };
      return decisions.approvedParticipants.has(match.code)
        ? { kind: 'create', code: match.code }
        : { kind: 'awaiting_approval', code: match.code };
    case 'archived':
      return { kind: 'blocked', reason: 'participant_archived' };
    case 'unknown':
      return { kind: 'unresolved' };
  }
}

function dateMatchOf(session: Session, localDate: IsoDate): SessionDateMatch {
  if (session.experimentDate === null) return 'none';
  return session.experimentDate === localDate ? 'same' : 'other';
}

/**
 * הניסוי של תאריך אחד. כל ילד/ה משתתף/ת בניסוי אחד (מפגש אחד), ותאריך הניסוי הוא
 * תאריך ההקלטה:
 * - בחירה ידנית תקפה – הניסוי שנבחר;
 * - ניסוי קיים יחיד באותו תאריך – אוטומטי;
 * - לנבדק/ת ניסוי אחד בלבד, ללא תאריך שמור או בתאריך אחר – ההקלטות מצורפות אליו
 *   אוטומטית, ותאריך שונה מסומן (`storedDate`); המועד הלא ידוע והמפגשים הקודמים
 *   (כמה מפגשים) דורשים בחירה ידנית;
 * - אין ניסוי – ניסוי חדש מוצע רק בתאריך ההקלטה המוקדמת של הנבדק/ת (`firstDate`);
 *   הקלטות מתאריכים אחרים ממתינות (`other_date`) ומצורפות לאותו ניסוי בסנכרון הבא.
 * `automatic` – השיוך ללא בחירה ידנית, לקביעת השיוך הבטוח.
 */
function resolveSession(
  lookup: Lookup,
  sessionKey: string,
  localDate: IsoDate | null,
  firstDate: IsoDate | null,
  participant: ParticipantResolution,
  decisions: OnboardingDecisions,
): { resolution: SessionResolution; automatic: SessionResolution; existingOnDate: string[] } {
  const proposeNew = (): SessionResolution => {
    if (localDate === null) return { kind: 'blocked', reason: 'date_unknown' };
    if (localDate !== firstDate) return { kind: 'blocked', reason: 'other_date' };
    return decisions.approvedSessions.has(sessionKey)
      ? { kind: 'create', localDate }
      : { kind: 'awaiting_approval', localDate };
  };
  if (participant.kind === 'existing') {
    const sessions = lookup.sessionsByChild.get(participant.childId) ?? [];
    const onDate =
      localDate === null ? [] : sessions.filter((session) => session.experimentDate === localDate);
    const existingOnDate = onDate.map((session) => session.id);
    let automatic: SessionResolution;
    const [only] = sessions;
    const [single] = onDate;
    if (sessions.length === 0) {
      automatic = proposeNew();
    } else if (localDate === null) {
      automatic = { kind: 'choose' };
    } else if (onDate.length === 1 && single) {
      automatic = { kind: 'existing', sessionId: single.id, manual: false, storedDate: 'same' };
    } else if (sessions.length === 1 && only) {
      automatic = {
        kind: 'existing',
        sessionId: only.id,
        manual: false,
        storedDate: dateMatchOf(only, localDate),
      };
    } else {
      automatic = { kind: 'choose' };
    }
    const choiceId = decisions.sessionChoices.get(sessionKey);
    const chosen = choiceId === undefined ? undefined : sessions.find((session) => session.id === choiceId);
    if (chosen) {
      return {
        resolution: {
          kind: 'existing',
          sessionId: chosen.id,
          manual: true,
          storedDate: localDate === null ? 'other' : dateMatchOf(chosen, localDate),
        },
        automatic,
        existingOnDate,
      };
    }
    return { resolution: automatic, automatic, existingOnDate };
  }
  if (participant.kind === 'create' || participant.kind === 'awaiting_approval') {
    // ניסוי של נבדק/ת חדש/ה נוצר בתאריך ההקלטה המוקדמת בלבד.
    const resolution = proposeNew();
    return { resolution, automatic: resolution, existingOnDate: [] };
  }
  const pending: SessionResolution = { kind: 'pending_participant' };
  return { resolution: pending, automatic: pending, existingOnDate: [] };
}

/**
 * שיוך בטוח של תאריך: ידוע, ונקבע ללא החלטה ידנית לניסוי היחיד של הנבדק/ת (באותו
 * תאריך או ללא תאריך שמור) או לניסוי חדש בתאריך ההקלטה המוקדמת.
 */
function isSafeSession(localDate: IsoDate | null, automatic: SessionResolution): boolean {
  if (localDate === null) return false;
  switch (automatic.kind) {
    case 'existing':
      return automatic.storedDate !== 'other';
    case 'create':
    case 'awaiting_approval':
      return true;
    case 'choose':
    case 'pending_participant':
    case 'blocked':
      return false;
  }
}

function recordingState(lookup: Lookup, recording: DiscoveredRecording): OnboardingRecording['state'] {
  if (recording.retrieval !== 'retrieved') return 'retrieval_failed';
  if (lookup.referenceByCloudKey.has(cloudIdKey(recording.cloudId))) return 'synced';
  if (recording.availability === 'trashed') return 'trashed';
  return 'candidate';
}

function byRecordedAt(a: DiscoveredRecording, b: DiscoveredRecording): number {
  return compareRecordedAt(a.recordedAt, b.recordedAt) || (a.cloudId < b.cloudId ? -1 : 1);
}

/**
 * מסווג את ההקלטות שנמצאו מול נתוני המחקר ומקבץ אותן לפי נבדק/ת ולפי מפגש (תאריך
 * מקומי). הפונקציה אינה משנה דבר. השיוך מדויק בלבד: קוד זהה תו לתו, מפגש יחיד
 * באותו תאריך. כל השאר – קוד דומה, כמה Wearers, כמה מפגשים, תאריך לא ידוע – ממתין
 * להחלטה מפורשת. אין שיוך לספר או לשפה: כל הקלטה חדשה ממתינה לסיווג ידני.
 */
export function buildOnboardingPlan(
  source: StudyDataset,
  discovery: RecordingDiscovery,
  decisions: OnboardingDecisions,
): OnboardingPlan {
  const lookup = createLookup(source);

  // ה-Wearers של כל קוד, בכל ההקלטות שנקראו – גם אלה שכבר סונכרנו.
  const wearersByCode = new Map<string, Set<string>>();
  for (const recording of discovery.recordings) {
    if (recording.retrieval !== 'retrieved' || recording.participantCode === null) continue;
    const wearers = wearersByCode.get(recording.participantCode) ?? new Set<string>();
    if (recording.wearerRef !== null) wearers.add(recording.wearerRef);
    wearersByCode.set(recording.participantCode, wearers);
  }

  const others: OnboardingRecording[] = [];
  const groups = new Map<string, DiscoveredRecording[]>();
  for (const recording of discovery.recordings) {
    const state = recordingState(lookup, recording);
    if (state !== 'candidate') {
      others.push({
        recording,
        state,
        existingRecordingId:
          state === 'synced'
            ? (lookup.referenceByCloudKey.get(cloudIdKey(recording.cloudId))?.id ?? null)
            : null,
        ready: false,
        safe: false,
        selected: false,
        manual: false,
      });
      continue;
    }
    const key = groupKeyOf(recording);
    groups.set(key, [...(groups.get(key) ?? []), recording]);
  }

  const participants: OnboardingParticipant[] = [];
  for (const [key, recordings] of groups) {
    const code = recordings[0]?.participantCode ?? null;
    const match = matchParticipant(lookup, code);
    const similar =
      code === null ? { codes: [], reasons: [] } : findSimilarCodes(lookup.children, code);
    const wearerCount = code === null ? 1 : Math.max(1, wearersByCode.get(code)?.size ?? 0);
    const reviewRequired = wearerCount > 1 || similar.codes.length > 0;
    const resolution = resolveParticipant(lookup, key, match, reviewRequired, decisions);
    const participantSafe = (match.kind === 'existing' || match.kind === 'new') && !reviewRequired;

    const byDate = new Map<string, DiscoveredRecording[]>();
    for (const recording of recordings) {
      const dateKey = recording.localDate ?? '-';
      byDate.set(dateKey, [...(byDate.get(dateKey) ?? []), recording]);
    }
    const dates = [...byDate.keys()].sort((a, b) =>
      a === '-' ? 1 : b === '-' ? -1 : a.localeCompare(b),
    );
    const firstDate = dates[0] === undefined || dates[0] === '-' ? null : dates[0];

    const sessions: OnboardingSession[] = dates.map((dateKey) => {
      const localDate = dateKey === '-' ? null : dateKey;
      const sessionKey = sessionKeyOf(key, localDate);
      const {
        resolution: sessionResolution,
        automatic,
        existingOnDate,
      } = resolveSession(lookup, sessionKey, localDate, firstDate, resolution, decisions);
      const sessionSafe = isSafeSession(localDate, automatic);
      const ready =
        (resolution.kind === 'existing' || resolution.kind === 'create') &&
        (sessionResolution.kind === 'existing' || sessionResolution.kind === 'create');
      const manual =
        (resolution.kind === 'existing' && resolution.manual) ||
        (sessionResolution.kind === 'existing' && sessionResolution.manual);
      const sorted = [...(byDate.get(dateKey) ?? [])].sort(byRecordedAt);
      return {
        key: sessionKey,
        localDate,
        existingOnDate,
        resolution: sessionResolution,
        recordings: sorted.map((recording) => ({
          recording,
          state: 'candidate',
          existingRecordingId: null,
          ready,
          safe: participantSafe && sessionSafe,
          selected: ready && decisions.selected.has(cloudIdKey(recording.cloudId)),
          manual,
        })),
      };
    });

    participants.push({
      key,
      code,
      wearerCount,
      match,
      similarCodes: similar.codes,
      similarReasons: similar.reasons,
      reviewRequired,
      resolution,
      sessions,
    });
  }

  participants.sort((a, b) => {
    if (a.code === null || b.code === null) {
      if (a.code === b.code) return a.key < b.key ? -1 : 1;
      return a.code === null ? 1 : -1;
    }
    return compareCodes(a.code, b.code);
  });

  return {
    participants,
    others,
    counters: countPlan(discovery, lookup, participants, others),
    selection: summarizeSelection(participants),
  };
}

function countPlan(
  discovery: RecordingDiscovery,
  lookup: Lookup,
  participants: readonly OnboardingParticipant[],
  others: readonly OnboardingRecording[],
): OnboardingCounters {
  const retrievedCodes = new Set<string>();
  for (const recording of discovery.recordings) {
    if (recording.retrieval === 'retrieved' && recording.participantCode !== null) {
      retrievedCodes.add(recording.participantCode);
    }
  }
  const candidates = participants.flatMap((group) =>
    group.sessions.flatMap((session) => session.recordings),
  );
  const unassigned = candidates.filter((entry) => !entry.safe).length;
  const trashed = others.filter((entry) => entry.state === 'trashed').length;
  const failed = others.filter((entry) => entry.state === 'retrieval_failed').length;
  const notListed = Math.max(0, discovery.projectRecordingCount - discovery.recordings.length);

  return {
    projectRecordings: discovery.projectRecordingCount,
    uniqueParticipants: retrievedCodes.size,
    newParticipants: participants.filter((group) => group.match.kind === 'new').length,
    existingParticipants: [...retrievedCodes].filter((code) => lookup.childByCode.has(code)).length,
    unmatchedParticipants: participants.filter((group) => group.match.kind !== 'existing').length,
    proposedSessions: participants
      .flatMap((group) => group.sessions)
      .filter(
        (session) =>
          session.resolution.kind === 'create' || session.resolution.kind === 'awaiting_approval',
      ).length,
    newRecordings: candidates.length,
    syncedRecordings: others.filter((entry) => entry.state === 'synced').length,
    unassignedRecordings: unassigned,
    needsClarification: unassigned + trashed,
    possibleDuplicates: participants.filter((group) => group.reviewRequired).length,
    retrievalErrors: failed + notListed,
  };
}

function summarizeSelection(participants: readonly OnboardingParticipant[]): OnboardingPlan['selection'] {
  let recordings = 0;
  let manual = 0;
  let sessions = 0;
  let created = 0;
  for (const group of participants) {
    let groupSelected = false;
    for (const session of group.sessions) {
      const selected = session.recordings.filter((entry) => entry.selected);
      if (selected.length === 0) continue;
      groupSelected = true;
      recordings += selected.length;
      manual += selected.filter((entry) => entry.manual).length;
      if (session.resolution.kind === 'create') sessions += 1;
    }
    if (groupSelected && group.resolution.kind === 'create') created += 1;
  }
  return { recordings, participants: created, sessions, manual };
}

/** כל ההקלטות המועמדות בתוכנית, לפי סדר הקבוצות והמפגשים. */
export function listCandidates(plan: OnboardingPlan): OnboardingRecording[] {
  return plan.participants.flatMap((group) =>
    group.sessions.flatMap((session) => session.recordings),
  );
}

/**
 * בוחר את כל ההתאמות הבטוחות שטרם סונכרנו: קוד זהה ללא קוד דומה וללא כמה Wearers,
 * תאריך ידוע ומפגש יחיד באותו תאריך – או נבדק/ת או מפגש חדשים. יצירת נבדקים ומפגשים
 * חדשים של ההקלטות האלה מאושרת יחד איתן; הבחירה מוצגת לפני השמירה וניתן לבטלה.
 */
export function selectAllSafe(
  plan: OnboardingPlan,
  decisions: OnboardingDecisions,
): OnboardingDecisions {
  const approvedParticipants = new Set(decisions.approvedParticipants);
  const approvedSessions = new Set(decisions.approvedSessions);
  const selected = new Set(decisions.selected);
  for (const group of plan.participants) {
    for (const session of group.sessions) {
      const safe = session.recordings.filter((entry) => entry.safe);
      if (safe.length === 0) continue;
      if (group.match.kind === 'new') approvedParticipants.add(group.match.code);
      if (session.existingOnDate.length === 0) approvedSessions.add(session.key);
      for (const entry of safe) selected.add(cloudIdKey(entry.recording.cloudId));
    }
  }
  return { ...decisions, approvedParticipants, approvedSessions, selected };
}

/** מוסיף או מסיר מפתח מקבוצה, ללא שינוי של המקור. */
export function toggleKey(set: ReadonlySet<string>, key: string, on: boolean): Set<string> {
  const next = new Set(set);
  if (on) next.add(key);
  else next.delete(key);
  return next;
}

/** קובע או מסיר ערך במפה, ללא שינוי של המקור. */
export function setMapValue(
  map: ReadonlyMap<string, string>,
  key: string,
  value: string | null,
): Map<string, string> {
  const next = new Map(map);
  if (value === null) next.delete(key);
  else next.set(key, value);
  return next;
}

interface SyncUnit {
  participant:
    | { kind: 'existing'; childId: string }
    | { kind: 'create'; code: string };
  /**
   * `dateOverride` – הניסוי הקיים אינו שמור בתאריך ההקלטות (ללא תאריך או בתאריך אחר).
   * השרת בודק את התאריך רק בשיוך שאינו ידני, ולכן ההקלטות נשלחות כשיוך מפורש
   * לניסוי היחיד של הנבדק/ת.
   */
  session:
    | { kind: 'existing'; sessionId: string; dateOverride: boolean }
    | { kind: 'create'; localDate: IsoDate };
  recordings: OnboardingRecording[];
}

function listSyncUnits(plan: OnboardingPlan): SyncUnit[] {
  const units: SyncUnit[] = [];
  for (const group of plan.participants) {
    const participant =
      group.resolution.kind === 'existing'
        ? ({ kind: 'existing', childId: group.resolution.childId } as const)
        : group.resolution.kind === 'create'
          ? ({ kind: 'create', code: group.resolution.code } as const)
          : null;
    if (participant === null) continue;
    for (const session of group.sessions) {
      const recordings = session.recordings.filter((entry) => entry.selected);
      if (recordings.length === 0) continue;
      const target =
        session.resolution.kind === 'existing'
          ? ({
              kind: 'existing',
              sessionId: session.resolution.sessionId,
              dateOverride: session.resolution.storedDate !== 'same',
            } as const)
          : session.resolution.kind === 'create'
            ? ({ kind: 'create', localDate: session.resolution.localDate } as const)
            : null;
      if (target === null) continue;
      units.push({ participant, session: target, recordings });
    }
  }
  return units;
}

/**
 * מחלק את ההקלטות שנבחרו לבקשות סנכרון של עד 25 הקלטות, לפי נבדק/ת, מפגש וסדר
 * כרונולוגי. כל בקשה עומדת בפני עצמה: נבדק/ת או מפגש חדשים מופיעים בכל בקשה שבה
 * יש להם הקלטות, והשרת משתמש ברשומה שנוצרה בבקשה קודמת (קוד זהה, מפגש יחיד
 * באותו תאריך). מספרי הצמדים לנבדקים חדשים מוקצים פעם אחת מול הנתונים הנוכחיים.
 */
export function buildSyncBatches(
  dataset: StudyDataset,
  plan: OnboardingPlan,
): RecordingSyncRequest[] {
  const allocateDyad = createDyadNumberAllocator(dataset);
  const dyadByCode = new Map<string, string>();
  const dyadOf = (code: string) => {
    const existing = dyadByCode.get(code);
    if (existing) return existing;
    const dyadCode = `RL-D-${allocateDyad()}`;
    dyadByCode.set(code, dyadCode);
    return dyadCode;
  };

  const batches: RecordingSyncRequest[] = [];
  let current: RecordingSyncRequest = { participants: [], sessions: [], recordings: [] };
  let participantRefs = new Map<string, string>();
  let sessionRefs = new Map<SyncUnit, string>();
  const flush = () => {
    if (current.recordings.length > 0) batches.push(current);
    current = { participants: [], sessions: [], recordings: [] };
    participantRefs = new Map();
    sessionRefs = new Map();
  };

  for (const unit of listSyncUnits(plan)) {
    for (const entry of unit.recordings) {
      if (current.recordings.length >= SYNC_BATCH_LIMIT) flush();
      let session: SyncTarget;
      if (unit.session.kind === 'existing') {
        session = { id: unit.session.sessionId };
      } else {
        let ref = sessionRefs.get(unit);
        if (ref === undefined) {
          let participant: SyncTarget;
          if (unit.participant.kind === 'existing') {
            participant = { id: unit.participant.childId };
          } else {
            const { code } = unit.participant;
            let participantRef = participantRefs.get(code);
            if (participantRef === undefined) {
              participantRef = `p${String(participantRefs.size + 1)}`;
              participantRefs.set(code, participantRef);
              current.participants.push({ ref: participantRef, code, dyadCode: dyadOf(code) });
            }
            participant = { ref: participantRef };
          }
          ref = `s${String(sessionRefs.size + 1)}`;
          sessionRefs.set(unit, ref);
          current.sessions.push({ ref, participant, localDate: unit.session.localDate });
        }
        session = { ref };
      }
      current.recordings.push({
        recordingId: cloudIdKey(entry.recording.cloudId),
        session,
        manual: entry.manual || (unit.session.kind === 'existing' && unit.session.dateOverride),
      });
    }
  }
  flush();
  return batches;
}

/**
 * מצב ההדגמה: בונה את אותם שינויים שהשרת שומר, כאצווה אחת למאגר המקומי. נבדק/ת
 * חדש/ה – קוד בלבד (מין לא ידוע, ללא חשיפה לשפות, ללא תאריך רישום) והורה מלווה;
 * מפגש חדש – התקיים, בתאריך ההקלטות, השתתפות לא ידועה ושלושה תנאים ללא נתונים;
 * הקלטה – ללא תנאי (ממתינה לסיווג), זמינה או בהעברה, טרם נבדקה.
 */
export function buildOnboardingChanges(dataset: StudyDataset, plan: OnboardingPlan): DatasetChanges {
  const allocateDyad = createDyadNumberAllocator(dataset);
  const allocateSession = createIdAllocator(
    'S',
    4,
    dataset.sessions.map((session) => session.id),
  );
  const allocateCondition = createIdAllocator(
    'X',
    4,
    dataset.conditions.map((condition) => condition.id),
  );
  const allocateRecording = createIdAllocator(
    'R',
    4,
    dataset.recordings.map((recording) => recording.id),
  );
  const participants: Participant[] = [];
  const sessions: Session[] = [];
  const conditions: ExperimentalCondition[] = [];
  const recordings: Recording[] = [];
  const childIdByCode = new Map<string, string>();
  const sessionIdByUnit = new Map<string, string>();
  const nextSequence = new Map<string, number>();

  const sequenceFor = (childId: string) => {
    const known = nextSequence.get(childId);
    const sequence =
      known ??
      Math.max(
        0,
        ...dataset.sessions
          .filter((session) => session.childId === childId)
          .map((session) => session.sequence),
      ) + 1;
    nextSequence.set(childId, sequence + 1);
    return sequence;
  };

  for (const unit of listSyncUnits(plan)) {
    let childId: string;
    if (unit.participant.kind === 'existing') {
      childId = unit.participant.childId;
    } else {
      const { code } = unit.participant;
      const known = childIdByCode.get(code);
      if (known) {
        childId = known;
      } else {
        const [child, caregiver] = buildDyad(allocateDyad(), { ...createChildDraft(null), code });
        participants.push(
          { ...child, status: CREATED_PARTICIPANT_STATUS },
          { ...caregiver, status: CREATED_PARTICIPANT_STATUS },
        );
        childIdByCode.set(code, child.id);
        childId = child.id;
      }
    }

    let sessionId: string;
    if (unit.session.kind === 'existing') {
      sessionId = unit.session.sessionId;
    } else {
      const unitKey = `${childId}|${unit.session.localDate}`;
      const known = sessionIdByUnit.get(unitKey);
      if (known) {
        sessionId = known;
      } else {
        sessionId = allocateSession();
        sessionIdByUnit.set(unitKey, sessionId);
        sessions.push({
          id: sessionId,
          childId,
          sequence: sequenceFor(childId),
          status: 'completed',
          experimentDate: unit.session.localDate,
          ageMonths: null,
          researcherId: null,
          protocolVersion: null,
          assignedOrder: null,
          participation: 'unknown',
          completionReason: null,
          interruptionReasons: [],
        });
        conditions.push(...createUnobservedConditions(sessionId, allocateCondition));
      }
    }

    for (const entry of unit.recordings) {
      const { recording } = entry;
      recordings.push({
        id: allocateRecording(),
        pupilCloudId: recording.cloudId,
        sessionId,
        conditionId: null,
        durationSeconds: recording.durationSeconds,
        recordedAt: recording.recordedAt,
        availability: recording.availability === 'upload_incomplete' ? 'pending_transfer' : 'available',
        qualityReview: 'not_reviewed',
        mapping: 'not_started',
        aoiAnnotation: 'not_started',
        qualityFlags: [],
        // הספר והשפה נקבעים בסקירה ידנית לאחר הצפייה בווידאו (שלב 10B.1).
        classificationStatus: 'pending',
        observedStoryId: null,
        observedPrintedLanguage: null,
      });
    }
  }

  const changes: DatasetChanges = { recordings };
  if (participants.length > 0) changes.participants = participants;
  if (sessions.length > 0) {
    changes.sessions = sessions;
    changes.conditions = conditions;
  }
  return changes;
}

/** מספר ההפניות להקלטות במחקר שמזהה Pupil Cloud שלהן תועד, ושלא. ללא רשומות בארכיון. */
export function countCloudLinks(dataset: StudyDataset): { linked: number; unlinked: number } {
  const { recordings } = excludeArchived(dataset);
  const linked = recordings.filter((recording) => recording.pupilCloudId !== null).length;
  return { linked, unlinked: recordings.length - linked };
}

/** הקלטות במחקר שטרם שויכו לתנאי (ספר ושפה): ממתינות לסיווג. ללא רשומות בארכיון. */
export function countUnclassifiedRecordings(dataset: StudyDataset): number {
  return excludeArchived(dataset).recordings.filter((recording) => recording.conditionId === null)
    .length;
}
