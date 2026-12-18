import { FilePlus2 } from 'lucide-react';
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { useDraft } from '../../hooks/useDraft';
import { useReportUnsaved } from '../../hooks/useReportUnsaved';
import { useSaveAction } from '../../hooks/useSaveAction';
import { useStudyData } from '../../hooks/useStudyData';
import { useCanEdit } from '../../hooks/useWorkspace';
import type { QuestionnaireStatus, StudyDataset, ValidationErrors } from '../../models';
import type { ParticipantTableRow } from '../../services/participantTable';
import {
  buildQuestionnaireChanges,
  createQuestionnaireDraft,
  SCORE_FIELDS,
  validateQuestionnaireDraft,
} from '../../services/questionnaireEditing';
import { hasErrors } from '../../services/validationErrors';
import { pickVersions, withExpectedVersions } from '../../services/writePlan';
import { QUESTIONNAIRE_STATUS_LABELS } from '../../utils/labels';
import { SaveFeedback } from '../sync/SaveFeedback';
import { Button } from '../ui/Button';
import { Field, INPUT_CLASS } from '../ui/Field';
import { LtrText } from '../ui/LtrText';
import { SelectInput } from '../ui/SelectInput';
import { FormActions } from './FormActions';
import { ReadOnlyFieldset } from './ReadOnlyFieldset';
import { errorText, focusFirstInvalidField, toOptions } from './formHelpers';

const STATUS_OPTIONS = toOptions<QuestionnaireStatus>(QUESTIONNAIRE_STATUS_LABELS, [
  'not_sent',
  'sent',
  'completed',
]);

const SCORE_LABELS: Record<(typeof SCORE_FIELDS)[number], string> = {
  vocabularyScore: 'ציון גולמי – אוצר מילים',
  grammaticalComplexityScore: 'ציון גולמי – מורכבות דקדוקית',
  languageUseScore: 'ציון גולמי – שימוש בשפה',
};

interface QuestionnaireTabProps {
  dataset: StudyDataset;
  row: ParticipantTableRow;
  onDirtyChange: (isDirty: boolean) => void;
}

/** שאלון CDI-III: סטטוס, תאריך מילוי וציונים גולמיים. אין חישוב ציונים או אחוזונים. */
export function QuestionnaireTab({ dataset, row, onDirtyChange }: QuestionnaireTabProps) {
  const { versions } = useStudyData();
  const { save: saveChanges, failure, isBusy, reloadLatest } = useSaveAction();
  const canEdit = useCanEdit();
  const { questionnaire, child } = row;
  const source = useMemo(() => createQuestionnaireDraft(questionnaire), [questionnaire]);
  const recordVersions = useMemo(
    () => (questionnaire ? pickVersions(versions, [questionnaire.id]) : {}),
    [versions, questionnaire],
  );
  const { draft, setDraft, isDirty, isOutdated, baseVersions, reset, markSaved } = useDraft(
    source,
    recordVersions,
  );
  const [errors, setErrors] = useState<ValidationErrors>({});
  useReportUnsaved(isDirty);

  useEffect(() => {
    onDirtyChange(isDirty);
    return () => {
      onDirtyChange(false);
    };
  }, [isDirty, onDirtyChange]);

  const save = (description: string) => {
    void saveChanges(
      withExpectedVersions(buildQuestionnaireChanges(dataset, child.id, draft), baseVersions),
      description,
    ).then((outcome) => {
      if (outcome.ok) markSaved();
    });
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const nextErrors = validateQuestionnaireDraft(draft);
    setErrors(nextErrors);
    if (hasErrors(nextErrors)) {
      focusFirstInvalidField(event.currentTarget);
      return;
    }
    save(`עודכן שאלון CDI-III של הנבדק ${child.code}`);
  };

  if (!questionnaire) {
    return (
      <div className="rounded-lg border border-dashed border-line-strong px-4 py-8 text-center">
        <p className="text-sm font-semibold text-ink">אין רשומת שאלון</p>
        <p className="mx-auto mt-1 max-w-md text-sm leading-relaxed text-ink-2">
          לא נוצרה רשומת שאלון <LtrText>CDI-III</LtrText> עבור הילד/ה. היעדר רשומה אינו זהה לשאלון
          שטרם נשלח.
        </p>
        {canEdit ? (
          <Button
            className="mt-4"
            disabled={isBusy}
            icon={<FilePlus2 size={16} aria-hidden="true" />}
            onClick={() => {
              save(`נוצרה רשומת שאלון לנבדק ${child.code}`);
            }}
          >
            יצירת רשומת שאלון
          </Button>
        ) : null}
        <div className="mx-auto mt-3 max-w-md text-start">
          <SaveFeedback failure={failure} />
        </div>
      </div>
    );
  }

  return (
    <form noValidate onSubmit={handleSubmit}>
      <ReadOnlyFieldset className="space-y-5">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <Field label="סטטוס השאלון">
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
            label="תאריך המילוי"
            error={errorText(errors, 'completedOn')}
            hint="נשמר רק לשאלון שהושלם. שדה ריק – התאריך אינו ידוע."
          >
            {(control) => (
              <input
                {...control}
                type="date"
                value={draft.completedOn}
                disabled={draft.status !== 'completed'}
                onChange={(event) => {
                  setDraft({ ...draft, completedOn: event.target.value });
                }}
                className={INPUT_CLASS}
              />
            )}
          </Field>
          <Field label="גרסת השאלון" error={errorText(errors, 'version')}>
            {(control) => (
              <input
                {...control}
                type="text"
                dir="ltr"
                autoComplete="off"
                value={draft.version}
                onChange={(event) => {
                  setDraft({ ...draft, version: event.target.value });
                }}
                className={INPUT_CLASS}
              />
            )}
          </Field>
        </div>

        <fieldset className="min-w-0">
          <legend className="text-sm font-semibold text-ink">ציונים גולמיים (לא חובה)</legend>
          <p className="mt-0.5 text-xs leading-relaxed text-ink-2">
            הציונים נשמרים כפי שהוזנו. המערכת אינה מחשבת ציונים, אינה מגדירה ציון מרבי ואינה מציגה
            אחוזונים. שדה ריק – הציון לא הוזן; אפס הוא ציון.
          </p>
          <div className="mt-3 grid gap-4 sm:grid-cols-3">
            {SCORE_FIELDS.map((field) => (
              <Field key={field} label={SCORE_LABELS[field]} error={errorText(errors, field)}>
                {(control) => (
                  <input
                    {...control}
                    type="text"
                    inputMode="decimal"
                    dir="ltr"
                    value={draft[field]}
                    onChange={(event) => {
                      setDraft({ ...draft, [field]: event.target.value });
                    }}
                    className={INPUT_CLASS}
                  />
                )}
              </Field>
            ))}
          </div>
        </fieldset>

        <FormActions
          isDirty={isDirty}
          isBusy={isBusy}
          hasErrors={hasErrors(errors)}
          failure={failure}
          isOutdated={isOutdated}
          onReloadLatest={() => {
            setErrors({});
            reloadLatest(reset);
          }}
          onCancel={() => {
            reset();
            setErrors({});
          }}
        />
      </ReadOnlyFieldset>
    </form>
  );
}
