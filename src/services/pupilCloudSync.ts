import type {
  ChildParticipant,
  DatasetChanges,
  PupilCloudRecordingCandidate,
  Recording,
  StudyDataset,
  SyncDecision,
  SyncPreviewCategory,
  SyncPreviewItem,
  SyncPreviewReason,
} from '../models';
import { excludeArchived } from './archive';
import { createIdAllocator } from './ids';
import { listChildren } from './participants';

/**
 * שם התצוגה של פרויקט המחקר ב-Pupil Cloud. הפרויקט מזוהה בצד השרת לפי המזהה שלו
 * (`PUPIL_PROJECT_ID`); השם מוצג בממשק ומשמש בשרת כבדיקת עקביות בלבד.
 */
export const PUPIL_CLOUD_PROJECT_NAME = 'daniel test';

/** הפרש משך (בשניות) שמתחתיו שתי הקלטות נחשבות שוות לצורך זיהוי כפילות או סתירה. */
export const DURATION_TOLERANCE_SECONDS = 1;

/** סדר הקטגוריות בתצוגה המקדימה: מה שדורש החלטה קודם. */
export const SYNC_PREVIEW_CATEGORIES: readonly SyncPreviewCategory[] = [
  'new',
  'ambiguous',
  'unmatched_participant',
  'metadata_conflict',
  'duplicate',
  'linked',
];

/**
 * מפתח להשוואה רופפת של קודים: אותיות גדולות וללא אפסים מובילים. משמש **רק** לזיהוי
 * קודים דומים כדי לסמן עמימות – לעולם לא לשיוך. השיוך נעשה בהשוואה מדויקת בלבד.
 */
function looseKey(code: string): string {
  return code.toUpperCase().replace(/^0+(?=\d)/, '');
}

type ParticipantResolution =
  | { kind: 'exact'; child: ChildParticipant }
  | { kind: 'ambiguous'; reasons: SyncPreviewReason[]; codes: string[] }
  | { kind: 'none'; reason: SyncPreviewReason };

/**
 * מאתר את הנבדק/ת לפי התווית שבהקלטה. התאמה מתקבלת רק כאשר הקוד זהה תו לתו
 * ואין במחקר קוד דומה (הבדל באותיות גדולות/קטנות, באפסים מובילים או בסיומת תאומים).
 */
function resolveParticipant(
  children: readonly ChildParticipant[],
  label: string | null,
): ParticipantResolution {
  if (label === null || label === '') return { kind: 'none', reason: 'participant_label_missing' };
  const key = looseKey(label);
  const exact = children.filter((child) => child.code === label);
  const reasons = new Set<SyncPreviewReason>();
  const similar: ChildParticipant[] = [];

  for (const child of children) {
    if (child.code === label) continue;
    const childKey = looseKey(child.code);
    if (childKey === key) {
      similar.push(child);
      reasons.add(
        child.code.toUpperCase() === label.toUpperCase()
          ? 'code_differs_by_case'
          : 'code_differs_by_leading_zeros',
      );
    } else if (
      childKey.length === key.length + 1 &&
      childKey.startsWith(key) &&
      /[A-Z]$/.test(childKey)
    ) {
      // תווית ללא סיומת, כאשר במחקר יש תאומים עם סיומת (007 מול 007A ו-007B).
      similar.push(child);
      reasons.add('twin_suffix_missing');
    }
  }

  if (exact.length === 1 && similar.length === 0 && exact[0]) {
    return { kind: 'exact', child: exact[0] };
  }
  if (exact.length + similar.length === 0) return { kind: 'none', reason: 'participant_not_found' };
  return {
    kind: 'ambiguous',
    reasons: [...reasons],
    codes: [...exact, ...similar].map((child) => child.code),
  };
}

function durationsMatch(a: number | null, b: number | null): boolean {
  return a !== null && b !== null && Math.abs(a - b) <= DURATION_TOLERANCE_SECONDS;
}

interface Lookup {
  children: ChildParticipant[];
  childById: Map<string, ChildParticipant>;
  dataset: StudyDataset;
  recordingsByCloudId: Map<string, Recording[]>;
}

/**
 * מפתח ההשוואה של מזהה Pupil Cloud. המזהים הם UUID, ומיגרציה 0006 משווה אותם
 * ללא הבחנה בין אותיות גדולות לקטנות – ולכן גם התצוגה המקדימה.
 */
export function cloudIdKey(cloudId: string): string {
  return cloudId.toLowerCase();
}

