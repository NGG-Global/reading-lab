import { Trash2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router';
import { DataOriginNotice } from '../components/DataOriginNotice';
import { DataStatusGate } from '../components/DataStatusGate';
import { DataQualityCard } from '../components/dashboard/DataQualityCard';
import { MetricsPanel } from '../components/dashboard/MetricsPanel';
import { RecordingStagesCard } from '../components/dashboard/RecordingStagesCard';
import { WeeklySessionsCard } from '../components/dashboard/WeeklySessionsCard';
import { PageIntro } from '../components/PageIntro';
import { Button } from '../components/ui/Button';
import { ConfirmDialog } from '../components/ui/ConfirmDialog';
import { LtrText } from '../components/ui/LtrText';
import { useParticipantFilters } from '../hooks/useParticipantFilters';
import { useStudyData } from '../hooks/useStudyData';
import type { StudyDataset } from '../models';
import { excludeArchived } from '../services/archive';
import { computeDataQualityReport } from '../services/dataQuality';
import { DASHBOARD_FILTER_PRESETS } from '../services/participantTable';
import {
  computeRecordingStages,
  computeStudySummary,
  computeWeeklySessions,
} from '../services/studySummary';
import { formatDate } from '../utils/format';

function DashboardContent({ dataset }: { dataset: StudyDataset }) {
  const { clearData, isBusy, actionError, hasUnexportedChanges } = useStudyData();
  const [isConfirmingClear, setIsConfirmingClear] = useState(false);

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

  return (
    <>
      <DataOriginNotice
        origin={dataset.origin}
        actions={
          <Button
            icon={<Trash2 size={16} aria-hidden="true" />}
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
        <p role="alert" className="text-sm text-red-700">
          {actionError}
        </p>
      ) : null}

      <p className="text-sm text-slate-600">
        הנתונים נכונים לתאריך <LtrText>{formatDate(dataset.asOf)}</LtrText>
      </p>

      <MetricsPanel
        summary={summary}
        onSelectMetric={(metric) => {
          // הסינון נשמר בזיכרון בלבד; כתובת העמוד מזהה את העמוד ולא את הסינון.
          setFilters(DASHBOARD_FILTER_PRESETS[metric]);
          void navigate('/participants');
        }}
      />

      <div className="grid gap-5 lg:grid-cols-5 lg:gap-6">
        <WeeklySessionsCard weeks={weeks} className="min-w-0 lg:col-span-3" />
        <RecordingStagesCard stages={stages} className="min-w-0 lg:col-span-2" />
      </div>

      <DataQualityCard report={dataQuality} />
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
