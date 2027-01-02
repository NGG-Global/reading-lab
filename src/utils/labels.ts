import type {
  AcquisitionOutcome,
  AoiAnnotationStatus,
  AoiCategory,
  AoiFileError,
  AoiGeometryIssueCode,
  AoiMetricsField,
  AoiPointOutcomeKind,
  AoiSetIntegrityIssue,
  AoiSetStatus,
  AoiShape,
  AttentionKey,
  BackupErrorCode,
  ClassificationDeviation,
  ClassificationStatus,
  CompletionField,
  CompletionNote,
  ConditionType,
  CoordinateCheck,
  CounterbalancingOrder,
  DataIssueCode,
  DataOrigin,
  DiagnosticCapability,
  DiagnosticEvidence,
  DiagnosticExportFile,
  DiagnosticFileCategory,
  DiagnosticNote,
  DiagnosticStatus,
  DiscoveredAvailability,
  DiscoveredProcessing,
  DiscoveryIssue,
  DiscoveryStopReason,
  FixationExclusionReason,
  FixationField,
  FixationMappingStatus,
  FixationQualityFlag,
  FixationQuarantineReason,
  GazeCategory,
  GazeFileIssue,
  GazeFileKind,
  GazeLabelAssignment,
  GazeReconciliationStatus,
  GazeSectionBlocker,
  GazeSectionConflict,
  GazeSectionFlag,
  GazeSectionReviewStatus,
  GazeTimeUnit,
  H1ExclusionReason,
  H2ExclusionReason,
  H3DecisionOutcome,
  H3DecisionReason,
  H3ExclusionReason,
  H3Flag,
  HistoryAction,
  ImageQuadrant,
  ImageSetIssueCode,
  ImportField,
  ImportFileErrorCode,
  ImportIssueCode,
  ImportMode,
  ImportRowStatus,
  InterruptionReason,
  LocalAoiBasis,
  LocalAoiOutcome,
  LocalAoiSectionBlocker,
  LocalAoiSkip,
  LocalGazeCategory,
  LocalUnknownReason,
  MappingErrorCode,
  MappingStatus,
  OnReferenceAssignment,
  OnboardingRecordingState,
  OpenAtMiddle,
  PaRatioStatus,
  PaSessionBasis,
  PageTurnDirection,
  ParticipantResolution,
  ParticipantRole,
  ParticipantStatus,
  ParticipationStatus,
  PrintedLanguage,
  ProtocolDeviationCode,
  PupilCheckOutcome,
  PupilCloudConnection,
  PupilCloudFailure,
  PupilCloudLinkStatus,
  PupilConnectionCheck,
  PupilConnectionReason,
  PupilFileIssue,
  PupilFileKind,
  PupilGroupIssue,
  PupilLabelAssignment,
  PupilMapperVariant,
  PupilServiceReason,
  QualityFlag,
  QualityReviewStatus,
  QuestionnaireStatus,
  ObservationExportScope,
  ReconciliationCause,
  ReconciliationStatus,
  RecordingAvailability,
  RecordingClassification,
  RecordingGrouping,
  RecordingRowScope,
  RecordingStage,
  RecordingSyncIssue,
  ReferenceImageKind,
  StructureRole,
  ResearchFileCategory,
  ResearchFileFailure,
  ResearchFileKind,
  ResearchFileProcessing,
  ResearchFileSource,
  ResearchFileUploadStatus,
  ResearchFileValidation,
  ResearchStatus,
  ResearchStatusReason,
  SessionBlockedReason,
  SessionCompletionReason,
  SessionResolution,
  SessionStatus,
  Sex,
  SignInFailure,
  SimilarCodeReason,
  StageState,
  StartCaptured,
  StudyRole,
  SyncStatus,
  TaskCategory,
  TaskStatus,
  TurnAssistance,
  ValidationErrorCode,
  VerificationProblem,
  WorkflowStage,
  WriteFailureReason,
  SceneVideoFailure,
} from '../models';
import type { SceneGazeMismatch, SceneGazeProblem } from '../services/sceneGaze';
import type { FileCondition } from '../services/fileCenter';
import type { StorageBlocker } from '../services/pupilStorage';
import type { AcquisitionBlocker, AssetKey, CloudAssetState, StoredAssetState } from '../services/dataAcquisition';
import type { ArchiveProblem } from '../services/recordingAcquisition';
import type {
  AvailabilityItemKey,
  AvailabilityReason,
  AvailabilityStatus,
} from '../services/recordingAvailability';
import type { SupabaseConfigProblem } from './supabaseConfig';
import type {
  AnalysisMeasurementSource,
  AnalysisRejectionReason,
  ApprovalPart,
  RunCodeIssue,
  SavedSectionStatus,
  SectionSaveBlocker,
} from '../models';

export const PARTICIPANT_ROLE_LABELS: Record<ParticipantRole, string> = {
  child: 'ילד/ה',
  caregiver: 'הורה מלווה',
};

export const PARTICIPANT_STATUS_LABELS: Record<ParticipantStatus, string> = {
  registered: 'רשום/ה',
  active: 'בתהליך',
  completed: 'סיים/ה',
  withdrawn: 'פרש/ה',
};

export const SEX_LABELS: Record<Sex, string> = {
  female: 'בת',
  male: 'בן',
  unknown: 'לא ידוע',
};

/** שמות שפות לפי קוד ISO 639-1. קוד שאינו ברשימה מוצג כפי שהוא. */
export const LANGUAGE_LABELS: Readonly<Record<string, string>> = {
  he: 'עברית',
  en: 'אנגלית',
  ar: 'ערבית',
  ru: 'רוסית',
  am: 'אמהרית',
  fr: 'צרפתית',
  es: 'ספרדית',
};

export function getLanguageLabel(code: string): string {
  return LANGUAGE_LABELS[code.toLowerCase()] ?? code;
}

export const SESSION_STATUS_LABELS: Record<SessionStatus, string> = {
  scheduled: 'מתוכנן',
  completed: 'הושלם',
  cancelled: 'בוטל',
};

export const PARTICIPATION_STATUS_LABELS: Record<ParticipationStatus, string> = {
  unknown: 'לא ידוע',
  none: 'ללא השתתפות',
  partial: 'השתתפות חלקית',
  full: 'השתתפות מלאה',
};

export const SESSION_COMPLETION_REASON_LABELS: Record<SessionCompletionReason, string> = {
  protocol_completed: 'הפרוטוקול הושלם',
  ended_early: 'המפגש הופסק לפני סיומו',
  not_started: 'הניסוי לא התחיל',
  no_show: 'המשפחה לא הגיעה',
  illness: 'מחלה',
  family_cancelled: 'בוטל על ידי המשפחה',
  lab_cancelled: 'בוטל על ידי המעבדה',
};

export const INTERRUPTION_REASON_LABELS: Record<InterruptionReason, string> = {
  refused_glasses: 'סירוב להרכיב את המשקפיים',
  removed_glasses: 'הסרת המשקפיים במהלך הניסוי',
  child_distress: 'אי־נוחות או בכי',
  child_fatigue: 'עייפות',
  loss_of_interest: 'אובדן עניין',
  caregiver_request: 'בקשת ההורה',
  technical_failure: 'תקלה טכנית',
  time_limit: 'מגבלת זמן',
  other: 'סיבה אחרת',
};

export const CONDITION_TYPE_LABELS: Record<ConditionType, string> = {
  fictional_script: 'ספר בכתב מומצא',
  hebrew: 'ספר בעברית',
  english: 'ספר באנגלית',
};

export const PRINTED_LANGUAGE_LABELS: Record<PrintedLanguage, string> = {
  fictional_script: 'כתב מומצא',
  hebrew: 'עברית',
  english: 'אנגלית',
};

export const COUNTERBALANCING_ORDER_LABELS: Record<CounterbalancingOrder, string> = {
  A: 'סדר A',
  B: 'סדר B',
  C: 'סדר C',
  D: 'סדר D',
};

export const RECORDING_AVAILABILITY_LABELS: Record<RecordingAvailability, string> = {
  available: 'זמינה',
  pending_transfer: 'ממתינה להעברה',
  missing: 'הקובץ חסר',
  corrupted: 'הקובץ פגום',
};

export const QUALITY_REVIEW_LABELS: Record<QualityReviewStatus, string> = {
  not_reviewed: 'טרם נבדקה',
  approved: 'אושרה',
  requires_review: 'דורשת בדיקה',
  unusable: 'אינה שמישה',
};

export const MAPPING_STATUS_LABELS: Record<MappingStatus, string> = {
  not_started: 'טרם התחיל',
  in_progress: 'בתהליך',
  completed: 'הושלם',
  failed: 'נכשל',
  not_applicable: 'לא רלוונטי',
};

export const AOI_ANNOTATION_LABELS: Record<AoiAnnotationStatus, string> = {
  not_started: 'טרם התחיל',
  in_progress: 'בתהליך',
  completed: 'הושלם',
  not_applicable: 'לא רלוונטי',
};

export const QUALITY_FLAG_LABELS: Record<QualityFlag, string> = {
  glasses_removed: 'המשקפיים הוסרו',
  book_partially_visible: 'הספר נראה באופן חלקי',
  tracking_interrupted: 'הפסקה במעקב העיניים',
  incomplete_reading: 'הקריאה לא הושלמה',
  manual_review_required: 'נדרשת בדיקה ידנית',
  poor_calibration: 'כיול לקוי',
  gaze_data_loss: 'אובדן נתוני מבט',
  glasses_displaced: 'המשקפיים זזו ממקומם',
  scene_camera_obstructed: 'מצלמת הסצנה הוסתרה',
  book_out_of_view: 'הספר מחוץ לשדה הצילום',
  recording_interrupted: 'ההקלטה נקטעה',
  short_duration: 'הקלטה קצרה',
  other: 'אחר',
};

export const QUESTIONNAIRE_STATUS_LABELS: Record<QuestionnaireStatus, string> = {
  not_sent: 'טרם נשלח',
  sent: 'נשלח',
  completed: 'הושלם',
};

export const TASK_STATUS_LABELS: Record<TaskStatus, string> = {
  open: 'פתוחה',
  in_progress: 'בטיפול',
  done: 'הושלמה',
};

export const TASK_CATEGORY_LABELS: Record<TaskCategory, string> = {
  recruitment: 'גיוס נבדקים',
  sessions: 'תיעוד ניסויים',
  questionnaires: 'שאלונים',
  quality_review: 'בקרת איכות',
  mapping: 'מיפוי',
};

export const RECORDING_STAGE_LABELS: Record<RecordingStage, string> = {
  unavailable: 'הקובץ אינו זמין',
  pending_review: 'ממתינות לבקרת איכות',
  requires_review: 'דורשות בדיקה נוספת',
  unusable: 'אינן שמישות',
  awaiting_mapping: 'אושרו וממתינות למיפוי',
  mapping_in_progress: 'מיפוי בתהליך',
  mapped: 'מיפוי הושלם',
  mapping_failed: 'המיפוי נכשל',
  mapping_not_applicable: 'אושרו, מיפוי לא רלוונטי',
};

export const PROTOCOL_DEVIATION_LABELS: Record<ProtocolDeviationCode, string> = {
  fictional_script_not_first: 'הספר בכתב המומצא לא הוצג ראשון',
  fictional_script_skipped: 'הספר בכתב המומצא לא הוצג',
  printed_language_mismatch: 'שפת ההדפסה אינה תואמת את התנאי',
  unknown_story: 'ספר שאינו בקטלוג המחקר',
  story_repeated: 'אותו סיפור הוצג בשני התנאים',
  duplicate_presentation_order: 'שני תנאים באותו מקום בסדר ההצגה',
  order_differs_from_assignment: 'סדר ההצגה שונה מהסדר שהוקצה',
};

export const DATA_ISSUE_LABELS: Record<DataIssueCode, string> = {
  duplicate_id: 'מזהה כפול',
  duplicate_participant_code: 'קוד נבדק כפול',
  ambiguous_participant_code: 'קודי נבדק הנבדלים רק באפסים מובילים או בגודל האות',
  missing_reference: 'הפניה לרשומה שאינה קיימת',
  caregiver_referenced_as_child: 'הורה מלווה רשום/ה במקום ילד/ה',
  missing_condition_record: 'חסרה רשומה לתנאי צפוי',
  duplicate_condition_record: 'רשומה כפולה לאותו תנאי',
  recording_condition_mismatch: 'הקלטה משויכת לתנאי של מפגש אחר',
  questionnaire_session_mismatch: 'שאלון משויך למפגש של ילד/ה אחר/ת',
  page_turn_condition_mismatch: 'קידוד דפדוף של תנאי שאינו הכתב המומצא',
  h3_decision_coding_mismatch: 'הכרעת H3 שמאשרת תצפית של ילד/ה אחר/ת או של תנאי אחר',
  page_turn_recording_mismatch: 'קידוד דפדוף שההקלטה שלו אינה מסווגת לתנאי שקודד',
  reference_image_slot_conflict: 'גרסאות של אותה תמונת ייחוס שאינן מתיישבות זו עם זו',
  spread_segment_invalid_time: 'מקטע בציר הכפולות שזמניו אינם תקינים',
  aoi_set_image_mismatch: 'הגדרות AOI שאינן תואמות את תמונת הייחוס שלהן',
  aoi_set_version_conflict: 'גרסאות AOI של אותה תמונה שאינן מתיישבות זו עם זו',
  several_experiments: 'לילד/ה נשמרה יותר מרשומת ניסוי אחת',
  recordings_on_several_dates: 'הקלטות של ניסוי אחד מכמה תאריכים',
  experiment_date_differs: 'תאריך הניסוי השמור שונה מתאריך ההקלטה',
  invalid_value: 'ערך שאינו תקין',
  inconsistent_status: 'סטטוסים שאינם מתיישבים זה עם זה',
};

export const RESEARCH_STATUS_LABELS: Record<ResearchStatus, string> = {
  archived: 'בארכיון',
  withdrawn: 'פרש/ה',
  awaiting_session: 'טרם תועד ניסוי',
  needs_attention: 'דורש בדיקה',
  in_processing: 'בעיבוד',
  data_complete: 'הנתונים מלאים',
};

export const RESEARCH_STATUS_REASON_LABELS: Record<ResearchStatusReason, string> = {
  no_participation: 'המפגש התקיים ללא השתתפות',
  participation_unknown: 'מידת ההשתתפות לא תועדה',
  session_not_completed: 'רשומת הניסוי אינה מסומנת כניסוי שהתקיים',
  missing_recording: 'חסרה הקלטה לתנאי שהוצג',
  mapping_failed: 'מיפוי של הקלטה נכשל',
  questionnaire_pending: 'שאלון CDI-III טרם הושלם',
  review_pending: 'הקלטות ממתינות לבקרת איכות',
  mapping_pending: 'המיפוי טרם הושלם',
};

/** קבוצות מפת ההתקדמות: ילדים במחקר וילדים שפרשו. */
export const WITHDRAWAL_GROUP_LABELS: Record<'participating' | 'withdrawn', string> = {
  participating: 'במחקר',
  withdrawn: 'פרשו',
};

export const WORKFLOW_STAGE_LABELS: Record<WorkflowStage, string> = {
  session: 'מפגש הניסוי',
  recordings: 'קובצי הקלטה',
  quality: 'בקרת איכות',
  mapping: 'מיפוי',
  cdi: 'שאלון CDI-III',
};

/** שמות קצרים לעמודות צרות. */
export const WORKFLOW_STAGE_SHORT_LABELS: Record<WorkflowStage, string> = {
  session: 'מפגש',
  recordings: 'הקלטות',
  quality: 'בקרה',
  mapping: 'מיפוי',
  cdi: 'CDI-III',
};

/** משמעות כללית של כל מצב – למקרא. */
export const STAGE_STATE_LABELS: Record<StageState, string> = {
  done: 'הושלם',
  active: 'בתהליך',
  todo: 'ממתין לטיפול',
  issue: 'דורש החלטה',
  none: 'טרם רלוונטי',
};

