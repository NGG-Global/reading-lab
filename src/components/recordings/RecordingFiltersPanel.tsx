import { useState } from 'react';
import type {
  AoiAnnotationStatus,
  ConditionType,
  MappingStatus,
  PrintedLanguage,
  PupilCloudLinkStatus,
  QualityFlag,
  QualityReviewStatus,
  RecordingAvailability,
  ClassificationStatus,
  Story,
} from '../../models';
import { CLASSIFICATION_STATUSES } from '../../services/recordingClassification';
import { QUALITY_FLAGS } from '../../services/recordingEditing';
import { NOT_RECORDED, type RecordingFilters } from '../../services/recordingTable';
import { CONDITION_TYPES } from '../../services/studyProtocol';
import { parseOptionalNumber } from '../../utils/numbers';
import {
  AOI_ANNOTATION_LABELS,
  CONDITION_TYPE_LABELS,
  MAPPING_STATUS_LABELS,
  PRINTED_LANGUAGE_LABELS,
  PUPIL_CLOUD_LINK_LABELS,
  QUALITY_FLAG_LABELS,
  QUALITY_REVIEW_LABELS,
  RECORDING_AVAILABILITY_LABELS,
  CLASSIFICATION_STATUS_LABELS,
} from '../../utils/labels';
import { CheckboxGroup } from '../ui/CheckboxGroup';
import { Field, INPUT_CLASS } from '../ui/Field';
import { toOptions } from '../participants/formHelpers';