function createLookup(source: StudyDataset): Lookup {
  const dataset = excludeArchived(source);
  const children = listChildren(dataset.participants);
  const recordingsByCloudId = new Map<string, Recording[]>();
  for (const recording of dataset.recordings) {
    if (recording.pupilCloudId === null) continue;
    const cloudKey = cloudIdKey(recording.pupilCloudId);
    recordingsByCloudId.set(cloudKey, [...(recordingsByCloudId.get(cloudKey) ?? []), recording]);
  }
  return {
    children,
    childById: new Map(children.map((child) => [child.id, child])),
    dataset,
    recordingsByCloudId,
  };
}

type ItemBody = Omit<SyncPreviewItem, 'key' | 'candidate'>;

function item(
  category: SyncPreviewCategory,
  reasons: SyncPreviewReason[],
  extra: Partial<Omit<ItemBody, 'category' | 'reasons'>> = {},
): ItemBody {
  return {
    category,
    reasons,
    match: extra.match ?? null,
    existingRecordingId: extra.existingRecordingId ?? null,
    possibleCodes: extra.possibleCodes ?? [],
  };
}

/** הקלטה שכבר מקושרת: האם הפרטים בענן תואמים את הרשומה במחקר. */
function compareLinked(
  lookup: Lookup,
  candidate: PupilCloudRecordingCandidate,
  linked: readonly Recording[],
): ItemBody {
  const [recording] = linked;
  if (!recording) return item('new', []);
  if (linked.length > 1) {
    return item('duplicate', ['already_linked', 'matches_existing_recording'], {
      existingRecordingId: recording.id,
    });
  }
  const session = lookup.dataset.sessions.find((entry) => entry.id === recording.sessionId);
  const child = session ? lookup.childById.get(session.childId) : undefined;
  const condition =
    recording.conditionId === null
      ? undefined
      : lookup.dataset.conditions.find((entry) => entry.id === recording.conditionId);

  const conflicts: SyncPreviewReason[] = [];
  if (candidate.participantLabel !== null && child && candidate.participantLabel !== child.code) {
    conflicts.push('participant_differs');
  }
  if (
    candidate.recordedOn !== null &&
    session?.experimentDate != null &&
    candidate.recordedOn !== session.experimentDate
  ) {
    conflicts.push('date_differs');
  }
  if (candidate.conditionType !== null && condition && candidate.conditionType !== condition.type) {
    conflicts.push('condition_differs');
  }
  if (
    candidate.durationSeconds !== null &&
    recording.durationSeconds !== null &&
    !durationsMatch(candidate.durationSeconds, recording.durationSeconds)
  ) {
    conflicts.push('duration_differs');
  }
  return conflicts.length > 0
    ? item('metadata_conflict', conflicts, { existingRecordingId: recording.id })
    : item('linked', ['already_linked'], { existingRecordingId: recording.id });
}

/** הקלטה שאינה מקושרת: איתור הנבדק/ת, המפגש והתנאי בהתאמה מדויקת בלבד. */
function matchUnlinked(lookup: Lookup, candidate: PupilCloudRecordingCandidate): ItemBody {
  const participant = resolveParticipant(lookup.children, candidate.participantLabel);
  if (participant.kind === 'none') return item('unmatched_participant', [participant.reason]);
  if (participant.kind === 'ambiguous') {
    return item('ambiguous', participant.reasons, { possibleCodes: participant.codes });
  }
  const { child } = participant;
  const possibleCodes = [child.code];

  if (candidate.recordedOn === null) {
    return item('ambiguous', ['recording_date_missing'], { possibleCodes });
  }
  const sessions = lookup.dataset.sessions.filter(
    (session) => session.childId === child.id && session.experimentDate === candidate.recordedOn,
  );
  const [session] = sessions;
  if (!session) return item('ambiguous', ['no_session_on_date'], { possibleCodes });
  if (sessions.length > 1) return item('ambiguous', ['several_sessions_on_date'], { possibleCodes });

  if (candidate.conditionType === null) {
    return item('ambiguous', ['condition_not_tagged'], { possibleCodes });
  }
  const condition = lookup.dataset.conditions.find(
    (entry) => entry.sessionId === session.id && entry.type === candidate.conditionType,
  );
  if (!condition) return item('ambiguous', ['condition_not_in_session'], { possibleCodes });

  const existing = lookup.dataset.recordings.filter(
    (recording) => recording.conditionId === condition.id,
  );
  const sameDuration = existing.find((recording) =>
    durationsMatch(recording.durationSeconds, candidate.durationSeconds),
  );
  if (sameDuration) {
    return item('duplicate', ['matches_existing_recording'], {
      existingRecordingId: sameDuration.id,
      possibleCodes,
    });
  }
  return item(
    'new',
    existing.length > 0 ? ['exact_match', 'condition_has_other_recordings'] : ['exact_match'],
    {
      match: {
        childId: child.id,
        participantCode: child.code,
        sessionId: session.id,
        conditionId: condition.id,
      },
      possibleCodes,
    },
  );
}

