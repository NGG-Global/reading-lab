import type {
  CloudAssetReport,
  CloudEnrichmentList,
  DiscoveryProgress,
  PupilCloudFailure,
  PupilCloudFeatures,
  PupilCloudStatus,
  PupilDiagnostics,
  PupilDiagnosticsRequest,
  PupilServiceReason,
  RecordingDiscovery,
  RecordingSyncRequest,
  RecordingSyncResult,
} from '../models';

/** אפשרויות הגילוי: דיווח התקדמות, וביטול כאשר המסך נסגר או ההתחברות הסתיימה. */
export interface DiscoveryOptions {
  onProgress?: (progress: DiscoveryProgress) => void;
  signal?: AbortSignal;
}

/** אפשרויות של הורדת ארכיון: התקדמות וביטול. */
export interface ArchiveOptions {
  /** `total` – הגודל שהשרת מסר, או `null` אם אינו ידוע מראש. */
  onProgress?: (progress: { received: number; total: number | null }) => void;
  signal?: AbortSignal;
}

/**
 * הגישה ל-Pupil Cloud.
 *
 * הדפדפן אינו פונה ל-Pupil Cloud ישירות ואינו מחזיק אסימון גישה. מצב מסד הנתונים
 * משתמש ב-`EdgeFunctionPupilCloudGateway`, שפונה אך ורק לפונקציית Supabase Edge
 * Function בפרויקט של המחקר; האסימון, סביבת העבודה ופרויקט המחקר מוגדרים בצד השרת
 * בלבד. מצב ההדגמה משתמש במימוש מדומה עם נתונים סינתטיים בלבד
 * (`MockPupilCloudGateway`). `NotConfiguredPupilCloudGateway` אינו שולח בקשות כלל.
 *
 * השער מחזיר מטא־נתונים בלבד: מזהה הקלטה, קוד נבדק/ת משם ה-Wearer, מועד, משך
 * ומצב. בשער החי הסנכרון נשמר בצד השרת (`synchronize`), שקורא מחדש את הפרטים
 * ב-Pupil Cloud; בהדגמה הוא נשמר במאגר המקומי. בשני המקרים – רק לאחר אישור מפורש.
 */
export interface PupilCloudGateway {
  /** `demo` – נתונים סינתטיים בזיכרון; `live` – השירות בצד השרת. */
  readonly mode: 'demo' | 'live';
  /** הפעולות שהשער תומך בהן. */
  readonly features: PupilCloudFeatures;
  /** המצב הידוע האחרון, ללא בדיקה חדשה. */
  getStatus(): Promise<PupilCloudStatus>;
  /**
   * בדיקת חיבור. במצב הדגמה הבדיקה מדומה ואינה מדווחת "מחובר"; בשער החי "מחובר"
   * מוצג רק כאשר השירות בצד השרת אימת גם את פרויקט המחקר.
   */
  checkConnection(): Promise<PupilCloudStatus>;
  /**
   * גילוי ההקלטות בפרויקט המחקר, בקבוצות. גילוי שנעצר באמצע מוחזר כחלקי ומסומן
   * ככזה; כישלון לפני שנבדקה הקלטה כלשהי נדחה ב-`PupilCloudError`.
   */
  discoverRecordings(options?: DiscoveryOptions): Promise<RecordingDiscovery>;
  /**
   * בקשת סנכרון אחת לשירות בצד השרת (רק כאשר `features.serverSync`). תשובה שאינה
   * תוצאה – הרשאה, הגדרות, תקלה – נדחית ב-`PupilCloudError`.
   */
  synchronize(request: RecordingSyncRequest): Promise<RecordingSyncResult>;
  /**
   * אבחון הנתונים של הקלטה אחת (שלב 18A): אילו נתונים Pupil Cloud מציע לה בפועל.
   * קודים, ספירות ושמות עמודות מתועדים בלבד. אינו שומר דבר.
   */
  diagnoseRecording(request: PupilDiagnosticsRequest): Promise<PupilDiagnostics>;
  /**
   * אילו נתונים Pupil Cloud מדווח עבור הקלטות נבחרות, עד `MAX_ASSET_RECORDINGS` בבקשה.
   * קודים, ספירות וגדלים בלבד. אינו מוריד ואינו שומר דבר.
   */
  checkRecordingAssets(recordingIds: readonly string[], options?: { signal?: AbortSignal }): Promise<CloudAssetReport>;
  /**
   * הארכיון "Timeseries Data" של הקלטה אחת, בלי וידאו הסצנה, לזיכרון הדפדפן. דבר אינו
   * נשמר כאן. נדחה ב-`PupilCloudError`; ביטול – ב-`AbortError`.
   */
  downloadRecordingData(recordingId: string, options?: ArchiveOptions): Promise<Uint8Array>;
  /** ניסיוני, כבוי כברירת מחדל בשרת: רשימת ההעשרות של פרויקט המחקר. */
  listEnrichments(options?: { signal?: AbortSignal }): Promise<CloudEnrichmentList>;
  /** ניסיוני, כבוי כברירת מחדל בשרת: ייצוא של העשרה אחת, לזיכרון הדפדפן. */
  downloadEnrichment(enrichmentId: string, options?: ArchiveOptions): Promise<Uint8Array>;
  /** מתעד סנכרון שהושלם בהפעלה זו (מועד הסנכרון האחרון). אינו שולח דבר. */
  recordSynchronization(): Promise<void>;
}

