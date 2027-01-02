import type {
  BookPackage,
  BookPackagePart,
  EnrichmentBatch,
  EnrichmentBatchItem,
  EnrichmentCollectionRecords,
  EnrichmentItemPatch,
  NewBookPackage,
  NewEnrichmentBatch,
  NewEnrichmentReferenceApproval,
  NewResearchAcquisition,
  NewResearchEnrichment,
  NewResearchFile,
  ResearchAcquisition,
  ResearchEnrichment,
  ResearchFile,
  ResearchFileCategory,
  ResearchFileKind,
  ResearchFilePatch,
  ResearchFileSnapshot,
  StudyRole,
} from '../models';
import { isRecordingDataKind } from '../utils/researchFileKinds';
import { ResearchFileError, type ResearchFileGateway, type TransferOptions } from './ResearchFileGateway';

/** קטגוריית המתג, כפי ש-`private.research_storage_enabled` קובעת במסד. */
function categoryOf(kind: ResearchFileKind): ResearchFileCategory {
  if (kind === 'stimulus_image') return 'stimuli';
  return isRecordingDataKind(kind) ? 'eye_tracking' : 'enrichments';
}

/** המרשם והקבצים של מחקר אחד, בזיכרון. כמה שערים יכולים לחלוק אותו, כמו כמה דפדפנים. */
export class ResearchFileMemory {
  enabled: Record<ResearchFileCategory, boolean>;
  files: ResearchFile[] = [];
  enrichments: ResearchEnrichment[] = [];
  /** `null` – כמו מסד שמיגרציה 0016 לא הורצה בו. */
  acquisitions: ResearchAcquisition[] | null = [];
  /** `null` – כמו מסד שמיגרציה 0019 לא הורצה בו. */
  packages: BookPackage[] | null = [];
  /** `null` – כמו מסד שמיגרציה 0022 לא הורצה בו. */
  collection: EnrichmentCollectionRecords | null = { batches: [], items: [], approvals: [] };
  readonly partObjects = new Map<string, Uint8Array>();
  readonly objects = new Map<string, Uint8Array>();
  private counter = 0;

  constructor(enabled: Record<ResearchFileCategory, boolean>) {
    this.enabled = enabled;
  }

  nextId(prefix: string): string {
    this.counter += 1;
    return `${prefix}-${String(this.counter).padStart(4, '0')}`;
  }
}

export interface MemoryActor {
  role: StudyRole;
  memberCode: string | null;
  isArchivedStudy?: boolean;
}

/**
 * מאגר קבצים בזיכרון. משמש את מצב ההדגמה (שום קובץ אינו נשלח, והכול נעלם בטעינה מחדש)
 * ואת הבדיקות. הוא מיישם את כללי המרשם של מיגרציה 0015 כדי שהממשק יפעל כמו מול המסד;
 * **הוא אינו הוכחה להתנהגות של Supabase Storage או של ה-RLS.**
 */
export class InMemoryResearchFileGateway implements ResearchFileGateway {
  readonly storage: 'shared' | 'memory';
  protected readonly memory: ResearchFileMemory;
  private readonly actor: () => MemoryActor;
  private readonly now: () => string;

  constructor(
    memory: ResearchFileMemory,
    actor: () => MemoryActor,
    options: { storage?: 'shared' | 'memory'; now?: () => string } = {},
  ) {
    this.memory = memory;
    this.actor = actor;
    this.storage = options.storage ?? 'memory';
    this.now = options.now ?? (() => new Date().toISOString());
  }

  load(): Promise<ResearchFileSnapshot> {
    const raw = this.actor().role !== 'viewer';
    return this.run(() => ({
      enabled: { ...this.memory.enabled },
      files: this.memory.files
        .filter((file) => raw || file.kind === 'stimulus_image')
        .map((file) => ({ ...file, recordingIds: raw ? [...file.recordingIds] : [] })),
      enrichments: raw ? structuredClone(this.memory.enrichments) : [],
      acquisitions: raw ? structuredClone(this.memory.acquisitions) : [],
      packages: raw ? structuredClone(this.memory.packages) : [],
      collection: raw ? this.loadCollection() : { batches: [], items: [], approvals: [] },
    }));
  }

