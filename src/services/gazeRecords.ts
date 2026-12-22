import type { FixationQuarantineReason, GazeCategory, GazeLabelAssignment } from '../models';

/*
 * שורת קיבוע אחרי הקריאה, משותפת לשתי דרכי הייבוא: המיפוי הכללי (שלב 13) וייצוא
 * Pupil Cloud המקורי (שלב 13B). התאים המקוריים נשארים בטבלה של הקובץ כפי שהם.
 */

/** דרך הייבוא של השורה. */
export type FixationOrigin = 'mapped' | 'pupil';

export interface FixationRecord {
  origin: FixationOrigin;
  /** תיקיית ההעשרה של ייצוא מקורי (`PupilExportGroup.id`). `null` במיפוי הכללי. */
  groupId: string | null;
  fileSha: string;
  /** מספר השורה בקובץ (החל מ-1, כולל שורת הכותרות). */
  line: number;
  /** מזהה המקטע בקובץ. `null` – חסר מפתח (ההקלטה, המקטע או מזהה הקיבוע). */
  sectionKey: string | null;
  /** אותו מקטע בקבצים שונים מקבל אותו מפתח לוגי (הרצה חוזרת). */
  logicalKey: string | null;
  recordingRef: string;
  enrichmentId: string | null;
  sectionId: string;
  fixationId: string;
  /** תחילת הקיבוע וסופו בננושניות, מדויקים (`bigint`). `null` – לא ידוע. */
  startNs: bigint | null;
  endNs: bigint | null;
  durationMs: number | null;
  /** ערך התווית במיפוי הכללי. בייצוא מקורי – תוויות ה-AOI, לתצוגה בלבד. */
  labelValue: string;
  /** מזהי תוויות ה-AOI (`label id`) של הקיבוע בייצוא מקורי. ריק במיפוי הכללי. */
  labelIds: readonly string[];
  onReferenceValue: string | null;
  /** השיוך של התווית לבדה במיפוי הכללי, להשוואה לקובץ הסיכומים. */
  labelAssignment: GazeLabelAssignment | null;
  /** הקיבוע מופה אל תמונת הייחוס (על הספר). משמש לבדיקת חפיפה בין מקטעים. */
  onBook: boolean;
  /**
   * מיקום הקיבוע בתמונת הייחוס, כטקסט המקורי של התאים (`fixation x [px]`,
   * `fixation y [px]`), לסיווג מקומי מול הגדרת AOI (שלב 16). רק בייצוא Reference/Auto
   * Image Mapper ורק לקיבוע שמופה; אחרת `null`. אינו משפיע על הקטגוריה של Pupil.
   */
  referencePoint: { x: string; y: string } | null;
  /**
   * מצב המיפוי של הקיבוע לפי העמודה המתועדת של הייצוא (שלב 18B): על התמונה, מחוצה לה, או
   * ללא מיפוי. `null` – הערך אינו מוכר, או מיפוי כללי.
   */
  mapping: 'on' | 'off' | 'missing' | null;
  /**
   * בעיה בקיבוע עצמו (מפתח, משך, זמנים, מיפוי או כפילות), להבדיל מבעיה בתוויות ה-AOI של
   * Pupil Cloud. פוסלת את הקיבוע בכל מקור מדידה.
   */
  fundamentalQuarantine: FixationQuarantineReason | null;
  /** קטגוריית המבט של מקור `pupil_aoi`. `null` – לא נקבעה (ראו `quarantine`). */
  category: GazeCategory | null;
  quarantine: FixationQuarantineReason | null;
}

/** קטגוריות שמשמעותן "על תמונת הייחוס". */
export const ON_BOOK_CATEGORIES: ReadonlySet<GazeCategory> = new Set([
  'print',
  'illustration',
  'other_print',
  'other_page',
]);

/** מפתח של מקטע בקובץ מסוים. */
export function sectionKeyOf(
  fileSha: string,
  recordingRef: string,
  enrichmentId: string | null,
  sectionId: string,
): string {
  return JSON.stringify([fileSha, recordingRef, enrichmentId, sectionId]);
}

/** מפתח לוגי של מקטע במיפוי הכללי: ההקלטה, ההעשרה והמקטע, ללא הקובץ. */
export function mappedLogicalKey(recordingRef: string, enrichmentId: string | null, sectionId: string): string {
  return JSON.stringify([recordingRef, enrichmentId, sectionId]);
}

/**
 * מפתח לוגי של מקטע בייצוא מקורי: ההקלטה והמקטע. לפי התיעוד מזהה המקטע ייחודי ומופיע
 * בכל קובצי ההעשרה; אותו מקטע בשתי תיקיות הוא הרצה חוזרת (או ייצוא חוזר) ואינו נספר
 * פעמיים.
 */
export function pupilLogicalKey(recordingRef: string, sectionId: string): string {
  return JSON.stringify(['pupil', recordingRef, sectionId]);
}
