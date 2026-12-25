import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Recording, ResearchFile } from '../models';
import { readRawSamples } from '../services/rawEyeTracking';
import {
  buildSceneGazeTrack,
  readSceneTimestamps,
  sceneGazeFiles,
  type SceneGazeProblem,
  type SceneGazeTrack,
} from '../services/sceneGaze';
import { useResearchFiles } from './useResearchFiles';
import { useStudyData } from './useStudyData';

interface GazeState {
  status: 'idle' | 'loading' | 'ready' | 'failed';
  track: SceneGazeTrack | null;
  problem: SceneGazeProblem | null;
}

const IDLE: GazeState = { status: 'idle', track: null, problem: null };

/**
 * נתוני המבט של הקלטה לשכבה שמעל הווידאו, מהקבצים השמורים במאגר (אחרי בדיקת הגיבוב).
 * נקראים בלחיצה בלבד, מוחזקים בזיכרון של הנגן ונעלמים איתו.
 */
export function useSceneGaze(recording: Recording): GazeState & { available: boolean; load: () => void } {
  const { snapshot, download } = useResearchFiles();
  const { dataset } = useStudyData();
  const files = useMemo(() => sceneGazeFiles(snapshot, recording), [snapshot, recording]);
  const [state, setState] = useState<GazeState>(IDLE);
  const controller = useRef<AbortController | null>(null);
  useEffect(
    () => () => {
      controller.current?.abort();
      controller.current = null;
    },
    [],
  );

  const load = useCallback(() => {
    if (controller.current !== null || dataset === null) return;
    const { raw_gaze: gazeFile, raw_fixations: fixationFile, scene_timestamps: timestampFile } = files;
    if (gazeFile === null || fixationFile === null || timestampFile === null) {
      setState({ status: 'failed', track: null, problem: 'files_missing' });
      return;
    }
    const current = new AbortController();
    controller.current = current;
    const { signal } = current;
    const read = async (): Promise<Omit<GazeState, 'status'>> => {
      const samples = async (file: ResearchFile, kind: 'raw_gaze' | 'raw_fixations') =>
        readRawSamples(dataset, await download(file, signal), kind, { signal });
      const timestamps = readSceneTimestamps(await download(timestampFile, signal));
      const fixations = await samples(fixationFile, 'raw_fixations');
      const gaze = await samples(gazeFile, 'raw_gaze');
      if (timestamps === null || !fixations.ok || !gaze.ok) return { track: null, problem: 'unreadable' };
      const built = buildSceneGazeTrack(recording, gaze.samples, fixations.samples, timestamps);
      return built.ok ? { track: built.track, problem: null } : { track: null, problem: built.problem };
    };
    setState({ ...IDLE, status: 'loading' });
    void read()
      .catch(() => ({ track: null, problem: 'unreadable' as const }))
      .then((result) => {
        if (signal.aborted) return;
        // אחרי כישלון אפשר לנסות שוב.
        if (result.track === null) controller.current = null;
        setState({ status: result.track === null ? 'failed' : 'ready', ...result });
      });
  }, [dataset, download, files, recording]);

  return { ...state, available: files.raw_gaze !== null || files.raw_fixations !== null, load };
}
