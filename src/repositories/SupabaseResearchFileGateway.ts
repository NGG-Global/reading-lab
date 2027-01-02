import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  BookPackage,
  BookPackagePart,
  EnrichmentBatch,
  EnrichmentBatchItem,
  EnrichmentItemPatch,
  NewBookPackage,
  NewEnrichmentBatch,
  NewEnrichmentReferenceApproval,
  NewResearchAcquisition,
  NewResearchEnrichment,
  NewResearchFile,
  ResearchEnrichment,
  ResearchFile,
  ResearchFileFailure,
  ResearchFileKind,
  ResearchFilePatch,
  ResearchFileSnapshot,
} from '../models';
import { isRecordingDataKind } from '../utils/researchFileKinds';
import { AccessError, type DataApiErrorLike } from './AccessError';
import { mapResearchFileRows, RESEARCH_FILE_COLUMNS } from './researchFileRows';
import { ResearchFileError, type ResearchFileGateway, type TransferOptions } from './ResearchFileGateway';
import type { ObjectUploader } from './storageUpload';
import { fetchAllRows, SAVE_FUNCTION, type StudyAccessScope } from './SupabaseStudyRepository';
import { COLUMNS } from './supabaseRows';

const PACKAGE_BUCKET = 'study-book-packages';

/** הטבלה, העמודה או הסכמה אינן קיימות: מיגרציה 0015 לא הורצה. */
const NOT_READY_CODES = new Set(['42P01', '42703', 'PGRST204', 'PGRST205', 'PGRST202']);

function bucketOf(kind: ResearchFileKind): string {
  if (kind === 'stimulus_image') return 'study-stimuli';
  return isRecordingDataKind(kind) ? 'study-eye-tracking' : 'study-enrichments';
}

function nullWhenNotReady(error: unknown): null {
  if (error instanceof ResearchFileError && error.reason === 'not_ready') return null;
  throw error;
}

/** מסווג שגיאה של המרשם לפי הקוד בלבד. */
export function classifyRegistryError(error: DataApiErrorLike, status: number): ResearchFileFailure {
  const code = error.code ?? '';
  if (status === 401 || /^PGRST30\d$/.test(code)) return 'session_expired';
  if (NOT_READY_CODES.has(code)) return 'not_ready';
  if (code === 'RLF01') return 'object_missing';
  if (code === 'RLF02') return 'size_mismatch';
  if (code === 'RLB01') return 'incomplete';
  if (code === 'RLC01') return 'conflict';
  if (code === '23505') return 'duplicate';
  if (code === '42501' || status === 403) return 'forbidden';
  if (/^(22|23)/.test(code)) return 'invalid';
  if (status === 0 || status >= 500) return 'network';
  return 'failed';
}

/**
 * מסווג תשובה של Supabase Storage. התיעוד מתאר לאותה תקלה קודים שונים (למשל 409, או
 * 400 עם `statusCode: "409"`), ולכן נבדקים גם קוד ה-HTTP וגם הקוד שבגוף התשובה.
 */
export function classifyStorageError(status: number, code: string): ResearchFileFailure {
  const is = (...values: string[]) => values.includes(code) || values.includes(String(status));
  if (is('402')) return 'quota';
  if (is('409', 'KeyAlreadyExists', 'ResourceAlreadyExists', 'Duplicate')) return 'already_uploaded';
  if (is('413', 'EntityTooLarge')) return 'too_large';
  if (is('415', 'InvalidMimeType', 'invalid_mime_type')) return 'type_refused';
  if (is('404', 'NoSuchKey', 'not_found')) return 'object_missing';
  if (is('NoSuchBucket')) return 'not_ready';
  if (is('401', 'InvalidJWT')) return 'session_expired';
  if (is('403', 'AccessDenied', 'unauthorized')) return 'forbidden';
  if (is('429', 'SlowDown')) return 'rate_limited';
  if (status === 0 || status >= 500) return 'network';
  return 'failed';
}

/**
 * מאגר הקבצים מעל Supabase: המרשם דרך ה-Data API ו-`save_study_changes`, והקבצים דרך
 * Supabase Storage, הכול עם ההתחברות של המשתמש/ת ותחת Row Level Security. אין כאן
 * כתובות חתומות או ציבוריות, אין החלפה (`upsert`) ואין מחיקה.
 */
