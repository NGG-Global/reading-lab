import type { PupilServiceReason } from './pupilCloud';

/** יכולת שנבדקת באבחון הנתונים של הקלטה אחת (שלב 18A). */
export type DiagnosticCapability =
  | 'recording_processing'
  | 'file_manifest'
  | 'raw_fixations'
  | 'raw_gaze'
  | 'scene_video'
  | 'timeseries_export'
  | 'recording_events'
  | 'aoi_labels'
  | 'aoi_statistics'
  | 'aoi_geometry'
  | 'enrichment_list'
  | 'enrichment_export'
  | 'mapped_fixations'
  | 'aoi_fixations'
  | 'section_timestamps';

/**
 * `available` – התשובה הראתה שהנתון קיים; `unavailable` – התשובה הראתה שאינו קיים;
 * `unsupported` – אין דרך קריאה מתועדת; `not_verified` – לא נשאל, או שהתשובה אינה
 * מכריעה; `manual_export` – יש לייצא ידנית מ-Pupil Cloud.
 */
export type DiagnosticStatus = 'available' | 'unavailable' | 'unsupported' | 'not_verified' | 'manual_export';

/** על מה נשענת הבדיקה: המפרט הרשמי, קוד לדוגמה של Pupil Labs, או התיעוד בלבד. */
export type DiagnosticEvidence = 'specification' | 'official_example' | 'documentation';

export type DiagnosticNote =
  | 'listed_in_manifest'
  | 'not_in_manifest'
  | 'manifest_unavailable'
  | 'archive_not_opened'
  | 'read_from_export'
  | 'export_not_mapped'
  | 'normalized_coordinates'
  | 'columns_not_recognized'
  | 'no_rows_for_recording'
  | 'none_defined'
  | 'not_processed'
  | 'processing_unknown'
  | 'enrichment_id_needed'
  | 'examples_not_requested'
  | 'no_documented_method'
  | 'address_not_found'
  | 'access_denied'
  | 'redirected'
  | 'too_large'
  | 'unexpected_answer'
  | 'timeout'
  | 'rate_limited'
  | 'service_error'
  | 'not_attempted';

export type DiagnosticFileCategory =
  | 'fixations'
  | 'gaze'
  | 'scene_video'
  | 'eye_video'
  | 'eye_state'
  | 'blinks'
  | 'worn'
  | 'motion'
  | 'events'
  | 'calibration'
  | 'metadata'
  | 'other';

export interface DiagnosticItem {
  capability: DiagnosticCapability;
  status: DiagnosticStatus;
  evidence: DiagnosticEvidence;
  note: DiagnosticNote | null;
  /** קבצים, אירועים, תוויות, שורות או העשרות, לפי היכולת. `null` – לא ידוע. */
  count: number | null;
}

/** קובץ CSV מוכר בייצוא ההעשרה: שמות עמודות מתועדים וספירות בלבד, ללא ערכים. */
export interface DiagnosticExportFile {
  kind: 'fixations' | 'aoi_fixations' | 'aoi_metrics' | 'sections';
  status: 'read' | 'too_large' | 'unreadable';
  columns: string[];
  otherColumnCount: number;
  timeUnits: ('ns' | 'ms')[];
  /** שני הראשונים ממופים; `scene_camera_px` – קואורדינטות גולמיות של מצלמת הסצנה. */
  coordinates: 'reference_image_px' | 'surface_normalized' | 'scene_camera_px' | null;
  /** שורות של ההקלטה שנבחרה. `null` – לא נספרו. */
  recordingRows: number | null;
  /** מתוכן, קיבועים שמופו ויש להם שתי קואורדינטות. */
  mappedRows: number | null;
}

export interface PupilDiagnosticsRequest {
  /** מזהה ההקלטה ב-Pupil Cloud (UUID). */
  recordingId: string;
  /** מזהה העשרה (UUID), או `null`. */
  enrichmentId: string | null;
  /** לבדוק גם כתובות שמופיעות בדוגמאות הרשמיות של Pupil Labs ואינן במפרט. */
  includeExampleEndpoints: boolean;
}

/** דוח האבחון. מוחזק בזיכרון המסך בלבד ואינו נשמר. */
export interface PupilDiagnostics {
  complete: boolean;
  stopReason: PupilServiceReason | null;
  items: DiagnosticItem[];
  fileCategories: { category: DiagnosticFileCategory; count: number }[];
  exportFiles: DiagnosticExportFile[];
  hasReferenceImage: boolean | null;
  /** `null` – הרשימה לא נקראה. */
  enrichmentIds: string[] | null;
  /** מספר הבקשות שנשלחו ל-Pupil Cloud. */
  requestCount: number;
  retryAfterSeconds: number | null;
  checkedAt: string;
}
