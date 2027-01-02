/*
 * איסוף מרוכז של העשרות מ-Pupil Cloud (שלב 22A, מיגרציה 0022). הרשומות הן נקודות ביקורת:
 * מה התבקש, מה הסתיים ולמה משהו לא הסתיים. העבודה עצמה נעשית בדפדפן של חוקר/ת מחובר/ת,
 * ארכיון אחד בכל בקשה. נשמרים מזהים, גיבובים, ספירות וקודים; שם של העשרה אינו נשמר.
 */

export type EnrichmentItemStatus = 'queued' | 'running' | 'imported' | 'needs_review' | 'failed' | 'cancelled';

/**
 * `imported` – תוכן שלא היה שמור; `already_imported` – אותו תוכן בדיוק כבר שמור;
 * `revision` – תוכן שהשתנה, ונשמר כגרסה חדשה של ייצוא קודם.
 */
export type EnrichmentItemResult = 'imported' | 'already_imported' | 'revision';

/** ההחלטה על תוכן שהשתנה: גרסה חדשה של הייצוא השמור, או ייצוא נפרד. */
export type EnrichmentRevisionDecision = 'replace' | 'separate';

export interface EnrichmentBatch {
  id: string;
  /** ההעשרות שהיו בפרויקט כשהאצווה התחילה. `null` – לא היה ידוע. */
  discoveredCount: number | null;
  startedBy: string | null;
  startedAt: string;
  cancelledBy: string | null;
  cancelledAt: string | null;
  version: number;
}

export interface EnrichmentBatchItem {
  id: string;
  batchId: string;
  /** מזהה ההעשרה ב-Pupil Cloud. */
  pupilEnrichmentId: string;
  status: EnrichmentItemStatus;
  /** ניסיונות מאז שהפריט הוכנס לתור על ידי אדם. */
  attemptCount: number;
  nextAttemptAt: string | null;
  claimedBy: string | null;
  /** הפריט נתפס על ידי החבר/ה המחובר/ת (אולי בלשונית אחרת או לפני רענון). */
  isClaimedByMe: boolean;
  claimedUntil: string | null;
  archiveSha256: string | null;
  archiveBytes: number | null;
  groupSha256: string | null;
  /** הייצוא השמור (`ResearchEnrichment`). */
  enrichmentId: string | null;
  /** הייצוא השמור שהתוכן החדש עשוי להחליף. */
  candidateEnrichmentId: string | null;
  result: EnrichmentItemResult | null;
  reasonCode: string | null;
  recordingCount: number | null;
  unmatchedCount: number | null;
  parserVersion: string | null;
  decision: EnrichmentRevisionDecision | null;
  decidedBy: string | null;
  completedAt: string | null;
  updatedAt: string;
  version: number;
}

/** שיוך שאושר: תמונת הייחוס של ייצוא, לפי התוכן שלה, היא גרסה אחת של תמונה בספרייה. */
export interface EnrichmentReferenceApproval {
  id: string;
  exportImageSha256: string;
  widthPx: number;
  heightPx: number;
  revision: number;
  /** `null` – האישור הקודם בוטל. */
  referenceImageId: string | null;
  /** גיבוב התמונה בספרייה בזמן האישור. */
  libraryImageSha256: string | null;
  basis: 'content' | 'visual' | null;
  decidedBy: string | null;
  decidedAt: string;
}

export interface EnrichmentCollectionRecords {
  batches: EnrichmentBatch[];
  items: EnrichmentBatchItem[];
  approvals: EnrichmentReferenceApproval[];
}

export interface NewEnrichmentBatch {
  enrichmentIds: readonly string[];
  discoveredCount: number | null;
}

export type NewEnrichmentReferenceApproval = Pick<
  EnrichmentReferenceApproval,
  'exportImageSha256' | 'widthPx' | 'heightPx' | 'revision' | 'referenceImageId'
>;

/** שינוי של פריט. החבר/ה, הזמנים, מספר הניסיונות והתפיסה נקבעים במסד. */
export interface EnrichmentItemPatch {
  /** `cancelled` – רק לפריט שממתין להחלטה: התוכן החדש אינו מיובא. */
  status: EnrichmentItemStatus;
  retryAfterSeconds?: number;
  archiveSha256?: string;
  archiveBytes?: number;
  groupSha256?: string;
  enrichmentId?: string;
  candidateEnrichmentId?: string | null;
  result?: EnrichmentItemResult;
  reasonCode?: string;
  recordingCount?: number;
  unmatchedCount?: number;
  parserVersion?: string;
  decision?: EnrichmentRevisionDecision;
}
