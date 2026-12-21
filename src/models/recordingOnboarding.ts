import type { IsoDate } from './common';
import type { DiscoveredRecording } from './pupilCloud';

/**
 * שיוך הקלטות Pupil Cloud לנבדקים ולמפגשים (שלב 10A).
 *
 * שיוך הנבדק/ת ושיוך המפגש נפרדים משיוך התנאי: הקלטה מסונכרנת למפגש מאומת ללא
 * ספר וללא שפה (`conditionId = null`), וממתינה לסיווג ידני.
 */

/** איך שם ה-Wearer תואם לנבדקים במחקר. ההשוואה מדויקת, תו לתו. */
export type ParticipantMatch =
  | { kind: 'existing'; childId: string; code: string }
  | { kind: 'new'; code: string }
  | { kind: 'archived'; code: string }
  | { kind: 'unknown' };

/** קוד דומה במחקר. משמש לסימון לבדיקה בלבד – לעולם לא לשיוך. */
export type SimilarCodeReason =
  | 'code_differs_by_case'
  | 'code_differs_by_leading_zeros'
  | 'twin_suffix_missing'
  | 'twin_suffix_added';

/** הנבדק/ת שאליו/ה ישויכו ההקלטות, לפי ההתאמה וההחלטות שהתקבלו. */
export type ParticipantResolution =
  | { kind: 'existing'; childId: string; code: string; manual: boolean }
  | { kind: 'create'; code: string }
  | { kind: 'awaiting_approval'; code: string }
  | { kind: 'needs_review' }
  | { kind: 'unresolved' }
  | { kind: 'blocked'; reason: 'participant_archived' };

/**
 * התאריך השמור של הניסוי הקיים מול תאריך ההקלטות: זהה, לא נשמר תאריך, או תאריך אחר.
 * כל ילד/ה משתתף/ת בניסוי אחד, ולכן הקלטה מתאריך אחר מצורפת לאותו ניסוי ומסומנת.
 */
export type SessionDateMatch = 'same' | 'none' | 'other';

/** מדוע אי אפשר לשייך כעת את הקלטות התאריך: מועד לא ידוע, או תאריך שאינו תאריך הניסוי החדש. */
export type SessionBlockedReason = 'date_unknown' | 'other_date';

/** הניסוי (המפגש) שאליו ישויכו ההקלטות של תאריך אחד. */
export type SessionResolution =
  | { kind: 'existing'; sessionId: string; manual: boolean; storedDate: SessionDateMatch }
  | { kind: 'create'; localDate: IsoDate }
  | { kind: 'awaiting_approval'; localDate: IsoDate }
  | { kind: 'choose' }
  | { kind: 'pending_participant' }
  | { kind: 'blocked'; reason: SessionBlockedReason };

/**
 * מצב הקלטה שנמצאה מול המחקר: מועמדת לסנכרון, כבר מסונכרנת, בסל המחזור של
 * Pupil Cloud, או שפרטיה לא נקראו. הפניה שהועברה לארכיון אינה נטענת לדפדפן; השרת
 * מדווח עליה בעת הסנכרון.
 */
export type OnboardingRecordingState = 'candidate' | 'synced' | 'trashed' | 'retrieval_failed';

export interface OnboardingRecording {
  recording: DiscoveredRecording;
  state: OnboardingRecordingState;
  /** ההפניה הקיימת במחקר (להקלטה שכבר סונכרנה). */
  existingRecordingId: string | null;
  /** אפשר לסנכרן לפי ההחלטות הנוכחיות: הנבדק/ת והמפגש נקבעו. */
  ready: boolean;
  /**
   * שיוך אוטומטי חד־משמעי: קוד מדויק, ללא קוד דומה, תאריך ידוע, והניסוי היחיד של
   * הנבדק/ת (באותו תאריך או ללא תאריך שמור) או ניסוי חדש בתאריך ההקלטה המוקדמת.
   */
  safe: boolean;
  /** נבחרה לסנכרון ומוכנה. */
  selected: boolean;
  /** השיוך כולל החלטה ידנית (נבדק/ת או מפגש). */
  manual: boolean;
}

