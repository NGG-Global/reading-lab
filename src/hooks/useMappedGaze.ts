import { useCallback, useEffect, useRef, useState } from 'react';
import { filesOfEnrichment } from '../services/researchFiles';
import { gazeEntryOf, storedEnrichmentOf } from '../services/pupilStorage';
import { readMappedGaze, type MappedGaze, type ReplayRecording } from '../services/spreadReplay';
import { useGazeImport } from './useGazeImport';
import { useResearchFiles } from './useResearchFiles';

export interface MappedGazeState {
  status: 'idle' | 'loading' | 'ready';
  /** לפי התיקייה שממנה נקרא. ייצוא בלי `gaze.csv`, או שלא נקרא, אינו כאן. */
  byGroup: ReadonlyMap<string, MappedGaze>;
  /** ייצואים של ההקלטה שהמבט שלהם אינו זמין. */
  missing: number;
}

const IDLE: MappedGazeState = { status: 'idle', byGroup: new Map(), missing: 0 };

/** המבט שמופה לתמונות הספר, מהייצואים הפתוחים. נקרא בלחיצה בלבד ונעלם עם המסך. */
export function useMappedGaze(recording: ReplayRecording): MappedGazeState & { load: () => void } {
  const { pupilGroups } = useGazeImport();
  const { snapshot, download } = useResearchFiles();
  const [state, setState] = useState<MappedGazeState>(IDLE);
  const controller = useRef<AbortController | null>(null);
  useEffect(
    () => () => {
      controller.current?.abort();
      controller.current = null;
    },
    [],
  );

  const load = useCallback(() => {
    if (controller.current !== null) return;
    const current = new AbortController();
    controller.current = current;
    const { signal } = current;
    const bytesOf = async (groupId: string): Promise<Uint8Array | null> => {
      const group = pupilGroups.find((entry) => entry.id === groupId);
      const entry = group === undefined ? null : gazeEntryOf(group);
      if (entry !== null) {
        const read = await entry.read();
        return read.ok ? read.data : null;
      }
      // ייצוא שנפתח מהמאגר: קובץ המבט אינו נטען איתו, ולכן הוא נקרא כאן.
      const enrichment = storedEnrichmentOf(snapshot, groupId);
      if (snapshot === null || enrichment === null) return null;
      const file = filesOfEnrichment(snapshot.files, enrichment).files.find(({ kind }) => kind === 'mapped_gaze');
      return file === undefined ? null : download(file, signal);
    };
    setState({ ...IDLE, status: 'loading' });
    void (async () => {
      const byGroup = new Map<string, MappedGaze>();
      for (const { groupId } of recording.tracks) {
        const bytes = await bytesOf(groupId).catch(() => null);
        const gaze = bytes === null ? null : await readMappedGaze(bytes, recording.recordingRef, signal);
        if (gaze !== null && gaze.timeNs.length > 0) byGroup.set(groupId, gaze);
      }
      if (signal.aborted) return;
      const missing = recording.tracks.length - byGroup.size;
      // אחרי כישלון חלקי אפשר לנסות שוב.
      if (missing > 0) controller.current = null;
      setState({ status: 'ready', byGroup, missing });
    })();
  }, [recording, pupilGroups, snapshot, download]);

  return { ...state, load };
}
