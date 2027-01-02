import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { CheckFailure } from '../hooks/dataAcquisitionContext';
import {
  EnrichmentCollectionContext,
  type CollectionActionResult,
  type EnrichmentCollectionValue,
} from '../hooks/enrichmentCollectionContext';
import { usePupilCloud } from '../hooks/usePupilCloud';
import { useReportUnsaved } from '../hooks/useReportUnsaved';
import { useResearchFiles } from '../hooks/useResearchFiles';
import { useStudyData } from '../hooks/useStudyData';
import { useCanEdit } from '../hooks/useWorkspace';
import type { CloudEnrichmentList, EnrichmentBatchItem, EnrichmentItemPatch, StudyDataset } from '../models';
import { PupilCloudError, toPupilCloudFailure, toPupilServiceReason, toResearchFileFailure } from '../repositories';
import { runCollection, type CollectionProgress } from '../services/enrichmentCollector';

const PROGRESS_STEP = 262_144;

function waitFor(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted || ms <= 0) {
      resolve();
      return;
    }
    const finish = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', finish);
      resolve();
    };
    // מועד רחוק נבדק מחדש פעם בדקה, כדי לא להיות תלויים בשעון של טאב שנרדם.
    const timer = setTimeout(finish, Math.min(ms, 60_000));
    signal.addEventListener('abort', finish);
  });
}

/**
 * איסוף העשרות באצווה (שלב 22A). מצב האצווה שמור במסד; כאן יש רק מי שמעבד אותה בדפדפן
 * הזה, ההתקדמות והרשימה שנקראה מ-Pupil Cloud. סגירת הלשונית עוצרת את העיבוד ואינה מאבדת
 * פריט שהסתיים.
 */
export function EnrichmentCollectionProvider({ children }: { children: ReactNode }) {
  const gateway = usePupilCloud();
  const canEdit = useCanEdit();
  const { dataset } = useStudyData();
  const { current, refresh, storeExport, recordAcquisition, createBatch, cancelBatch, updateBatchItem } = useResearchFiles();
  const [list, setList] = useState<CloudEnrichmentList | null>(null);
  const [isListing, setIsListing] = useState(false);
  const [listFailure, setListFailure] = useState<CheckFailure | null>(null);
  const [runningBatchId, setRunningBatchId] = useState<string | null>(null);
  const [isCancelling, setIsCancelling] = useState(false);
  const [progress, setProgress] = useState<ReadonlyMap<string, CollectionProgress>>(new Map());
  const [holdUntil, setHoldUntil] = useState<number | null>(null);
  const [end, setEnd] = useState<EnrichmentCollectionValue['end']>(null);

  const datasetRef = useRef<StudyDataset | null>(null);
  useEffect(() => {
    datasetRef.current = dataset;
  }, [dataset]);
  const active = useRef<{ controller: AbortController; done: Promise<void> } | null>(null);
  const lifetime = useRef<AbortController | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    lifetime.current = controller;
    return () => {
      controller.abort();
      active.current?.controller.abort();
    };
  }, []);

  const refreshList = useCallback(async () => {
    setIsListing(true);
    setListFailure(null);
    try {
      const signal = lifetime.current?.signal;
      setList(await gateway.listEnrichments(signal === undefined ? {} : { signal }));
    } catch (error) {
      setListFailure({
        failure: toPupilCloudFailure(error),
        reason: toPupilServiceReason(error),
        retryAfterSeconds: error instanceof PupilCloudError ? error.retryAfterSeconds : null,
      });
    } finally {
      setIsListing(false);
    }
  }, [gateway]);

  const run = useCallback(
    (batchId: string) => {
      if (active.current !== null) return;
      const controller = new AbortController();
      const shown = new Map<string, number>();
      setRunningBatchId(batchId);
      setEnd(null);
      const done = runCollection(batchId, {
        dataset: () => datasetRef.current,
        snapshot: current,
        refresh,
        updateItem: updateBatchItem,
        download: (enrichmentId, options) => gateway.downloadEnrichment(enrichmentId, options),
        store: storeExport,
        recordAcquisition,
        onProgress: (itemId, next) => {
          if (next?.phase === 'downloading' && next.received > 0 && next.received !== next.total) {
            if (next.received - (shown.get(itemId) ?? 0) < PROGRESS_STEP) return;
            shown.set(itemId, next.received);
          }
          setProgress((before) => {
            const after = new Map(before);
            if (next === null) after.delete(itemId);
            else after.set(itemId, next);
            return after;
          });
        },
        onHold: setHoldUntil,
        now: () => Date.now(),
        wait: waitFor,
        signal: controller.signal,
      })
        .then(
          (result) => {
            setEnd({ ...result, batchId });
          },
          () => {
            setEnd({ status: 'paused', problem: { source: 'storage', failure: 'failed' }, batchId });
          },
        )
        .finally(() => {
          active.current = null;
          setRunningBatchId(null);
          setProgress(new Map());
          setHoldUntil(null);
        });
      active.current = { controller, done };
    },
    [current, gateway, recordAcquisition, refresh, storeExport, updateBatchItem],
  );

  /** מבצע פעולה על הרשומות, ואחריה קורא את המרשם מחדש בכל מקרה. */
  const act = useCallback(
    async (action: () => Promise<void>): Promise<CollectionActionResult> => {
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

  const collect = useCallback(
    async (enrichmentIds: readonly string[]) => {
      let batchId: string | null = null;
      const result = await act(async () => {
        batchId = await createBatch({ enrichmentIds: [...new Set(enrichmentIds)], discoveredCount: list?.total ?? null });
      });
      if (batchId !== null && lifetime.current?.signal.aborted === false) run(batchId);
      return result;
    },
    [act, createBatch, list, run],
  );

  const requeue = useCallback(
    async (items: readonly EnrichmentBatchItem[], decision?: EnrichmentItemPatch['decision']) => {
      const result = await act(async () => {
        for (const item of items) await updateBatchItem(item, { status: 'queued', ...(decision === undefined ? {} : { decision }) });
      });
      const [first] = items;
      // גם אם חלק מהפריטים השתנו בינתיים, מה שחזר לתור מעובד.
      if (first !== undefined && lifetime.current?.signal.aborted === false) run(first.batchId);
      return result;
    },
    [act, updateBatchItem, run],
  );

  const cancel = useCallback(
    async (batchId: string) => {
      setIsCancelling(true);
      try {
        const working = active.current;
        if (working !== null) {
          working.controller.abort();
          await working.done;
        }
        return await act(async () => {
          const batch = current()?.collection?.batches.find((entry) => entry.id === batchId);
          if (batch?.cancelledAt === null) await cancelBatch(batch);
        });
      } finally {
        setIsCancelling(false);
      }
    },
    [act, cancelBatch, current],
  );

  useReportUnsaved(runningBatchId !== null);

  const value = useMemo<EnrichmentCollectionValue>(
    () => ({
      isOffered: gateway.features.acquisition && canEdit,
      list,
      isListing,
      listFailure,
      refreshList,
      runningBatchId,
      isCancelling,
      progress,
      holdUntil,
      end,
      collect,
      resume: run,
      pause: () => {
        active.current?.controller.abort();
      },
      cancel,
      requeue,
      dismiss: (item) => act(() => updateBatchItem(item, { status: 'cancelled' })),
    }),
    [gateway, canEdit, list, isListing, listFailure, refreshList, runningBatchId, isCancelling, progress, holdUntil, end, collect, run, cancel, requeue, act, updateBatchItem],
  );
  return <EnrichmentCollectionContext value={value}>{children}</EnrichmentCollectionContext>;
}