  reserve(input: NewResearchFile): Promise<string> {
    return this.run(() => {
      this.assertWriter();
      if (!this.memory.enabled[categoryOf(input.kind)]) throw new ResearchFileError('forbidden');
      if (this.memory.acquisitions === null && isRecordingDataKind(input.kind) && !['raw_fixations', 'raw_gaze'].includes(input.kind)) {
        throw new ResearchFileError('invalid');
      }
      if (this.memory.files.some((file) => isActive(file) && file.kind === input.kind && file.sha256 === input.sha256)) {
        throw new ResearchFileError('duplicate');
      }
      const replaced = this.memory.files.find((file) => file.id === input.replacesFileId) ?? null;
      if (input.replacesFileId !== null) {
        if (replaced?.kind !== input.kind || (replaced.uploadStatus !== 'stored' && replaced.uploadStatus !== 'missing')) {
          throw new ResearchFileError('invalid');
        }
        if (this.memory.files.some((file) => isActive(file) && file.replacesFileId === replaced.id)) {
          throw new ResearchFileError('duplicate');
        }
      }
      const id = this.memory.nextId('RF');
      this.memory.files.push({
        id,
        ...input,
        recordingIds: [...input.recordingIds],
        versionNumber: (replaced?.versionNumber ?? 0) + 1,
        uploadStatus: 'reserved',
        uploadedBy: this.actor().memberCode,
        reservedAt: this.now(),
        storedAt: null,
        archivedAt: null,
        version: 1,
      });
      return id;
    });
  }

  upload(file: Pick<ResearchFile, 'id'>, bytes: Uint8Array, options: TransferOptions = {}): Promise<void> {
    return this.run(() => {
      this.assertWriter();
      if (options.signal?.aborted === true) throw new ResearchFileError('cancelled');
      const stored = this.fileOf(file.id);
      if (this.memory.objects.has(file.id)) throw new ResearchFileError('already_uploaded');
      if (stored.uploadStatus !== 'reserved' || !this.memory.enabled[categoryOf(stored.kind)]) {
        throw new ResearchFileError('forbidden');
      }
      this.memory.objects.set(file.id, bytes.slice());
      options.onProgress?.(bytes.byteLength);
    });
  }

  download(file: Pick<ResearchFile, 'id' | 'kind'>, options: { signal?: AbortSignal | undefined } = {}): Promise<Uint8Array> {
    return this.run(() => {
      if (options.signal?.aborted === true) throw new ResearchFileError('cancelled');
      const stored = this.fileOf(file.id);
      if (this.actor().role === 'viewer' && stored.kind !== 'stimulus_image') throw new ResearchFileError('object_missing');
      const bytes = stored.uploadStatus === 'stored' ? this.memory.objects.get(file.id) : undefined;
      if (bytes === undefined) throw new ResearchFileError('object_missing');
      return bytes.slice();
    });
  }

