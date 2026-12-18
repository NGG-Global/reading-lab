import type { AuthRepository } from './AuthRepository';
import type { PupilCloudGateway } from './PupilCloudGateway';
import type { SessionScopedStudyRepository } from './StudyRepository';
import type { AccessLostReason, StudyAccessScope } from './SupabaseStudyRepository';

/**
 * השירותים של מצב מסד הנתונים: אימות והרשאות, ויצירת מאגר הנתונים של מחקר
 * לאחר שההרשאה אומתה. המימוש נבחר ב-`main.tsx` בלבד; בבדיקות מוזרק מימוש מדומה.
 */
export interface DatabaseServices {
  auth: AuthRepository;
  /**
   * יוצר מאגר נתונים למחקר שהמשתמש מורשה בו. `onAccessLost` מופעל כאשר ההתחברות פגה
   * או שההרשאה בוטלה, כדי שהאפליקציה תמחק את הנתונים מהזיכרון.
   */
  createStudyRepository(
    scope: StudyAccessScope,
    onAccessLost: (reason: AccessLostReason) => void,
  ): SessionScopedStudyRepository;
  /**
   * הגישה ל-Pupil Cloud דרך השירות המאובטח בצד השרת. כל עוד השירות לא הוגדר –
   * `NotConfiguredPupilCloudGateway`, שאינו שולח בקשות.
   */
  pupilCloud: PupilCloudGateway;
}
