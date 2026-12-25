import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { SceneVideosContext, type SceneVideoJob, type SceneVideosStatus, type SceneVideosValue } from '../hooks/sceneVideosContext';
import { useCanSeeRawFiles } from '../hooks/useCanSeeRawFiles';
import { useReportUnsaved } from '../hooks/useReportUnsaved';
import { useCanEdit } from '../hooks/useWorkspace';
import type { Recording, SceneVideo, SceneVideoSnapshot } from '../models';
import { SceneVideoError, toSceneVideoFailure, type SceneVideoGateway } from '../repositories';

const EMPTY: SceneVideoSnapshot = { enabled: false, videos: [] };

/**
 * העותקים הפרטיים של וידאו הסצנה בביקור, וההעתקה הפעילה. ההעתקה ממשיכה גם אחרי סגירת
 * החלונית; יציאה מהמערכת, החלפת מחקר וטעינה מחדש עוצרות אותה. כישלון בקריאה אינו פוגע
 * בשאר המערכת.
 */
export function SceneVideosProvider({ gateway, children }: { gateway: SceneVideoGateway | null; children: ReactNode }) {
  const canEdit = useCanEdit();
  const canSee = useCanSeeRawFiles();
  const active = canSee ? gateway : null;
  const [snapshot, setSnapshot] = useState<SceneVideoSnapshot>(EMPTY);
  const [loadStatus, setLoadStatus] = useState<Extract<SceneVideosStatus, 'loading' | 'ready' | 'not_ready' | 'error'>>('loading');
  const [job, setJob] = useState<SceneVideoJob | null>(null);
  const running = useRef<AbortController | null>(null);
  const alive = useRef(false);

  const refresh = useCallback(async () => {
    if (active === null) return;
    try {
      const next = await active.load();
      if (!alive.current) return;
      setSnapshot(next);
      setLoadStatus('ready');
    } catch (error) {
      if (alive.current) setLoadStatus(toSceneVideoFailure(error) === 'not_ready' ? 'not_ready' : 'error');
    }
  }, [active]);

  useEffect(() => {
    alive.current = true;
    // הקריאה הראשונה; המצב נקבע כשהתשובה מגיעה.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void refresh();
    return () => {
      alive.current = false;
      running.current?.abort();
    };
  }, [refresh]);

  const isRunning = job?.status === 'running';
  useReportUnsaved(isRunning);

  const copy = useCallback(
    (recording: Recording) => {
      if (active === null || running.current !== null) return;
      const controller = new AbortController();
      running.current = controller;
      const base = { recordingId: recording.id, copiedBytes: 0, failure: null };
      setJob({ ...base, status: 'running' });
      void active
        .copy(recording, {
          signal: controller.signal,
          onProgress: (copiedBytes) => {
            if (alive.current) setJob({ ...base, status: 'running', copiedBytes });
          },
        })
        .then(
          () => null,
          (error: unknown) => (controller.signal.aborted ? ('cancelled' as const) : toSceneVideoFailure(error)),
        )
        .then(async (failure) => {
          running.current = null;
          if (!alive.current) return;
          // המרשם קובע אם העותק נשמר, גם אחרי תשובה שנקטעה.
          await refresh();
          setJob((current) => ({
            recordingId: recording.id,
            copiedBytes: current?.copiedBytes ?? 0,
            status: failure === null ? 'done' : failure === 'cancelled' ? 'cancelled' : 'failed',
            failure,
          }));
        });
    },
    [active, refresh],
  );

  const value = useMemo<SceneVideosValue>(
    () => ({
      status: gateway === null ? 'demo' : canSee ? loadStatus : 'hidden',
      enabled: snapshot.enabled,
      canCopy: canEdit && snapshot.enabled && loadStatus === 'ready',
      job,
      videoOf: (recordingId) =>
        snapshot.videos.find(
          (video) =>
            video.recordingId === recordingId &&
            video.archivedAt === null &&
            (video.status === 'stored' || video.status === 'reserved'),
        ) ?? null,
      copy,
      cancelCopy: () => {
        running.current?.abort();
      },
      playbackUrl: (video: SceneVideo) =>
        active === null ? Promise.reject(new SceneVideoError('not_permitted')) : active.playbackUrl(video),
      archive: async (video: SceneVideo) => {
        if (active === null) return 'not_permitted';
        try {
          await active.archive(video);
          return null;
        } catch (error) {
          return toSceneVideoFailure(error);
        } finally {
          await refresh();
        }
      },
      refresh,
    }),
    [gateway, active, canSee, canEdit, loadStatus, snapshot, job, copy, refresh],
  );
  return <SceneVideosContext value={value}>{children}</SceneVideosContext>;
}
