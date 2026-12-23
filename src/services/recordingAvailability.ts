import type {
  Recording,
  ReferenceImage,
  ResearchFile,
  ResearchFileKind,
  ResearchFileSnapshot,
  StudyDataset,
} from '../models';
import { resolveSavedSections, runRecordsOf } from './analysisRuns';
import { findApprovedAoiSet } from './aoiSets';
import { excludeArchived } from './archive';
import { verificationApplies } from './coordinateVerification';
import { assessChildH3 } from './h3Assessment';
import { findIntactApprovedSet } from './localMeasurement';
import { isChild } from './participants';
import { filesOfEnrichment, filesOfRecording, isAvailableFile, replacedFileIds, replacedGroupShas } from './researchFiles';

/*
 * זמינות הנתונים של הקלטה (שלב 18C.4): עשרה פריטים נפרדים, מהמטא-נתונים ועד לייצוא.
 *
 * כל פריט נגזר בכל הצגה מהרשומות הקיימות ואינו נשמר. "חסר", "לא ידוע", "טרם נבדק" ו"לא
 * רלוונטי" הם מצבים שונים, ואף אחד מהם אינו מוצג כאפס. אין כאן מדד מבט או משך קיבוע.
 */

export type AvailabilityStatus = 'available' | 'missing' | 'unknown' | 'not_checked' | 'invalid' | 'not_applicable';

export type AvailabilityItemKey =
  | 'metadata'
  | 'scene_video'
  | 'raw_gaze'
  | 'raw_fixations'
  | 'mapped_fixations'
  | 'reference_images'
  | 'aoi_approved'
  | 'coordinates_verified'
  | 'measurement'
  | 'export_ready';

/** ההסבר למצב. ההודעות בעברית ב-`utils/labels.ts`. */
export type AvailabilityReason =
  | 'metadata_complete'
  | 'not_linked'
  | 'time_or_duration_unknown'
  | 'video_in_cloud'
  | 'video_pending'
  | 'video_missing'
  | 'video_corrupted'
  | 'file_stored'
  | 'file_not_stored'
  | 'file_missing_in_storage'
  | 'file_content_invalid'
  | 'file_upload_incomplete'
  | 'registry_unavailable'
  | 'files_hidden'
  | 'test_clip'
  | 'fictional_script'
  | 'awaiting_classification'
  | 'images_linked'
  | 'images_not_linked'
  | 'no_images_to_check'
  | 'aoi_all_approved'
  | 'aoi_partly_approved'
  | 'aoi_none_approved'
  | 'aoi_integrity'
  | 'pupil_source'
  | 'no_export_in_run'
  | 'coordinates_all'
  | 'coordinates_partly'
  | 'coordinates_none'
  | 'coordinates_outdated'
  | 'measurement_counted'
  | 'measurement_outdated'
  | 'measurement_none'
  | 'measurement_not_counted'
  | 'withdrawn'
  | 'ready'
  | 'h3_eligible'
  | 'h3_not_decided';

export interface AvailabilityItem {
  key: AvailabilityItemKey;
  status: AvailabilityStatus;
  reason: AvailabilityReason;
}

export interface AvailabilityContext {
  /** `null` – המרשם לא נקרא (או שמיגרציה 0015 לא הורצה). */
  snapshot: ResearchFileSnapshot | null;
  /** צופה אינו/ה רואה קובצי מעקב; היעדרם ברשימה אינו אומר שהם חסרים. */
  canSeeRawFiles: boolean;
}

type Finding = Omit<AvailabilityItem, 'key'>;
const found = (status: AvailabilityStatus, reason: AvailabilityReason): Finding => ({ status, reason });

function metadataOf(recording: Recording): Finding {
  if (recording.pupilCloudId === null) return found('missing', 'not_linked');
  return recording.recordedAt === null || recording.durationSeconds === null
    ? found('unknown', 'time_or_duration_unknown')
    : found('available', 'metadata_complete');
}

const VIDEO: Record<Recording['availability'], Finding> = {
  available: found('available', 'video_in_cloud'),
  pending_transfer: found('not_checked', 'video_pending'),
  missing: found('missing', 'video_missing'),
  corrupted: found('invalid', 'video_corrupted'),
};

