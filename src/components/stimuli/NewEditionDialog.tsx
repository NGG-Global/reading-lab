import { useId, useMemo, useState, type FormEvent } from 'react';
import { useReferenceImageStore } from '../../hooks/useReferenceImageStore';
import { useReportUnsaved } from '../../hooks/useReportUnsaved';
import { useSaveAction } from '../../hooks/useSaveAction';
import { useStoreStimulusImages } from '../../hooks/useStoreStimulusImages';
import { useUnsavedGuard } from '../../hooks/useUnsavedGuard';
import type { ReferenceImageKind, StudyDataset, ValidationErrors } from '../../models';
import type { ImageSetReadResult } from '../../services/stimulusImport';
import {
  buildNewEditionChanges,
  createEditionDraft,
  EDITION_FICTIONAL_BOOK,
  findEditionsWithSameImages,
  validateEditionDraft,
  type EditionDraft,
} from '../../services/stimulusLibrary';
import { hasErrors } from '../../services/validationErrors';
import { formatNumber } from '../../utils/format';
import { PRINTED_LANGUAGE_LABELS, REFERENCE_IMAGE_KIND_LABELS } from '../../utils/labels';
import { errorText, focusFirstInvalidField, withEmptyOption } from '../participants/formHelpers';
import { SaveFeedback } from '../sync/SaveFeedback';
import { Button } from '../ui/Button';
import { CheckboxField } from '../ui/CheckboxField';
import { Field, INPUT_CLASS } from '../ui/Field';
import { Modal } from '../ui/Modal';
import { SelectInput } from '../ui/SelectInput';
import { ImageSetIssues, ImageSetPicker } from './ImageSetPicker';
import { editionTitle, newImageLabels } from './stimulusText';

/** סיכום של סט שנקרא בהצלחה: מספר התמונות לפי סוג, והקבצים שלא נקראו. */
export function ImageSetSummary({ result }: { result: ImageSetReadResult }) {
  const counts: Record<ReferenceImageKind, number> = { cover: 0, title: 0, spread: 0 };
  for (const image of result.images) counts[image.kind] += 1;
  const parts = (['cover', 'title', 'spread'] as const)
    .filter((kind) => counts[kind] > 0)
    .map((kind) => `${REFERENCE_IMAGE_KIND_LABELS[kind]}: ${formatNumber(counts[kind])}`);
  return (
    <div role="status" className="rounded-md border border-line bg-surface-sunken px-3 py-2 text-sm text-ink-2">
      <p className="text-ink">{`${result.images.length === 1 ? 'נקראה תמונה תקינה אחת' : `נקראו ${formatNumber(result.images.length)} תמונות תקינות`} (${parts.join(' · ')}).`}</p>
      {result.previewIgnored ? <p>תמונת התצוגה המקדימה לא נקראה.</p> : null}
      {result.ignoredFiles > 0 ? (
        <p>{result.ignoredFiles === 1
            ? 'קובץ אחד שאינו באינדקס לא נקרא.'
            : `${formatNumber(result.ignoredFiles)} קבצים שאינם באינדקס לא נקראו.`}</p>
      ) : null}
    </div>
  );
}

interface NewEditionDialogProps {
  dataset: StudyDataset;
  onClose: () => void;
}

const LANGUAGE_OPTIONS = withEmptyOption(
  (['hebrew', 'english', 'fictional_script'] as const).map((value) => ({
    value,
    label: PRINTED_LANGUAGE_LABELS[value],
  })),
  'בחירת שפה',
);

/**
 * מהדורה חדשה בספריית הגירויים: ספר, שפת הדפסה, קוד מהדורה וסט תמונות שנבחר במכשיר.
 * נשמרים מטא-נתונים וגיבוב התוכן של כל תמונה. התמונות עצמן נשמרות במאגר הפרטי של המחקר
 * כשהשמירה מופעלת ונבחרה; אחרת הן נשארות בזיכרון הדפדפן בלבד.
 */
