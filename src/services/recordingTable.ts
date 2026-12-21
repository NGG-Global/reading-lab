import type {
  AoiAnnotationStatus,
  ClassificationStatus,
  ConditionType,
  IsoDate,
  MappingStatus,
  PrintedLanguage,
  PupilCloudLinkStatus,
  QualityFlag,
  QualityReviewStatus,
  RecordingAvailability,
  RecordingGrouping,
  RecordingRowScope,
  StoryId,
  StudyDataset,
} from '../models';
import { codeCollator } from '../utils/collation';
import { recordedAtInstant, researchLocalTime } from '../utils/researchTime';
import { excludeArchived } from './archive';
import { buildExperimentDates } from './experimentDate';
import { listChildren } from './participants';
import { buildSessionConditionOverview, findConditionsMissingRecordings } from './sessionConditions';
import { CONDITION_TYPES } from './studyProtocol';

/*
 * טבלת ההקלטות. שורה אחת לכל הפניה להקלטה, ובנוסף – לבקשת המשתמש – שורה לכל תנאי
 * שהוצג במפגש שהתקיים ואין לו קובץ הקלטה זמין. שורת "חסרה" אינה הקלטה: אין לה
 * זמינות, סטטוסים או משך, והיא אינה נספרת כהקלטה.
 */

export type RecordingRowKind = 'recording' | 'missing';

export interface RecordingRow {
  /** מפתח יציב לשורה: מזהה ההקלטה, או `missing:` ומזהה התנאי. */
  key: string;
  kind: RecordingRowKind;
  /** `null` בשורת "חסרה". */
  recordingId: string | null;
  childId: string;
  participantCode: string;
  sessionId: string;
  sessionSequence: number;
  experimentDate: IsoDate | null;
  /** `null` – ההקלטה טרם שויכה לתנאי. */
  conditionId: string | null;
  conditionType: ConditionType | null;
  storyId: StoryId | null;
  printedLanguage: PrintedLanguage | null;
  presentationOrder: number | null;
  durationSeconds: number | null;
  /** מועד תחילת ההקלטה כפי שהתקבל מ-Pupil Cloud (RFC 3339), או `null`. */
  recordedAt: string | null;
  /** תאריך ושעת ההתחלה המקומיים (Asia/Jerusalem), שנגזרו מ-`recordedAt`. */
  startDate: IsoDate | null;
  startTime: string | null;
  /** תוצאת סקירת הסיווג (שלב 10B.1); `null` בשורת "חסרה". */
  classification: ClassificationStatus | null;
  availability: RecordingAvailability | null;
  qualityReview: QualityReviewStatus | null;
  mapping: MappingStatus | null;
  aoiAnnotation: AoiAnnotationStatus | null;
  qualityFlags: QualityFlag[];
  pupilCloud: PupilCloudLinkStatus | null;
  /** מזהה ההקלטה ב-Pupil Cloud, כפי שתועד; משמש לחיפוש ואינו מוצג בטבלה. */
  pupilCloudId: string | null;
  /** בשורת "חסרה": מספר ההפניות לתנאי שהקובץ שלהן אינו זמין (חסר, פגום, בהעברה). */
  unavailableReferences: number;
  /**
   * בשורת "חסרה": מספר ההקלטות במפגש שאינן משויכות לתנאי ואינן קטעי בדיקה. ייתכן
   * שאחת מהן שייכת לתנאי, ולכן השורה מציינת זאת – בלי לשייך אותה אוטומטית.
   */
  unclassifiedInSession: number;
}

/**
 * בונה את שורות הטבלה מנתוני המחקר, ללא נבדקים שהועברו לארכיון.
 * שורות "חסרה" מחושבות כמו המדד בלוח הבקרה: תנאי שהוצג (מלא או חלקי) במפגש
 * שהתקיים, ואין לו אף הקלטה זמינה.
 */
