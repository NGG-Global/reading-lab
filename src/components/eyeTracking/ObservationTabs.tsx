import { useDeferredValue, useMemo, useState } from 'react';
import { Link } from 'react-router';
import { useEyeTracking } from '../../hooks/useEyeTracking';
import { useGazeAnalysis } from '../../hooks/useGazeAnalysis';
import { useGazeImport } from '../../hooks/useGazeImport';
import type { StudyDataset } from '../../models';
import { buildFixationDataset } from '../../services/fixationDataset';
import { filterObservations, filterOptionsOf, sortObservations } from '../../services/fixationQuery';
import { reconcileFixations } from '../../services/fixationReconciliation';
import { EmptyState } from '../ui/EmptyState';
import type { ExplorerTab } from './explorerTabs';
import { FixationsTab } from './FixationsTab';
import { ObservationInspectionDialog } from './ObservationInspectionDialog';
import { ReconciliationNotice } from './ReconciliationNotice';
import { RegionsTab } from './RegionsTab';

/** הלשוניות שנשענות על התצפיות הממופות. כולן מציגות את אותו מערך ואת אותו ניתוח. */
export function ObservationTabs({ dataset, tab }: { dataset: StudyDataset; tab: ExplorerTab }) {
  const { activeRun } = useGazeImport();
  const { analysis, analyses, saved, verifications } = useGazeAnalysis(dataset);
  const { filters, sort, starts } = useEyeTracking();
  const [openKey, setOpenKey] = useState<string | null>(null);
  const runCode = activeRun?.code ?? null;
  const observations = useMemo(
    () => buildFixationDataset({ dataset, analysis, analyses, saved, runCode, verifications }),
    [dataset, analysis, analyses, saved, runCode, verifications],
  );
  const reconciliation = useMemo(
    () => reconcileFixations(dataset, observations, analyses, saved),
    [dataset, observations, analyses, saved],
  );
  const options = useMemo(() => filterOptionsOf(observations), [observations]);
  // ההקלדה והסימון נשארים מיידיים גם כשהסינון נמשך: הטבלה מתעדכנת אחריהם.
  const appliedFilters = useDeferredValue(filters);
  const appliedSort = useDeferredValue(sort);
  const filtered = useMemo(() => filterObservations(observations, appliedFilters), [observations, appliedFilters]);
  const rows = useMemo(() => sortObservations(filtered, appliedSort, starts), [filtered, appliedSort, starts]);

  return (
    <div className="space-y-5">
      <ReconciliationNotice result={reconciliation} />
      {observations.length === 0 ? (
        <EmptyState
          title="לא נפתחו נתונים"
          description={
            <>
              יש לפתוח ייצוא אחד או יותר למעלה, או לבחור קבצים מהמכשיר{' '}
              <Link to="/analysis" className="text-accent-ink underline underline-offset-2">
                בעמוד ההכנה לניתוח
              </Link>
              .
            </>
          }
        />
      ) : tab === 'fixations' ? (
        <FixationsTab total={observations.length} rows={rows} options={options} stories={dataset.stories} isStale={appliedFilters !== filters || appliedSort !== sort} onOpen={setOpenKey} />
      ) : tab === 'regions' ? (
        <RegionsTab dataset={dataset} reports={analysis.pupilGroups} observations={observations} rows={filtered} onOpen={setOpenKey} />
      ) : null}
      {openKey === null ? null : (
        <ObservationInspectionDialog
          dataset={dataset}
          reports={analysis.pupilGroups}
          observations={observations}
          initialKey={openKey}
          starts={starts}
          onClose={() => {
            setOpenKey(null);
          }}
        />
      )}
    </div>
  );
}
