import { z } from 'zod';
import type {
  AcquisitionEvidence,
  AcquisitionOutcome,
  BookPackage,
  BookPackagePart,
  EnrichmentBatch,
  EnrichmentBatchItem,
  EnrichmentCollectionRecords,
  EnrichmentReferenceApproval,
  PupilMapperVariant,
  ResearchAcquisition,
  ResearchEnrichment,
  ResearchFile,
  ResearchFileKind,
  ResearchFileMimeType,
  ResearchFileProcessing,
  ResearchFileSnapshot,
  ResearchFileSource,
  ResearchFileUploadStatus,
  ResearchFileValidation,
} from '../models';
import { parseRows, studyMemberRow, vocabulary } from './supabaseRows';

/* שורות המרשם של קובצי המחקר (מיגרציות 0015 ו-0016). כל תשובה נבדקת לפני שהיא נכנסת לזיכרון. */

export const RESEARCH_FILE_COLUMNS = {
  switches: 'stimulus_storage_enabled, enrichment_storage_enabled, eye_tracking_storage_enabled',
  files:
    'id, file_kind, sha256, byte_size, mime_type, source_type, version_number, replaces_file_id, reference_image_id, mapper_variant, row_count, image_width_px, image_height_px, upload_status, validation_status, processing_status, uploaded_by_member_id, reserved_at, stored_at, archived_at, version',
  recordings: 'id, file_id, recording_id',
  enrichments:
    'id, group_sha256, member_sha256s, file_sha256s, mapper_variant, version_number, replaces_enrichment_id, stored_by_member_id, created_at, archived_at, version',
  acquisitions:
    'id, source_kind, evidence, recording_id, pupil_enrichment_id, archive_sha256, archive_bytes, found_count, stored_count, already_stored_count, failed_count, outcome, reason_code, acquired_by_member_id, created_at',
  packages:
    'id, edition_id, version_number, source_type, content_sha256, reference_image_ids, archive_count, package_status, created_by_member_id, created_at, completed_at, archived_at, version',
  packageParts:
    'id, package_id, archive_number, archive_sha256, archive_byte_size, part_number, part_count, sha256, byte_size, upload_status, version',
  batches: 'id, discovered_count, started_by_member_id, started_at, cancelled_by_member_id, cancelled_at, version',
  batchItems:
    'id, batch_id, pupil_enrichment_id, item_status, attempt_count, next_attempt_at, claimed_by_member_id, claimed_until, archive_sha256, archive_bytes, group_sha256, enrichment_id, candidate_enrichment_id, result, reason_code, recording_count, unmatched_count, parser_version, decision, decided_by_member_id, completed_at, updated_at, version',
  approvals:
    'id, export_image_sha256, image_width_px, image_height_px, revision, reference_image_id, library_image_sha256, basis, decided_by_member_id, decided_at',
} as const;

const text = z.string().min(1);
const mapper = vocabulary<PupilMapperVariant>({ reference_image: true, surface: true, manual: true }).nullable();

const switchRow = z.object({
  stimulus_storage_enabled: z.boolean(),
  enrichment_storage_enabled: z.boolean(),
  eye_tracking_storage_enabled: z.boolean(),
});

const fileRow = z.object({
  id: text,
  file_kind: vocabulary<ResearchFileKind>({
    stimulus_image: true,
    mapped_fixations: true,
    aoi_fixations: true,
    aoi_metrics: true,
    sections: true,
    mapped_gaze: true,
    export_reference_image: true,
    raw_fixations: true,
    raw_gaze: true,
    raw_events: true,
    raw_blinks: true,
    raw_saccades: true,
    scene_timestamps: true,
  }),
  sha256: text,
  byte_size: z.number(),
  mime_type: vocabulary<ResearchFileMimeType>({ 'image/png': true, 'image/jpeg': true, 'text/csv': true }),
  source_type: vocabulary<ResearchFileSource>({
    stimulus_set: true,
    single_image: true,
    pupil_enrichment_export: true,
    pupil_recording_export: true,
  }),
  version_number: z.number().int(),
  replaces_file_id: text.nullable(),
  reference_image_id: text.nullable(),
  mapper_variant: mapper,
  row_count: z.number().int().nullable(),
  image_width_px: z.number().int().nullable(),
  image_height_px: z.number().int().nullable(),
  upload_status: vocabulary<ResearchFileUploadStatus>({ reserved: true, stored: true, failed: true, missing: true }),
  validation_status: vocabulary<ResearchFileValidation>({ valid: true, unverified: true, invalid: true }),
  processing_status: vocabulary<ResearchFileProcessing>({ processed: true, not_processed: true, failed: true }),
  uploaded_by_member_id: text,
  reserved_at: text,
  stored_at: text.nullable(),
  archived_at: text.nullable(),
  version: z.number().int(),
});