/** תיאור המצב בהקשר של כל שלב – לתיאורי הנגישות ולשורת הסיכום במפת ההתקדמות. */
export const STAGE_STATE_DETAIL_LABELS: Record<WorkflowStage, Record<StageState, string>> = {
  session: {
    done: 'התקיים בהשתתפות הילד/ה',
    active: 'בתיעוד',
    todo: 'טרם תועד',
    issue: 'התקיים ללא השתתפות מתועדת',
    none: 'לא רלוונטי',
  },
  recordings: {
    done: 'זמינים לכל תנאי שהוצג',
    active: 'בהעברה',
    todo: 'ממתינים להעברה',
    issue: 'חסרה הקלטה לתנאי שהוצג',
    none: 'אין הקלטות',
  },
  quality: {
    done: 'הושלמה',
    active: 'בבדיקה',
    todo: 'ממתינה לבדיקה',
    issue: 'תנאי ללא הקלטה שמישה',
    none: 'אין הקלטה זמינה',
  },
  mapping: {
    done: 'הושלם',
    active: 'בתהליך',
    todo: 'טרם התחיל',
    issue: 'נכשל',
    none: 'אין הקלטה מאושרת',
  },
  cdi: {
    done: 'הושלם',
    active: 'נשלח להורה',
    todo: 'טרם נשלח',
    issue: 'דורש בדיקה',
    none: 'אין רשומת שאלון',
  },
};

export const ATTENTION_LABELS: Record<AttentionKey | 'tasks_due', { title: string; unit: string }> =
  {
    review_pending: { title: 'הקלטות הממתינות לבקרת איכות', unit: 'הקלטות' },
    missing_recording: { title: 'תנאים שהוצגו ואין להם קובץ הקלטה זמין', unit: 'תנאים' },
    quality_unusable: { title: 'הקלטות שנמצאו לא שמישות', unit: 'הקלטות' },
    mapping_failed: { title: 'הקלטות שהמיפוי שלהן נכשל', unit: 'הקלטות' },
    mapping_waiting: { title: 'הקלטות מאושרות הממתינות למיפוי', unit: 'הקלטות' },
    cdi_incomplete: { title: 'שאלוני CDI-III שטרם הושלמו לאחר המפגש', unit: 'ילדים' },
    no_experiment: { title: 'ילדים שטרם תועד להם ניסוי', unit: 'ילדים' },
    tasks_due: { title: 'משימות שמועד היעד שלהן קרוב או חלף', unit: 'משימות' },
  };

export const VALIDATION_ERROR_LABELS: Record<ValidationErrorCode, string> = {
  required: 'שדה חובה.',
  invalid_identifier: 'יש להזין מזהה בלבד: אותיות לטיניות, ספרות, מקף או קו תחתון.',
  too_long: 'הערך ארוך מדי.',
  duplicate_code: 'קוד הנבדק כבר קיים במערכת.',
  ambiguous_code: 'קיים קוד נבדק הנבדל מקוד זה רק באפסים מובילים או בגודל האות.',
  invalid_date: 'התאריך אינו תקין.',
  invalid_number: 'יש להזין מספר, או להשאיר את השדה ריק אם הערך אינו ידוע.',
  must_be_positive: 'הערך חייב להיות גדול מאפס.',
  must_not_be_negative: 'הערך אינו יכול להיות שלילי.',
  must_be_whole: 'יש להזין מספר שלם.',
  percent_out_of_range: 'האחוז חייב להיות בין 0 ל־100.',
  percent_total: 'סכום אחוזי החשיפה חייב להיות 100, או פחות כאשר חלק מהאחוזים לא דווחו.',
  duplicate_language: 'השפה כבר מופיעה ברשימה.',
  unknown_researcher: 'הקוד אינו של חוקר/ת פעיל/ה במחקר. יש לבחור קוד מהרשימה.',
  recording_not_in_condition:
    'ההקלטה אינה מסווגת לתנאי הכתב המומצא של מפגש זה. יש לבחור הקלטה מהרשימה, או לסווג אותה תחילה בעמוד ההקלטות.',
  invalid_time:
    'יש להזין מועד בשניות (12.5), בדקות ושניות (1:05.250) או בשעות, דקות ושניות (1:02:03), או להשאיר ריק אם אינו ידוע.',
  time_not_applicable: 'כשלא היה דפדוף אין מועד אירוע. יש להשאיר את השדה ריק.',
  time_requires_recording: 'מועד האירוע נמדד מתחילת הקלטה. יש לבחור את ההקלטה, או להשאיר את המועד ריק.',
  reviewer_unknown:
    'לחשבון המחובר אין קוד חוקר/ת במחקר, ולכן אי אפשר לשמור בשמו/ה. יש לפנות למנהל/ת המחקר.',
  observation_not_available: 'התצפית שנבחרה אינה עוד מתצפיות הילד/ה. יש לבחור תצפית מהרשימה.',
  reason_required: 'יש לבחור נימוק: ההכרעה נוגעת למקרה שסומן לבדיקה או להחרגה.',
  end_before_start: 'סוף ההצגה חייב להיות אחרי תחילתה.',
  segment_time_invalid:
    'יש להזין זמן בתוך הווידאו בשניות (12.5), בדקות ושניות (1:05.250) או בשעות, דקות ושניות (1:02:03), עד 24 שעות.',
  image_not_current:
    'לתמונה זו נשמרה גרסה חדשה יותר. סימון חדש נעשה על הגרסה העדכנית; מקטעים קיימים נשארים על הגרסה שסומנה.',
};

/** שמות השדות המותרים לייבוא, כפי שהם מופיעים בגיליון של המעבדה. */
export const IMPORT_FIELD_LABELS: Record<ImportField, string> = {
  serialNumber: 'מספר סידורי',
  participantCode: 'מספר נבדק',
  ageMonths: 'גיל (בחודשים) ביום הניסוי',
  sex: 'מין',
  firstBook: 'ספר ראשון (שם הספר + שפה)',
  secondBook: 'ספר שני (שם הספר + שפה)',
  questionnaireCompleted: 'מילאו שאלון?',
};

export const MAPPING_ERROR_LABELS: Record<MappingErrorCode, string> = {
  required_not_mapped: 'שדה חובה. יש לבחור את העמודה שמכילה אותו.',
  column_mapped_twice: 'העמודה נבחרה ליותר משדה אחד.',
};

export const IMPORT_FILE_ERROR_LABELS: Record<ImportFileErrorCode, string> = {
  not_csv: 'הקובץ אינו קובץ CSV. יש לשמור את הגיליון בתבנית CSV (UTF-8) ולבחור אותו מחדש.',
  too_large: 'הקובץ גדול מדי. הגודל המרבי לייבוא הוא 2MB.',
  not_utf8: 'הקובץ אינו מקודד ב-UTF-8. יש לשמור אותו בתבנית CSV UTF-8 ולנסות שוב.',
  empty: 'הקובץ ריק.',
  no_data_rows: 'בקובץ יש שורת כותרות בלבד, ללא שורות נתונים.',
  too_many_rows: 'בקובץ יש יותר מדי שורות. אפשר לייבא עד 5,000 שורות בקובץ אחד.',
  read_failed: 'לא ניתן היה לקרוא את הקובץ. אפשר לנסות שוב.',
};

/** ההודעות מתארות את סוג הממצא בלבד, ואינן כוללות את תוכן התא. */
export const IMPORT_ISSUE_LABELS: Record<ImportIssueCode, string> = {
  malformed_row: 'מבנה השורה פגום (מירכאות שאינן סגורות)',
  missing_code: 'חסר מספר נבדק',
  invalid_code: 'מספר הנבדק אינו בתבנית מותרת (אותיות לטיניות, ספרות, מקף וקו תחתון)',
  duplicate_in_file: 'מספר הנבדק מופיע בשורה קודמת בקובץ',
  ambiguous_code_in_file: 'מספר הנבדק נבדל ממספר אחר בקובץ רק באפסים מובילים או בגודל האות',
  ambiguous_code_existing: 'מספר הנבדק נבדל מקוד של נבדק קיים רק באפסים מובילים או בגודל האות',
  age_not_a_number: 'הגיל אינו מספר – נשמר כחסר',
  age_not_positive: 'הגיל אינו מספר חיובי – נשמר כחסר',
  sex_unrecognized: 'ערך המין לא זוהה – נשמר כ"לא ידוע"',
  first_book_unrecognized: 'הספר הראשון לא זוהה – נשמר כחסר',
  second_book_unrecognized: 'הספר השני לא זוהה – נשמר כחסר',
  first_book_dash: 'בספר הראשון מופיע מקף – ההשתתפות וההקלטה אינן ידועות',
  second_book_dash: 'בספר השני מופיע מקף – ההשתתפות וההקלטה אינן ידועות',
  books_same_language: 'שני הספרים באותה שפה',
  books_same_story: 'אותו ספר מופיע פעמיים',
  questionnaire_unrecognized: 'ערך השאלון לא זוהה – מצב השאלון נשמר כלא ידוע',
};

export const IMPORT_ROW_STATUS_LABELS: Record<ImportRowStatus, string> = {
  ready: 'תקין – ייובא',
  review: 'דורש בדיקה',
  existing: 'נבדק קיים – לא ישתנה',
  duplicate: 'כפול בקובץ – לא ייובא',
  conflict: 'קוד לא חד-משמעי – לא ייובא',
  invalid: 'לא תקין – לא ייובא',
};

/** תווית שורה כאשר אופן הייבוא כולל השלמת מידע לנבדקים קיימים. */
export const IMPORT_ROW_STATUS_LABELS_WITH_COMPLETION: Partial<Record<ImportRowStatus, string>> = {
  existing: 'נבדק קיים – השלמת מידע חסר',
};

/** תווית שורה של נבדק/ת חדש/ה כאשר נבחרה השלמה בלבד. */
export const IMPORT_ROW_STATUS_LABELS_COMPLETION_ONLY: Partial<Record<ImportRowStatus, string>> = {
  ready: 'נבדק חדש – לא ייווצר',
  review: 'נבדק חדש – לא ייווצר',
  existing: 'נבדק קיים – השלמת מידע חסר',
};

export const IMPORT_MODE_LABELS: Record<ImportMode, { label: string; description: string }> = {
  create: {
    label: 'יצירת נבדקים חדשים',
    description: 'נבדקים שאינם קיימים במערכת ייווצרו. נבדקים קיימים אינם משתנים.',
  },
  complete: {
    label: 'השלמת מידע חסר לנבדקים קיימים',
    description:
      'שדות ריקים של נבדקים קיימים יושלמו מהקובץ, לפי התאמה מדויקת של מספר הנבדק. לא ייווצרו נבדקים.',
  },
  both: {
    label: 'יצירה והשלמה',
    description: 'נבדקים חדשים ייווצרו, ושדות ריקים של נבדקים קיימים יושלמו – בשמירה אחת.',
  },
};

export const COMPLETION_FIELD_LABELS: Record<CompletionField, string> = {
  sex: 'מין',
  ageMonths: 'גיל בחודשים במפגש',
  firstBook: 'ספר ראשון',
  secondBook: 'ספר שני',
  questionnaire: 'שאלון CDI-III',
};

export const COMPLETION_NOTE_LABELS: Record<CompletionNote, string> = {
  participant_archived: 'הנבדק/ת בארכיון – המידע לא יושלם.',
  no_session: 'לא רשום מפגש – הגיל והספרים לא יושלמו.',
  several_sessions:
    'רשומים כמה מפגשים – הגיל והספרים לא יושלמו, משום שלא ידוע לאיזה מפגש הם שייכים.',
  several_questionnaires: 'רשומים כמה שאלוני CDI-III – מצב השאלון לא יושלם.',
};

export const BACKUP_ERROR_LABELS: Record<BackupErrorCode, string> = {
  too_large: 'קובץ הגיבוי גדול מדי.',
  not_json: 'הקובץ אינו קובץ JSON תקין.',
  not_a_backup: 'הקובץ אינו קובץ גיבוי של מעבדת הקריאה.',
  unsupported_version: 'גרסת קובץ הגיבוי אינה נתמכת בגרסה זו של המערכת.',
  invalid_structure:
    'מבנה קובץ הגיבוי אינו תואם את מבנה הנתונים המותר. הקובץ נדחה במלואו ודבר לא נטען.',
};

/** תפקידים במחקר. */
export const STUDY_ROLE_LABELS: Record<StudyRole, string> = {
  admin: 'מנהל מחקר',
  researcher: 'חוקר',
  viewer: 'צופה',
};

/** סיווג הנתונים של מחקר במסד (`studies.data_origin`). */
export const DATA_CLASSIFICATION_LABELS: Record<DataOrigin, string> = {
  synthetic: 'נתונים סינתטיים',
  imported: 'נתונים מיובאים',
  study: 'נתוני מחקר',
};

/**
 * הודעות כישלון כניסה. ההודעות כלליות במכוון: אינן מבחינות בין משתמש שאינו קיים
 * לסיסמה שגויה או לחשבון חסום.
 */
export const SIGN_IN_FAILURE_MESSAGES: Record<SignInFailure, string> = {
  invalid_credentials: 'הכניסה נכשלה. יש לבדוק את כתובת הדוא״ל ואת הסיסמה ולנסות שוב.',
  rate_limited: 'בוצעו ניסיונות כניסה רבים מדי. יש להמתין מעט ולנסות שוב.',
  network: 'לא ניתן להתחבר לשרת. יש לבדוק את החיבור לרשת ולנסות שוב.',
  unavailable: 'שירות הכניסה אינו זמין כרגע. יש לנסות שוב מאוחר יותר.',
};

/** תיאור בעיות בהגדרות החיבור, למסך שגיאת ההגדרות. אינו כולל את הערכים עצמם. */
export const SUPABASE_CONFIG_PROBLEM_LABELS: Record<SupabaseConfigProblem, string> = {
  url_missing: 'חסרה כתובת הפרויקט.',
  key_missing: 'חסר המפתח הציבורי.',
  url_invalid: 'כתובת הפרויקט אינה כתובת תקינה.',
  url_insecure: 'כתובת הפרויקט חייבת להשתמש בפרוטוקול https.',
  url_has_path: 'כתובת הפרויקט צריכה לכלול את הכתובת הבסיסית בלבד, ללא נתיב.',
  url_has_credentials: 'כתובת הפרויקט אינה יכולה לכלול שם משתמש או סיסמה.',
  key_secret:
    'הוגדר מפתח סודי. אסור להשתמש בו בדפדפן; יש להחליף אותו מיד בממשק הניהול של Supabase.',
  key_legacy_jwt: 'הוגדר מפתח מהסוג הישן (JWT). יש להשתמש במפתח הציבורי (publishable).',
  key_not_publishable: 'המפתח שהוגדר אינו מפתח ציבורי (publishable).',
};

/** מצב החיבור והסנכרון עם מסד הנתונים, כפי שהוא מוצג בכותרת. */
export const SYNC_STATUS_LABELS: Record<SyncStatus, string> = {
  // "מחובר" לבדו עלול להתפרש כחיבור ל-Pupil Cloud; כאן מדובר במסד הנתונים בלבד.
  connected: 'מסד הנתונים מחובר',
  syncing: 'מסנכרן',
  saved: 'נשמר בהצלחה',
  save_error: 'שגיאה בשמירה',
  offline: 'אין חיבור',
};

/**
 * הודעות כישלון שמירה. ההודעות אינן מצטטות ערכים או הודעות של השרת, ומבהירות
 * שהשינויים לא נשמרו ושהם עדיין בטופס.
 */