export function buildRecordingRows(source: StudyDataset): RecordingRow[] {
  const dataset = excludeArchived(source);
  const children = new Map(listChildren(dataset.participants).map((child) => [child.id, child]));
  const sessions = new Map(dataset.sessions.map((session) => [session.id, session]));
  const conditions = new Map(dataset.conditions.map((condition) => [condition.id, condition]));
  // תאריך הניסוי הוא תאריך ההקלטה המוקדמת של המפגש (בשעון ירושלים), לא תאריך שהוזן.
  const experimentDates = buildExperimentDates(dataset);
  const rows: RecordingRow[] = [];
  const unclassifiedBySession = new Map<string, number>();
  for (const recording of dataset.recordings) {
    if (recording.conditionId !== null || recording.classificationStatus === 'test_clip') continue;
    unclassifiedBySession.set(
      recording.sessionId,
      (unclassifiedBySession.get(recording.sessionId) ?? 0) + 1,
    );
  }

  for (const recording of dataset.recordings) {
    const session = sessions.get(recording.sessionId);
    const child = session ? children.get(session.childId) : undefined;
    if (!session || !child) continue;
    const condition = recording.conditionId === null ? undefined : conditions.get(recording.conditionId);
    const start = researchLocalTime(recording.recordedAt);
    rows.push({
      key: recording.id,
      kind: 'recording',
      recordingId: recording.id,
      childId: child.id,
      participantCode: child.code,
      sessionId: session.id,
      sessionSequence: session.sequence,
      experimentDate: experimentDates.get(session.id)?.date ?? null,
      conditionId: condition?.id ?? null,
      conditionType: condition?.type ?? null,
      storyId: condition?.storyId ?? null,
      printedLanguage: condition?.printedLanguage ?? null,
      presentationOrder: condition?.presentationOrder ?? null,
      durationSeconds: recording.durationSeconds,
      recordedAt: recording.recordedAt,
      startDate: start?.date ?? null,
      startTime: start?.time ?? null,
      classification: recording.classificationStatus,
      availability: recording.availability,
      qualityReview: recording.qualityReview,
      mapping: recording.mapping,
      aoiAnnotation: recording.aoiAnnotation,
      qualityFlags: [...recording.qualityFlags],
      pupilCloud: recording.pupilCloudId === null ? 'not_linked' : 'linked',
      pupilCloudId: recording.pupilCloudId,
      unavailableReferences: 0,
      unclassifiedInSession: 0,
    });
  }

  for (const session of dataset.sessions) {
    if (session.status !== 'completed') continue;
    const child = children.get(session.childId);
    if (!child) continue;
    const overview = buildSessionConditionOverview(session, dataset.conditions, dataset.recordings);
    for (const slot of findConditionsMissingRecordings(overview)) {
      const { condition } = slot;
      if (!condition) continue;
      rows.push({
        key: `missing:${condition.id}`,
        kind: 'missing',
        recordingId: null,
        childId: child.id,
        participantCode: child.code,
        sessionId: session.id,
        sessionSequence: session.sequence,
        experimentDate: experimentDates.get(session.id)?.date ?? null,
        conditionId: condition.id,
        conditionType: condition.type,
        storyId: condition.storyId,
        printedLanguage: condition.printedLanguage,
        presentationOrder: condition.presentationOrder,
        durationSeconds: null,
        recordedAt: null,
        startDate: null,
        startTime: null,
        classification: null,
        availability: null,
        qualityReview: null,
        mapping: null,
        aoiAnnotation: null,
        qualityFlags: [],
        pupilCloud: null,
        pupilCloudId: null,
        unavailableReferences: slot.recordings.length,
        unclassifiedInSession: unclassifiedBySession.get(session.id) ?? 0,
      });
    }
  }
  return rows;
}

// -----------------------------------------------------------------------------
// סינון

/** ערך מסנן לתנאי, לשפה או לסיפור שלא תועדו. */
export const NOT_RECORDED = 'not_recorded';

export interface RecordingFilters {
  /** חלק מקוד הנבדק, ממזהה ההקלטה או ממזהה Pupil Cloud (ללא הבחנה בין אותיות גדולות לקטנות). */
  search: string;
  scope: RecordingRowScope;
  conditionTypes: (ConditionType | typeof NOT_RECORDED)[];
  printedLanguages: (PrintedLanguage | typeof NOT_RECORDED)[];
  stories: StoryId[];
  /** תוצאת סקירת הסיווג; "ממתינות לסיווג" הן הקלטות שטרם נסקרו. */
  classification: ClassificationStatus[];
  availability: RecordingAvailability[];
  qualityReview: QualityReviewStatus[];
  mapping: MappingStatus[];
  aoiAnnotation: AoiAnnotationStatus[];
  pupilCloud: PupilCloudLinkStatus[];
  /** הקלטות שסומן להן לפחות אחד מהדגלים. */
  qualityFlags: QualityFlag[];
  /** טווח משך בשניות. כשמוגדר גבול, הקלטות שמשכן לא ידוע אינן מוצגות. */
  durationMinSeconds: number | null;
  durationMaxSeconds: number | null;
}

