import { useMemo, useState, type FormEvent } from 'react';
import { useDraft } from '../../hooks/useDraft';
import { useReportUnsaved } from '../../hooks/useReportUnsaved';
import { useSaveAction } from '../../hooks/useSaveAction';
import { useStudyData } from '../../hooks/useStudyData';
import { useUnsavedGuard } from '../../hooks/useUnsavedGuard';
import { useWorkspace } from '../../hooks/useWorkspace';
import type {
  ExperimentalCondition,
  OpenAtMiddle,
  PageTurnCoding,
  PageTurnDirection,
  StudyDataset,
  ValidationErrors,
} from '../../models';
import { listCodableRecordings, PAGE_TURN_DIRECTIONS } from '../../services/pageTurnCoding';
import {
  buildPageTurnCodingChanges,
  createPageTurnCodingDraft,
  validatePageTurnCodingDraft,
} from '../../services/pageTurnCodingEditing';
import { hasErrors } from '../../services/validationErrors';
import { pickVersions, withExpectedVersions } from '../../services/writePlan';
import { toIsoDate } from '../../utils/dates';
import { OPEN_AT_MIDDLE_LABELS, PAGE_TURN_DIRECTION_LABELS } from '../../utils/labels';
import { SaveFeedback } from '../sync/SaveFeedback';
import { Button } from '../ui/Button';
import { Field, INPUT_CLASS } from '../ui/Field';
import { Modal } from '../ui/Modal';
import { SelectInput } from '../ui/SelectInput';
import { errorText, focusFirstInvalidField, toOptions, withEmptyOption } from './formHelpers';

const DIRECTION_OPTIONS = withEmptyOption(
  toOptions<PageTurnDirection>(PAGE_TURN_DIRECTION_LABELS, PAGE_TURN_DIRECTIONS),
  'יש לבחור',
);
const OPEN_AT_MIDDLE_OPTIONS = toOptions<OpenAtMiddle>(OPEN_AT_MIDDLE_LABELS, [
  'unknown',
  'yes',
  'no',
]);

interface PageTurnCodingFormDialogProps {
  dataset: StudyDataset;
  /** תנאי הכתב המומצא של המפגש. */
  condition: ExperimentalCondition;
  /** `null` – קידוד חדש. */
  coding: PageTurnCoding | null;
  /** קודי החוקרים להצעה בשדה המקודד/ת, כשהמחקר אינו מחזיר רשימה. */
  researcherIds: readonly string[];
  onClose: () => void;
}

/**
 * טופס קידוד הדפדוף העצמאי הראשון. נרשם הקידוד הגולמי בלבד; הערך הנגזר מחושב
 * בתצוגה לפי גרסת הקידוד, ואינו נשמר. הצפייה בהקלטה נעשית מחוץ למערכת.
 */
