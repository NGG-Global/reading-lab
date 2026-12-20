import type { DataOrigin } from './common';

/**
 * תפקיד בתוך מחקר מסוים. ההרשאות נאכפות במסד הנתונים (Row Level Security);
 * בממשק התפקיד קובע רק מה מוצג.
 */
export type StudyRole = 'admin' | 'researcher' | 'viewer';

/** חברות מושעית אינה מעניקה גישה. */
export type MembershipStatus = 'active' | 'suspended';

/**
 * משתמש מחובר. בזיכרון נשמר המזהה בלבד – לא כתובת הדוא"ל ולא שם.
 * חברי הצוות מזוהים במחקר בקוד חוקר.
 */
export interface AuthenticatedUser {
  id: string;
  /** משתמש שנוצר בהתחברות אנונימית. לעולם אינו מקבל גישה. */
  isAnonymous: boolean;
}

/** שורת חברות במחקר, כפי שהמשתמש רשאי לראות אותה (שלו בלבד). */
export interface StudyMembership {
  id: string;
  studyId: string;
  role: StudyRole;
  status: MembershipStatus;
  /** קוד החוקר/ת במחקר, למשל `RA-01`. `null` – לא הוגדר. */
  researcherCode: string | null;
}

/** מחקר שהמשתמש רשאי לקרוא. */
export interface StudyRecord {
  id: string;
  name: string;
  dataOrigin: DataOrigin;
  /** מחקר בארכיון הוא לקריאה בלבד. */
  isArchived: boolean;
  /**
   * מתג ייצוא הניתוח המחקרי (מיגרציה 0012). כבוי כברירת מחדל, ומשתנה רק ידנית על
   * ידי הצוות ב-SQL Editor; ממשק ה-API אינו משנה אותו.
   */
  analysisExportsEnabled: boolean;
}

/** המחקר שהמשתמש מורשה לעבוד בו, וההרשאה שלו בו. */
export interface AuthorizedStudy {
  membershipId: string;
  studyId: string;
  studyName: string;
  role: StudyRole;
  researcherCode: string | null;
  dataOrigin: DataOrigin;
  isArchived: boolean;
  /** ייצוא ניתוח מחקרי מופעל במחקר (המתג שבמסד). */
  analysisExportsEnabled: boolean;
}

/** הסיבה לכך שמשתמש מחובר אינו מורשה לגשת למחקר. */
export type AccessDeniedReason = 'no_membership' | 'membership_suspended' | 'anonymous_user';

export type StudyAccessResult =
  | { kind: 'authorized'; study: AuthorizedStudy }
  /** למשתמש הרשאה פעילה ביותר ממחקר אחד: עליו לבחור. */
  | { kind: 'choose_study'; options: AuthorizedStudy[] }
  | { kind: 'denied'; reason: AccessDeniedReason };

/**
 * תקלה בגישה לשרת.
 * `session_expired` – ההתחברות אינה תקפה עוד; `access_revoked` – ההרשאה למחקר בוטלה
 * או השתנתה; `network` – אין תקשורת עם השרת; `unexpected` – תשובה שאינה תואמת את המבנה הצפוי.
 */
export type AccessErrorCode = 'session_expired' | 'access_revoked' | 'network' | 'unexpected';

/** תוצאת ניסיון כניסה שנכשל. הקודים אינם מבחינים בין משתמש שאינו קיים לסיסמה שגויה. */
export type SignInFailure = 'invalid_credentials' | 'rate_limited' | 'network' | 'unavailable';

/** הודעה המוצגת במסך הכניסה לאחר יציאה מהמערכת. */
export type SignedOutNotice = 'signed_out' | 'session_expired';
