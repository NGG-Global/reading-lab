import { describe, expect, it } from 'vitest';
import type { ResearchFileFailure, StudyRole } from '../models';
import {
  InMemoryResearchFileGateway,
  ResearchFileError,
  ResearchFileMemory,
  type MemoryActor,
  type TransferOptions,
} from '../repositories';
import {
  downloadVerified,
  reconcileReservedFile,
  storeResearchFile,
  type StoreFileRequest,
} from '../services/researchFileStore';
import { findActiveCopy, replacedFileIds, replacedGroupShas, storedBytes, versionChain } from '../services/researchFiles';
import { sha256HexSync } from '../utils/sha256';

/** שמירה וקריאה במאגר הקבצים, מעל מאגר בזיכרון. אינו מוכיח את התנהגות Supabase Storage. */

const bytesOf = (text: string) => new TextEncoder().encode(text);

class FlakyGateway extends InMemoryResearchFileGateway {
  uploadFailure: ResearchFileFailure | null = null;
  confirmFailure: ResearchFileFailure | null = null;
  beforeReserve: (() => Promise<void>) | null = null;
  uploads = 0;

  override async reserve(...args: Parameters<InMemoryResearchFileGateway['reserve']>): Promise<string> {
    const before = this.beforeReserve;
    this.beforeReserve = null;
    if (before) await before();
    return super.reserve(...args);
  }

  override async upload(
    file: Parameters<InMemoryResearchFileGateway['upload']>[0],
    bytes: Uint8Array,
    options?: TransferOptions,
  ): Promise<void> {
    this.uploads += 1;
    if (this.uploadFailure) {
      const reason = this.uploadFailure;
      this.uploadFailure = null;
      throw new ResearchFileError(reason);
    }
    await super.upload(file, bytes, options);
  }

  override async update(...args: Parameters<InMemoryResearchFileGateway['update']>): Promise<void> {
    if (this.confirmFailure) {
      const reason = this.confirmFailure;
      this.confirmFailure = null;
      throw new ResearchFileError(reason);
    }
    await super.update(...args);
  }
}

function open(memory = new ResearchFileMemory({ stimuli: true, enrichments: true, eye_tracking: true }), role: StudyRole = 'researcher') {
  const actor: MemoryActor = { role, memberCode: role === 'admin' ? 'RA-09' : 'RA-01' };
  return { memory, gateway: new FlakyGateway(memory, () => actor, { storage: 'shared', now: () => '2026-12-23T10:00:00Z' }) };
}

function request(text = 'fixation data', overrides: Partial<StoreFileRequest> = {}): StoreFileRequest {
  return {
    kind: 'mapped_fixations',
    sha256: sha256HexSync(bytesOf(text)),
    mimeType: 'text/csv',
    source: 'pupil_enrichment_export',
    replacesFileId: null,
    referenceImageId: null,
    mapperVariant: 'reference_image',
    rowCount: 1,
    widthPx: null,
    heightPx: null,
    recordingIds: ['R-1'],
    validation: 'valid',
    processing: 'processed',
    read: () => Promise.resolve(bytesOf(text)),
    ...overrides,
  };
}

const store = async (gateway: FlakyGateway, input = request(), options: TransferOptions = {}) =>
  storeResearchFile(gateway, await gateway.load(), input, options);

const onlyFile = async (gateway: FlakyGateway) => {
  const [file] = (await gateway.load()).files;
  if (!file) throw new Error('no file');
  return file;
};

