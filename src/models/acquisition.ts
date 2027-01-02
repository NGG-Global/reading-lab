import type {
  DiscoveredAvailability,
  DiscoveredProcessing,
  PupilServiceReason,
} from './pupilCloud';
import type { DiagnosticFileCategory } from './pupilDiagnostics';

/*
 * משיכת נתוני מחקר מ-Pupil Cloud דרך השירות בצד השרת (שלב 18D). הדפדפן מקבל קודים,
 * ספירות וגדלים, או ארכיון שנשאר בזיכרון עד שנבחרו ממנו הקבצים לשמירה.
 */

/** מה המקור יודע לומר על קבוצת קבצים מקוריים. `bytes: null` – הגודל לא דווח. */
export interface CloudFileCategory {
  category: DiagnosticFileCategory;
  count: number;
  bytes: number | null;
}

/** למה הקלטה לא נבדקה. אין בכך ללמד שאין לה נתונים. */
export type CloudAssetIssue =
  | 'recording_not_in_project'
  | 'recording_not_found'
  | 'access_denied'
  | 'fetch_timeout'
  | 'fetch_failed'
  | 'rate_limited'
  | 'not_attempted';

/** תוצאת בדיקה של הקלטה אחת: מה ש-Pupil Cloud דיווח, ולא מה שנמשך. */
export interface CloudRecordingAssets {
  recordingId: string;
  issue: CloudAssetIssue | null;
  processing: DiscoveredProcessing | null;
  availability: DiscoveredAvailability | null;
  /** `null` – רשימת הקבצים לא נקראה. */
  files: CloudFileCategory[] | null;
  /** `null` – האירועים לא נקראו. */
  eventCount: number | null;
}

export interface CloudAssetReport {
  complete: boolean;
  stopReason: PupilServiceReason | null;
  recordings: CloudRecordingAssets[];
  /** הגישה הניסיונית להעשרות מופעלת בשרת. */
  enrichmentAccess: boolean;
  retryAfterSeconds: number | null;
  checkedAt: string;
}

/**
 * העשרה שהופיעה ברשימה. הכתובת והשדות אינם במפרט ה-API: `null` פירושו שלא דווח, ולא
 * שאין. השם מוצג על המסך בלבד ואינו נשמר.
 */
export interface CloudEnrichment {
  enrichmentId: string;
  name: string | null;
  reportedType: string | null;
  reportedStatus: string | null;
  /** `null` – השדה לא דווח, או שהפונקציה המותקנת קודמת לשלב 22A. */
  reportedCreatedAt: string | null;
  reportedUpdatedAt: string | null;
}

export interface CloudEnrichmentList {
  enrichments: CloudEnrichment[];
  /** כל ההעשרות בפרויקט, גם מעבר לאלה שהוחזרו. */
  total: number;
  checkedAt: string;
}

/** מה יש במפרט ומה רק בקוד דוגמה רשמי. נשמר ביומן המשיכות. */
export type AcquisitionEvidence = 'specification' | 'official_example';

/** `failed` – דבר לא נשמר; `nothing_new` – כל מה שנמצא כבר היה שמור. */
export type AcquisitionOutcome = 'stored' | 'partial' | 'nothing_new' | 'failed' | 'cancelled';

/** משיכה אחת מ-Pupil Cloud ביומן המחקר (מיגרציה 0016). קודים, גיבוב וספירות בלבד. */
export interface ResearchAcquisition {
  id: string;
  source: 'recording_data' | 'enrichment_export';
  evidence: AcquisitionEvidence;
  /** ההקלטה במחקר, במשיכה של נתוני הקלטה. */
  recordingId: string | null;
  /** מזהה ההעשרה ב-Pupil Cloud, במשיכה של ייצוא העשרה. */
  enrichmentId: string | null;
  archiveSha256: string | null;
  archiveBytes: number | null;
  foundCount: number;
  storedCount: number;
  alreadyStoredCount: number;
  failedCount: number;
  outcome: AcquisitionOutcome;
  reasonCode: string | null;
  acquiredBy: string | null;
  acquiredAt: string;
}

export type NewResearchAcquisition = Omit<ResearchAcquisition, 'id' | 'acquiredBy' | 'acquiredAt'>;
