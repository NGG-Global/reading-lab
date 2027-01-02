import type { IsoDate } from './common';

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

/**
 * מה שהשער מאפשר: בדיקת חיבור, גילוי הקלטות, וסנכרון שמתבצע בצד השרת
 * (`serverSync`). בהדגמה הסנכרון נשמר במאגר המקומי, ולכן `serverSync` כבוי.
 */
export interface PupilCloudFeatures {
  connectionTest: boolean;
  discovery: boolean;
  serverSync: boolean;
  /** אבחון הנתונים של הקלטה אחת (שלב 18A). */
  diagnostics: boolean;
  /** בדיקת הנתונים הזמינים ומשיכתם (שלב 18D). */
  acquisition: boolean;
}

/** סיבת כישלון של פעולה מול Pupil Cloud. ההודעות אינן מצטטות את השרת. */
export type PupilCloudFailure =
  | 'not_configured'
  | 'not_enabled'
  | 'unavailable'
  | 'unauthorized'
  | 'project_not_verified'
  | 'refused'
  | 'conflict'
  | 'failed';

/**
 * קודי הסיבה שהשירותים בצד השרת מחזירים בגילוי ובסנכרון, ושני קודים של הדפדפן
 * (`function_not_deployed`, `service_unreachable`). קודים בלבד; ההודעות ב-`labels.ts`.
 */
export type PupilServiceReason =
  | PupilConnectionReason
  | 'not_writer'
  | 'membership_unverifiable'
  | 'project_too_large'
  | 'synthetic_study'
  | 'study_not_authorized'
  | 'recording_refused'
  | 'recording_not_in_project'
  | 'recording_unavailable'
  | 'metadata_unavailable'
  | 'migration_missing'
  | 'study_data_unavailable'
  | 'concurrent_change'
  | 'save_rejected'
  | 'save_outcome_unknown'
  | 'listing_changed'
  | 'recording_not_in_study'
  | 'recording_trashed'
  | 'recording_not_uploaded'
  | 'recording_processing'
  | 'recording_processing_failed'
  | 'storage_disabled'
  | 'storage_not_ready'
  | 'experimental_disabled'
  | 'enrichment_not_in_project'
  | 'export_not_ready'
  | 'address_not_found'
  | 'access_denied'
  | 'redirected'
  | 'file_too_large'
  | 'unexpected_answer'
  /** קוד של הדפדפן: הארכיון לא הגיע בשלמותו. */
  | 'transfer_interrupted';

/** מצב העיבוד של הקלטה ב-Pupil Cloud, כפי שדווח. `unknown` – לא דווח. */
export type DiscoveredProcessing = 'processed' | 'processing' | 'error' | 'unknown';

/** זמינות ההקלטה ב-Pupil Cloud: זמינה, העלאה שלא הושלמה, או בסל המחזור. */
export type DiscoveredAvailability = 'available' | 'upload_incomplete' | 'trashed';

/** ממצא על הקלטה שנמצאה. קודים בלבד; אין בהם ערכים מ-Pupil Cloud. */
export type DiscoveryIssue =
  | 'recording_not_in_project'
  | 'recording_not_found'
  | 'access_denied'
  | 'scope_mismatch'
  | 'fetch_timeout'
  | 'fetch_failed'
  | 'wearer_missing'
  | 'wearer_unavailable'
  | 'wearer_name_invalid'
  | 'recorded_at_missing'
  | 'duration_missing';

/**
 * הקלטה שנמצאה בפרויקט המחקר ב-Pupil Cloud: מטא־נתונים בלבד, ללא קובץ, ללא נתוני
 * מבט וללא פרטי המרכיב/ה מלבד קוד הנבדק/ת. כל ההקלטות שייכות לפרויקט שאומת.
 */
