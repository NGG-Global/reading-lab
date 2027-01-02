import type {
  IntegrityFindingType,
  IntegrityGroup,
  IntegrityReason,
  IntegrityResolution,
  ResolvableFindingType,
  SpreadVisitStatus,
  VisitFinding,
} from '../models';
import type { StructureIssue } from '../services/editionStructure';
import type { IntegrityGrouping } from '../services/dataIntegrity';

/* ניסוחי תקינות הנתונים (שלב 21B). */

export const INTEGRITY_TEXT: Record<IntegrityFindingType, { title: string; consequence: string; action: string }> = {
  excluded_but_counted: {
    title: 'כפולה שהוחרגה ונספרת במדידה',
    consequence: 'ההחרגה בכיסוי אינה מסירה את המדידה, ולכן זמני הפיקסציה עדיין נכללים ביחס הקשב לטקסט.',
    action: 'לבטל את האישור של המדידה, לבטל את ההחרגה, או לנמק מדוע המדידה נשארת.',
  },
  not_presented_but_counted: {
    title: 'כפולה שתועדה כלא הוצגה ונספרת במדידה',
    consequence: 'מדידה של כפולה שלא הוצגה נכללת ביחס הקשב לטקסט.',
    action: 'לבדוק בהקלטה, ולתקן את תיעוד ההצגה או את האישור.',
  },
  excluded_visit_counted: {
    title: 'ביקור שהוחרג לצד מדידה שנספרת',
    consequence: 'ייתכן שהמדידה כוללת פיקסציות מהביקור שהוחרג. זמני הביקור וזמני הפיקסציות אינם באותו שעון, ולכן אי אפשר לקבוע זאת מהנתונים.',
    action: 'לבדוק את גבולות המקטע ב-Pupil Cloud, ואז לבטל את האישור או לנמק מדוע המדידה נשארת.',
  },
  unexpected_but_counted: {
    title: 'מדידה של תמונה שאינה נכללת בכיסוי הנדרש',
    consequence: 'לפי המבנה המחקרי התמונה אינה כפולת סיפור נדרשת, אך המדידה שלה נכללת ביחס.',
    action: 'לתקן את המבנה המחקרי, לבטל את האישור, או לנמק מדוע המדידה נשארת.',
  },
  measurement_outside_spreads: {
    title: 'מדידה של כריכה או שער שנספרת',
    consequence: 'המפרט אינו קובע אם מדידה כזאת נכללת ביחס. כעת היא נכללת.',
    action: 'להחליט בצוות המחקר, ולהגדיר את המבנה המחקרי של המהדורה.',
  },
  possible_duplicate_measurement: {
    title: 'ייתכן שאותה כפולה נמדדה פעמיים',
    consequence: 'שני ייצואים שונים של אותה כפולה ואותה הקלטה נספרים. אם הם מכסים אותו פרק זמן, אותן פיקסציות נספרות פעמיים.',
    action: 'לפתוח את קובצי שני הייצואים, כדי שבדיקת החפיפה תתבצע, או לנמק שמדובר בביקורים שונים.',
  },
  outside_recording: {
    title: 'פיקסציות מעבר לאורך ההקלטה',
    consequence: 'פרק הזמן של המקטע ארוך מההקלטה, וייתכן שהוא שייך להקלטה אחרת.',
    action: 'לבדוק את שיוך ההקלטה ואת הייצוא.',
  },
  segment_inconsistent: {
    title: 'זמני ביקור לא עקביים',
    consequence: 'הביקור חופף לביקור אחר או חורג מאורך ההקלטה, ולכן הכיסוי שלו אינו ודאי.',
    action: 'לתקן את הזמנים בציר הכפולות, או לנמק מדוע הם נכונים.',
  },
  duplicate_import: {
    title: 'כמה ייצואים לאותה כפולה',
    consequence: 'יש יותר מייצוא אחד לאותה הקלטה ולאותה כפולה. ייצוא שאינו מאושר אינו נספר.',
    action: 'להשוות בין הייצואים, ולדחות את המיותר.',
  },
  overlapping_sections: {
    title: 'מקטעים חופפים',
    consequence: 'שני מקטעים ממפים את אותו פרק זמן, ולכן שניהם אינם נספרים.',
    action: 'לדחות את אחד המקטעים בעמוד ההכנה לניתוח.',
  },
  double_counted_fixations: {
    title: 'פיקסציות שנספרות פעמיים',
    consequence: 'אותה פיקסציה (הקלטה, מזהה ורגע התחלה זהים) נמצאת בשני מקטעים שנספרים.',
    action: 'לבטל את האישור של אחד המקטעים.',
  },
  overlap_not_checked: {
    title: 'חפיפה שלא נבדקה',
    consequence: 'המקטעים נספרים לפי הסכומים השמורים. בלי הקבצים אי אפשר לבדוק חפיפה בין פיקסציות.',
    action: 'לטעון את קובצי הריצה בעמוד ההכנה לניתוח.',
  },
  duplicate_rows: {
    title: 'שורות פיקסציה חוזרות',
    consequence: 'השורות החוזרות נשמרו בקובץ ואינן נספרות.',
    action: 'אין צורך בפעולה, אלא אם המספר אינו סביר.',
  },
  invalid_durations: {
    title: 'משך פיקסציה לא תקין',
    consequence: 'השורות נמצאות בהסגר ואינן נספרות, ולכן סכום המקטע חלקי.',
    action: 'לבדוק את קובץ הייצוא.',
  },
  missing_time: {
    title: 'זמן פיקסציה חסר או לא תקין',
    consequence: 'השורות נמצאות בהסגר ואינן נספרות.',
    action: 'לבדוק את קובץ הייצוא.',
  },
  invalid_coordinates: {
    title: 'קואורדינטות לא תקינות או מחוץ לתמונה',
    consequence: 'הפיקסציות אינן מסווגות לטקסט או לאיור, ואינן נכללות ביחס.',
    action: 'לבדוק את תמונת הייחוס ואת אימות הקואורדינטות.',
  },
  missing_identifiers: {
    title: 'שורות בלי מזהה או בלי מבנה תקין',
    consequence: 'אי אפשר לשייך את השורות למקטע, והן אינן נספרות.',
    action: 'לבדוק את קובץ הייצוא.',
  },
  unresolved_classification: {
    title: 'פיקסציות שלא סווגו',
    consequence: 'הפיקסציות אינן נחשבות לטקסט או לאיור, ואינן נכללות ביחס. הן אינן אפס.',
    action: 'להשלים את שיוך התוויות או את אזורי העניין.',
  },
  totals_mismatch: {
    title: 'סכומים שאינם מתיישבים',
    consequence: 'המונה או המכנה של היחס אינם תואמים את המקטעים שמהם הוא נבנה.',
    action: 'לטעון את הקבצים, לבדוק ולאשר מחדש. אין להשתמש בערך עד אז.',
  },
  recording_not_matched: {
    title: 'מדידה בלי הקלטה מתאימה במחקר',
    consequence: 'המקטע אינו משויך להקלטה אחת במחקר ואינו נספר.',
    action: 'לבדוק את שיוך ההקלטה ואת הייצוא.',
  },
  edition_mismatch: {
    title: 'שפת הספר אינה תואמת',
    consequence: 'השפה שנצפתה בהקלטה שונה מהתנאי, ולכן המקטע אינו נספר.',
    action: 'לבדוק את סיווג ההקלטה.',
  },
  reference_mismatch: {
    title: 'גרסת תמונת הייחוס אינה תואמת',
    consequence: 'התמונה שבייצוא שונה מהתמונה או מהגרסה הנוכחית בספרייה.',
    action: 'לבדוק את שיוך תמונת הייחוס.',
  },
  aoi_mismatch: {
    title: 'גרסת אזורי העניין אינה תואמת',
    consequence: 'הגדרת אזורי העניין אינה שייכת לתמונה הזאת או שונתה.',
    action: 'לבחור גרסה מאושרת ותקינה, ולאשר מחדש.',
  },
  aoi_missing: {
    title: 'אין אזורי עניין מאושרים',
    consequence: 'בלי גרסה מאושרת אי אפשר לחלק את הפיקסציות לטקסט ולאיור.',
    action: 'לאשר גרסת AOI לתמונה.',
  },
  approval_outdated: {
    title: 'אישור שאינו עדכני',
    consequence: 'הנתונים או ההגדרות השתנו אחרי האישור, ולכן הוא אינו נספר.',
    action: 'לסקור ולאשר מחדש בעמוד ההכנה לניתוח.',
  },
  insufficient_provenance: {
    title: 'חסר מידע על מקור המדידה',
    consequence: 'מקטע נספר בלי גיבוב קובץ, תמונת ייחוס או גרסת AOI, ולכן אי אפשר לשחזר אותו.',
    action: 'לאשר מחדש מתוך הקבצים.',
  },
  inconsistent_identifiers: {
    title: 'מזהים לא עקביים בין קובצי הייצוא',
    consequence: 'קובצי ההעשרה אינם תואמים זה לזה, והמקטע אינו נספר.',
    action: 'לייצא שוב מ-Pupil Cloud את כל קובצי ההעשרה יחד.',
  },
  numbering_not_defined: {
    title: 'לא הוגדר מספור מחקרי למהדורה',
    consequence: 'הכפולות ממוספרות לפי מקומן, ודפי בטנה שסווגו ככפולה מזיזים את המספרים.',
    action: 'מנהל/ת המחקר מגדיר/ה את המבנה המחקרי בעמוד ספרי הניסוי.',
  },
  visit_partial: {
    title: 'ביקור שנמדד בחלקו',
    consequence: 'המדידה אינה מכסה את כל הביקור. הכפולה אינה נחשבת למכוסה במלואה.',
    action: 'להשלים העשרה, או להשאיר את הכיסוי חלקי.',
  },
  visit_unresolved: {
    title: 'היקף המדידה של הביקור לא נקבע',
    consequence: 'יש מדידה, אך אין בנתונים ראיה לאיזה ביקור היא שייכת.',
    action: 'להשוות לווידאו ולרשום אם הביקור נמדד במלואו, בחלקו או הוחרג.',
  },
  visit_missing: {
    title: 'ביקור בלי מדידה',
    consequence: 'הכפולה הוצגה בפרק הזמן הזה, ואין לו העשרה. זה אינו אפס.',
    action: 'ליצור העשרה לפרק הזמן ב-Pupil Cloud.',
  },
  measurement_missing: {
    title: 'כפולות שהוצגו ואין להן מדידה',
    consequence: 'היחס מחושב מהכפולות שנמדדו בלבד. הערך החסר אינו אפס.',
    action: 'ליצור את ההעשרות החסרות, או לתעד מדוע אינן קיימות.',
  },
};

