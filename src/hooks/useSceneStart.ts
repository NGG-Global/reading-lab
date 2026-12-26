import { useEffect, useMemo, useState } from 'react';
import type { Recording } from '../models';
import { readSceneTimestamps, sceneGazeFiles, type SceneTimestamps } from '../services/sceneGaze';
import { useRecordingViews } from './useRecordingViews';
import { useResearchFiles } from './useResearchFiles';

/**
 * חותמות הזמן של הפריימים בווידאו של ההקלטה, מההקלטה שנפתחה מ-Pupil Cloud או מהקובץ השמור.
 * הקובץ קטן, והוא נקרא רק כשיש וידאו (`needed`). `null` – אין, ולכן אין דרך לחבר את
 * הווידאו לקיבועים.
 */
export function useSceneStart(recording: Recording, needed: boolean): { status: 'loading' | 'ready'; timestamps: SceneTimestamps | null } {
  const { viewOf } = useRecordingViews();
  const { snapshot, download } = useResearchFiles();
  const viewed = viewOf(recording.id)?.data.scene_timestamps ?? null;
  const file = useMemo(() => sceneGazeFiles(snapshot, recording).scene_timestamps, [snapshot, recording]);
  const [stored, setStored] = useState<{ fileId: string; timestamps: SceneTimestamps | null } | null>(null);

  const isStoredNeeded = needed && viewed === null;
  useEffect(() => {
    if (!isStoredNeeded || file === null) return;
    const controller = new AbortController();
    void download(file, controller.signal)
      .then(readSceneTimestamps)
      .catch(() => null)
      .then((timestamps) => {
        if (!controller.signal.aborted) setStored({ fileId: file.id, timestamps });
      });
    return () => {
      controller.abort();
    };
  }, [isStoredNeeded, file, download]);

  const fromView = useMemo(() => (viewed === null ? null : readSceneTimestamps(viewed)), [viewed]);
  const own = stored !== null && stored.fileId === file?.id ? stored : null;
  const found = viewed === null ? (own?.timestamps ?? null) : fromView;
  const belongs = found !== null && found.recordingRef.toLowerCase() === recording.pupilCloudId?.toLowerCase();
  return {
    status: isStoredNeeded && file !== null && own === null ? 'loading' : 'ready',
    timestamps: belongs ? found : null,
  };
}
