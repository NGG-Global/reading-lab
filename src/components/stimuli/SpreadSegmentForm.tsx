import { Clock, TriangleAlert } from 'lucide-react';
import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react';
import { useDraft } from '../../hooks/useDraft';
import { useReportUnsaved } from '../../hooks/useReportUnsaved';
import { useSaveAction } from '../../hooks/useSaveAction';
import { useStudyData } from '../../hooks/useStudyData';
import { useReviewerCode } from '../../hooks/useWorkspace';
import type { Recording, SpreadSegment, StudyDataset, ValidationErrors } from '../../models';
import {
  buildSpreadSegmentChanges,
  createSpreadSegmentDraft,
  playerSecondsToField,
  spreadSegmentWarnings,
  validateSpreadSegmentDraft,
  type SpreadSegmentDraft,
} from '../../services/spreadSegmentEditing';
import type { EditionSlot } from '../../services/stimulusLibrary';
import { hasErrors } from '../../services/validationErrors';
import { pickVersions, withExpectedVersions } from '../../services/writePlan';
import { formatNumber } from '../../utils/format';
import { formatSlotLabel, SEGMENT_FLAG_LABELS } from '../../utils/labels';
import { errorText, focusFirstInvalidField } from '../participants/formHelpers';
import { SaveFeedback } from '../sync/SaveFeedback';
import { Button } from '../ui/Button';
import { CheckboxField } from '../ui/CheckboxField';
import { Field, INPUT_CLASS } from '../ui/Field';
import { LtrText } from '../ui/LtrText';

interface SpreadSegmentFormProps {
  dataset: StudyDataset;
  recording: Recording;
  /** המקום ברצף שמסומן. בסימון חדש – הגרסה העדכנית שלו. */
  slot: EditionSlot;
  /** `null` – סימון חדש. אחרת – תיקון של מקטע קיים. */
  segment: SpreadSegment | null;
  /** זמן הנגן המושהה, בשניות, כשהווידאו אושר כשייך לקטע. */
  playerTime: number | null;
  saveBlockedReason: string | null;
  onDirtyChange: (isDirty: boolean) => void;
  /** נקרא רק לאחר שהשמירה אושרה במאגר. */
  onSaved: (segmentId: string) => void;
  extraActions?: ReactNode;
}

/**
 * סימון או תיקון של מקטע אחד בציר הכפולות: התחלה וסוף של הצגה יציבה של תמונת ייחוס,
 * בזמן הנגן מתחילת קובץ הווידאו. הזמנים נקלטים מהנגן המושהה ונשארים ניתנים לעריכה. מקטע
 * שסומן על גרסה קודמת של התמונה נשאר עליה, אלא אם המשתמש/ת בוחר/ת במפורש לסמן אותו מחדש
 * על הגרסה העדכנית.
 */
