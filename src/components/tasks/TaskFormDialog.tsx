import { useMemo, useState, type FormEvent } from 'react';
import { useDraft } from '../../hooks/useDraft';
import { useReportUnsaved } from '../../hooks/useReportUnsaved';
import { useSaveAction } from '../../hooks/useSaveAction';
import { useStudyData } from '../../hooks/useStudyData';
import { useUnsavedGuard } from '../../hooks/useUnsavedGuard';
import type {
  ResearchTask,
  StudyDataset,
  TaskCategory,
  TaskStatus,
  ValidationErrors,
} from '../../models';
import { listChildren } from '../../services/participants';
import { listResearcherIds } from '../../services/participantTable';
import {
  buildTaskChanges,
  createTaskDraft,
  listLinkableRecordings,
  MAX_TASK_TITLE_LENGTH,
  validateTaskDraft,
  type TaskDraft,
} from '../../services/taskEditing';
import { hasErrors } from '../../services/validationErrors';
import { pickVersions, withExpectedVersions } from '../../services/writePlan';
import { codeCollator } from '../../utils/collation';
import { TASK_CATEGORY_LABELS, TASK_STATUS_LABELS } from '../../utils/labels';
import { errorText, focusFirstInvalidField, toOptions } from '../participants/formHelpers';
import { SaveFeedback } from '../sync/SaveFeedback';
import { Button } from '../ui/Button';
import { Field, INPUT_CLASS } from '../ui/Field';
import { Modal } from '../ui/Modal';
import { SelectInput } from '../ui/SelectInput';

/**
 * הקטגוריות המוצעות. גיוס נבדקים מתנהל במערכת אחרת, ולכן אינו מוצע; משימה ישנה
 * בקטגוריה זו מציגה אותה ונשמרת כפי שהיא.
 */
const CATEGORIES: readonly TaskCategory[] = ['sessions', 'questionnaires', 'quality_review', 'mapping'];

function categoryOptions(current: TaskCategory) {
  return toOptions<TaskCategory>(
    TASK_CATEGORY_LABELS,
    CATEGORIES.includes(current) ? CATEGORIES : [...CATEGORIES, current],
  );
}
const STATUS_OPTIONS = toOptions<TaskStatus>(TASK_STATUS_LABELS, ['open', 'in_progress', 'done']);

interface TaskFormDialogProps {
  dataset: StudyDataset;
  /** `null` – משימה חדשה. */
  task: ResearchTask | null;
  /** טיוטה מוכנה למשימה חדשה, למשל מתוך ממצא בעמוד הכיסוי. נשמרת רק באישור מפורש. */
  initialDraft?: TaskDraft;
  onClose: () => void;
}

/**
 * יצירה ועדכון של משימה: כותרת, קטגוריה, סטטוס, תאריך יעד, הקצאה לחוקר/ת וקישור
 * לילד/ה ולהקלטה – כמזהים בלבד.
 */