export const SAVE_FAILURE_MESSAGES: Record<WriteFailureReason, string> = {
  conflict:
    'חוקר/ת אחר/ת עדכן/ה את הרשומה לאחר שהתחלת לערוך, ולכן השינויים שלך לא נשמרו. הם עדיין מוצגים בטופס. כדי להמשיך יש לטעון את הגרסה העדכנית ולהזין את השינויים מחדש.',
  duplicate:
    'השינויים לא נשמרו: רשומה עם קוד זהה או עם מזהה Pupil Cloud זהה כבר קיימת במחקר, ייתכן שנוספה זה עתה על ידי חוקר/ת אחר/ת. הנתונים נטענו מחדש; יש לבדוק את הקוד או את המזהה ולנסות שוב.',
  forbidden: 'השינויים לא נשמרו: התפקיד שלך במחקר אינו מתיר פעולה זו.',
  not_found: 'השינויים לא נשמרו: הרשומה לא נמצאה עוד במחקר. הנתונים נטענו מחדש.',
  invalid: 'מסד הנתונים דחה את אחד הערכים, והשינויים לא נשמרו. יש לבדוק את השדות ולנסות שוב.',
  unknown_reference:
    'השינויים לא נשמרו: קוד החוקר/ת או הספר אינו מוכר במחקר. יש לבחור ערך מהרשימה.',
  network:
    'אין חיבור למסד הנתונים, והשינויים לא נשמרו. הם נשארים בטופס, ואפשר לנסות שוב כשהחיבור יחזור.',
  access_lost: 'ההתחברות הסתיימה או שההרשאה בוטלה, והשינויים לא נשמרו.',
  server_outdated:
    'מסד הנתונים אינו מוכן עדיין לשמירה (פונקציית השמירה לא הותקנה). השינויים לא נשמרו. יש לפנות למנהל/ת המערכת.',
  busy: 'שמירה קודמת עדיין מתבצעת. יש להמתין לסיומה ולנסות שוב.',
  too_large:
    'השינוי גדול מדי לשמירה אחת (יותר מ־2,000 רשומות), ולא נשמר דבר. יש לפצל את הקובץ לכמה קבצים קטנים יותר.',
  failed: 'השמירה נכשלה, והשינויים נשארים בטופס. אפשר לנסות שוב.',
};

/** קישור ההקלטה ל-Pupil Cloud, לפי המזהה שתועד ברשומה. */
export const PUPIL_CLOUD_LINK_LABELS: Record<PupilCloudLinkStatus, string> = {
  linked: 'מקושרת',
  not_linked: 'לא מקושרת',
};

export const RECORDING_ROW_SCOPE_LABELS: Record<RecordingRowScope, string> = {
  recordings: 'הקלטות',
  missing: 'הקלטות צפויות חסרות',
  all: 'הכול',
};

export const RECORDING_GROUPING_LABELS: Record<RecordingGrouping, string> = {
  none: 'ללא קיבוץ',
  participant: 'לפי נבדק',
  condition: 'לפי תנאי',
};

export const HISTORY_ACTION_LABELS: Record<HistoryAction, string> = {
  insert: 'נוצרה',
  update: 'עודכנה',
  archive: 'הועברה לארכיון',
  restore: 'שוחזרה מהארכיון',
};

/** שמות השדות של הקלטה בהיסטוריית השינויים. שדה שאינו כאן מוצג בשמו הטכני. */
export const RECORDING_FIELD_LABELS: Readonly<Record<string, string>> = {
  pupilCloudId: 'מזהה Pupil Cloud',
  sessionId: 'מפגש',
  conditionId: 'תנאי הניסוי',
  durationSeconds: 'משך',
  availability: 'זמינות',
  qualityReview: 'בקרת איכות',
  mapping: 'מיפוי',
  aoiAnnotation: 'סימון אזורי עניין',
  qualityFlags: 'דגלי איכות',
  archivedAt: 'העברה לארכיון',
};

/** מצב החיבור ל-Pupil Cloud. "מחובר" מוצג רק לאחר בדיקה אמיתית של השירות בצד השרת. */
/** מצב החיבור, ובנוסף `checking` – בזמן שבדיקה מתבצעת. */
export const PUPIL_CLOUD_CONNECTION_LABELS: Record<PupilCloudConnection | 'checking', string> = {
  not_checked: 'טרם נבדק',
  not_configured: 'טרם הוגדר',
  checking: 'בודק חיבור',
  simulated: 'מצב הדגמה – ללא חיבור',
  connected: 'מחובר',
  partial: 'חיבור חלקי',
  unauthorized: 'הרשאה חסרה',
  project_not_verified: 'פרויקט המחקר לא אומת',
  error: 'שגיאת חיבור',
};

/** הסבר לתוצאת בדיקת החיבור. אינו מצטט את השרת ואינו כולל מזהים. */
export const PUPIL_CONNECTION_REASON_MESSAGES: Record<PupilConnectionReason, string> = {
  integration_disabled:
    'השילוב עם Pupil Cloud מושבת בהגדרות השרת (ברירת המחדל). לא נשלחה בקשה ל-Pupil Cloud.',
  missing_configuration:
    'חסרות הגדרות שרת לשילוב עם Pupil Cloud. לא נשלחה בקשה ל-Pupil Cloud.',
  invalid_configuration:
    'אחת מהגדרות השרת לשילוב אינה בתבנית תקינה. לא נשלחה בקשה ל-Pupil Cloud.',
  function_not_deployed: 'שירות בדיקת החיבור (Supabase Edge Function) טרם הותקן בפרויקט.',
  not_authenticated: 'ההתחברות אינה בתוקף. יש להתחבר מחדש.',
  not_member: 'אין חברות פעילה במחקר זה.',
  not_admin: 'בדיקת החיבור זמינה למנהלי המחקר בלבד.',
  study_archived: 'המחקר הועבר לארכיון, ולכן בדיקת החיבור אינה זמינה.',
  wrong_study: 'השילוב מוגדר עבור מחקר אחר, ולכן אינו זמין למחקר זה.',
  token_rejected: 'Pupil Cloud דחה את אסימון הגישה שהוגדר בשרת.',
  workspace_forbidden: 'לאסימון הגישה אין הרשאה לסביבת העבודה שהוגדרה.',
  project_forbidden: 'לאסימון הגישה אין הרשאה לפרויקט המחקר שהוגדר.',
  workspace_not_found: 'סביבת העבודה שהוגדרה לא נמצאה ב-Pupil Cloud.',
  workspace_mismatch: 'Pupil Cloud החזיר סביבת עבודה אחרת מזו שהוגדרה.',
  project_not_found: 'פרויקט המחקר שהוגדר לא נמצא בסביבת העבודה.',
  project_mismatch: 'Pupil Cloud החזיר פרויקט אחר מזה שהוגדר.',
  project_name_mismatch:
    'שם הפרויקט שהוגדר אינו daniel test. ייתכן שהוגדר מזהה של פרויקט של מחקר אחר.',
  upstream_timeout: 'Pupil Cloud לא השיב בזמן. אפשר לנסות שוב.',
  rate_limited: 'Pupil Cloud הגביל זמנית את מספר הבקשות. יש להמתין לפני בדיקה נוספת.',
  upstream_unavailable: 'Pupil Cloud אינו זמין כעת.',
  malformed_response: 'התקבלה תשובה בלתי צפויה, ולכן ההגדרות לא אומתו.',
  membership_check_unavailable: 'לא ניתן היה לאמת את ההרשאה במחקר. אפשר לנסות שוב.',
  invalid_request: 'השירות דחה את הבקשה כבלתי תקינה.',
  service_unreachable: 'לא ניתן היה להגיע לשירות בדיקת החיבור.',
};

export const PUPIL_CONNECTION_CHECK_LABELS: Record<PupilConnectionCheck, string> = {
  membership: 'הרשאת מנהל/ת במחקר',
  configuration: 'הגדרות השרת',
  study: 'שיוך למחקר המורשה',
  token: 'אסימון הגישה ל-Pupil Cloud',
  workspace: 'סביבת העבודה',
  project: 'פרויקט המחקר',
};

export const PUPIL_CHECK_OUTCOME_LABELS: Record<PupilCheckOutcome, string> = {
  passed: 'עבר',
  failed: 'נכשל',
  incomplete: 'לא הושלם',
  not_run: 'לא נבדק',
};

export const PUPIL_CLOUD_FAILURE_MESSAGES: Record<PupilCloudFailure, string> = {
  not_configured:
    'החיבור ל-Pupil Cloud טרם הוגדר. החיבור יפעל דרך שירות מאובטח בצד השרת, לאחר אישור הצוות.',
  not_enabled: 'הפעולה אינה זמינה בסביבת עבודה זו.',
  unavailable: 'השירות אינו זמין כעת, ולא התקבלו נתונים. אפשר לנסות שוב מאוחר יותר.',
  unauthorized: 'השירות דחה את הבקשה: חסרה הרשאה.',
  project_not_verified: 'פרויקט המחקר ב-Pupil Cloud לא אומת, ולכן לא התקבלו נתונים.',
  refused: 'השירות דחה את הבקשה, ודבר לא נשמר.',
  conflict: 'הנתונים במחקר השתנו במקביל, ודבר לא נשמר בבקשה זו. אפשר לרענן ולנסות שוב.',
  failed: 'הפעולה נכשלה, ולא התקבלו נתונים. אפשר לנסות שוב.',
};

/**
 * הסבר לקוד סיבה מהשירותים בצד השרת (בדיקת חיבור, גילוי, סנכרון). אינו מצטט את
 * השרת ואינו כולל מזהים.
 */
export const PUPIL_SERVICE_REASON_MESSAGES: Record<PupilServiceReason, string> = {
  ...PUPIL_CONNECTION_REASON_MESSAGES,
  function_not_deployed: 'השירות (Supabase Edge Function) טרם הותקן בפרויקט.',
  not_admin: 'הפעולה זמינה למנהלי המחקר בלבד.',
  not_writer: 'הפעולה זמינה לחוקרים ולמנהלי המחקר בלבד.',
  study_archived: 'המחקר הועבר לארכיון, ולכן הפעולה אינה זמינה.',
  service_unreachable: 'לא ניתן היה להגיע לשירות בצד השרת.',
  membership_unverifiable: 'Pupil Cloud לא החזיר את רשימת ההקלטות של הפרויקט, ולכן לא ניתן לאמת שייכות.',
  project_too_large: 'בפרויקט יותר הקלטות ממה שהשירות מעבד בשלב זה (2,000).',
  synthetic_study:
    'המחקר מסווג כנתונים סינתטיים, ולכן ייבוא הקלטות אמיתיות חסום. הייבוא נפתח לאחר שהצוות משנה את סיווג המחקר לנתוני מחקר.',
  study_not_authorized:
    'סיווג המחקר אינו "נתוני מחקר", ולכן ייבוא הקלטות מ-Pupil Cloud חסום.',
  recording_refused: 'אחת ההקלטות או יותר לא אושרו לשמירה, ולכן דבר לא נשמר בבקשה זו.',
  recording_not_in_project: 'ההקלטה אינה שייכת לפרויקט המחקר שאומת, ולכן לא נבדקה.',
  recording_unavailable: 'פרטי ההקלטה לא נקראו מ-Pupil Cloud, ולכן הפעולה לא בוצעה. אין בכך ללמד שאין להקלטה נתונים.',
  metadata_unavailable: 'פרטי אחת ההקלטות או יותר לא נקראו מחדש ב-Pupil Cloud, ולכן דבר לא נשמר.',
  migration_missing: 'מסד הנתונים אינו מעודכן: יש להריץ את מיגרציה 0007 לפני הסנכרון.',
  study_data_unavailable: 'לא ניתן היה לקרוא את נתוני המחקר במסד. אפשר לנסות שוב.',
  concurrent_change: 'הנתונים במחקר השתנו במקביל (למשל סנכרון של חוקר/ת אחר/ת). דבר לא נשמר בבקשה זו.',
  save_rejected: 'מסד הנתונים דחה את השמירה. דבר לא נשמר.',
  save_outcome_unknown:
    'לא התקבל אישור לשמירה, וייתכן שנשמרה. הנתונים נטענים מחדש; סנכרון חוזר בטוח ואינו יוצר כפילויות.',
  listing_changed: 'רשימת ההקלטות בפרויקט השתנתה במהלך הגילוי. יש לחפש שוב.',
  recording_not_in_study: 'ההקלטה אינה רשומה במחקר, או שהועברה לארכיון, ולכן נתוניה לא נמשכו.',
  recording_trashed: 'ההקלטה נמצאת בסל המחזור של Pupil Cloud.',
  recording_not_uploaded: 'העלאת ההקלטה ל-Pupil Cloud לא הושלמה.',
  recording_processing: 'ההקלטה עדיין בעיבוד ב-Pupil Cloud. אפשר לנסות שוב מאוחר יותר.',
  recording_processing_failed: 'Pupil Cloud דיווח שעיבוד ההקלטה נכשל. יש לבדוק אותה ב-Pupil Cloud.',
  storage_disabled: 'השמירה של סוג קבצים זה כבויה במחקר, ולכן הנתונים לא נמשכו.',
  storage_not_ready: 'מאגר הקבצים טרם הוגדר במסד (מיגרציה 0015).',
  experimental_disabled:
    'הגישה הניסיונית להעשרות כבויה בשרת. הכתובות אינן במפרט הרשמי של Pupil Cloud, ולכן רק מנהל/ת יכול/ה להפעיל אותה. אפשר לייבא ייצוא שהורד ידנית.',
  enrichment_not_in_project: 'ההעשרה אינה ברשימת ההעשרות של פרויקט המחקר, ולכן לא נמשכה.',
  export_not_ready: 'Pupil Cloud עדיין אינו מוכן לייצא את ההקלטה. אפשר לנסות שוב מאוחר יותר.',
  address_not_found: 'Pupil Cloud לא מצא את הייצוא: המזהה שגוי, או שהכתובת אינה נתמכת. אין ללמוד מכך שהנתונים חסרים.',
  access_denied: 'לאסימון שבשרת אין הרשאה לייצוא זה ב-Pupil Cloud.',
  redirected: 'Pupil Cloud הפנה לכתובת אחרת. מטעמי אבטחה ההפניה לא נפתחה. אפשר לייבא ייצוא שהורד ידנית.',
  file_too_large: 'הארכיון גדול מ-200MB, ולכן אינו נמשך אוטומטית. אפשר לייבא ייצוא שהורד ידנית.',
  unexpected_answer: 'Pupil Cloud השיב במבנה שאינו מוכר, ולכן דבר לא נמשך.',
  transfer_interrupted: 'ההורדה נקטעה לפני שהסתיימה. דבר מההורדה הזו לא נשמר. אפשר לנסות שוב.',
};

/* ---------- עותקים פרטיים של וידאו הסצנה (שלב 18F) ---------- */

export const SCENE_VIDEO_FAILURE_LABELS: Record<SceneVideoFailure, string> = {
  ...PUPIL_SERVICE_REASON_MESSAGES,
  synthetic_study: 'המחקר מסווג כנתונים סינתטיים, ולכן העתקת הקלטות אמיתיות חסומה.',
  study_not_authorized: 'סיווג המחקר אינו "נתוני מחקר", ולכן העתקת הקלטות חסומה.',
  recording_not_in_project: 'ההקלטה אינה שייכת לפרויקט המחקר שאומת, ולכן לא הועתקה.',
  recording_not_in_study: 'ההקלטה אינה רשומה במחקר, או שהועברה לארכיון, ולכן לא הועתקה.',
  storage_disabled: 'שמירת עותקי וידאו כבויה במחקר.',
  storage_not_ready: 'האחסון של עותקי הווידאו טרם הוגדר במסד (מיגרציה 0018).',
  file_too_large: 'הווידאו גדול מהמגבלה של האחסון, ולכן לא נשמר. יש לבדוק את מגבלת גודל הקובץ בפרויקט Supabase.',
  redirected: 'Pupil Cloud הפנה לכתובת אחרת. מטעמי אבטחה ההפניה לא נפתחה, והווידאו לא הועתק.',
  unexpected_answer: 'Pupil Cloud השיב במבנה שאינו מוכר, ולכן דבר לא נשמר.',
  transfer_interrupted: 'ההעתקה נקטעה לפני שהסתיימה. אפשר לנסות שוב.',
  video_copy_disabled: 'העתקת וידאו כבויה בשרת.',
  video_view_disabled: 'הצפייה בווידאו מ-Pupil Cloud כבויה בשרת.',
  already_stored: 'להקלטה זו כבר יש עותק שמור.',
  copy_in_progress: 'ההקלטה כבר בהעתקה. אם ההעתקה נקטעה, אפשר לנסות שוב אחרי 15 דקות.',
  participant_withdrawn: 'הילד/ה פרש/ה מהמחקר, ולכן הווידאו אינו מועתק.',
  not_permitted: 'אין הרשאה לפעולה זו, או שהעותק אינו זמין עוד.',
  storage_refused: 'האחסון דחה את הווידאו. דבר לא נשמר.',
  storage_quota: 'מכסת האחסון של פרויקט Supabase מוצתה. דבר לא נשמר.',
  storage_unavailable: 'האחסון אינו זמין כרגע. דבר לא נשמר. אפשר לנסות שוב.',
  video_not_found: 'בייצוא של ההקלטה לא נמצא וידאו סצנה.',
  several_videos: 'בייצוא יש כמה קובצי וידאו סצנה, ואין דרך לקבוע מי מהם מתאים. דבר לא נשמר.',
  recording_mismatch: 'מזהה ההקלטה בייצוא אינו זהה למזהה שנשמר במחקר. דבר לא נשמר.',
  archive_damaged: 'הייצוא הגיע פגום או קטוע. דבר לא נשמר. אפשר לנסות שוב.',
  archive_unsupported: 'מבנה הארכיון אינו נתמך. דבר לא נשמר.',
  time_limit: 'ההעתקה חרגה ממגבלת הזמן של השרת. ייתכן שההקלטה ארוכה מדי להעתקה בדרך זו.',
  not_confirmed: 'לא התקבל אישור מהמסד שהעותק נשמר. יש לבדוק את מצב ההקלטה לפני ניסיון נוסף.',
  copy_interrupted: 'הדיווח מהשרת נקטע, ולכן לא ידוע אם העותק נשמר. המצב המוצג נקרא מחדש מהמסד.',
  cancelled: 'ההעתקה בוטלה.',
  session_expired: 'ההתחברות פגה. יש להיכנס מחדש.',
  conflict: 'מצב העותק השתנה בינתיים. הרשימה נקראה מחדש.',
  not_ready: 'האחסון של עותקי הווידאו טרם הוגדר במסד (מיגרציה 0018).',
  network: 'אין חיבור לשרת. אפשר לנסות שוב.',
  failed: 'הפעולה נכשלה. אפשר לנסות שוב.',
};

