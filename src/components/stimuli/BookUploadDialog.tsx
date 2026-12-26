import { CloudUpload, Trash2 } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { BookUploadPlan, BookUploadTarget } from '../../hooks/bookUploadsContext';
import { useBookUploads } from '../../hooks/useBookUploads';
import { useReportUnsaved } from '../../hooks/useReportUnsaved';
import { useResearchFiles } from '../../hooks/useResearchFiles';
import { useUnsavedGuard } from '../../hooks/useUnsavedGuard';
import type { ReferenceImageKind, StimulusEdition, StudyDataset, ValidationErrors } from '../../models';
import {
  estimateAddedBytes,
  findEditionByIdentity,
  matchPackageToEdition,
  summarizeBook,
  type PackageMatch,
} from '../../services/bookLibrary';
import { canStoreOriginal, inspectBookPackage, type BookPackageReview } from '../../services/bookPackageReader';
import { FREE_PLAN_STORAGE_BYTES, MAX_RESEARCH_FILE_BYTES, storedBytes, storedPackageBytes } from '../../services/researchFiles';
import {
  createEditionDraft,
  EDITION_FICTIONAL_BOOK,
  findEditionsWithSameImages,
  validateEditionDraft,
  type EditionDraft,
} from '../../services/stimulusLibrary';
import { hasErrors } from '../../services/validationErrors';
import { imageDataUrl } from '../../utils/dataUrl';
import { browserDecodesJpeg, browserDecodesPng } from '../../utils/files';
import { formatCount, formatFileSize, formatNumber } from '../../utils/format';
import { formatSlotLabel, PRINTED_LANGUAGE_LABELS, REFERENCE_IMAGE_KIND_LABELS, STRUCTURE_DIFFERENCE_LABELS } from '../../utils/labels';
import { errorText, withEmptyOption } from '../participants/formHelpers';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';
import { CheckboxField } from '../ui/CheckboxField';
import { Field, INPUT_CLASS } from '../ui/Field';
import { LtrText } from '../ui/LtrText';
import { Modal } from '../ui/Modal';
import { SelectInput } from '../ui/SelectInput';
import { BookPackagePicker, type PickedPackage } from './BookPackagePicker';
import { ARCHIVE_PURITY_LABELS, BOOK_SOURCE_LABELS } from './bookText';
import { ImageSetIssues } from './ImageSetPicker';
import { editionTitle } from './stimulusText';

export type BookUploadMode = 'attach' | 'repair' | 'new_version';

interface BookItem {
  id: string;
  label: string;
  input: PickedPackage['input'];
  /** `null` – הבדיקה טרם הסתיימה. */
  review: BookPackageReview | null;
  coverUrl: string | null;
  draft: EditionDraft;
  /** מהדורה קיימת עם אותן תמונות, שאליה יצורפו הקבצים. `null` – ספר לפי הפרטים שבטופס. */
  attachTo: string | null;
  allowRevisions: boolean;
  storeOriginal: boolean;
}

/** מה יקרה לספר באישור. `blocked` – יש לתקן משהו לפני ההעלאה. */
type ItemPlan =
  | { kind: 'ready'; target: BookUploadTarget; title: string; match: PackageMatch | null }
  | { kind: 'up_to_date'; edition: StimulusEdition }
  | { kind: 'blocked'; errors: ValidationErrors; match: PackageMatch | null; edition: StimulusEdition | null };

const LANGUAGE_OPTIONS = withEmptyOption(
  (['hebrew', 'english', 'fictional_script'] as const).map((value) => ({ value, label: PRINTED_LANGUAGE_LABELS[value] })),
  'בחירת שפה',
);

const MODE_TITLES: Record<BookUploadMode, string> = {
  attach: 'שמירת תמונות הספר בענן',
  repair: 'השלמת קבצים חסרים',
  new_version: 'העלאת גרסה חדשה',
};

function countKinds(review: BookPackageReview): string {
  return (['cover', 'title', 'spread'] as const)
    .map((kind: ReferenceImageKind) => {
      const count = review.images.filter((image) => image.kind === kind).length;
      return `${REFERENCE_IMAGE_KIND_LABELS[kind]}: ${formatNumber(count)}`;
    })
    .join(' · ');
}

/**
 * העלאת ספרים לענן (שלב 19A): בחירה במכשיר, בדיקה מלאה בדפדפן, סקירה ואישור. דבר אינו
 * מועלה לפני האישור. עם `edition` נבחר ספר אחד, ומותאם למהדורה הזו לפי גיבובי התוכן.
 */
