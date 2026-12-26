import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { EyeTrackingContext, type ExplorerTab, type RawLoadState } from '../hooks/eyeTrackingContext';
import { useResearchFiles } from '../hooks/useResearchFiles';
import { useStudyData } from '../hooks/useStudyData';
import type { ResearchFile } from '../models';
import { toResearchFileFailure } from '../repositories';
import { DEFAULT_FIXATION_COLUMNS, NO_RECORDING_STARTS, type FixationColumnId, type RecordingStarts } from '../services/fixationColumns';
import { NO_FIXATION_FILTERS, type FixationFilters, type FixationSort } from '../services/fixationQuery';
import { readRawSamples, recordingStartOf, type RawSamples } from '../services/rawEyeTracking';

const IDLE: RawLoadState = { status: 'idle' };

/** מחזיק את מצב העמוד "נתוני מבט" ואת הנתונים הגולמיים הפתוחים, בזיכרון בלבד. */
export function EyeTrackingProvider({ children }: { children: ReactNode }) {
  const { dataset } = useStudyData();
  const { download } = useResearchFiles();
  const [tab, setTab] = useState<ExplorerTab>('fixations');
  const [replayRecordingId, setReplayRecordingId] = useState<string | null>(null);
  const [filters, setFilters] = useState<FixationFilters>(NO_FIXATION_FILTERS);
  const [sort, setSort] = useState<FixationSort | null>(null);
  const [columns, setColumns] = useState<readonly FixationColumnId[]>(DEFAULT_FIXATION_COLUMNS);
  const [raw, setRaw] = useState<RawSamples | null>(null);
  const [rawLoad, setRawLoad] = useState<RawLoadState>(IDLE);
  const [starts, setStarts] = useState<RecordingStarts>(NO_RECORDING_STARTS);
  const controller = useRef<AbortController | null>(null);

  // הסרת הממשק (יציאה, החלפת מחקר) מפסיקה הורדה וקריאה שבתהליך.
  useEffect(
    () => () => {
      controller.current?.abort();
    },
    [],
  );

  const cancelRaw = useCallback(() => {
    controller.current?.abort();
    controller.current = null;
    setRawLoad(IDLE);
  }, []);

  const openRaw = useCallback(
    (file: ResearchFile) => {
      if (dataset === null || (file.kind !== 'raw_fixations' && file.kind !== 'raw_gaze')) return;
      const { kind } = file;
      controller.current?.abort();
      const current = new AbortController();
      controller.current = current;
      const isCurrent = () => controller.current === current;
      // הקובץ הקודם משוחרר לפני הקריאה, ולא אחריה.
      setRaw(null);
      setRawLoad({ status: 'loading', share: 0 });
      void (async () => {
        try {
          const bytes = await download(file, current.signal);
          const result = await readRawSamples(dataset, bytes, kind, {
            signal: current.signal,
            onProgress: (share) => {
              if (isCurrent()) setRawLoad({ status: 'loading', share });
            },
          });
          if (!isCurrent()) return;
          if (result.ok) {
            setRaw(result.samples);
            setRawLoad(IDLE);
          } else {
            setRawLoad({ status: 'failed', reason: result.reason, failure: null });
          }
        } catch (error) {
          if (isCurrent()) setRawLoad({ status: 'failed', reason: null, failure: toResearchFileFailure(error) });
        }
      })();
    },
    [dataset, download],
  );

  const closeRaw = useCallback(() => {
    cancelRaw();
    setRaw(null);
  }, [cancelRaw]);

  const loadStarts = useCallback(
    async (files: readonly ResearchFile[]): Promise<number> => {
      const found = new Map<string, bigint>();
      let unknown = 0;
      for (const file of files) {
        try {
          const start = recordingStartOf(await download(file));
          if (start === null) unknown += 1;
          else found.set(start.recordingRef, start.startNs);
        } catch {
          unknown += 1;
        }
      }
      setStarts((current) => new Map([...current, ...found]));
      return unknown;
    },
    [download],
  );

  const value = useMemo(
    () => ({
      tab, setTab, replayRecordingId, setReplayRecordingId,
      filters, setFilters, sort, setSort, columns, setColumns,
      raw, rawLoad, openRaw, cancelRaw, closeRaw, starts, loadStarts,
    }),
    [tab, replayRecordingId, filters, sort, columns, raw, rawLoad, openRaw, cancelRaw, closeRaw, starts, loadStarts],
  );
  return <EyeTrackingContext value={value}>{children}</EyeTrackingContext>;
}