export const EMPTY_RECORDING_FILTERS: RecordingFilters = {
  search: '',
  scope: 'recordings',
  conditionTypes: [],
  printedLanguages: [],
  stories: [],
  classification: [],
  availability: [],
  qualityReview: [],
  mapping: [],
  aoiAnnotation: [],
  pupilCloud: [],
  qualityFlags: [],
  durationMinSeconds: null,
  durationMaxSeconds: null,
};

/** מספר המסננים הפעילים (ללא החיפוש וללא היקף השורות). */
export function countActiveRecordingFilters(filters: RecordingFilters): number {
  const lists = [
    filters.conditionTypes,
    filters.printedLanguages,
    filters.stories,
    filters.classification,
    filters.availability,
    filters.qualityReview,
    filters.mapping,
    filters.aoiAnnotation,
    filters.pupilCloud,
    filters.qualityFlags,
  ];
  const durationActive = filters.durationMinSeconds !== null || filters.durationMaxSeconds !== null;
  return lists.filter((list) => list.length > 0).length + (durationActive ? 1 : 0);
}

function matchesList<T>(selected: readonly T[], value: T | null, missingValue?: T): boolean {
  if (selected.length === 0) return true;
  if (value === null) return missingValue !== undefined && selected.includes(missingValue);
  return selected.includes(value);
}

/** מסנני הסטטוס חלים על הקלטות בלבד: לשורת "חסרה" אין סטטוסים. */
function hasRecordingOnlyCriteria(filters: RecordingFilters): boolean {
  return (
    filters.classification.length > 0 ||
    filters.availability.length > 0 ||
    filters.qualityReview.length > 0 ||
    filters.mapping.length > 0 ||
    filters.aoiAnnotation.length > 0 ||
    filters.pupilCloud.length > 0 ||
    filters.qualityFlags.length > 0 ||
    filters.durationMinSeconds !== null ||
    filters.durationMaxSeconds !== null
  );
}

export function filterRecordingRows(
  rows: readonly RecordingRow[],
  filters: RecordingFilters,
): RecordingRow[] {
  const search = filters.search.trim().toLowerCase();
  const recordingOnly = hasRecordingOnlyCriteria(filters);
  return rows.filter((row) => {
    if (filters.scope === 'recordings' && row.kind !== 'recording') return false;
    if (filters.scope === 'missing' && row.kind !== 'missing') return false;
    if (row.kind === 'missing' && recordingOnly) return false;
    if (search !== '') {
      const haystack = [row.participantCode, row.recordingId ?? '', row.pupilCloudId ?? ''];
      if (!haystack.some((value) => value.toLowerCase().includes(search))) return false;
    }
    if (!matchesList(filters.conditionTypes, row.conditionType, NOT_RECORDED)) return false;
    if (!matchesList(filters.printedLanguages, row.printedLanguage, NOT_RECORDED)) return false;
    if (!matchesList(filters.stories, row.storyId)) return false;
    if (!matchesList(filters.classification, row.classification)) return false;
    if (!matchesList(filters.availability, row.availability)) return false;
    if (!matchesList(filters.qualityReview, row.qualityReview)) return false;
    if (!matchesList(filters.mapping, row.mapping)) return false;
    if (!matchesList(filters.aoiAnnotation, row.aoiAnnotation)) return false;
    if (!matchesList(filters.pupilCloud, row.pupilCloud)) return false;
    if (
      filters.qualityFlags.length > 0 &&
      !row.qualityFlags.some((flag) => filters.qualityFlags.includes(flag))
    ) {
      return false;
    }
    // משך לא ידוע אינו אפס: כשמוגדר טווח, הוא אינו נכלל בו.
    if (filters.durationMinSeconds !== null || filters.durationMaxSeconds !== null) {
      if (row.durationSeconds === null) return false;
      if (filters.durationMinSeconds !== null && row.durationSeconds < filters.durationMinSeconds) {
        return false;
      }
      if (filters.durationMaxSeconds !== null && row.durationSeconds > filters.durationMaxSeconds) {
        return false;
      }
    }
    return true;
  });
}