export function BookUploadDialog({
  dataset,
  edition = null,
  mode = 'attach',
  onClose,
}: {
  dataset: StudyDataset;
  edition?: StimulusEdition | null;
  mode?: BookUploadMode;
  onClose: () => void;
}) {
  const { snapshot, storage } = useResearchFiles();
  const { start } = useBookUploads();
  const [items, setItems] = useState<BookItem[]>([]);
  const [approved, setApproved] = useState(false);
  const [showErrors, setShowErrors] = useState(false);
  const counter = useRef(0);
  const inspection = useRef<Promise<void>>(Promise.resolve());
  const closed = useRef(false);
  const removed = useRef(new Set<string>());
  useEffect(() => {
    closed.current = false;
    return () => {
      closed.current = true;
    };
  }, []);
  useReportUnsaved(items.length > 0);
  const { guard, dialog } = useUnsavedGuard(items.length > 0);
  const storyIds = useMemo(() => dataset.stories.map((story) => story.id), [dataset.stories]);
  const hasPackages = snapshot !== null && snapshot.packages !== null;

  const patch = (id: string, next: Partial<BookItem>) => {
    setApproved(false);
    setItems((current) => current.map((item) => (item.id === id ? { ...item, ...next } : item)));
  };

  const addPackages = (packages: PickedPackage[]) => {
    const added = packages.map((picked): BookItem => {
      counter.current += 1;
      return {
        id: `pick-${String(counter.current)}`,
        label: picked.label,
        input: picked.input,
        review: null,
        coverUrl: null,
        draft: createEditionDraft(),
        attachTo: null,
        allowRevisions: false,
        storeOriginal: false,
      };
    });
    setApproved(false);
    // במהדורה קיימת נבחר ספר אחד: בחירה חדשה מחליפה את הקודמת.
    if (edition !== null) for (const item of items) removed.current.add(item.id);
    setItems((current) => (edition === null ? [...current, ...added] : added));
    // חבילה אחת נקראת בכל רגע, כדי שהזיכרון יוגבל לספר אחד.
    for (const item of added) {
      inspection.current = inspection.current.then(async () => {
        if (closed.current || removed.current.has(item.id)) return;
        const review = await inspectBookPackage(item.input, { decode: browserDecodesPng, decodePreview: browserDecodesJpeg });
        const same = findEditionsWithSameImages(dataset, review.images).find((entry) => entry.archivedOn === null);
        patch(item.id, {
          // הכריכה מוצגת כתמונה, והבתים שלה אינם נשמרים עם הסקירה.
          review: { ...review, cover: null },
          coverUrl: review.cover === null ? null : imageDataUrl(review.cover.bytes, 'image/png'),
          attachTo: edition?.id ?? same?.id ?? null,
          storeOriginal: hasPackages && canStoreOriginal(review),
        });
      });
    }
  };

  const planOf = (item: BookItem): ItemPlan => {
    const { review } = item;
    if (review === null || review.issues.length > 0 || snapshot === null) {
      return { kind: 'blocked', errors: {}, match: null, edition: null };
    }
    const oversize = review.images.some((image) => image.byteSize > MAX_RESEARCH_FILE_BYTES);
    const target =
      item.attachTo !== null
        ? (dataset.stimulusEditions.find((entry) => entry.id === item.attachTo) ?? null)
        : findEditionByIdentity(dataset, item.draft);
    if (target === null) {
      const errors = validateEditionDraft(item.draft, dataset, storyIds);
      if (hasErrors(errors) || oversize) return { kind: 'blocked', errors, match: null, edition: null };
      const title = editionTitle(
        {
          id: '',
          storyId: item.draft.book === EDITION_FICTIONAL_BOOK ? null : item.draft.book,
          printedLanguage: item.draft.printedLanguage === '' ? 'hebrew' : item.draft.printedLanguage,
          editionCode: item.draft.editionCode.trim(),
          archivedOn: null,
        },
        dataset.stories,
      );
      return { kind: 'ready', target: { kind: 'new', draft: item.draft }, title, match: null };
    }
    const match = matchPackageToEdition(dataset, target.id, review.images);
    const isAllowed = match.kind === 'identical' || (match.kind === 'changed' && item.allowRevisions);
    if (!isAllowed || oversize) return { kind: 'blocked', errors: {}, match, edition: target };
    if (match.kind === 'identical') {
      const summary = summarizeBook(dataset, target, snapshot);
      const complete = summary.currentPackage?.status === 'complete' || snapshot.packages === null;
      if (summary.status === 'stored' && complete) return { kind: 'up_to_date', edition: target };
    }
    return {
      kind: 'ready',
      target: { kind: 'existing', editionId: target.id, allowRevisions: item.allowRevisions },
      title: editionTitle(target, dataset.stories),
      match,
    };
  };

  const plans = items.map((item) => ({ item, plan: planOf(item) }));
  // אותו ספר פעמיים באותה בחירה: רק הראשון מועלה, והשני חוסם עד שיוסר.
  const targetKey = (plan: ItemPlan) =>
    plan.kind !== 'ready'
      ? null
      : plan.target.kind === 'existing'
        ? plan.target.editionId
        : JSON.stringify([plan.target.draft.book, plan.target.draft.printedLanguage, plan.target.draft.editionCode.trim().toLowerCase()]);
  const isRepeated = (index: number) =>
    plans.slice(0, index).some((other) => {
      const current = plans[index];
      if (current === undefined) return false;
      const sameContent = other.item.review !== null && other.item.review.contentSha256 === current.item.review?.contentSha256;
      const key = targetKey(current.plan);
      return (sameContent && (current.item.review?.images.length ?? 0) > 0) || (key !== null && key === targetKey(other.plan));
    });

  const ready = plans.flatMap(({ item, plan }) => (plan.kind === 'ready' && item.review !== null ? [{ item, plan, review: item.review }] : []));
  const blocked = plans.some(({ plan }, index) => plan.kind === 'blocked' || isRepeated(index));
  const estimated =
    snapshot === null ? 0 : ready.reduce((sum, { item, review }) => sum + estimateAddedBytes(review, snapshot, item.storeOriginal), 0);
  const usedNow = snapshot === null ? 0 : storedBytes(snapshot.files) + storedPackageBytes(snapshot.packages);
  const checking = items.some((item) => item.review === null);

  const submit = () => {
    if (blocked || ready.length === 0 || !approved) {
      setShowErrors(true);
      return;
    }
    start(
      ready.map(
        ({ item, plan, review }): BookUploadPlan => ({
          title: plan.title,
          input: item.input,
          review,
          target: plan.target,
          storeOriginal: item.storeOriginal,
        }),
      ),
    );
    onClose();
  };

  const close = () => {
    guard(onClose);
  };

  return (
    <Modal
      variant="panel"
      title={edition === null ? 'העלאת ספר לענן' : MODE_TITLES[mode]}
      description={
        edition === null
          ? 'בוחרים, בודקים ומאשרים. הספר יהיה זמין לחברי המחקר מכל מכשיר.'
          : editionTitle(edition, dataset.stories)
      }
      onClose={close}
      footer={
        <>
          <Button onClick={close}>ביטול</Button>
          <Button
            variant="primary"
            icon={<CloudUpload size={16} aria-hidden="true" />}
            disabled={items.length === 0 || checking || ready.length === 0}
            onClick={submit}
          >
            אישור והעלאה לענן
          </Button>
        </>
      }
    >
      <div className="space-y-5">
        {edition !== null && mode !== 'new_version' ? (
          <p className="text-sm leading-relaxed text-ink-2">
            בוחרים את אותו קובץ ספר. התמונות מותאמות לפי תוכן מדויק ומצורפות למהדורה הקיימת; אזורי העניין והמקטעים אינם
            משתנים, וקבצים שכבר שמורים אינם מועלים שוב.
          </p>
        ) : null}
        {edition !== null && mode === 'new_version' ? (
          <p className="text-sm leading-relaxed text-ink-2">
            תמונה שהשתנתה נשמרת כגרסה חדשה באותו מקום ברצף. הגרסה הקודמת נשארת, ואזורי העניין שלה אינם עוברים לגרסה החדשה.
          </p>
        ) : null}
        <BookPackagePicker single={edition !== null} disabled={checking || snapshot === null} onPicked={addPackages} />
        {snapshot === null ? (
          <p role="status" className="text-sm text-ink-2">
            מצב מאגר הקבצים עדיין אינו ידוע. אפשר לבחור ספר אחרי שהוא ייקרא.
          </p>
        ) : null}

        <ul className="space-y-4">
          {plans.map(({ item, plan }, index) => (
            <li key={item.id}>
              <BookReviewCard
                dataset={dataset}
                item={item}
                plan={plan}
                fixedEdition={edition !== null}
                hasPackages={hasPackages}
                isRepeated={isRepeated(index)}
                showErrors={showErrors}
                estimatedBytes={
                  item.review === null || snapshot === null ? 0 : estimateAddedBytes(item.review, snapshot, item.storeOriginal)
                }
                onChange={(next) => {
                  patch(item.id, next);
                }}
                onRemove={() => {
                  removed.current.add(item.id);
                  setApproved(false);
                  setItems((current) => current.filter((entry) => entry.id !== item.id));
                }}
              />
            </li>
          ))}
        </ul>

        {ready.length > 0 && !checking ? (
          <section aria-label="סיכום ואישור" className="space-y-3 rounded-lg border border-line bg-surface-sunken p-4">
            <p className="text-sm text-ink">
              {`${ready.length === 1 ? 'יועלה ספר אחד' : `יועלו ${formatNumber(ready.length)} ספרים`}. תוספת נפח משוערת: ${formatFileSize(estimated)}. לפי הרישום במחקר זה, הנפח השמור יהיה כ-${formatFileSize(usedNow + estimated)}.`}
            </p>
            {usedNow + estimated > FREE_PLAN_STORAGE_BYTES ? (
              <p role="alert" className="rounded-md border border-warning-line bg-warning-soft px-3 py-2 text-sm text-warning-ink">
                {`הנפח עובר את ${formatFileSize(FREE_PLAN_STORAGE_BYTES)} של תכנית Free. אפשר לוותר על שמירת קובץ ה-ZIP המקורי: התמונות לבדן מספיקות לעבודה ולהורדת ZIP תקין.`}
              </p>
            ) : null}
            <CheckboxField checked={approved} onChange={setApproved}>
              {storage === 'memory'
                ? 'בדקתי את הפרטים. בהדגמה הקבצים נשמרים בזיכרון הדפדפן בלבד.'
                : 'בדקתי את הפרטים, ואני מאשר/ת לשמור עותקים במאגר הפרטי של המחקר'}
            </CheckboxField>
          </section>
        ) : null}
        {showErrors && (blocked || !approved) && items.length > 0 ? (
          <p role="alert" className="rounded-md border border-danger-line bg-danger-soft px-3 py-2 text-sm text-danger-ink">
            {blocked ? 'דבר לא הועלה: יש לתקן או להסיר את הספרים המסומנים.' : 'דבר לא הועלה: נדרש אישור.'}
          </p>
        ) : null}
      </div>
      {dialog}
    </Modal>
  );
}