/** צפייה בלי עותק (שלב 19B): אותם קודים, במילים של צפייה. */
export const RECORDING_VIEW_FAILURE_LABELS: Record<SceneVideoFailure, string> = {
  ...SCENE_VIDEO_FAILURE_LABELS,
  function_not_deployed: 'שירות הצפייה (pupil-view-recording) טרם הותקן בפרויקט Supabase.',
  video_view_disabled:
    'הצפייה בווידאו כבויה בשרת. ההפעלה נעשית על ידי הצוות: הסוד PUPIL_VIDEO_VIEW_ENABLED בהגדרות של Supabase.',
  synthetic_study: 'המחקר מסווג כנתונים סינתטיים, ולכן צפייה בהקלטות אמיתיות חסומה.',
  study_not_authorized: 'סיווג המחקר אינו "נתוני מחקר", ולכן הצפייה בהקלטות חסומה.',
  recording_not_in_project: 'ההקלטה אינה שייכת לפרויקט המחקר שאומת, ולכן לא נפתחה.',
  recording_not_in_study: 'ההקלטה אינה רשומה במחקר, או שהועברה לארכיון, ולכן לא נפתחה.',
  participant_withdrawn: 'הילד/ה פרש/ה מהמחקר, ולכן הווידאו אינו מוצג.',
  file_too_large: 'ההקלטה גדולה מ-1GB, ולכן אינה נפתחת כאן. אפשר לצפות בה ב-Pupil Cloud.',
  redirected: 'Pupil Cloud הפנה לכתובת אחרת. מטעמי אבטחה ההפניה לא נפתחה.',
  unexpected_answer: 'Pupil Cloud השיב במבנה שאינו מוכר, ולכן הווידאו לא נפתח.',
  upstream_timeout:
    'Pupil Cloud לא הכין את ההקלטה במסגרת הזמן של השרת. ניסיון חוזר עשוי להצליח; אם לא, אפשר לצפות בה ב-Pupil Cloud.',
  transfer_interrupted:
    'ההעברה נקטעה לפני שהסתיימה. הסיבה עשויה להיות החיבור, או הקלטה ארוכה מדי למגבלת הזמן של השרת. אפשר לנסות שוב.',
  several_videos: 'בייצוא יש כמה קובצי וידאו סצנה, ואין דרך לקבוע מי מהם מתאים.',
  recording_mismatch: 'מזהה ההקלטה בייצוא אינו זהה למזהה שנשמר במחקר, ולכן הווידאו אינו מוצג.',
  archive_damaged: 'הייצוא הגיע פגום או קטוע. אפשר לנסות שוב.',
  archive_unsupported: 'מבנה הארכיון אינו נתמך.',
  cancelled: 'ההעברה בוטלה.',
};

export const SCENE_GAZE_PROBLEM_LABELS: Record<SceneGazeProblem, string> = {
  files_missing:
    'להצגת המבט נדרשים שלושה קבצים שמורים של ההקלטה: מבט, קיבועים וזמני הפריימים. אפשר למשוך אותם במקטע "נתוני מחקר" של ההקלטה.',
  unreadable: 'קובצי המבט השמורים לא נקראו, ולכן המבט אינו מוצג.',
  other_recording: 'קובצי המבט אינם של ההקלטה הזו, ולכן המבט אינו מוצג.',
};

export const SCENE_GAZE_MISMATCH_LABELS: Record<SceneGazeMismatch, string> = {
  size: 'גודל התמונה של הווידאו אינו 1600×1200, הגודל המתועד של מצלמת הסצנה, ולכן המבט אינו מוצג.',
  duration: 'משך הווידאו אינו תואם את זמני הפריימים של ההקלטה, ולכן המבט אינו מוצג: הוא היה עלול להופיע ברגע הלא נכון.',
};

/* ---------- אבחון נתונים (שלב 18A) ---------- */

export const DIAGNOSTIC_CAPABILITY_LABELS: Record<DiagnosticCapability, string> = {
  recording_processing: 'עיבוד המבט של ההקלטה ב-Pupil Cloud',
  file_manifest: 'רשימת הקבצים של ההקלטה',
  raw_fixations: 'קיבועים גולמיים (לא ממופים)',
  raw_gaze: 'נתוני מבט גולמיים',
  scene_video: 'וידאו הסצנה',
  timeseries_export: 'ייצוא Timeseries של ההקלטה',
  recording_events: 'אירועים בהקלטה',
  aoi_labels: 'תוויות AOI בפרויקט',
  aoi_statistics: 'סטטיסטיקת AOI של העשרה',
  aoi_geometry: 'גאומטריית AOI',
  enrichment_list: 'רשימת ההעשרות בפרויקט',
  enrichment_export: 'ייצוא תוצאות ההעשרה',
  mapped_fixations: 'קיבועים ממופים לתמונת הייחוס',
  aoi_fixations: 'שיוך קיבועים ל-AOI של Pupil Cloud',
  section_timestamps: 'זמני המקטעים (sections)',
};

export const DIAGNOSTIC_STATUS_LABELS: Record<DiagnosticStatus, string> = {
  available: 'זמין',
  unavailable: 'לא קיים',
  unsupported: 'לא נתמך',
  not_verified: 'טרם אומת',
  manual_export: 'נדרש ייצוא ידני',
};

export const DIAGNOSTIC_STATUS_DESCRIPTIONS: Record<DiagnosticStatus, string> = {
  available: 'תשובת Pupil Cloud הראתה שהנתון קיים.',
  unavailable: 'תשובת Pupil Cloud הראתה במפורש שהנתון אינו קיים.',
  unsupported: 'אין ב-API דרך קריאה מתועדת לנתון.',
  not_verified: 'לא נבדק, או שהתשובה אינה מכריעה. אין ללמוד מכך שהנתון חסר.',
  manual_export: 'יש להוריד את ייצוא ההעשרה מ-Pupil Cloud ולייבא אותו בעמוד "הכנה לניתוח".',
};

export const DIAGNOSTIC_EVIDENCE_LABELS: Record<DiagnosticEvidence, string> = {
  specification: 'מפרט ה-API הרשמי',
  official_example: 'דוגמה רשמית, מחוץ למפרט',
  documentation: 'תיעוד הייצוא',
};

export const DIAGNOSTIC_NOTE_LABELS: Record<DiagnosticNote, string> = {
  listed_in_manifest: 'מופיע ברשימת הקבצים; הקובץ לא נפתח.',
  not_in_manifest: 'אינו מופיע בשם מוכר ברשימת הקבצים. ייתכן שהוא זמין רק בייצוא.',
  manifest_unavailable: 'רשימת הקבצים לא נקראה, ולכן אין מסקנה.',
  archive_not_opened: 'הייצוא התחיל ונעצר מיד. תוכן הארכיון לא נבדק.',
  read_from_export: 'נקרא מתוך ייצוא ההעשרה.',
  export_not_mapped: 'הקואורדינטות בייצוא הן של מצלמת הסצנה, ולא של תמונת הייחוס.',
  normalized_coordinates: 'קואורדינטות מנורמלות של משטח (Marker Mapper), ולא פיקסלים של תמונת ייחוס.',
  columns_not_recognized: 'הקובץ נקרא, אך העמודות הנדרשות לא זוהו.',
  no_rows_for_recording: 'הקובץ נקרא, ואין בו שורות של ההקלטה שנבחרה.',
  none_defined: 'התקבלה רשימה ריקה.',
  not_processed: 'Pupil Cloud מדווח שעיבוד ההקלטה לא הושלם.',
  processing_unknown: 'מצב העיבוד לא דווח.',
  enrichment_id_needed: 'יש להזין מזהה העשרה.',
  examples_not_requested: 'לא נבדק: הבדיקה המורחבת לא סומנה.',
  no_documented_method: 'המפרט אינו כולל קריאה של צורות ה-AOI.',
  address_not_found: 'הכתובת לא נמצאה או שהמזהה שגוי. אין ללמוד מכך שהנתון חסר.',
  access_denied: 'לאסימון שבשרת אין הרשאה לנתון.',
  redirected: 'התקבלה הפניה לכתובת אחרת. ההפניה לא נפתחה.',
  too_large: 'גדול מהמגבלה של האבחון; התוכן לא נבדק.',
  unexpected_answer: 'התקבלה תשובה במבנה שאינו מוכר.',
  timeout: 'לא התקבלה תשובה בזמן.',
  rate_limited: 'Pupil Cloud הגביל זמנית את מספר הבקשות.',
  service_error: 'Pupil Cloud החזיר שגיאה.',
  not_attempted: 'האבחון נעצר לפני בדיקה זו.',
};

export const DIAGNOSTIC_FILE_CATEGORY_LABELS: Record<DiagnosticFileCategory, string> = {
  fixations: 'קיבועים',
  gaze: 'מבט',
  scene_video: 'וידאו הסצנה',
  eye_video: 'וידאו העיניים',
  eye_state: 'מצב העין',
  blinks: 'מצמוצים',
  worn: 'זיהוי הרכבה',
  motion: 'חיישן תנועה',
  events: 'אירועים',
  calibration: 'כיול',
  metadata: 'מטא־נתונים',
  other: 'קבצים אחרים',
};

export const DIAGNOSTIC_COORDINATE_LABELS: Record<NonNullable<DiagnosticExportFile['coordinates']>, string> = {
  reference_image_px: 'ממופה: פיקסלים של תמונת הייחוס',
  surface_normalized: 'ממופה: משטח, ערכים מנורמלים',
  scene_camera_px: 'גולמי: פיקסלים של מצלמת הסצנה',
};

/** ממצא על הקלטה שנמצאה. */
export const DISCOVERY_ISSUE_LABELS: Record<DiscoveryIssue, string> = {
  recording_not_in_project: 'ההקלטה אינה ברשימת פרויקט המחקר',
  recording_not_found: 'ההקלטה לא נמצאה ב-Pupil Cloud',
  access_denied: 'אין הרשאה לקרוא את ההקלטה',
  scope_mismatch: 'ההקלטה שייכת לסביבת עבודה אחרת',
  fetch_timeout: 'Pupil Cloud לא השיב בזמן',
  fetch_failed: 'קריאת הפרטים נכשלה',
  wearer_missing: 'להקלטה אין Wearer',
  wearer_unavailable: 'פרטי ה-Wearer לא נקראו',
  wearer_name_invalid: 'שם ה-Wearer אינו קוד נבדק/ת תקין (השם אינו מוצג)',
  recorded_at_missing: 'מועד ההקלטה אינו ידוע',
  duration_missing: 'משך ההקלטה אינו ידוע',
};

/** סיבת דחייה של הקלטה בסנכרון. */
export const SYNC_ISSUE_LABELS: Record<RecordingSyncIssue, string> = {
  ...DISCOVERY_ISSUE_LABELS,
  not_attempted: 'לא נבדקה',
  recording_trashed: 'ההקלטה בסל המחזור של Pupil Cloud',
  participant_mismatch: 'שם ה-Wearer אינו תואם את קוד הנבדק/ת',
  date_mismatch: 'תאריך ההקלטה אינו תואם את תאריך המפגש',
  participant_not_found: 'הנבדק/ת לא נמצא/ה במחקר',
  participant_archived: 'הנבדק/ת הועבר/ה לארכיון',
  session_not_found: 'המפגש לא נמצא במחקר',
  session_ambiguous: 'לנבדק/ת כמה מפגשים בתאריך ההקלטה',
  code_conflict: 'מספר הצמד כבר בשימוש; יש לרענן ולנסות שוב',
};

export const DISCOVERY_STOP_LABELS: Record<DiscoveryStopReason, string> = {
  rate_limited: 'Pupil Cloud הגביל זמנית את מספר הבקשות',
  time_limit: 'הגילוי לא הושלם בזמן שהוקצב',
  listing_changed: 'רשימת ההקלטות בפרויקט השתנתה במהלך הגילוי',
  service_error: 'השירות הפסיק להשיב במהלך הגילוי',
};

export const DISCOVERED_PROCESSING_LABELS: Record<DiscoveredProcessing, string> = {
  processed: 'עובדה',
  processing: 'בעיבוד',
  error: 'שגיאת עיבוד',
  unknown: 'לא ידוע',
};

export const DISCOVERED_AVAILABILITY_LABELS: Record<DiscoveredAvailability, string> = {
  available: 'זמינה',
  upload_incomplete: 'ההעלאה לא הושלמה',
  trashed: 'בסל המחזור',
};

export const SIMILAR_CODE_REASON_LABELS: Record<SimilarCodeReason, string> = {
  code_differs_by_case: 'קוד רשום שונה באותיות גדולות/קטנות בלבד',
  code_differs_by_leading_zeros: 'קוד רשום שונה באפסים מובילים',
  twin_suffix_missing: 'במחקר רשום קוד זה עם סיומת תאומים',
  twin_suffix_added: 'במחקר רשום קוד זה ללא סיומת התאומים',
};

/** שיוך הנבדק/ת בשלב "זיהוי נבדקים". */
export const PARTICIPANT_RESOLUTION_LABELS: Record<ParticipantResolution['kind'], string> = {
  existing: 'נבדק/ת קיים/ת',
  create: 'ייווצר נבדק/ת חדש/ה',
  awaiting_approval: 'נבדק/ת חדש/ה – ממתין לאישור יצירה',
  needs_review: 'נדרשת בדיקה ידנית',
  unresolved: 'נבדק לא נמצא',
  blocked: 'הנבדק/ת הועבר/ה לארכיון',
};

/** שיוך הניסוי בשלב "שיוך לניסוי". כל ילד/ה משתתף/ת בניסוי אחד (מפגש אחד). */
export const SESSION_RESOLUTION_LABELS: Record<SessionResolution['kind'], string> = {
  existing: 'הניסוי של הנבדק/ת',
  create: 'ייווצר ניסוי',
  awaiting_approval: 'ניסוי חדש מוצע – ממתין לאישור',
  choose: 'נדרשת בחירת ניסוי',
  pending_participant: 'ממתין לשיוך הנבדק/ת',
  blocked: 'לא ניתן לשייך כעת',
};

/** מדוע אי אפשר לשייך כעת את הקלטות התאריך. */
export const SESSION_BLOCKED_REASON_LABELS: Record<SessionBlockedReason, string> = {
  date_unknown: 'מועד ההקלטה אינו ידוע, ולכן לא ניתן ליצור לפיו ניסוי.',
  other_date:
    'ניסוי חדש נוצר רק בתאריך ההקלטה המוקדמת. אחרי שיסונכרן, ההקלטות מתאריך זה יוצעו לצירוף לאותו ניסוי.',
};

