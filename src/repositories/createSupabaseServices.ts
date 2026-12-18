import { createClient } from '@supabase/supabase-js';
import type { SupabaseConfig } from '../utils/supabaseConfig';
import type { DatabaseServices } from './DatabaseServices';
import { SupabaseAuthRepository } from './SupabaseAuthRepository';
import { NotConfiguredPupilCloudGateway } from './PupilCloudGateway';
import { SupabaseStudyRepository } from './SupabaseStudyRepository';

/**
 * יוצר את לקוח Supabase של הדפדפן ואת המאגרים שמעליו.
 *
 * - המפתח הוא המפתח הציבורי (publishable) בלבד; ההרשאות נאכפות במסד.
 * - `persistSession: false` – ההתחברות נשמרת בזיכרון בלבד ולא ב-localStorage; רענון
 *   העמוד או סגירתו מחייבים כניסה מחדש.
 * - `detectSessionInUrl: false` – אין כניסה דרך קישור (magic link או OAuth), ולכן
 *   אסימון שמופיע בכתובת אינו מתקבל.
 * - `autoRefreshToken: true` – האסימון מחודש בזיכרון כל עוד הלשונית פתוחה. חידוש
 *   שנדחה מסיים את ההתחברות, והאפליקציה מוחקת את הנתונים.
 *
 * המודול נטען רק כאשר הוגדר חיבור (ראו `main.tsx`), כדי שגרסת הדגמה בלבד לא תטען
 * את ספריית Supabase כלל.
 */
export function createSupabaseServices(config: SupabaseConfig): DatabaseServices {
  const client = createClient(config.url, config.publishableKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: true,
      detectSessionInUrl: false,
    },
  });

  return {
    auth: new SupabaseAuthRepository(client),
    createStudyRepository: (scope, onAccessLost) =>
      new SupabaseStudyRepository(client, scope, onAccessLost),
    // השירות בצד השרת (Edge Function) טרם הוגדר: אין בקשות ל-Pupil Cloud, ישירות או בעקיפין.
    pupilCloud: new NotConfiguredPupilCloudGateway(),
  };
}