// -----------------------------------------------------------------------------
// מיון

export type RecordingSortKey =
  | 'participant'
  | 'date'
  | 'start'
  | 'condition'
  | 'duration'
  | 'availability'
  | 'qualityReview'
  | 'mapping'
  | 'aoiAnnotation'
  | 'pupilCloud';

export interface RecordingSort {
  key: RecordingSortKey;
  direction: 'asc' | 'desc';
}

export const DEFAULT_RECORDING_SORT: RecordingSort = { key: 'participant', direction: 'asc' };

const AVAILABILITY_ORDER: readonly RecordingAvailability[] = [
  'available',
  'pending_transfer',
  'missing',
  'corrupted',
];
const QUALITY_ORDER: readonly QualityReviewStatus[] = [
  'not_reviewed',
  'requires_review',
  'approved',
  'unusable',
];
const MAPPING_ORDER: readonly MappingStatus[] = [
  'not_started',
  'in_progress',
  'completed',
  'failed',
  'not_applicable',
];
const AOI_ORDER: readonly AoiAnnotationStatus[] = [
  'not_started',
  'in_progress',
  'completed',
  'not_applicable',
];

function indexOrNull<T>(order: readonly T[], value: T | null): number | null {
  return value === null ? null : order.indexOf(value);
}

function sortValue(row: RecordingRow, key: RecordingSortKey): string | number | null {
  switch (key) {
    case 'participant':
      return row.participantCode;
    case 'date':
      return row.experimentDate;
    case 'start':
      return recordedAtInstant(row.recordedAt);
    case 'condition':
      return indexOrNull(CONDITION_TYPES, row.conditionType);
    case 'duration':
      return row.durationSeconds;
    case 'availability':
      return indexOrNull(AVAILABILITY_ORDER, row.availability);
    case 'qualityReview':
      return indexOrNull(QUALITY_ORDER, row.qualityReview);
    case 'mapping':
      return indexOrNull(MAPPING_ORDER, row.mapping);
    case 'aoiAnnotation':
      return indexOrNull(AOI_ORDER, row.aoiAnnotation);
    case 'pupilCloud':
      return row.pupilCloud === null ? null : row.pupilCloud === 'linked' ? 0 : 1;
  }
}

/** הסדר הטבעי: קוד נבדק, מספר מפגש, סוג התנאי, ואז שורת "חסרה" אחרי ההקלטות. */
function compareNatural(a: RecordingRow, b: RecordingRow): number {
  return (
    codeCollator.compare(a.participantCode, b.participantCode) ||
    a.sessionSequence - b.sessionSequence ||
    (a.conditionType === null ? 3 : CONDITION_TYPES.indexOf(a.conditionType)) -
      (b.conditionType === null ? 3 : CONDITION_TYPES.indexOf(b.conditionType)) ||
    (a.kind === b.kind ? 0 : a.kind === 'recording' ? -1 : 1) ||
    codeCollator.compare(a.key, b.key)
  );
}

/** ממיין שורות. ערך חסר מוצג תמיד בסוף, בכל כיוון מיון. */
export function sortRecordingRows(rows: readonly RecordingRow[], sort: RecordingSort): RecordingRow[] {
  const factor = sort.direction === 'asc' ? 1 : -1;
  return [...rows].sort((a, b) => {
    const left = sortValue(a, sort.key);
    const right = sortValue(b, sort.key);
    if (left === null || right === null) {
      if (left !== right) return left === null ? 1 : -1;
    } else if (typeof left === 'number' && typeof right === 'number') {
      if (left !== right) return (left - right) * factor;
    } else {
      const compared = codeCollator.compare(String(left), String(right));
      if (compared !== 0) return compared * factor;
    }
    return compareNatural(a, b);
  });
}

// -----------------------------------------------------------------------------
// קיבוץ

export type RecordingGroup =
  | { kind: 'participant'; key: string; childId: string; participantCode: string; rows: RecordingRow[] }
  | { kind: 'condition'; key: string; conditionType: ConditionType | null; rows: RecordingRow[] };

