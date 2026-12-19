import { CircleCheck } from 'lucide-react';
import { useEffect, useId, useMemo, useState, type FormEvent } from 'react';
import { useDraft } from '../../hooks/useDraft';
import { useReportUnsaved } from '../../hooks/useReportUnsaved';
import { useSaveAction } from '../../hooks/useSaveAction';
import { useStudyData } from '../../hooks/useStudyData';
import type { ExperimentalCondition, Recording, StudyDataset } from '../../models';
import {
  buildRecordingClassificationChanges,
  listClassificationTargets,
  UNCLASSIFIED,
} from '../../services/recordingEditing';
import { pickVersions, withExpectedVersions } from '../../services/writePlan';
import { formatNumber } from '../../utils/format';
import {
  CONDITION_TYPE_LABELS,
  PRINTED_LANGUAGE_LABELS,
  RECORDING_CLASSIFICATION_LABELS,
} from '../../utils/labels';
import { SaveFeedback } from '../sync/SaveFeedback';
import { Button } from '../ui/Button';
import { Field } from '../ui/Field';
import { SelectInput } from '../ui/SelectInput';

/** תווית לתנאי: סוג התנאי, הספר והשפה כפי שתועדו במפגש, ומספר ההקלטות שכבר שויכו אליו. */
function conditionLabel(
  condition: ExperimentalCondition,
  dataset: StudyDataset,
  recordingId: string,
): string {
  const story = dataset.stories.find((entry) => entry.id === condition.storyId)?.titleHe;
  const language =
    condition.printedLanguage === null ? null : PRINTED_LANGUAGE_LABELS[condition.printedLanguage];
  const others = dataset.recordings.filter(
    (entry) => entry.conditionId === condition.id && entry.id !== recordingId,
  ).length;
  const parts = [
    CONDITION_TYPE_LABELS[condition.type],
    story ?? 'הספר לא תועד',
    language ?? 'השפה לא תועדה',
  ];
  const suffix = others > 0 ? ` (${formatNumber(others)} הקלטות נוספות משויכות)` : '';
  return `${parts.join(' · ')}${suffix}`;
}

interface RecordingClassificationFormProps {
  dataset: StudyDataset;
  recording: Recording;
  /** מדווח לחלונית אם יש בטופס שינויים שלא נשמרו, לאזהרה לפני סגירה. */
  onDirtyChange: (isDirty: boolean) => void;
}

/**
 * סיווג ידני של הקלטה לאחד מתנאי הניסוי של המפגש שלה. הסיווג נעשה בידי הצוות בלבד –
 * המערכת אינה מסווגת לפי משך, שעה או סדר כרונולוגי. נשמר כעדכון של הגרסה שעליה
 * התבססה העריכה; שאר שדות ההקלטה (בקרת איכות, דגלים, מיפוי, אזורי עניין) אינם משתנים.
 */
export function RecordingClassificationForm({
  dataset,
  recording,
  onDirtyChange,
}: RecordingClassificationFormProps) {
  const { versions } = useStudyData();
  const { save, failure, isBusy, reloadLatest } = useSaveAction();
  const source = useMemo(
    () => ({ conditionId: recording.conditionId ?? UNCLASSIFIED }),
    [recording.conditionId],
  );
  const recordVersions = useMemo(
    () => pickVersions(versions, [recording.id]),
    [versions, recording.id],
  );
  const { draft, setDraft, isDirty, isOutdated, baseVersions, reset, markSaved } = useDraft(
    source,
    recordVersions,
  );
  const [savedMessage, setSavedMessage] = useState(false);
  useReportUnsaved(isDirty);
  useEffect(() => {
    onDirtyChange(isDirty);
  }, [isDirty, onDirtyChange]);
  const formId = useId();

  const targets = listClassificationTargets(dataset, recording);
  const options = [
    { value: UNCLASSIFIED, label: RECORDING_CLASSIFICATION_LABELS.awaiting },
    ...targets.map((condition) => ({
      value: condition.id,
      label: conditionLabel(condition, dataset, recording.id),
    })),
  ];

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!isDirty) return;
    setSavedMessage(false);
    const conditionId = draft.conditionId === UNCLASSIFIED ? null : draft.conditionId;
    void save(
      withExpectedVersions(
        buildRecordingClassificationChanges(dataset, recording, conditionId),
        baseVersions,
      ),
      conditionId === null
        ? `ההקלטה ${recording.id} הוחזרה לממתינות לסיווג`
        : `סווגה ההקלטה ${recording.id}`,
    ).then((outcome) => {
      if (outcome.ok) {
        markSaved();
        setSavedMessage(true);
      }
    });
  };

  if (targets.length === 0) {
    return (
      <p className="text-sm text-ink-2">
        למפגש של הקלטה זו לא נמצאו תנאי ניסוי, ולכן אי אפשר לסווג אותה כאן.
      </p>
    );
  }

  return (
    <form id={formId} noValidate onSubmit={handleSubmit} className="space-y-4">
      <SaveFeedback
        failure={failure}
        isOutdated={isOutdated}
        onReloadLatest={() => {
          setSavedMessage(false);
          reloadLatest(reset);
        }}
      />
      <Field
        label="תנאי הניסוי (ספר ושפה)"
        hint="אפשר לשייך כמה הקלטות לאותו תנאי, למשל כשההקלטה נקטעה והתחדשה."
        className="max-w-xl"
      >
        {(control) => (
          <SelectInput
            {...control}
            value={draft.conditionId}
            options={options}
            onChange={(conditionId) => {
              setSavedMessage(false);
              setDraft({ conditionId });
            }}
          />
        )}
      </Field>
      <div className="flex flex-wrap items-center gap-3">
        <Button
          variant="primary"
          type="submit"
          disabled={!isDirty || isBusy || isOutdated}
          aria-busy={isBusy}
        >
          שמירת הסיווג
        </Button>
        {isDirty ? (
          <Button
            disabled={isBusy}
            onClick={() => {
              reset();
            }}
          >
            ביטול השינויים
          </Button>
        ) : null}
        <p role="status" className="text-sm text-success-ink">
          {savedMessage && !isDirty ? (
            <span className="inline-flex items-center gap-1.5">
              <CircleCheck size={16} aria-hidden="true" />
              הסיווג נשמר.
            </span>
          ) : null}
        </p>
      </div>
    </form>
  );
}
