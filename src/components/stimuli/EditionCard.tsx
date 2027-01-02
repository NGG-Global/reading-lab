import { Archive, BookOpen, CircleCheck, CloudUpload, Download, Images, ListOrdered, Shapes, TriangleAlert } from 'lucide-react';
import { useId, useMemo, useState } from 'react';
import { useReferenceImageStore, useStoredReferenceImages } from '../../hooks/useReferenceImageStore';
import { useSaveAction } from '../../hooks/useSaveAction';
import { useStoreStimulusImages } from '../../hooks/useStoreStimulusImages';
import { useStudyData } from '../../hooks/useStudyData';
import { useCanSeeRawFiles } from '../../hooks/useCanSeeRawFiles';
import { useCapabilities } from '../../hooks/useWorkspace';
import type { ReferenceImage, StudyDataset } from '../../models';
import { aoiSummaryOfImage } from '../../services/aoiSets';
import type { BookSummary } from '../../services/bookLibrary';
import type { ImageSetReadResult } from '../../services/stimulusImport';
import {
  buildEditionArchiveChanges,
  buildNewRevisionChanges,
  matchSlot,
  planReselection,
  type EditionSlot,
  type ReselectionPlan,
} from '../../services/stimulusLibrary';
import { pickVersions, withExpectedVersions } from '../../services/writePlan';
import { toIsoDate } from '../../utils/dates';
import { formatCount, formatDateTime, formatFileSize, formatNumber, MISSING_VALUE } from '../../utils/format';
import { AOI_SET_STATUS_LABELS, formatSlotLabel, SLOT_MATCH_LABELS, STRUCTURE_DIFFERENCE_LABELS } from '../../utils/labels';
import { AoiEditorDialog } from '../aoi/AoiEditorDialog';
import { SaveFeedback } from '../sync/SaveFeedback';
import { bookKey } from '../../services/fileCenter';
import { OpenFilesButton } from '../files/OpenFilesButton';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { LtrText } from '../ui/LtrText';
import { Meter } from '../ui/Meter';
import { BookAoiDialog } from './BookAoiDialog';
import { BookDownloadDialog } from './BookDownloadDialog';
import { BOOK_CLOUD_STATUS_LABELS, BOOK_CLOUD_STATUS_TONES } from './bookText';
import { BookUploadDialog, type BookUploadMode } from './BookUploadDialog';
import { BookViewerDialog } from './BookViewerDialog';
import { EditionStructureDialog } from './EditionStructureDialog';
import { ImageSetIssues, ImageSetPicker } from './ImageSetPicker';
import { LazyReferenceImage } from './LazyReferenceImage';
import { ReferenceImageView } from './ReferenceImageView';
import { SingleImageButton } from './SingleImageButton';
import { editionTitle } from './stimulusText';

interface EditionCardProps {
  dataset: StudyDataset;
  book: BookSummary;
}

type OpenDialog = 'book' | 'spreads' | 'aoi' | 'structure' | 'download' | BookUploadMode | null;

/**
 * ספר אחד בספרייה (שלב 19A): הכריכה, מצב הענן, הנפח והתקדמות אזורי העניין, והפעולות עליו.
 * תמונות שמורות נטענות אוטומטית כשפותחים אותן; בכרטיס עצמו נטענת הכריכה בלבד.
 * בחירה מחדש של התמונות במכשיר מותאמת לכל מקום לפי גיבוב התוכן בלבד; תמונה שהשתנתה נשמרת
 * כגרסה חדשה רק לאחר אישור מפורש, והמקטעים שסומנו על הגרסה הקודמת נשארים עליה.
 */