export const ONBOARDING_RECORDING_STATE_LABELS: Record<OnboardingRecordingState, string> = {
  candidate: 'טרם סונכרנה',
  synced: 'כבר סונכרנה',
  trashed: 'בסל המחזור של Pupil Cloud',
  retrieval_failed: 'הפרטים לא נקראו',
};

/** סיווג ההקלטה לספר ולשפה (תנאי ניסוי). הקלטה ללא סיווג היא רשומה תקינה. */
export const RECORDING_CLASSIFICATION_LABELS: Record<RecordingClassification, string> = {
  classified: 'סווגה',
  awaiting: 'ממתינה לסיווג ספר',
};

/** תוצאת סקירת הסיווג הידנית (שלב 10B.1). */
export const CLASSIFICATION_STATUS_LABELS: Record<ClassificationStatus, string> = {
  pending: 'ממתינה לסיווג',
  verified: 'סווגה ואומתה',
  test_clip: 'קטע בדיקה',
  cannot_determine: 'לא ניתן לקבוע',
};

/** הסבר קצר לכל תוצאה, בטופס הסיווג. */
export const CLASSIFICATION_STATUS_HINTS: Record<ClassificationStatus, string> = {
  pending: 'הקטע טרם נסקר, או שהסקירה לא הושלמה.',
  verified: 'הספר ושפת ההדפסה נראו בווידאו, והקטע משויך לתנאי של המפגש.',
  test_clip: 'קטע בדיקה או כיול שאינו שייך לאף תנאי.',
  cannot_determine: 'נצפה בקטע, אך אי אפשר לקבוע איזה ספר הוצג.',
};

/** הבדל בין מה שנראה בקטע לבין מה שתועד לתנאי. נשמר לבדיקה ואינו מתוקן. */
export const CLASSIFICATION_DEVIATION_LABELS: Record<ClassificationDeviation, string> = {
  story_differs: 'הספר שנראה בקטע שונה מהספר שתועד לתנאי.',
  printed_language_differs: 'שפת ההדפסה שנראתה בקטע שונה מהשפה שתועדה לתנאי.',
  condition_not_documented: 'הספר או השפה של התנאי לא תועדו במפגש.',
};

/**
 * כיוון התנועה הפיזית של הדף (H3), מנקודת המבט של הילד/ה, בניסוח קצר לרשימות.
 * התווית אומרת תמיד מאיזה צד ואל איזה צד עבר הדף.
 */
export const PAGE_TURN_DIRECTION_LABELS: Record<PageTurnDirection, string> = {
  left_to_right: 'הדף עבר משמאל הילד/ה אל ימין הילד/ה',
  right_to_left: 'הדף עבר מימין הילד/ה אל שמאל הילד/ה',
  no_turn: 'לא היה דפדוף',
  assisted: 'דפדוף בסיוע (גרסת קידוד 1)',
  unclear: 'לא ניתן לראות מאיזה צד לאיזה צד עבר הדף',
};

/** אפשרויות הכיוון בטופס התצפית: ניסוח מלא, מצד אל צד, מנקודת המבט של הילד/ה. */
export const PAGE_TURN_DIRECTION_OPTION_LABELS: Record<PageTurnDirection, string> = {
  left_to_right: 'הדף עבר מצד שמאל של הילד/ה אל צד ימין של הילד/ה',
  right_to_left: 'הדף עבר מצד ימין של הילד/ה אל צד שמאל של הילד/ה',
  no_turn: 'לא היה דפדוף בקטע',
  assisted: 'דפדוף בסיוע (גרסת קידוד 1)',
  unclear: 'היה דפדוף, אך לא ניתן לראות מאיזה צד לאיזה צד עבר הדף',
};

export const OPEN_AT_MIDDLE_LABELS: Record<OpenAtMiddle, string> = {
  yes: 'כן',
  no: 'לא',
  unknown: 'לא תועד',
};

export const START_CAPTURED_LABELS: Record<StartCaptured, string> = {
  yes: 'כן, הקטע מתעד את הגשת הספר ואת הפעולה הראשונה בו',
  no: 'לא, תחילת ההצגה של הספר לא צולמה',
  unknown: 'לא ניתן לקבוע',
};

export const TURN_ASSISTANCE_LABELS: Record<TurnAssistance, string> = {
  independent: 'הילד/ה הפך/ה את הדף לבד',
  assisted: 'בסיוע: מבוגר/ת הפך/ה, הוביל/ה או החזיק/ה את הדף',
  unknown: 'לא ניתן לקבוע',
};

/** הקוד המוסכם של הפעולה הראשונה (`first_turn`), כפי שהוא מופיע בייצוא. */
export const FIRST_TURN_LABELS: Record<
  'left_to_right' | 'right_to_left' | 'no_turn' | 'assisted' | 'unclear' | 'not_reviewed',
  string
> = {
  left_to_right: 'דפדוף עצמאי משמאל הילד/ה אל ימינו/ה',
  right_to_left: 'דפדוף עצמאי מימין הילד/ה אל שמאלו/ה',
  no_turn: 'לא היה דפדוף',
  assisted: 'הפעולה נעשתה בסיוע',
  unclear: 'לא ברור',
  not_reviewed: 'טרם נסקר',
};

export const H3_DECISION_OUTCOME_LABELS: Record<H3DecisionOutcome, string> = {
  approved: 'אישור תצפית כתצפית הפרוטוקול',
  excluded: 'החרגה מ-H3',
};

export const H3_DECISION_REASON_LABELS: Record<H3DecisionReason, string> = {
  first_observed_turn: 'זו הפעולה הראשונה שנצפתה במפגש הפרוטוקול',
  start_verified: 'תחילת ההצגה אומתה ממקור אחר (קטע אחר או תיעוד המפגש)',
  presentation_verified: 'אופן הגשת הספר אומת לפי תיעוד המפגש',
  first_independent_after_assisted: 'הדפדוף העצמאי הראשון אחרי פעולה בסיוע, לפי החלטת הצוות',
  consensus_review: 'הכרעה אחרי סקירה משותפת של התצפיות',
  protocol_session: 'זה המפגש שנקבע כמפגש הפרוטוקול',
  protocol_deviation: 'חריגה מהפרוטוקול',
  video_insufficient: 'הווידאו אינו מאפשר קביעה',
  other: 'אחר (מתועד מחוץ למערכת)',
};

/** דגלים לבדיקה: מקרים שהמערכת אינה מכריעה בהם בעצמה. */
export const H3_FLAG_LABELS: Record<H3Flag, string> = {
  assisted_first_action:
    'הפעולה הראשונה שנצפתה נעשתה בסיוע, ויש תצפיות מאוחרות יותר. המערכת אינה בוחרת פעולה מאוחרת יותר בעצמה.',
  start_not_captured: 'תחילת ההצגה של הספר לא צולמה או שלא ניתן לקבוע זאת.',
  chronology_uncertain: 'סדר הקטעים של התנאי אינו ודאי (קטע ללא מועד התחלה או תצפית ללא קטע).',
  later_clip: 'התצפית בקטע מאוחר; ייתכן שהפעולה הראשונה בקטע מוקדם יותר.',
  non_standard_presentation: 'הספר לא הוגש פתוח באמצע, או שהדבר לא תועד.',
  multiple_sessions: 'יש תצפיות מכמה מפגשים. יש לבחור את מפגש הפרוטוקול.',
  conflicting_observations:
    'יש תצפיות שונות זו מזו (קטע, כיוון, סיוע, תיעוד תחילת ההצגה או אופן ההגשה).',
  multiple_decisions: 'יש יותר מהכרעה פעילה אחת לילד/ה.',
};

/** קבוצות הסטטוס במסך הכרעת H3. */
export const H3_STATUS_GROUP_LABELS: Record<
  'needs_adjudication' | 'pending_approval' | 'eligible' | 'excluded' | 'not_reviewed',
  string
> = {
  needs_adjudication: 'דורש הכרעה',
  pending_approval: 'ממתין לאישור',
  eligible: 'נכלל בניתוח',
  excluded: 'מוחרג',
  not_reviewed: 'טרם נסקר',
};

export const H3_EXCLUSION_REASON_LABELS: Record<H3ExclusionReason, string> = {
  withdrawn: 'הילד/ה פרש/ה מהמחקר',
  not_reviewed: 'טרם נסקר',
  pending_approval: 'ממתין לאישור',
  needs_adjudication: 'דורש הכרעה',
  decision_outdated: 'התצפיות השתנו אחרי ההכרעה',
  excluded_by_decision: 'הוחרג בהכרעה',
  no_turn: 'לא היה דפדוף',
  assisted: 'הפעולה נעשתה בסיוע',
  unclear: 'כיוון לא ברור',
  assistance_unknown: 'לא ניתן לקבוע אם הפעולה הייתה עצמאית',
  unknown_convention: 'גרסת קידוד ללא מוסכמה מוכרת',
};

/* ---------- ספריית הגירויים וציר הכפולות (שלב 12) ---------- */

export const REFERENCE_IMAGE_KIND_LABELS: Record<ReferenceImageKind, string> = {
  cover: 'כריכה',
  title: 'עמוד שער',
  spread: 'כפולה',
};

export const STRUCTURE_ROLE_LABELS: Record<StructureRole, string> = {
  front_cover: 'כריכה קדמית',
  opening_endpapers: 'דפי בטנה בתחילת הספר',
  title_page: 'עמוד שער',
  story_spread: 'כפולת סיפור',
  closing_endpapers: 'דפי בטנה בסוף הספר',
  back_cover: 'כריכה אחורית',
  other: 'חומר אחר',
};

/**
 * שם התצוגה של מקום ברצף. כשהוגדר מבנה מחקרי: המספר המחקרי של כפולת הסיפור, או תפקיד
 * התמונה. אחרת: "כפולה 3" לפי מקומה בין תמונות הכפולה בלבד; כריכה ועמוד שער ממוספרים רק
 * כשיש יותר מאחד. מספרי העמודים המודפסים אינם משמשים לשם.
 */
export function formatSlotLabel(slot: {
  kind: ReferenceImageKind;
  ordinal: number | null;
  research?: { role: StructureRole; researchNumber: number | null } | null;
}): string {
  if (slot.research != null) {
    const { role, researchNumber } = slot.research;
    if (researchNumber !== null) return `${REFERENCE_IMAGE_KIND_LABELS.spread} ${String(researchNumber)}`;
    return role === 'story_spread' ? `${STRUCTURE_ROLE_LABELS.story_spread} ללא מספר` : STRUCTURE_ROLE_LABELS[role];
  }
  const base = REFERENCE_IMAGE_KIND_LABELS[slot.kind];
  return slot.ordinal === null ? base : `${base} ${String(slot.ordinal)}`;
}

export const IMAGE_SET_ISSUE_LABELS: Record<ImageSetIssueCode, string> = {
  archive_rejected: 'קובץ ה-ZIP נדחה ולא נקרא.',
  parts_overlap: 'אותו קובץ נמצא בשני חלקי הספר',
  part_without_images: 'באחד הקבצים אין תיקיית References ואין אינדקס',
  archive_unsupported_browser:
    'הדפדפן אינו תומך בפריסה של קובץ ZIP דחוס. אפשר לפרוס אותו במחשב ולבחור את התיקייה עצמה.',
  too_many_files: 'בתיקייה שנבחרה יש יותר מדי קבצים (המגבלה: 1,000).',
  set_too_large: 'סך גודל התמונות חורג מהמגבלה (512 מגה-בית).',
  index_missing: 'לא נמצא קובץ index.csv בשורש התיקייה או הארכיון.',
  index_duplicate: 'נמצא יותר מקובץ index.csv אחד. יש לבחור תיקייה של ספר אחד.',
  index_unreadable: 'לא ניתן לקרוא את index.csv (קובץ גדול מ-256 קילו-בית, או קידוד שאינו UTF-8).',
  index_empty: 'קובץ index.csv ריק, או שאין בו שורות מעבר לשורת הכותרות.',
  missing_column: 'חסרה עמודת חובה בקובץ index.csv.',
  duplicate_column: 'עמודה מופיעה פעמיים בקובץ index.csv.',
  too_many_rows: 'בקובץ index.csv יש יותר מ-200 תמונות.',
  malformed_row: 'שורה שמבנה המירכאות שלה פגום.',
  invalid_order: 'ערך order חייב להיות מספר שלם בין 1 ל-999, ללא אפסים מובילים.',
  duplicate_order: 'אותו ערך order מופיע ביותר משורה אחת.',
  invalid_kind: 'ערך kind חייב להיות cover, title או spread.',
  invalid_file_name: 'שם הקובץ חייב להיות שם של קובץ PNG בתיקייה References, ללא נתיב.',
  duplicate_file: 'אותו קובץ מופיע ביותר משורה אחת.',
  invalid_page_label: 'תווית העמוד אינה תקינה (עד 24 תווים: אותיות, ספרות, רווח, נקודה, לוכסן ומקף).',
  no_spread: 'בקובץ index.csv אין אף כפולה (kind = spread).',
  image_missing: 'הקובץ לא נמצא בתיקייה References.',
  image_too_large: 'קובץ התמונה גדול מ-50 מגה-בית.',
  invalid_image: 'הקובץ אינו תמונת PNG תקינה.',
};

/** פירוט טכני של ממצא (סיבת הדחייה של ארכיון או של תמונה). */
export const IMAGE_SET_DETAIL_LABELS: Readonly<Record<string, string>> = {
  not_zip: 'הקובץ אינו ארכיון ZIP תקין',
  too_large: 'הקובץ גדול מהמגבלה',
  too_many_entries: 'יותר מדי קבצים בארכיון',
  unsafe_path: 'נתיב לא בטוח בארכיון',
  duplicate_entry: 'שמות קבצים כפולים בארכיון',
  encrypted: 'ארכיון מוצפן',
  symlink: 'קישור סמלי בארכיון',
  unsupported: 'מבנה ארכיון שאינו נתמך (ZIP64 או כמה דיסקים)',
  corrupt: 'ארכיון פגום',
  expansion_limit: 'הפריסה חורגת מהמגבלה',
  inflate_unavailable: 'הדפדפן אינו תומך בפריסה',
  not_png: 'הקובץ אינו PNG',
  truncated: 'הקובץ קטוע',
  bad_header: 'כותרת PNG לא תקינה',
  bad_checksum: 'סכום ביקורת שגוי',
  animated: 'תמונה מונפשת',
  no_image_data: 'אין נתוני תמונה',
  trailing_data: 'תוכן נוסף אחרי סוף התמונה',
  decode_failed: 'הדפדפן אינו מצליח להציג את התמונה',
  read_failed: 'לא ניתן לקרוא את הקובץ',
  not_utf8: 'קידוד שאינו UTF-8',
  ambiguous: 'יותר מקובץ אחד באותו שם',
};

export const SLOT_MATCH_LABELS: Record<'match' | 'matches_earlier_revision' | 'changed', string> = {
  match: 'זהה לגרסה השמורה',
  matches_earlier_revision: 'זהה לגרסה קודמת',
  changed: 'תמונה שהשתנתה',
};

export const STRUCTURE_DIFFERENCE_LABELS: Record<'missing_slot' | 'extra_slot' | 'kind_changed', string> = {
  missing_slot: 'מקום ברצף שחסר בסט שנבחר',
  extra_slot: 'מקום ברצף שאינו קיים במהדורה',
  kind_changed: 'סוג התמונה שונה מהמהדורה',
};

export const SEGMENT_FLAG_LABELS: Record<
  'overlap' | 'beyond_recording' | 'superseded_revision' | 'edition_mismatch' | 'invalid_time',
  string
> = {
  overlap: 'חופף למקטע אחר בהקלטה',
  beyond_recording: 'מסתיים אחרי משך ההקלטה',
  superseded_revision: 'סומן על גרסה קודמת של התמונה',
  edition_mismatch: 'המהדורה אינה של הספר והשפה של ההקלטה',
  invalid_time: 'זמנים לא תקינים',
};

export const TIMELINE_FLAG_LABELS: Record<'mixed_editions' | 'skipped_spread' | 'order_uncertain', string> = {
  mixed_editions: 'סומנו תמונות מיותר ממהדורה אחת.',
  skipped_spread: 'יש כפולה שלא סומנה בין הכפולה הראשונה לאחרונה שסומנו.',
  order_uncertain: 'לקטע של התנאי אין מועד התחלה ידוע, ולכן סדר הביקורים בין הקטעים אינו ודאי.',
};

