import { useMemo, useState, type FormEvent } from 'react';
import { useReportUnsaved } from '../../hooks/useReportUnsaved';
import { useSaveAction } from '../../hooks/useSaveAction';
import { useStudyData } from '../../hooks/useStudyData';
import { useUnsavedGuard } from '../../hooks/useUnsavedGuard';
import type { StudyDataset, ValidationErrors } from '../../models';
import {
  buildCreateChildChanges,
  createChildDraft,
  createFirstSessionDraft,
  validateChildDraft,
  validateFirstSessionDraft,
} from '../../services/participantEditing';
import { hasErrors } from '../../services/validationErrors';
import { SaveFeedback } from '../sync/SaveFeedback';
import { Button } from '../ui/Button';
import { Field, INPUT_CLASS } from '../ui/Field';
import { Modal } from '../ui/Modal';
import { BookOrderChoice } from './BookOrderChoice';
import { ChildFields } from './ChildFields';
import { errorText, focusFirstInvalidField } from './formHelpers';

interface AddParticipantDialogProps {
  dataset: StudyDataset;
  researcherIds: readonly string[];
  onClose: () => void;
  onCreated: (childId: string) => void;
}

/**
 * טופס הוספת נבדק/ת: ילד/ה חדש/ה, ואם רוצים – תיעוד הניסוי (חוקר/ת וסדר הספרים).
 * רישום הנבדקים וזימונם מתנהלים במערכת אחרת; תאריך הניסוי נקבע לפי ההקלטה.
 */
export function AddParticipantDialog({
  dataset,
  researcherIds,
  onClose,
  onCreated,
}: AddParticipantDialogProps) {
  const { researcherCodes } = useStudyData();
  const { save, failure, isBusy } = useSaveAction();
  // במסד הנתונים: רק קודי חוקרים פעילים במחקר.
  const researcherOptions = researcherCodes ?? researcherIds;
  const initialDraft = useMemo(() => createChildDraft(null), []);
  const [draft, setDraft] = useState(initialDraft);
  const [withSession, setWithSession] = useState(false);
  const [sessionDraft, setSessionDraft] = useState(createFirstSessionDraft);
  const [errors, setErrors] = useState<ValidationErrors>({});

  const isDirty = draft !== initialDraft || withSession;
  const { guard, dialog } = useUnsavedGuard(isDirty);
  useReportUnsaved(isDirty);

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const nextErrors = {
      ...validateChildDraft(draft, dataset, null),
      ...(withSession ? validateFirstSessionDraft(sessionDraft, researcherCodes) : {}),
    };
    setErrors(nextErrors);
    if (hasErrors(nextErrors)) {
      focusFirstInvalidField(event.currentTarget);
      return;
    }

    const { changes, childId } = buildCreateChildChanges(
      dataset,
      draft,
      withSession ? sessionDraft : null,
    );
    // רשומות חדשות בלבד; בכישלון החלון נשאר פתוח והפרטים שהוזנו נשמרים בו.
    void save(changes, `נוסף הנבדק ${draft.code.trim()}`).then((outcome) => {
      if (outcome.ok) onCreated(outcome.createdIds[childId] ?? childId);
    });
  };

  const formId = 'add-participant-form';

  return (
    <Modal
      title="הוספת נבדק"
      description="הוספת ילד/ה לתיעוד הנתונים, לפי קוד הנבדק בלבד. אין להזין שם או פרטים מזהים."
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
          <Button variant="primary" type="submit" form={formId} disabled={isBusy} aria-busy={isBusy}>
            שמירת הנבדק
          </Button>
        </>
      }
    >
      <form id={formId} noValidate onSubmit={handleSubmit} className="space-y-6">
        {hasErrors(errors) ? (
          <p role="alert" className="rounded-md border border-danger-line bg-danger-soft px-3 py-2 text-sm text-danger-ink">
            לא ניתן לשמור: יש לתקן את השדות המסומנים.
          </p>
        ) : null}
        <SaveFeedback failure={failure} />

        <ChildFields draft={draft} errors={errors} onChange={setDraft} />

        <fieldset className="min-w-0 border-t border-line pt-5">
          <legend className="sr-only">תיעוד הניסוי</legend>
          <label className="flex min-h-11 cursor-pointer items-center gap-2.5 text-sm font-medium text-ink">
            <input
              type="checkbox"
              checked={withSession}
              onChange={(event) => {
                setWithSession(event.target.checked);
              }}
              className="size-5 accent-navy-800"
            />
            תיעוד הניסוי כבר עכשיו
          </label>
          <p className="ms-7.5 text-xs leading-relaxed text-ink-2">
            כל ניסוי מתקיים במפגש אחד. תאריך הניסוי ייקבע לפי ההקלטה, כשתקושר הקלטה.
          </p>

          {withSession ? (
            <div className="mt-3 space-y-4">
              <Field
                label="מזהה חוקר/ת (לא חובה)"
                error={errorText(errors, 'session.researcherId')}
                hint="מזהה בלבד, ללא שם."
                className="sm:max-w-sm"
              >
                {(control) => (
                  <>
                    <input
                      {...control}
                      type="text"
                      dir="ltr"
                      autoComplete="off"
                      list="add-participant-researchers"
                      value={sessionDraft.researcherId}
                      onChange={(event) => {
                        setSessionDraft({ ...sessionDraft, researcherId: event.target.value });
                      }}
                      className={INPUT_CLASS}
                    />
                    <datalist id="add-participant-researchers">
                      {researcherOptions.map((id) => (
                        <option key={id} value={id} />
                      ))}
                    </datalist>
                  </>
                )}
              </Field>
              <BookOrderChoice
                value={sessionDraft.assignedOrder}
                stories={dataset.stories}
                onChange={(assignedOrder) => {
                  setSessionDraft({ ...sessionDraft, assignedOrder });
                }}
              />
            </div>
          ) : null}
        </fieldset>
      </form>
      {dialog}
    </Modal>
  );
}