/** מצב הקובץ מסוג מסוים של ההקלטה במאגר. עותק זמין אחד מספיק. */
function fileFinding(files: readonly ResearchFile[], kind: ResearchFileKind, context: AvailabilityContext): Finding {
  if (context.snapshot === null) return found('unknown', 'registry_unavailable');
  if (!context.canSeeRawFiles) return found('unknown', 'files_hidden');
  const own = files.filter((file) => file.kind === kind);
  if (own.some(isAvailableFile)) return found('available', 'file_stored');
  if (own.some((file) => file.validation === 'invalid')) return found('invalid', 'file_content_invalid');
  if (own.some((file) => file.uploadStatus === 'missing')) return found('missing', 'file_missing_in_storage');
  if (own.some((file) => file.uploadStatus === 'reserved')) return found('not_checked', 'file_upload_incomplete');
  return found('missing', 'file_not_stored');
}

function aoiFinding(dataset: StudyDataset, images: readonly ReferenceImage[]): Finding {
  if (images.length === 0) return found('not_checked', 'no_images_to_check');
  if (images.some((image) => findApprovedAoiSet(dataset, image.id) !== null && findIntactApprovedSet(dataset, image) === null)) {
    return found('invalid', 'aoi_integrity');
  }
  const approved = images.filter((image) => findIntactApprovedSet(dataset, image) !== null).length;
  if (approved === images.length) return found('available', 'aoi_all_approved');
  return found('missing', approved === 0 ? 'aoi_none_approved' : 'aoi_partly_approved');
}

/** תיקיות ההעשרה שיש בהן את ההקלטה: מהחלטות שמורות ומייצואים שמורים שלא הוחלפו. */
export function groupShasOfRecording(
  dataset: StudyDataset,
  snapshot: ResearchFileSnapshot | null,
  recordingId: string,
): Set<string> {
  const replaced = replacedGroupShas(snapshot);
  const groups = new Set<string>();
  for (const review of dataset.analysisSectionReviews) {
    if (review.recordingId === recordingId && review.groupSha256 !== null && review.decision !== 'rejected') {
      groups.add(review.groupSha256);
    }
  }
  for (const enrichment of snapshot?.enrichments ?? []) {
    if (enrichment.archivedAt !== null) continue;
    const { files } = filesOfEnrichment(snapshot?.files ?? [], enrichment);
    if (files.some((file) => file.recordingIds.includes(recordingId))) groups.add(enrichment.groupSha256);
  }
  for (const group of replaced) groups.delete(group);
  return groups;
}

