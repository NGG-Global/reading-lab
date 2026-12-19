import type { IsoDate } from './common';
import type { ConditionType } from './protocol';

/**
 * מצב החיבור ל-Pupil Cloud כפי שהוא מוצג. במסד הנתונים המצב נקבע רק על ידי בדיקת
 * החיבור של השירות בצד השרת (Edge Function `pupil-connection-test`):
 *
 * `not_checked` – טרם בוצעה בדיקה בהפעלה הנוכחית;
 * `not_configured` – השילוב מושבת, חסרות הגדרות שרת, או שהשירות טרם הותקן;
 * `simulated` – מצב הדגמה: נתונים סינתטיים, ללא כל פנייה לרשת;
 * `connected` – אסימון הגישה, סביבת העבודה ופרויקט המחקר אומתו כולם בצד השרת;
 * `partial` – אסימון הגישה התקבל, אך פרויקט המחקר לא אומת עד הסוף;
 * `unauthorized` – חסרה הרשאה: במחקר, במסד הנתונים או ב-Pupil Cloud;
 * `project_not_verified` – סביבת העבודה או פרויקט המחקר שהוגדרו אינם תואמים;
 * `error` – שגיאת חיבור או תשובה בלתי צפויה.
 */
export type PupilCloudConnection =
  | 'not_checked'
  | 'not_configured'
  | 'simulated'
  | 'connected'
  | 'partial'
  | 'unauthorized'
  | 'project_not_verified'
  | 'error';

/**
 * סיבת התוצאה של בדיקת החיבור: הקודים שהשירות בצד השרת מחזיר, ושני קודים של
 * הדפדפן (`function_not_deployed`, `service_unreachable`). קודים בלבד – ההודעות
 * בעברית ב-`labels.ts`, והן אינן מצטטות את השרת.
 */
export type PupilConnectionReason =
  | 'integration_disabled'
  | 'missing_configuration'
  | 'invalid_configuration'
  | 'function_not_deployed'
  | 'not_authenticated'
  | 'not_member'
  | 'not_admin'
  | 'study_archived'
  | 'wrong_study'
  | 'token_rejected'
  | 'workspace_forbidden'
  | 'project_forbidden'
  | 'workspace_not_found'
  | 'workspace_mismatch'
  | 'project_not_found'
  | 'project_mismatch'
  | 'project_name_mismatch'
  | 'upstream_timeout'
  | 'rate_limited'
  | 'upstream_unavailable'
  | 'malformed_response'
  | 'membership_check_unavailable'
  | 'invalid_request'
  | 'service_unreachable';

/** שלבי בדיקת החיבור בצד השרת, לפי סדר ביצועם. */
export type PupilConnectionCheck =
  | 'membership'
  | 'configuration'
  | 'study'
  | 'token'
  | 'workspace'
  | 'project';

/** `incomplete` – השלב נוסה ולא התקבלה תשובה חד־משמעית. */
export type PupilCheckOutcome = 'passed' | 'failed' | 'incomplete' | 'not_run';

export interface PupilCloudStatus {
  connection: PupilCloudConnection;
  /** `null` כאשר אין מה להסביר (מחובר, הדגמה, טרם נבדק). */
  reason: PupilConnectionReason | null;
  /** תוצאות השלבים מהבדיקה האחרונה בצד השרת. `null` – לא התקבלו. */
  checks: Record<PupilConnectionCheck, PupilCheckOutcome> | null;
  /** מספר ההקלטות בפרויקט המחקר שאומת. `null` אלא אם המצב `connected`. */
  projectRecordingCount: number | null;
  /** כאשר Pupil Cloud הגביל בקשות: מתי אפשר לנסות שוב, בשניות. */
  retryAfterSeconds: number | null;
  /** מועד הסנכרון האחרון שהושלם (ISO, כולל שעה). `null` – לא בוצע. */
  lastSyncedAt: string | null;
  /** מועד בדיקת החיבור האחרונה. `null` – לא נבדק. */
  checkedAt: string | null;
}

/** מה שהשער מאפשר. גילוי הקלטות וסנכרון אינם פעילים בשער החי בשלב זה. */
export interface PupilCloudFeatures {
  connectionTest: boolean;
  discovery: boolean;
}

/** סיבת כישלון של פעולה מול Pupil Cloud. ההודעות אינן מצטטות את השרת. */
export type PupilCloudFailure =
  | 'not_configured'
  | 'not_enabled'
  | 'unavailable'
  | 'unauthorized'
  | 'failed';

/**
 * הקלטה כפי שהיא מופיעה ב-Pupil Cloud: מטא־נתונים בלבד, ללא קובץ וללא נתוני מבט.
 * התווית של הנבדק נשמרת כמחרוזת כפי שהתקבלה; אין לפענח, לרפד או לקצץ אותה.
 */
export interface PupilCloudRecordingCandidate {
  /** מזהה ההקלטה ב-Pupil Cloud. */
  cloudId: string;
  /** קוד הנבדק כפי שנרשם בהקלטה. `null` – לא נרשם. */
  participantLabel: string | null;
  /** תאריך ההקלטה. `null` – לא ידוע. */
  recordedOn: IsoDate | null;
  /** התנאי שסומן בהקלטה. `null` – לא סומן. */
  conditionType: ConditionType | null;
  /** משך בשניות. `null` – לא ידוע. */
  durationSeconds: number | null;
}

export type SyncPreviewCategory =
  | 'new'
  | 'linked'
  | 'duplicate'
  | 'unmatched_participant'
  | 'ambiguous'
  | 'metadata_conflict';

/** הסיבה לסיווג פריט בתצוגה המקדימה. קודים בלבד; ההודעות בעברית ב-`labels.ts`. */
export type SyncPreviewReason =
  | 'exact_match'
  | 'condition_has_other_recordings'
  | 'already_linked'
  | 'repeated_in_listing'
  | 'matches_existing_recording'
  | 'participant_label_missing'
  | 'participant_not_found'
  | 'code_differs_by_case'
  | 'code_differs_by_leading_zeros'
  | 'twin_suffix_missing'
  | 'recording_date_missing'
  | 'no_session_on_date'
  | 'several_sessions_on_date'
  | 'condition_not_tagged'
  | 'condition_not_in_session'
  | 'participant_differs'
  | 'date_differs'
  | 'condition_differs'
  | 'duration_differs';

/** היעד שאליו תשויך הקלטה חדשה, לאחר אישור. */
export interface SyncMatch {
  childId: string;
  participantCode: string;
  sessionId: string;
  conditionId: string;
}

export interface SyncPreviewItem {
  /** מפתח יציב לפריט: מזהה ההקלטה בענן ומיקומה ברשימה. */
  key: string;
  candidate: PupilCloudRecordingCandidate;
  category: SyncPreviewCategory;
  reasons: SyncPreviewReason[];
  /** רק לפריט חדש: היעד המוצע. */
  match: SyncMatch | null;
  /** הפניה קיימת במחקר שהפריט נוגע בה (מקושרת, כפולה או סותרת). */
  existingRecordingId: string | null;
  /** בפריט עמום: קודי הנבדקים שעשויים להתאים. אף אחד מהם אינו נבחר אוטומטית. */
  possibleCodes: string[];
}

/** החלטת החוקר/ת על פריט. ללא החלטה – הפריט ממתין ואינו נשמר. */
export type SyncDecision = 'approved' | 'rejected';