const CONDITION_OPTIONS: { value: RecordingFilters['conditionTypes'][number]; label: string }[] = [
  ...toOptions<ConditionType>(CONDITION_TYPE_LABELS, CONDITION_TYPES),
  { value: NOT_RECORDED, label: 'טרם שויכה לתנאי' },
];
const LANGUAGE_OPTIONS: { value: RecordingFilters['printedLanguages'][number]; label: string }[] = [
  ...toOptions<PrintedLanguage>(PRINTED_LANGUAGE_LABELS, ['fictional_script', 'hebrew', 'english']),
  { value: NOT_RECORDED, label: 'טרם שויכה לתנאי' },
];
const CLASSIFICATION_OPTIONS = toOptions<ClassificationStatus>(
  CLASSIFICATION_STATUS_LABELS,
  CLASSIFICATION_STATUSES,
);
const AVAILABILITY_OPTIONS = toOptions<RecordingAvailability>(RECORDING_AVAILABILITY_LABELS, [
  'available',
  'pending_transfer',
  'missing',
  'corrupted',
]);
const QUALITY_OPTIONS = toOptions<QualityReviewStatus>(QUALITY_REVIEW_LABELS, [
  'not_reviewed',
  'requires_review',
  'approved',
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
const CLOUD_OPTIONS = toOptions<PupilCloudLinkStatus>(PUPIL_CLOUD_LINK_LABELS, [
  'linked',
  'not_linked',
]);
const FLAG_OPTIONS = toOptions<QualityFlag>(QUALITY_FLAG_LABELS, QUALITY_FLAGS);

function secondsToMinutesInput(seconds: number | null): string {
  return seconds === null ? '' : String(Math.round((seconds / 60) * 100) / 100);
}

interface DurationInputProps {
  label: string;
  seconds: number | null;
  onChange: (seconds: number | null) => void;
}

/**
 * גבול של טווח המשך, בדקות. הטקסט נשמר בשדה כפי שהוקלד; המסנן מתעדכן רק כאשר
 * הערך תקין, ושדה ריק מבטל את הגבול.
 */
function DurationInput({ label, seconds, onChange }: DurationInputProps) {
  const [text, setText] = useState(() => secondsToMinutesInput(seconds));
  const [lastSeconds, setLastSeconds] = useState(seconds);
  // ניקוי הסינונים מבחוץ מאפס גם את השדה.
  if (seconds !== lastSeconds) {
    setLastSeconds(seconds);
    const parsed = parseOptionalNumber(text);
    const current = parsed.valid && parsed.value !== null ? parsed.value * 60 : null;
    if (current !== seconds) setText(secondsToMinutesInput(seconds));
  }
  const parsed = parseOptionalNumber(text);
  const error = !parsed.valid || (parsed.value !== null && parsed.value < 0);

  return (
    <Field label={label} error={error ? 'יש להזין מספר דקות שאינו שלילי.' : null}>
      {(control) => (
        <input
          {...control}
          type="text"
          inputMode="decimal"
          dir="ltr"
          autoComplete="off"
          value={text}
          onChange={(event) => {
            const next = event.target.value;
            setText(next);
            const value = parseOptionalNumber(next);
            if (value.valid && (value.value === null || value.value >= 0)) {
              onChange(value.value === null ? null : Math.round(value.value * 60));
            }
          }}
          className={INPUT_CLASS}
        />
      )}
    </Field>
  );
}

interface RecordingFiltersPanelProps {
  id: string;
  filters: RecordingFilters;
  stories: readonly Story[];
  onChange: (filters: RecordingFilters) => void;
}

/**
 * לוח הסינון של טבלת ההקלטות. בכל קבוצה אפשר לבחור כמה ערכים. מסנני הסטטוס והמשך
 * חלים על הקלטות בלבד, ולכן הקלטות צפויות חסרות אינן מוצגות כשהם פעילים.
 */
export function RecordingFiltersPanel({ id, filters, stories, onChange }: RecordingFiltersPanelProps) {
  const storyOptions = stories.map((story) => ({ value: story.id, label: story.titleHe }));

  return (
    <section
      id={id}
      aria-label="סינון ההקלטות"
      className="grid gap-x-6 gap-y-4 rounded-lg border border-line bg-surface p-4 md:grid-cols-2 md:p-5"
    >
      <CheckboxGroup
        legend="סקירת הסיווג"
        options={CLASSIFICATION_OPTIONS}
        values={filters.classification}
        onChange={(classification) => {
          onChange({ ...filters, classification });
        }}
      />
      <CheckboxGroup
        legend="תנאי הניסוי"
        options={CONDITION_OPTIONS}
        values={filters.conditionTypes}
        onChange={(conditionTypes) => {
          onChange({ ...filters, conditionTypes });
        }}
      />
      <CheckboxGroup
        legend="שפת הטקסט המודפס"
        options={LANGUAGE_OPTIONS}
        values={filters.printedLanguages}
        onChange={(printedLanguages) => {
          onChange({ ...filters, printedLanguages });
        }}
      />
      <CheckboxGroup
        legend="ספר"
        options={storyOptions}
        values={filters.stories}
        onChange={(selected) => {
          onChange({ ...filters, stories: selected });
        }}
      />
      <CheckboxGroup
        legend="זמינות הקובץ"
        options={AVAILABILITY_OPTIONS}
        values={filters.availability}
        onChange={(availability) => {
          onChange({ ...filters, availability });
        }}
      />
      <CheckboxGroup
        legend="בקרת איכות"
        options={QUALITY_OPTIONS}
        values={filters.qualityReview}
        onChange={(qualityReview) => {
          onChange({ ...filters, qualityReview });
        }}
      />
      <CheckboxGroup
        legend="מיפוי"
        options={MAPPING_OPTIONS}
        values={filters.mapping}
        onChange={(mapping) => {
          onChange({ ...filters, mapping });
        }}
      />
      <CheckboxGroup
        legend="סימון אזורי עניין"
        options={AOI_OPTIONS}
        values={filters.aoiAnnotation}
        onChange={(aoiAnnotation) => {
          onChange({ ...filters, aoiAnnotation });
        }}
      />
      <CheckboxGroup
        legend="קישור ל-Pupil Cloud"
        options={CLOUD_OPTIONS}
        values={filters.pupilCloud}
        onChange={(pupilCloud) => {
          onChange({ ...filters, pupilCloud });
        }}
      />
      <div className="md:col-span-2">
        <CheckboxGroup
          legend="דגלי איכות (לפחות אחד מהמסומנים)"
          options={FLAG_OPTIONS}
          values={filters.qualityFlags}
          onChange={(qualityFlags) => {
            onChange({ ...filters, qualityFlags });
          }}
        />
      </div>
      <fieldset className="min-w-0 md:col-span-2">
        <legend className="text-sm font-medium text-ink">משך ההקלטה (דקות)</legend>
        <p className="mt-0.5 text-xs text-ink-2">
          הקלטות שמשכן לא תועד אינן מוצגות כאשר מוגדר טווח.
        </p>
        <div className="mt-2 grid max-w-md grid-cols-2 gap-3">
          <DurationInput
            label="מ־"
            seconds={filters.durationMinSeconds}
            onChange={(durationMinSeconds) => {
              onChange({ ...filters, durationMinSeconds });
            }}
          />
          <DurationInput
            label="עד"
            seconds={filters.durationMaxSeconds}
            onChange={(durationMaxSeconds) => {
              onChange({ ...filters, durationMaxSeconds });
            }}
          />
        </div>
      </fieldset>
    </section>
  );
}
