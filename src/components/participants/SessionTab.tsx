import { CalendarPlus } from 'lucide-react';
import { useMemo } from 'react';
import { useCanEdit } from '../../hooks/useWorkspace';
import type { StudyDataset } from '../../models';
import type { ParticipantTableRow } from '../../services/participantTable';
import { createNewSessionDraft, createSessionDraft } from '../../services/sessionEditing';
import { Button } from '../ui/Button';
import { SessionForm } from './SessionForm';
import { SessionPicker } from './SessionPicker';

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

/** מהלך הניסוי: יצירה ועריכה של מפגשים, מידת ההשתתפות ורצף התנאים. */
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
    () => (view ? createSessionDraft(view.session, dataset.conditions) : null),
    [view, dataset.conditions],
  );

  if (isCreating && canEdit) {
    return (
      <div className="space-y-5">
        <p className="text-sm font-semibold text-ink">מפגש חדש</p>
        <SessionForm
          key="new"
          dataset={dataset}
          childId={row.child.id}
          sessionId={null}
          source={newDraft}
          researcherIds={researcherIds}
          onSaved={onSaved}
          onDiscardNew={onStopCreating}
          onDirtyChange={onDirtyChange}
        />
      </div>
    );
  }

  const createButton = canEdit ? (
    <Button icon={<CalendarPlus size={16} aria-hidden="true" />} onClick={onStartCreating}>
      יצירת מפגש
    </Button>
  ) : null;

  if (!view || !existingDraft) {
    return (
      <div className="rounded-lg border border-dashed border-line-strong px-4 py-8 text-center">
        <p className="text-sm font-semibold text-ink">לא נרשמו מפגשים</p>
        {createButton ? (
          <>
            <p className="mx-auto mt-1 max-w-md text-sm leading-relaxed text-ink-2">
              אפשר ליצור מפגש מתוכנן, ולעדכן אותו לאחר שהתקיים.
            </p>
            <div className="mt-4">{createButton}</div>
          </>
        ) : null}
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        {row.sessions.length > 1 ? (
          <SessionPicker
            sessions={row.sessions}
            sessionId={view.session.id}
            onChange={onSelectSession}
          />
        ) : (
          <span />
        )}
        {createButton}
      </div>
      <SessionForm
        key={view.session.id}
        dataset={dataset}
        childId={row.child.id}
        sessionId={view.session.id}
        source={existingDraft}
        researcherIds={researcherIds}
        onSaved={onSaved}
        onDirtyChange={onDirtyChange}
      />
    </div>
  );
}