export interface OnboardingSession {
  /** מפתח יציב: קבוצת הנבדק/ת והתאריך המקומי. */
  key: string;
  localDate: IsoDate | null;
  /** מפגשים פעילים של הנבדק/ת בתאריך זה. */
  existingOnDate: string[];
  resolution: SessionResolution;
  /** ההקלטות, לפי סדר כרונולוגי. */
  recordings: OnboardingRecording[];
}

export interface OnboardingParticipant {
  /** מפתח יציב: הקוד, ואם אין – ה-Wearer או ההקלטה. */
  key: string;
  /** הקוד משם ה-Wearer. `null` – לא נמצא קוד תקין. */
  code: string | null;
  /** מספר ה-Wearers השונים עם קוד זה. יותר מאחד – כפילות אפשרית. */
  wearerCount: number;
  match: ParticipantMatch;
  similarCodes: string[];
  similarReasons: SimilarCodeReason[];
  /** קוד דומה או כמה Wearers: נדרשת בדיקה ידנית לפני שיוך. */
  reviewRequired: boolean;
  resolution: ParticipantResolution;
  sessions: OnboardingSession[];
}

/**
 * החלטות החוקר/ת. כל אחת מפורשת: אין יצירה, שיוך ידני או בחירה ללא החלטה.
 * המפתחות יציבים (קוד, מפגש לפי תאריך, מזהה הקלטה), כך שההחלטות נשמרות גם
 * כאשר הנתונים מתעדכנים.
 */
export interface OnboardingDecisions {
  /** קודים שאושרה יצירת נבדק/ת עבורם. */
  approvedParticipants: ReadonlySet<string>;
  /** קבוצות שסומנו לבדיקה והחוקר/ת אישר/ה את הקוד שלהן. */
  confirmedGroups: ReadonlySet<string>;
  /** שיוך ידני של קבוצה לנבדק/ת קיים/ת (מפתח קבוצה ← מזהה ילד/ה). */
  assignments: ReadonlyMap<string, string>;
  /** בחירה ידנית של מפגש קיים (מפתח מפגש ← מזהה מפגש). */
  sessionChoices: ReadonlyMap<string, string>;
  /** מפתחות מפגשים שאושרה יצירתם. */
  approvedSessions: ReadonlySet<string>;
  /** מזהי ההקלטות שנבחרו (באותיות קטנות). */
  selected: ReadonlySet<string>;
}

export interface OnboardingCounters {
  /** הקלטות בפרויקט. */
  projectRecordings: number;
  /** קודי נבדקים שונים שזוהו בשמות ה-Wearers. */
  uniqueParticipants: number;
  /** קודים שאין להם נבדק/ת במחקר (ניתן ליצור). */
  newParticipants: number;
  /** קודים שתואמים נבדק/ת קיים/ת. */
  existingParticipants: number;
  /** קבוצות ללא נבדק/ת תואם/ת במחקר: חדשים, ללא קוד תקין או בארכיון. */
  unmatchedParticipants: number;
  /** מפגשים חדשים שיוצעו. */
  proposedSessions: number;
  /** הקלטות שלא סונכרנו וניתנות לסנכרון. */
  newRecordings: number;
  /** הקלטות שכבר סונכרנו. */
  syncedRecordings: number;
  /** הקלטות שלא ניתן לשייך אוטומטית. */
  unassignedRecordings: number;
  /** הקלטות שדורשות בירור: ללא שיוך אוטומטי, או בסל המחזור. */
  needsClarification: number;
  /** קבוצות עם כמה Wearers או קוד דומה. */
  possibleDuplicates: number;
  /** הקלטות שפרטיהן לא נקראו, או שלא נבדקו כלל. */
  retrievalErrors: number;
}

export interface OnboardingSelection {
  recordings: number;
  participants: number;
  sessions: number;
  /** הקלטות שהשיוך שלהן כולל החלטה ידנית. */
  manual: number;
}

export interface OnboardingPlan {
  /** קבוצות לפי נבדק/ת, ממוינות לפי קוד; קבוצות ללא קוד בסוף. */
  participants: OnboardingParticipant[];
  /** הקלטות שאינן מועמדות: כבר סונכרנו, בסל המחזור או שלא נקראו. */
  others: OnboardingRecording[];
  counters: OnboardingCounters;
  selection: OnboardingSelection;
}
