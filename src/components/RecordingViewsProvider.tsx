import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { RecordingViewsContext, type RecordingViewJob, type RecordingViewsValue } from '../hooks/recordingViewsContext';
import { useCanEdit } from '../hooks/useWorkspace';
import { useReportUnsaved } from '../hooks/useReportUnsaved';
import type { Recording } from '../models';
import { toSceneVideoFailure, type RecordingView, type SceneVideoGateway } from '../repositories';

/** מעבר לזה ההקלטות שנפתחו ראשונות מוסרות מהזיכרון. האחרונה נשארת תמיד. */
const MAX_VIEW_BYTES = 1_500_000_000;

interface OpenView {
  recordingId: string;
  view: RecordingView;
}

function bounded(views: readonly OpenView[]): readonly OpenView[] {
  let total = 0;
  // מהחדשה לישנה.
  return views.filter(({ view }, index) => {
    total += view.video.size;
    return index === 0 || total <= MAX_VIEW_BYTES;
  });
}

/**
 * ההקלטות שנפתחו לצפייה ישירות מ-Pupil Cloud. הן נשארות בזיכרון עד סוף הביקור, כדי שצפייה
 * חוזרת לא תעביר אותן שוב, ונעלמות ביציאה, בהחלפת מחקר ובטעינה מחדש.
 */
export function RecordingViewsProvider({ gateway, children }: { gateway: SceneVideoGateway | null; children: ReactNode }) {
  const canEdit = useCanEdit();
  const active = canEdit ? gateway : null;
  const [views, setViews] = useState<readonly OpenView[]>([]);
  const [job, setJob] = useState<RecordingViewJob | null>(null);
  const running = useRef<AbortController | null>(null);

  useEffect(
    () => () => {
      running.current?.abort();
    },
    [],
  );
  useReportUnsaved(job?.status === 'running');

  const open = useCallback(
    (recording: Recording) => {
      if (active === null || running.current !== null) return;
      const controller = new AbortController();
      const { signal } = controller;
      running.current = controller;
      const base = { recordingId: recording.id, received: 0, total: null, failure: null };
      setJob({ ...base, status: 'running' });
      let shownAt = 0;
      void active
        .view(recording, {
          signal,
          onProgress: (received, total) => {
            // עדכון לכל היותר ארבע פעמים בשנייה: המנות מגיעות בקצב גבוה בהרבה.
            const now = Date.now();
            if (signal.aborted || (now - shownAt < 250 && received !== total)) return;
            shownAt = now;
            setJob({ ...base, status: 'running', received, total });
          },
        })
        .then(
          (view) => {
            running.current = null;
            if (signal.aborted) {
              setJob({ ...base, status: 'cancelled' });
              return;
            }
            setViews((current) =>
              bounded([{ recordingId: recording.id, view }, ...current.filter((entry) => entry.recordingId !== recording.id)]),
            );
            setJob(null);
          },
          (error: unknown) => {
            running.current = null;
            setJob(signal.aborted ? { ...base, status: 'cancelled' } : { ...base, status: 'failed', failure: toSceneVideoFailure(error) });
          },
        );
    },
    [active],
  );

  const value = useMemo<RecordingViewsValue>(
    () => ({
      isOffered: active !== null,
      job,
      viewOf: (recordingId) => views.find((entry) => entry.recordingId === recordingId)?.view ?? null,
      open,
      cancel: () => {
        running.current?.abort();
      },
      close: (recordingId) => {
        setViews((current) => current.filter((entry) => entry.recordingId !== recordingId));
      },
    }),
    [active, job, views, open],
  );
  return <RecordingViewsContext value={value}>{children}</RecordingViewsContext>;
}
