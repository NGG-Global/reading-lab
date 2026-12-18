import { createContext } from 'react';
import type {
  AccessDeniedReason,
  AuthenticatedUser,
  AuthorizedStudy,
  SignedOutNotice,
  SignInFailure,
} from '../models';
import type { SessionScopedStudyRepository } from '../repositories';

/**
 * מצב האימות וההרשאה.
 *
 * הנתונים נטענים רק במצב `authorized` (מסד הנתונים) או `demo` (נתוני הדגמה), כל אחד
 * עם מאגר משלו. כל מעבר אל מחוץ למצבים אלה משחרר את המאגר, וממשק המחקר כולו – כולל
 * הנתונים, היסטוריית הביטול והסינונים – מוסר מהזיכרון.
 */
export type AuthState =
  | { status: 'initializing' }
  | { status: 'signed_out'; notice: SignedOutNotice | null }
  /** בודק את החברות במחקר לאחר הכניסה, או לאחר שההרשאה השתנתה. */
  | { status: 'resolving'; user: AuthenticatedUser }
  | { status: 'choosing'; user: AuthenticatedUser; options: AuthorizedStudy[] }
  | {
      status: 'authorized';
      user: AuthenticatedUser;
      study: AuthorizedStudy;
      repository: SessionScopedStudyRepository;
      /** מזהה ייחודי לכל כניסה, כדי שממשק המחקר ייבנה מחדש בכל כניסה. */
      sessionKey: number;
      /** למשתמש הרשאה פעילה ביותר ממחקר אחד, ולכן אפשר להחליף מחקר. */
      canSwitchStudy: boolean;
    }
  | { status: 'unauthorized'; user: AuthenticatedUser; reason: AccessDeniedReason }
  /** בדיקת ההרשאה נכשלה בשל תקלה (למשל תקשורת). אין גישה לנתונים עד לבדיקה מוצלחת. */
  | { status: 'access_check_failed'; user: AuthenticatedUser }
  | { status: 'demo'; repository: SessionScopedStudyRepository; sessionKey: number };

export interface AuthContextValue {
  state: AuthState;
  /** מחזיר `null` כאשר הכניסה הצליחה, או את סוג הכישלון. */
  signIn: (email: string, password: string) => Promise<SignInFailure | null>;
  /** יציאה: הנתונים נמחקים מהזיכרון מיד, ואחר כך ההתחברות מבוטלת. */
  signOut: () => Promise<void>;
  chooseStudy: (membershipId: string) => void;
  /**
   * החלפת המחקר הפעיל: המאגר משוחרר וכל הנתונים נמחקים מהזיכרון לפני שההרשאות
   * נבדקות מחדש ומוצגת רשימת המחקרים.
   */
  switchStudy: () => void;
  retryAccessCheck: () => void;
  /** כניסה מבוקרת למצב הדגמה – רק ממסך הכניסה, לעולם לא באופן אוטומטי. */
  enterDemo: () => void;
  exitDemo: () => void;
}

export const AuthContext = createContext<AuthContextValue | null>(null);