/* ---------- ייבוא נתוני מבט (שלב 13) ---------- */

export const GAZE_FILE_KIND_LABELS: Record<GazeFileKind, string> = {
  fixations: 'קובץ קיבועים',
  aoi_metrics: 'קובץ סיכומי AOI',
};

export const GAZE_TIME_UNIT_LABELS: Record<GazeTimeUnit, string> = {
  ms: 'מילישניות (ms)',
  us: 'מיקרושניות (µs)',
  ns: 'ננושניות (ns)',
  s: 'שניות (s)',
};

export const FIXATION_FIELD_LABELS: Record<FixationField, string> = {
  recording_id: 'מזהה ההקלטה ב-Pupil Cloud',
  enrichment_id: 'מזהה ההעשרה (רשות)',
  section_id: 'מזהה המקטע',
  fixation_id: 'מזהה הקיבוע',
  start_time: 'זמן תחילת הקיבוע (רשות, לבדיקת חפיפה)',
  duration: 'משך הקיבוע',
  aoi_label: 'תווית ה-AOI',
  on_reference: 'על תמונת הייחוס (רשות)',
};

export const AOI_METRICS_FIELD_LABELS: Record<AoiMetricsField, string> = {
  recording_id: 'מזהה ההקלטה ב-Pupil Cloud',
  enrichment_id: 'מזהה ההעשרה (רשות)',
  section_id: 'מזהה המקטע',
  aoi_label: 'תווית ה-AOI',
  total_duration: 'סך משך הקיבועים',
};

export const GAZE_CATEGORY_LABELS: Record<GazeCategory, string> = {
  print: 'טקסט',
  illustration: 'איור',
  other_print: 'טקסט מודפס אחר',
  other_page: 'בעמוד, מחוץ ל-AOI מסווג',
  off_book: 'מחוץ לספר',
  mapping_missing: 'ללא מיפוי',
  unknown: 'לא ידוע',
};

export const GAZE_LABEL_ASSIGNMENT_LABELS: Record<GazeLabelAssignment, string> = {
  ...GAZE_CATEGORY_LABELS,
  multiple: 'כמה תוויות (להסגר)',
};

export const ON_REFERENCE_ASSIGNMENT_LABELS: Record<OnReferenceAssignment, string> = {
  yes: 'על תמונת הייחוס',
  no: 'לא על תמונת הייחוס',
  missing: 'אין תוצאת מיפוי',
};

export const GAZE_SECTION_REVIEW_LABELS: Record<GazeSectionReviewStatus, string> = {
  pending: 'ממתין לסקירה',
  approved: 'אושר',
  rejected: 'נדחה',
};

export const FIXATION_QUARANTINE_LABELS: Record<FixationQuarantineReason, string> = {
  malformed_row: 'שורה פגומה',
  missing_key: 'חסר מזהה (הקלטה, מקטע או קיבוע)',
  invalid_duration: 'משך לא תקין',
  invalid_start: 'זמן התחלה לא תקין',
  label_not_assigned: 'תווית שלא שויכה',
  on_reference_not_assigned: 'ערך מיפוי שלא שויך',
  label_conflicts_with_mapping: 'התווית סותרת את תוצאת המיפוי',
  multiple_labels: 'כמה תוויות לאותו קיבוע',
  duplicate_fixation_row: 'שורה כפולה של אותו קיבוע',
  invalid_timestamps: 'חותמות זמן לא תקינות',
  duration_inconsistent_with_timestamps: 'המשך אינו תואם את זמני ההתחלה והסיום',
  unrecognized_mapping_value: 'ערך מיפוי שאינו מתועד',
  inconsistent_mapping: 'תוצאת מיפוי לא עקבית',
  aoi_conflicts_with_mapping: 'תווית AOI לקיבוע שאינו על תמונת הייחוס',
  ambiguous_assignment: 'תוויות AOI מקטגוריות שונות',
  inconsistent_duration: 'משך שונה בקובץ ה-AOI',
};

export const GAZE_SECTION_CONFLICT_LABELS: Record<GazeSectionConflict, string> = {
  repeated_run: 'אותו מקטע מופיע ביותר מקובץ אחד (הרצה חוזרת)',
  overlapping_sections: 'חופף למקטע אחר של אותה הקלטה',
  unverified_join: 'שורות AOI ללא קיבוע תואם (צירוף לא מאומת)',
  inconsistent_identifiers: 'מזהי המקטע וההקלטה אינם עקביים בין הקבצים',
};

export const GAZE_SECTION_BLOCKER_LABELS: Record<GazeSectionBlocker, string> = {
  not_native_export: 'מדידה מקומית אפשרית רק בייצוא מקורי של Pupil Cloud',
  mapper_without_image_coordinates: 'הקואורדינטות אינן בפיקסלים של תמונת הייחוס',
  no_approved_aoi: 'אין גרסת AOI מאושרת לתמונת הייחוס',
  aoi_integrity_failed: 'גרסת ה-AOI המאושרת אינה תואמת את תמונת הייחוס',
  export_image_missing: 'אין בתיקייה תמונת ייחוס',
  export_image_dimensions_unknown: 'מידות תמונת הייחוס שבייצוא אינן ידועות',
  dimensions_mismatch: 'מידות התמונה שבייצוא שונות ממידות התמונה שבספרייה',
  coordinates_not_verified: 'הקואורדינטות של התיקייה טרם אומתו',
  recording_not_found: 'ההקלטה אינה במחקר',
  recording_ambiguous: 'כמה הקלטות במחקר נושאות את המזהה',
  recording_not_classified: 'ההקלטה לא סווגה לתנאי',
  printed_language_unknown: 'שפת ההדפסה של התנאי אינה ידועה',
  printed_language_deviation: 'השפה שנצפתה שונה מהתנאי שתועד',
  reference_image_missing: 'לא נבחרה תמונת ייחוס',
  reference_image_not_matching: 'תמונת הייחוס אינה של הספר והשפה של ההקלטה',
  aoi_version_missing: 'חסרה גרסת AOI תקינה',
  reference_association_missing: 'שיוך ההעשרה לתמונת ייחוס טרם אושר',
};

export const GAZE_SECTION_FLAG_LABELS: Record<GazeSectionFlag, string> = {
  classification_not_verified: 'סיווג ההקלטה טרם אומת בצפייה',
  quality_review_not_approved: 'ההקלטה לא אושרה בבקרת האיכות',
  condition_type_differs: 'שפת ההדפסה שונה מסוג התנאי',
  superseded_reference: 'נבחרה גרסה קודמת של תמונת הייחוס',
  rows_quarantined: 'יש שורות בהסגר',
  reconciliation_mismatch: 'הסכום שונה מקובץ הסיכומים',
  reconciliation_incomplete: 'ההשוואה לקובץ הסיכומים לא הושלמה',
  unknown_gaze: 'יש קיבועים שקטגוריית המבט שלהם אינה ידועה',
  reference_hash_differs: 'התמונה שאושרה אינה זהה בתוכנה לתמונה שבייצוא',
};

export const GAZE_RECONCILIATION_LABELS: Record<GazeReconciliationStatus, string> = {
  not_provided: 'לא נבחר קובץ סיכומים',
  match: 'תואם',
  mismatch: 'לא תואם',
  missing_in_metrics: 'חסר בקובץ הסיכומים',
  ambiguous: 'לא חד-משמעי בקובץ הסיכומים',
  label_not_assigned: 'תווית שלא שויכה בקובץ הסיכומים',
};

export const GAZE_FILE_ISSUE_LABELS: Record<GazeFileIssue, string> = {
  missing_column: 'עמודה ממופה חסרה בקובץ',
  duplicate_column: 'עמודה ממופה מופיעה פעמיים',
  empty: 'הקובץ ריק',
  no_data_rows: 'אין שורות נתונים',
  too_many_rows: 'יותר מדי שורות',
};

export const GAZE_READ_ISSUE_LABELS: Record<
  'too_large' | 'not_utf8' | 'read_failed' | 'empty' | 'no_data_rows' | 'too_many_rows',
  string
> = {
  too_large: 'הקובץ גדול מהמותר',
  not_utf8: 'הקידוד אינו UTF-8',
  read_failed: 'לא ניתן לקרוא את הקובץ',
  empty: 'הקובץ ריק',
  no_data_rows: 'אין שורות נתונים',
  too_many_rows: 'יותר מדי שורות',
};

/* ---------- ייצוא Pupil Cloud מקורי (שלב 13B) ---------- */

export const PUPIL_FILE_KIND_LABELS: Record<PupilFileKind, string> = {
  fixations: 'קיבועים ממופים (fixations.csv)',
  aoi_fixations: 'קיבועים לפי AOI (aoi_fixations.csv)',
  aoi_metrics: 'סיכומי AOI (aoi_metrics.csv)',
  sections: 'מקטעים (sections.csv)',
  reference_image: 'תמונת הייחוס',
  raw_fixations: 'קיבועים גולמיים של ההקלטה – אינם ממופים ואינם בשימוש',
  gaze: 'נתוני מבט (gaze.csv) – אינם בשימוש ואינם נקראים',
  not_used: 'אינו בשימוש ואינו נקרא',
  unrecognized: 'לא זוהה',
};

export const PUPIL_MAPPER_VARIANT_LABELS: Record<PupilMapperVariant, string> = {
  reference_image: 'Reference Image Mapper / Auto Image Mapper',
  surface: 'Marker Mapper',
  manual: 'Manual Mapper',
};

export const PUPIL_FILE_ISSUE_LABELS: Record<PupilFileIssue, string> = {
  empty: 'הקובץ ריק',
  too_large: 'הקובץ גדול מהמותר',
  not_utf8: 'הקידוד אינו UTF-8',
  read_failed: 'לא ניתן לקרוא את הקובץ',
  too_many_rows: 'יותר מדי שורות',
  missing_columns: 'חסרות עמודות מתועדות',
  duplicate_columns: 'עמודה מתועדת מופיעה פעמיים',
  ambiguous_headers: 'הכותרות מתאימות ליותר ממבנה אחד',
  duplicate_file: 'תוכן זהה לקובץ שכבר נבחר – אינו בשימוש',
};

export const PUPIL_GROUP_ISSUE_LABELS: Record<PupilGroupIssue, string> = {
  no_fixations_file: 'אין קובץ קיבועים ממופים: התיקייה אינה נספרת.',
  several_files_of_one_kind: 'יש בתיקייה יותר מקובץ אחד מאותו סוג: היקף הצירוף אינו חד-משמעי, והתיקייה אינה נספרת.',
  aoi_fixations_missing: 'אין קובץ AOI: לא ניתן להבחין בין טקסט לאיור, וכל קיבוע שעל הספר מסווג "לא ידוע".',
  aoi_fixations_empty: 'קובץ ה-AOI ריק (לפי התיעוד – לא הוגדרו AOI): כל קיבוע שעל הספר מסווג "לא ידוע".',
  aoi_metrics_missing: 'אין קובץ סיכומי AOI: ההשוואה לא תתבצע.',
  sections_missing: 'אין קובץ מקטעים: מזהי המקטעים לא נבדקו מולו.',
  sections_unverified: 'מבנה קובץ המקטעים אינו מתועד ולא נמצאו בו העמודות section id ו-recording id: המזהים לא נבדקו מולו.',
  reference_image_missing: 'אין תמונת ייחוס בתיקייה: את השיוך יש לבחור ידנית.',
};

export const PUPIL_LABEL_ASSIGNMENT_LABELS: Record<PupilLabelAssignment, string> = {
  print: 'טקסט',
  illustration: 'איור',
  other_print: 'טקסט מודפס אחר',
  other_page: 'בעמוד, מחוץ ל-AOI מסווג',
  unknown: 'לא ידוע',
  not_used: 'אינה קובעת קטגוריה',
};

export const PA_RATIO_STATUS_LABELS: Record<PaRatioStatus, string> = {
  computed: 'חושב',
  no_approved_sections: 'אין מקטע שאושר',
  zero_denominator: 'אין קיבועים על טקסט או איור (מכנה 0)',
};

export const PA_SESSION_BASIS_LABELS: Record<PaSessionBasis, string> = {
  only_session_with_data: 'המפגש היחיד עם נתונים שאושרו',
  researcher_choice: 'נבחר במפורש',
};

export const H1_EXCLUSION_REASON_LABELS: Record<H1ExclusionReason, string> = {
  withdrawn: 'פרש/ה מהמחקר',
  no_approved_gaze_data: 'אין נתוני מבט שאושרו',
  session_selection_required: 'יש כמה מפגשים עם נתונים – נדרשת בחירה',
  pa_missing: 'חסר יחס בשפה אחת לפחות',
};

export const H2_EXCLUSION_REASON_LABELS: Record<H2ExclusionReason, string> = {
  withdrawn: 'פרש/ה מהמחקר',
  pa_mean_missing: 'אין ממוצע PA (נדרשים שני היחסים)',
  cdi_scoring_not_verified: 'ניקוד אוצר המילים ב-CDI-III טרם אושר',
  cdi_missing: 'אין שאלון CDI-III',
  cdi_multiple: 'יותר משאלון CDI-III אחד',
  cdi_not_completed: 'שאלון CDI-III לא הושלם',
  cdi_score_missing: 'לא הוזן ציון אוצר מילים',
  age_missing: 'לא הוזן גיל במפגש',
};

/* ---------- ריצת ניתוח שמורה (שלב 14) ---------- */

export const ANALYSIS_REJECTION_REASON_LABELS: Record<AnalysisRejectionReason, string> = {
  repeated_run: 'הרצה חוזרת של אותו מקטע',
  overlapping_sections: 'חופף למקטע אחר',
  mapping_quality: 'איכות המיפוי אינה מספקת',
  wrong_recording: 'שויך להקלטה שגויה',
  wrong_reference: 'תמונת ייחוס שגויה',
  protocol_deviation: 'סטייה מהפרוטוקול',
  not_in_analysis: 'אינו נכלל בניתוח',
  other: 'אחר',
};

/** מקור המדידה של ריצת ניתוח (שלב 18B). */
/** הקטגוריות של מדידה מקומית (שלב 18B). */
export const LOCAL_GAZE_CATEGORY_LABELS: Record<LocalGazeCategory, string> = {
  print: 'טקסט',
  illustration: 'איור',
  other_print: 'טקסט בתוך איור',
  other_page: 'שטח אחר בעמוד',
  ignore: 'אזור שאינו נספר',
  outside_all_aois: 'מחוץ לכל אזור',
  off_book: 'מחוץ לספר',
  mapping_missing: 'ללא מיפוי',
  unknown: 'לא ידוע',
};

export const LOCAL_UNKNOWN_REASON_LABELS: Record<LocalUnknownReason, string> = {
  outside_image: 'סומן על התמונה, אך המיקום מחוץ לגבולותיה',
  unresolved_overlap: 'בחפיפה בין אזורים שלא הוכרעה',
  invalid_coordinates: 'מיקום חסר או לא תקין',
  not_classified: 'לא סווג: חסר תנאי לסיווג מקומי',
};

export const IMAGE_QUADRANT_LABELS: Record<ImageQuadrant, string> = {
  top_left: 'למעלה משמאל',
  top_right: 'למעלה מימין',
  bottom_left: 'למטה משמאל',
  bottom_right: 'למטה מימין',
};

/** ההצהרות שהמאמת/ת מאשר/ת, אחת לכל בדיקה (שלב 18B). */
export const COORDINATE_CHECK_LABELS: Record<CoordinateCheck, string> = {
  source_format: 'הקואורדינטות הן של קיבועים שמופו לתמונת הייחוס, ולא של מצלמת הסצנה',
  image_identity: 'התמונה המוצגת היא אותה כפולה, באותה מהדורה ובאותו חיתוך, כמו התמונה שבספרייה',
  horizontal_orientation: 'הנקודות אינן הפוכות בציר האופקי: מה שנראה מימין בספר מופיע מימין',
  vertical_orientation: 'הנקודות אינן הפוכות בציר האנכי: מה שנראה למעלה בספר מופיע למעלה',
  scale: 'קנה המידה נכון: נקודות בקצוות אינן מכווצות, מתוחות או מוסטות',
};