/**
 * מסווג את ההקלטות שנמצאו ב-Pupil Cloud מול נתוני המחקר. הפונקציה אינה משנה
 * דבר: היא מציעה בלבד. רק פריט "חדש" – התאמה מדויקת וחד־משמעית – ניתן לאישור.
 */
export function buildSyncPreview(
  dataset: StudyDataset,
  candidates: readonly PupilCloudRecordingCandidate[],
): SyncPreviewItem[] {
  const lookup = createLookup(dataset);
  const seen = new Set<string>();
  return candidates.map((candidate, index) => {
    const key = `${candidate.cloudId}#${String(index)}`;
    const cloudKey = cloudIdKey(candidate.cloudId);
    const repeated = seen.has(cloudKey);
    seen.add(cloudKey);
    const linked = lookup.recordingsByCloudId.get(cloudKey);
    const body: ItemBody = repeated
      ? item('duplicate', ['repeated_in_listing'])
      : linked
        ? compareLinked(lookup, candidate, linked)
        : matchUnlinked(lookup, candidate);
    return { key, candidate, ...body };
  });
}

export function isApprovable(previewItem: SyncPreviewItem): boolean {
  return previewItem.category === 'new' && previewItem.match !== null;
}

export function countByCategory(
  items: readonly SyncPreviewItem[],
): Record<SyncPreviewCategory, number> {
  const counts: Record<SyncPreviewCategory, number> = {
    new: 0,
    linked: 0,
    duplicate: 0,
    unmatched_participant: 0,
    ambiguous: 0,
    metadata_conflict: 0,
  };
  for (const entry of items) counts[entry.category] += 1;
  return counts;
}

/** מפתחות הפריטים שאושרו ועדיין ניתנים לאישור. */
export function listApprovedKeys(
  items: readonly SyncPreviewItem[],
  decisions: ReadonlyMap<string, SyncDecision>,
): string[] {
  return items
    .filter((entry) => isApprovable(entry) && decisions.get(entry.key) === 'approved')
    .map((entry) => entry.key);
}

export type SyncPlan =
  | { ok: true; changes: DatasetChanges; recordingIds: string[]; cloudIds: string[] }
  | { ok: false; reason: 'nothing_approved' | 'preview_outdated' };

/**
 * בונה את הפניות ההקלטה לפריטים שאושרו. ההתאמה מחושבת מחדש מול הנתונים העדכניים:
 * אם פריט שאושר אינו עוד "חדש" (למשל קושר בינתיים), לא נשמר דבר.
 *
 * ההפניה נוצרת כזמינה (הקובץ נמצא ב-Pupil Cloud), טרם נבדקה, והמיפוי וסימון אזורי
 * העניין טרם התחילו. דבר אחר אינו מוסק.
 */
export function buildSyncChanges(
  dataset: StudyDataset,
  candidates: readonly PupilCloudRecordingCandidate[],
  approvedKeys: readonly string[],
): SyncPlan {
  if (approvedKeys.length === 0) return { ok: false, reason: 'nothing_approved' };
  const preview = buildSyncPreview(dataset, candidates);
  const byKey = new Map(preview.map((entry) => [entry.key, entry]));
  const approved = approvedKeys.map((key) => byKey.get(key));
  if (approved.some((entry) => !entry || !isApprovable(entry))) {
    return { ok: false, reason: 'preview_outdated' };
  }

  const nextId = createIdAllocator(
    'R',
    4,
    dataset.recordings.map((recording) => recording.id),
  );
  const recordings: Recording[] = [];
  for (const entry of approved) {
    if (!entry?.match) continue;
    recordings.push({
      id: nextId(),
      pupilCloudId: entry.candidate.cloudId,
      sessionId: entry.match.sessionId,
      conditionId: entry.match.conditionId,
      durationSeconds: entry.candidate.durationSeconds,
      availability: 'available',
      qualityReview: 'not_reviewed',
      mapping: 'not_started',
      aoiAnnotation: 'not_started',
      qualityFlags: [],
    });
  }
  return {
    ok: true,
    changes: { recordings },
    recordingIds: recordings.map((recording) => recording.id),
    cloudIds: recordings.flatMap((recording) =>
      recording.pupilCloudId === null ? [] : [recording.pupilCloudId],
    ),
  };
}

/** מספר ההפניות להקלטות במחקר שמזהה Pupil Cloud שלהן תועד, ושלא. ללא רשומות בארכיון. */
export function countCloudLinks(dataset: StudyDataset): { linked: number; unlinked: number } {
  const { recordings } = excludeArchived(dataset);
  const linked = recordings.filter((recording) => recording.pupilCloudId !== null).length;
  return { linked, unlinked: recordings.length - linked };
}
