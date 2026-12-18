import type {
  AuthenticatedUser,
  SignInFailure,
  StudyMembership,
  StudyRecord,
} from '../models';
import type { Unsubscribe } from './StudyRepository';

export type SignInResult =
  | { ok: true; user: AuthenticatedUser }
  | { ok: false; failure: SignInFailure };

/**
 * שכבת הגישה לאימות ולהרשאות.
 *
 * האימות לבדו אינו מעניק גישה: ההרשאה נקבעת לפי שורת חברות פעילה במחקר, והמסד
 * אוכף אותה ב-Row Level Security. ממשק המשתמש תלוי בממשק זה בלבד, כך שבבדיקות
 * אפשר להחליפו במימוש מדומה.
 *
 * שגיאות תקשורת והרשאה נזרקות כ-`AccessError`.
 */
export interface AuthRepository {
  /** המשתמש של ההתחברות המוחזקת בזיכרון, או `null`. אינו פונה לשרת האימות. */
  getSessionUser(): Promise<AuthenticatedUser | null>;

  /** כניסה בדוא"ל וסיסמה. אין הרשמה עצמית: משתמשים נוצרים על ידי מנהל/ת הפרויקט. */
  signIn(email: string, password: string): Promise<SignInResult>;

  /**
   * מאמת מול שרת האימות שההתחברות עדיין תקפה, ומחזיר את המשתמש.
   * נזרק `AccessError('session_expired')` כאשר ההתחברות פגה או בוטלה.
   */
  verifyUser(): Promise<AuthenticatedUser>;

  /** שורות החברות של המשתמש עצמו – פעילות ומושעות. */
  listOwnMemberships(userId: string): Promise<StudyMembership[]>;

  /** המחקרים מתוך הרשימה שהמשתמש רשאי לקרוא. */
  listStudies(studyIds: readonly string[]): Promise<StudyRecord[]>;

  /** יציאה מהמערכת במכשיר זה. ההתחברות נמחקת מהזיכרון גם אם אין תקשורת עם השרת. */
  signOut(): Promise<void>;

  /**
   * מאזין שיופעל כאשר ההתחברות הסתיימה שלא ביוזמת האפליקציה – למשל כשחידוש
   * האסימון נדחה. מחזיר פונקציה לביטול הרישום.
   */
  onSessionEnded(listener: () => void): Unsubscribe;
}
