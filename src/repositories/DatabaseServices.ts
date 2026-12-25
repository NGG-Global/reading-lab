import type { AuthRepository } from './AuthRepository';
import type { PupilCloudGateway } from './PupilCloudGateway';
import type { ResearchFileGateway } from './ResearchFileGateway';
import type { SceneVideoGateway } from './SceneVideoGateway';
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
   * הגישה ל-Pupil Cloud של מחקר מורשה, דרך השירות המאובטח בצד השרת (Edge Function).
   * נוצרת לכל הפעלה של מחקר; הדפדפן שולח את מזהה המחקר בלבד.
   */
  createPupilCloudGateway(studyId: string): PupilCloudGateway;
  /**
   * מאגר הקבצים הפרטי של מחקר מורשה (שלב 18C, מיגרציה 0015), עם ההתחברות של המשתמש/ת.
   * ההרשאות והמתגים נאכפים במסד ובמדיניות של Supabase Storage.
   */
  createResearchFileGateway(scope: StudyAccessScope): ResearchFileGateway;
  /** העותקים הפרטיים של וידאו הסצנה (שלב 18F, מיגרציה 0018). כבויים כברירת מחדל. */
  createSceneVideoGateway(scope: StudyAccessScope): SceneVideoGateway;
}
