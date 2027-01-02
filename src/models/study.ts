import type {
  AnalysisAoiVersion,
  AnalysisCoordinateVerification,
  AnalysisExportRecord,
  AnalysisLabelAssignment,
  AnalysisReferenceConfirmation,
  AnalysisReviewHistoryEntry,
  AnalysisRun,
  AnalysisSectionReview,
  AnalysisSessionChoice,
  AnalysisSourceFile,
} from './analysisRun';
import type { DataOrigin, IsoDate, ParticipationStatus } from './common';
import type { ExperimentalCondition } from './condition';
import type { H3Decision } from './h3Decision';
import type { PageTurnCoding } from './pageTurn';
import type { Participant } from './participant';
import type { ConditionType, Story } from './protocol';
import type { Questionnaire } from './questionnaire';
import type { Recording } from './recording';
import type { Session } from './session';
import type { AoiSet } from './aoi';
import type { ReferenceImage, SpreadSegment, StimulusEdition } from './stimulus';
import type { EditionStructure, IntegrityDecision } from './dataIntegrity';
import type { SpreadDecision } from './spreadDecision';
import type { ResearchTask } from './task';

/** תמונת מצב מלאה של נתוני המחקר. */
export interface StudyDataset {
  origin: DataOrigin;
  /** התאריך שביחס אליו נוצרו או עודכנו הנתונים. */
  asOf: IsoDate;
  /** קטלוג ספרי הסיפור. שמות התצוגה ניתנים לשינוי כאן בלבד. */
  stories: Story[];
  participants: Participant[];
  sessions: Session[];
  conditions: ExperimentalCondition[];
  recordings: Recording[];
  questionnaires: Questionnaire[];
  tasks: ResearchTask[];
  /** קידודי הדפדוף הראשון (H3), כולל קידודים שהועברו לארכיון. */
  pageTurnCodings: PageTurnCoding[];
  /** הכרעות H3 לכל ילד/ה, כולל הכרעות שהועברו לארכיון. */
  h3Decisions: H3Decision[];
  /** מהדורות הספרים בספריית הגירויים, כולל מהדורות שהועברו לארכיון. */
  stimulusEditions: StimulusEdition[];
  /** כל הגרסאות של תמונות הייחוס (מטא-נתונים וגיבוב בלבד). */
  referenceImages: ReferenceImage[];
  /** מקטעי ציר הכפולות, כולל מקטעים שהועברו לארכיון. */
  spreadSegments: SpreadSegment[];
  /** ריצות הניתוח השמורות (שלב 14), כולל ריצות שהועברו לארכיון. */
  analysisRuns: AnalysisRun[];
  /** קובצי המקור שנרשמו בריצות: גיבוב, סוג, גודל ומספר שורות בלבד. */
  analysisSourceFiles: AnalysisSourceFile[];
  analysisLabelAssignments: AnalysisLabelAssignment[];
  analysisReferenceConfirmations: AnalysisReferenceConfirmation[];
  /** אימותי הקואורדינטות של תיקיות העשרה (שלב 18B), כולל אימותים שבוטלו. */
  analysisCoordinateVerifications: AnalysisCoordinateVerification[];
  analysisAoiVersions: AnalysisAoiVersion[];
  analysisSectionReviews: AnalysisSectionReview[];
  /** מצבים קודמים של החלטות שהוחלפו או בוטלו (שלב 18B). לקריאה בלבד. */
  analysisReviewHistory: AnalysisReviewHistoryEntry[];
  analysisSessionChoices: AnalysisSessionChoice[];
  /** רישומי ייצוא הניתוח הרשמיים. */
  analysisExports: AnalysisExportRecord[];
  /** כל הגרסאות של הגדרות ה-AOI של תמונות הייחוס (שלב 16), כולל גרסאות שהוחלפו. */
  aoiSets: AoiSet[];
  /**
   * החלטות על הצגת כפולות (שלב 21A), כל הגרסאות. `null` – מסד הנתונים אינו כולל עדיין
   * את הטבלה (מיגרציה 0020), ולכן אי אפשר לדעת אם נרשמו החלטות.
   */
  spreadDecisions: SpreadDecision[] | null;
  /** המבנה המחקרי של המהדורות (שלב 21B), כל הגרסאות. `null` – מיגרציה 0021 טרם הורצה. */
  editionStructures: EditionStructure[] | null;
  /** החלטות על ממצאי תקינות (שלב 21B), כל הגרסאות. `null` – מיגרציה 0021 טרם הורצה. */
  integrityDecisions: IntegrityDecision[] | null;
}

/**
 * מדדי הסיכום של עמוד הסקירה הכללית.
 * ילדים, מפגשים והקלטות נספרים בנפרד; הורים מלווים אינם נספרים כלל.
 */
export interface StudySummary {
  children: {
    registered: number;
    /** ילדים שלא פרשו והשתתפו (באופן מלא או חלקי) במפגש אחד לפחות. */
    participating: number;
    withdrawn: number;
    /** מספר המשפחות: ילדים בעלי `familyId` משותף נספרים כמשפחה אחת. */
    families: number;
  };
  sessions: {
    total: number;
    completed: number;
    /** התפלגות מידת ההשתתפות במפגשים שהתקיימו. */
    participation: Record<ParticipationStatus, number>;
  };
  cdi: {
    completed: number;
    /** מספר הילדים הרשומים – שאלון אחד צפוי לכל ילד/ה. */
    expected: number;
    /** ילדים שאין עבורם רשומת שאלון כלל. */
    missing: number;
  };
  recordings: {
    total: number;
    notReviewed: number;
    requiresReview: number;
    approved: number;
    unusable: number;
    /** הקלטות שהקובץ שלהן אינו זמין (חסר, פגום או טרם הועבר). */
    unavailable: number;
  };
  mapping: {
    completed: number;
    inProgress: number;
    notStarted: number;
    failed: number;
    /** הקלטות זמינות שאושרו בבקרת האיכות ושהמיפוי רלוונטי להן. */
    eligible: number;
    /** אחוז שלם בין 0 ל-100. `null` כאשר אין הקלטות שהמיפוי רלוונטי להן. */
    percent: number | null;
  };
}