function BookReviewCard({
  dataset,
  item,
  plan,
  fixedEdition,
  hasPackages,
  isRepeated,
  showErrors,
  estimatedBytes,
  onChange,
  onRemove,
}: {
  dataset: StudyDataset;
  item: BookItem;
  plan: ItemPlan;
  fixedEdition: boolean;
  hasPackages: boolean;
  isRepeated: boolean;
  showErrors: boolean;
  estimatedBytes: number;
  onChange: (next: Partial<BookItem>) => void;
  onRemove: () => void;
}) {
  const { review, draft } = item;
  const issues = review?.issues ?? [];
  const same =
    review === null ? null : (findEditionsWithSameImages(dataset, review.images).find((entry) => entry.archivedOn === null) ?? null);
  const errors = plan.kind === 'blocked' && showErrors ? plan.errors : {};
  const bookOptions = withEmptyOption(
    [
      ...dataset.stories.map((story) => ({ value: story.id, label: story.titleHe })),
      { value: EDITION_FICTIONAL_BOOK, label: 'הספר בכתב המומצא' },
    ],
    'בחירת ספר',
  );
  const impurities = review === null ? [] : [...new Set(review.archives.flatMap((archive) => archive.impurities))];
  const update = (next: Partial<EditionDraft>) => {
    onChange({ draft: { ...draft, ...next }, allowRevisions: false });
  };
  return (
    <article aria-label={`ספר לבדיקה: ${item.label}`} className="space-y-4 rounded-lg border border-line bg-surface p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="truncate text-sm font-semibold text-ink">
            <LtrText>{item.label}</LtrText>
          </h3>
          <p role="status" className="text-sm text-ink-2">
            {review === null
              ? 'נבדק בדפדפן…'
              : review.issues.length > 0
                ? 'הבדיקה מצאה בעיות'
                : `נבדק ונמצא תקין · ${BOOK_SOURCE_LABELS[review.source]} · ${formatFileSize(review.selectedBytes)}`}
          </p>
        </div>
        <Button size="sm" variant="ghost" icon={<Trash2 size={15} aria-hidden="true" />} aria-label={`הסרה: ${item.label}`} onClick={onRemove}>
          הסרה
        </Button>
      </div>
      {issues.length > 0 ? <ImageSetIssues issues={issues} /> : null}
      {review?.issues.length === 0 ? (
        <>
          <div className="flex flex-col gap-4 sm:flex-row">
            {item.coverUrl === null ? null : (
              <img
                src={item.coverUrl}
                alt="כריכת הספר שנבחר"
                className="h-36 w-full shrink-0 rounded-md border border-line bg-surface-sunken object-contain sm:w-44"
              />
            )}
            <dl className="grid flex-1 grid-cols-[auto_1fr] content-start gap-x-4 gap-y-1 text-sm">
              <dt className="text-ink-2">תמונות</dt>
              <dd className="text-ink">{formatNumber(review.images.length)}</dd>
              <dt className="text-ink-2">הרכב</dt>
              <dd className="text-ink">{countKinds(review)}</dd>
              <dt className="text-ink-2">גודל התמונות</dt>
              <dd className="text-ink">{formatFileSize(review.imageBytes)}</dd>
              <dt className="text-ink-2">תוספת נפח משוערת</dt>
              <dd className="text-ink">{formatFileSize(estimatedBytes)}</dd>
              {review.ignoredFiles > 0 ? (
                <>
                  <dt className="text-ink-2">קבצים שלא ייקראו</dt>
                  <dd className="text-ink">{formatNumber(review.ignoredFiles)}</dd>
                </>
              ) : null}
            </dl>
          </div>
          {review.images.some((image) => image.byteSize > MAX_RESEARCH_FILE_BYTES) ? (
            <p role="alert" className="text-sm text-danger-ink">
              {`יש בספר תמונה גדולה מ-${formatFileSize(MAX_RESEARCH_FILE_BYTES)}, המגבלה לקובץ בתכנית Free. המערכת אינה מקטינה תמונות, ולכן הספר אינו ניתן להעלאה כפי שהוא.`}
            </p>
          ) : null}

          {!fixedEdition && same !== null ? (
            <div className="space-y-1 rounded-md border border-line bg-surface-sunken px-3 py-2 text-sm text-ink">
              <p>{`אותן תמונות בדיוק כבר רשומות במהדורה: ${editionTitle(same, dataset.stories)}.`}</p>
              <CheckboxField
                checked={item.attachTo === same.id}
                onChange={(checked) => {
                  onChange({ attachTo: checked ? same.id : null, allowRevisions: false });
                }}
                hint="ביטול הסימון יוצר מהדורה נפרדת עם אותן תמונות."
              >
                צירוף הקבצים למהדורה הקיימת
              </CheckboxField>
            </div>
          ) : null}
          {!fixedEdition && item.attachTo === null ? (
            <div className="grid gap-4 sm:grid-cols-3">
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
              <Field label="קוד המהדורה" hint="למשל HE-2019-HB" error={errorText(errors, 'editionCode')}>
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
            </div>
          ) : null}

          <PlanNotice dataset={dataset} plan={plan} allowRevisions={item.allowRevisions} onAllow={(allowRevisions) => { onChange({ allowRevisions }); }} />
          {isRepeated ? (
            <p role="alert" className="text-sm text-danger-ink">
              אותו ספר נבחר יותר מפעם אחת. יש להסיר אחד מהם, או לתקן את הפרטים.
            </p>
          ) : null}

          {review.archives.length === 0 ? (
            <p className="text-xs leading-relaxed text-ink-2">
              נבחרה תיקייה, ולכן אין קובץ ZIP מקורי לשמירה. אפשר יהיה להוריד ZIP שנבנה מהתמונות השמורות.
            </p>
          ) : !hasPackages ? (
            <p className="text-xs leading-relaxed text-ink-2">שמירת קובץ ה-ZIP המקורי תתאפשר אחרי הרצת מיגרציה 0019. התמונות יישמרו כרגיל.</p>
          ) : impurities.length > 0 ? (
            <div className="rounded-md border border-warning-line bg-warning-soft px-3 py-2 text-sm text-warning-ink">
              <p>קובץ ה-ZIP המקורי לא יישמר, כי לא כל תוכנו נבדק:</p>
              <ul className="mt-1 list-disc ps-5">
                {impurities.map((issue) => (
                  <li key={issue}>{ARCHIVE_PURITY_LABELS[issue]}</li>
                ))}
              </ul>
              <p className="mt-1">התמונות עצמן יישמרו, ואפשר יהיה להוריד מהן ZIP נקי עם אותם קובצי PNG בדיוק.</p>
            </div>
          ) : (
            <CheckboxField
              checked={item.storeOriginal}
              onChange={(storeOriginal) => {
                onChange({ storeOriginal });
              }}
              hint={`מוסיף ${formatFileSize(review.archives.reduce((sum, archive) => sum + archive.manifest.byteSize, 0))} ומאפשר להוריד את הקובץ המקורי בדיוק. נשמר ב-${formatCount(review.archives.reduce((sum, archive) => sum + archive.manifest.parts.length, 0), 'חלק אחד', 'חלקים')}.`}
            >
              שמירת קובץ ה-ZIP המקורי
            </CheckboxField>
          )}
        </>
      ) : null}
    </article>
  );
}

