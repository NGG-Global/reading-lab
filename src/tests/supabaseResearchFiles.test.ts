import { afterEach, describe, expect, it, vi } from 'vitest';
import type { NewResearchFile, ResearchFile } from '../models';
import { createObjectUploader } from '../repositories/storageUpload';
import {
  classifyRegistryError,
  classifyStorageError,
  SupabaseResearchFileGateway,
} from '../repositories/SupabaseResearchFileGateway';
import { createFakeSupabase, failure, tableResponder, type Responder } from './fakeSupabase';

/** הבקשות שהאפליקציה שולחת לשירותי Supabase. הבדיקות מדומות ואינן מוכיחות את ההרשאות בשרת. */

const SCOPE = { studyId: 'study-a', membershipId: 'member-1', role: 'researcher' } as const;

const FILE_ROW = {
  id: 'file-1',
  study_id: 'study-a',
  file_kind: 'mapped_fixations',
  sha256: 'a'.repeat(64),
  byte_size: 12,
  mime_type: 'text/csv',
  source_type: 'pupil_enrichment_export',
  version_number: 1,
  replaces_file_id: null,
  reference_image_id: null,
  mapper_variant: 'reference_image',
  row_count: 3,
  image_width_px: null,
  image_height_px: null,
  upload_status: 'stored',
  validation_status: 'valid',
  processing_status: 'processed',
  uploaded_by_member_id: 'member-1',
  reserved_at: '2026-12-23T10:00:00Z',
  stored_at: '2026-12-23T10:01:00Z',
  archived_at: null,
  version: 2,
};

const TABLES = {
  studies: [
    { id: 'study-a', stimulus_storage_enabled: true, enrichment_storage_enabled: false, eye_tracking_storage_enabled: false },
  ],
  study_members: [{ id: 'member-1', study_id: 'study-a', researcher_code: 'RA-01', status: 'active' }],
  research_files: [FILE_ROW, { ...FILE_ROW, id: 'file-2', study_id: 'study-b' }],
  research_file_recordings: [{ id: 'link-1', study_id: 'study-a', file_id: 'file-1', recording_id: 'recording-1' }],
  research_enrichments: [
    {
      id: 'enrichment-1',
      study_id: 'study-a',
      group_sha256: 'b'.repeat(64),
      member_sha256s: ['a'.repeat(64)],
      file_sha256s: ['a'.repeat(64)],
      mapper_variant: 'reference_image',
      version_number: 1,
      replaces_enrichment_id: null,
      stored_by_member_id: 'member-9',
      created_at: '2026-12-23T10:02:00Z',
      archived_at: null,
      version: 1,
    },
  ],
};

function gatewayOver(respond: Responder = tableResponder(TABLES), uploadStatus = { status: 200, code: '' }) {
  const fake = createFakeSupabase(respond);
  const uploader = vi.fn(() => Promise.resolve(uploadStatus));
  const gateway = new SupabaseResearchFileGateway(fake.client, SCOPE, uploader, { newId: () => 'new-file' });
  return { fake, uploader, gateway };
}

const NEW_FILE: NewResearchFile = {
  kind: 'raw_gaze',
  sha256: 'c'.repeat(64),
  byteSize: 5,
  mimeType: 'text/csv',
  source: 'pupil_recording_export',
  replacesFileId: null,
  referenceImageId: null,
  mapperVariant: null,
  rowCount: null,
  widthPx: null,
  heightPx: null,
  recordingIds: ['recording-1'],
  validation: 'unverified',
  processing: 'not_processed',
};