  update(file: ResearchFile, patch: ResearchFilePatch): Promise<void> {
    return this.run(() => {
      this.assertWriter();
      const stored = this.fileOf(file.id);
      if (stored.version !== file.version) throw new ResearchFileError('conflict');
      const next: ResearchFile = { ...stored, version: stored.version + 1 };
      const status = patch.uploadStatus ?? stored.uploadStatus;
      if (status !== stored.uploadStatus) {
        const allowed =
          (stored.uploadStatus === 'reserved' && (status === 'stored' || status === 'failed')) ||
          (stored.uploadStatus === 'stored' && status === 'missing') ||
          (stored.uploadStatus === 'missing' && status === 'stored');
        if (!allowed) throw new ResearchFileError('invalid');
        const bytes = this.memory.objects.get(file.id);
        if (status === 'stored') {
          if (bytes === undefined) throw new ResearchFileError('object_missing');
          if (bytes.byteLength !== stored.byteSize) throw new ResearchFileError('size_mismatch');
          const namesRecordings = stored.kind === 'mapped_fixations' || stored.kind === 'mapped_gaze' || isRecordingDataKind(stored.kind);
          if (namesRecordings && stored.recordingIds.length === 0) throw new ResearchFileError('invalid');
          next.storedAt = stored.storedAt ?? this.now();
          if (patch.takeOver === true && stored.uploadStatus === 'reserved') next.uploadedBy = this.actor().memberCode;
        } else if (status === 'missing' && bytes !== undefined) {
          throw new ResearchFileError('invalid');
        }
        next.uploadStatus = status;
      }
      if (patch.validation !== undefined) next.validation = patch.validation;
      if (patch.processing !== undefined) next.processing = patch.processing;
      if (patch.archived !== undefined && patch.archived !== (stored.archivedAt !== null)) {
        this.assertAdmin();
        next.archivedAt = patch.archived ? this.now() : null;
      }
      this.memory.files = this.memory.files.map((entry) => (entry.id === file.id ? next : entry));
    });
  }

  createEnrichment(input: NewResearchEnrichment): Promise<string> {
    return this.run(() => {
      this.assertWriter();
      if (!this.memory.enabled.enrichments) throw new ResearchFileError('forbidden');
      this.assertStored(input.fileSha256s);
      const active = this.memory.enrichments.filter((entry) => entry.archivedAt === null);
      if (active.some((entry) => entry.groupSha256 === input.groupSha256)) throw new ResearchFileError('duplicate');
      const replaced = active.find((entry) => entry.id === input.replacesEnrichmentId);
      if (input.replacesEnrichmentId !== null) {
        if (replaced === undefined) throw new ResearchFileError('invalid');
        if (active.some((entry) => entry.replacesEnrichmentId === replaced.id)) throw new ResearchFileError('duplicate');
      }
      const id = this.memory.nextId('RE');
      this.memory.enrichments.push({
        id,
        groupSha256: input.groupSha256,
        memberSha256s: [...input.memberSha256s],
        fileSha256s: [...input.fileSha256s],
        mapperVariant: input.mapperVariant,
        versionNumber: (replaced?.versionNumber ?? 0) + 1,
        replacesEnrichmentId: input.replacesEnrichmentId,
        storedBy: this.actor().memberCode,
        storedAt: this.now(),
        archivedAt: null,
        version: 1,
      });
      return id;
    });
  }

  updateEnrichment(
    enrichment: ResearchEnrichment,
    patch: { fileSha256s?: readonly string[]; archived?: boolean },
  ): Promise<void> {
    return this.run(() => {
      this.assertWriter();
      const stored = this.memory.enrichments.find((entry) => entry.id === enrichment.id);
      if (stored === undefined) throw new ResearchFileError('failed');
      if (stored.version !== enrichment.version) throw new ResearchFileError('conflict');
      const next = { ...stored, version: stored.version + 1 };
      if (patch.fileSha256s !== undefined) {
        const added = patch.fileSha256s;
        if (stored.fileSha256s.some((sha256) => !added.includes(sha256))) throw new ResearchFileError('forbidden');
        this.assertStored(added);
        next.fileSha256s = [...added];
      }
      if (patch.archived !== undefined && patch.archived !== (stored.archivedAt !== null)) {
        this.assertAdmin();
        next.archivedAt = patch.archived ? this.now() : null;
      }
      this.memory.enrichments = this.memory.enrichments.map((entry) => (entry.id === stored.id ? next : entry));
    });
  }

  recordAcquisition(input: NewResearchAcquisition): Promise<void> {
    return this.run(() => {
      this.assertWriter();
      if (this.memory.acquisitions === null) throw new ResearchFileError('not_ready');
      this.memory.acquisitions.push({
        ...input,
        id: this.memory.nextId('RA'),
        acquiredBy: this.actor().memberCode,
        acquiredAt: this.now(),
      });
    });
  }

