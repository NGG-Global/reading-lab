import { useDeferredValue, useMemo, useState } from 'react';
import { Link } from 'react-router';
import { useEyeTracking } from '../../hooks/useEyeTracking';
import { useGazeAnalysis } from '../../hooks/useGazeAnalysis';
import { useGazeImport } from '../../hooks/useGazeImport';
import type { StudyDataset } from '../../models';
import { buildFixationDataset } from '../../services/fixationDataset';
import { filterObservations, filterOptionsOf, NO_FIXATION_FILTERS, sortObservations } from '../../services/fixationQuery';
import { reconcileFixations } from '../../services/fixationReconciliation';
import { EmptyState } from '../ui/EmptyState';
import type { ExplorerTab } from './explorerTabs';
import { BookMappingTab } from './BookMappingTab';
import { ExportTab } from './ExportTab';
import { FixationsTab } from './FixationsTab';
import { ObservationInspectionDialog } from './ObservationInspectionDialog';
import { QualityTab } from './QualityTab';
import { ReconciliationNotice } from './ReconciliationNotice';
import { RegionsTab } from './RegionsTab';
import { ReplayTab } from './ReplayTab';

/** הלשוניות שנשענות על התצפיות הממופות. כולן מציגות את אותו מערך ואת אותו ניתוח. */
export function ObservationTabs({ dataset, tab, onTabChange }: { dataset: StudyDataset; tab: ExplorerTab; onTabChange: (tab: ExplorerTab) => void }) {
  const { activeRun } = useGazeImport();
  const state = useGazeAnalysis(dataset);
  const { analysis, analyses, saved, verifications } = state;
  const { filters, setFilters, sort, starts } = useEyeTracking();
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

  // המיפוי הניסיוני אינו דורש ייצוא: הייצואים הפתוחים משמשים בו להשוואה בלבד.
  if (tab === 'mapping') {
    return <BookMappingTab dataset={dataset} reports={analysis.pupilGroups} observations={observations} />;
  }

  return (
    <div className="space-y-5">
      <ReconciliationNotice result={reconciliation} />
      {observations.length === 0 && !(tab === 'quality' && saved !== null && saved.length > 0) ? (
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
      ) : tab === 'replay' ? (
        <ReplayTab dataset={dataset} reports={analysis.pupilGroups} observations={observations} />
      ) : tab === 'regions' ? (
        <RegionsTab dataset={dataset} reports={analysis.pupilGroups} observations={observations} rows={filtered} onOpen={setOpenKey} />
      ) : tab === 'quality' ? (
        <QualityTab
          dataset={dataset}
          observations={observations}
          saved={saved}
          onShow={(next) => {
            setFilters({ ...NO_FIXATION_FILTERS, ...next });
            onTabChange('fixations');
          }}
        />
      ) : (
        <ExportTab dataset={dataset} state={state} observations={observations} reconciliation={reconciliation} />
      )}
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
