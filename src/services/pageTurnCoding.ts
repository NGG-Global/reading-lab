import type {
  ExperimentalCondition,
  PageTurnCoding,
  PageTurnDirection,
  Recording,
  StudyDataset,
} from '../models';

/*
 * קידוד הדפדוף העצמאי הראשון (השערה H3, docs/research-analysis-specification.md).
 *
 * שלוש שכבות נפרדות: הקידוד הגולמי (`PageTurnCoding`, החלטה של צופה אנושי),
 * הערך הנגזר `hebrew_consistent` (פונקציה טהורה של הקידוד ושל מוסכמה בעלת גרסה),
 * וזכאות לניתוח – שאינה מוגדרת כאן (שאלה פתוחה 6 במפרט).
 */

/** גרסת סכמת הקידוד שקידוד חדש נשמר בה. קידוד קיים שומר את הגרסה שבה נוצר. */
export const CURRENT_PAGE_TURN_CODING_VERSION = '1';

export type HebrewConsistent = 0 | 1 | null;

/**
 * המוסכמה של כל גרסת קידוד: כיוון גולמי ← `hebrew_consistent`.
 *
 * גרסה 1 (המפרט, סעיף 4): תנועה פיזית של הדף משמאל לימין, מנקודת המבט של
 * הילד/ה, תואמת התקדמות בספר עברי (1); מימין לשמאל – 0; אין דפדוף, דפדוף בסיוע
 * או לא ברור – חסר. שינוי בפרוטוקול מוסיף גרסה חדשה; קידודים קודמים אינם
 * נכתבים מחדש ונגזרים לפי הגרסה שבה נוצרו.
 */
export const HEBREW_CONSISTENCY_CONVENTIONS: Readonly<
  Record<string, Readonly<Record<PageTurnDirection, HebrewConsistent>>>
> = {
  '1': {
    left_to_right: 1,
    right_to_left: 0,
    no_turn: null,
    assisted: null,
    unclear: null,
  },
};

export const PAGE_TURN_DIRECTIONS = [
  'left_to_right',
  'right_to_left',
  'no_turn',
  'assisted',
  'unclear',
] as const satisfies readonly PageTurnDirection[];

export interface DerivedHebrewConsistent {
  value: HebrewConsistent;
  /** גרסת המוסכמה שלפיה נגזר הערך. `null` – גרסת הקידוד אינה מוכרת, ולכן הערך חסר. */
  conventionVersion: string | null;
}

/** גוזר את `hebrew_consistent` מקידוד אחד לפי המוסכמה של גרסת הקידוד שלו. */
export function deriveHebrewConsistent(
  coding: Pick<PageTurnCoding, 'direction' | 'codingVersion'>,
): DerivedHebrewConsistent {
  const convention = Object.hasOwn(HEBREW_CONSISTENCY_CONVENTIONS, coding.codingVersion)
    ? HEBREW_CONSISTENCY_CONVENTIONS[coding.codingVersion]
    : undefined;
  if (convention === undefined) return { value: null, conventionVersion: null };
  return { value: convention[coding.direction], conventionVersion: coding.codingVersion };
}

/**
 * מצב הקידוד של תנאי אחד.
 *
 * `not_reviewed` – אין קידוד פעיל. `coded` – קידוד פעיל אחד, והערך הנגזר ממנו.
 * `multiple` – כמה קידודים פעילים (למשל שני מקודדים): המערכת אינה בוחרת ביניהם
 * ואינה ממזגת אותם, והערך הנגזר חסר עד להחלטה של צוות המחקר.
 */
export type PageTurnCodingState =
  | { status: 'not_reviewed' }
  | { status: 'coded'; coding: PageTurnCoding; derived: DerivedHebrewConsistent }
  | { status: 'multiple'; codings: PageTurnCoding[] };

function byCodingOrder(a: PageTurnCoding, b: PageTurnCoding): number {
  return a.codedOn.localeCompare(b.codedOn) || a.id.localeCompare(b.id);
}

/** הקידודים הפעילים (שלא הועברו לארכיון) של תנאי, לפי סדר הקידוד. */
export function listActiveCodings(
  codings: readonly PageTurnCoding[],
  conditionId: string,
): PageTurnCoding[] {
  return codings
    .filter((coding) => coding.conditionId === conditionId && coding.archivedOn === null)
    .sort(byCodingOrder);
}

/** מספר הקידודים של תנאי שהועברו לארכיון. */
export function countArchivedCodings(
  codings: readonly PageTurnCoding[],
  conditionId: string,
): number {
  return codings.filter((coding) => coding.conditionId === conditionId && coding.archivedOn !== null)
    .length;
}