export function SpreadSegmentForm({
  dataset,
  recording,
  slot,
  segment,
  playerTime,
  saveBlockedReason,
  onDirtyChange,
  onSaved,
  extraActions,
}: SpreadSegmentFormProps) {
  const { versions } = useStudyData();
  const reviewer = useReviewerCode();
  const { save, failure, isBusy, reloadLatest } = useSaveAction();
  const currentImageId = slot.current.id;
  const source = useMemo(
    () => createSpreadSegmentDraft(segment, currentImageId),
    [segment, currentImageId],
  );
  const recordVersions = useMemo(
    () => (segment ? pickVersions(versions, [segment.id]) : {}),
    [versions, segment],
  );
  const { draft, setDraft, isDirty, isOutdated, baseVersions, reset, markSaved } = useDraft(
    source,
    recordVersions,
  );
  const [errors, setErrors] = useState<ValidationErrors>({});
  useReportUnsaved(isDirty);
  useEffect(() => {
    onDirtyChange(isDirty);
  }, [isDirty, onDirtyChange]);

  const warnings = spreadSegmentWarnings(draft, dataset, recording, segment);
  const markedImage = slot.revisions.find((image) => image.id === draft.referenceImageId) ?? null;
  const onOlderRevision = segment !== null && segment.referenceImageId !== slot.current.id;

  const update = (next: Partial<SpreadSegmentDraft>) => {
    setDraft({ ...draft, ...next });
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (saveBlockedReason !== null) return;
    const nextErrors = validateSpreadSegmentDraft(draft, dataset, segment, reviewer);
    setErrors(nextErrors);
    if (hasErrors(nextErrors) || reviewer === null) {
      focusFirstInvalidField(event.currentTarget);
      return;
    }
    const changes = buildSpreadSegmentChanges(dataset, recording.id, draft, segment, {
      reviewer,
      now: new Date(),
    });
    const id = changes.spreadSegments?.[0]?.id ?? '';
    void save(
      withExpectedVersions(changes, baseVersions),
      segment ? `תוקן מקטע בציר הכפולות ${id}` : `סומן מקטע בציר הכפולות ${id}`,
    ).then((outcome) => {
      // בכישלון הטופס נשאר כפי שהוזן.
      if (!outcome.ok) return;
      markSaved();
      setErrors({});
      onSaved(id);
    });
  };

  const canCapture = playerTime !== null;
  const captureButton = (field: 'start' | 'end', label: string) => (
    <Button
      size="sm"
      icon={<Clock size={15} aria-hidden="true" />}
      disabled={!canCapture}
      onClick={() => {
        if (playerTime === null) return;
        update({ [field]: playerSecondsToField(playerTime) });
      }}
    >
      {label}
    </Button>
  );

  return (
    <form noValidate onSubmit={handleSubmit} className="space-y-4">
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

      <p className="text-sm text-ink">
        {segment ? 'תיקון מקטע של ' : 'סימון '}
        <span className="font-semibold">{formatSlotLabel(slot)}</span>
        {markedImage ? ` · גרסה ${formatNumber(markedImage.revision)}` : null}
      </p>

      {onOlderRevision ? (
        <div className="rounded-md border border-warning-line bg-warning-soft px-3 py-2 text-sm text-warning-ink">
          <p>
            המקטע סומן על גרסה קודמת של התמונה. הוא נשאר עליה, אלא אם בוחרים במפורש לסמן אותו
            מחדש על הגרסה העדכנית לאחר צפייה.
          </p>
          <CheckboxField
            checked={draft.referenceImageId === slot.current.id}
            onChange={(checked) => {
              update({ referenceImageId: checked ? slot.current.id : segment.referenceImageId });
            }}
          >
            {`לסמן מחדש על הגרסה העדכנית (גרסה ${formatNumber(slot.current.revision)})`}
          </CheckboxField>
        </div>
      ) : null}
      {errorText(errors, 'referenceImageId') ? (
        <p className="text-sm text-danger-ink">{errorText(errors, 'referenceImageId')}</p>
      ) : null}

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-2">
          <Field
            label="תחילת ההצגה היציבה"
            error={errorText(errors, 'start')}
            hint="זמן הנגן מתחילת קובץ הווידאו, למשל 1:05.250."
          >
            {(control) => (
              <input
                {...control}
                type="text"
                inputMode="decimal"
                dir="ltr"
                autoComplete="off"
                spellCheck={false}
                value={draft.start}
                onChange={(event) => {
                  update({ start: event.target.value });
                }}
                className={INPUT_CLASS}
              />
            )}
          </Field>
          {captureButton('start', 'קליטת ההתחלה מהנגן')}
        </div>
        <div className="space-y-2">
          <Field label="סוף ההצגה היציבה" error={errorText(errors, 'end')} hint="חייב להיות אחרי ההתחלה.">
            {(control) => (
              <input
                {...control}
                type="text"
                inputMode="decimal"
                dir="ltr"
                autoComplete="off"
                spellCheck={false}
                value={draft.end}
                onChange={(event) => {
                  update({ end: event.target.value });
                }}
                className={INPUT_CLASS}
              />
            )}
          </Field>
          {captureButton('end', 'קליטת הסוף מהנגן')}
        </div>
      </div>
      <p className="text-xs leading-relaxed text-ink-2">
        {canCapture
          ? 'הזמן נקלט מהנגן המושהה, ואפשר לתקן אותו ידנית לפני השמירה.'
          : 'הקליטה מהנגן זמינה כשהווידאו אושר כשייך לקטע והנגן מושהה.'}
      </p>

      {warnings.length > 0 ? (
        <ul className="space-y-1 rounded-md border border-warning-line bg-warning-soft px-3 py-2 text-sm text-warning-ink">
          {warnings.map((warning) => (
            <li key={warning} className="flex items-start gap-2">
              <TriangleAlert size={15} className="mt-0.5 shrink-0" aria-hidden="true" />
              <span>{`${SEGMENT_FLAG_LABELS[warning]}. אפשר לשמור; הממצא יוצג בציר עד שיתוקן.`}</span>
            </li>
          ))}
        </ul>
      ) : null}

      <p className="text-sm text-ink-2">
        {reviewer === null ? (
          <span className="text-danger-ink">
            לחברות שלך במחקר לא הוגדר קוד חוקר/ת, ולכן אי אפשר לסמן מקטע.
          </span>
        ) : (
          <>
            הסוקר/ת: <LtrText mono className="text-ink">{reviewer}</LtrText> (המשתמש/ת המחובר/ת).
            מועד הסימון נקבע בשמירה.
          </>
        )}
      </p>
      {saveBlockedReason !== null ? <p className="text-sm text-warning-ink">{saveBlockedReason}</p> : null}

      <div className="flex flex-wrap items-center gap-2">
        <Button
          variant="primary"
          type="submit"
          disabled={!isDirty || isBusy || isOutdated || saveBlockedReason !== null || reviewer === null}
          aria-busy={isBusy}
        >
          {segment ? 'שמירת התיקון' : 'שמירה ומעבר לכפולה הבאה'}
        </Button>
        {extraActions}
      </div>
    </form>
  );
}
