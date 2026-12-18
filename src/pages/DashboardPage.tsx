import { CalendarClock, Trash2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import { AttentionPanel } from '../components/dashboard/AttentionPanel';
import { CoverageMatrix } from '../components/dashboard/CoverageMatrix';
import { MetricsPanel } from '../components/dashboard/MetricsPanel';
import { RecordingStagesCard } from '../components/dashboard/RecordingStagesCard';
import { WeeklySessionsCard } from '../components/dashboard/WeeklySessionsCard';
import { WorkflowProgressCard } from '../components/dashboard/WorkflowProgressCard';
import { DataStatusGate } from '../components/DataStatusGate';
import { DyadDrawer } from '../components/participants/DyadDrawer';
import { PageIntro } from '../components/PageIntro';
import { SyntheticDataNotice } from '../components/SyntheticDataNotice';
import { Button } from '../components/ui/Button';
import { LtrText } from '../components/ui/LtrText';
import { useStudyData } from '../hooks/useStudyData';
import type { StudyDataset } from '../models';
import {
  buildDyadOverviews,
  computeAttentionItems,
  countStageStates,
} from '../services/dyadOverview';
import {
  computeRecordingStages,
  computeStudySummary,
  computeWeeklySessions,
} from '../services/studySummary';
import { formatDate, formatNumber } from '../utils/format';

function DashboardContent({ dataset }: { dataset: StudyDataset }) {
  const { clearData, isBusy, actionError } = useStudyData();
  const [selectedDyadId, setSelectedDyadId] = useState<string | null>(null);

  const summary = useMemo(() => computeStudySummary(dataset), [dataset]);
  const weeks = useMemo(
    () => computeWeeklySessions(dataset.sessions, dataset.asOf),
    [dataset.sessions, dataset.asOf],
  );
  const stages = useMemo(() => computeRecordingStages(dataset.recordings), [dataset.recordings]);
  const dyads = useMemo(() => buildDyadOverviews(dataset), [dataset]);
  const attention = useMemo(
    () => computeAttentionItems(dyads, dataset.tasks, dataset.asOf),
    [dyads, dataset.tasks, dataset.asOf],
  );
  const stageCounts = useMemo(() => countStageStates(dyads), [dyads]);
  const selectedDyad = dyads.find((dyad) => dyad.dyadId === selectedDyadId) ?? null;

  return (
    <>
      {dataset.origin === 'synthetic' ? (
        <SyntheticDataNotice
          actions={
            <Button
              size="sm"
              variant="ghost"
              icon={<Trash2 size={15} aria-hidden="true" />}
              disabled={isBusy}
              onClick={() => {
                void clearData();
              }}
            >
              ניקוי נתוני ההדגמה
            </Button>
          }
        />
      ) : null}

      {actionError ? (
        <p role="alert" className="text-sm text-danger-ink">
          {actionError}
        </p>
      ) : null}

      <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[0.8125rem] text-ink-3">
        <CalendarClock size={15} aria-hidden="true" />
        <span>
          הנתונים נכונים לתאריך <LtrText>{formatDate(dataset.asOf)}</LtrText>
        </span>
        <span aria-hidden="true">·</span>
        <span>{formatNumber(dyads.length)} צמדים במחקר</span>
      </p>

      <MetricsPanel summary={summary} />

      <div className="grid gap-5 xl:grid-cols-12 xl:gap-6">
        <AttentionPanel items={attention} className="min-w-0 xl:col-span-5" />
        <WorkflowProgressCard
          counts={stageCounts}
          dyadCount={dyads.length}
          className="min-w-0 xl:col-span-7"
        />
      </div>

      <CoverageMatrix dyads={dyads} onSelect={setSelectedDyadId} className="min-w-0" />

      <div className="grid gap-5 lg:grid-cols-12 lg:gap-6">
        <WeeklySessionsCard weeks={weeks} className="min-w-0 lg:col-span-7" />
        <RecordingStagesCard stages={stages} className="min-w-0 lg:col-span-5" />
      </div>

      {selectedDyad ? (
        <DyadDrawer
          dyad={selectedDyad}
          onClose={() => {
            setSelectedDyadId(null);
          }}
        />
      ) : null}
    </>
  );
}

export function DashboardPage() {
  return (
    <div className="space-y-5 md:space-y-6">
      <PageIntro>
        תמונת מצב של המחקר: גיוס נבדקים, מפגשי קריאה, שאלונים ועיבוד הקלטות מעקב העיניים.
      </PageIntro>
      <DataStatusGate emptyLead="מדדי המחקר יוצגו כאן לאחר טעינת נתונים.">
        {(dataset) => <DashboardContent dataset={dataset} />}
      </DataStatusGate>
    </div>
  );
}
