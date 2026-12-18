import { useMemo, useState, type FormEvent } from 'react';
import { useStudyData } from '../../hooks/useStudyData';
import { useUnsavedGuard } from '../../hooks/useUnsavedGuard';
import type { CounterbalancingOrder, StudyDataset, ValidationErrors } from '../../models';
import {
  buildCreateChildChanges,
  createChildDraft,
  createFirstSessionDraft,
  validateChildDraft,
  validateFirstSessionDraft,
} from '../../services/participantEditing';
import { hasErrors } from '../../services/validationErrors';
import { toIsoDate } from '../../utils/dates';
import { COUNTERBALANCING_ORDER_LABELS } from '../../utils/labels';
import { Button } from '../ui/Button';
import { Field, INPUT_CLASS } from '../ui/Field';
import { Modal } from '../ui/Modal';
import { SelectInput } from '../ui/SelectInput';
import { ChildFields } from './ChildFields';
import { errorText, focusFirstInvalidField, toOptions, withEmptyOption } from './formHelpers';

const ORDER_OPTIONS = withEmptyOption(
  toOptions<CounterbalancingOrder>(COUNTERBALANCING_ORDER_LABELS, ['A', 'B', 'C', 'D']),
  'טרם נקבע',
);

interface AddParticipantDialogProps {
  dataset: StudyDataset;
  researcherIds: readonly string[];
  onClose: () => void;
  onCreated: (childId: string) => void;
}

/** טופס הוספת נבדק/ת: ילד/ה חדש/ה, ואם רוצים – תיאום מפגש ראשון. */
export function AddParticipantDialog({
  dataset,
  researcherIds,
  onClose,
  onCreated,
}: AddParticipantDialogProps) {
  const { applyChanges, isBusy } = useStudyData();
  const initialDraft = useMemo(() => createChildDraft(null, toIsoDate(new Date())), []);
  const [draft, setDraft] = useState(initialDraft);
  const [withSession, setWithSession] = useState(false);
  const [sessionDraft, setSessionDraft] = useState(createFirstSessionDraft);
  const [errors, setErrors] = useState<ValidationErrors>({});
  const [saveFailed, setSaveFailed] = useState(false);

  const isDirty = draft !== initialDraft || withSession;
  const { guard, dialog } = useUnsavedGuard(isDirty);

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const nextErrors = {
      ...validateChildDraft(draft, dataset, null),
      ...(withSession ? validateFirstSessionDraft(sessionDraft) : {}),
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
    void applyChanges(changes, `נוסף הנבדק ${draft.code.trim()}`).then((saved) => {
      if (saved) {
        onCreated(childId);
      } else {
        setSaveFailed(true);
      }
    });
  };

  const formId = 'add-participant-form';

  return (
    <Modal
      title="הוספת נבדק"
      description="רישום ילד/ה חדש/ה למחקר. אין להזין שם או פרטים מזהים."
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
          <Button variant="primary" type="submit" form={formId} disabled={isBusy}>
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
        {saveFailed ? (
          <p role="alert" className="text-sm text-danger-ink">
            שמירת הנבדק נכשלה. אפשר לנסות שוב.
          </p>
        ) : null}

        <ChildFields draft={draft} errors={errors} onChange={setDraft} />

        <fieldset className="min-w-0 border-t border-line pt-5">
          <legend className="sr-only">תיאום מפגש</legend>
          <label className="flex min-h-11 cursor-pointer items-center gap-2.5 text-sm font-medium text-ink">
            <input
              type="checkbox"
              checked={withSession}
              onChange={(event) => {
                setWithSession(event.target.checked);
              }}
              className="size-5 accent-navy-800"
            />
            תיאום מפגש ראשון
          </label>

          {withSession ? (
            <div className="mt-3 grid gap-4 sm:grid-cols-2">
              <Field
                label="תאריך המפגש"
                error={errorText(errors, 'session.experimentDate')}
              >
                {(control) => (
                  <input
                    {...control}
                    type="date"
                    value={sessionDraft.experimentDate}
                    onChange={(event) => {
                      setSessionDraft({ ...sessionDraft, experimentDate: event.target.value });
                    }}
                    className={INPUT_CLASS}
                  />
                )}
              </Field>
              <Field
                label="מזהה חוקר/ת (לא חובה)"
                error={errorText(errors, 'session.researcherId')}
                hint="מזהה בלבד, ללא שם."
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
                      {researcherIds.map((id) => (
                        <option key={id} value={id} />
                      ))}
                    </datalist>
                  </>
                )}
              </Field>
              <Field label="סדר האיזון שהוקצה">
                {(control) => (
                  <SelectInput
                    {...control}
                    value={sessionDraft.assignedOrder}
                    options={ORDER_OPTIONS}
                    onChange={(assignedOrder) => {
                      setSessionDraft({ ...sessionDraft, assignedOrder });
                    }}
                  />
                )}
              </Field>
            </div>
          ) : null}
        </fieldset>
      </form>
      {dialog}
    </Modal>
  );
}
