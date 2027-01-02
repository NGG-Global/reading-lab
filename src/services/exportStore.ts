import type { ResearchEnrichment, ResearchFileSnapshot } from '../models';
import { toResearchFileFailure, type ResearchFileGateway } from '../repositories';
import type { StoreResult } from './enrichmentCollector';
import type { ReviewedExport } from './enrichmentImport';
import { newEnrichmentRecord, storageRequest, storedEnrichmentOf } from './pupilStorage';
import { storeResearchFile } from './researchFileStore';

interface ExportStoreDeps {
  gateway: ResearchFileGateway;
  current: () => ResearchFileSnapshot | null;
  refresh: () => Promise<void>;
}

/**
 * שומר ייצוא שנבדק: קודם כל קובץ, ורק אחרי שכולם אושרו – הרישום של הייצוא. שמירה שנקטעה
 * משאירה קבצים בלי ייצוא רשום; בניסיון הבא הם מזוהים לפי הגיבוב ואינם מועלים שוב.
 */
export async function storeReviewedExport(
  { gateway, current, refresh }: ExportStoreDeps,
  review: ReviewedExport,
  replaces: ResearchEnrichment | null,
  signal?: AbortSignal,
): Promise<StoreResult> {
  const result: StoreResult = { stored: 0, alreadyStored: 0, failed: 0, failure: null };
  const files = review.files.filter((entry) => entry.match.blocker === null);
  for (const { file, match } of files) {
    const snapshot = current();
    if (snapshot === null) return { ...result, failure: 'not_ready' };
    if (signal?.aborted === true) return { ...result, failure: 'cancelled' };
    const request = storageRequest(file, match.recordingIds, { snapshot, replaces });
    const outcome = await storeResearchFile(gateway, snapshot, request, signal === undefined ? {} : { signal });
    if (!outcome.ok) {
      await refresh();
      return { ...result, failed: 1, failure: outcome.reason };
    }
    if (outcome.status === 'stored') result.stored += 1;
    else result.alreadyStored += 1;
  }
  await refresh();
  const shas = [...new Set(files.map((entry) => entry.file.sha256))];
  const existing = storedEnrichmentOf(current(), review.group.id);
  const added = existing === null ? [] : shas.filter((sha256) => !existing.fileSha256s.includes(sha256));
  try {
    if (existing === null) await gateway.createEnrichment(newEnrichmentRecord(review.group, shas, replaces));
    else if (added.length > 0) await gateway.updateEnrichment(existing, { fileSha256s: [...existing.fileSha256s, ...added] });
  } catch (error) {
    result.failure = toResearchFileFailure(error);
  }
  await refresh();
  return result;
}
