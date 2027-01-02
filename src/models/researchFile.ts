import type { ResearchAcquisition } from './acquisition';
import type { BookPackage } from './bookPackage';
import type { EnrichmentCollectionRecords } from './enrichmentCollection';
import type { PupilMapperVariant } from './gaze';

/**
 * עותקים של חומרי מחקר השמורים במאגר הקבצים הפרטי של המחקר (שלב 18C, מיגרציה 0015).
 *
 * המרשם אינו חלק ממערך הנתונים של המחקר ואינו נכלל בגיבוי: הוא נקרא דרך
 * `ResearchFileGateway`. נשמרים בו סוג, גיבוב, גודל, מקור ומצב בלבד. שם הקובץ המקורי,
 * שם התיקייה וקוד הנבדק/ת אינם נשמרים, והנתיב במאגר נקבע במסד ואינו מתאר את התוכן.
 */

/** קטגוריה עם מתג אחסון נפרד. הקלטות וידאו אינן נתמכות בשלב זה. */
export type ResearchFileCategory = 'stimuli' | 'enrichments' | 'eye_tracking';

export type ResearchFileKind =
  | 'stimulus_image'
  | 'mapped_fixations'
  | 'aoi_fixations'
  | 'aoi_metrics'
  | 'sections'
  | 'mapped_gaze'
  | 'export_reference_image'
  | 'raw_fixations'
  | 'raw_gaze'
  | 'raw_events'
  | 'raw_blinks'
  | 'raw_saccades'
  | 'scene_timestamps';

export type ResearchFileMimeType = 'image/png' | 'image/jpeg' | 'text/csv';

export type ResearchFileSource =
  | 'stimulus_set'
  | 'single_image'
  | 'pupil_enrichment_export'
  | 'pupil_recording_export';

/**
 * `reserved` – נרשם וטרם אושר שהקובץ הגיע; `stored` – המסד מצא את הקובץ בגודל הנכון;
 * `failed` – ההעלאה בוטלה (סופי); `missing` – הקובץ אינו עוד במאגר.
 */
export type ResearchFileUploadStatus = 'reserved' | 'stored' | 'failed' | 'missing';

/** `unverified` – נבדקו הכותרות והמזהים בלבד; `invalid` – התוכן שהורד אינו תואם את הגיבוב. */
export type ResearchFileValidation = 'valid' | 'unverified' | 'invalid';

/** `not_processed` – נשמר לשלב עתידי ואינו בשימוש בחישוב. */
export type ResearchFileProcessing = 'processed' | 'not_processed' | 'failed';

export interface ResearchFile {
  id: string;
  kind: ResearchFileKind;
  sha256: string;
  byteSize: number;
  mimeType: ResearchFileMimeType;
  source: ResearchFileSource;
  /** 1 לקובץ ראשון; גבוה באחד מהקובץ שהוחלף. */
  versionNumber: number;
  replacesFileId: string | null;
  /** תמונת הייחוס של קובץ מספריית הספרים. */
  referenceImageId: string | null;
  mapperVariant: PupilMapperVariant | null;
  rowCount: number | null;
  widthPx: number | null;
  heightPx: number | null;
  /** ההקלטות שנתוניהן בקובץ. */
  recordingIds: string[];
  uploadStatus: ResearchFileUploadStatus;
  validation: ResearchFileValidation;
  processing: ResearchFileProcessing;
  /** קוד החוקר/ת. `null` – לא הוגדר, או שאינו מוצג לתפקיד זה. */
  uploadedBy: string | null;
  reservedAt: string;
  storedAt: string | null;
  archivedAt: string | null;
  /** גרסת הרשומה, לנעילה אופטימית. */
  version: number;
}

/** ייצוא העשרה שמור: גיבובי הקבצים שמרכיבים אותו. הקבצים נמצאים לפי הגיבוב. */
export interface ResearchEnrichment {
  id: string;
  /** מזהה התיקייה, כמו `groupSha256` בריצות הניתוח. */
  groupSha256: string;
  /** הגיבובים שמהם חושב מזהה התיקייה. */
  memberSha256s: string[];
  /** הגיבובים של הקבצים שנשמרו. */
  fileSha256s: string[];
  mapperVariant: PupilMapperVariant | null;
  versionNumber: number;
  replacesEnrichmentId: string | null;
  storedBy: string | null;
  storedAt: string;
  archivedAt: string | null;
  version: number;
}

export interface ResearchFileSnapshot {
  /** מתגי האחסון של המחקר. כבויים כברירת מחדל ומשתנים ב-SQL Editor בלבד. */
  enabled: Record<ResearchFileCategory, boolean>;
  files: ResearchFile[];
  enrichments: ResearchEnrichment[];
  /**
   * יומן המשיכות מ-Pupil Cloud. `null` – מיגרציה 0016 לא הורצה, ולכן גם הסוגים שהיא
   * מוסיפה (אירועים, מצמוצים, סקאדות וזמני המצלמה) אינם מוצעים לשמירה.
   */
  acquisitions: ResearchAcquisition[] | null;
  /** חבילות הספרים. `null` – מיגרציה 0019 לא הורצה: התמונות נשמרות, בלי תיעוד החבילה ובלי ה-ZIP. */
  packages: BookPackage[] | null;
  /** אצוות האיסוף ואישורי תמונות הייחוס. `null` – מיגרציה 0022 לא הורצה. */
  collection: EnrichmentCollectionRecords | null;
}

/** רישום של קובץ לפני ההעלאה. המיקום, הגרסה והמצב נקבעים במסד. */
export interface NewResearchFile {
  kind: ResearchFileKind;
  sha256: string;
  byteSize: number;
  mimeType: ResearchFileMimeType;
  source: ResearchFileSource;
  replacesFileId: string | null;
  referenceImageId: string | null;
  mapperVariant: PupilMapperVariant | null;
  rowCount: number | null;
  widthPx: number | null;
  heightPx: number | null;
  recordingIds: readonly string[];
  validation: Exclude<ResearchFileValidation, 'invalid'>;
  processing: ResearchFileProcessing;
}

export interface NewResearchEnrichment {
  groupSha256: string;
  memberSha256s: readonly string[];
  fileSha256s: readonly string[];
  mapperVariant: PupilMapperVariant | null;
  replacesEnrichmentId: string | null;
}

/** מה שאפשר לשנות ברשומת קובץ קיימת. */
export interface ResearchFilePatch {
  uploadStatus?: ResearchFileUploadStatus;
  validation?: ResearchFileValidation;
  processing?: ResearchFileProcessing;
  archived?: boolean;
  /** השלמה של העלאה: החבר/ה המחובר/ת נרשם/ת כמעלה. */
  takeOver?: boolean;
}

/** סיבת הכישלון של פעולה במאגר הקבצים. ההודעה מוצגת לפי הקוד בלבד. */
export type ResearchFileFailure =
  | 'not_ready'
  | 'disabled'
  | 'forbidden'
  | 'duplicate'
  | 'conflict'
  | 'invalid'
  | 'too_large'
  | 'type_refused'
  | 'already_uploaded'
  | 'object_missing'
  | 'size_mismatch'
  | 'hash_mismatch'
  | 'read_failed'
  | 'incomplete'
  | 'quota'
  | 'rate_limited'
  | 'network'
  | 'session_expired'
  | 'cancelled'
  | 'failed';
