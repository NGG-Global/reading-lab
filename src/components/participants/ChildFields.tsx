import { Plus, Trash2 } from 'lucide-react';
import type { ParticipantStatus, Sex, ValidationErrors } from '../../models';
import type { ChildDraft, LanguageExposureDraft } from '../../services/participantEditing';
import {
  getLanguageLabel,
  LANGUAGE_LABELS,
  PARTICIPANT_STATUS_LABELS,
  SEX_LABELS,
} from '../../utils/labels';
import { Button } from '../ui/Button';
import { Field, INPUT_CLASS } from '../ui/Field';
import { SelectInput } from '../ui/SelectInput';
import { errorText, toOptions } from './formHelpers';

const SEX_OPTIONS = toOptions<Sex>(SEX_LABELS, ['female', 'male', 'unknown']);
const STATUS_OPTIONS = toOptions<ParticipantStatus>(PARTICIPANT_STATUS_LABELS, [
  'registered',
  'active',
  'completed',
  'withdrawn',
]);

interface ChildFieldsProps {
  draft: ChildDraft;
  errors: ValidationErrors;
  onChange: (draft: ChildDraft) => void;
}

/** שדות המשתנים המחקריים של ילד/ה. אין שדות לשם, לתאריך לידה או לפרטי קשר. */
export function ChildFields({ draft, errors, onChange }: ChildFieldsProps) {
  const updateExposure = (index: number, patch: Partial<LanguageExposureDraft>) => {
    onChange({
      ...draft,
      languageExposure: draft.languageExposure.map((entry, entryIndex) =>
        entryIndex === index ? { ...entry, ...patch } : entry,
      ),
    });
  };

  return (
    <div className="space-y-5">
      <div className="grid gap-4 sm:grid-cols-2">
        <Field
          label="קוד נבדק"
          error={errorText(errors, 'code')}
          hint="הקוד נשמר כפי שהוזן, כולל אפסים מובילים וסיומת אות (למשל 007 או 012A)."
        >
          {(control) => (
            <input
              {...control}
              type="text"
              dir="ltr"
              autoComplete="off"
              spellCheck={false}
              value={draft.code}
              onChange={(event) => {
                onChange({ ...draft, code: event.target.value });
              }}
              className={INPUT_CLASS}
            />
          )}
        </Field>

        <Field label="מין">
          {(control) => (
            <SelectInput
              {...control}
              value={draft.sex}
              options={SEX_OPTIONS}
              onChange={(sex) => {
                onChange({ ...draft, sex });
              }}
            />
          )}
        </Field>

        <Field
          label="מזהה משפחה (לא חובה)"
          error={errorText(errors, 'familyId')}
          hint="מזהה משותף לתאומים ולאחים, למשל RL-F-002."
        >
          {(control) => (
            <input
              {...control}
              type="text"
              dir="ltr"
              autoComplete="off"
              spellCheck={false}
              value={draft.familyId}
              onChange={(event) => {
                onChange({ ...draft, familyId: event.target.value });
              }}
              className={INPUT_CLASS}
            />
          )}
        </Field>

        <Field label="סטטוס הרישום">
          {(control) => (
            <SelectInput
              {...control}
              value={draft.status}
              options={STATUS_OPTIONS}
              onChange={(status) => {
                onChange({ ...draft, status });
              }}
            />
          )}
        </Field>

        <Field
          label="תאריך הרישום"
          error={errorText(errors, 'registeredOn')}
          hint="שדה ריק – התאריך לא תועד."
        >
          {(control) => (
            <input
              {...control}
              type="date"
              value={draft.registeredOn}
              onChange={(event) => {
                onChange({ ...draft, registeredOn: event.target.value });
              }}
              className={INPUT_CLASS}
            />
          )}
        </Field>
      </div>

      <fieldset className="min-w-0">
        <legend className="text-sm font-medium text-navy-900">חשיפה לשפות (לא חובה)</legend>
        <p className="mt-0.5 text-xs leading-relaxed text-slate-600">
          אפשר להשאיר את האחוז ריק כאשר הוא לא דווח. שדה ריק אינו נשמר כאפס.
        </p>
        {draft.languageExposure.length === 0 ? (
          <p className="mt-2 text-sm text-slate-600">לא דווח מידע על חשיפה לשפות.</p>
        ) : (
          <ul className="mt-2 space-y-3">
            {draft.languageExposure.map((entry, index) => {
              const knownCodes = Object.keys(LANGUAGE_LABELS);
              const codes =
                entry.language === '' || knownCodes.includes(entry.language)
                  ? knownCodes
                  : [...knownCodes, entry.language];
              return (
                // הסדר ברשימה קבוע בזמן העריכה, ולכן המיקום משמש כמפתח.
                <li key={index} className="flex flex-wrap items-start gap-3">
                  <Field
                    label={`שפה ${String(index + 1)}`}
                    error={errorText(errors, `languageExposure.${String(index)}.language`)}
                    className="min-w-40 flex-1"
                  >
                    {(control) => (
                      <SelectInput
                        {...control}
                        value={entry.language}
                        options={[
                          { value: '', label: 'בחירת שפה' },
                          ...codes.map((code) => ({ value: code, label: getLanguageLabel(code) })),
                        ]}
                        onChange={(language) => {
                          updateExposure(index, { language });
                        }}
                      />
                    )}
                  </Field>
                  <Field
                    label="אחוז חשיפה"
                    error={errorText(errors, `languageExposure.${String(index)}.percent`)}
                    className="w-32"
                  >
                    {(control) => (
                      <input
                        {...control}
                        type="text"
                        inputMode="decimal"
                        dir="ltr"
                        value={entry.percent}
                        onChange={(event) => {
                          updateExposure(index, { percent: event.target.value });
                        }}
                        className={INPUT_CLASS}
                      />
                    )}
                  </Field>
                  <Button
                    variant="ghost"
                    className="mt-6 px-3"
                    aria-label={`הסרת שפה ${String(index + 1)}`}
                    onClick={() => {
                      onChange({
                        ...draft,
                        languageExposure: draft.languageExposure.filter(
                          (_, entryIndex) => entryIndex !== index,
                        ),
                      });
                    }}
                  >
                    <Trash2 size={18} aria-hidden="true" />
                  </Button>
                </li>
              );
            })}
          </ul>
        )}
        {errors.languageExposure ? (
          <p className="mt-2 text-sm text-red-700">{errorText(errors, 'languageExposure')}</p>
        ) : null}
        <Button
          className="mt-3"
          icon={<Plus size={16} aria-hidden="true" />}
          onClick={() => {
            onChange({
              ...draft,
              languageExposure: [...draft.languageExposure, { language: '', percent: '' }],
            });
          }}
        >
          הוספת שפה
        </Button>
      </fieldset>
    </div>
  );
}
