import { createContext, useContext } from 'react';
import type { CloudEnrichmentList, EnrichmentBatchItem, EnrichmentRevisionDecision, ResearchFileFailure } from '../models';
import type { CollectionEnd, CollectionProgress } from '../services/enrichmentCollector';
import type { CheckFailure } from './dataAcquisitionContext';

export type CollectionActionResult = { ok: true } | { ok: false; reason: ResearchFileFailure };

export interface EnrichmentCollectionValue {
  /** השירות קיים בסביבה והתפקיד מתיר עריכה. */
  isOffered: boolean;
  /** רשימת הפרויקט כפי שנקראה בביקור. השמות נשארים כאן, בזיכרון, ואינם נשמרים. */
  list: CloudEnrichmentList | null;
  isListing: boolean;
  listFailure: CheckFailure | null;
  refreshList: () => Promise<void>;
  /** האצווה שהדפדפן הזה מעבד כעת. */
  runningBatchId: string | null;
  isCancelling: boolean;
  progress: ReadonlyMap<string, CollectionProgress>;
  /** ההורדות ממתינות עד מועד זה (מילישניות), לבקשת Pupil Cloud או אחרי תקלה. */
  holdUntil: number | null;
  /** איך הסתיימה ההרצה האחרונה בביקור. */
  end: (CollectionEnd & { batchId: string }) | null;
  /** פותח אצווה חדשה ומתחיל לעבד אותה. */
  collect: (enrichmentIds: readonly string[]) => Promise<CollectionActionResult>;
  resume: (batchId: string) => void;
  /** עוצר את העיבוד. הפריטים נשארים בתור, ואפשר להמשיך אחר כך או ממחשב אחר. */
  pause: () => void;
  /** מבטל את מה שלא הסתיים. מה שיובא נשאר שמור. */
  cancel: (batchId: string) => Promise<CollectionActionResult>;
  /** מחזיר פריטים לתור, עם החלטה על גרסה כשנדרשה, וממשיך את האצווה. */
  requeue: (items: readonly EnrichmentBatchItem[], decision?: EnrichmentRevisionDecision) => Promise<CollectionActionResult>;
  /** תוכן שהוחלט לא לייבא. הגרסה השמורה נשארת. */
  dismiss: (item: EnrichmentBatchItem) => Promise<CollectionActionResult>;
}

export const EnrichmentCollectionContext = createContext<EnrichmentCollectionValue | null>(null);

export function useEnrichmentCollection(): EnrichmentCollectionValue {
  const value = useContext(EnrichmentCollectionContext);
  if (value === null) throw new Error('useEnrichmentCollection must be used inside ResearchApp.');
  return value;
}
