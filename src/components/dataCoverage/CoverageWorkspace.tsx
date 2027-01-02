import { useDeferredValue } from 'react';
import { Link } from 'react-router';
import type { CoverageTab } from '../../hooks/coverageContext';
import { useCoverageState, useCoverageView } from '../../hooks/useCoverage';
import { useGazeImport } from '../../hooks/useGazeImport';
import { useResearchFiles } from '../../hooks/useResearchFiles';
import type { StudyDataset } from '../../models';
import { MEASUREMENT_SOURCE_LABELS } from '../../utils/labels';
import { RunSelector } from '../eyeTracking/RunSelector';
import { Button } from '../ui/Button';
import { LtrText } from '../ui/LtrText';
import { getTabId, getTabPanelId, Tabs } from '../ui/Tabs';
import { RUN_SELECTOR_ID } from './coverageStyle';
import { EnrichmentsTab } from './EnrichmentsTab';
import { IssuesTab } from './IssuesTab';
import { MatrixTab } from './MatrixTab';
import { OperationalExportButton } from './OperationalExportButton';
import { OverviewTab } from './OverviewTab';
import { ReadinessTab } from './ReadinessTab';

const PREFIX = 'coverage';
const TABS: readonly { id: CoverageTab; label: string }[] = [
  { id: 'overview', label: 'סקירה כללית' },
  { id: 'matrix', label: 'מטריצת כיסוי' },
  { id: 'enrichments', label: 'ייצואים וחוסרים' },
  { id: 'readiness', label: 'מוכנות לניתוח' },
  { id: 'issues', label: 'בעיות לטיפול' },
];

function CoverageTabs({ dataset }: { dataset: StudyDataset }) {
  const state = useCoverageState(dataset);
  const { tab, setTab } = useCoverageView();
  const { activeRun, hasRunChanges } = useGazeImport();
  const files = useResearchFiles();
  const { measurement } = state.model;
  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-3 rounded-xl border border-line bg-surface p-4 shadow-xs">
        <div id={RUN_SELECTOR_ID} className="w-full sm:w-80">
          <RunSelector dataset={dataset} />
        </div>
        <div className="w-full space-y-1 text-sm text-ink-2 sm:w-auto sm:min-w-64 sm:flex-1">
          <p role="status">
            {measurement === null ? (
              'לא נבחרה ריצת ניתוח ולא נפתחו קבצים, ולכן אישורים ומוכנות ל-H1 ול-H2 אינם ידועים ומוצגים כ"–".'
            ) : activeRun === null ? (
              `האישורים נגזרים מהקבצים הפתוחים בביקור זה בלבד. ${MEASUREMENT_SOURCE_LABELS[measurement.source]}.`
            ) : (
              <>
                האישורים נגזרים מהריצה <LtrText mono>{activeRun.code}</LtrText> בלבד, {MEASUREMENT_SOURCE_LABELS[measurement.source]}.
                {hasRunChanges ? ' שינויים שלא נשמרו אינם נספרים.' : ''}
              </>
            )}
          </p>
          {state.model.rows.some((row) => row.numbering === 'position') ? (
            <p>יש מהדורות שלא הוגדר להן מספור מחקרי, והכפולות בהן ממוספרות לפי מקומן. מנהל/ת המחקר מגדיר/ה אותו בעמוד ספרי הניסוי.</p>
          ) : null}
          {state.registry === 'loading' ? <p>רשימת הייצואים השמורים נטענת…</p> : null}
          {state.registry === 'denied' ? <p>לתפקיד צופה אין גישה לייצואים השמורים, ולכן מצב ההעשרות אינו מוצג.</p> : null}
          {state.registry === 'unavailable' ? (
            <p className="flex flex-wrap items-center gap-2">
              רשימת הייצואים השמורים אינה זמינה, ולכן מצב ההעשרות אינו ידוע.
              <Button
                size="sm"
                onClick={() => {
                  void files.refresh();
                }}
              >
                ניסיון חוזר
              </Button>
            </p>
          ) : null}
        </div>
        <Link to="/integrity" className="inline-flex min-h-10 items-center text-sm text-accent-ink underline underline-offset-2">
          תקינות נתוני המחקר
        </Link>
        <OperationalExportButton state={state} />
      </div>
      <div>
        <Tabs label="תצוגות של כיסוי הנתונים" idPrefix={PREFIX} tabs={TABS} activeId={tab} onChange={setTab} />
        <div role="tabpanel" id={getTabPanelId(PREFIX, tab)} aria-labelledby={getTabId(PREFIX, tab)} className="pt-5">
          {tab === 'overview' ? <OverviewTab state={state} /> : null}
          {tab === 'matrix' ? <MatrixTab state={state} /> : null}
          {tab === 'enrichments' ? <EnrichmentsTab state={state} /> : null}
          {tab === 'readiness' ? <ReadinessTab state={state} /> : null}
          {tab === 'issues' ? <IssuesTab state={state} /> : null}
        </div>
      </div>
    </>
  );
}

/** עמוד הכיסוי. החישוב נדחה עד שהעמוד מוצג, כמו בעמוד נתוני המבט. */
export function CoverageWorkspace({ dataset }: { dataset: StudyDataset }) {
  const ready = useDeferredValue<StudyDataset | null>(dataset, null);
  return ready === null ? (
    <p role="status" className="text-sm text-ink-2">
      מחשב את כיסוי הנתונים…
    </p>
  ) : (
    <div className="space-y-5 md:space-y-6">
      <CoverageTabs dataset={ready} />
    </div>
  );
}