describe('reading the registry', () => {
  it('maps the rows of the study, with researcher codes and switches', async () => {
    const { gateway, fake } = gatewayOver();
    const snapshot = await gateway.load();
    expect(snapshot.enabled).toEqual({ stimuli: true, enrichments: false, eye_tracking: false });
    expect(snapshot.files).toHaveLength(1);
    expect(snapshot.files[0]).toMatchObject({ id: 'file-1', recordingIds: ['recording-1'], uploadedBy: 'RA-01', version: 2 });
    expect(snapshot.enrichments[0]).toMatchObject({ storedBy: null, versionNumber: 1 });
    // הנתיב והמאגר אינם נקראים: האפליקציה בונה אותם מהמזהים.
    expect(fake.calls.map((call) => call.columns).join(' ')).not.toMatch(/object_path|bucket_id|\*/);
  });

  it('reports a database without migration 0015 as not ready', async () => {
    const missingColumn = gatewayOver((call) => (call.table === 'studies' ? failure(400, '42703') : tableResponder(TABLES)(call)));
    await expect(missingColumn.gateway.load()).rejects.toMatchObject({ reason: 'not_ready' });
    const missingTable = gatewayOver((call) =>
      call.table === 'research_files' ? failure(404, 'PGRST205') : tableResponder(TABLES)(call),
    );
    await expect(missingTable.gateway.load()).rejects.toMatchObject({ reason: 'not_ready' });
  });

  it('reads the acquisition history, and works without migration 0016', async () => {
    const row = {
      id: 'acquisition-1',
      study_id: 'study-a',
      source_kind: 'recording_data',
      evidence: 'specification',
      recording_id: 'recording-1',
      pupil_enrichment_id: null,
      archive_sha256: 'd'.repeat(64),
      archive_bytes: 900,
      found_count: 2,
      stored_count: 1,
      already_stored_count: 1,
      failed_count: 0,
      outcome: 'stored',
      reason_code: null,
      acquired_by_member_id: 'member-1',
      created_at: '2026-12-23T10:03:00Z',
    };
    const withHistory = gatewayOver(tableResponder({ ...TABLES, research_acquisitions: [row, { ...row, id: 'b', study_id: 'study-b' }] }));
    expect((await withHistory.gateway.load()).acquisitions).toEqual([
      expect.objectContaining({ id: 'acquisition-1', recordingId: 'recording-1', storedCount: 1, acquiredBy: 'RA-01' }),
    ]);
    const before = gatewayOver((call) =>
      call.table === 'research_acquisitions' ? failure(404, 'PGRST205') : tableResponder(TABLES)(call),
    );
    const snapshot = await before.gateway.load();
    expect(snapshot.acquisitions).toBeNull();
    expect(snapshot.files).toHaveLength(1);
    // כל תקלה אחרת אינה מוצגת כ"לא הותקן".
    const broken = gatewayOver((call) => (call.table === 'research_acquisitions' ? failure(500, '') : tableResponder(TABLES)(call)));
    await expect(broken.gateway.load()).rejects.toBeInstanceOf(Error);
  });

  it('refuses a row with an unknown value', async () => {
    const { gateway } = gatewayOver(tableResponder({ ...TABLES, research_files: [{ ...FILE_ROW, file_kind: 'scene_video' }] }));
    await expect(gateway.load()).rejects.toMatchObject({ reason: 'failed' });
  });
});