export const VERIFICATION_PROBLEM_LABELS: Record<VerificationProblem, string> = {
  mismatch:
    'סומנה אי-התאמה. לא ניתן לאמת את התיקייה, והמערכת אינה מתקנת קואורדינטות. יש לבדוק את תמונת הייחוס ואת הייצוא מול מי שמטפל/ת בנתונים.',
  unanswered_points: 'יש להשיב על כל ארבעת הרבעים.',
  opposite_points_missing:
    'נדרשת התאמה בשני רבעים מנוגדים (למשל למעלה משמאל ולמטה מימין). נקודות בצד אחד בלבד אינן שוללות היפוך.',
  checks_missing: 'יש לאשר את כל סעיפי הבדיקה.',
};

export const MEASUREMENT_SOURCE_LABELS: Record<AnalysisMeasurementSource, string> = {
  pupil_aoi: 'AOI של Pupil Cloud',
  local_aoi: 'AOI מקומי מאושר',
};

export const MEASUREMENT_SOURCE_OPTIONS: readonly { value: AnalysisMeasurementSource; label: string; hint: string }[] = [
  {
    value: 'pupil_aoi',
    label: MEASUREMENT_SOURCE_LABELS.pupil_aoi,
    hint: 'הקטגוריה של כל קיבוע נקבעת מתוויות ה-AOI שבייצוא (או ממיפוי הקבצים הכללי) ומהשיוך המפורש שלהן.',
  },
  {
    value: 'local_aoi',
    label: MEASUREMENT_SOURCE_LABELS.local_aoi,
    hint: 'הקטגוריה נקבעת מגרסת ה-AOI המאושרת בספריית הגירויים, על הקואורדינטות הממופות של הייצוא. נדרש אימות קואורדינטות לכל תיקיית העשרה.',
  },
];

export const SAVED_SECTION_STATUS_LABELS: Record<SavedSectionStatus, string> = {
  verified: 'שמור ואומת מול הקבצים',
  stored: 'שמור – נספר לפי הסכומים השמורים',
  outdated: 'שמור – האישור אינו תקף',
  blocked: 'שמור – אינו נספר כעת',
  rejected: 'נדחה (שמור)',
  withdrawn: 'האישור בוטל (שמור)',
};

export const APPROVAL_PART_LABELS: Record<ApprovalPart, string> = {
  context: 'ההקשר (סיווג ההקלטה, תמונת הייחוס או גרסת ה-AOI)',
  configuration: 'ההגדרות (יחידות, מיפוי עמודות או שיוך תוויות)',
  data: 'שורות הקיבוע כפי שפורשו',
  totals: 'הסכומים',
  source: 'קובץ המקור (הייצוא הוחלף בגרסה חדשה במאגר)',
};

export const SECTION_SAVE_BLOCKER_LABELS: Record<SectionSaveBlocker, string> = {
  not_countable: 'המקטע אינו נספר בחישוב הנוכחי',
  other_approvals_not_loaded: 'יש אישור שמור אחר לאותה הקלטה שהקבצים שלו לא נבחרו – אי אפשר לבדוק חפיפה',
  logical_approved_elsewhere: 'אותו מקטע כבר אושר בריצה מקובץ אחר שלא נבחר – יש לבטל את האישור הקודם תחילה',
  rejection_reason_missing: 'נדרש נימוק לדחייה',
  recording_unresolved: 'ההקלטה אינה מזוהה במחקר',
};

export const RUN_CODE_ISSUE_LABELS: Record<RunCodeIssue, string> = {
  run_code_invalid: 'קוד הריצה: אות או ספרה בתחילתו, ואחריהם עד 39 תווים מתוך אותיות לטיניות, ספרות, נקודה, מקף וקו תחתון.',
  run_code_duplicate: 'כבר קיימת ריצה עם קוד זה במחקר.',
};

/* ---------- אזורי עניין (AOI) על תמונות ייחוס – שלב 16 ---------- */

export const AOI_CATEGORY_LABELS: Record<AoiCategory, string> = {
  print: 'טקסט הסיפור',
  illustration: 'איור',
  other_print: 'טקסט בתוך איור',
  other_page: 'שטח אחר בעמוד',
  ignore: 'לא נספר',
};

/** הסבר קצר לכל קטגוריה, לבחירת הקטגוריה בעורך. */
export const AOI_CATEGORY_HINTS: Record<AoiCategory, string> = {
  print: 'טקסט הסיפור עצמו (PRINT).',
  illustration: 'האיור (ILLUSTRATION).',
  other_print: 'כתב שמשולב באיור: שלט, אריזה, כתב מעוטר (OTHER_PRINT).',
  other_page: 'שטח אחר של העמוד שהצוות בחר לסמן (OTHER_PAGE).',
  ignore: 'שטח שאינו נספר, למשל מספר עמוד (IGNORE).',
};

export const AOI_SHAPE_LABELS: Record<AoiShape, string> = {
  rectangle: 'מלבן',
  polygon: 'מצולע',
};

export const AOI_SET_STATUS_LABELS: Record<AoiSetStatus, string> = {
  draft: 'טיוטה',
  reviewed: 'נבדקה – ממתינה לאישור',
  approved: 'מאושרת',
  superseded: 'הוחלפה',
};

export const AOI_ISSUE_LABELS: Record<AoiGeometryIssueCode, string> = {
  image_dimensions_invalid: 'מידות התמונה אינן תקינות.',
  image_hash_invalid: 'גיבוב התמונה אינו תקין.',
  too_many_regions: 'יותר מדי אזורים בגרסה אחת.',
  region_id_invalid: 'מזהה אזור שאינו תקין.',
  region_id_duplicate: 'אותו מזהה לשני אזורים.',
  category_invalid: 'קטגוריה שאינה מוכרת.',
  shape_invalid: 'צורה שאינה מוכרת.',
  point_count_invalid: 'מספר הנקודות אינו מתאים לצורה.',
  coordinate_not_integer: 'קואורדינטה שאינה פיקסל שלם.',
  coordinate_out_of_bounds: 'נקודה מחוץ לתמונה.',
  normalized_mismatch: 'הקואורדינטות המנורמלות אינן תואמות את הפיקסלים.',
  rectangle_corners_invalid: 'פינות המלבן אינן תקינות.',
  polygon_repeated_vertex: 'קודקוד חוזר במצולע.',
  polygon_self_intersecting: 'המצולע חותך את עצמו.',
  polygon_zero_area: 'למצולע אין שטח.',
  resolution_invalid: 'הכרעה שאינה תקינה.',
  resolution_duplicate: 'שתי הכרעות לאותו זוג אזורים.',
  resolution_not_overlapping: 'הכרעה לזוג שאינו חופף או מאותה קטגוריה.',
  resolution_cycle: 'ההכרעות יוצרות מעגל, ולכן אין אזור מנצח.',
  overlap_unresolved: 'חפיפה בין קטגוריות שונות שלא הוכרעה.',
};

export const AOI_INTEGRITY_LABELS: Record<AoiSetIntegrityIssue, string> = {
  image_hash_mismatch: 'גיבוב התמונה שנשמר עם האזורים שונה מגיבוב גרסת התמונה.',
  image_dimensions_mismatch: 'מידות התמונה שנשמרו עם האזורים שונות ממידות גרסת התמונה.',
  geometry_hash_mismatch: 'גיבוב הגיאומטריה אינו תואם את האזורים שנשמרו.',
};

export const AOI_POINT_OUTCOME_LABELS: Record<AoiPointOutcomeKind, string> = {
  category: 'בתוך אזור',
  ignored: 'בתוך אזור שאינו נספר',
  none: 'מחוץ לכל אזור – ללא סיווג (לעולם לא איור)',
  unresolved: 'בחפיפה שלא הוכרעה',
  outside_image: 'מחוץ לתמונה',
};

/** שמות השדות בהיסטוריית השינויים של גרסת AOI (שמות המודל בהדגמה, שמות העמודות במסד). */
export const AOI_SET_FIELD_LABELS: Readonly<Record<string, string>> = {
  status: 'מצב',
  regions: 'אזורים',
  resolutions: 'הכרעות חפיפה',
  geometrySha256: 'גיבוב הגיאומטריה',
  geometry_sha256: 'גיבוב הגיאומטריה',
  editedBy: 'עורך/ת',
  edited_by_member_id: 'עורך/ת',
  editedAt: 'מועד העריכה',
  edited_at: 'מועד העריכה',
  reviewedBy: 'בודק/ת',
  reviewed_by_member_id: 'בודק/ת',
  reviewedAt: 'מועד הבדיקה',
  reviewed_at: 'מועד הבדיקה',
  approvedBy: 'מאשר/ת',
  approved_by_member_id: 'מאשר/ת',
  approvedAt: 'מועד האישור',
  approved_at: 'מועד האישור',
  supersededBySetId: 'הוחלפה בגרסה',
  superseded_by_set_id: 'הוחלפה בגרסה',
  supersededAt: 'מועד ההחלפה',
  superseded_at: 'מועד ההחלפה',
  archivedOn: 'ארכיון',
  archived_at: 'ארכיון',
  archived_by: 'ארכיון',
};

export const AOI_FILE_ERROR_LABELS: Record<AoiFileError, string> = {
  not_json: 'הקובץ אינו JSON תקין.',
  unsupported_format: 'הקובץ אינו קובץ גיאומטריית AOI של המערכת, או שגרסת המבנה שלו אינה נתמכת.',
  invalid_structure: 'מבנה הקובץ אינו תקין (שדה חסר, ערך שגוי או שדה שאינו מוכר).',
  image_hash_mismatch: 'הקובץ שייך לתמונה אחרת: גיבוב התמונה שבו שונה מגיבוב גרסת התמונה הזו.',
  image_dimensions_mismatch: 'מידות התמונה שבקובץ שונות ממידות גרסת התמונה הזו.',
  geometry_hash_mismatch: 'גיבוב הגיאומטריה שבקובץ אינו תואם את האזורים שבו – ייתכן שהקובץ נערך.',
  geometry_invalid: 'הגיאומטריה שבקובץ אינה תקינה לשמירה.',
  too_large: 'הקובץ גדול מדי.',
  not_utf8: 'קידוד הקובץ אינו UTF-8.',
  read_failed: 'לא ניתן היה לקרוא את הקובץ.',
};

/** תוצאת הסיווג המקומי של קיבוע (שלב 16). */
export const LOCAL_AOI_OUTCOME_LABELS: Record<LocalAoiOutcome | LocalAoiSkip, string> = {
  print: 'טקסט הסיפור',
  illustration: 'איור',
  other_print: 'טקסט בתוך איור',
  other_page: 'שטח אחר בעמוד',
  ignored: 'אזור שאינו נספר',
  none: 'מחוץ לכל אזור',
  unresolved: 'חפיפה שלא הוכרעה',
  outside_image: 'מחוץ לתמונה',
  not_mapped: 'לא מופה אל התמונה',
  invalid_coordinates: 'מיקום לא תקין',
};

/** הסיבה שמקטע לא סווג מקומית (שלב 16). */
export const LOCAL_AOI_BLOCKER_LABELS: Record<LocalAoiSectionBlocker, string> = {
  not_native_export: 'המקטע אינו מייצוא Pupil Cloud מקורי.',
  mapper_without_image_coordinates:
    'ההעשרה אינה Reference Image Mapper או Auto Image Mapper, ולכן הקואורדינטות אינן בפיקסלים של תמונת הייחוס.',
  reference_not_confirmed: 'השיוך של תיקיית ההעשרה לגרסת תמונה בספרייה טרם אושר.',
  no_approved_aoi: 'אין גרסת AOI מאושרת לגרסת התמונה שאושרה.',
  aoi_integrity_failed: 'גרסת ה-AOI המאושרת אינה תואמת את גרסת התמונה או את גיבוב הגיאומטריה שלה.',
  export_image_missing: 'אין בתיקיית ההעשרה תמונת ייחוס, ולכן לא ניתן לבדוק את מידותיה.',
  export_image_dimensions_unknown: 'לא ניתן היה לקרוא את מידות תמונת הייחוס שבייצוא.',
  dimensions_mismatch: 'מידות תמונת הייחוס שבייצוא שונות ממידות התמונה של הגדרת ה-AOI.',
};

/** הבסיס להחלת הגדרת ה-AOI על הקואורדינטות שבייצוא (שלב 16). */
export const LOCAL_AOI_BASIS_LABELS: Record<LocalAoiBasis, string> = {
  content: 'תמונת הייחוס בייצוא זהה בתוכנה לגרסה שבספרייה',
  confirmed_dimensions:
    'תמונת הייחוס בייצוא שונה בתוכנה; ההתאמה נשענת על השיוך שאושר ועל מידות זהות בלבד',
};

/** סוג של קובץ במאגר הקבצים (שלב 18C). */
export const RESEARCH_FILE_KIND_LABELS: Record<ResearchFileKind, string> = {
  stimulus_image: 'תמונת ייחוס של ספר',
  mapped_fixations: 'קיבועים ממופים',
  aoi_fixations: 'שיוך קיבועים ל-AOI',
  aoi_metrics: 'מדדי AOI',
  sections: 'מקטעי ההעשרה',
  mapped_gaze: 'מבט ממופה',
  export_reference_image: 'תמונת הייחוס של הייצוא',
  raw_fixations: 'קיבועים גולמיים',
  raw_gaze: 'מבט גולמי',
  raw_events: 'אירועים בהקלטה',
  raw_blinks: 'מצמוצים',
  raw_saccades: 'סקאדות',
  scene_timestamps: 'זמני הפריימים של מצלמת הסצנה',
};

export const RESEARCH_FILE_CATEGORY_LABELS: Record<ResearchFileCategory, string> = {
  stimuli: 'תמונות הספרים',
  enrichments: 'ייצוא העשרות',
  eye_tracking: 'נתוני מעקב גולמיים',
};

export const RESEARCH_FILE_SOURCE_LABELS: Record<ResearchFileSource, string> = {
  stimulus_set: 'סט תמונות של ספר',
  single_image: 'תמונה בודדת',
  pupil_enrichment_export: 'ייצוא העשרה מ-Pupil Cloud',
  pupil_recording_export: 'ייצוא הקלטה מ-Pupil Cloud',
};

export const RESEARCH_FILE_UPLOAD_LABELS: Record<ResearchFileUploadStatus, string> = {
  reserved: 'ההעלאה לא הושלמה',
  stored: 'שמור',
  failed: 'ההעלאה בוטלה',
  missing: 'חסר במאגר',
};

export const RESEARCH_FILE_VALIDATION_LABELS: Record<ResearchFileValidation, string> = {
  valid: 'מבנה תקין',
  unverified: 'נבדקו כותרות ומזהים בלבד',
  invalid: 'התוכן אינו תואם את הרישום',
};

export const RESEARCH_FILE_PROCESSING_LABELS: Record<ResearchFileProcessing, string> = {
  processed: 'בשימוש במערכת',
  not_processed: 'נשמר לשלב עתידי',
  failed: 'העיבוד נכשל',
};

/** כישלון של פעולה במאגר הקבצים. ההודעות אינן מצטטות את השרת. */
export const RESEARCH_FILE_FAILURE_LABELS: Record<ResearchFileFailure, string> = {
  not_ready: 'מאגר הקבצים אינו מוכן: מיגרציה 0015 טרם הורצה בפרויקט.',
  disabled: 'השמירה של סוג חומר זה כבויה במחקר. מנהל/ת המחקר מפעיל/ה אותה ב-SQL Editor.',
  forbidden: 'הפעולה נדחתה: התפקיד שלך או הגדרות המחקר אינם מתירים אותה.',
  duplicate: 'רשומה זהה כבר קיימת במחקר.',
  conflict: 'הרשומה השתנתה בינתיים. הנתונים נטענו מחדש, ואפשר לנסות שוב.',
  invalid: 'המסד דחה את הרישום: הפרטים אינם תואמים את כללי המאגר.',
  too_large: 'הקובץ גדול מהמותר (50MB).',
  type_refused: 'המאגר אינו מקבל קובץ מסוג זה.',
  already_uploaded: 'במיקום זה כבר יש קובץ. הוא לא הוחלף.',
  object_missing: 'הקובץ לא נמצא במאגר.',
  size_mismatch: 'הגודל של הקובץ במאגר שונה מהרישום.',
  hash_mismatch: 'התוכן אינו תואם את הגיבוב הרשום, ולכן לא נעשה בו שימוש.',
  read_failed: 'לא ניתן לקרוא את הקובץ מהמכשיר. יש לבחור אותו שוב.',
  incomplete: 'החבילה אינה שלמה: חסרים במאגר תמונות או חלקים של הקובץ המקורי.',
  quota: 'מכסת האחסון או התעבורה של הפרויקט מוצתה. יש לפנות למנהל/ת הפרויקט ב-Supabase.',
  rate_limited: 'השירות עמוס. אפשר לנסות שוב בעוד זמן קצר.',
  network: 'אין חיבור לשרת. אפשר לנסות שוב כשהחיבור יחזור.',
  session_expired: 'ההתחברות הסתיימה. יש להיכנס שוב.',
  cancelled: 'בוטל.',
  failed: 'הפעולה נכשלה. אפשר לנסות שוב.',
};