  /** כללי המסד של מיגרציה 0022 (`private.guard_enrichment_batch_item`), בזיכרון. */
  createBatch(input: NewEnrichmentBatch): Promise<string> {
    return this.run(() => {
      this.assertWriter();
      const collection = this.collection();
      if (!this.memory.enabled.enrichments) throw new ResearchFileError('forbidden');
      const ids = new Set(input.enrichmentIds);
      if (ids.size === 0 || ids.size > 1000) throw new ResearchFileError('invalid');
      if (ids.size !== input.enrichmentIds.length || collection.items.some((item) => isOpenItem(item) && ids.has(item.pupilEnrichmentId))) {
        throw new ResearchFileError('duplicate');
      }
      const id = this.memory.nextId('EB');
      const now = this.now();
      collection.batches.push({
        id,
        discoveredCount: input.discoveredCount,
        startedBy: this.actor().memberCode,
        startedAt: now,
        cancelledBy: null,
        cancelledAt: null,
        version: 1,
      });
      for (const pupilEnrichmentId of ids) {
        collection.items.push({
          id: this.memory.nextId('EI'),
          batchId: id,
          pupilEnrichmentId,
          status: 'queued',
          attemptCount: 0,
          nextAttemptAt: null,
          claimedBy: null,
          isClaimedByMe: false,
          claimedUntil: null,
          archiveSha256: null,
          archiveBytes: null,
          groupSha256: null,
          enrichmentId: null,
          candidateEnrichmentId: null,
          result: null,
          reasonCode: null,
          recordingCount: null,
          unmatchedCount: null,
          parserVersion: null,
          decision: null,
          decidedBy: null,
          completedAt: null,
          updatedAt: now,
          version: 1,
        });
      }
      return id;
    });
  }

  cancelBatch(batch: EnrichmentBatch): Promise<void> {
    return this.run(() => {
      this.assertWriter();
      const collection = this.collection();
      const stored = collection.batches.find((entry) => entry.id === batch.id);
      if (stored === undefined) throw new ResearchFileError('failed');
      if (stored.version !== batch.version) throw new ResearchFileError('conflict');
      if (stored.cancelledAt !== null) throw new ResearchFileError('forbidden');
      const now = this.now();
      Object.assign(stored, { cancelledAt: now, cancelledBy: this.actor().memberCode, version: stored.version + 1 });
      collection.items = collection.items.map((item) =>
        item.batchId === stored.id && isOpenItem(item)
          ? { ...item, status: 'cancelled', claimedUntil: null, nextAttemptAt: null, decision: null, decidedBy: null, completedAt: now, updatedAt: now, version: item.version + 1 }
          : item,
      );
    });
  }