/**
 * מקבץ שורות ממוינות. סדר השורות בתוך כל קבוצה נשמר. קבוצות הנבדקים ממוינות לפי
 * הקוד; קבוצות התנאים לפי סדר התנאים הקבוע, והקלטות שלא שויכו לתנאי בסוף.
 */
export function groupRecordingRows(
  rows: readonly RecordingRow[],
  grouping: Exclude<RecordingGrouping, 'none'>,
): RecordingGroup[] {
  if (grouping === 'participant') {
    const groups = new Map<string, Extract<RecordingGroup, { kind: 'participant' }>>();
    for (const row of rows) {
      const group = groups.get(row.childId) ?? {
        kind: 'participant',
        key: `participant:${row.childId}`,
        childId: row.childId,
        participantCode: row.participantCode,
        rows: [],
      };
      group.rows.push(row);
      groups.set(row.childId, group);
    }
    return [...groups.values()].sort((a, b) => codeCollator.compare(a.participantCode, b.participantCode));
  }

  const order: (ConditionType | null)[] = [...CONDITION_TYPES, null];
  return order
    .map((conditionType): RecordingGroup => ({
      kind: 'condition',
      key: `condition:${conditionType ?? 'unassigned'}`,
      conditionType,
      rows: rows.filter((row) => row.conditionType === conditionType),
    }))
    .filter((group) => group.rows.length > 0);
}

// -----------------------------------------------------------------------------
// סיכום

export interface RecordingSummary {
  /** הפניות להקלטה (ללא תנאים חסרים). */
  total: number;
  available: number;
  /** הקלטות זמינות שטרם נבדקו או שדורשות בדיקה נוספת – כמו בלוח הבקרה. */
  pendingQualityReview: number;
  /** הקלטות זמינות שאושרו בבקרת האיכות. */
  approved: number;
  /** תנאים שהוצגו במפגש שהתקיים ואין להם קובץ זמין. אינם נספרים כהקלטות. */
  missingExpected: number;
  /** הקלטות זמינות ומאושרות שהמיפוי שלהן טרם התחיל – כמו בלוח הבקרה. */
  awaitingMapping: number;
  /** הקלטות ששויכו לנבדק ולמפגש וטרם נסקרו לסיווג – כמו בתור "ממתינות לסיווג". */
  awaitingClassification: number;
}

export function summarizeRecordingRows(rows: readonly RecordingRow[]): RecordingSummary {
  const recordings = rows.filter((row) => row.kind === 'recording');
  const available = recordings.filter((row) => row.availability === 'available');
  const approved = available.filter((row) => row.qualityReview === 'approved');
  return {
    total: recordings.length,
    available: available.length,
    pendingQualityReview: available.filter(
      (row) => row.qualityReview === 'not_reviewed' || row.qualityReview === 'requires_review',
    ).length,
    approved: approved.length,
    missingExpected: rows.filter((row) => row.kind === 'missing').length,
    awaitingMapping: approved.filter((row) => row.mapping === 'not_started').length,
    awaitingClassification: recordings.filter((row) => row.classification === 'pending').length,
  };
}

export type RecordingSummaryKey = keyof RecordingSummary;

/** המסנן שכל כרטיס סיכום מפעיל, כך שמספר השורות בטבלה תואם את המספר בכרטיס. */
export const RECORDING_SUMMARY_PRESETS: Record<RecordingSummaryKey, RecordingFilters> = {
  total: EMPTY_RECORDING_FILTERS,
  available: { ...EMPTY_RECORDING_FILTERS, availability: ['available'] },
  pendingQualityReview: {
    ...EMPTY_RECORDING_FILTERS,
    availability: ['available'],
    qualityReview: ['not_reviewed', 'requires_review'],
  },
  approved: { ...EMPTY_RECORDING_FILTERS, availability: ['available'], qualityReview: ['approved'] },
  missingExpected: { ...EMPTY_RECORDING_FILTERS, scope: 'missing' },
  awaitingMapping: {
    ...EMPTY_RECORDING_FILTERS,
    availability: ['available'],
    qualityReview: ['approved'],
    mapping: ['not_started'],
  },
  awaitingClassification: { ...EMPTY_RECORDING_FILTERS, classification: ['pending'] },
};
