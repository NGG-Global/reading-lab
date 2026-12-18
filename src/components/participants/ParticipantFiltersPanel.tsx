import type {
  MappingStatus,
  ParticipantStatus,
  ParticipationStatus,
  QualityReviewStatus,
} from '../../models';
import { NO_RESEARCHER, type ParticipantFilters } from '../../services/participantTable';
import {
  MAPPING_STATUS_LABELS,
  PARTICIPANT_STATUS_LABELS,
  PARTICIPATION_STATUS_LABELS,
  QUALITY_REVIEW_LABELS,
  QUESTIONNAIRE_STATUS_LABELS,
  SESSION_STATUS_LABELS,
} from '../../utils/labels';
import { CheckboxGroup } from '../ui/CheckboxGroup';
import { toOptions } from './formHelpers';

const SESSION_STATUS_OPTIONS: { value: ParticipantFilters['sessionStatuses'][number]; label: string }[] =
  [
    ...toOptions(SESSION_STATUS_LABELS, ['scheduled', 'completed', 'cancelled']),
    { value: 'no_session', label: 'ללא מפגש' },
  ];

const QUESTIONNAIRE_OPTIONS: {
  value: ParticipantFilters['questionnaireStatuses'][number];
  label: string;
}[] = [
  ...toOptions(QUESTIONNAIRE_STATUS_LABELS, ['not_sent', 'sent', 'completed']),
  { value: 'no_record', label: 'אין רשומת שאלון' },
];

const PARTICIPATION_OPTIONS = toOptions<ParticipationStatus>(PARTICIPATION_STATUS_LABELS, [
  'full',
  'partial',
  'none',
  'unknown',
]);
const REGISTRATION_OPTIONS = toOptions<ParticipantStatus>(PARTICIPANT_STATUS_LABELS, [
  'registered',
  'active',
  'completed',
  'withdrawn',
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

const OTHER_OPTIONS = [
  { value: 'missingRecordings', label: 'הקלטות חסרות בלבד' },
  { value: 'includeArchived', label: 'הצגת רשומות בארכיון' },
] as const;

interface ParticipantFiltersPanelProps {
  id: string;
  filters: ParticipantFilters;
  researcherIds: readonly string[];
  onChange: (filters: ParticipantFilters) => void;
}

/** לוח הסינון של טבלת הנבדקים. בכל קבוצה אפשר לבחור כמה ערכים. */
export function ParticipantFiltersPanel({
  id,
  filters,
  researcherIds,
  onChange,
}: ParticipantFiltersPanelProps) {
  const researcherOptions = [
    ...researcherIds.map((researcherId) => ({ value: researcherId, label: researcherId })),
    { value: NO_RESEARCHER, label: 'לא נרשם חוקר/ת' },
  ];
  const otherValues = OTHER_OPTIONS.map((option) => option.value).filter((key) => filters[key]);

  return (
    <section
      id={id}
      aria-label="סינון הנבדקים"
      className="grid gap-x-6 gap-y-4 rounded-lg border border-line bg-surface p-4 md:grid-cols-2 md:p-5"
    >
      <CheckboxGroup
        legend="חוקר/ת"
        options={researcherOptions}
        values={filters.researchers}
        onChange={(researchers) => {
          onChange({ ...filters, researchers });
        }}
      />
      <CheckboxGroup
        legend="סטטוס המפגש"
        options={SESSION_STATUS_OPTIONS}
        values={filters.sessionStatuses}
        onChange={(sessionStatuses) => {
          onChange({ ...filters, sessionStatuses });
        }}
      />
      <CheckboxGroup
        legend="מידת ההשתתפות במפגש"
        options={PARTICIPATION_OPTIONS}
        values={filters.participation}
        onChange={(participation) => {
          onChange({ ...filters, participation });
        }}
      />
      <CheckboxGroup
        legend="סטטוס הרישום"
        options={REGISTRATION_OPTIONS}
        values={filters.registrationStatuses}
        onChange={(registrationStatuses) => {
          onChange({ ...filters, registrationStatuses });
        }}
      />
      <CheckboxGroup
        legend="שאלון CDI-III"
        options={QUESTIONNAIRE_OPTIONS}
        values={filters.questionnaireStatuses}
        onChange={(questionnaireStatuses) => {
          onChange({ ...filters, questionnaireStatuses });
        }}
      />
      <CheckboxGroup
        legend="בקרת איכות ההקלטות"
        options={QUALITY_OPTIONS}
        values={filters.qualityReview}
        onChange={(qualityReview) => {
          onChange({ ...filters, qualityReview });
        }}
      />
      <CheckboxGroup
        legend="מיפוי ההקלטות"
        options={MAPPING_OPTIONS}
        values={filters.mapping}
        onChange={(mapping) => {
          onChange({ ...filters, mapping });
        }}
      />
      <CheckboxGroup
        legend="סינונים נוספים"
        options={OTHER_OPTIONS}
        values={otherValues}
        onChange={(values) => {
          onChange({
            ...filters,
            missingRecordings: values.includes('missingRecordings'),
            includeArchived: values.includes('includeArchived'),
          });
        }}
      />
    </section>
  );
}
