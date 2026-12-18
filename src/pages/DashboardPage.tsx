import { CalendarClock, Trash2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router';
import { DataOriginNotice } from '../components/DataOriginNotice';
import { DataStatusGate } from '../components/DataStatusGate';
import { AttentionPanel } from '../components/dashboard/AttentionPanel';
import { CoverageMatrix } from '../components/dashboard/CoverageMatrix';
import { DataQualityCard } from '../components/dashboard/DataQualityCard';
import { MetricsPanel } from '../components/dashboard/MetricsPanel';
import { RecordingStagesCard } from '../components/dashboard/RecordingStagesCard';
import { WeeklySessionsCard } from '../components/dashboard/WeeklySessionsCard';
import { WorkflowProgressCard } from '../components/dashboard/WorkflowProgressCard';
import { PageIntro } from '../components/PageIntro';
import { ParticipantDetailPanel } from '../components/participants/ParticipantDetailPanel';
import { Button } from '../components/ui/Button';
import { ConfirmDialog } from '../components/ui/ConfirmDialog';
import { LtrText } from '../components/ui/LtrText';
import { useParticipantFilters } from '../hooks/useParticipantFilters';
import { useStudyData } from '../hooks/useStudyData';
import { useCapabilities } from '../hooks/useWorkspace';
import type { StudyDataset } from '../models';
import { excludeArchived } from '../services/archive';
import {
  ATTENTION_FILTER_PRESETS,
  buildChildWorkflows,
  computeAttentionItems,
  countStageStates,
} from '../services/childWorkflow';
import { computeDataQualityReport } from '../services/dataQuality';
import {
  buildParticipantTableRows,
  DASHBOARD_FILTER_PRESETS,
  listResearcherIds,
} from '../services/participantTable';
import {
  computeRecordingStages,
  computeStudySummary,
  computeWeeklySessions,
} from '../services/studySummary';
import { formatDate, formatNumber } from '../utils/format';

function DashboardContent({ dataset }: { dataset: StudyDataset }) {
  const { clearData, isBusy, actionError, hasUnexportedChanges } = useStudyData();
  // ניקוי קיים לנתונים מקומיים בלבד. במסד הנתונים אין פעולה שמרוקנת את הנתונים.
  const { canManageLocalData } = useCapabilities();
  const [isConfirmingClear, setIsConfirmingClear] = useState(false);
  // הנבדק/ת שנבחר/ה במפת ההתקדמות נשמר/ת במצב הרכיב בלבד – לא בכתובת העמוד.
  const [openChildId, setOpenChildId] = useState<string | null>(null);

  const { setFilters } = useParticipantFilters();
  const navigate = useNavigate();

  // רשומות שהועברו לארכיון אינן נכללות במדדים; הן נשארות במערך הנתונים.
  const active = useMemo(() => excludeArchived(dataset), [dataset]);
  const summary = useMemo(() => computeStudySummary(active), [active]);
  const weeks = useMemo(
    () => computeWeeklySessions(active.sessions, active.asOf),
    [active.sessions, active.asOf],
  );
  const stages = useMemo(() => computeRecordingStages(active.recordings), [active.recordings]);
  const dataQuality = useMemo(() => computeDataQualityReport(active), [active]);

  const rows = useMemo(() => buildParticipantTableRows(active), [active]);
  const workflows = useMemo(() => buildChildWorkflows(rows), [rows]);
  const attention = useMemo(
    () => computeAttentionItems(rows, active.tasks, active.asOf),
    [rows, active.tasks, active.asOf],
  );
  const stageCounts = useMemo(() => countStageStates(workflows), [workflows]);
  const researcherIds = useMemo(() => listResearcherIds(dataset), [dataset]);
  const openRow = rows.find((row) => row.child.id === openChildId) ?? null;

  return (
    <>
      <DataOriginNotice
        origin={dataset.origin}
        actions={
          canManageLocalData ? (
            <Button
              size="sm"
              variant="ghost"
              icon={<Trash2 size={15} aria-hidden="true" />}
              disabled={isBusy}
              onClick={() => {
                // נתונים שיש בהם שינויים שלא יוצאו נמחקים רק לאחר אישור.
                if (hasUnexportedChanges) {
                  setIsConfirmingClear(true);
                } else {
                  void clearData();
                }
              }}
            >
              {dataset.origin === 'synthetic' ? 'ניקוי נתוני ההדגמה' : 'ניקוי הנתונים'}
            </Button>
          ) : null
        }
      />

      {isConfirmingClear ? (
        <ConfirmDialog
          title="ניקוי הנתונים"
          confirmLabel="ניקוי ללא גיבוי"
          onCancel={() => {
            setIsConfirmingClear(false);
          }}
          onConfirm={() => {
            setIsConfirmingClear(false);
            void clearData();
          }}
        >
          יש בזיכרון שינויים שלא נכללו בקובץ גיבוי. ניקוי הנתונים ימחק אותם, ולא ניתן יהיה לשחזר
          אותם. כדי לשמור אותם יש להוריד תחילה גיבוי מלא בעמוד ייבוא וייצוא.
        </ConfirmDialog>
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
        <span>{formatNumber(rows.length)} ילדים רשומים במחקר</span>
      </p>

      <MetricsPanel
        summary={summary}
        onSelectMetric={(metric) => {
          // הסינון נשמר בזיכרון בלבד; כתובת העמוד מזהה את העמוד ולא את הסינון.
          setFilters(DASHBOARD_FILTER_PRESETS[metric]);
          void navigate('/participants');
        }}
      />

      <div className="grid gap-5 xl:grid-cols-12 xl:gap-6">
        <AttentionPanel
          items={attention}
          onSelect={(key) => {
            setFilters(ATTENTION_FILTER_PRESETS[key]);
          }}
          className="min-w-0 xl:col-span-5"
        />
        <WorkflowProgressCard
          counts={stageCounts}
          childCount={workflows.length}
          className="min-w-0 xl:col-span-7"
        />
      </div>

      <CoverageMatrix workflows={workflows} onSelect={setOpenChildId} className="min-w-0" />

      <div className="grid gap-5 lg:grid-cols-12 lg:gap-6">
        <WeeklySessionsCard weeks={weeks} className="min-w-0 lg:col-span-7" />
        <RecordingStagesCard stages={stages} className="min-w-0 lg:col-span-5" />
      </div>

      <DataQualityCard report={dataQuality} />

      {openRow ? (
        <ParticipantDetailPanel
          key={openRow.child.id}
          dataset={dataset}
          row={openRow}
          initialSessionId={openRow.relevantSessionId}
          researcherIds={researcherIds}
          onClose={() => {
            setOpenChildId(null);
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
