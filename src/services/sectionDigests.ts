import type {
  ApprovalPart,
  FixationField,
  GazeCategory,
  GazeLabelAssignment,
  GazeTimeUnit,
  OnReferenceAssignment,
  PupilLabelAssignment,
} from '../models';
import { sha256Text } from '../utils/sha256';
import type { FixationRecord } from './gazeRecords';

/*
 * טביעות ה-SHA-256 של פרשנות מקטע (שלב 14). שלוש טביעות נפרדות, כדי שאפשר יהיה לדעת מה
 * ניתן לשחזר בלי לטעון שוב את הקבצים:
 *
 * - הקשר: ההקלטה, המפגש, התנאי, שפת ההדפסה, הילד/ה, מצב הסיווג, תמונת הייחוס ותוכנה
 *   וגרסת ה-AOI. מחושבת מחדש ממערך הנתונים בלבד.
 * - הגדרות: היחידות, מיפוי העמודות (כגיבוב של הכותרת) ושיוך התוויות (כגיבוב של התווית)
 *   במיפוי הכללי; התיקייה, הקבצים ושיוך התוויות בייצוא מקורי. מחושבת מחדש מהריצה
 *   השמורה בלבד, בלי הקבצים.
 * - נתונים: שורות הקיבוע כפי שפורשו – קטגוריה, סיבת הסגר, משך וזמנים. מחייבת את הקבצים.
 *
 * כל טביעה היא SHA-256 של מערך JSON עם תג גרסה, כך ששינוי בהגדרת הטביעה לעולם אינו
 * מתאים בטעות לטביעה ישנה.
 */

export interface ContextDigestInput {
  origin: 'mapped' | 'pupil';
  recordingId: string | null;
  sessionId: string | null;
  conditionId: string | null;
  printedLanguage: string | null;
  childId: string | null;
  classificationStatus: string | null;
  observedPrintedLanguage: string | null;
  referenceImageId: string | null;
  referenceImageSha256: string | null;
  aoiVersion: string;
}

export function contextDigest(input: ContextDigestInput): string {
  return sha256Text(
    JSON.stringify([
      'analysis-context-1',
      input.origin,
      input.recordingId,
      input.sessionId,
      input.conditionId,
      input.printedLanguage,
      input.childId,
      input.classificationStatus,
      input.observedPrintedLanguage,
      input.referenceImageId,
      input.referenceImageSha256,
      input.aoiVersion,
    ]),
  );
}

function byFirst<T extends readonly unknown[]>(entries: T[]): T[] {
  return entries.sort((a, b) => {
    const left = String(a[0]);
    const right = String(b[0]);
    return left < right ? -1 : left > right ? 1 : 0;
  });
}

export interface GenericConfigurationInput {
  durationUnit: GazeTimeUnit | null;
  startUnit: GazeTimeUnit | null;
  /** שדה → SHA-256 של כותרת העמודה. */
  fixationColumnShas: Partial<Record<FixationField, string>>;
  /** גיבובי ערכי התווית ועמודת "על תמונת הייחוס" שבמקטע, ממוינים וייחודיים. */
  labelSha256s: readonly string[];
  aoiAssignmentOf: (labelSha256: string) => GazeLabelAssignment | null;
  onReferenceAssignmentOf: (labelSha256: string) => OnReferenceAssignment | null;
}

export function genericConfigurationDigest(input: GenericConfigurationInput): string {
  return sha256Text(
    JSON.stringify([
      'analysis-configuration-1',
      'mapped',
      input.durationUnit,
      input.startUnit,
      byFirst(Object.entries(input.fixationColumnShas)),
      input.labelSha256s.map((sha) => [sha, input.aoiAssignmentOf(sha), input.onReferenceAssignmentOf(sha)]),
    ]),
  );
}

export interface PupilConfigurationInput {
  groupSha256: string;
  fileSha256s: readonly string[];
  labelSha256s: readonly string[];
  assignmentOf: (labelSha256: string) => PupilLabelAssignment | null;
}

export function pupilConfigurationDigest(input: PupilConfigurationInput): string {
  return sha256Text(
    JSON.stringify([
      'analysis-configuration-1',
      'pupil',
      input.groupSha256,
      [...input.fileSha256s].sort(),
      input.labelSha256s.map((sha) => [sha, input.assignmentOf(sha)]),
    ]),
  );
}

/** גיבובי התוויות של מקטע: ממוינים וייחודיים. */
export function sectionLabelSha256s(origin: 'mapped' | 'pupil', records: readonly FixationRecord[]): string[] {
  const values = new Set<string>();
  for (const record of records) {
    if (origin === 'pupil') {
      for (const labelId of record.labelIds) values.add(labelId);
    } else {
      values.add(record.labelValue);
      if (record.onReferenceValue !== null) values.add(record.onReferenceValue);
    }
  }
  return [...new Set([...values].map(sha256Text))].sort();
}

/** טביעת שורות הקיבוע של מקטע כפי שפורשו. */
export function dataDigest(
  origin: 'mapped' | 'pupil',
  sectionKey: string,
  sourceFileShas: readonly string[],
  records: readonly FixationRecord[],
): string {
  const lines = [...records]
    .sort((a, b) => a.line - b.line)
    .map((record) =>
      [
        String(record.line),
        record.fixationId,
        record.category ?? '',
        record.quarantine ?? '',
        record.durationMs === null ? '' : String(record.durationMs),
        record.startNs === null ? '' : record.startNs.toString(),
        record.endNs === null ? '' : record.endNs.toString(),
        record.labelValue,
        record.labelIds.join(','),
        record.onReferenceValue ?? '',
      ].join('|'),
    );
  return sha256Text(JSON.stringify(['analysis-data-1', origin, sectionKey, [...sourceFileShas].sort(), lines]));
}

type Totals = Readonly<Record<GazeCategory, { ms: number; count: number }>>;

/** האם שני סכומים זהים, בעיגול ל-0.001 מילישנייה. */
export function totalsEqual(a: Totals, b: Totals): boolean {
  return (Object.keys(a) as GazeCategory[]).every(
    (category) =>
      Math.round(a[category].ms * 1000) === Math.round(b[category].ms * 1000) && a[category].count === b[category].count,
  );
}

/** החלקים שהשתנו מאז אישור שמור. ריק – האישור תקף. */
export function changedParts(
  stored: { contextSha256: string; configurationSha256: string; dataSha256: string | null; totals: Totals },
  current: { contextSha256: string; configurationSha256: string; dataSha256: string | null; totals: Totals | null },
): ApprovalPart[] {
  const parts: ApprovalPart[] = [];
  if (stored.contextSha256 !== current.contextSha256) parts.push('context');
  if (stored.configurationSha256 !== current.configurationSha256) parts.push('configuration');
  if (current.dataSha256 !== null && stored.dataSha256 !== current.dataSha256) parts.push('data');
  if (current.totals !== null && !totalsEqual(stored.totals, current.totals)) parts.push('totals');
  return parts;
}