describe('writing', () => {
  it('appends an acquisition with codes and counts only', async () => {
    const { gateway, fake } = gatewayOver();
    await gateway.recordAcquisition({
      source: 'recording_data',
      evidence: 'specification',
      recordingId: 'recording-1',
      enrichmentId: null,
      archiveSha256: null,
      archiveBytes: null,
      foundCount: 0,
      storedCount: 0,
      alreadyStoredCount: 0,
      failedCount: 0,
      outcome: 'failed',
      reasonCode: 'rate_limited',
    });
    expect(fake.rpcCalls[0]?.args.p_operations).toEqual([
      {
        entity: 'research_acquisition',
        kind: 'create',
        id: 'new-file',
        values: {
          source_kind: 'recording_data',
          evidence: 'specification',
          recording_id: 'recording-1',
          pupil_enrichment_id: null,
          archive_sha256: null,
          archive_bytes: null,
          found_count: 0,
          stored_count: 0,
          already_stored_count: 0,
          failed_count: 0,
          outcome: 'failed',
          reason_code: 'rate_limited',
          acquired_by_member_id: 'member-1',
        },
      },
    ]);
  });

  it('reserves through save_study_changes, without a location, version or original name', async () => {
    const { gateway, fake } = gatewayOver();
    expect(await gateway.reserve(NEW_FILE)).toBe('new-file');
    expect(fake.rpcCalls).toHaveLength(1);
    expect(fake.rpcCalls[0]).toEqual({
      name: 'save_study_changes',
      args: {
        p_study_id: 'study-a',
        p_operations: [
          {
            entity: 'research_file',
            kind: 'create',
            id: 'new-file',
            values: {
              file_kind: 'raw_gaze',
              sha256: 'c'.repeat(64),
              byte_size: 5,
              mime_type: 'text/csv',
              source_type: 'pupil_recording_export',
              replaces_file_id: null,
              reference_image_id: null,
              mapper_variant: null,
              row_count: null,
              image_width_px: null,
              image_height_px: null,
              validation_status: 'unverified',
              processing_status: 'not_processed',
              uploaded_by_member_id: 'member-1',
              recording_ids: ['recording-1'],
            },
          },
        ],
      },
    });
  });

  it('updates with the version it read and names the uploader only when it completes an upload', async () => {
    const { gateway, fake } = gatewayOver();
    const [file] = (await gateway.load()).files;
    if (!file) throw new Error('file expected');
    await gateway.update(file, { validation: 'invalid' });
    await gateway.update(file, { uploadStatus: 'stored', takeOver: true });
    const values = fake.rpcCalls.map((call) => (call.args.p_operations as { version: number; values: object }[])[0]);
    expect(values[0]).toMatchObject({ version: 2, values: { validation_status: 'invalid', upload_status: 'stored', archived: false } });
    expect(values[0]?.values).not.toHaveProperty('uploaded_by_member_id');
    expect(values[1]?.values).toHaveProperty('uploaded_by_member_id', 'member-1');
  });

  it('uploads to the private bucket of the kind, at the study and file identifiers', async () => {
    const { gateway, uploader } = gatewayOver();
    await gateway.upload({ id: 'new-file', kind: 'raw_gaze', mimeType: 'text/csv' }, new Uint8Array([1]));
    expect(uploader).toHaveBeenCalledWith(
      { bucket: 'study-eye-tracking', path: 'study-a/new-file', mimeType: 'text/csv' },
      new Uint8Array([1]),
      {},
    );
  });

  it('downloads with the session of the member and passes the cancellation on', async () => {
    const { gateway, fake } = gatewayOver();
    const file = { id: 'file-1', kind: 'mapped_fixations' } satisfies Pick<ResearchFile, 'id' | 'kind'>;
    await expect(gateway.download(file)).rejects.toMatchObject({ reason: 'object_missing' });
    const { signal } = new AbortController();
    fake.setDownloadResponder(() => ({
      data: { arrayBuffer: () => Promise.resolve(new Uint8Array([7, 8]).buffer) } as Blob,
      error: null,
    }));
    expect(await gateway.download(file, { signal })).toEqual(new Uint8Array([7, 8]));
    expect(fake.downloads[1]).toEqual({ bucket: 'study-enrichments', path: 'study-a/file-1', signal });
  });
});