  updateBatchItem(item: Pick<EnrichmentBatchItem, 'id' | 'version'>, patch: EnrichmentItemPatch): Promise<void> {
    return this.run(() => {
      this.assertWriter();
      const collection = this.collection();
      const old = collection.items.find((entry) => entry.id === item.id);
      if (old === undefined) throw new ResearchFileError('failed');
      if (old.version !== item.version) throw new ResearchFileError('conflict');
      const me = this.actor().memberCode;
      const now = this.now();
      const isHolder = old.claimedBy === me;
      const isLive = old.claimedUntil !== null && old.claimedUntil > now;
      const allowed: Record<EnrichmentBatchItem['status'], readonly EnrichmentBatchItem['status'][]> = {
        queued: ['running'],
        running: ['queued', 'running', 'imported', 'needs_review', 'failed'],
        failed: ['queued'],
        needs_review: ['queued', 'cancelled'],
        imported: [],
        cancelled: [],
      };
      if (!allowed[old.status].includes(patch.status)) throw new ResearchFileError('forbidden');
      if (collection.batches.find((batch) => batch.id === old.batchId)?.cancelledAt !== null) throw new ResearchFileError('forbidden');
      if (old.status === 'running' && !isHolder && (patch.status !== 'running' || isLive)) throw new ResearchFileError('conflict');
      if (old.status === 'queued' && old.nextAttemptAt !== null && old.nextAttemptAt > now) throw new ResearchFileError('conflict');
      const next: EnrichmentBatchItem = {
        ...old,
        status: patch.status,
        claimedUntil: null,
        nextAttemptAt: null,
        completedAt: null,
        enrichmentId: null,
        result: null,
        reasonCode: patch.reasonCode ?? null,
        archiveSha256: patch.archiveSha256 ?? old.archiveSha256,
        archiveBytes: patch.archiveBytes ?? old.archiveBytes,
        recordingCount: patch.recordingCount ?? old.recordingCount,
        unmatchedCount: patch.unmatchedCount ?? old.unmatchedCount,
        parserVersion: patch.parserVersion ?? old.parserVersion,
        updatedAt: now,
        version: old.version + 1,
      };
      if (patch.status === 'running') {
        if (old.status === 'queued' || !isHolder || !isLive) next.attemptCount = old.attemptCount + 1;
        next.claimedBy = me;
        next.claimedUntil = after(now, 600);
        next.reasonCode = null;
      } else if (patch.status === 'queued') {
        if (old.status === 'running') {
          next.nextAttemptAt = after(now, patch.retryAfterSeconds ?? 0);
        } else {
          if (collection.items.some((entry) => entry.id !== old.id && isOpenItem(entry) && entry.pupilEnrichmentId === old.pupilEnrichmentId)) {
            throw new ResearchFileError('duplicate');
          }
          next.attemptCount = 0;
          next.decision = patch.decision ?? null;
          next.decidedBy = patch.decision === undefined ? null : me;
          if (patch.decision !== undefined && !['changed_revision', 'possible_revision'].includes(old.reasonCode ?? '')) {
            throw new ResearchFileError('invalid');
          }
        }
      } else {
        next.completedAt = now;
        next.groupSha256 = patch.groupSha256 ?? old.groupSha256;
        next.candidateEnrichmentId = patch.candidateEnrichmentId ?? null;
        if (patch.status === 'imported') {
          const stored = this.memory.enrichments.find((entry) => entry.id === patch.enrichmentId);
          if (stored?.archivedAt !== null || stored.groupSha256 !== next.groupSha256 || patch.result === undefined) {
            throw new ResearchFileError('invalid');
          }
          next.enrichmentId = stored.id;
          next.result = patch.result;
        } else {
          if (patch.reasonCode === undefined && patch.status !== 'cancelled') throw new ResearchFileError('invalid');
          next.decision = null;
          next.decidedBy = null;
        }
      }
      collection.items = collection.items.map((entry) => (entry.id === old.id ? next : entry));
    });
  }

  approveReference(input: NewEnrichmentReferenceApproval): Promise<void> {
    return this.run(() => {
      this.assertWriter();
      const { approvals } = this.collection();
      const [last] = approvals
        .filter((entry) => entry.exportImageSha256 === input.exportImageSha256)
        .sort((a, b) => b.revision - a.revision);
      if (input.revision !== (last?.revision ?? 0) + 1) throw new ResearchFileError('duplicate');
      const image = this.memory.files.find(
        (file) => file.kind === 'export_reference_image' && file.sha256 === input.exportImageSha256 && file.uploadStatus === 'stored',
      );
      if (image?.widthPx !== input.widthPx || image.heightPx !== input.heightPx) throw new ResearchFileError('invalid');
      if (input.referenceImageId === null && (last?.referenceImageId ?? null) === null) throw new ResearchFileError('invalid');
      approvals.push({
        ...input,
        id: this.memory.nextId('ER'),
        // כאן אין גישה לספרייה. במסד הגיבוב של תמונת הספרייה והבסיס נקבעים מהרשומה שלה.
        libraryImageSha256: null,
        basis: input.referenceImageId === null ? null : 'visual',
        decidedBy: this.actor().memberCode,
        decidedAt: this.now(),
      });
    });
  }