/** מספר המפגשים שהתקיימו בשבוע נתון (שבוע מתחיל ביום ראשון). */
export interface WeeklySessionCount {
  weekStart: IsoDate;
  count: number;
}

export type RecordingStage =
  | 'unavailable'
  | 'pending_review'
  | 'requires_review'
  | 'unusable'
  | 'awaiting_mapping'
  | 'mapping_in_progress'
  | 'mapped'
  | 'mapping_failed'
  | 'mapping_not_applicable';

export interface RecordingStageCount {
  stage: RecordingStage;
  count: number;
}

/** חריגה מפרוטוקול הניסוי שזוהתה בנתונים שנצפו. הנתונים עצמם אינם משתנים. */
export type ProtocolDeviationCode =
  | 'fictional_script_not_first'
  | 'fictional_script_skipped'
  | 'printed_language_mismatch'
  | 'unknown_story'
  | 'story_repeated'
  | 'duplicate_presentation_order'
  | 'order_differs_from_assignment';

export interface ProtocolDeviation {
  code: ProtocolDeviationCode;
  sessionId: string;
  /** התנאי שבו זוהתה החריגה, כאשר היא נוגעת לתנאי מסוים. */
  conditionType: ConditionType | null;
}

/** בעיה במבנה הנתונים או בעקביותם. */
export type DataIssueCode =
  | 'duplicate_id'
  | 'duplicate_participant_code'
  | 'ambiguous_participant_code'
  | 'missing_reference'
  | 'caregiver_referenced_as_child'
  | 'missing_condition_record'
  | 'duplicate_condition_record'
  | 'recording_condition_mismatch'
  | 'questionnaire_session_mismatch'
  /** קידוד דפדוף של תנאי שאינו תנאי הכתב המומצא. */
  | 'page_turn_condition_mismatch'
  /** קידוד דפדוף שההקלטה שלו אינה מסווגת לתנאי שקודד. */
  | 'page_turn_recording_mismatch'
  /** הכרעת H3 שמאשרת תצפית של ילד/ה אחר/ת, או של תנאי שאינו הכתב המומצא. */
  | 'h3_decision_coding_mismatch'
  /** אותו מקום ברצף מופיע בגרסאות בסוגי תמונה שונים, או אותה גרסה פעמיים. */
  | 'reference_image_slot_conflict'
  /** מקטע שאינו תקין בזמנים (התחלה שלילית, או סוף שאינו אחרי ההתחלה). */
  | 'spread_segment_invalid_time'
  /** גרסת AOI שגיבוב התמונה, מידותיה או גיבוב הגיאומטריה שלה אינם תואמים את תמונת הייחוס. */
  | 'aoi_set_image_mismatch'
  /** יותר מגרסה מאושרת אחת, או יותר מגרסה פתוחה אחת, של אותה תמונה; או מספר גרסה כפול. */
  | 'aoi_set_version_conflict'
  /** לילד/ה יותר מרשומת ניסוי אחת. כל ילד/ה משתתף/ת בניסוי אחד (מפגש אחד). */
  | 'several_experiments'
  /** הקלטות הניסוי הוקלטו בכמה תאריכים (בשעון ירושלים). */
  | 'recordings_on_several_dates'
  /** תאריך הניסוי השמור שונה מתאריך ההקלטה המוקדמת. */
  | 'experiment_date_differs'
  | 'invalid_value'
  | 'inconsistent_status';

export type DataEntity =
  | 'story'
  | 'participant'
  | 'session'
  | 'condition'
  | 'recording'
  | 'questionnaire'
  | 'task'
  | 'page_turn_coding'
  | 'h3_decision'
  | 'stimulus_edition'
  | 'reference_image'
  | 'spread_segment'
  | 'analysis_run'
  | 'analysis_source_file'
  | 'analysis_label_assignment'
  | 'analysis_reference_confirmation'
  | 'analysis_coordinate_verification'
  | 'analysis_aoi_version'
  | 'analysis_section_review'
  | 'analysis_session_choice'
  | 'analysis_export'
  | 'aoi_set'
  | 'spread_decision'
  | 'edition_structure'
  | 'integrity_decision';

export interface DataIssue {
  code: DataIssueCode;
  entity: DataEntity;
  /** מזהה הרשומה שבה זוהתה הבעיה. */
  id: string;
  /** השדה או הערך הרלוונטי, כמזהה טכני (לא טקסט חופשי). */
  detail: string | null;
}

/**
 * הסטטוס המחקרי הכולל של ילד/ה, כפי שהוא נגזר מהרשומות.
 * זהו סיכום לתצוגה בלבד; הכללים זמניים ומתועדים ב-`docs/data-model.md`.
 */
export type ResearchStatus =
  | 'archived'
  | 'withdrawn'
  | 'awaiting_session'
  | 'needs_attention'
  | 'in_processing'
  | 'data_complete';

export type ResearchStatusReason =
  | 'no_participation'
  | 'participation_unknown'
  | 'session_not_completed'
  | 'missing_recording'
  | 'mapping_failed'
  | 'questionnaire_pending'
  | 'review_pending'
  | 'mapping_pending';
