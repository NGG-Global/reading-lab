import type {
  AoiSet,
  Recording,
  ResearchAcquisition,
  ResearchEnrichment,
  ResearchFileSnapshot,
  StudyDataset,
} from '../models';
import { excludeArchived } from './archive';
import { approvedReferenceOf } from './enrichmentReferences';
import type { FileBook } from './fileCenter';
import { findReferenceMatches, listAllReferenceChoices, type GazeReferenceChoice } from './gazeImport';
import { findIntactApprovedSet } from './localMeasurement';
import { isChild } from './participants';
import type { PupilExportGroup } from './pupilExport';
import {
  gazeEntryOf,
  isStoredContent,
  matchStorage,
  recordingIdsOfEnrichment,
  replacementCandidates,
  storableFilesOf,
  storedEnrichmentOf,
  type StorableFile,
  type StorageBlocker,
  type StorageMatch,
} from './pupilStorage';
import { filesOfEnrichment } from './researchFiles';
import { recordingBook } from './stimulusLibrary';

/*
 * סקירה מרוכזת של ייצואי העשרה לפני השמירה, והצעדים שאחריה (שלב 18D.3). דבר אינו מאושר
 * כאן: שיוך תמונה, אימות קואורדינטות ואישור מקטעים נעשים במפורש בעמוד הניתוח.
 */

export type ExportBlocker = StorageBlocker | 'fixations_missing';

export interface ReviewedFile {
  file: StorableFile;
  match: StorageMatch;
  isStored: boolean;
}

export interface LinkedRecording {
  recording: Recording;
  participantCode: string | null;
  /** `null` – ההקלטה טרם סווגה לספר ולשפה. */
  book: FileBook | null;
}

export interface ReviewedExport {
  group: PupilExportGroup;
  files: ReviewedFile[];
  recordings: LinkedRecording[];
  blocker: ExportBlocker | null;
  /** תמונות בספרייה שתוכנן זהה לתמונה שבייצוא. הצעה בלבד. */
  imageMatches: GazeReferenceChoice[];
  hasImage: boolean;
  /** יש בייצוא קובץ מבט ממופה. הוא אינו נקרא ואינו נשמר כאן. */
  hasGaze: boolean;
  /** הייצוא השמור של אותה תיקייה, כשכל הקבצים שלה כבר רשומים בו. */
  stored: ResearchEnrichment | null;
  /** ייצואים שמורים של אותן הקלטות: נדרשת בחירה אם הייצוא החדש מחליף אחד מהם. */
  candidates: ResearchEnrichment[];
}

export function linkedRecordings(source: StudyDataset, recordingIds: readonly string[]): LinkedRecording[] {
  const dataset = excludeArchived(source);
  return dataset.recordings
    .filter((recording) => recordingIds.includes(recording.id))
    .map((recording) => {
      const session = dataset.sessions.find((entry) => entry.id === recording.sessionId);
      const child = dataset.participants.filter(isChild).find((entry) => entry.id === session?.childId);
      return { recording, participantCode: child?.code ?? null, book: recordingBook(dataset, recording) };
    });
}

export function reviewExport(dataset: StudyDataset, snapshot: ResearchFileSnapshot, group: PupilExportGroup): ReviewedExport {
  const files = storableFilesOf(group).map((file) => ({
    file,
    match: matchStorage(dataset, file),
    isStored: isStoredContent(snapshot, file),
  }));
  const fixations = files.find((entry) => entry.file.kind === 'mapped_fixations');
  const recordingIds = [...new Set(files.flatMap((entry) => entry.match.recordingIds))];
  const existing = storedEnrichmentOf(snapshot, group.id);
  const storable = files.filter((entry) => entry.match.blocker === null);
  return {
    group,
    files,
    recordings: linkedRecordings(dataset, recordingIds),
    blocker: fixations === undefined ? 'fixations_missing' : fixations.match.blocker,
    imageMatches: group.referenceImage === null ? [] : findReferenceMatches(dataset, group.referenceImage.sha256),
    hasImage: group.referenceImage !== null,
    hasGaze: gazeEntryOf(group) !== null,
    stored:
      existing !== null && storable.every((entry) => entry.isStored && existing.fileSha256s.includes(entry.file.sha256))
        ? existing
        : null,
    candidates: existing === null ? replacementCandidates(snapshot, group.id, recordingIds) : [],
  };
}

/** משיכה מוצלחת קודמת של העשרה, לפי המזהה שלה ב-Pupil Cloud. */
export function lastImportOf(snapshot: ResearchFileSnapshot | null, enrichmentId: string): ResearchAcquisition | null {
  const done = (snapshot?.acquisitions ?? [])
    .filter(
      (entry) =>
        entry.enrichmentId === enrichmentId.toLowerCase() &&
        (entry.outcome === 'stored' || entry.outcome === 'nothing_new' || entry.outcome === 'partial'),
    )
    .sort((a, b) => b.acquiredAt.localeCompare(a.acquiredAt));
  return done[0] ?? null;
}

/* ---------- אחרי השמירה ---------- */

export type FollowUpReference =
  /** `approved` – אושר פעם אחת לתמונה זהה בתוכנה, ומשמש כל ייצוא שנושא אותה (שלב 22A). */
  | { status: 'exact' | 'confirmed' | 'approved'; choice: GazeReferenceChoice }
  | { status: 'several' | 'none' | 'no_image' };

export interface EnrichmentFollowUp {
  recordings: LinkedRecording[];
  reference: FollowUpReference;
  /** גרסת ה-AOI המאושרת והתקינה של התמונה. `null` – אין, או שהתמונה עוד לא ידועה. */
  approvedAoi: AoiSet | null;
}

/** מה כבר ידוע על ייצוא שמור לקראת מדידה. שיוך שאושר בריצה קודם לאישור התמונה, ושניהם להתאמה לפי תוכן. */
export function followUpOf(dataset: StudyDataset, snapshot: ResearchFileSnapshot, enrichment: ResearchEnrichment): EnrichmentFollowUp {
  const { files } = filesOfEnrichment(snapshot.files, enrichment);
  const image = files.find((file) => file.kind === 'export_reference_image');
  const activeRuns = new Set(dataset.analysisRuns.filter((run) => run.archivedOn === null).map((run) => run.id));
  const confirmed = new Set(
    dataset.analysisReferenceConfirmations
      .filter((entry) => activeRuns.has(entry.runId) && entry.groupSha256 === enrichment.groupSha256)
      .flatMap((entry) => (entry.referenceImageId === null ? [] : [entry.referenceImageId])),
  );
  const manual = listAllReferenceChoices(dataset).filter((choice) => confirmed.has(choice.imageId));
  const approved = image === undefined ? null : approvedReferenceOf(dataset, snapshot.collection, image.sha256);
  const matches = manual.length > 0 ? manual : approved !== null ? [approved.choice] : image === undefined ? [] : findReferenceMatches(dataset, image.sha256);
  const [choice] = matches;
  const reference: FollowUpReference =
    matches.length === 1 && choice !== undefined
      ? { status: manual.length > 0 ? 'confirmed' : approved !== null ? 'approved' : 'exact', choice }
      : { status: matches.length > 1 ? 'several' : image === undefined ? 'no_image' : 'none' };
  const libraryImage = 'choice' in reference ? dataset.referenceImages.find((entry) => entry.id === reference.choice.imageId) : undefined;
  return {
    recordings: linkedRecordings(dataset, recordingIdsOfEnrichment(snapshot, enrichment)),
    reference,
    approvedAoi: libraryImage === undefined ? null : findIntactApprovedSet(dataset, libraryImage),
  };
}
