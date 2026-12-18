import type { IsoDate } from './common';
import type { ConditionType } from './protocol';

/**
 * מצב החיבור ל-Pupil Cloud כפי שהוא מוצג.
 *
 * `not_configured` – השירות המאובטח בצד השרת (Supabase Edge Function) טרם הוגדר;
 * `simulated` – מצב הדגמה: נתונים סינתטיים, ללא כל פנייה לרשת;
 * `connected` – בדיקת חיבור אמיתית של השירות בצד השרת הצליחה (מימוש עתידי בלבד);
 * `unavailable` – השירות לא ענה; `unauthorized` – השירות דחה את הבקשה.
 */
export type PupilCloudConnection =
  | 'not_configured'
  | 'simulated'
  | 'connected'
  | 'unavailable'
  | 'unauthorized';

/** מצב ההגדרה של סביבת העבודה ב-Pupil Cloud, כפי שהשירות בצד השרת מדווח. */
export type PupilCloudWorkspaceState = 'configured' | 'not_configured' | 'simulated' | 'unknown';

export interface PupilCloudStatus {
  connection: PupilCloudConnection;
  workspace: PupilCloudWorkspaceState;
  /** מועד הסנכרון האחרון שהושלם (ISO, כולל שעה). `null` – לא בוצע. */
  lastSyncedAt: string | null;
  /** מועד בדיקת החיבור האחרונה. `null` – לא נבדק. */
  checkedAt: string | null;
}

/** סיבת כישלון של פעולה מול Pupil Cloud. ההודעות אינן מצטטות את השרת. */
export type PupilCloudFailure = 'not_configured' | 'unavailable' | 'unauthorized' | 'failed';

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