export function summarizePageTurnCoding(
  codings: readonly PageTurnCoding[],
  conditionId: string,
): PageTurnCodingState {
  const active = listActiveCodings(codings, conditionId);
  const [only] = active;
  if (only === undefined) return { status: 'not_reviewed' };
  if (active.length > 1) return { status: 'multiple', codings: active };
  return { status: 'coded', coding: only, derived: deriveHebrewConsistent(only) };
}

/** תנאי הכתב המומצא של מפגש. `null` – אין רשומה לתנאי (בעיית נתונים, מדווחת בנפרד). */
export function findFictionalScriptCondition(
  conditions: readonly ExperimentalCondition[],
  sessionId: string,
): ExperimentalCondition | null {
  return (
    conditions.find(
      (condition) => condition.sessionId === sessionId && condition.type === 'fictional_script',
    ) ?? null
  );
}

/**
 * ההקלטות שאפשר לציין בקידוד של תנאי: ההקלטות שסווגו לתנאי זה, לפי מועד
 * ההתחלה. הקלטה שטרם סווגה אינה מוצעת – הסיווג נעשה תחילה בעמוד ההקלטות.
 */
export function listCodableRecordings(dataset: StudyDataset, conditionId: string): Recording[] {
  return dataset.recordings
    .filter((recording) => recording.conditionId === conditionId)
    .sort(
      (a, b) =>
        (a.recordedAt ?? '').localeCompare(b.recordedAt ?? '') || a.id.localeCompare(b.id),
    );
}

/* ---------- מועד האירוע בתוך ההקלטה ---------- */

const MS_PER_SECOND = 1000;
const SECONDS_PATTERN = /^(\d{1,7})(?:\.(\d{1,3}))?$/;
const MINUTES_PATTERN = /^(\d{1,4}):([0-5]\d)(?:\.(\d{1,3}))?$/;
const HOURS_PATTERN = /^(\d{1,2}):([0-5]\d):([0-5]\d)(?:\.(\d{1,3}))?$/;

export type ParsedRecordingTime = { valid: true; value: number | null } | { valid: false };

function fractionToMs(fraction: string | undefined): number {
  return fraction === undefined ? 0 : Number(fraction.padEnd(3, '0'));
}

/**
 * ממיר את מועד האירוע כפי שהוזן לאלפיות שנייה מתחילת ההקלטה. מתקבלים שניות
 * (`12.5`), דקות ושניות (`1:05.250`) או שעות, דקות ושניות (`1:02:03`), עם עד
 * שלוש ספרות אחרי הנקודה. שדה ריק – המועד אינו ידוע (`null`), לא אפס.
 */
export function parseRecordingTime(text: string): ParsedRecordingTime {
  const value = text.trim();
  if (value === '') return { valid: true, value: null };

  const hours = HOURS_PATTERN.exec(value);
  if (hours) {
    const [, h, m, s, fraction] = hours;
    const seconds = Number(h) * 3600 + Number(m) * 60 + Number(s);
    return { valid: true, value: seconds * MS_PER_SECOND + fractionToMs(fraction) };
  }
  const minutes = MINUTES_PATTERN.exec(value);
  if (minutes) {
    const [, m, s, fraction] = minutes;
    const seconds = Number(m) * 60 + Number(s);
    return { valid: true, value: seconds * MS_PER_SECOND + fractionToMs(fraction) };
  }
  const seconds = SECONDS_PATTERN.exec(value);
  if (seconds) {
    const [, whole, fraction] = seconds;
    return { valid: true, value: Number(whole) * MS_PER_SECOND + fractionToMs(fraction) };
  }
  return { valid: false };
}

/** מציג אלפיות שנייה כ-`ד:שש.אאא` (או `ש:דד:שש.אאא` משעה ומעלה). */
export function formatRecordingTime(ms: number): string {
  const whole = Math.floor(ms / MS_PER_SECOND);
  const fraction = String(ms % MS_PER_SECOND).padStart(3, '0');
  const seconds = String(whole % 60).padStart(2, '0');
  const totalMinutes = Math.floor(whole / 60);
  if (totalMinutes < 60) return `${String(totalMinutes)}:${seconds}.${fraction}`;
  const minutes = String(totalMinutes % 60).padStart(2, '0');
  return `${String(Math.floor(totalMinutes / 60))}:${minutes}:${seconds}.${fraction}`;
}