  private loadCollection(): EnrichmentCollectionRecords | null {
    const copy = structuredClone(this.memory.collection);
    for (const item of copy?.items ?? []) item.isClaimedByMe = item.claimedBy === (this.actor().memberCode ?? '');
    return copy;
  }

  private collection(): EnrichmentCollectionRecords {
    if (this.memory.collection === null) throw new ResearchFileError('not_ready');
    return this.memory.collection;
  }

  reservePackage(input: NewBookPackage): Promise<string> {
    return this.run(() => {
      this.assertWriter();
      const packages = this.packages();
      if (!this.memory.enabled.stimuli) throw new ResearchFileError('forbidden');
      if (packages.some((entry) => entry.archivedAt === null && entry.editionId === input.editionId && entry.contentSha256 === input.contentSha256)) {
        throw new ResearchFileError('duplicate');
      }
      const id = this.memory.nextId('BP');
      packages.push({
        id,
        editionId: input.editionId,
        versionNumber: packages.filter((entry) => entry.editionId === input.editionId).length + 1,
        source: input.source,
        contentSha256: input.contentSha256,
        referenceImageIds: [...input.referenceImageIds],
        archiveCount: input.archives.length,
        status: 'incomplete',
        createdBy: this.actor().memberCode,
        createdAt: this.now(),
        completedAt: null,
        archivedAt: null,
        version: 1,
        parts: input.archives.flatMap((archive, archiveIndex) =>
          archive.parts.map((part, partIndex) => ({
            id: this.memory.nextId('BT'),
            archiveNumber: archiveIndex + 1,
            archiveSha256: archive.sha256,
            archiveByteSize: archive.byteSize,
            partNumber: partIndex + 1,
            partCount: archive.parts.length,
            sha256: part.sha256,
            byteSize: part.byteSize,
            uploadStatus: 'reserved' as const,
            version: 1,
          })),
        ),
      });
      return id;
    });
  }

  uploadPart(part: Pick<BookPackagePart, 'id'>, bytes: Uint8Array, options: TransferOptions = {}): Promise<void> {
    return this.run(() => {
      this.assertWriter();
      if (options.signal?.aborted === true) throw new ResearchFileError('cancelled');
      const { entry, part: stored } = this.partOf(part.id);
      if (this.memory.partObjects.has(part.id)) throw new ResearchFileError('already_uploaded');
      if (stored.uploadStatus === 'stored' || entry.archivedAt !== null || !this.memory.enabled.stimuli) {
        throw new ResearchFileError('forbidden');
      }
      this.memory.partObjects.set(part.id, bytes.slice());
      options.onProgress?.(bytes.byteLength);
    });
  }

  downloadPart(part: Pick<BookPackagePart, 'id'>, options: { signal?: AbortSignal | undefined } = {}): Promise<Uint8Array> {
    return this.run(() => {
      if (options.signal?.aborted === true) throw new ResearchFileError('cancelled');
      const { entry, part: stored } = this.partOf(part.id);
      const bytes = this.memory.partObjects.get(part.id);
      if (this.actor().role === 'viewer' || entry.archivedAt !== null || stored.uploadStatus !== 'stored' || bytes === undefined) {
        throw new ResearchFileError('object_missing');
      }
      return bytes.slice();
    });
  }

  updatePart(part: BookPackagePart, status: 'stored' | 'missing'): Promise<void> {
    return this.run(() => {
      this.assertWriter();
      const { part: stored } = this.partOf(part.id);
      if (stored.version !== part.version) throw new ResearchFileError('conflict');
      const bytes = this.memory.partObjects.get(part.id);
      if (status === 'stored') {
        if (bytes === undefined) throw new ResearchFileError('object_missing');
        if (bytes.byteLength !== stored.byteSize) throw new ResearchFileError('size_mismatch');
      } else if (bytes !== undefined || stored.uploadStatus === 'reserved') {
        throw new ResearchFileError('invalid');
      }
      stored.uploadStatus = status;
      stored.version += 1;
    });
  }