const recordingLinkRow = z.object({ id: text, file_id: text, recording_id: text });

const enrichmentRow = z.object({
  id: text,
  group_sha256: text,
  member_sha256s: z.array(text),
  file_sha256s: z.array(text),
  mapper_variant: mapper,
  version_number: z.number().int(),
  replaces_enrichment_id: text.nullable(),
  stored_by_member_id: text,
  created_at: text,
  archived_at: text.nullable(),
  version: z.number().int(),
});

const count = z.number().int();
const acquisitionRow = z.object({
  id: text,
  source_kind: vocabulary<ResearchAcquisition['source']>({ recording_data: true, enrichment_export: true }),
  evidence: vocabulary<AcquisitionEvidence>({ specification: true, official_example: true }),
  recording_id: text.nullable(),
  pupil_enrichment_id: text.nullable(),
  archive_sha256: text.nullable(),
  archive_bytes: z.number().nullable(),
  found_count: count,
  stored_count: count,
  already_stored_count: count,
  failed_count: count,
  outcome: vocabulary<AcquisitionOutcome>({
    stored: true,
    partial: true,
    nothing_new: true,
    failed: true,
    cancelled: true,
  }),
  reason_code: text.nullable(),
  acquired_by_member_id: text,
  created_at: text,
});

const packageRow = z.object({
  id: text,
  edition_id: text,
  version_number: count,
  source_type: vocabulary<BookPackage['source']>({ single_zip: true, complementary_zips: true, folder: true }),
  content_sha256: text,
  reference_image_ids: z.array(text),
  archive_count: count,
  package_status: vocabulary<BookPackage['status']>({ incomplete: true, complete: true }),
  created_by_member_id: text,
  created_at: text,
  completed_at: text.nullable(),
  archived_at: text.nullable(),
  version: count,
});

const packagePartRow = z.object({
  id: text,
  package_id: text,
  archive_number: count,
  archive_sha256: text,
  archive_byte_size: z.number(),
  part_number: count,
  part_count: count,
  sha256: text,
  byte_size: z.number(),
  upload_status: vocabulary<BookPackagePart['uploadStatus']>({ reserved: true, stored: true, missing: true }),
  version: count,
});

const batchRow = z.object({
  id: text,
  discovered_count: count.nullable(),
  started_by_member_id: text,
  started_at: text,
  cancelled_by_member_id: text.nullable(),
  cancelled_at: text.nullable(),
  version: count,
});

const batchItemRow = z.object({
  id: text,
  batch_id: text,
  pupil_enrichment_id: text,
  item_status: vocabulary<EnrichmentBatchItem['status']>({
    queued: true,
    running: true,
    imported: true,
    needs_review: true,
    failed: true,
    cancelled: true,
  }),
  attempt_count: count,
  next_attempt_at: text.nullable(),
  claimed_by_member_id: text.nullable(),
  claimed_until: text.nullable(),
  archive_sha256: text.nullable(),
  archive_bytes: z.number().nullable(),
  group_sha256: text.nullable(),
  enrichment_id: text.nullable(),
  candidate_enrichment_id: text.nullable(),
  result: vocabulary<NonNullable<EnrichmentBatchItem['result']>>({ imported: true, already_imported: true, revision: true }).nullable(),
  reason_code: text.nullable(),
  recording_count: count.nullable(),
  unmatched_count: count.nullable(),
  parser_version: text.nullable(),
  decision: vocabulary<NonNullable<EnrichmentBatchItem['decision']>>({ replace: true, separate: true }).nullable(),
  decided_by_member_id: text.nullable(),
  completed_at: text.nullable(),
  updated_at: text,
  version: count,
});