/** הסיבה שבגללה קובץ אינו ניתן לשמירה במאגר. */
export const ARCHIVE_PROBLEM_LABELS: Record<ArchiveProblem, string> = {
  archive_unreadable: 'הארכיון שהתקבל אינו קובץ ZIP תקין, או שהוא חורג מהמגבלות. דבר לא נשמר.',
  recording_mismatch: 'בארכיון יש נתונים של הקלטה אחרת מזו שהתבקשה, ולכן כולו נדחה. דבר לא נשמר.',
  files_not_found: 'בארכיון לא זוהו הקבצים שהתבקשו לפי הכותרות המתועדות. דבר לא נשמר.',
  several_files: 'בארכיון יש כמה קבצים שונים מאותו סוג, ולכן הם לא נשמרו. יש לבדוק את הייצוא ידנית.',
};

export const STORAGE_BLOCKER_LABELS: Record<StorageBlocker, string> = {
  too_large: 'הקובץ גדול מהמותר (50MB) ולא יישמר.',
  recordings_missing: 'לא נמצא בקובץ מזהה הקלטה, ולכן אי אפשר לשמור אותו.',
  unmatched_recording:
    'בקובץ יש הקלטות שאינן במחקר. יש לסנכרן אותן, או לייצא מ-Pupil Cloud שוב בלעדיהן. הקובץ אינו נשמר חלקית.',
  ambiguous_recording: 'כמה הקלטות במחקר נושאות את אותו מזהה. יש לתקן זאת לפני השמירה.',
};

export const OPEN_STORED_PROBLEM_LABELS: Record<'fixations_missing' | 'identity_mismatch' | 'unreadable', string> = {
  fixations_missing: 'אין במאגר עותק זמין של קובץ הקיבועים. יש לבחור את הקבצים מהמכשיר.',
  identity_mismatch: 'הקבצים אינם תואמים את המזהה הרשום של הייצוא, ולכן לא נפתחו.',
  unreadable: 'הקבצים השמורים אינם מזוהים כייצוא העשרה.',
};

/* ---------- מרכז הקבצים וזמינות נתונים (שלב 18C.4) ---------- */

export const FILE_CONDITION_LABELS: Record<FileCondition, string> = {
  incomplete: 'העלאה שלא הושלמה',
  missing: 'חסר במאגר',
  unmatched: 'ללא שיוך',
  error: 'שגיאת תוכן או עיבוד',
  duplicate: 'תוכן כפול',
  replaced: 'גרסה קודמת',
  archived: 'בארכיון',
};

export const AVAILABILITY_ITEM_LABELS: Record<AvailabilityItemKey, string> = {
  metadata: 'מטא-נתוני ההקלטה סונכרנו',
  scene_video: 'וידאו הסצנה זמין',
  raw_gaze: 'נתוני מבט גולמיים',
  raw_fixations: 'קיבועים גולמיים',
  mapped_fixations: 'קיבועים ממופים',
  reference_images: 'תמונות ייחוס משויכות',
  aoi_approved: 'אזורי העניין אושרו',
  coordinates_verified: 'מערכת הקואורדינטות אומתה',
  measurement: 'המדידה הופקה',
  export_ready: 'מוכן לייצוא המחקרי',
};

export const AVAILABILITY_STATUS_LABELS: Record<AvailabilityStatus, string> = {
  available: 'קיים',
  missing: 'חסר',
  unknown: 'לא ידוע',
  not_checked: 'טרם נבדק',
  invalid: 'לא תקין',
  not_applicable: 'לא רלוונטי',
};

export const AVAILABILITY_REASON_LABELS: Record<AvailabilityReason, string> = {
  metadata_complete: 'המזהה, מועד ההתחלה והמשך תועדו.',
  not_linked: 'להקלטה אין מזהה Pupil Cloud.',
  time_or_duration_unknown: 'יש מזהה Pupil Cloud, אך מועד ההתחלה או המשך אינם ידועים.',
  video_in_cloud: 'לפי הסטטוס שתועד. הווידאו נמצא ב-Pupil Cloud. עותק פרטי, אם נשמר, מופיע במקטע "וידאו הסצנה".',
  video_pending: 'לפי הסטטוס שתועד: הקובץ ממתין להעברה.',
  video_missing: 'לפי הסטטוס שתועד: הקובץ חסר.',
  video_corrupted: 'לפי הסטטוס שתועד: הקובץ פגום.',
  file_stored: 'קובץ שמור במאגר.',
  file_not_stored: 'לא נשמר קובץ במאגר.',
  file_missing_in_storage: 'הקובץ נרשם, אך אינו נמצא עוד במאגר.',
  file_content_invalid: 'תוכן הקובץ אינו תואם את הגיבוב הרשום.',
  file_upload_incomplete: 'ההעלאה לא הושלמה.',
  registry_unavailable: 'מרשם הקבצים לא נקרא.',
  files_hidden: 'קובצי מעקב אינם מוצגים לתפקיד צפייה.',
  test_clip: 'קטע בדיקה.',
  fictional_script: 'הספר בכתב המומצא נבחן ב-H3 בלבד.',
  awaiting_classification: 'ההקלטה ממתינה לסיווג לספר ולשפה.',
  images_linked: 'לפי שיוך שאושר בריצה או מקטעים בציר הכפולות.',
  images_not_linked: 'לא אושר שיוך לתמונת ייחוס ולא סומנו כפולות.',
  no_images_to_check: 'אין עדיין תמונה משויכת לבדיקה.',
  aoi_all_approved: 'לכל תמונה משויכת יש גרסה מאושרת.',
  aoi_partly_approved: 'רק לחלק מהתמונות המשויכות יש גרסה מאושרת.',
  aoi_none_approved: 'אין גרסה מאושרת לתמונות המשויכות.',
  aoi_integrity: 'גרסה מאושרת אינה תואמת את תמונת הייחוס שלה.',
  pupil_source: 'המדידה לפי אזורי העניין של Pupil Cloud, ואינה דורשת אימות.',
  no_export_in_run: 'אין ייצוא של ההקלטה עם שיוך מאושר בריצה.',
  coordinates_all: 'אומתה בכל הייצואים של ההקלטה בריצות לפי AOI מקומי.',
  coordinates_partly: 'אומתה רק בחלק מהייצואים של ההקלטה.',
  coordinates_none: 'אין אימות פעיל לייצוא של ההקלטה.',
  coordinates_outdated: 'האימות ניתן על תמונה אחרת, ויש לאמת מחדש.',
  measurement_counted: 'בריצה שמורה יש מקטע מאושר ותקף.',
  measurement_outdated: 'האישור השמור אינו תקף עוד, ויש לאשר מחדש.',
  measurement_none: 'אין החלטה שמורה על מקטע של ההקלטה.',
  measurement_not_counted: 'המקטעים השמורים נדחו או שאישורם בוטל.',
  withdrawn: 'הילד/ה פרש/ה מהמחקר.',
  ready: 'המדידה נספרת בריצה. הזכאות לכל השערה נקבעת בעמוד "הכנה לניתוח".',
  h3_eligible: 'יש הכרעת H3 מאושרת לילד/ה.',
  h3_not_decided: 'אין הכרעת H3 שמאפשרת הכללה.',
};

/* ---------- משיכת נתוני מחקר (שלב 18D) ---------- */

export const ASSET_LABELS: Record<AssetKey, string> = {
  ...RESEARCH_FILE_KIND_LABELS,
  scene_video: 'וידאו הסצנה',
  camera_calibration: 'כיול המצלמות',
};

export const CLOUD_ASSET_LABELS: Record<CloudAssetState, string> = {
  not_checked: 'טרם נבדק',
  available: 'זמין ב-Pupil Cloud',
  processing: 'בעיבוד ב-Pupil Cloud',
  requires_mapping: 'נדרש מיפוי',
  enrichment_import: 'דרך ייבוא העשרה',
  manual_export: 'נדרש ייצוא ידני',
  unsupported: 'לא נתמך',
  denied: 'אין הרשאה',
  failed: 'הבדיקה לא הושלמה',
  unknown: 'לא ידוע',
  not_linked: 'לא מקושרת',
};

/** הסבר למצב המקור. `null` – הכותרת מספיקה. */
export const CLOUD_ASSET_DESCRIPTIONS: Record<CloudAssetState, string | null> = {
  not_checked: null,
  available: null,
  processing: 'ההעלאה או העיבוד ב-Pupil Cloud טרם הסתיימו. אפשר לבדוק שוב מאוחר יותר.',
  requires_mapping: 'לפי הסטטוס שתועד, ההקלטה טרם מופתה. המיפוי נעשה בהעשרה ב-Pupil Cloud.',
  enrichment_import: 'נתונים ממופים נמצאים בייצוא של ההעשרה. מייבאים אותם במרכז הקבצים, בכרטיס "ייבוא העשרות".',
  manual_export: 'הגישה הניסיונית להעשרות כבויה בשרת. מורידים את ייצוא ההעשרה מ-Pupil Cloud ומייבאים אותו במרכז הקבצים.',
  unsupported: null,
  denied: 'לאסימון שבשרת אין הרשאה להקלטה. אין ללמוד מכך שהנתונים חסרים.',
  failed: 'לא התקבל מידע ברור על ההקלטה. אין ללמוד מכך שהנתונים חסרים.',
  unknown: 'Pupil Cloud השיב בלי סטטוס מוכר. אין ללמוד מכך שהנתונים חסרים.',
  not_linked: 'להקלטה אין מזהה של Pupil Cloud, ולכן אי אפשר לבדוק או למשוך.',
};

export const STORED_ASSET_LABELS: Record<StoredAssetState, string> = {
  stored: 'שמור במערכת',
  not_stored: 'לא שמור',
  incomplete: 'ההעלאה לא הושלמה',
  invalid: 'העותק נפסל',
  disabled: 'השמירה כבויה',
  not_ready: 'המאגר אינו מוכן',
  hidden: 'לא מוצג לתפקיד שלך',
  unsupported: 'אינו נשמר',
};

export const UNSUPPORTED_ASSET_REASONS: Record<'scene_video' | 'camera_calibration', string> = {
  scene_video: 'וידאו אינו נמשך עם קובצי הנתונים. עותק פרטי לצפייה נשמר בנפרד, במקטע "וידאו הסצנה".',
  camera_calibration: 'הכיול כלול בייצוא של Pupil Cloud, אבל אינו נדרש למדידה ולכן אינו נשמר.',
};

export const ACQUISITION_BLOCKER_LABELS: Record<AcquisitionBlocker, string> = {
  not_linked: 'אין מזהה של Pupil Cloud',
  ambiguous: 'כמה הקלטות במחקר נושאות את אותו מזהה',
  all_stored: 'כל מה שנבחר כבר שמור',
  processing: 'עדיין בעיבוד ב-Pupil Cloud',
  denied: 'אין הרשאה ב-Pupil Cloud',
  failed: 'הבדיקה בענן לא הושלמה',
};

export const ACQUISITION_OUTCOME_LABELS: Record<AcquisitionOutcome, string> = {
  stored: 'הושלמה',
  partial: 'הושלמה חלקית',
  nothing_new: 'ללא קבצים חדשים',
  failed: 'נכשלה',
  cancelled: 'בוטלה',
};

/* ---------- נתוני מבט ברמת הקיבוע (שלב 18E) ---------- */

export const FIXATION_CATEGORY_FILTER_LABELS: Record<LocalGazeCategory | 'quarantined', string> = {
  ...LOCAL_GAZE_CATEGORY_LABELS,
  quarantined: 'בהסגר',
};

export const FIXATION_MAPPING_LABELS: Record<FixationMappingStatus, string> = {
  mapped: 'ממופה לתמונה',
  outside_reference: 'מחוץ לתמונה',
  not_mapped: 'ללא מיפוי',
  unknown: 'לא ידוע',
};

export const FIXATION_EXCLUSION_LABELS: Record<FixationExclusionReason, string> = {
  quarantined: 'השורה בהסגר',
  mapping_missing: 'אין מיפוי לתמונת הייחוס',
  outside_reference: 'מחוץ לתמונת הייחוס',
  category_unknown: 'הסיווג אינו ידוע',
  category_not_counted: 'הקטגוריה אינה חלק מהיחס',
  section_unidentified: 'ההקלטה אינה מזוהה במחקר',
  section_rejected: 'המקטע נדחה בסקירה',
  section_conflict: 'המקטע מתנגש עם מקטע אחר',
  section_blocked: 'חסר תנאי למדידה במקטע',
  approval_outdated: 'אישור המקטע אינו תקף עוד',
  section_not_approved: 'המקטע טרם אושר',
  language_not_counted: 'הספר אינו חלק מהיחס (כתב מומצא)',
  approval_not_saved: 'האישור טרם נשמר בריצה',
  session_not_selected: 'המפגש לא נבחר לחישוב',
};

export const FIXATION_FLAG_LABELS: Record<FixationQualityFlag, string> = {
  ...FIXATION_QUARANTINE_LABELS,
  ...LOCAL_UNKNOWN_REASON_LABELS,
  repeated_observation: 'אותו קיבוע מופיע ביותר מתצפית אחת',
  section_in_conflict: 'המקטע מתנגש עם מקטע אחר',
  coordinates_not_verified: 'הקואורדינטות לא אומתו',
  reference_hash_differs: 'תמונת הייחוס שבייצוא אינה זהה לתמונה שבספרייה',
  approval_outdated: 'אישור המקטע אינו תקף עוד',
};

export const RECONCILIATION_CAUSE_LABELS: Record<ReconciliationCause, string> = {
  double_counted: 'קיבוע נכלל יותר מפעם אחת',
  missing_rows: 'חסרות תצפיות שנספרו בסכום המאושר',
  extra_rows: 'יש תצפיות שלא נספרו בסכום המאושר',
  duration_differs: 'סכום המשכים שונה',
  ratio_differs: 'יחס הקשב לטקסט שונה',
};

export const OBSERVATION_EXPORT_SCOPE_LABELS: Record<ObservationExportScope, string> = {
  approved: 'תצפיות מאושרות לניתוח',
  exploratory: 'תצפיות מסוננות (חקרני)',
  quality_control: 'תצפיות לבקרת איכות',
};

export const COORDINATE_STATE_LABELS: Record<'verified' | 'partly_verified' | 'not_verified', string> = {
  verified: 'אומתו',
  partly_verified: 'אומתו בחלק מהייצואים',
  not_verified: 'לא אומתו',
};

export const RECONCILIATION_STATUS_LABELS: Record<ReconciliationStatus, string> = {
  nothing_counted: 'אין עדיין מקטעים שנספרים',
  reconciled: 'התצפיות תואמות את הסכומים המאושרים',
  incomplete: 'חלק מהקבצים אינם פתוחים',
  discrepancy: 'נמצא פער מהסכומים המאושרים',
};

export const RAW_READ_FAILURE_LABELS: Record<
  'not_utf8' | 'unrecognized' | 'too_many_rows' | 'several_recordings' | 'empty' | 'cancelled',
  string
> = {
  not_utf8: 'קידוד הקובץ אינו UTF-8.',
  unrecognized: 'כותרות הקובץ אינן הכותרות המתועדות של נתונים גולמיים.',
  too_many_rows: 'בקובץ יותר שורות מהמותר. הוא לא נקרא.',
  several_recordings: 'בקובץ נתונים של יותר מהקלטה אחת. הוא לא נקרא.',
  empty: 'אין בקובץ שורות נתונים שניתן לקרוא.',
  cancelled: 'הקריאה בוטלה.',
};