describe('book packages (migration 0019)', () => {
  const PACKAGE_ROW = {
    id: 'package-1',
    study_id: 'study-a',
    edition_id: 'edition-1',
    version_number: 1,
    source_type: 'single_zip',
    content_sha256: 'd'.repeat(64),
    reference_image_ids: ['image-1', 'image-2'],
    archive_count: 1,
    package_status: 'incomplete',
    created_by_member_id: 'member-1',
    created_at: '2026-12-26T10:00:00Z',
    completed_at: null,
    archived_at: null,
    version: 1,
  };
  const partRow = (number: number) => ({
    id: `part-${String(number)}`,
    study_id: 'study-a',
    package_id: 'package-1',
    archive_number: 1,
    archive_sha256: 'e'.repeat(64),
    archive_byte_size: 9,
    part_number: number,
    part_count: 2,
    sha256: String(number).repeat(64),
    byte_size: number === 1 ? 6 : 3,
    upload_status: number === 1 ? 'stored' : 'reserved',
    version: number === 1 ? 2 : 1,
  });
  const WITH_PACKAGES = { ...TABLES, book_packages: [PACKAGE_ROW], book_package_parts: [partRow(2), partRow(1)] };

  it('reads the packages with their parts, and works without the migration', async () => {
    const { packages } = await gatewayOver(tableResponder(WITH_PACKAGES)).gateway.load();
    expect(packages).toMatchObject([{ id: 'package-1', editionId: 'edition-1', status: 'incomplete', createdBy: 'RA-01', archivedAt: null }]);
    expect(packages?.[0]?.parts.map((part) => [part.partNumber, part.uploadStatus])).toEqual([[1, 'stored'], [2, 'reserved']]);
    const missing = gatewayOver((call) =>
      call.table?.startsWith('book_package') === true ? failure(404, 'PGRST205') : tableResponder(TABLES)(call),
    );
    const snapshot = await missing.gateway.load();
    expect(snapshot.packages).toBeNull();
    expect(snapshot.files).toHaveLength(1);
  });

  it('registers a package with its parts in one save, without a file name or a path', async () => {
    const { gateway, fake } = gatewayOver();
    await gateway.reservePackage({
      editionId: 'edition-1',
      source: 'single_zip',
      contentSha256: 'd'.repeat(64),
      referenceImageIds: ['image-1'],
      archives: [{ sha256: 'e'.repeat(64), byteSize: 9, parts: [{ sha256: '1'.repeat(64), byteSize: 6 }, { sha256: '2'.repeat(64), byteSize: 3 }] }],
    });
    const operations = fake.rpcCalls[0]?.args.p_operations as { entity: string; kind: string; values: { parts: object[] } }[];
    expect(operations).toHaveLength(1);
    expect(operations[0]).toMatchObject({ entity: 'book_package', kind: 'create', values: { edition_id: 'edition-1', archive_count: 1 } });
    expect(operations[0]?.values.parts).toMatchObject([
      { archive_number: 1, part_number: 1, part_count: 2, byte_size: 6 },
      { archive_number: 1, part_number: 2, part_count: 2, byte_size: 3 },
    ]);
    expect(JSON.stringify(operations)).not.toMatch(/path|bucket|\.zip|file_name/);
  });

  it('sends each part to the private package bucket, and confirms with the version it read', async () => {
    const { gateway, uploader, fake } = gatewayOver(tableResponder(WITH_PACKAGES));
    const entry = (await gateway.load()).packages?.[0];
    const part = entry?.parts[1];
    if (!entry || !part) throw new Error('part expected');
    await gateway.uploadPart(part, new Uint8Array([1, 2, 3]));
    expect(uploader).toHaveBeenCalledWith(
      { bucket: 'study-book-packages', path: 'study-a/part-2', mimeType: 'application/octet-stream' },
      new Uint8Array([1, 2, 3]),
      {},
    );
    await gateway.updatePart(part, 'stored');
    await gateway.updatePackage(entry, { complete: true });
    expect(fake.rpcCalls.map((call) => (call.args.p_operations as object[])[0])).toEqual([
      { entity: 'book_package_part', kind: 'update', id: 'part-2', version: 1, values: { upload_status: 'stored' } },
      { entity: 'book_package', kind: 'update', id: 'package-1', version: 1, values: { package_status: 'complete', archived: false } },
    ]);
    expect(classifyRegistryError({ code: 'RLB01', message: '' }, 400)).toBe('incomplete');
  });
});

describe('error codes', () => {
  it.each([
    [402, '', 'quota'],
    [409, 'KeyAlreadyExists', 'already_uploaded'],
    [400, '409', 'already_uploaded'],
    [413, 'EntityTooLarge', 'too_large'],
    [400, 'InvalidMimeType', 'type_refused'],
    [404, 'NoSuchKey', 'object_missing'],
    [403, 'AccessDenied', 'forbidden'],
    [401, 'InvalidJWT', 'session_expired'],
    [503, 'SlowDown', 'rate_limited'],
    [500, '', 'network'],
  ] as const)('storage %s %s is %s', (status, code, reason) => {
    expect(classifyStorageError(status, code)).toBe(reason);
  });

  it.each([
    ['RLF01', 400, 'object_missing'],
    ['RLF02', 400, 'size_mismatch'],
    ['RLC01', 400, 'conflict'],
    ['23505', 409, 'duplicate'],
    ['23514', 400, 'invalid'],
    ['42501', 403, 'forbidden'],
  ] as const)('registry %s is %s', (code, status, reason) => {
    expect(classifyRegistryError({ code, message: '' }, status)).toBe(reason);
  });
});

class FakeRequest {
  static last: FakeRequest | null = null;
  status = 0;
  responseText = '';
  headers: Record<string, string> = {};
  method = '';
  url = '';
  body: unknown = null;
  upload: { onprogress: ((event: { loaded: number }) => void) | null } = { onprogress: null };
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onabort: (() => void) | null = null;
  constructor() {
    FakeRequest.last = this;
  }
  open(method: string, url: string) {
    this.method = method;
    this.url = url;
  }
  setRequestHeader(name: string, value: string) {
    this.headers[name] = value;
  }
  send(body: unknown) {
    this.body = body;
  }
  abort() {
    this.onabort?.();
  }
}

