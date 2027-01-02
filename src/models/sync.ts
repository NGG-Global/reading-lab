import type {
  AnalysisAoiVersion,
  AnalysisCoordinateVerification,
  AnalysisExportRecord,
  AnalysisLabelAssignment,
  AnalysisReferenceConfirmation,
  AnalysisRun,
  AnalysisSectionReview,
  AnalysisSessionChoice,
  AnalysisSourceFile,
} from './analysisRun';
import type { AoiSet } from './aoi';
import type { RecordVersions } from './changes';
import type { ExperimentalCondition } from './condition';
import type { H3Decision } from './h3Decision';
import type { PageTurnCoding } from './pageTurn';
import type { Participant } from './participant';
import type { Questionnaire } from './questionnaire';
import type { Recording } from './recording';
import type { Session } from './session';
import type { ReferenceImage, SpreadSegment, StimulusEdition } from './stimulus';
import type { EditionStructure, IntegrityDecision } from './dataIntegrity';
import type { SpreadDecision } from './spreadDecision';
import type { StudyDataset } from './study';
import type { ResearchTask } from './task';

/** תמונת מצב של נתוני המחקר כפי שנקראה ממקור הנתונים. */
export interface StudySnapshot {
  dataset: StudyDataset;
  /** גרסת כל רשומה, לפי המזהה שלה. */
  versions: RecordVersions;
  /**
   * קודי החוקרים הפעילים במחקר, לבחירה בטפסים. `null` – הרשימה אינה מוגבלת
   * (נתוני הדגמה או קובץ מקומי).
   */
  researcherCodes: readonly string[] | null;
  /** מועד הקריאה האחרונה מהמקור (ISO, כולל שעה). */
  syncedAt: string;
}

/** סוגי הרשומות שאפשר ליצור ולעדכן. */
export interface WritableRecords {
  participant: Participant;
  session: Session;
  condition: ExperimentalCondition;
  recording: Recording;
  questionnaire: Questionnaire;
  task: ResearchTask;
  pageTurnCoding: PageTurnCoding;
  h3Decision: H3Decision;
  stimulusEdition: StimulusEdition;
  /** נוצרת בלבד: גרסה של תמונת ייחוס אינה מתעדכנת. */
  referenceImage: ReferenceImage;
  spreadSegment: SpreadSegment;
  analysisRun: AnalysisRun;
  /** נוצר בלבד. */
  analysisSourceFile: AnalysisSourceFile;
  analysisLabelAssignment: AnalysisLabelAssignment;
  analysisReferenceConfirmation: AnalysisReferenceConfirmation;
  /** נוצר או מבוטל בלבד. */
  analysisCoordinateVerification: AnalysisCoordinateVerification;
  /** נוצרת בלבד. */
  analysisAoiVersion: AnalysisAoiVersion;
  analysisSectionReview: AnalysisSectionReview;
  analysisSessionChoice: AnalysisSessionChoice;
  /** נוצר בלבד. */
  analysisExport: AnalysisExportRecord;
  aoiSet: AoiSet;
  /** נוצרת בלבד. */
  spreadDecision: SpreadDecision;
  /** נוצר בלבד. */
  editionStructure: EditionStructure;
  /** נוצרת בלבד. */
  integrityDecision: IntegrityDecision;
}

export type WriteEntity = keyof WritableRecords;

/**
 * פעולת כתיבה פרטנית אחת: יצירה, עדכון של רשומה בגרסה ידועה, או העברה לארכיון.
 * אין פעולת מחיקה ואין פעולה שמחליפה או מרוקנת את כלל הנתונים.
 */
export type WriteOperation =
  | {
      [E in WriteEntity]:
        | { kind: 'create'; entity: E; record: WritableRecords[E] }
        | { kind: 'update'; entity: E; record: WritableRecords[E]; expectedVersion: number };
    }[WriteEntity]
  | { kind: 'archive'; entity: 'recording'; id: string; expectedVersion: number };

/** אישור שמירה. */
export interface SaveReceipt {
  /** מזהי הרשומות החדשות כפי שנשמרו: המזהה שהתבקש → המזהה במקור הנתונים. */
  createdIds: Readonly<Record<string, string>>;
}

/**
 * הסיבה לכישלון שמירה. אף סיבה אינה כוללת ערכים מהנתונים או הודעה גולמית של השרת.
 *
 * `conflict` – הרשומה עודכנה על ידי משתמש אחר לאחר שנקראה.
 * `duplicate` – קוד או מספר זהה כבר קיים (למשל נוסף זה עתה על ידי משתמש אחר).
 * `forbidden` – התפקיד אינו מתיר את הפעולה. `not_found` – הרשומה אינה קיימת עוד במחקר.
 * `invalid` – מסד הנתונים דחה ערך. `unknown_reference` – קוד חוקר/ת או ספר שאינם במחקר.
 * `network` – אין חיבור. `access_lost` – ההתחברות או ההרשאה הסתיימו.
 * `server_outdated` – מסד הנתונים אינו כולל את פונקציית השמירה (מיגרציה 0004).
 * `busy` – שמירה אחרת עדיין מתבצעת. `too_large` – יותר פעולות משמירה אחת מתירה.
 * `failed` – תקלה אחרת.
 */
export type WriteFailureReason =
  | 'conflict'
  | 'duplicate'
  | 'forbidden'
  | 'not_found'
  | 'invalid'
  | 'unknown_reference'
  | 'network'
  | 'access_lost'
  | 'server_outdated'
  | 'busy'
  | 'too_large'
  | 'failed';

/** תוצאת שמירה כפי שהיא מוחזרת לממשק. */
export type SaveOutcome =
  | { ok: true; createdIds: Readonly<Record<string, string>> }
  | { ok: false; reason: WriteFailureReason };

/** מצב החיבור והסנכרון עם מסד הנתונים, כפי שהוא מוצג בכותרת. */
export type SyncStatus = 'connected' | 'syncing' | 'saved' | 'save_error' | 'offline';
