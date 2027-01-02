import { useCallback, useState } from 'react';
import type { ResearchEnrichment, ResearchFileFailure } from '../models';
import { toResearchFileFailure } from '../repositories';
import { confirmationFromApproval } from '../services/enrichmentReferences';
import type { PupilExportGroup } from '../services/pupilExport';
import { openStoredEnrichment, type OpenStoredResult } from '../services/pupilStorage';
import { useGazeImport } from './useGazeImport';
import { useResearchFiles } from './useResearchFiles';
import { useStudyData } from './useStudyData';
import { useCanEdit } from './useWorkspace';

export interface OpenedExport {
  groupSha256: string;
  status: 'added' | 'duplicate' | 'too_many_groups' | 'over_budget' | 'cancelled' | 'failed';
  /** קבצים של הייצוא שאין להם עותק זמין. */
  missingFiles: number;
  problem: Extract<OpenStoredResult, { ok: false }>['reason'] | null;
  failure: ResearchFileFailure | null;
}

export interface OpenStoredOptions {
  signal?: AbortSignal;
  onProgress?: (done: number, total: number) => void;
  /** מספר הקיבועים המרבי שיוחזק בזיכרון. ייצוא שחורג ממנו אינו נפתח. */
  maxFixations?: number;
}

/** מספר שורות הקיבועים בתיקיות, לפי הקבצים שנקראו. */
export function countFixationRows(groups: readonly PupilExportGroup[]): number {
  return groups.reduce(
    (total, group) =>
      total + group.files.reduce((sum, file) => sum + (file.kind === 'fixations' ? (file.table?.rows.length ?? 0) : 0), 0),
    0,
  );
}

/** פותח ייצואים שמורים מהמאגר לעבודה, באותו מסלול של קבצים שנבחרו במכשיר. */
export function useOpenStoredExports() {
  const { snapshot, download } = useResearchFiles();
  const { pupilGroups, addPupilGroups, runRecords, referenceConfirmations, confirmReference } = useGazeImport();
  const { dataset } = useStudyData();
  const canEdit = useCanEdit();
  const [busy, setBusy] = useState(false);
  const [opened, setOpened] = useState<readonly OpenedExport[]>([]);

  const open = useCallback(
    async (enrichments: readonly ResearchEnrichment[], options: OpenStoredOptions = {}): Promise<readonly OpenedExport[]> => {
      if (snapshot === null) return [];
      const { signal, onProgress, maxFixations = Infinity } = options;
      const isCancelled = () => signal?.aborted === true;
      let rows = countFixationRows(pupilGroups);
      setBusy(true);
      setOpened([]);
      const results: OpenedExport[] = [];
      for (const [index, enrichment] of enrichments.entries()) {
        onProgress?.(index, enrichments.length);
        const base = { groupSha256: enrichment.groupSha256, missingFiles: 0, problem: null, failure: null };
        if (isCancelled()) {
          results.push({ ...base, status: 'cancelled' });
          continue;
        }
        try {
          const result = await openStoredEnrichment(snapshot, enrichment, (file) => download(file, signal));
          if (!result.ok) {
            results.push({ ...base, status: 'failed', problem: result.reason });
            continue;
          }
          if (isCancelled()) {
            results.push({ ...base, status: 'cancelled' });
            continue;
          }
          const added = countFixationRows([result.group]);
          if (rows + added > maxFixations) {
            results.push({ ...base, status: 'over_budget' });
            continue;
          }
          const [outcome] = addPupilGroups([result.group]);
          if (outcome?.status === 'added') rows += added;
          // תמונה שאושרה בעבר לפי תוכנה: אותו שיוך מוחל, אלא אם כבר הוחלט עליו בריצה. המקטעים אינם מאושרים.
          const imageSha = result.group.referenceImage?.sha256;
          const isDecided =
            referenceConfirmations[result.group.id] !== undefined ||
            (runRecords?.confirmations.some((entry) => entry.groupSha256 === result.group.id) ?? false);
          if (canEdit && dataset !== null && imageSha !== undefined && !isDecided) {
            const confirmation = confirmationFromApproval(dataset, snapshot.collection, imageSha);
            if (confirmation !== null) confirmReference(result.group.id, confirmation);
          }
          results.push({ ...base, status: outcome?.status ?? 'failed', missingFiles: result.missingFiles });
        } catch (error) {
          results.push(
            isCancelled()
              ? { ...base, status: 'cancelled' }
              : { ...base, status: 'failed', failure: toResearchFileFailure(error) },
          );
        }
      }
      setOpened(results);
      setBusy(false);
      return results;
    },
    [snapshot, download, pupilGroups, addPupilGroups, runRecords, referenceConfirmations, confirmReference, dataset, canEdit],
  );
  return { open, busy, opened };
}