export class SupabaseResearchFileGateway implements ResearchFileGateway {
  readonly storage = 'shared' as const;
  private readonly client: SupabaseClient;
  private readonly scope: StudyAccessScope;
  private readonly uploader: ObjectUploader;
  private readonly newId: () => string;

  constructor(
    client: SupabaseClient,
    scope: StudyAccessScope,
    uploader: ObjectUploader,
    options: { newId?: () => string } = {},
  ) {
    this.client = client;
    this.scope = scope;
    this.uploader = uploader;
    this.newId = options.newId ?? (() => crypto.randomUUID());
  }

  async load(): Promise<ResearchFileSnapshot> {
    const { studyId } = this.scope;
    const table = (name: string, columns: string): Promise<unknown[]> =>
      fetchAllRows(name, async (afterId, pageSize) => {
        const query = this.client.from(name).select(columns).eq('study_id', studyId);
        const result = await (afterId === null ? query : query.gt('id', afterId))
          .order('id', { ascending: true })
          .limit(pageSize);
        // הסיווג נעשה כאן, לפני הסיווג הכללי, כדי להבחין במיגרציה שלא הורצה.
        if (result.error) throw new ResearchFileError(classifyRegistryError(result.error, result.status));
        return result;
      });
    try {
      const switches = await this.client
        .from('studies')
        .select(RESEARCH_FILE_COLUMNS.switches)
        .eq('id', studyId)
        .maybeSingle();
      if (switches.error) throw new ResearchFileError(classifyRegistryError(switches.error, switches.status));
      if (switches.data === null) throw new ResearchFileError('forbidden');
      const [members, files, recordings, enrichments, acquisitions, packages, parts, batches, items, approvals] = await Promise.all([
        table('study_members', COLUMNS.studyMembers),
        table('research_files', RESEARCH_FILE_COLUMNS.files),
        table('research_file_recordings', RESEARCH_FILE_COLUMNS.recordings),
        table('research_enrichments', RESEARCH_FILE_COLUMNS.enrichments),
        // הטבלה נוספה במיגרציה 0016. בלעדיה שאר המאגר פועל כרגיל.
        table('research_acquisitions', RESEARCH_FILE_COLUMNS.acquisitions).catch(nullWhenNotReady),
        // שתי הטבלאות נוספו במיגרציה 0019. בלעדיהן התמונות נשמרות כרגיל.
        table('book_packages', RESEARCH_FILE_COLUMNS.packages).catch(nullWhenNotReady),
        table('book_package_parts', RESEARCH_FILE_COLUMNS.packageParts).catch(nullWhenNotReady),
        // שלוש הטבלאות נוספו במיגרציה 0022. בלעדיהן אין איסוף באצווה, והייבוא הידני פועל.
        table('enrichment_batches', RESEARCH_FILE_COLUMNS.batches).catch(nullWhenNotReady),
        table('enrichment_batch_items', RESEARCH_FILE_COLUMNS.batchItems).catch(nullWhenNotReady),
        table('enrichment_reference_approvals', RESEARCH_FILE_COLUMNS.approvals).catch(nullWhenNotReady),
      ]);
      return mapResearchFileRows({
        switches: switches.data,
        members,
        files,
        recordings,
        enrichments,
        acquisitions,
        packages,
        parts,
        batches,
        items,
        approvals,
        membershipId: this.scope.membershipId,
      });
    } catch (error) {
      if (error instanceof AccessError) {
        throw new ResearchFileError(error.code === 'session_expired' ? 'session_expired' : error.code === 'network' ? 'network' : 'failed');
      }
      throw error;
    }
  }

  async reserve(file: NewResearchFile): Promise<string> {
    const id = this.newId();
    await this.write({
      entity: 'research_file',
      kind: 'create',
      id,
      values: {
        file_kind: file.kind,
        sha256: file.sha256,
        byte_size: file.byteSize,
        mime_type: file.mimeType,
        source_type: file.source,
        replaces_file_id: file.replacesFileId,
        reference_image_id: file.referenceImageId,
        mapper_variant: file.mapperVariant,
        row_count: file.rowCount,
        image_width_px: file.widthPx,
        image_height_px: file.heightPx,
        validation_status: file.validation,
        processing_status: file.processing,
        uploaded_by_member_id: this.scope.membershipId,
        recording_ids: [...file.recordingIds],
      },
    });
    return id;
  }