export const INTEGRITY_GROUP_LABELS: Record<IntegrityGroup, string> = {
  duplicates: 'כפילויות',
  values: 'ערכים לא תקינים',
  association: 'בעיות שיוך',
  conflicts: 'סתירות בנתונים',
  visits: 'כיסוי לפי ביקור',
  missing: 'מדידות חסרות',
};

export const INTEGRITY_GROUPING_LABELS: Record<IntegrityGrouping, string> = {
  none: 'ללא קיבוץ',
  participant: 'נבדק/ת',
  session: 'מפגש',
  book: 'ספר ושפה',
  type: 'סוג הממצא',
};

export const INTEGRITY_RESOLUTION_LABELS: Record<IntegrityResolution, string> = {
  visit_complete: 'הביקור נמדד במלואו',
  visit_partial: 'הביקור נמדד בחלקו',
  visit_excluded: 'הביקור הוחרג',
  keep: 'המדידה נשארת',
  withdrawn: 'ההחלטה בוטלה',
};

export const INTEGRITY_REASON_LABELS: Record<IntegrityReason, string> = {
  video_compared: 'גבולות המקטע הושוו לווידאו',
  section_bounds_known: 'גבולות המקטע ידועים מ-Pupil Cloud',
  recording_fault: 'תקלה בהקלטה',
  mapping_not_possible: 'אי אפשר למפות את הקטע',
  protocol_deviation: 'חריגה מהפרוטוקול',
  distinct_measurements: 'המדידות הן של פרקי זמן שונים',
  exclusion_scope_differs: 'ההחרגה אינה חלה על המדידה הזאת',
  source_checked: 'המקור נבדק ונמצא תקין',
  protocol_decision: 'החלטה של צוות המחקר',
  other: 'סיבה אחרת',
};

