import { useMemo, useState, type FormEvent } from 'react';
import { useDraft } from '../../hooks/useDraft';
import { useStudyData } from '../../hooks/useStudyData';
import { useUnsavedGuard } from '../../hooks/useUnsavedGuard';
import type {
  AoiAnnotationStatus,
  MappingStatus,
  QualityFlag,
  QualityReviewStatus,
  Recording,
  RecordingAvailability,
  StudyDataset,
  ValidationErrors,
} from '../../models';
import {
  buildRecordingChanges,
  createRecordingDraft,
  validateRecordingDraft,
} from '../../services/recordingEditing';
import { hasErrors } from '../../services/validationErrors';
import {
  AOI_ANNOTATION_LABELS,
  MAPPING_STATUS_LABELS,
  QUALITY_FLAG_LABELS,
  QUALITY_REVIEW_LABELS,
  RECORDING_AVAILABILITY_LABELS,
} from '../../utils/labels';
import { Button } from '../ui/Button';
import { CheckboxGroup } from '../ui/CheckboxGroup';
import { Field, INPUT_CLASS } from '../ui/Field';
import { Modal } from '../ui/Modal';
import { SelectInput } from '../ui/SelectInput';
import { errorText, focusFirstInvalidField, toOptions } from './formHelpers';

const AVAILABILITY_OPTIONS = toOptions<RecordingAvailability>(RECORDING_AVAILABILITY_LABELS, [
  'available',
  'pending_transfer',
  'missing',
  'corrupted',
]);
const QUALITY_OPTIONS = toOptions<QualityReviewStatus>(QUALITY_REVIEW_LABELS, [
  'not_reviewed',
  'approved',
  'requires_review',
  'unusable',
]);
const MAPPING_OPTIONS = toOptions<MappingStatus>(MAPPING_STATUS_LABELS, [
  'not_started',
  'in_progress',
  'completed',
  'failed',
  'not_applicable',
]);
const AOI_OPTIONS = toOptions<AoiAnnotationStatus>(AOI_ANNOTATION_LABELS, [
  'not_started',
  'in_progress',
  'completed',
  'not_applicable',
]);
const FLAG_OPTIONS = toOptions<QualityFlag>(QUALITY_FLAG_LABELS, [
  'poor_calibration',
  'gaze_data_loss',
  'glasses_displaced',
  'scene_camera_obstructed',
  'book_out_of_view',
  'recording_interrupted',
  'short_duration',
  'other',
]);

interface RecordingFormDialogProps {
  dataset: StudyDataset;
  target: { sessionId: string; conditionId: string | null };
  conditionLabel: string;
  /** `null` – הפניה חדשה. */
  recording: Recording | null;
  onClose: () => void;
}

/**
 * טופס הפניה להקלטה. נרשמים מטא־נתונים בלבד: הטופס אינו כולל בחירת קובץ,
 * וקובצי וידאו אינם מועלים למערכת.
 */
export function RecordingFormDialog({
  dataset,
  target,
  conditionLabel,
  recording,
  onClose,
}: RecordingFormDialogProps) {
  const { applyChanges, isBusy } = useStudyData();
  const source = useMemo(() => createRecordingDraft(recording), [recording]);
  const { draft, setDraft, isDirty } = useDraft(source);
  const [errors, setErrors] = useState<ValidationErrors>({});
  const [saveFailed, setSaveFailed] = useState(false);
  const { guard, dialog } = useUnsavedGuard(isDirty);
  const formId = 'recording-form';

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const nextErrors = validateRecordingDraft(draft);
    setErrors(nextErrors);
    if (hasErrors(nextErrors)) {
      focusFirstInvalidField(event.currentTarget);
      return;
    }

    const saved = buildRecordingChanges(dataset, target, recording?.id ?? null, draft);
    void applyChanges(
      saved.changes,
      recording ? `עודכנה ההפניה להקלטה ${saved.recordingId}` : `נוספה הפניה להקלטה ${saved.recordingId}`,
    ).then((ok) => {
      if (ok) {
        onClose();
      } else {
        setSaveFailed(true);
      }
    });
  };

  return (
    <Modal
      title={recording ? 'עריכת הפניה להקלטה' : 'הוספת הפניה להקלטה'}
      description={`${conditionLabel}. נרשמים פרטי ההקלטה בלבד; אין העלאה של קובצי וידאו.`}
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
            שמירת ההפניה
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
        {saveFailed ? (
          <p role="alert" className="text-sm text-danger-ink">
            השמירה נכשלה. אפשר לנסות שוב.
          </p>
        ) : null}

        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            label="מזהה ההקלטה ב-Pupil Cloud (לא חובה)"
            error={errorText(errors, 'pupilCloudId')}
            hint="מזהה בלבד. המערכת אינה מתחברת ל-Pupil Cloud."
          >
            {(control) => (
              <input
                {...control}
                type="text"
                dir="ltr"
                autoComplete="off"
                spellCheck={false}
                value={draft.pupilCloudId}
                onChange={(event) => {
                  setDraft({ ...draft, pupilCloudId: event.target.value });
                }}
                className={INPUT_CLASS}
              />
            )}
          </Field>
          <Field
            label="משך ההקלטה בשניות"
            error={errorText(errors, 'durationSeconds')}
            hint="שדה ריק – המשך אינו ידוע."
          >
            {(control) => (
              <input
                {...control}
                type="text"
                inputMode="decimal"
                dir="ltr"
                value={draft.durationSeconds}
                onChange={(event) => {
                  setDraft({ ...draft, durationSeconds: event.target.value });
                }}
                className={INPUT_CLASS}
              />
            )}
          </Field>
          <Field label="זמינות הקובץ">
            {(control) => (
              <SelectInput
                {...control}
                value={draft.availability}
                options={AVAILABILITY_OPTIONS}
                onChange={(availability) => {
                  setDraft({ ...draft, availability });
                }}
              />
            )}
          </Field>
          <Field label="בקרת איכות">
            {(control) => (
              <SelectInput
                {...control}
                value={draft.qualityReview}
                options={QUALITY_OPTIONS}
                onChange={(qualityReview) => {
                  setDraft({ ...draft, qualityReview });
                }}
              />
            )}
          </Field>
          <Field label="מיפוי">
            {(control) => (
              <SelectInput
                {...control}
                value={draft.mapping}
                options={MAPPING_OPTIONS}
                onChange={(mapping) => {
                  setDraft({ ...draft, mapping });
                }}
              />
            )}
          </Field>
          <Field label="סימון אזורי עניין (AOI)">
            {(control) => (
              <SelectInput
                {...control}
                value={draft.aoiAnnotation}
                options={AOI_OPTIONS}
                onChange={(aoiAnnotation) => {
                  setDraft({ ...draft, aoiAnnotation });
                }}
              />
            )}
          </Field>
        </div>

        <CheckboxGroup
          legend="הערות איכות"
          options={FLAG_OPTIONS}
          values={draft.qualityFlags}
          onChange={(qualityFlags) => {
            setDraft({ ...draft, qualityFlags });
          }}
        />
      </form>
      {dialog}
    </Modal>
  );
}
