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
import type { DataOrigin } from './common';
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
import type { ResearchTask } from './task';

/** גרסת כל רשומה לפי המזהה שלה. הגרסה עולה בכל שמירה של הרשומה. */
export type RecordVersions = Readonly<Record<string, number>>;

/**
 * אצוות שינויים של פעולת משתמש אחת, הנשמרת כפעולה אחת (הכול או כלום).
 *
 * רשומה שהמזהה שלה מופיע ב-`expectedVersions` היא **עדכון** של הרשומה בגרסה זו;
 * רשומה אחרת היא **רשומה חדשה**. עדכון של רשומה שגרסתה השתנתה בינתיים נדחה
 * (התנגשות) ואינו דורס את השינוי של חבר/ת הצוות האחר/ת.
 */
export interface DatasetChanges {
  /** מקור הנתונים לאחר השינוי, כאשר הוא משתנה (למשל בעקבות ייבוא מקובץ). בזיכרון בלבד. */
  origin?: DataOrigin;
  participants?: Participant[];
  sessions?: Session[];
  conditions?: ExperimentalCondition[];
  recordings?: Recording[];
  questionnaires?: Questionnaire[];
  tasks?: ResearchTask[];
  pageTurnCodings?: PageTurnCoding[];
  h3Decisions?: H3Decision[];
  stimulusEditions?: StimulusEdition[];
  /** גרסאות חדשות של תמונות ייחוס. גרסה קיימת אינה מתעדכנת לעולם. */
  referenceImages?: ReferenceImage[];
  spreadSegments?: SpreadSegment[];
  /** ריצות ניתוח והחלטות הניתוח השמורות (שלב 14). */
  analysisRuns?: AnalysisRun[];
  /** נוצרים בלבד: קובץ מקור רשום אינו משתנה. */
  analysisSourceFiles?: AnalysisSourceFile[];
  analysisLabelAssignments?: AnalysisLabelAssignment[];
  analysisReferenceConfirmations?: AnalysisReferenceConfirmation[];
  /** אימותי קואורדינטות (שלב 18B): נוצרים או מבוטלים, ואינם משתנים. */
  analysisCoordinateVerifications?: AnalysisCoordinateVerification[];
  /** נוצרות בלבד: גרסת AOI אינה משתנה. */
  analysisAoiVersions?: AnalysisAoiVersion[];
  analysisSectionReviews?: AnalysisSectionReview[];
  analysisSessionChoices?: AnalysisSessionChoice[];
  /** נוצרים בלבד: רישום ייצוא אינו משתנה. */
  analysisExports?: AnalysisExportRecord[];
  /** גרסאות של הגדרות AOI (שלב 16). גרסה מאושרת משתנה רק למצב "הוחלפה". */
  aoiSets?: AoiSet[];
  /** נוצרות בלבד: החלטה חדשה על כפולה היא גרסה נוספת. */
  spreadDecisions?: SpreadDecision[];
  /** נוצרים בלבד, בידי מנהל/ת מחקר: שינוי במבנה המחקרי הוא גרסה נוספת. */
  editionStructures?: EditionStructure[];
  /** נוצרות בלבד: החלטה חדשה על ממצא היא גרסה נוספת. */
  integrityDecisions?: IntegrityDecision[];
  /**
   * הפניות להקלטה להסרה. במסד הנתונים ההפניה מועברת לארכיון ואינה נמחקת;
   * המערכת אינה מחזיקה קובצי הקלטה.
   */
  removedRecordingIds?: string[];
  /** הגרסאות שעליהן התבסס השינוי – של כל רשומה קיימת שהוא משנה. */
  expectedVersions?: RecordVersions;
}