export function NewEditionDialog({ dataset, onClose }: NewEditionDialogProps) {
  const formId = useId();
  const store = useReferenceImageStore();
  const { save, failure, isBusy } = useSaveAction();
  const [draft, setDraft] = useState<EditionDraft>(createEditionDraft);
  const [result, setResult] = useState<ImageSetReadResult | null>(null);
  const [errors, setErrors] = useState<ValidationErrors>({});
  const [setMissing, setSetMissing] = useState(false);
  const files = useStoreStimulusImages();
  const [storeImages, setStoreImages] = useState(true);
  const [separateEdition, setSeparateEdition] = useState(false);
  const [duplicateBlocked, setDuplicateBlocked] = useState(false);
  const identical = useMemo(
    () => (result === null ? [] : findEditionsWithSameImages(dataset, result.images)),
    [dataset, result],
  );
  const isDirty =
    draft.book !== '' || draft.printedLanguage !== '' || draft.editionCode !== '' || result !== null;
  useReportUnsaved(isDirty);
  const { guard, dialog } = useUnsavedGuard(isDirty);

  const bookOptions = useMemo(
    () =>
      withEmptyOption(
        [
          ...dataset.stories.map((story) => ({ value: story.id, label: story.titleHe })),
          { value: EDITION_FICTIONAL_BOOK, label: 'הספר בכתב המומצא' },
        ],
        'בחירת ספר',
      ),
    [dataset.stories],
  );

  const update = (next: Partial<EditionDraft>) => {
    setDraft({ ...draft, ...next });
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const nextErrors = validateEditionDraft(
      draft,
      dataset,
      dataset.stories.map((story) => story.id),
    );
    setErrors(nextErrors);
    const images = result?.issues.length === 0 ? result.images : null;
    setSetMissing(images === null);
    if (hasErrors(nextErrors) || images === null) {
      focusFirstInvalidField(event.currentTarget);
      return;
    }
    if (identical.length > 0 && !separateEdition) {
      setDuplicateBlocked(true);
      return;
    }
    const changes = buildNewEditionChanges(dataset, draft, images);
    void save(changes, `נוספה מהדורה ${draft.editionCode.trim()} לספריית הגירויים`).then((outcome) => {
      if (!outcome.ok) return;
      // התמונות נכנסות לזיכרון רק אחרי שהשמירה אושרה.
      store.register(images);
      if (files.canStore && storeImages) {
        const labels = newImageLabels(images);
        void files.store(
          (changes.referenceImages ?? []).map((image, index) => ({
            image: { ...image, id: outcome.createdIds[image.id] ?? image.id },
            bytes: images[index]?.bytes ?? new Uint8Array(),
            label: labels[index] ?? '',
          })),
          'stimulus_set',
        );
      }
      onClose();
    });
  };

  const close = () => {
    guard(onClose);
  };

  return (
    <Modal
      title="מהדורה חדשה"
      description="ספר, שפת הדפסה ומהדורה, עם סט תמונות הייחוס שלה."
      onClose={close}
      footer={
        <>
          <Button onClick={close}>ביטול</Button>
          <Button variant="primary" type="submit" form={formId} disabled={isBusy} aria-busy={isBusy}>
            שמירת המהדורה
          </Button>
        </>
      }
    >
      <form id={formId} noValidate onSubmit={handleSubmit} className="space-y-4">
        {hasErrors(errors) || setMissing ? (
          <p
            role="alert"
            className="rounded-md border border-danger-line bg-danger-soft px-3 py-2 text-sm text-danger-ink"
          >
            {[
              hasErrors(errors) ? 'לא ניתן לשמור: יש לתקן את השדות המסומנים.' : null,
              setMissing ? 'יש לבחור סט תמונות תקין לפני השמירה.' : null,
            ]
              .filter((text) => text !== null)
              .join(' ')}
          </p>
        ) : null}
        <SaveFeedback failure={failure} />
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="הספר" error={errorText(errors, 'book')}>
            {(control) => (
              <SelectInput
                {...control}
                value={draft.book}
                options={bookOptions}
                onChange={(book) => {
                  update({
                    book,
                    ...(book === EDITION_FICTIONAL_BOOK
                      ? { printedLanguage: 'fictional_script' as const }
                      : draft.printedLanguage === 'fictional_script'
                        ? { printedLanguage: '' as const }
                        : {}),
                  });
                }}
              />
            )}
          </Field>
          <Field label="שפת ההדפסה" error={errorText(errors, 'printedLanguage')}>
            {(control) => (
              <SelectInput
                {...control}
                value={draft.printedLanguage}
                options={LANGUAGE_OPTIONS}
                onChange={(printedLanguage) => {
                  update({ printedLanguage });
                }}
              />
            )}
          </Field>
        </div>
        <Field
          label="קוד המהדורה"
          error={errorText(errors, 'editionCode')}
          hint="מזהה בלבד, למשל HE-2019-HB: אותיות לטיניות, ספרות, נקודה, מקף וקו תחתון. ייחודי לספר ולשפה."
        >
          {(control) => (
            <input
              {...control}
              type="text"
              dir="ltr"
              autoComplete="off"
              spellCheck={false}
              maxLength={40}
              value={draft.editionCode}
              onChange={(event) => {
                update({ editionCode: event.target.value });
              }}
              className={INPUT_CLASS}
            />
          )}
        </Field>

        <fieldset className="space-y-2">
          <legend className="text-sm font-medium text-ink">סט תמונות הייחוס</legend>
          <ImageSetPicker
            onLoaded={(next) => {
              setSetMissing(false);
              setSeparateEdition(false);
              setDuplicateBlocked(false);
              setResult(next);
            }}
          />
          {result === null ? null : result.issues.length > 0 ? (
            <ImageSetIssues issues={result.issues} />
          ) : (
            <ImageSetSummary result={result} />
          )}
          {identical.length > 0 ? (
            <div
              role="alert"
              className="space-y-1 rounded-md border border-warning-line bg-warning-soft px-3 py-2 text-sm text-warning-ink"
            >
              <p>
                {`אותן תמונות בדיוק כבר נמצאות במהדורה קיימת: ${identical
                  .map((edition) => `${editionTitle(edition, dataset.stories)}${edition.archivedOn === null ? '' : ' (בארכיון)'}`)
                  .join(', ')}. כדי לצרף קבצים למהדורה קיימת בוחרים אותם בכרטיס שלה.`}
              </p>
              <CheckboxField
                checked={separateEdition}
                onChange={(checked) => {
                  setSeparateEdition(checked);
                  setDuplicateBlocked(false);
                }}
              >
                זו מהדורה נפרדת, ויש ליצור אותה למרות הזהות
              </CheckboxField>
              {duplicateBlocked ? <p className="font-medium">המהדורה לא נשמרה: נדרש אישור.</p> : null}
            </div>
          ) : null}
        </fieldset>
        {files.canStore ? (
          <CheckboxField
            checked={storeImages}
            onChange={setStoreImages}
            hint={
              files.isMemory
                ? 'הדגמה: התמונות נשמרות בזיכרון הדפדפן בלבד ונעלמות בטעינה מחדש.'
                : 'התמונות נשמרות כעותקים במאגר הפרטי של המחקר, ונטענות אוטומטית בפתיחת הספר.'
            }
          >
            שמירת התמונות במאגר המחקר
          </CheckboxField>
        ) : null}
        <p className="text-xs leading-relaxed text-ink-2">
          מבנה המהדורה (המקומות ברצף וסוג כל תמונה) נקבע בשמירה זו ואינו משתנה. מספרי העמודים
          המודפסים מוצגים בלבד ואינם קובעים סדר.
        </p>
      </form>
      {dialog}
    </Modal>
  );
}