/** זמינות הנתונים של הקלטה אחת, בסדר העבודה. */
export function assessRecordingAvailability(
  source: StudyDataset,
  recording: Recording,
  context: AvailabilityContext,
): AvailabilityItem[] {
  const dataset = excludeArchived(source);
  const { snapshot } = context;
  const allFiles = snapshot?.files ?? [];
  const replacedFiles = replacedFileIds(allFiles);
  const files = filesOfRecording(allFiles, recording.id).filter((file) => !replacedFiles.has(file.id));
  const items = new Map<AvailabilityItemKey, Finding>();
  items.set('metadata', metadataOf(recording));
  items.set('scene_video', VIDEO[recording.availability]);
  items.set('raw_gaze', fileFinding(files, 'raw_gaze', context));
  items.set('raw_fixations', fileFinding(files, 'raw_fixations', context));

  const condition = dataset.conditions.find((entry) => entry.id === recording.conditionId) ?? null;
  const session = dataset.sessions.find((entry) => entry.id === recording.sessionId) ?? null;
  const child = dataset.participants.filter(isChild).find((entry) => entry.id === session?.childId) ?? null;
  const later: readonly AvailabilityItemKey[] = [
    'mapped_fixations',
    'reference_images',
    'aoi_approved',
    'coordinates_verified',
    'measurement',
    'export_ready',
  ];
  const setAll = (finding: Finding) => {
    for (const key of later) items.set(key, finding);
  };

  if (recording.classificationStatus === 'test_clip') {
    setAll(found('not_applicable', 'test_clip'));
  } else if (condition?.type === 'fictional_script') {
    // הספר בכתב המומצא נבחן ב-H3 בלבד (תצפית דפדוף), ולא ביחס הקשב לטקסט.
    setAll(found('not_applicable', 'fictional_script'));
    const eligible = child !== null && assessChildH3(dataset, child).outcome.status === 'eligible';
    items.set('export_ready', eligible ? found('available', 'h3_eligible') : found('missing', 'h3_not_decided'));
  } else {
    items.set('mapped_fixations', fileFinding(files, 'mapped_fixations', context));
    const groups = groupShasOfRecording(dataset, snapshot, recording.id);
    const runs = dataset.analysisRuns.filter((run) => run.archivedOn === null);
    const runIds = new Set(runs.map((run) => run.id));
    const confirmations = dataset.analysisReferenceConfirmations.filter(
      (entry) => runIds.has(entry.runId) && groups.has(entry.groupSha256) && entry.referenceImageId !== null,
    );
    const imageIds = new Set([
      ...confirmations.flatMap((entry) => (entry.referenceImageId === null ? [] : [entry.referenceImageId])),
      ...dataset.spreadSegments
        .filter((segment) => segment.recordingId === recording.id && segment.archivedOn === null)
        .map((segment) => segment.referenceImageId),
    ]);
    const images = dataset.referenceImages.filter((image) => imageIds.has(image.id));
    const imagesFinding =
      images.length > 0
        ? found('available', 'images_linked')
        : condition === null
          ? found('not_checked', 'awaiting_classification')
          : found('missing', 'images_not_linked');
    items.set('reference_images', imagesFinding);
    items.set('aoi_approved', aoiFinding(dataset, images));

    // אימות קואורדינטות נדרש בריצה לפי AOI מקומי בלבד.
    const localRunIds = new Set(runs.filter((run) => run.measurementSource === 'local_aoi').map((run) => run.id));
    const localConfirmations = confirmations.filter((entry) => localRunIds.has(entry.runId));
    const verified = localConfirmations.map((confirmation): 'yes' | 'outdated' | 'no' => {
      const active = dataset.analysisCoordinateVerifications.filter(
        (entry) =>
          entry.runId === confirmation.runId && entry.groupSha256 === confirmation.groupSha256 && entry.withdrawnAt === null,
      );
      const image = images.find((entry) => entry.id === confirmation.referenceImageId);
      if (active.length === 0) return 'no';
      return image !== undefined &&
        confirmation.exportImageSha256 !== null &&
        active.some((entry) =>
          verificationApplies(entry, {
            groupSha256: confirmation.groupSha256,
            referenceImageId: image.id,
            libraryImageSha256: image.sha256,
            exportImageSha256: confirmation.exportImageSha256 ?? '',
            imageWidthPx: image.widthPx,
            imageHeightPx: image.heightPx,
          }),
        )
        ? 'yes'
        : 'outdated';
    });
    const coordinates =
      localConfirmations.length === 0
        ? confirmations.length > 0
          ? found('not_applicable', 'pupil_source')
          : found('not_checked', 'no_export_in_run')
        : verified.every((state) => state === 'yes')
          ? found('available', 'coordinates_all')
          : verified.includes('outdated')
            ? found('invalid', 'coordinates_outdated')
            : found('not_checked', verified.includes('yes') ? 'coordinates_partly' : 'coordinates_none');
    items.set('coordinates_verified', coordinates);

    const replacedGroups = replacedGroupShas(snapshot);
    const statuses = runs.flatMap((run) => {
      const records = runRecordsOf(dataset, run.id);
      if (records === null) return [];
      const own = { ...records, reviews: records.reviews.filter((review) => review.recordingId === recording.id) };
      return own.reviews.length === 0
        ? []
        : resolveSavedSections(dataset, own, { sections: [] }, {}, replacedGroups).map((section) => section.status);
    });
    const counts = statuses.includes('stored') || statuses.includes('verified');
    const measurement = counts
      ? found('available', 'measurement_counted')
      : statuses.includes('outdated')
        ? found('invalid', 'measurement_outdated')
        : statuses.length > 0
          ? found('missing', 'measurement_not_counted')
          : condition === null
            ? found('not_checked', 'awaiting_classification')
            : found('missing', 'measurement_none');
    items.set('measurement', measurement);
    items.set(
      'export_ready',
      child?.status === 'withdrawn'
        ? found('not_applicable', 'withdrawn')
        : measurement.status === 'available'
          ? found('available', 'ready')
          : measurement,
    );
  }
  return [...items].map(([key, finding]) => ({ key, ...finding }));
}