/** פעולה מול Pupil Cloud שנכשלה. ההודעה טכנית ואינה מוצגת. */
export class PupilCloudError extends Error {
  readonly reason: PupilCloudFailure;
  /** קוד הסיבה מהשירות בצד השרת, אם התקבל. */
  readonly detail: PupilServiceReason | null;
  readonly retryAfterSeconds: number | null;

  constructor(
    reason: PupilCloudFailure,
    detail: PupilServiceReason | null = null,
    retryAfterSeconds: number | null = null,
  ) {
    super(reason);
    this.name = 'PupilCloudError';
    this.reason = reason;
    this.detail = detail;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

/** מספר ההקלטות המרבי בבדיקת נתונים אחת, כמו בשרת (`recordingAssets.ts`). */
export const MAX_ASSET_RECORDINGS = 5;

/** ממיר כל שגיאה לסיבה שאפשר להציג. */
export function toPupilCloudFailure(error: unknown): PupilCloudFailure {
  if (error instanceof PupilCloudError) return error.reason;
  if (error instanceof TypeError) return 'unavailable';
  return 'failed';
}

/** קוד הסיבה מהשירות, אם השגיאה נושאת כזה. */
export function toPupilServiceReason(error: unknown): PupilServiceReason | null {
  return error instanceof PupilCloudError ? error.detail : null;
}

/** מצב התחלתי: אין בדיקה, אין סנכרון. */
export const EMPTY_PUPIL_CLOUD_STATUS: PupilCloudStatus = {
  connection: 'not_checked',
  reason: null,
  checks: null,
  projectRecordingCount: null,
  retryAfterSeconds: null,
  lastSyncedAt: null,
  checkedAt: null,
};

/**
 * שער שאינו מוגדר כלל: אינו שולח בקשות לרשת, אינו מדווח על חיבור, וכל פעולה
 * נדחית כ-`not_configured`. משמש בבדיקות כברירת מחדל של מצב מסד הנתונים.
 */
export class NotConfiguredPupilCloudGateway implements PupilCloudGateway {
  readonly mode = 'live';
  readonly features: PupilCloudFeatures = {
    connectionTest: false,
    discovery: false,
    serverSync: false,
    diagnostics: false,
    acquisition: false,
  };

  getStatus(): Promise<PupilCloudStatus> {
    return Promise.resolve({ ...EMPTY_PUPIL_CLOUD_STATUS, connection: 'not_configured' });
  }

  checkConnection(): Promise<PupilCloudStatus> {
    return this.getStatus();
  }

  discoverRecordings(_options?: DiscoveryOptions): Promise<RecordingDiscovery> {
    return Promise.reject(new PupilCloudError('not_configured'));
  }

  synchronize(_request: RecordingSyncRequest): Promise<RecordingSyncResult> {
    return Promise.reject(new PupilCloudError('not_configured'));
  }

  diagnoseRecording(_request: PupilDiagnosticsRequest): Promise<PupilDiagnostics> {
    return Promise.reject(new PupilCloudError('not_configured'));
  }

  checkRecordingAssets(_recordingIds: readonly string[]): Promise<CloudAssetReport> {
    return Promise.reject(new PupilCloudError('not_configured'));
  }

  downloadRecordingData(_recordingId: string): Promise<Uint8Array> {
    return Promise.reject(new PupilCloudError('not_configured'));
  }

  listEnrichments(): Promise<CloudEnrichmentList> {
    return Promise.reject(new PupilCloudError('not_configured'));
  }

  downloadEnrichment(_enrichmentId: string): Promise<Uint8Array> {
    return Promise.reject(new PupilCloudError('not_configured'));
  }

  recordSynchronization(): Promise<void> {
    return Promise.reject(new PupilCloudError('not_configured'));
  }
}