export const DECISION_SUBJECT_LABELS: Record<ResolvableFindingType, string> = {
  visit_coverage: 'כיסוי של ביקור',
  excluded_but_counted: INTEGRITY_TEXT.excluded_but_counted.title,
  not_presented_but_counted: INTEGRITY_TEXT.not_presented_but_counted.title,
  excluded_visit_counted: INTEGRITY_TEXT.excluded_visit_counted.title,
  unexpected_but_counted: INTEGRITY_TEXT.unexpected_but_counted.title,
  possible_duplicate_measurement: INTEGRITY_TEXT.possible_duplicate_measurement.title,
  measurement_outside_spreads: INTEGRITY_TEXT.measurement_outside_spreads.title,
  outside_recording: INTEGRITY_TEXT.outside_recording.title,
  segment_inconsistent: INTEGRITY_TEXT.segment_inconsistent.title,
};

export const VISIT_STATUS_LABELS: Record<SpreadVisitStatus, string> = {
  complete: 'נמדד במלואו',
  partial: 'נמדד בחלקו',
  missing: 'אין מדידה',
  excluded: 'הוחרג',
  unresolved: 'לא נקבע',
  not_marked: 'לא סומנו ביקורים',
};

export const VISIT_FINDING_LABELS: Record<VisitFinding, string> = {
  no_shared_clock: 'יש מדידה שנספרת, אך זמני הווידאו והפיקסציות אינם באותו שעון, ולכן נדרשת קביעה של חוקר/ת.',
  fewer_measurements_than_visits: 'יש פחות מדידות מביקורים: ייתכן שביקור אחד לפחות לא נמדד.',
  measurement_not_counted: 'יש מיפוי, אך הוא אינו מאושר ואינו נספר.',
  measurement_unknown: 'לא נבחרה ריצת ניתוח או שאין גישה לייצואים, ולכן המדידה אינה ידועה.',
  export_not_opened: 'יש ייצוא שמור שטרם נפתח.',
  measurement_rejected: 'כל המיפויים של הכפולה בהקלטה זו נדחו.',
  overlapping_visits: 'הזמן חופף לביקור אחר באותה הקלטה.',
  beyond_recording: 'הזמן חורג מאורך ההקלטה.',
  invalid_time: 'זמן ההתחלה או הסוף אינו תקין.',
  decision_outdated: 'נרשמה החלטה, אך הנתונים השתנו מאז והיא אינה חלה.',
};

export const STRUCTURE_ISSUE_LABELS: Record<StructureIssue, string> = {
  role_missing: 'יש לבחור תפקיד',
  role_requires_spread: 'כפולת סיפור חייבת להיות תמונה מסוג כפולה',
  number_invalid: 'מספר שלם בין 1 ל-999',
  number_duplicate: 'המספר כבר שייך לכפולה אחרת במהדורה',
  number_without_story_spread: 'מספר ניתן לכפולת סיפור בלבד',
  expected_without_number: 'כפולה שנכללת בכיסוי חייבת מספר',
};