export function EditionCard({ dataset, book }: EditionCardProps) {
  const { edition, slots } = book;
  const headingId = useId();
  const { canEdit, canArchive } = useCapabilities();
  const { versions } = useStudyData();
  const store = useReferenceImageStore();
  const revisionAction = useSaveAction();
  const archiveAction = useSaveAction();
  const [result, setResult] = useState<ImageSetReadResult | null>(null);
  const [plan, setPlan] = useState<ReselectionPlan | null>(null);
  const [confirmRevision, setConfirmRevision] = useState(false);
  const [confirmArchive, setConfirmArchive] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [isOpen, setIsOpen] = useState(false);
  const files = useStoreStimulusImages();
  const [source, setSource] = useState<'stimulus_set' | 'single_image'>('stimulus_set');
  const [aoiImage, setAoiImage] = useState<{ image: ReferenceImage; label: string } | null>(null);

  const canDownload = useCanSeeRawFiles();
  const [opened, setOpened] = useState<OpenDialog>(null);
  const closeDialog = () => {
    setOpened(null);
  };
  const imageIds = useMemo(
    () => new Set(slots.flatMap((slot) => slot.revisions.map((image) => image.id))),
    [slots],
  );
  const segmentsBySequence = useMemo(() => {
    const counts = new Map<number, number>();
    for (const segment of dataset.spreadSegments) {
      if (segment.archivedOn !== null || !imageIds.has(segment.referenceImageId)) continue;
      const slot = slots.find((entry) => entry.revisions.some((image) => image.id === segment.referenceImageId));
      if (slot) counts.set(slot.sequence, (counts.get(slot.sequence) ?? 0) + 1);
    }
    return counts;
  }, [dataset.spreadSegments, imageIds, slots]);
  const currentImages = useMemo(() => slots.map((slot) => slot.current), [slots]);
  useStoredReferenceImages(currentImages, isOpen);
  const savedCount = currentImages.filter((image) => files.isStored(image)).length;
  const loaded = slots.filter((slot) => store.get(slot.current.sha256) !== null).length;
  const latestRevision = Math.max(1, ...slots.map((slot) => slot.current.revision));
  const archived = edition.archivedOn !== null;
  const canUpload = files.canStore && canEdit && !archived && book.status !== 'uploading';
  const changed = plan?.ok ? plan.matches.filter((match) => match.status === 'changed') : [];

  // תמונות שזהות לרשומה שמורה ואין להן עותק במאגר: אפשר לצרף להן את הקובץ, בלי לשנות את
  // הרשומה, את אזורי העניין או את המקטעים.
  const attachable = plan?.ok
    ? plan.matches.flatMap((match) =>
        match.status !== 'changed' && !files.isStored(match.revision)
          ? [{ image: match.revision, bytes: match.image.bytes, label: formatSlotLabel(match.slot) }]
          : [],
      )
    : [];

  const applyPlan = (nextPlan: ReselectionPlan) => {
    setPlan(nextPlan);
    if (nextPlan.ok) {
      // רק תמונה שתוכנה זהה לגרסה שמורה נכנסת לזיכרון. תמונה שהשתנתה – רק אחרי שמירה.
      store.register(nextPlan.matches.filter((match) => match.status !== 'changed').map((match) => match.image));
    }
  };

  const handleSingle = (slot: EditionSlot, next: ImageSetReadResult) => {
    setNotice(null);
    setSource('single_image');
    setResult(next);
    const [image] = next.images;
    if (image === undefined) setPlan(null);
    else applyPlan({ ok: true, matches: [matchSlot(slot, image)] });
  };

  const handleLoaded = (next: ImageSetReadResult) => {
    setNotice(null);
    setSource('stimulus_set');
    setResult(next);
    if (next.issues.length > 0) {
      setPlan(null);
      return;
    }
    applyPlan(planReselection(dataset, edition.id, next.images));
  };

  const saveRevisions = () => {
    setConfirmRevision(false);
    if (!plan?.ok) return;
    const changes = buildNewRevisionChanges(dataset, edition.id, plan.matches);
    const images = changed.map((match) => match.image);
    void revisionAction
      .save(changes, `נשמרו גרסאות חדשות לתמונות במהדורה ${edition.editionCode}`)
      .then((outcome) => {
        if (!outcome.ok) return;
        store.register(images);
        if (files.canStore) {
          void files.store(
            (changes.referenceImages ?? []).map((image, index) => ({
              image: { ...image, id: outcome.createdIds[image.id] ?? image.id },
              bytes: images[index]?.bytes ?? new Uint8Array(),
              label: changed[index] ? `${formatSlotLabel(changed[index].slot)}, גרסה חדשה` : '',
            })),
            source,
          );
        }
        setPlan(null);
        setResult(null);
        setNotice(
          `${images.length === 1 ? 'נשמרה גרסה חדשה אחת' : `נשמרו ${formatNumber(images.length)} גרסאות חדשות`}. המקטעים הקיימים נשארו על הגרסאות שסומנו.`,
        );
      });
  };

  const archive = () => {
    setConfirmArchive(false);
    void archiveAction.save(
      withExpectedVersions(
        buildEditionArchiveChanges(edition, toIsoDate(new Date())),
        pickVersions(versions, [edition.id]),
      ),
      `המהדורה ${edition.editionCode} הועברה לארכיון`,
    );
  };

  return (
    <article aria-labelledby={headingId} className="space-y-4 rounded-xl border border-line bg-surface p-4 shadow-xs md:p-5">
      <div className="flex flex-col gap-4 sm:flex-row">
        {book.cover === null ? null : (
          <div className="w-full shrink-0 sm:w-48">
            <LazyReferenceImage image={book.cover} label="כריכת הספר" className="max-h-44" />
          </div>
        )}
        <div className="min-w-0 flex-1 space-y-3">
          <div>
            <h3 id={headingId} className="text-base font-semibold text-ink">
              {editionTitle(edition, dataset.stories)}
            </h3>
            <p className="mt-1.5 flex flex-wrap items-center gap-2 text-sm text-ink-2">
              <Badge tone={BOOK_CLOUD_STATUS_TONES[book.status]} dot>
                {BOOK_CLOUD_STATUS_LABELS[book.status]}
              </Badge>
              {files.isKnown ? (
                <Badge tone={savedCount === slots.length && slots.length > 0 ? 'success' : 'neutral'} dot>
                  {`${files.isMemory ? 'במאגר ההדגמה' : 'שמורות במאגר'}: ${formatNumber(savedCount)} מתוך ${formatNumber(slots.length)}`}
                </Badge>
              ) : null}
              {archived ? <Badge tone="neutral">בארכיון</Badge> : null}
            </p>
          </div>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm lg:grid-cols-4">
            <Fact label="כפולות">{formatNumber(book.spreadCount)}</Fact>
            <Fact label="גרסה">{formatNumber(book.currentPackage?.versionNumber ?? latestRevision)}</Fact>
            <Fact label="נפח בענן">
              {book.storedImageBytes === null
                ? MISSING_VALUE
                : formatFileSize(book.storedImageBytes + (book.storedArchiveBytes ?? 0))}
            </Fact>
            <Fact label="עדכון אחרון">{book.lastUpdatedAt === null ? MISSING_VALUE : formatDateTime(book.lastUpdatedAt)}</Fact>
          </dl>
          <div className="space-y-1">
            <p className="text-sm text-ink-2">
              {`AOI מאושר ב-${formatNumber(book.spreadsWithApprovedAoi)} מתוך ${formatNumber(book.spreadCount)} כפולות · ${formatCount(book.approvedAoiCount, 'הגדרה מאושרת אחת', 'הגדרות מאושרות')} בסך הכול`}
            </p>
            <Meter
              percent={book.spreadCount === 0 ? 0 : (book.spreadsWithApprovedAoi / book.spreadCount) * 100}
              label="התקדמות אזורי העניין"
            />
          </div>
        </div>
      </div>

      <div className="flex flex-wrap gap-2">
        <Button icon={<BookOpen size={16} aria-hidden="true" />} onClick={() => { setOpened('book'); }}>
          פתיחת הספר
        </Button>
        <Button icon={<Images size={16} aria-hidden="true" />} onClick={() => { setOpened('spreads'); }}>
          צפייה בכפולות
        </Button>
        <Button icon={<Shapes size={16} aria-hidden="true" />} onClick={() => { setOpened('aoi'); }}>
          {canEdit && !archived ? 'עריכת אזורי עניין' : 'צפייה באזורי עניין'}
        </Button>
        <Button icon={<ListOrdered size={16} aria-hidden="true" />} onClick={() => { setOpened('structure'); }}>
          מבנה מחקרי
        </Button>
        {canDownload && savedCount > 0 ? (
          <Button icon={<Download size={16} aria-hidden="true" />} onClick={() => { setOpened('download'); }}>
            הורדת הספר כ-ZIP
          </Button>
        ) : null}
        {canUpload && savedCount === 0 ? (
          <Button variant="primary" icon={<CloudUpload size={16} aria-hidden="true" />} onClick={() => { setOpened('attach'); }}>
            שמירת תמונות הספר בענן
          </Button>
        ) : null}
        {canUpload && savedCount > 0 && book.status !== 'stored' ? (
          <Button variant="primary" icon={<CloudUpload size={16} aria-hidden="true" />} onClick={() => { setOpened('repair'); }}>
            השלמת קבצים חסרים
          </Button>
        ) : null}
        {canUpload ? (
          <Button icon={<CloudUpload size={16} aria-hidden="true" />} onClick={() => { setOpened('new_version'); }}>
            העלאת גרסה חדשה
          </Button>
        ) : null}
        {savedCount > 0 ? (
          <OpenFilesButton filters={{ type: 'stimuli', book: bookKey(edition), printedLanguage: edition.printedLanguage }}>
            קבצים במרכז הקבצים
          </OpenFilesButton>
        ) : null}
        {canArchive && !archived ? (
          <Button
            variant="ghost"
            icon={<Archive size={15} aria-hidden="true" />}
            disabled={archiveAction.isBusy}
            onClick={() => {
              setConfirmArchive(true);
            }}
          >
            העברה לארכיון
          </Button>
        ) : null}
      </div>
      <SaveFeedback failure={archiveAction.failure} />

      <details className="rounded-md border border-line">
        <summary className="flex min-h-11 cursor-pointer flex-wrap items-center gap-x-3 gap-y-1 px-3 py-1.5 text-sm font-medium text-ink">
          בחירת תמונות מהמכשיר, ללא העלאת הספר
          <Badge tone={loaded === slots.length && slots.length > 0 ? 'success' : 'neutral'} dot>
            {`נטענו בביקור זה: ${formatNumber(loaded)} מתוך ${formatNumber(slots.length)}`}
          </Badge>
        </summary>
        <div className="space-y-2 border-t border-line p-3">
        <ImageSetPicker onLoaded={handleLoaded} />
        {result && result.issues.length > 0 ? <ImageSetIssues issues={result.issues} /> : null}
        {plan && !plan.ok ? (
          <div role="alert" className="rounded-md border border-danger-line bg-danger-soft px-3 py-2 text-sm text-danger-ink">
            {plan.reason === 'edition_empty' ? (
              <p>למהדורה זו אין תמונות שמורות.</p>
            ) : (
              <>
                <p className="font-medium">
                  מבנה הסט שנבחר שונה מהמהדורה, ולכן התמונות לא נטענו. סט עם מבנה אחר נשמר כמהדורה
                  חדשה, והמקטעים אינם מועברים אליה.
                </p>
                <ul className="mt-1.5 space-y-0.5">
                  {plan.differences.slice(0, 10).map((difference) => (
                    <li key={`${difference.kind}-${String(difference.sequence)}`}>
                      {`${STRUCTURE_DIFFERENCE_LABELS[difference.kind]}: order ${String(difference.sequence)}`}
                    </li>
                  ))}
                </ul>
              </>
            )}
          </div>
        ) : null}
        {plan?.ok ? (
          <div role="status" className="space-y-2 rounded-md border border-line bg-surface-sunken px-3 py-2 text-sm">
            {plan.matches.length > changed.length ? (
            <p className="flex items-center gap-2 text-ink">
              <CircleCheck size={16} className="text-success" aria-hidden="true" />
              {plan.matches.length - changed.length === 1
                ? 'תמונה אחת זהה לגרסה שמורה ונטענה לזיכרון.'
                : `${formatNumber(plan.matches.length - changed.length)} תמונות זהות לגרסאות שמורות ונטענו לזיכרון.`}
            </p>
            ) : null}
            {attachable.length > 0 && files.canStore ? (
              <div className="space-y-1">
                <Button
                  size="sm"
                  icon={<CloudUpload size={15} aria-hidden="true" />}
                  onClick={() => {
                    void files.store(attachable, source);
                    setPlan(null);
                    setResult(null);
                  }}
                >
                  {attachable.length === 1
                    ? 'שמירת התמונה במאגר המחקר'
                    : `שמירת ${formatNumber(attachable.length)} תמונות במאגר המחקר`}
                </Button>
                <p className="text-xs text-ink-2">
                  הקבצים מצורפים לרשומות הקיימות. אזורי העניין והמקטעים אינם משתנים.
                </p>
              </div>
            ) : null}
            {plan.matches
              .filter((match) => match.status === 'matches_earlier_revision')
              .map((match) =>
                match.status === 'matches_earlier_revision' ? (
                  <p key={match.slot.sequence} className="text-ink-2">
                    {`${formatSlotLabel(match.slot)}: ${SLOT_MATCH_LABELS.matches_earlier_revision} (גרסה ${formatNumber(match.revision.revision)} מתוך ${formatNumber(match.slot.current.revision)}).`}
                  </p>
                ) : null,
              )}
            {changed.length > 0 ? (
              <div className="space-y-2 rounded-md border border-warning-line bg-warning-soft px-3 py-2 text-warning-ink">
                <p className="flex items-start gap-2">
                  <TriangleAlert size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
                  <span>
                    {changed.length === 1
                      ? 'תמונה אחת שונה מהגרסה השמורה: '
                      : `${formatNumber(changed.length)} תמונות שונות מהגרסה השמורה: `}
                    {changed.map((match) => formatSlotLabel(match.slot)).join(', ')}
                    {changed.length === 1 ? '. היא לא נטענה.' : '. הן לא נטענו.'}
                  </span>
                </p>
                {canEdit && !archived ? (
                  <Button
                    size="sm"
                    disabled={revisionAction.isBusy}
                    onClick={() => {
                      setConfirmRevision(true);
                    }}
                  >
                    שמירה כגרסאות חדשות
                  </Button>
                ) : (
                  <p>שמירת גרסה חדשה זמינה לחוקרים במחקר פעיל.</p>
                )}
                <SaveFeedback failure={revisionAction.failure} />
              </div>
            ) : null}
          </div>
        ) : null}
        {notice ? (
          <p role="status" className="text-sm text-success-ink">
            {notice}
          </p>
        ) : null}
        </div>
      </details>

      <details
        className="rounded-md border border-line"
        onToggle={(event) => {
          setIsOpen(event.currentTarget.open);
        }}
      >
        <summary className="flex min-h-11 cursor-pointer items-center px-3 text-sm font-medium text-ink">
          {`תמונות המהדורה (${formatNumber(slots.length)})`}
        </summary>
        <ol className="grid gap-3 border-t border-line p-3 sm:grid-cols-2 lg:grid-cols-3">
          {slots.map((slot) => (
            <li key={slot.sequence} className="space-y-1.5">
              <ReferenceImageView
                image={slot.current}
                label={`${formatSlotLabel(slot)}, גרסה ${formatNumber(slot.current.revision)}`}
              />
              <p className="text-sm font-medium text-ink">{formatSlotLabel(slot)}</p>
              <p className="text-xs text-ink-2">
                {`order ${String(slot.sequence)} · גרסה ${formatNumber(slot.current.revision)}`}
                {slot.current.pageLabel === null ? null : (
                  <>
                    {' · עמוד '}
                    <LtrText>{slot.current.pageLabel}</LtrText>
                  </>
                )}
                {` · ${formatCount(segmentsBySequence.get(slot.sequence) ?? 0, 'מקטע אחד', 'מקטעים')}`}
                {files.isKnown ? (files.isStored(slot.current) ? ' · שמורה במאגר' : ' · אין עותק במאגר') : null}
              </p>
              <SingleImageButton
                slot={slot}
                label={formatSlotLabel(slot)}
                onLoaded={(next) => {
                  handleSingle(slot, next);
                }}
              />
              {slot.revisions
                .filter((image) => image.id === slot.current.id || aoiSummaryOfImage(dataset, image.id).versionCount > 0)
                .reverse()
                .map((image) => {
                  const summary = aoiSummaryOfImage(dataset, image.id);
                  const label = `${formatSlotLabel(slot)}, גרסת תמונה ${formatNumber(image.revision)}`;
                  const state = summary.approved
                    ? `${AOI_SET_STATUS_LABELS.approved} (גרסה ${formatNumber(summary.approved.versionNumber)})`
                    : null;
                  const open = summary.open
                    ? `${AOI_SET_STATUS_LABELS[summary.open.status]} (גרסה ${formatNumber(summary.open.versionNumber)})`
                    : null;
                  return (
                    <div key={image.id} className="flex flex-wrap items-center gap-2">
                      <Button
                        size="sm"
                        icon={<Shapes size={15} aria-hidden="true" />}
                        aria-label={`אזורי עניין (AOI): ${label}`}
                        onClick={() => {
                          setAoiImage({ image, label });
                        }}
                      >
                        {image.id === slot.current.id ? 'אזורי עניין' : `AOI של גרסת תמונה ${formatNumber(image.revision)}`}
                      </Button>
                      <span className="text-xs text-ink-2">
                        {[state, open].filter((entry) => entry !== null).join(' · ') || 'ללא הגדרות AOI'}
                      </span>
                    </div>
                  );
                })}
            </li>
          ))}
        </ol>
      </details>

      {opened === 'book' || opened === 'spreads' ? (
        <BookViewerDialog dataset={dataset} book={book} spreadsOnly={opened === 'spreads'} onClose={closeDialog} />
      ) : null}
      {opened === 'aoi' ? <BookAoiDialog dataset={dataset} book={book} onClose={closeDialog} /> : null}
      {opened === 'structure' ? <EditionStructureDialog dataset={dataset} edition={edition} slots={book.slots} onClose={closeDialog} /> : null}
      {opened === 'download' ? <BookDownloadDialog dataset={dataset} book={book} onClose={closeDialog} /> : null}
      {opened === 'attach' || opened === 'repair' || opened === 'new_version' ? (
        <BookUploadDialog dataset={dataset} edition={edition} mode={opened} onClose={closeDialog} />
      ) : null}
      {aoiImage ? (
        <AoiEditorDialog
          dataset={dataset}
          image={aoiImage.image}
          imageLabel={aoiImage.label}
          editionArchived={archived}
          onClose={() => {
            setAoiImage(null);
          }}
        />
      ) : null}
      {confirmRevision ? (
        <ConfirmDialog
          title="שמירת גרסאות חדשות של תמונות"
          confirmLabel="שמירת הגרסאות"
          onConfirm={saveRevisions}
          onCancel={() => {
            setConfirmRevision(false);
          }}
        >
          {`${changed.length === 1 ? 'תישמר גרסה חדשה אחת במקום הקיים ברצף' : `יישמרו ${formatNumber(changed.length)} גרסאות חדשות במקומות הקיימים ברצף`}. הגרסאות הקודמות אינן נמחקות, והמקטעים שכבר סומנו נשארים עליהן ומסומנים לבדיקה. שום מקטע אינו מועבר לגרסה החדשה ללא סימון מחדש.${files.canStore ? ' הקבצים החדשים יישמרו גם במאגר המחקר.' : ''}`}
        </ConfirmDialog>
      ) : null}
      {confirmArchive ? (
        <ConfirmDialog
          title="העברת מהדורה לארכיון"
          confirmLabel="העברה לארכיון"
          onConfirm={archive}
          onCancel={() => {
            setConfirmArchive(false);
          }}
        >
          המהדורה לא תוצע עוד לסימון חדש. היא אינה נמחקת: התמונות והמקטעים שסומנו עליה נשמרים.
        </ConfirmDialog>
      ) : null}
    </article>
  );
}

function Fact({ label, children }: { label: string; children: string }) {
  return (
    <div>
      <dt className="text-xs text-ink-2">{label}</dt>
      <dd className="font-medium text-ink tabular-nums">{children}</dd>
    </div>
  );
}
