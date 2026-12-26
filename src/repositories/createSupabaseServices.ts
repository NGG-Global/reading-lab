import { createClient, FunctionsHttpError, type SupabaseClient } from '@supabase/supabase-js';
import type { SupabaseConfig } from '../utils/supabaseConfig';
import { createArchiveInvoker } from './archiveTransfer';
import type { DatabaseServices } from './DatabaseServices';
import {
  EdgeFunctionPupilCloudGateway,
  PUPIL_CONNECTION_TEST_FUNCTION,
  type EdgeFunctionInvoker,
} from './EdgeFunctionPupilCloudGateway';
import type { EdgeFunctionResponse } from './pupilConnectionResponse';
import { createRecordingViewer } from './recordingView';
import { createSceneVideoCopier } from './sceneVideoCopy';
import { SupabaseAuthRepository } from './SupabaseAuthRepository';
import { createObjectUploader } from './storageUpload';
import { SupabaseResearchFileGateway } from './SupabaseResearchFileGateway';
import { SupabaseSceneVideoGateway } from './SupabaseSceneVideoGateway';
import { SupabaseStudyRepository } from './SupabaseStudyRepository';

/**
 * זמן ההמתנה המרבי לתשובה של פונקציית Edge Function. בדיקת החיבור קצרה; קבוצת גילוי
 * או בקשת סנכרון נמשכות עד כ-30 ו-55 שניות בצד השרת, ולכן ממתינים להן יותר.
 */
const CONNECTION_TEST_TIMEOUT_MS = 30_000;
const LONG_FUNCTION_TIMEOUT_MS = 90_000;

/**
 * קריאה לפונקציה בפרויקט Supabase שהוגדר (אותו מקור שכבר מותר ב-CSP), עם אסימון
 * ההתחברות שבזיכרון. שגיאות מסווגות לפי קוד בלבד; הודעת השרת אינה נשמרת.
 */
export function edgeFunctionInvoker(client: Pick<SupabaseClient, 'functions'>): EdgeFunctionInvoker {
  return async (name, body): Promise<EdgeFunctionResponse> => {
    try {
      const result = await client.functions.invoke<unknown>(name, {
        body,
        timeout:
          name === PUPIL_CONNECTION_TEST_FUNCTION
            ? CONNECTION_TEST_TIMEOUT_MS
            : LONG_FUNCTION_TIMEOUT_MS,
      });
      // supabase-js types the error as `any`; it is narrowed explicitly below.
      const error: unknown = result.error;
      if (error === null) return { kind: 'response', status: 200, body: result.data };
      if (error instanceof FunctionsHttpError && error.context instanceof Response) {
        const response = error.context;
        const parsed: unknown = await response.json().catch(() => null);
        return { kind: 'response', status: response.status, body: parsed };
      }
      return { kind: 'network_error' };
    } catch {
      return { kind: 'network_error' };
    }
  };
}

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

  // האסימון נלקח מהזיכרון לכל בקשה ואינו נשמר.
  const getAccessToken = async (): Promise<string | null> => {
    const { data } = await client.auth.getSession();
    return data.session?.access_token ?? null;
  };

  return {
    auth: new SupabaseAuthRepository(client),
    createStudyRepository: (scope, onAccessLost) =>
      new SupabaseStudyRepository(client, scope, onAccessLost),
    // Pupil Cloud דרך Edge Function בלבד; הדפדפן אינו פונה ל-Pupil Cloud ואינו מחזיק אסימון.
    createPupilCloudGateway: (studyId) =>
      new EdgeFunctionPupilCloudGateway(
        edgeFunctionInvoker(client),
        studyId,
        undefined,
        createArchiveInvoker(config, getAccessToken),
      ),
    createResearchFileGateway: (scope) =>
      new SupabaseResearchFileGateway(
        client,
        scope,
        createObjectUploader(config, getAccessToken),
      ),
    createSceneVideoGateway: (scope) =>
      new SupabaseSceneVideoGateway(
        client,
        scope,
        createSceneVideoCopier(config, getAccessToken),
        createRecordingViewer(config, getAccessToken),
      ),
  };
}
