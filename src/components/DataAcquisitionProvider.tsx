import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  DataAcquisitionContext,
  type AcquisitionJob,
  type AcquisitionRequest,
  type CheckFailure,
  type DataAcquisitionValue,
} from '../hooks/dataAcquisitionContext';
import { usePupilCloud } from '../hooks/usePupilCloud';
import { useReportUnsaved } from '../hooks/useReportUnsaved';
import { useResearchFiles } from '../hooks/useResearchFiles';
import { useStudyData } from '../hooks/useStudyData';
import { useCanEdit } from '../hooks/useWorkspace';
import type { Recording, ResearchFileSnapshot, StudyDataset } from '../models';
import { MAX_ASSET_RECORDINGS, toPupilCloudFailure, toPupilServiceReason, PupilCloudError } from '../repositories';
import type { CloudCheck } from '../services/dataAcquisition';
import { acquireRecording, acquisitionRecordOf, stopsQueue } from '../services/recordingAcquisition';
import { RESEARCH_FILE_KIND_LABELS } from '../utils/labels';

/**
 * בדיקת הנתונים הזמינים ב-Pupil Cloud ותור המשיכה. התור מושך הקלטה אחת בכל פעם, גם כדי
 * לא להעמיס על Pupil Cloud וגם כדי שהזיכרון יחזיק ארכיון אחד לכל היותר. כל הקלטה נשמרת
 * ונרשמת בנפרד, ולכן כישלון או סגירה באמצע אינם פוגעים במה שכבר נשמר.
 */