describe('storing a file', () => {
  it('reserves, uploads and confirms, and keeps the original bytes', async () => {
    const { gateway } = open();
    expect(await store(gateway)).toMatchObject({ ok: true, status: 'stored' });
    const file = await onlyFile(gateway);
    expect(file).toMatchObject({ uploadStatus: 'stored', versionNumber: 1, uploadedBy: 'RA-01', byteSize: 13 });
    expect(await downloadVerified(gateway, file)).toEqual(bytesOf('fixation data'));
  });

  it('does not upload content that is already stored', async () => {
    const { gateway } = open();
    await store(gateway);
    expect(await store(gateway)).toMatchObject({ ok: true, status: 'already_stored' });
    expect(gateway.uploads).toBe(1);
    expect((await gateway.load()).files).toHaveLength(1);
  });

  it('joins a reservation another researcher made at the same moment', async () => {
    const first = open();
    const second = open(first.memory);
    second.gateway.beforeReserve = async () => {
      expect(await store(first.gateway)).toMatchObject({ ok: true });
    };
    expect(await store(second.gateway)).toMatchObject({ ok: true, status: 'already_stored' });
    expect(first.memory.files).toHaveLength(1);
    expect(second.gateway.uploads).toBe(0);
  });

  it('resumes an interrupted upload in the same record', async () => {
    const { gateway } = open();
    gateway.uploadFailure = 'network';
    expect(await store(gateway)).toEqual({ ok: false, reason: 'network' });
    expect((await onlyFile(gateway)).uploadStatus).toBe('reserved');
    expect(await store(gateway)).toMatchObject({ ok: true, status: 'stored' });
    expect((await gateway.load()).files).toHaveLength(1);
  });

  it('only confirms when the bytes arrived and the confirmation was lost', async () => {
    const { gateway, memory } = open();
    gateway.confirmFailure = 'network';
    expect(await store(gateway)).toEqual({ ok: false, reason: 'network' });
    expect(memory.objects.size).toBe(1);
    expect(await store(gateway)).toMatchObject({ ok: true, status: 'stored' });
  });

  it('refuses content that changed since it was checked', async () => {
    const { gateway } = open();
    expect(await store(gateway, request('a', { read: () => Promise.resolve(bytesOf('b')) }))).toEqual({
      ok: false,
      reason: 'hash_mismatch',
    });
    expect((await gateway.load()).files).toHaveLength(0);
  });

  it('refuses a file above the size limit before any request', async () => {
    const { gateway } = open();
    const big = new Uint8Array(50_000_001);
    expect(await store(gateway, request('x', { read: () => Promise.resolve(big) }))).toEqual({ ok: false, reason: 'too_large' });
  });

  it('reports a file that can no longer be read, a full quota and a cancelled upload', async () => {
    const { gateway } = open();
    expect(await store(gateway, request('a', { read: () => Promise.reject(new Error('gone')) }))).toEqual({
      ok: false,
      reason: 'read_failed',
    });
    gateway.uploadFailure = 'quota';
    expect(await store(gateway)).toEqual({ ok: false, reason: 'quota' });
    const controller = new AbortController();
    controller.abort();
    expect(await store(gateway, request(), { signal: controller.signal })).toEqual({ ok: false, reason: 'cancelled' });
    expect((await onlyFile(gateway)).uploadStatus).toBe('reserved');
  });

  it('stores nothing in a category that is switched off, and nothing for a viewer', async () => {
    const off = open(new ResearchFileMemory({ stimuli: true, enrichments: false, eye_tracking: true }));
    expect(await store(off.gateway)).toEqual({ ok: false, reason: 'disabled' });
    const viewer = open(undefined, 'viewer');
    expect(await store(viewer.gateway)).toEqual({ ok: false, reason: 'forbidden' });
  });

  it('keeps the replaced file as the previous version', async () => {
    const { gateway } = open();
    await store(gateway, request('v1'));
    const first = await onlyFile(gateway);
    await store(gateway, request('v2', { replacesFileId: first.id }));
    const { files } = await gateway.load();
    expect(files.map((file) => [file.versionNumber, file.uploadStatus])).toEqual([
      [1, 'stored'],
      [2, 'stored'],
    ]);
    expect(replacedFileIds(files)).toEqual(new Set([first.id]));
    expect(versionChain(files, first, (file) => file.replacesFileId).map((file) => file.versionNumber)).toEqual([2, 1]);
    expect(storedBytes(files)).toBe(4);
  });
});

describe('reading a file', () => {
  it('never returns content that differs from the registry, and lets it be stored again', async () => {
    const { gateway, memory } = open();
    await store(gateway);
    const file = await onlyFile(gateway);
    memory.objects.set(file.id, bytesOf('fixation dat4'));
    await expect(downloadVerified(gateway, file)).rejects.toMatchObject({ reason: 'hash_mismatch' });
    const { files } = await gateway.load();
    expect(files[0]?.validation).toBe('invalid');
    expect(findActiveCopy(files, file.kind, file.sha256)).toBeNull();
    expect(await store(gateway)).toMatchObject({ ok: true, status: 'stored' });
    expect((await gateway.load()).files).toHaveLength(2);
  });

  it('marks a file that is no longer in the bucket as missing', async () => {
    const { gateway, memory } = open();
    await store(gateway);
    const file = await onlyFile(gateway);
    memory.objects.clear();
    await expect(downloadVerified(gateway, file)).rejects.toMatchObject({ reason: 'object_missing' });
    expect((await onlyFile(gateway)).uploadStatus).toBe('missing');
  });

  it('shows a viewer the book images only', async () => {
    const { gateway, memory } = open();
    await store(gateway);
    const file = await onlyFile(gateway);
    const viewer = open(memory, 'viewer').gateway;
    expect((await viewer.load()).files).toEqual([]);
    await expect(viewer.download(file)).rejects.toMatchObject({ reason: 'object_missing' });
  });
});

describe('an upload that was left open', () => {
  it('is completed when the object arrived and released when it did not', async () => {
    const { gateway } = open();
    gateway.confirmFailure = 'network';
    await store(gateway, request('arrived'));
    gateway.uploadFailure = 'network';
    await store(gateway, request('lost'));
    const { files } = await gateway.load();
    const [arrived, lost] = files;
    if (!arrived || !lost) throw new Error('two reservations expected');
    expect(await reconcileReservedFile(gateway, arrived)).toBe('completed');
    expect(await reconcileReservedFile(gateway, lost)).toBe('released');
    expect((await gateway.load()).files.map((file) => file.uploadStatus)).toEqual(['stored', 'failed']);
    // תוכן שהעלאתו בוטלה ניתן להעלאה מחדש.
    expect(await store(gateway, request('lost'))).toMatchObject({ ok: true, status: 'stored' });
  });
});

describe('a stored export', () => {
  it('names stored files only, and a replaced export is recognised by its identifier', async () => {
    const { gateway } = open();
    const enrichment = { groupSha256: 'g1', memberSha256s: ['m'], mapperVariant: 'reference_image' as const, replacesEnrichmentId: null };
    await expect(gateway.createEnrichment({ ...enrichment, fileSha256s: ['unknown'] })).rejects.toMatchObject({ reason: 'invalid' });
    await store(gateway);
    const fileSha256s = [request().sha256];
    const first = await gateway.createEnrichment({ ...enrichment, fileSha256s });
    await gateway.createEnrichment({ ...enrichment, groupSha256: 'g2', fileSha256s, replacesEnrichmentId: first });
    const snapshot = await gateway.load();
    expect(snapshot.enrichments.map((entry) => entry.versionNumber)).toEqual([1, 2]);
    expect(replacedGroupShas(snapshot)).toEqual(new Set(['g1']));
    expect(replacedGroupShas(null)).toEqual(new Set());
  });
});