function PlanNotice({
  dataset,
  plan,
  allowRevisions,
  onAllow,
}: {
  dataset: StudyDataset;
  plan: ItemPlan;
  allowRevisions: boolean;
  onAllow: (allowed: boolean) => void;
}) {
  if (plan.kind === 'up_to_date') {
    return (
      <p className="flex flex-wrap items-center gap-2 text-sm text-ink">
        <Badge tone="success" dot>
          כבר שמור בענן
        </Badge>
        {`הספר זהה למהדורה ${editionTitle(plan.edition, dataset.stories)} ושמור במלואו. אין מה להעלות.`}
      </p>
    );
  }
  const { match } = plan;
  if (match === null) {
    return plan.kind === 'ready' ? <p className="text-sm text-ink-2">תיווצר מהדורה חדשה בספרייה.</p> : null;
  }
  if (match.kind === 'empty') return <p className="text-sm text-danger-ink">למהדורה זו אין תמונות רשומות.</p>;
  if (match.kind === 'identical') {
    return (
      <p className="text-sm text-ink-2">
        {match.earlier === 0
          ? 'כל התמונות זהות למהדורה הקיימת. הקבצים יצורפו אליה, בלי ליצור מהדורה או גרסה חדשה.'
          : `התמונות מוכרות, אך ${formatCount(match.earlier, 'תמונה אחת זהה', 'תמונות זהות')} לגרסה קודמת ולא לעדכנית. הן יצורפו לגרסה הקודמת, והגרסה העדכנית לא תשתנה.`}
      </p>
    );
  }
  if (match.kind === 'structure_changed') {
    return (
      <div role="alert" className="rounded-md border border-danger-line bg-danger-soft px-3 py-2 text-sm text-danger-ink">
        <p>מבנה הספר שונה מהמהדורה הקיימת, ולכן אי אפשר לצרף אותו אליה. ספר עם מבנה אחר נשמר בקוד מהדורה חדש.</p>
        <ul className="mt-1 list-disc ps-5">
          {match.differences.slice(0, 10).map((difference) => (
            <li key={`${difference.kind}-${String(difference.sequence)}`}>
              {`${STRUCTURE_DIFFERENCE_LABELS[difference.kind]}: order ${String(difference.sequence)}`}
            </li>
          ))}
        </ul>
      </div>
    );
  }
  return (
    <div className="space-y-1 rounded-md border border-warning-line bg-warning-soft px-3 py-2 text-sm text-warning-ink">
      <p>
        {`${match.changed.length === 1 ? 'תמונה אחת שונה' : `${formatNumber(match.changed.length)} תמונות שונות`} מהגרסה הרשומה: ${match.changed.map((entry) => formatSlotLabel(entry.slot)).join(', ')}. התמונות הקיימות לא יוחלפו.`}
      </p>
      {match.changedWithAoi > 0 ? (
        <p>{`ל-${formatNumber(match.changedWithAoi)} מהן יש אזורי עניין מאושרים. הם יישארו על הגרסה הקודמת, ובגרסה החדשה יש להגדיר אותם מחדש.`}</p>
      ) : null}
      <CheckboxField checked={allowRevisions} onChange={onAllow}>
        יצירת גרסאות חדשות לתמונות שהשתנו
      </CheckboxField>
    </div>
  );
}