export function DataAcquisitionProvider({ children }: { children: ReactNode }) {
  const gateway = usePupilCloud();
  const canEdit = useCanEdit();
  const { dataset } = useStudyData();
  const { snapshot, upload, recordAcquisition, refresh } = useResearchFiles();
  const [checks, setChecks] = useState<ReadonlyMap<string, CloudCheck>>(new Map());
  const [isChecking, setIsChecking] = useState(false);
  const [checkFailure, setCheckFailure] = useState<CheckFailure | null>(null);
  const [jobs, setJobs] = useState<readonly AcquisitionJob[]>([]);
  const [isRunning, setIsRunning] = useState(false);
  const [isPaused, setIsPaused] = useState(false);

  const latest = useRef<{ dataset: StudyDataset | null; snapshot: ResearchFileSnapshot | null }>({ dataset: null, snapshot: null });
  useEffect(() => {
    latest.current = { dataset, snapshot };
  }, [dataset, snapshot]);
  const list = useRef<readonly AcquisitionJob[]>([]);
  const controllers = useRef(new Map<string, AbortController>());
  const running = useRef(false);
  const counter = useRef(0);
  const lifetime = useRef<AbortController | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    const active = controllers.current;
    lifetime.current = controller;
    return () => {
      controller.abort();
      for (const entry of active.values()) entry.abort();
    };
  }, []);

  const publish = useCallback((next: readonly AcquisitionJob[]) => {
    list.current = next;
    setJobs(next);
  }, []);
  const patch = useCallback(
    (id: string, change: Partial<AcquisitionJob>) => {
      publish(list.current.map((job) => (job.id === id ? { ...job, ...change } : job)));
    },
    [publish],
  );

  const runJob = useCallback(
    async (job: AcquisitionJob): Promise<boolean> => {
      const recording = latest.current.dataset?.recordings.find((entry) => entry.id === job.recordingId);
      const controller = new AbortController();
      controllers.current.set(job.id, controller);
      patch(job.id, { status: 'running', phase: 'downloading', receivedBytes: 0, totalBytes: null });
      let shown = 0;
      const result =
        recording === undefined
          ? null
          : await acquireRecording(recording, job.kinds, job.refresh, {
              download: (cloudId, options) => gateway.downloadRecordingData(cloudId, options),
              snapshot: () => latest.current.snapshot,
              upload: (files, signal) =>
                upload(
                  files.map(({ file, request }) => ({ label: RESEARCH_FILE_KIND_LABELS[file.kind], byteSize: file.byteSize, request })),
                  undefined,
                  signal,
                ),
              signal: controller.signal,
              onPhase: (phase) => {
                patch(job.id, { phase });
              },
              onProgress: ({ received, total }) => {
                // עדכון בכל 256KB לכל היותר, כדי שההורדה לא תרנדר את הממשק בכל מקטע.
                if (received !== total && received - shown < 262_144) return;
                shown = received;
                patch(job.id, { receivedBytes: received, totalBytes: total });
              },
            });
      controllers.current.delete(job.id);
      const record = result === null ? null : acquisitionRecordOf({ recordingId: job.recordingId }, result);
      let historyFailed = false;
      if (record !== null && latest.current.snapshot?.acquisitions != null && lifetime.current?.signal.aborted === false) {
        historyFailed = await recordAcquisition(record).then(
          () => false,
          () => true,
        );
        await refresh();
      }
      patch(job.id, { status: 'finished', phase: null, result, historyFailed });
      return stopsQueue(result?.problem ?? null);
    },
    [gateway, patch, recordAcquisition, refresh, upload],
  );

  const run = useCallback(async () => {
    if (running.current) return;
    running.current = true;
    setIsRunning(true);
    setIsPaused(false);
    for (;;) {
      const next = list.current.find((job) => job.status === 'waiting');
      if (next === undefined || lifetime.current?.signal.aborted === true) break;
      if (await runJob(next)) {
        setIsPaused(list.current.some((job) => job.status === 'waiting'));
        break;
      }
    }
    running.current = false;
    setIsRunning(false);
  }, [runJob]);

  const start = useCallback(
    (requests: readonly AcquisitionRequest[]) => {
      // הקלטה שכבר בתור אינה נוספת פעם שנייה.
      const queued = new Set(list.current.filter((job) => job.status !== 'finished').map((job) => job.recordingId));
      const added = requests
        .filter((request) => request.kinds.length > 0 && !queued.has(request.recordingId))
        .map((request): AcquisitionJob => {
          counter.current += 1;
          return {
            ...request,
            id: `acquisition-${String(counter.current)}`,
            status: 'waiting',
            phase: null,
            receivedBytes: 0,
            totalBytes: null,
            result: null,
            historyFailed: false,
          };
        });
      if (added.length === 0) return;
      const replaced = new Set(added.map((job) => job.recordingId));
      publish([...list.current.filter((job) => !replaced.has(job.recordingId)), ...added]);
      void run();
    },
    [publish, run],
  );

  const cancel = useCallback(
    (jobId: string) => {
      controllers.current.get(jobId)?.abort();
      publish(list.current.filter((job) => job.id !== jobId || job.status !== 'waiting'));
      if (!list.current.some((job) => job.status === 'waiting')) setIsPaused(false);
    },
    [publish],
  );

  const checkRecordings = useCallback(
    async (recordings: readonly Recording[]) => {
      const linked = recordings.flatMap((entry) => (entry.pupilCloudId === null ? [] : [{ id: entry.id, cloudId: entry.pupilCloudId }]));
      if (linked.length === 0) return;
      setIsChecking(true);
      setCheckFailure(null);
      try {
        for (let index = 0; index < linked.length; index += MAX_ASSET_RECORDINGS) {
          if (lifetime.current?.signal.aborted === true) return;
          const batch = linked.slice(index, index + MAX_ASSET_RECORDINGS);
          const report = await gateway.checkRecordingAssets([...new Set(batch.map((entry) => entry.cloudId))]);
          setChecks((current) => {
            const next = new Map(current);
            for (const { id, cloudId } of batch) {
              const assets = report.recordings.find((entry) => entry.recordingId === cloudId.toLowerCase() || entry.recordingId === cloudId);
              if (assets !== undefined) next.set(id, { assets, enrichmentAccess: report.enrichmentAccess, checkedAt: report.checkedAt });
            }
            return next;
          });
          if (!report.complete) {
            setCheckFailure({ failure: 'unavailable', reason: report.stopReason, retryAfterSeconds: report.retryAfterSeconds });
            return;
          }
        }
      } catch (error) {
        setCheckFailure({
          failure: toPupilCloudFailure(error),
          reason: toPupilServiceReason(error),
          retryAfterSeconds: error instanceof PupilCloudError ? error.retryAfterSeconds : null,
        });
      } finally {
        setIsChecking(false);
      }
    },
    [gateway],
  );

  useReportUnsaved(isRunning);

  const value = useMemo<DataAcquisitionValue>(
    () => ({
      isOffered: gateway.features.acquisition && canEdit,
      checks,
      isChecking,
      checkFailure,
      checkRecordings,
      jobs,
      isRunning,
      isPaused,
      start,
      retry: (jobId) => {
        patch(jobId, { status: 'waiting', result: null, historyFailed: false });
        void run();
      },
      resume: () => {
        void run();
      },
      cancel,
      cancelAll: () => {
        publish(list.current.filter((job) => job.status !== 'waiting'));
        for (const controller of controllers.current.values()) controller.abort();
        setIsPaused(false);
      },
      clearFinished: () => {
        publish(list.current.filter((job) => job.status !== 'finished'));
      },
    }),
    [gateway, canEdit, checks, isChecking, checkFailure, checkRecordings, jobs, isRunning, isPaused, start, patch, run, cancel, publish],
  );
  return <DataAcquisitionContext value={value}>{children}</DataAcquisitionContext>;
}
