import { ClipboardPlus, TriangleAlert } from 'lucide-react';
import { useMemo } from 'react';
import { useCanEdit } from '../../hooks/useWorkspace';
import type { StudyDataset } from '../../models';
import type { ExperimentDate } from '../../services/experimentDate';
import type { ParticipantTableRow } from '../../services/participantTable';
import { createNewSessionDraft, createSessionDraft } from '../../services/sessionEditing';
import { formatNumber } from '../../utils/format';
import { Button } from '../ui/Button';
import { SessionForm } from './SessionForm';
import { SessionPicker } from './SessionPicker';

/** ניסוי חדש: עדיין לא קושרה אליו הקלטה, ולכן תאריכו טרם נקבע. */
const NEW_EXPERIMENT_DATE: ExperimentDate = {
  date: null,
  source: 'none',
  recordingDates: [],
  storedDate: null,
  storedDiffers: false,
};

interface SessionTabProps {
  dataset: StudyDataset;
  row: ParticipantTableRow;
  sessionId: string | null;
  isCreating: boolean;
  researcherIds: readonly string[];
  onSelectSession: (sessionId: string) => void;
  onStartCreating: () => void;
  onStopCreating: () => void;
  onSaved: (sessionId: string) => void;
  onDirtyChange: (isDirty: boolean) => void;
}

/**
 * מהלך הניסוי: תיעוד הניסוי של הילד/ה – פרטיו, סדר הספרים, מידת ההשתתפות ושלושת
 * התנאים. כל ניסוי מתקיים במפגש אחד, ולכן אפשר ליצור רשומת ניסוי רק לילד/ה שאין לו/ה
 * עדיין רשומה כזו. רישום הנבדקים וזימון המפגשים מתנהלים במערכת אחרת.
 */
export function SessionTab({
  dataset,
  row,
  sessionId,
  isCreating,
  researcherIds,
  onSelectSession,
  onStartCreating,
  onStopCreating,
  onSaved,
  onDirtyChange,
}: SessionTabProps) {
  const canEdit = useCanEdit();
  const view = row.sessions.find((candidate) => candidate.session.id === sessionId) ?? null;
  const newDraft = useMemo(() => createNewSessionDraft(''), []);
  const existingDraft = useMemo(
    () =>
      view
        ? createSessionDraft(
            view.session,
            dataset.conditions,
            view.date.source === 'recording' ? view.date.date : null,
          )
        : null,
    [view, dataset.conditions],
  );
  const canCreate = canEdit && row.sessions.length === 0;

  if (isCreating && canCreate) {
    return (
      <div className="space-y-5">
        <p className="text-sm font-semibold text-ink">תיעוד הניסוי</p>
        <SessionForm
          key="new"
          dataset={dataset}
          childId={row.child.id}
          sessionId={null}
          source={newDraft}
          experimentDate={NEW_EXPERIMENT_DATE}
          researcherIds={researcherIds}
          onSaved={onSaved}
          onDiscardNew={onStopCreating}
          onDirtyChange={onDirtyChange}
        />
      </div>
    );
  }

  if (!view || !existingDraft) {
    return (
      <div className="rounded-lg border border-dashed border-line-strong px-4 py-8 text-center">
        <p className="text-sm font-semibold text-ink">טרם תועד ניסוי</p>
        <p className="mx-auto mt-1 max-w-md text-sm leading-relaxed text-ink-2">
          כל ניסוי מתקיים במפגש אחד. תאריך הניסוי נקבע לפי ההקלטה, כשתקושר הקלטה.
        </p>
        {canCreate ? (
          <div className="mt-4">
            <Button icon={<ClipboardPlus size={16} aria-hidden="true" />} onClick={onStartCreating}>
              תיעוד הניסוי
            </Button>
          </div>
        ) : null}
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {row.sessions.length > 1 ? (
        <div className="space-y-3">
          <p
            role="note"
            className="flex gap-2 rounded-lg border border-warning-line bg-warning-soft p-3 text-[0.8125rem] leading-5 text-[#5c3a0a]"
          >
            <TriangleAlert size={16} className="mt-0.5 shrink-0 text-warning" aria-hidden="true" />
            <span>
              לילד/ה נשמרו {formatNumber(row.sessions.length)} רשומות מפגש. כל ניסוי מתקיים במפגש
              אחד, ולכן רשומה נוספת היא רשומה ישנה או טעות. הרשומות אינן ממוזגות ואינן נמחקות
              אוטומטית; אפשר לבחור כאן כל אחת מהן.
            </span>
          </p>
          <SessionPicker
            sessions={row.sessions}
            sessionId={view.session.id}
            onChange={onSelectSession}
          />
        </div>
      ) : null}
      <SessionForm
        key={view.session.id}
        dataset={dataset}
        childId={row.child.id}
        sessionId={view.session.id}
        source={existingDraft}
        experimentDate={view.date}
        researcherIds={researcherIds}
        onSaved={onSaved}
        onDirtyChange={onDirtyChange}
      />
    </div>
  );
}