const approvalRow = z.object({
  id: text,
  export_image_sha256: text,
  image_width_px: count,
  image_height_px: count,
  revision: count,
  reference_image_id: text.nullable(),
  library_image_sha256: text.nullable(),
  basis: vocabulary<NonNullable<EnrichmentReferenceApproval['basis']>>({ content: true, visual: true }).nullable(),
  decided_by_member_id: text,
  decided_at: text,
});

function mapCollection(
  rows: { batches: unknown; items: unknown; approvals: unknown; membershipId: string },
  codes: ReadonlyMap<string, string | null>,
): EnrichmentCollectionRecords {
  const codeOf = (memberId: string | null) => (memberId === null ? null : (codes.get(memberId) ?? null));
  return {
    batches: parseRows(batchRow, rows.batches, 'enrichment_batches').map(
      (row): EnrichmentBatch => ({
        id: row.id,
        discoveredCount: row.discovered_count,
        startedBy: codeOf(row.started_by_member_id),
        startedAt: row.started_at,
        cancelledBy: codeOf(row.cancelled_by_member_id),
        cancelledAt: row.cancelled_at,
        version: row.version,
      }),
    ),
    items: parseRows(batchItemRow, rows.items, 'enrichment_batch_items').map(
      (row): EnrichmentBatchItem => ({
        id: row.id,
        batchId: row.batch_id,
        pupilEnrichmentId: row.pupil_enrichment_id,
        status: row.item_status,
        attemptCount: row.attempt_count,
        nextAttemptAt: row.next_attempt_at,
        claimedBy: codeOf(row.claimed_by_member_id),
        isClaimedByMe: row.claimed_by_member_id === rows.membershipId,
        claimedUntil: row.claimed_until,
        archiveSha256: row.archive_sha256,
        archiveBytes: row.archive_bytes,
        groupSha256: row.group_sha256,
        enrichmentId: row.enrichment_id,
        candidateEnrichmentId: row.candidate_enrichment_id,
        result: row.result,
        reasonCode: row.reason_code,
        recordingCount: row.recording_count,
        unmatchedCount: row.unmatched_count,
        parserVersion: row.parser_version,
        decision: row.decision,
        decidedBy: codeOf(row.decided_by_member_id),
        completedAt: row.completed_at,
        updatedAt: row.updated_at,
        version: row.version,
      }),
    ),
    approvals: parseRows(approvalRow, rows.approvals, 'enrichment_reference_approvals').map(
      (row): EnrichmentReferenceApproval => ({
        id: row.id,
        exportImageSha256: row.export_image_sha256,
        widthPx: row.image_width_px,
        heightPx: row.image_height_px,
        revision: row.revision,
        referenceImageId: row.reference_image_id,
        libraryImageSha256: row.library_image_sha256,
        basis: row.basis,
        decidedBy: codeOf(row.decided_by_member_id),
        decidedAt: row.decided_at,
      }),
    ),
  };
}

function mapPackages(packages: unknown, parts: unknown, codes: ReadonlyMap<string, string | null>): BookPackage[] {
  const partsOf = new Map<string, BookPackagePart[]>();
  for (const row of parseRows(packagePartRow, parts, 'book_package_parts')) {
    const list = partsOf.get(row.package_id) ?? [];
    list.push({
      id: row.id,
      archiveNumber: row.archive_number,
      archiveSha256: row.archive_sha256,
      archiveByteSize: row.archive_byte_size,
      partNumber: row.part_number,
      partCount: row.part_count,
      sha256: row.sha256,
      byteSize: row.byte_size,
      uploadStatus: row.upload_status,
      version: row.version,
    });
    partsOf.set(row.package_id, list);
  }
  return parseRows(packageRow, packages, 'book_packages').map((row) => ({
    id: row.id,
    editionId: row.edition_id,
    versionNumber: row.version_number,
    source: row.source_type,
    contentSha256: row.content_sha256,
    referenceImageIds: row.reference_image_ids,
    archiveCount: row.archive_count,
    status: row.package_status,
    createdBy: codes.get(row.created_by_member_id) ?? null,
    createdAt: row.created_at,
    completedAt: row.completed_at,
    archivedAt: row.archived_at,
    version: row.version,
    parts: (partsOf.get(row.id) ?? []).sort((a, b) => a.archiveNumber - b.archiveNumber || a.partNumber - b.partNumber),
  }));
}