  async upload(
    file: Pick<ResearchFile, 'id' | 'kind' | 'mimeType'>,
    bytes: Uint8Array,
    options: TransferOptions = {},
  ): Promise<void> {
    const { status, code } = await this.uploader(
      { bucket: bucketOf(file.kind), path: this.pathOf(file), mimeType: file.mimeType },
      bytes,
      options,
    );
    if (status < 200 || status > 299) throw new ResearchFileError(classifyStorageError(status, code));
  }

  async download(
    file: Pick<ResearchFile, 'id' | 'kind'>,
    options: { signal?: AbortSignal | undefined } = {},
  ): Promise<Uint8Array> {
    return this.downloadObject(bucketOf(file.kind), file, options);
  }

  private async downloadObject(
    bucket: string,
    file: { id: string },
    options: { signal?: AbortSignal | undefined },
  ): Promise<Uint8Array> {
    const { data, error } = await this.client.storage
      .from(bucket)
      .download(this.pathOf(file), {}, options.signal === undefined ? {} : { signal: options.signal });
    if (error) {
      if (options.signal?.aborted === true) throw new ResearchFileError('cancelled');
      const { code } = error as { code?: unknown };
      throw new ResearchFileError(
        classifyStorageError(error.status ?? 0, typeof code === 'string' ? code : (error.statusCode ?? '')),
      );
    }
    return new Uint8Array(await data.arrayBuffer());
  }

  async update(file: ResearchFile, patch: ResearchFilePatch): Promise<void> {
    const values: Record<string, unknown> = {
      upload_status: patch.uploadStatus ?? file.uploadStatus,
      validation_status: patch.validation ?? file.validation,
      processing_status: patch.processing ?? file.processing,
      archived: patch.archived ?? file.archivedAt !== null,
    };
    // המעלה נשלח/ת רק בהשלמת העלאה; אחרת הפונקציה משאירה את הרשום.
    if (patch.takeOver === true) values.uploaded_by_member_id = this.scope.membershipId;
    await this.write({ entity: 'research_file', kind: 'update', id: file.id, version: file.version, values });
  }

  async createEnrichment(enrichment: NewResearchEnrichment): Promise<string> {
    const id = this.newId();
    await this.write({
      entity: 'research_enrichment',
      kind: 'create',
      id,
      values: {
        group_sha256: enrichment.groupSha256,
        member_sha256s: [...enrichment.memberSha256s],
        file_sha256s: [...enrichment.fileSha256s],
        mapper_variant: enrichment.mapperVariant,
        replaces_enrichment_id: enrichment.replacesEnrichmentId,
        stored_by_member_id: this.scope.membershipId,
      },
    });
    return id;
  }

  async recordAcquisition(acquisition: NewResearchAcquisition): Promise<void> {
    await this.write({
      entity: 'research_acquisition',
      kind: 'create',
      id: this.newId(),
      values: {
        source_kind: acquisition.source,
        evidence: acquisition.evidence,
        recording_id: acquisition.recordingId,
        pupil_enrichment_id: acquisition.enrichmentId,
        archive_sha256: acquisition.archiveSha256,
        archive_bytes: acquisition.archiveBytes,
        found_count: acquisition.foundCount,
        stored_count: acquisition.storedCount,
        already_stored_count: acquisition.alreadyStoredCount,
        failed_count: acquisition.failedCount,
        outcome: acquisition.outcome,
        reason_code: acquisition.reasonCode,
        acquired_by_member_id: this.scope.membershipId,
      },
    });
  }

  async updateEnrichment(
    enrichment: ResearchEnrichment,
    patch: { fileSha256s?: readonly string[]; archived?: boolean },
  ): Promise<void> {
    await this.write({
      entity: 'research_enrichment',
      kind: 'update',
      id: enrichment.id,
      version: enrichment.version,
      values: {
        file_sha256s: [...(patch.fileSha256s ?? enrichment.fileSha256s)],
        archived: patch.archived ?? enrichment.archivedAt !== null,
      },
    });
  }

  async createBatch({ enrichmentIds, discoveredCount }: NewEnrichmentBatch): Promise<string> {
    const id = this.newId();
    await this.write({
      entity: 'enrichment_batch',
      kind: 'create',
      id,
      values: {
        discovered_count: discoveredCount,
        started_by_member_id: this.scope.membershipId,
        items: enrichmentIds.map((enrichmentId) => ({ id: this.newId(), pupil_enrichment_id: enrichmentId })),
      },
    });
    return id;
  }

