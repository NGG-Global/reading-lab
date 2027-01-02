import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  ResearchFilesContext,
  type FileActionOutcome,
  type ResearchFilesStatus,
  type ResearchFilesValue,
  type UploadBatchResult,
  type UploadItem,
  type UploadJob,
} from '../hooks/researchFilesContext';
import { useReportUnsaved } from '../hooks/useReportUnsaved';
import { useCanEdit } from '../hooks/useWorkspace';
import type { NewResearchAcquisition, NewResearchEnrichment, ResearchEnrichment, ResearchFile, ResearchFileFailure, ResearchFileSnapshot } from '../models';
import { ResearchFileError, toResearchFileFailure, type ResearchFileGateway } from '../repositories';
import { downloadOriginalArchives, storeBookPackage } from '../services/bookPackageStore';
import { storeReviewedExport } from '../services/exportStore';
import type { ReviewedExport } from '../services/enrichmentImport';
import type { StoreResult } from '../services/enrichmentCollector';
import { downloadVerified, reconcileReservedFile, storeResearchFile } from '../services/researchFileStore';

interface Batch {
  record: (() => Promise<void>) | null;
  pending: Set<string>;
  recordFailure: ResearchFileFailure | null;
}

interface QueueEntry {
  item: UploadItem;
  batch: Batch;
  controller: AbortController;
}

interface LoadState {
  status: ResearchFilesStatus;
  snapshot: ResearchFileSnapshot | null;
  failure: ResearchFileFailure | null;
}

/**
 * מצב מאגר הקבצים בביקור: המרשם, תור ההעלאה וההורדות. הרכיב יושב מתחת ל-`ResearchApp`,
 * ולכן יציאה מהמערכת, החלפת מחקר וטעינה מחדש מבטלות העלאות פתוחות ומוחקות את המצב.
 * כישלון בקריאת המרשם אינו פוגע בשאר המערכת.
 */
