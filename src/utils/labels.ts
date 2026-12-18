import type {
  AoiAnnotationStatus,
  ConditionType,
  CounterbalancingOrder,
  DataIssueCode,
  InterruptionReason,
  MappingStatus,
  ParticipantRole,
  ParticipantStatus,
  ParticipationStatus,
  PrintedLanguage,
  ProtocolDeviationCode,
  QualityFlag,
  QualityReviewStatus,
  QuestionnaireStatus,
  RecordingAvailability,
  RecordingStage,
  ResearchStatus,
  ResearchStatusReason,
  SessionCompletionReason,
  SessionStatus,
  Sex,
  TaskCategory,
  TaskStatus,
  ValidationErrorCode,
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
  sessions: 'מפגשים',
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
  invalid_value: 'ערך שאינו תקין',
  inconsistent_status: 'סטטוסים שאינם מתיישבים זה עם זה',
};

export const RESEARCH_STATUS_LABELS: Record<ResearchStatus, string> = {
  archived: 'בארכיון',
  withdrawn: 'פרש/ה',
  awaiting_session: 'ממתין/ה לתיאום מפגש',
  session_scheduled: 'מפגש מתוכנן',
  needs_attention: 'דורש בדיקה',
  in_processing: 'בעיבוד',
  data_complete: 'הנתונים מלאים',
};

export const RESEARCH_STATUS_REASON_LABELS: Record<ResearchStatusReason, string> = {
  no_participation: 'המפגש התקיים ללא השתתפות',
  participation_unknown: 'מידת ההשתתפות לא תועדה',
  session_cancelled: 'המפגש בוטל ולא תואם מחדש',
  missing_recording: 'חסרה הקלטה לתנאי שהוצג',
  mapping_failed: 'מיפוי של הקלטה נכשל',
  questionnaire_pending: 'שאלון CDI-III טרם הושלם',
  review_pending: 'הקלטות ממתינות לבקרת איכות',
  mapping_pending: 'המיפוי טרם הושלם',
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
};
