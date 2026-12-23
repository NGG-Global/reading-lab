import { useCallback, useState } from 'react';
import type { ResearchEnrichment, ResearchFileFailure } from '../models';
import { toResearchFileFailure } from '../repositories';
import { openStoredEnrichment, type OpenStoredResult } from '../services/pupilStorage';
import { useGazeImport } from './useGazeImport';
import { useResearchFiles } from './useResearchFiles';

export interface OpenedExport {
  groupSha256: string;
  status: 'added' | 'duplicate' | 'too_many_groups' | 'failed';
  /** קבצים של הייצוא שאין להם עותק זמין. */
  missingFiles: number;
  problem: Extract<OpenStoredResult, { ok: false }>['reason'] | null;
  failure: ResearchFileFailure | null;
}

/** פותח ייצואים שמורים מהמאגר לעבודה, באותו מסלול של קבצים שנבחרו במכשיר. */
export function useOpenStoredExports() {
  const { snapshot, download } = useResearchFiles();
  const { addPupilGroups } = useGazeImport();
  const [busy, setBusy] = useState(false);
  const [opened, setOpened] = useState<readonly OpenedExport[]>([]);

  const open = useCallback(
    async (enrichments: readonly ResearchEnrichment[]): Promise<readonly OpenedExport[]> => {
      if (snapshot === null) return [];
      setBusy(true);
      setOpened([]);
      const results: OpenedExport[] = [];
      for (const enrichment of enrichments) {
        const base = { groupSha256: enrichment.groupSha256, missingFiles: 0, problem: null, failure: null };
        try {
          const result = await openStoredEnrichment(snapshot, enrichment, download);
          if (!result.ok) {
            results.push({ ...base, status: 'failed', problem: result.reason });
            continue;
          }
          const [outcome] = addPupilGroups([result.group]);
          results.push({ ...base, status: outcome?.status ?? 'failed', missingFiles: result.missingFiles });
        } catch (error) {
          results.push({ ...base, status: 'failed', failure: toResearchFileFailure(error) });
        }
      }
      setOpened(results);
      setBusy(false);
      return results;
    },
    [snapshot, download, addPupilGroups],
  );
  return { open, busy, opened };
}
