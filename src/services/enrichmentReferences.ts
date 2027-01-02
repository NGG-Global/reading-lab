import type { EnrichmentCollectionRecords, EnrichmentReferenceApproval, PupilReferenceConfirmation, StudyDataset } from '../models';
import { listAllReferenceChoices, type GazeReferenceChoice } from './gazeImport';

/*
 * אישור של תמונת ייחוס פעם אחת (שלב 22A). האישור צמוד לתוכן התמונה שבייצוא (SHA-256) ולכן
 * תקף רק לייצוא שנושא בדיוק אותה. שם, מידות ודמיון אינם מאשרים דבר. האישור אינו מאשר
 * מקטע, אינו מאמת קואורדינטות ואינו נכנס לחישוב.
 */

/** הגרסה האחרונה של ההחלטה על התמונה, גם אם היא ביטול. */
export function latestApproval(
  collection: EnrichmentCollectionRecords | null,
  exportImageSha256: string,
): EnrichmentReferenceApproval | null {
  return (collection?.approvals ?? []).reduce<EnrichmentReferenceApproval | null>(
    (last, entry) => (entry.exportImageSha256 === exportImageSha256 && (last === null || entry.revision > last.revision) ? entry : last),
    null,
  );
}

/** האישור שבתוקף, כשהתמונה שאושרה עדיין במהדורה פעילה ולא השתנתה. */
export function approvedReferenceOf(
  dataset: StudyDataset,
  collection: EnrichmentCollectionRecords | null,
  exportImageSha256: string,
): { approval: EnrichmentReferenceApproval; choice: GazeReferenceChoice } | null {
  const approval = latestApproval(collection, exportImageSha256);
  if (approval === null || approval.referenceImageId === null) return null;
  const image = dataset.referenceImages.find((entry) => entry.id === approval.referenceImageId);
  const choice = listAllReferenceChoices(dataset).find((entry) => entry.imageId === approval.referenceImageId);
  if (image === undefined || choice === undefined) return null;
  if (approval.libraryImageSha256 !== null && approval.libraryImageSha256 !== image.sha256) return null;
  return { approval, choice };
}

/** האישור השמור כאישור של התיקייה שנפתחה. האישור של המקטעים נשאר מפורש ונפרד. */
export function confirmationFromApproval(
  dataset: StudyDataset,
  collection: EnrichmentCollectionRecords | null,
  exportImageSha256: string,
): PupilReferenceConfirmation | null {
  const approved = approvedReferenceOf(dataset, collection, exportImageSha256);
  if (approved === null || approved.approval.decidedBy === null) return null;
  const image = dataset.referenceImages.find((entry) => entry.id === approved.choice.imageId);
  return {
    imageId: approved.choice.imageId,
    basis: image?.sha256 === exportImageSha256 ? 'hash_match' : 'manual',
    confirmedBy: approved.approval.decidedBy,
  };
}