export function ResearchFilesProvider({ gateway, children }: { gateway: ResearchFileGateway; children: ReactNode }) {
  const canEdit = useCanEdit();
  const [state, setState] = useState<LoadState>({ status: 'loading', snapshot: null, failure: null });
  const [uploads, setUploads] = useState<readonly UploadJob[]>([]);
  const snapshotRef = useRef<ResearchFileSnapshot | null>(null);
  const entries = useRef(new Map<string, QueueEntry>());
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const counter = useRef(0);
  const lifetime = useRef<AbortController | null>(null);

  const apply = useCallback((snapshot: ResearchFileSnapshot) => {
    snapshotRef.current = snapshot;
    setState({ status: 'ready', snapshot, failure: null });
  }, []);
  const reportFailure = useCallback((error: unknown) => {
    const failure = toResearchFileFailure(error);
    setState((current) => ({
      status: failure === 'not_ready' ? 'not_ready' : 'error',
      snapshot: current.snapshot,
      failure,
    }));
  }, []);
  const refresh = useCallback(() => gateway.load().then(apply, reportFailure), [gateway, apply, reportFailure]);

  useEffect(() => {
    const controller = new AbortController();
    const open = entries.current;
    lifetime.current = controller;
    void gateway.load().then(
      (snapshot) => {
        if (!controller.signal.aborted) apply(snapshot);
      },
      (error: unknown) => {
        if (!controller.signal.aborted) reportFailure(error);
      },
    );
    return () => {
      controller.abort();
      for (const entry of open.values()) entry.controller.abort();
    };
  }, [gateway, apply, reportFailure]);

  const patchJob = useCallback((id: string, patch: Partial<UploadJob>) => {
    setUploads((current) => current.map((job) => (job.id === id ? { ...job, ...patch } : job)));
  }, []);

  const runJob = useCallback(
    async (id: string): Promise<'stored' | 'already_stored' | { failure: ResearchFileFailure }> => {
      const entry = entries.current.get(id);
      if (entry === undefined) return { failure: 'cancelled' };
      if (entry.controller.signal.aborted) {
        patchJob(id, { status: 'cancelled', failure: 'cancelled' });
        return { failure: 'cancelled' };
      }
      patchJob(id, { status: 'uploading', sentBytes: 0, failure: null });
      let snapshot = snapshotRef.current;
      if (snapshot === null) {
        await refresh();
        snapshot = snapshotRef.current;
      }
      const outcome =
        snapshot === null
          ? ({ ok: false, reason: 'not_ready' } as const)
          : await storeResearchFile(gateway, snapshot, entry.item.request, {
              signal: entry.controller.signal,
              onProgress: (sentBytes) => {
                patchJob(id, { sentBytes: Math.min(sentBytes, entry.item.byteSize) });
              },
            });
      if (!outcome.ok) {
        patchJob(id, { status: outcome.reason === 'cancelled' ? 'cancelled' : 'failed', failure: outcome.reason });
        return { failure: outcome.reason };
      }
      patchJob(id, {
        status: 'done',
        sentBytes: entry.item.byteSize,
        alreadyStored: outcome.status === 'already_stored',
      });
      // הקובץ נשמר: הבתים אינם מוחזקים עוד על ידי התור.
      entries.current.delete(id);
      const { batch } = entry;
      batch.pending.delete(id);
      if (batch.pending.size === 0 && batch.record !== null) {
        await refresh();
        try {
          await batch.record();
          batch.recordFailure = null;
        } catch (error) {
          batch.recordFailure = toResearchFileFailure(error);
        }
      }
      return outcome.status;
    },
    [gateway, patchJob, refresh],
  );

  const enqueue = useCallback(
    <T,>(task: () => Promise<T>): Promise<T> => {
      const result = queue.current.then(task);
      queue.current = result.catch(() => undefined);
      return result;
    },
    [],
  );

  const upload = useCallback(
    (items: readonly UploadItem[], record?: () => Promise<void>, signal?: AbortSignal): Promise<UploadBatchResult> => {
      const batch: Batch = { record: record ?? null, pending: new Set(), recordFailure: null };
      const jobs = items.map((item): UploadJob => {
        counter.current += 1;
        const id = `upload-${String(counter.current)}`;
        const controller = new AbortController();
        entries.current.set(id, { item, batch, controller });
        signal?.addEventListener('abort', () => {
          controller.abort();
        });
        batch.pending.add(id);
        return {
          id,
          label: item.label,
          kind: item.request.kind,
          byteSize: item.byteSize,
          sentBytes: 0,
          status: 'waiting',
          alreadyStored: false,
          failure: null,
        };
      });
      setUploads((current) => [...current, ...jobs]);
      return enqueue(async () => {
        const result: UploadBatchResult = { stored: 0, alreadyStored: 0, failed: 0, failure: null, recordFailure: null };
        for (const job of jobs) {
          const outcome = await runJob(job.id);
          if (outcome === 'stored') result.stored += 1;
          else if (outcome === 'already_stored') result.alreadyStored += 1;
          else {
            result.failed += 1;
            result.failure ??= outcome.failure;
          }
        }
        await refresh();
        result.recordFailure = batch.recordFailure;
        return result;
      });
    },
    [enqueue, refresh, runJob],
  );

  const cancelUpload = useCallback(
    (jobId: string) => {
      entries.current.get(jobId)?.controller.abort();
      setUploads((current) =>
        current.map((job) =>
          job.id === jobId && job.status === 'waiting' ? { ...job, status: 'cancelled', failure: 'cancelled' } : job,
        ),
      );
    },
    [],
  );

  const retryUpload = useCallback(
    (jobId: string) => {
      const entry = entries.current.get(jobId);
      if (entry === undefined) return;
      entry.controller = new AbortController();
      patchJob(jobId, { status: 'waiting', failure: null, sentBytes: 0 });
      void enqueue(async () => {
        // המרשם נקרא מחדש: ייתכן שהרישום של הניסיון הקודם כבר קיים.
        await refresh();
        await runJob(jobId);
        await refresh();
      });
    },
    [enqueue, patchJob, refresh, runJob],
  );

  const clearFinishedUploads = useCallback(() => {
    setUploads((current) => {
      const open = current.filter((job) => job.status === 'waiting' || job.status === 'uploading');
      const openIds = new Set(open.map((job) => job.id));
      for (const id of [...entries.current.keys()]) if (!openIds.has(id)) entries.current.delete(id);
      return open;
    });
  }, []);

  const download = useCallback(
    async (file: ResearchFile, signal?: AbortSignal) => {
      try {
        return await downloadVerified(gateway, file, { signal: signal ?? lifetime.current?.signal });
      } catch (error) {
        const reason = toResearchFileFailure(error);
        // המרשם התעדכן: הקובץ חסר או שתוכנו אינו תואם.
        if (reason === 'hash_mismatch' || reason === 'object_missing') void refresh();
        throw new ResearchFileError(reason);
      }
    },
    [gateway, refresh],
  );

  const recordAcquisition = useCallback(
    async (acquisition: NewResearchAcquisition) => {
      await gateway.recordAcquisition(acquisition);
    },
    [gateway],
  );

  const createEnrichment = useCallback(
    async (enrichment: NewResearchEnrichment) => {
      await gateway.createEnrichment(enrichment);
    },
    [gateway],
  );

  const addEnrichmentFiles = useCallback(
    async (enrichmentId: string, fileSha256s: readonly string[]) => {
      const enrichment = snapshotRef.current?.enrichments.find((entry) => entry.id === enrichmentId);
      if (enrichment === undefined) throw new ResearchFileError('conflict');
      const added = fileSha256s.filter((sha256) => !enrichment.fileSha256s.includes(sha256));
      if (added.length === 0) return;
      await gateway.updateEnrichment(enrichment, { fileSha256s: [...enrichment.fileSha256s, ...added] });
    },
    [gateway],
  );

  const storeExport = useCallback(
    (review: ReviewedExport, replaces: ResearchEnrichment | null, signal?: AbortSignal): Promise<StoreResult> =>
      enqueue(() => storeReviewedExport({ gateway, current: () => snapshotRef.current, refresh }, review, replaces, signal)),
    [gateway, enqueue, refresh],
  );

  const act = useCallback(
    async (action: () => Promise<void>): Promise<FileActionOutcome> => {
      try {
        await action();
        return { ok: true };
      } catch (error) {
        return { ok: false, reason: toResearchFileFailure(error) };
      } finally {
        await refresh();
      }
    },
    [refresh],
  );

  const isUploading = uploads.some((job) => job.status === 'waiting' || job.status === 'uploading');
  useReportUnsaved(isUploading);

  const value = useMemo<ResearchFilesValue>(
    () => ({
      storage: gateway.storage,
      status: state.status,
      snapshot: state.snapshot,
      failure: state.failure,
      refresh,
      canStore: (category) => canEdit && state.status === 'ready' && state.snapshot?.enabled[category] === true,
      uploads,
      isUploading,
      upload,
      cancelUpload,
      retryUpload,
      clearFinishedUploads,
      download,
      recordAcquisition,
      createEnrichment,
      addEnrichmentFiles,
      current: () => snapshotRef.current,
      storeExport,
      createBatch: (input) => gateway.createBatch(input),
      cancelBatch: (batch) => gateway.cancelBatch(batch),
      updateBatchItem: (item, patch) => gateway.updateBatchItem(item, patch),
      approveReference: (input) => act(() => gateway.approveReference(input)),
      archiveFile: (file, archived) => act(() => gateway.update(file, { archived })),
      archiveEnrichment: (enrichment, archived) => act(() => gateway.updateEnrichment(enrichment, { archived })),
      storeBook: async (request, options) => {
        const outcome = await storeBookPackage(gateway, request, options);
        await refresh();
        return outcome;
      },
      downloadOriginals: async (entry, options) => {
        try {
          return await downloadOriginalArchives(gateway, entry, options);
        } catch (error) {
          const reason = toResearchFileFailure(error);
          if (reason === 'object_missing') void refresh();
          throw new ResearchFileError(reason);
        }
      },
      archivePackage: (entry, archived) => act(() => gateway.updatePackage(entry, { archived })),
      reconcile: async (file) => {
        try {
          return { ok: true, outcome: await reconcileReservedFile(gateway, file) };
        } catch (error) {
          return { ok: false, reason: toResearchFileFailure(error) };
        } finally {
          await refresh();
        }
      },
    }),
    [
      gateway,
      state,
      refresh,
      canEdit,
      uploads,
      isUploading,
      upload,
      cancelUpload,
      retryUpload,
      clearFinishedUploads,
      download,
      recordAcquisition,
      createEnrichment,
      addEnrichmentFiles,
      storeExport,
      act,
    ],
  );
  return <ResearchFilesContext value={value}>{children}</ResearchFilesContext>;
}
