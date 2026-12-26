import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Recording, ResearchFile } from '../models';
import type { RecordingView } from '../repositories';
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
 * כשההקלטה נפתחה מ-Pupil Cloud (`view`), הם נלקחים מאותו ייצוא של הווידאו. הם נקראים בלחיצה בלבד, מוחזקים בזיכרון של הנגן ונעלמים איתו.
 */
export function useSceneGaze(recording: Recording, view: RecordingView | null = null): GazeState & { available: boolean; load: () => void } {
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
    // שלושת הקבצים ממקור אחד: הייצוא שנפתח, או המאגר. אין ערבוב ביניהם.
    const source = view === null ? files : { raw_gaze: null, raw_fixations: null, scene_timestamps: null, ...view.data };
    const { raw_gaze: gazeFile, raw_fixations: fixationFile, scene_timestamps: timestampFile } = source;
    if (gazeFile === null || fixationFile === null || timestampFile === null) {
      setState({ status: 'failed', track: null, problem: 'files_missing' });
      return;
    }
    const current = new AbortController();
    controller.current = current;
    const { signal } = current;
    const read = async (): Promise<Omit<GazeState, 'status'>> => {
      const bytesOf = async (file: ResearchFile | Uint8Array) => (file instanceof Uint8Array ? file : download(file, signal));
      const samples = async (file: ResearchFile | Uint8Array, kind: 'raw_gaze' | 'raw_fixations') =>
        readRawSamples(dataset, await bytesOf(file), kind, { signal });
      const timestamps = readSceneTimestamps(await bytesOf(timestampFile));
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
  }, [dataset, download, files, view, recording]);

  const available =
    view === null
      ? files.raw_gaze !== null || files.raw_fixations !== null
      : view.data.raw_gaze !== undefined || view.data.raw_fixations !== undefined;
  return { ...state, available, load };
}
