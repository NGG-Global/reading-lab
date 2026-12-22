import type {
  AnalysisReviewHistoryEntry,
  AnalysisSectionReview,
  StudyDataset,
  WriteFailureReason,
  WriteOperation,
} from '../models';

/*
 * כללי השמירה של מקור המדידה, אימותי הקואורדינטות וההחלטות המקומיות (שלב 18B), כפי שמסד
 * הנתונים אוכף אותם (מיגרציה 0014). המאגר בזיכרון ומאגרי הבדיקות משתמשים בהם, כדי
 * שההתנהגות תהיה זהה בכל סביבה.
 */

export interface AnalysisRuleViolation {
  reason: Extract<WriteFailureReason, 'invalid' | 'forbidden' | 'duplicate'>;
  id: string;
}

function same(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function reviewViolation(next: StudyDataset, review: AnalysisSectionReview): boolean {
  const run = next.analysisRuns.find((entry) => entry.id === review.runId);
  if (run === undefined) return false;
  if ((run.measurementSource === 'local_aoi') !== (review.local !== null)) return true;
  if (review.local === null || review.decision !== 'approved') return false;
  const { aoi, verificationId } = review.local;
  const set = next.aoiSets.find((entry) => entry.id === aoi?.setId);
  const image = next.referenceImages.find((entry) => entry.id === review.referenceImageId);
  const verification = next.analysisCoordinateVerifications.find((entry) => entry.id === verificationId);
  return (
    aoi === null ||
    set === undefined ||
    image === undefined ||
    verification === undefined ||
    set.status !== 'approved' ||
    set.archivedOn !== null ||
    set.referenceImageId !== image.id ||
    set.versionNumber !== aoi.versionNumber ||
    set.geometrySha256 !== aoi.geometrySha256 ||
    set.imageSha256 !== aoi.imageSha256 ||
    image.sha256 !== aoi.imageSha256 ||
    verification.runId !== review.runId ||
    verification.groupSha256 !== review.groupSha256 ||
    verification.referenceImageId !== image.id ||
    verification.libraryImageSha256 !== aoi.imageSha256 ||
    verification.withdrawnBy !== null
  );
}

/** בודק את הפעולות מול מצב המחקר לפני השמירה (`before`) ואחריה (`next`). */
export function checkAnalysisWrites(
  before: StudyDataset,
  next: StudyDataset,
  operations: readonly WriteOperation[],
): AnalysisRuleViolation | null {
  for (const operation of operations) {
    if (operation.kind === 'archive') continue;
    if (operation.entity === 'analysisRun') {
      const { record } = operation;
      const previous = before.analysisRuns.find((entry) => entry.id === record.id);
      if (previous !== undefined && previous.measurementSource !== record.measurementSource) {
        return { reason: 'forbidden', id: record.id };
      }
    }
    if (operation.entity === 'analysisSectionReview' && reviewViolation(next, operation.record)) {
      return { reason: 'invalid', id: operation.record.id };
    }
    if (operation.entity !== 'analysisCoordinateVerification') continue;
    const { record } = operation;
    const previous = before.analysisCoordinateVerifications.find((entry) => entry.id === record.id);
    if (previous !== undefined) {
      // אימות קיים רק מבוטל, פעם אחת.
      const facts = { ...record, withdrawnBy: null, withdrawnAt: null };
      if (previous.withdrawnBy !== null || record.withdrawnBy === null || !same(previous, facts)) {
        return { reason: 'forbidden', id: record.id };
      }
      continue;
    }
    const run = next.analysisRuns.find((entry) => entry.id === record.runId);
    const image = next.referenceImages.find((entry) => entry.id === record.referenceImageId);
    const confirmed = next.analysisReferenceConfirmations.some(
      (entry) =>
        entry.runId === record.runId &&
        entry.groupSha256 === record.groupSha256 &&
        entry.referenceImageId === record.referenceImageId &&
        entry.exportImageSha256 === record.exportImageSha256,
    );
    if (
      run?.measurementSource !== 'local_aoi' ||
      run.archivedOn !== null ||
      record.withdrawnBy !== null ||
      !confirmed ||
      image?.sha256 !== record.libraryImageSha256 ||
      image.widthPx !== record.imageWidthPx ||
      image.heightPx !== record.imageHeightPx
    ) {
      return { reason: 'invalid', id: record.id };
    }
    const active = next.analysisCoordinateVerifications.filter(
      (entry) =>
        entry.withdrawnBy === null && entry.runId === record.runId && entry.groupSha256 === record.groupSha256,
    );
    if (active.length > 1) return { reason: 'duplicate', id: record.id };
  }
  return null;
}

/** המצב הקודם של כל החלטה שהפעולות מחליפות, כפי שהמסד רושם אותו. */
export function reviewHistoryOf(
  before: StudyDataset,
  operations: readonly WriteOperation[],
  versions: ReadonlyMap<string, number>,
  at: string,
): AnalysisReviewHistoryEntry[] {
  return operations.flatMap((operation): AnalysisReviewHistoryEntry[] => {
    if (operation.kind !== 'update' || operation.entity !== 'analysisSectionReview') return [];
    const { record } = operation;
    const previous = before.analysisSectionReviews.find((entry) => entry.id === record.id);
    if (previous === undefined || same({ ...previous, decidedAt: '' }, { ...record, decidedAt: '' })) return [];
    const version = versions.get(record.id) ?? 1;
    return [
      {
        id: `${record.id}-H${String(version)}`,
        runId: previous.runId,
        reviewId: previous.id,
        reviewVersion: version,
        review: structuredClone(previous),
        replacedBy: record.decidedBy,
        replacedAt: at,
      },
    ];
  });
}