export function TaskFormDialog({ dataset, task, initialDraft, onClose }: TaskFormDialogProps) {
  const { versions, researcherCodes } = useStudyData();
  const { save, failure, isBusy, reloadLatest } = useSaveAction();
  const source = useMemo(() => (task === null && initialDraft !== undefined ? initialDraft : createTaskDraft(task)), [task, initialDraft]);
  const recordVersions = useMemo(
    () => (task ? pickVersions(versions, [task.id]) : {}),
    [versions, task],
  );
  const { draft, setDraft, isDirty, isOutdated, baseVersions, reset } = useDraft(
    source,
    recordVersions,
  );
  const [errors, setErrors] = useState<ValidationErrors>({});
  const { guard, dialog } = useUnsavedGuard(isDirty);
  useReportUnsaved(isDirty);
  const formId = 'task-form';

  // במסד הנתונים: קודי החוקרים הפעילים במחקר, וקוד שכבר שמור במשימה.
  const researcherOptions = researcherCodes ?? listResearcherIds(dataset);
  const allowedResearchers = researcherCodes
    ? [...researcherCodes, ...(task?.assigneeId ? [task.assigneeId] : [])]
    : null;
  const childOptions = useMemo(
    () => [
      { value: '', label: 'ללא קישור לילד/ה' },
      ...listChildren(dataset.participants)
        .filter((child) => child.archivedOn === null || child.id === task?.participantId)
        .sort((a, b) => codeCollator.compare(a.code, b.code))
        .map((child) => ({ value: child.id, label: child.code })),
    ],
    [dataset.participants, task?.participantId],
  );
  const recordingOptions = useMemo(
    () => [
      { value: '', label: 'ללא קישור להקלטה' },
      ...listLinkableRecordings(dataset, draft.participantId).map((recording) => ({
        value: recording.id,
        label: recording.pupilCloudId ?? recording.id,
      })),
    ],
    [dataset, draft.participantId],
  );

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const nextErrors = validateTaskDraft(draft, dataset, allowedResearchers);
    setErrors(nextErrors);
    if (hasErrors(nextErrors)) {
      focusFirstInvalidField(event.currentTarget);
      return;
    }
    const saved = buildTaskChanges(dataset, task?.id ?? null, draft);
    void save(
      withExpectedVersions(saved.changes, baseVersions),
      task ? 'עודכנה משימה' : 'נוספה משימה',
    ).then((outcome) => {
      // בכישלון החלון נשאר פתוח והפרטים שהוזנו נשמרים בו.
      if (outcome.ok) onClose();
    });
  };

  return (
    <Modal
      title={task ? 'עריכת משימה' : 'משימה חדשה'}
      description="תיאור עבודה קצר בלבד. אין לכלול שם, פרטי קשר או פרטים מזהים של נבדקים או של חברי הצוות."
      onClose={() => {
        guard(onClose);
      }}
      footer={
        <>
          <Button
            onClick={() => {
              guard(onClose);
            }}
          >
            ביטול
          </Button>
          <Button
            variant="primary"
            type="submit"
            form={formId}
            disabled={isBusy || isOutdated || (task !== null && !isDirty)}
            aria-busy={isBusy}
          >
            שמירת המשימה
          </Button>
        </>
      }
    >
      <form id={formId} noValidate onSubmit={handleSubmit} className="space-y-5">
        {hasErrors(errors) ? (
          <p
            role="alert"
            className="rounded-md border border-danger-line bg-danger-soft px-3 py-2 text-sm text-danger-ink"
          >
            לא ניתן לשמור: יש לתקן את השדות המסומנים.
          </p>
        ) : null}
        <SaveFeedback
          failure={failure}
          isOutdated={isOutdated}
          onReloadLatest={() => {
            setErrors({});
            reloadLatest(reset);
          }}
        />

        <Field
          label="כותרת המשימה"
          error={errorText(errors, 'title')}
          hint="למשל: בקרת איכות להקלטות השבוע. ללא פרטים מזהים."
        >
          {(control) => (
            <input
              {...control}
              type="text"
              autoComplete="off"
              maxLength={MAX_TASK_TITLE_LENGTH}
              value={draft.title}
              onChange={(event) => {
                setDraft({ ...draft, title: event.target.value });
              }}
              className={INPUT_CLASS}
            />
          )}
        </Field>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="קטגוריה">
            {(control) => (
              <SelectInput
                {...control}
                value={draft.category}
                options={categoryOptions(draft.category)}
                onChange={(category) => {
                  setDraft({ ...draft, category });
                }}
              />
            )}
          </Field>
          <Field label="סטטוס">
            {(control) => (
              <SelectInput
                {...control}
                value={draft.status}
                options={STATUS_OPTIONS}
                onChange={(status) => {
                  setDraft({ ...draft, status });
                }}
              />
            )}
          </Field>
          <Field
            label="תאריך יעד"
            error={errorText(errors, 'dueOn')}
            hint="שדה ריק – ללא תאריך יעד."
          >
            {(control) => (
              <input
                {...control}
                type="date"
                value={draft.dueOn}
                onChange={(event) => {
                  setDraft({ ...draft, dueOn: event.target.value });
                }}
                className={INPUT_CLASS}
              />
            )}
          </Field>
          <Field
            label="קוד החוקר/ת האחראי/ת"
            error={errorText(errors, 'assigneeId')}
            hint="קוד בלבד, ללא שם. שדה ריק – לא הוקצתה."
          >
            {(control) => (
              <>
                <input
                  {...control}
                  type="text"
                  dir="ltr"
                  autoComplete="off"
                  list="task-form-researchers"
                  value={draft.assigneeId}
                  onChange={(event) => {
                    setDraft({ ...draft, assigneeId: event.target.value });
                  }}
                  className={INPUT_CLASS}
                />
                <datalist id="task-form-researchers">
                  {researcherOptions.map((id) => (
                    <option key={id} value={id} />
                  ))}
                </datalist>
              </>
            )}
          </Field>
          <Field label="קישור לילד/ה" error={errorText(errors, 'participantId')}>
            {(control) => (
              <SelectInput
                {...control}
                dir="ltr"
                value={draft.participantId}
                options={childOptions}
                onChange={(participantId) => {
                  // הקלטה שאינה של הילד/ה שנבחר/ה אינה נשארת מקושרת.
                  const keepsRecording = listLinkableRecordings(dataset, participantId).some(
                    (recording) => recording.id === draft.recordingId,
                  );
                  setDraft({
                    ...draft,
                    participantId,
                    recordingId: keepsRecording ? draft.recordingId : '',
                  });
                }}
              />
            )}
          </Field>
          <Field label="קישור להקלטה" error={errorText(errors, 'recordingId')}>
            {(control) => (
              <SelectInput
                {...control}
                dir="ltr"
                value={draft.recordingId}
                options={recordingOptions}
                onChange={(recordingId) => {
                  setDraft({ ...draft, recordingId });
                }}
              />
            )}
          </Field>
        </div>
      </form>
      {dialog}
    </Modal>
  );
}
