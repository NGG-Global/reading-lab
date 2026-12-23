import { useCallback } from 'react';
import { useNavigate } from 'react-router';
import type { ResearchEnrichment } from '../models';
import { useGazeImport } from './useGazeImport';
import { useOpenStoredExports } from './useOpenStoredExports';

/**
 * פותח ייצוא שמור בעמוד הניתוח, ואם התבקש – ישירות בתצוגת הקיבועים. שיוך התמונה, אימות
 * הקואורדינטות והוספה לריצה נשארים צעדים מפורשים בעמוד הניתוח.
 */
export function useOpenForMeasurement() {
  const { open, busy, opened } = useOpenStoredExports();
  const { pupilGroups, requestInspection } = useGazeImport();
  const navigate = useNavigate();
  const openForMeasurement = useCallback(
    async (enrichment: ResearchEnrichment, inspect: { recordingId: string | null } | null) => {
      if (!pupilGroups.some((group) => group.id === enrichment.groupSha256)) {
        const [result] = await open([enrichment]);
        if (result === undefined || result.status === 'failed' || result.status === 'too_many_groups') return;
      }
      requestInspection(inspect === null ? null : { groupId: enrichment.groupSha256, recordingId: inspect.recordingId });
      void navigate('/analysis');
    },
    [open, pupilGroups, requestInspection, navigate],
  );
  return { openForMeasurement, busy, opened };
}