  async cancelBatch(batch: EnrichmentBatch): Promise<void> {
    await this.write({ entity: 'enrichment_batch', kind: 'update', id: batch.id, version: batch.version, values: { cancelled: true } });
  }

  async updateBatchItem(item: Pick<EnrichmentBatchItem, 'id' | 'version'>, patch: EnrichmentItemPatch): Promise<void> {
    await this.write({
      entity: 'enrichment_batch_item',
      kind: 'update',
      id: item.id,
      version: item.version,
      values: {
        item_status: patch.status,
        retry_after_seconds: patch.retryAfterSeconds ?? null,
        archive_sha256: patch.archiveSha256 ?? null,
        archive_bytes: patch.archiveBytes ?? null,
        group_sha256: patch.groupSha256 ?? null,
        enrichment_id: patch.enrichmentId ?? null,
        candidate_enrichment_id: patch.candidateEnrichmentId ?? null,
        result: patch.result ?? null,
        reason_code: patch.reasonCode ?? null,
        recording_count: patch.recordingCount ?? null,
        unmatched_count: patch.unmatchedCount ?? null,
        parser_version: patch.parserVersion ?? null,
        decision: patch.decision ?? null,
      },
    });
  }

  async approveReference(input: NewEnrichmentReferenceApproval): Promise<void> {
    await this.write({
      entity: 'enrichment_reference_approval',
      kind: 'create',
      id: this.newId(),
      values: {
        export_image_sha256: input.exportImageSha256,
        image_width_px: input.widthPx,
        image_height_px: input.heightPx,
        revision: input.revision,
        reference_image_id: input.referenceImageId,
        decided_by_member_id: this.scope.membershipId,
      },
    });
  }

  async reservePackage(input: NewBookPackage): Promise<string> {
    const id = this.newId();
    await this.write({
      entity: 'book_package',
      kind: 'create',
      id,
      values: {
        edition_id: input.editionId,
        source_type: input.source,
        content_sha256: input.contentSha256,
        reference_image_ids: [...input.referenceImageIds],
        archive_count: input.archives.length,
        parts: input.archives.flatMap((archive, archiveIndex) =>
          archive.parts.map((part, partIndex) => ({
            id: this.newId(),
            archive_number: archiveIndex + 1,
            archive_sha256: archive.sha256,
            archive_byte_size: archive.byteSize,
            part_number: partIndex + 1,
            part_count: archive.parts.length,
            sha256: part.sha256,
            byte_size: part.byteSize,
          })),
        ),
      },
    });
    return id;
  }

  async uploadPart(part: Pick<BookPackagePart, 'id'>, bytes: Uint8Array, options: TransferOptions = {}): Promise<void> {
    const { status, code } = await this.uploader(
      { bucket: PACKAGE_BUCKET, path: this.pathOf(part), mimeType: 'application/octet-stream' },
      bytes,
      options,
    );
    if (status < 200 || status > 299) throw new ResearchFileError(classifyStorageError(status, code));
  }

  downloadPart(
    part: Pick<BookPackagePart, 'id'>,
    options: { signal?: AbortSignal | undefined } = {},
  ): Promise<Uint8Array> {
    return this.downloadObject(PACKAGE_BUCKET, part, options);
  }

  async updatePart(part: BookPackagePart, status: 'stored' | 'missing'): Promise<void> {
    await this.write({
      entity: 'book_package_part',
      kind: 'update',
      id: part.id,
      version: part.version,
      values: { upload_status: status },
    });
  }

  async updatePackage(entry: BookPackage, patch: { complete?: true; archived?: boolean }): Promise<void> {
    await this.write({
      entity: 'book_package',
      kind: 'update',
      id: entry.id,
      version: entry.version,
      values: {
        package_status: patch.complete === true ? 'complete' : entry.status,
        archived: patch.archived ?? entry.archivedAt !== null,
      },
    });
  }

  /** הנתיב שהמסד קובע (`research_files_path_valid`): מזהה המחקר ומזהה הקובץ בלבד. */
  private pathOf(file: { id: string }): string {
    return `${this.scope.studyId}/${file.id}`;
  }

  private async write(operation: Record<string, unknown>): Promise<void> {
    const { error, status } = await this.client.rpc(SAVE_FUNCTION, {
      p_study_id: this.scope.studyId,
      p_operations: [operation],
    });
    if (error) throw new ResearchFileError(classifyRegistryError(error, status));
  }
}