describe('the upload request', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    FakeRequest.last = null;
  });
  const TARGET = { bucket: 'study-stimuli', path: 'study-a/file-1', mimeType: 'image/png' };
  const upload = async (options = {}, token: string | null = 'synthetic-token') => {
    vi.stubGlobal('XMLHttpRequest', FakeRequest);
    const uploader = createObjectUploader(
      { url: 'https://synthetic.supabase.co', publishableKey: 'sb_publishable_synthetic' },
      () => Promise.resolve(token),
    );
    const result = uploader(TARGET, new Uint8Array([1, 2]), options);
    result.catch(() => undefined);
    await Promise.resolve();
    await Promise.resolve();
    return { result, request: FakeRequest.last };
  };

  it('never replaces an existing object and reports progress', async () => {
    const onProgress = vi.fn();
    const { result, request } = await upload({ onProgress });
    expect(request?.method).toBe('POST');
    expect(request?.url).toBe('https://synthetic.supabase.co/storage/v1/object/study-stimuli/study-a/file-1');
    expect(request?.headers).toMatchObject({ 'x-upsert': 'false', authorization: 'Bearer synthetic-token', 'content-type': 'image/png' });
    request?.upload.onprogress?.({ loaded: 1 });
    expect(onProgress).toHaveBeenCalledWith(1);
    if (request) request.status = 200;
    request?.onload?.();
    expect(await result).toEqual({ status: 200, code: '' });
  });

  it('keeps the error code only', async () => {
    const { result, request } = await upload();
    if (request) {
      request.status = 400;
      request.responseText = '{"statusCode":"409","error":"Duplicate","message":"private text"}';
    }
    request?.onload?.();
    expect(await result).toEqual({ status: 400, code: '409' });
  });

  it('is cancelled by the signal, and needs a session', async () => {
    const controller = new AbortController();
    const { result } = await upload({ signal: controller.signal });
    controller.abort();
    await expect(result).rejects.toMatchObject({ reason: 'cancelled' });
    FakeRequest.last = null;
    const signedOut = await upload({}, null);
    await expect(signedOut.result).rejects.toMatchObject({ reason: 'session_expired' });
    expect(signedOut.request).toBeNull();
  });
});

describe('the collection of enrichments (phase 22A)', () => {
  const ITEM = { id: 'item-1', version: 3 };

  it('sends a batch, an item and an approval through the one save function, without a name', async () => {
    const { fake, gateway } = gatewayOver();
    await gateway.createBatch({ enrichmentIds: ['00000000-0000-4000-8000-0000000000e1'], discoveredCount: 4 });
    await gateway.updateBatchItem(ITEM, { status: 'running' });
    await gateway.approveReference({ exportImageSha256: 'd'.repeat(64), widthPx: 64, heightPx: 40, revision: 1, referenceImageId: 'image-1' });
    expect(fake.rpcCalls.map((call) => call.name)).toEqual(['save_study_changes', 'save_study_changes', 'save_study_changes']);
    const sent = JSON.stringify(fake.rpcCalls);
    expect(sent).toContain('"discovered_count":4');
    expect(sent).toContain('"item_status":"running"');
    expect(sent).toContain('"decided_by_member_id":"member-1"');
    expect(sent).not.toMatch(/"name":"(?!save_study_changes)/);
  });

  it('loads a study whose database does not have the tables yet, and reports it', async () => {
    const tables = tableResponder(TABLES);
    const { gateway } = gatewayOver((call) => (call.table.startsWith('enrichment_') ? failure(404, 'PGRST205') : tables(call)));
    const snapshot = await gateway.load();
    expect(snapshot.collection).toBeNull();
    expect(snapshot.enrichments).toHaveLength(1);
  });

  it('reads the records of its own study only', async () => {
    const batch = { id: 'batch-1', study_id: 'study-a', discovered_count: 2, item_count: 1, started_by_member_id: 'member-1', started_at: '2026-12-28T08:00:00Z', cancelled_by_member_id: null, cancelled_at: null, version: 1 };
    const { gateway } = gatewayOver(
      tableResponder({ ...TABLES, enrichment_batches: [batch, { ...batch, id: 'batch-2', study_id: 'study-b' }], enrichment_batch_items: [], enrichment_reference_approvals: [] }),
    );
    const snapshot = await gateway.load();
    expect(snapshot.collection?.batches.map((entry) => entry.id)).toEqual(['batch-1']);
  });
});