export function mapResearchFileRows(rows: {
  switches: unknown;
  members: unknown;
  files: unknown;
  recordings: unknown;
  enrichments: unknown;
  /** `null` – הטבלה אינה קיימת (מיגרציה 0016 לא הורצה). */
  acquisitions: unknown;
  /** `null` – מיגרציה 0019 לא הורצה. */
  packages: unknown;
  parts: unknown;
  /** `null` – מיגרציה 0022 לא הורצה. */
  batches: unknown;
  items: unknown;
  approvals: unknown;
  membershipId: string;
}): ResearchFileSnapshot {
  const [switches] = parseRows(switchRow, [rows.switches], 'studies');
  const codes = new Map(
    parseRows(studyMemberRow, rows.members, 'study_members').map((member) => [member.id, member.researcher_code]),
  );
  const recordingsOf = new Map<string, string[]>();
  for (const link of parseRows(recordingLinkRow, rows.recordings, 'research_file_recordings')) {
    recordingsOf.set(link.file_id, [...(recordingsOf.get(link.file_id) ?? []), link.recording_id]);
  }
  return {
    enabled: {
      stimuli: switches?.stimulus_storage_enabled === true,
      enrichments: switches?.enrichment_storage_enabled === true,
      eye_tracking: switches?.eye_tracking_storage_enabled === true,
    },
    files: parseRows(fileRow, rows.files, 'research_files').map(
      (row): ResearchFile => ({
        id: row.id,
        kind: row.file_kind,
        sha256: row.sha256,
        byteSize: row.byte_size,
        mimeType: row.mime_type,
        source: row.source_type,
        versionNumber: row.version_number,
        replacesFileId: row.replaces_file_id,
        referenceImageId: row.reference_image_id,
        mapperVariant: row.mapper_variant,
        rowCount: row.row_count,
        widthPx: row.image_width_px,
        heightPx: row.image_height_px,
        recordingIds: recordingsOf.get(row.id) ?? [],
        uploadStatus: row.upload_status,
        validation: row.validation_status,
        processing: row.processing_status,
        uploadedBy: codes.get(row.uploaded_by_member_id) ?? null,
        reservedAt: row.reserved_at,
        storedAt: row.stored_at,
        archivedAt: row.archived_at,
        version: row.version,
      }),
    ),
    enrichments: parseRows(enrichmentRow, rows.enrichments, 'research_enrichments').map(
      (row): ResearchEnrichment => ({
        id: row.id,
        groupSha256: row.group_sha256,
        memberSha256s: row.member_sha256s,
        fileSha256s: row.file_sha256s,
        mapperVariant: row.mapper_variant,
        versionNumber: row.version_number,
        replacesEnrichmentId: row.replaces_enrichment_id,
        storedBy: codes.get(row.stored_by_member_id) ?? null,
        storedAt: row.created_at,
        archivedAt: row.archived_at,
        version: row.version,
      }),
    ),
    acquisitions:
      rows.acquisitions === null
        ? null
        : parseRows(acquisitionRow, rows.acquisitions, 'research_acquisitions').map(
            (row): ResearchAcquisition => ({
              id: row.id,
              source: row.source_kind,
              evidence: row.evidence,
              recordingId: row.recording_id,
              enrichmentId: row.pupil_enrichment_id,
              archiveSha256: row.archive_sha256,
              archiveBytes: row.archive_bytes,
              foundCount: row.found_count,
              storedCount: row.stored_count,
              alreadyStoredCount: row.already_stored_count,
              failedCount: row.failed_count,
              outcome: row.outcome,
              reasonCode: row.reason_code,
              acquiredBy: codes.get(row.acquired_by_member_id) ?? null,
              acquiredAt: row.created_at,
            }),
          ),
    packages: rows.packages === null || rows.parts === null ? null : mapPackages(rows.packages, rows.parts, codes),
    collection: rows.batches === null || rows.items === null || rows.approvals === null ? null : mapCollection(rows, codes),
  };
}