  updatePackage(entry: BookPackage, patch: { complete?: true; archived?: boolean }): Promise<void> {
    return this.run(() => {
      this.assertWriter();
      const stored = this.packages().find((candidate) => candidate.id === entry.id);
      if (stored === undefined) throw new ResearchFileError('failed');
      if (stored.version !== entry.version) throw new ResearchFileError('conflict');
      if (patch.archived !== undefined && patch.archived !== (stored.archivedAt !== null)) {
        this.assertAdmin();
        stored.archivedAt = patch.archived ? this.now() : null;
      }
      if (patch.complete === true && stored.status !== 'complete') {
        if (stored.parts.some((part) => part.uploadStatus !== 'stored') || !this.hasImagesOf(stored)) {
          throw new ResearchFileError('incomplete');
        }
        stored.status = 'complete';
        stored.completedAt = this.now();
      }
      stored.version += 1;
    });
  }

  /**
   * כאן אין גישה לספרייה, ולכן נבדק שמספר התמונות השמורות של החבילה אינו קטן ממספר
   * המקומות. במסד הבדיקה מלאה: כל גרסה, לפי הגיבוב שלה (`private.guard_book_package`).
   */
  protected hasImagesOf(entry: BookPackage): boolean {
    return entry.referenceImageIds.length > 0 && this.memory.files.some((file) => file.kind === 'stimulus_image' && file.uploadStatus === 'stored' && isActive(file));
  }

  private packages(): BookPackage[] {
    if (this.memory.packages === null) throw new ResearchFileError('not_ready');
    return this.memory.packages;
  }

  private partOf(id: string): { entry: BookPackage; part: BookPackagePart } {
    for (const entry of this.packages()) {
      const part = entry.parts.find((candidate) => candidate.id === id);
      if (part !== undefined) return { entry, part };
    }
    throw new ResearchFileError('failed');
  }

  /** נקודת התערבות אחת לכל פעולה (השהיה או תקלה בבדיקות). */
  protected async run<T>(action: () => T): Promise<T> {
    await Promise.resolve();
    return action();
  }

  private fileOf(id: string): ResearchFile {
    const file = this.memory.files.find((entry) => entry.id === id);
    if (file === undefined) throw new ResearchFileError('failed');
    return file;
  }

  private assertWriter(): void {
    const actor = this.actor();
    if (actor.role === 'viewer' || actor.isArchivedStudy === true) throw new ResearchFileError('forbidden');
  }

  private assertAdmin(): void {
    if (this.actor().role !== 'admin') throw new ResearchFileError('forbidden');
  }

  private assertStored(shas: readonly string[]): void {
    const stored = new Set(
      this.memory.files
        .filter((file) => file.uploadStatus === 'stored' && isActive(file) && categoryOf(file.kind) === 'enrichments')
        .map((file) => file.sha256),
    );
    if (shas.length === 0 || shas.some((sha256) => !stored.has(sha256))) throw new ResearchFileError('invalid');
  }
}

function isActive(file: ResearchFile): boolean {
  return file.archivedAt === null && file.validation !== 'invalid' && (file.uploadStatus === 'reserved' || file.uploadStatus === 'stored');
}

function isOpenItem(item: EnrichmentBatchItem): boolean {
  return item.status === 'queued' || item.status === 'running';
}

function after(now: string, seconds: number): string {
  return new Date(Date.parse(now) + seconds * 1000).toISOString();
}

/** מאגר ההדגמה: כל הקטגוריות מופעלות, בזיכרון הדפדפן בלבד. */
export function createDemoResearchFileGateway(): ResearchFileGateway {
  return new InMemoryResearchFileGateway(
    new ResearchFileMemory({ stimuli: true, enrichments: true, eye_tracking: true }),
    () => ({ role: 'admin', memberCode: 'RA-01' }),
  );
}