export interface DiscoveredRecording {
  /** מזהה ההקלטה ב-Pupil Cloud (UUID). */
  cloudId: string;
  /** `retrieved` – הפרטים נקראו; `failed` – לא ניתן לקרוא; `not_attempted` – הגילוי נעצר. */
  retrieval: 'retrieved' | 'failed' | 'not_attempted';
  issues: DiscoveryIssue[];
  /**
   * קוד הנבדק/ת כפי שנרשם בשם ה-Wearer, תו לתו (אפסים מובילים, אותיות, סיומת
   * תאומים). `null` – השם חסר או שאינו קוד תקין; השם עצמו אינו מועבר.
   */
  participantCode: string | null;
  /** מזהה מקוצר ומוצפן של ה-Wearer, להבחנה בין שני Wearers עם אותו קוד. */
  wearerRef: string | null;
  /** מועד ההתחלה המקורי (RFC 3339), ללא שינוי. */
  recordedAt: string | null;
  /** התאריך המקומי בירושלים. */
  localDate: IsoDate | null;
  /** השעה המקומית בירושלים, hh:mm:ss. */
  localTime: string | null;
  durationSeconds: number | null;
  processing: DiscoveredProcessing | null;
  availability: DiscoveredAvailability | null;
}

/** למה הגילוי נעצר לפני שכל ההקלטות נבדקו. */
export type DiscoveryStopReason =
  | 'rate_limited'
  | 'time_limit'
  | 'listing_changed'
  | 'service_error';

/** תוצאת גילוי מלאה או חלקית. גילוי חלקי מסומן תמיד ואינו מוצג כשלם. */
export interface RecordingDiscovery {
  /** מספר ההקלטות שפרויקט המחקר מונה. */
  projectRecordingCount: number;
  /** ההקלטות שנבדקו, לפי סדר הפרויקט. */
  recordings: DiscoveredRecording[];
  /** כל ההקלטות בפרויקט נבדקו (בהצלחה או בכישלון). */
  complete: boolean;
  stopReason: DiscoveryStopReason | null;
  /** הסיבה שדווחה מהשרת כאשר הגילוי נעצר בשגיאה. */
  stopDetail: PupilServiceReason | null;
  retryAfterSeconds: number | null;
  /** מועד סיום הגילוי (ISO, כולל שעה). */
  discoveredAt: string;
}

/** התקדמות הגילוי: כמה הקלטות נבדקו מתוך כמה. */
export interface DiscoveryProgress {
  processed: number;
  /** `null` – טרם ידוע. */
  total: number | null;
}

/** יעד בבקשת סנכרון: רשומה חדשה באותה בקשה (`ref`) או רשומה קיימת במחקר (`id`). */
export type SyncTarget = { ref: string } | { id: string };

/**
 * בקשת סנכרון לשירות בצד השרת. הבקשה כוללת מזהים והחלטות בלבד: המטא־נתונים של
 * ההקלטות נקראים מחדש ב-Pupil Cloud בשרת, ואינם נשלחים מהדפדפן.
 */
export interface RecordingSyncRequest {
  /** נבדקים חדשים. הקוד חייב להיות זהה לשם ה-Wearer של ההקלטות שלהם. */
  participants: { ref: string; code: string; dyadCode: string }[];
  /** מפגשים חדשים, בתאריך המקומי של ההקלטות שלהם. */
  sessions: { ref: string; participant: SyncTarget; localDate: IsoDate }[];
  /** `manual` – שיוך שנבחר ידנית לנבדק/ת או למפגש קיימים. */
  recordings: { recordingId: string; session: SyncTarget; manual: boolean }[];
}

export type RecordingSyncOutcome =
  | 'created'
  | 'already_synced'
  | 'archived_reference'
  | 'refused'
  | 'not_saved';

export type RecordingSyncIssue =
  | DiscoveryIssue
  | 'not_attempted'
  | 'recording_trashed'
  | 'participant_mismatch'
  | 'date_mismatch'
  | 'participant_not_found'
  | 'participant_archived'
  | 'session_not_found'
  | 'session_ambiguous'
  | 'code_conflict';

export interface RecordingSyncItemResult {
  recordingId: string;
  outcome: RecordingSyncOutcome;
  issue: RecordingSyncIssue | null;
}

/** תשובת השרת לבקשת סנכרון אחת. */
export interface RecordingSyncResult {
  /**
   * `synchronized` – נשמר; `nothing_to_do` – הכול כבר סונכרן; `refused` – דבר לא
   * נשמר; `conflict` – שינוי מקביל במחקר, דבר לא נשמר ואפשר לחזור על הסנכרון.
   */
  state: 'synchronized' | 'nothing_to_do' | 'refused' | 'conflict';
  reason: PupilServiceReason | null;
  created: { participants: number; sessions: number; recordings: number };
  items: RecordingSyncItemResult[];
}