export function PageTurnCodingFormDialog({
  dataset,
  condition,
  coding,
  researcherIds,
  onClose,
}: PageTurnCodingFormDialogProps) {
  const { versions, researcherCodes } = useStudyData();
  const workspace = useWorkspace();
  const { save, failure, isBusy, reloadLatest } = useSaveAction();
  const ownCode = workspace.kind === 'database' ? workspace.study.researcherCode : null;
  const source = useMemo(
    () => createPageTurnCodingDraft(coding, { coderId: ownCode, today: toIsoDate(new Date()) }),
    [coding, ownCode],
  );
  const recordVersions = useMemo(
    () => (coding ? pickVersions(versions, [coding.id]) : {}),
    [versions, coding],
  );
  const { draft, setDraft, isDirty, isOutdated, baseVersions, reset } = useDraft(
    source,
    recordVersions,
  );
  const [errors, setErrors] = useState<ValidationErrors>({});
  useReportUnsaved(isDirty);
  const { guard, dialog } = useUnsavedGuard(isDirty);
  const formId = 'page-turn-coding-form';

  const recordings = useMemo(
    () => listCodableRecordings(dataset, condition.id),
    [dataset, condition.id],
  );
  // הקלטה שכבר שמורה בקידוד נשארת ברשימה גם אם סווגה מחדש, כדי שהערך לא יאבד בשקט.
  const recordingIds = useMemo(() => {
    const ids = recordings.map((recording) => recording.id);
    if (coding?.recordingId && !ids.includes(coding.recordingId)) ids.push(coding.recordingId);
    return ids;
  }, [recordings, coding]);
  const recordingOptions = withEmptyOption(
    recordingIds.map((id) => ({ value: id, label: id })),
    'לא צוינה הקלטה',
  );
  const coderOptions = researcherCodes ?? researcherIds;
  const allowedCoders = useMemo(
    () => (researcherCodes ? [...researcherCodes, source.coderId] : null),
    [researcherCodes, source.coderId],
  );

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const nextErrors = validatePageTurnCodingDraft(draft, { recordingIds, allowedCoders });
    setErrors(nextErrors);
    if (hasErrors(nextErrors)) {
      focusFirstInvalidField(event.currentTarget);
      return;
    }
    const changes = buildPageTurnCodingChanges(dataset, condition.id, draft, coding);
    const id = changes.pageTurnCodings?.[0]?.id ?? '';
    void save(
      withExpectedVersions(changes, baseVersions),
      coding ? `עודכן קידוד הדפדוף ${id}` : `נוסף קידוד דפדוף ${id}`,
    ).then((outcome) => {
      // בכישלון החלון נשאר פתוח והקידוד שהוזן נשמר בו.
      if (outcome.ok) onClose();
    });
  };

  return (
    <Modal
      title={coding ? 'עריכת קידוד דפדוף' : 'הוספת קידוד דפדוף'}
      description="הדפדוף העצמאי הראשון בספר הכתב המומצא, כפי שנראה בהקלטה. נרשם הקידוד בלבד."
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
            disabled={isBusy || isOutdated}
            aria-busy={isBusy}
          >
            שמירת הקידוד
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

        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            label="כיוון הדפדוף העצמאי הראשון"
            error={errorText(errors, 'direction')}
            hint="תנועת הדף מנקודת המבט של הילד/ה."
          >
            {(control) => (
              <SelectInput
                {...control}
                value={draft.direction}
                options={DIRECTION_OPTIONS}
                onChange={(direction) => {
                  setDraft({ ...draft, direction });
                }}
              />
            )}
          </Field>
          <Field label="הספר הוגש פתוח באמצע">
            {(control) => (
              <SelectInput
                {...control}
                value={draft.presentedOpenAtMiddle}
                options={OPEN_AT_MIDDLE_OPTIONS}
                onChange={(presentedOpenAtMiddle) => {
                  setDraft({ ...draft, presentedOpenAtMiddle });
                }}
              />
            )}
          </Field>
          <Field
            label="ההקלטה שנצפתה"
            error={errorText(errors, 'recordingId')}
            hint={
              recordings.length === 0
                ? 'אין הקלטה שסווגה לתנאי זה. הסיווג נעשה בעמוד ההקלטות.'
                : 'מוצגות ההקלטות שסווגו לתנאי הכתב המומצא.'
            }
          >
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
          <Field
            label="מועד הדפדוף בהקלטה (לא חובה)"
            error={errorText(errors, 'firstTurnTime')}
            hint="מתחילת ההקלטה: שניות (12.5) או דקות:שניות (1:05.250). שדה ריק – המועד אינו ידוע."
          >
            {(control) => (
              <input
                {...control}
                type="text"
                inputMode="decimal"
                dir="ltr"
                autoComplete="off"
                spellCheck={false}
                value={draft.firstTurnTime}
                onChange={(event) => {
                  setDraft({ ...draft, firstTurnTime: event.target.value });
                }}
                className={INPUT_CLASS}
              />
            )}
          </Field>
          <Field label="מקודד/ת (קוד חוקר/ת)" error={errorText(errors, 'coderId')}>
            {(control) => (
              <>
                <input
                  {...control}
                  type="text"
                  dir="ltr"
                  autoComplete="off"
                  spellCheck={false}
                  list="page-turn-coders"
                  value={draft.coderId}
                  onChange={(event) => {
                    setDraft({ ...draft, coderId: event.target.value });
                  }}
                  className={INPUT_CLASS}
                />
                <datalist id="page-turn-coders">
                  {coderOptions.map((id) => (
                    <option key={id} value={id} />
                  ))}
                </datalist>
              </>
            )}
          </Field>
          <Field label="תאריך הקידוד" error={errorText(errors, 'codedOn')}>
            {(control) => (
              <input
                {...control}
                type="date"
                value={draft.codedOn}
                onChange={(event) => {
                  setDraft({ ...draft, codedOn: event.target.value });
                }}
                className={INPUT_CLASS}
              />
            )}
          </Field>
        </div>
      </form>
      {dialog}
    </Modal>
  );
}
