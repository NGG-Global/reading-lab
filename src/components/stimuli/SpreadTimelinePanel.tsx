import { Archive, ChevronLeft, ChevronRight, Info, PencilLine, Play, TriangleAlert } from 'lucide-react';
import { useEffect, useId, useMemo, useState } from 'react';
import { Link } from 'react-router';
import { useStoredReferenceImages } from '../../hooks/useReferenceImageStore';
import { useSaveAction } from '../../hooks/useSaveAction';
import { useStudyData } from '../../hooks/useStudyData';
import { useUnsavedGuard } from '../../hooks/useUnsavedGuard';
import { useCapabilities } from '../../hooks/useWorkspace';
import type { Recording, SpreadSegment, StudyDataset } from '../../models';
import { formatRecordingTime } from '../../services/pageTurnCoding';
import { buildSegmentArchiveChanges } from '../../services/spreadSegmentEditing';
import {
  buildConditionTimeline,
  buildRecordingTimeline,
  countVisits,
  type TimelineGap,
  type TimelineSegment,
} from '../../services/spreadTimeline';
import {
  editionMatchesRecording,
  editionsForRecording,
  listActiveEditions,
  listEditionSlots,
} from '../../services/stimulusLibrary';
import { pickVersions, withExpectedVersions } from '../../services/writePlan';
import { toIsoDate } from '../../utils/dates';
import { formatCount, formatNumber } from '../../utils/format';
import { formatSlotLabel, SEGMENT_FLAG_LABELS, TIMELINE_FLAG_LABELS } from '../../utils/labels';
import type { VideoPlayerController } from '../recordings/LocalVideoPlayer';
import { SaveFeedback } from '../sync/SaveFeedback';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { Field } from '../ui/Field';
import { LtrText } from '../ui/LtrText';
import { SelectInput } from '../ui/SelectInput';
import { ReferenceImageView } from './ReferenceImageView';
import { SpreadSegmentForm } from './SpreadSegmentForm';
import { editionTitle } from './stimulusText';

interface SpreadTimelinePanelProps {
  dataset: StudyDataset;
  /** הקטע המוצג. הלוח מוצג רק לקטע שמשויך לתנאי. */
  recording: Recording;
  /** זמן הנגן המושהה בשניות, כשהווידאו אושר כשייך לקטע. */
  playerTime: number | null;
  /** שליטה בנגן להפעלה חוזרת, כשהווידאו אושר כשייך לקטע. */
  player: VideoPlayerController | null;
  saveBlockedReason: string | null;
  onDirtyChange: (isDirty: boolean) => void;
}

function segmentLabel(entry: TimelineSegment): string {
  const slot = entry.slot ? formatSlotLabel(entry.slot) : 'תמונה לא ידועה';
  return `${slot}, ביקור ${formatNumber(entry.visit)}`;
}

type TimelineItem = { kind: 'segment'; entry: TimelineSegment } | { kind: 'gap'; gap: TimelineGap };

function mergeWithGaps(segments: readonly TimelineSegment[], gaps: readonly TimelineGap[]): TimelineItem[] {
  const items: TimelineItem[] = [];
  let gapIndex = 0;
  for (const entry of segments) {
    for (let gap = gaps[gapIndex]; gap !== undefined && gap.endMs <= entry.segment.startMs; gap = gaps[gapIndex]) {
      items.push({ kind: 'gap', gap });
      gapIndex += 1;
    }
    items.push({ kind: 'segment', entry });
  }
  return items;
}

/**
 * ציר הכפולות של הקטע בתור הסיווג: בחירת מהדורה, מעבר בין תמונות הייחוס, סימון התחלה
 * וסוף של הצגה יציבה מהנגן המושהה, הפעלה חוזרת, תיקון וביקורים חוזרים. הפער בזמן הדפדוף
 * אינו מסומן. אין כאן זיהוי אוטומטי ואין מנוע מיפוי: הסימון ידני, והממצאים מוצגים בלבד.
 */
export function SpreadTimelinePanel({
  dataset,
  recording,
  playerTime,
  player,
  saveBlockedReason,
  onDirtyChange,
}: SpreadTimelinePanelProps) {
  const { canEdit, canArchive } = useCapabilities();
  const { versions } = useStudyData();
  const headingId = useId();
  const archiveAction = useSaveAction();

  const conditionTimeline = useMemo(
    () => (recording.conditionId === null ? null : buildConditionTimeline(dataset, recording.conditionId)),
    [dataset, recording.conditionId],
  );
  const ownTimeline = useMemo(() => buildRecordingTimeline(dataset, recording), [dataset, recording]);
  const clip = conditionTimeline?.clips.find((entry) => entry.recording.id === recording.id);
  const segments = clip?.segments ?? ownTimeline.segments;
  const gaps = clip?.gaps ?? ownTimeline.gaps;
  const visits = useMemo(() => (conditionTimeline ? countVisits(conditionTimeline) : new Map<string, number>()), [
    conditionTimeline,
  ]);

  const editions = listActiveEditions(dataset);
  const { preselected } = editionsForRecording(dataset, recording);
  const [editionId, setEditionId] = useState(() => {
    const last = segments[segments.length - 1];
    const fromSegments = last?.edition?.archivedOn === null ? last.edition.id : null;
    return fromSegments ?? preselected?.id ?? '';
  });
  const edition = dataset.stimulusEditions.find((entry) => entry.id === editionId) ?? null;
  const slots = useMemo(() => listEditionSlots(dataset, editionId), [dataset, editionId]);

  const [slotSequence, setSlotSequence] = useState<number | null>(() => {
    const marked = segments.filter((entry) => entry.image?.editionId === editionId);
    const last = marked[marked.length - 1];
    if (last?.image) {
      const following = listEditionSlots(dataset, editionId).find((slot) => slot.sequence > (last.image?.sequence ?? 0));
      return following?.sequence ?? last.image.sequence;
    }
    return null;
  });
  const slotIndex = Math.max(
    0,
    slots.findIndex((slot) => slot.sequence === slotSequence),
  );
  const slot = slots[slotIndex] ?? null;
  // התמונה המוצגת והבאה אחריה, כדי שהמעבר קדימה יהיה רציף.
  const nearbyImages = useMemo(
    () => slots.slice(slotIndex, slotIndex + 2).map((entry) => entry.current),
    [slots, slotIndex],
  );
  useStoredReferenceImages(nearbyImages);

  const [editingId, setEditingId] = useState<string | null>(null);
  const editingEntry = editingId === null ? null : (segments.find((entry) => entry.segment.id === editingId) ?? null);
  const [formNonce, setFormNonce] = useState(0);
  const [formDirty, setFormDirty] = useState(false);
  const [archiveTarget, setArchiveTarget] = useState<SpreadSegment | null>(null);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const { guard, dialog } = useUnsavedGuard(formDirty);
  useEffect(() => {
    onDirtyChange(formDirty);
  }, [formDirty, onDirtyChange]);

  const goToSlot = (index: number) => {
    const target = slots[index];
    if (!target) return;
    guard(() => {
      setFormDirty(false);
      setEditingId(null);
      setSavedNotice(null);
      setSlotSequence(target.sequence);
    });
  };

  const mismatch = edition !== null && !editionMatchesRecording(dataset, edition, recording);
  const visitsHere = slot && edition ? (visits.get(`${edition.id}#${String(slot.sequence)}`) ?? 0) : 0;
  const items = mergeWithGaps(segments, gaps);
  const editionOptions = [
    { value: '', label: 'בחירת מהדורה' },
    ...editions.map((entry) => ({
      value: entry.id,
      label: `${editionTitle(entry, dataset.stories)}${
        editionMatchesRecording(dataset, entry, recording) ? ' (תואמת לקטע)' : ''
      }`,
    })),
  ];

  const confirmArchive = () => {
    const target = archiveTarget;
    setArchiveTarget(null);
    if (!target) return;
    void archiveAction.save(
      withExpectedVersions(
        buildSegmentArchiveChanges(target, toIsoDate(new Date())),
        pickVersions(versions, [target.id]),
      ),
      `מקטע בציר הכפולות ${target.id} הועבר לארכיון`,
    );
  };

  return (
    <section aria-labelledby={headingId} className="space-y-4 rounded-lg border border-line bg-surface p-3 md:p-4">
      <div>
        <h4 id={headingId} className="text-[0.9375rem] font-semibold text-ink">
          ציר הכפולות
        </h4>
        <p className="mt-1 flex items-start gap-2 text-sm text-ink-2">
          <Info size={16} className="mt-0.5 shrink-0 text-ink-3" aria-hidden="true" />
          <span>
            מסמנים מתי כל תמונת ייחוס (כריכה, עמוד שער או כפולה) מוצגת באופן יציב בווידאו. הפער
            בזמן הדפדוף אינו מסומן, וביקור חוזר באותה כפולה הוא מקטע נוסף. הזמנים הם זמן הנגן
            מתחילת קובץ הווידאו, באלפיות שנייה – לא חותמת הזמן של משקפי המעקב. צירוף לנתוני מבט
            ידרוש מיפוי מאומת בין שני צירי הזמן, שאינו קיים בשלב זה.
          </span>
        </p>
      </div>

      {editions.length === 0 ? (
        <p className="rounded-md border border-dashed border-line-strong px-3 py-3 text-sm text-ink-2">
          אין עדיין מהדורות בספריית הגירויים.{' '}
          <Link to="/stimuli" className="font-medium text-accent-ink underline underline-offset-2">
            מעבר לעמוד ספרי הניסוי
          </Link>
        </p>
      ) : (
        <>
          <Field
            label="המהדורה שהוצגה"
            hint={
              preselected
                ? 'נבחרה המהדורה היחידה של הספר והשפה של הקטע. אפשר לבחור אחרת.'
                : 'יש לבחור את המהדורה שהוצגה בקטע.'
            }
          >
            {(control) => (
              <SelectInput
                {...control}
                value={editionId}
                options={editionOptions}
                onChange={(next) => {
                  guard(() => {
                    setFormDirty(false);
                    setEditingId(null);
                    setSavedNotice(null);
                    setSlotSequence(null);
                    setEditionId(next);
                  });
                }}
              />
            )}
          </Field>
          {mismatch ? (
            <p className="flex items-start gap-2 rounded-md border border-warning-line bg-warning-soft px-3 py-2 text-sm text-warning-ink">
              <TriangleAlert size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
              {SEGMENT_FLAG_LABELS.edition_mismatch}. אפשר לסמן; הממצא יוצג לבדיקה.
            </p>
          ) : null}
        </>
      )}

      {slot ? (
        <div className="space-y-3 rounded-md border border-line p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-sm">
              <p className="font-semibold text-ink">
                {formatSlotLabel(slot)}
                <span className="font-normal text-ink-2">
                  {` · ${formatNumber(slotIndex + 1)} מתוך ${formatNumber(slots.length)} ברצף · גרסה ${formatNumber(slot.current.revision)}`}
                </span>
              </p>
              <p className="mt-0.5 text-xs text-ink-2">
                {slot.current.pageLabel === null ? (
                  'ללא תווית עמוד'
                ) : (
                  <>
                    תווית העמוד המודפסת: <LtrText className="text-ink">{slot.current.pageLabel}</LtrText>
                  </>
                )}
                {` · ביקורים בתנאי: ${formatNumber(visitsHere)}`}
              </p>
            </div>
            <div className="flex gap-2">
              <Button
                size="sm"
                icon={<ChevronRight size={15} aria-hidden="true" />}
                disabled={slotIndex === 0}
                onClick={() => {
                  goToSlot(slotIndex - 1);
                }}
              >
                התמונה הקודמת
              </Button>
              <Button
                size="sm"
                icon={<ChevronLeft size={15} aria-hidden="true" />}
                disabled={slotIndex >= slots.length - 1}
                onClick={() => {
                  goToSlot(slotIndex + 1);
                }}
              >
                התמונה הבאה
              </Button>
            </div>
          </div>
          <div className="mx-auto max-w-md">
            <ReferenceImageView
              image={slot.current}
              label={`${formatSlotLabel(slot)}, גרסה ${formatNumber(slot.current.revision)}`}
              showLoadHint
            />
          </div>

          {savedNotice ? (
            <p role="status" className="text-sm text-success-ink">
              {savedNotice}
            </p>
          ) : null}

          {canEdit && editingEntry === null ? (
            <div className="border-t border-line pt-3">
              <SpreadSegmentForm
                key={`new-${slot.current.id}-${String(formNonce)}`}
                dataset={dataset}
                recording={recording}
                slot={slot}
                segment={null}
                playerTime={playerTime}
                saveBlockedReason={saveBlockedReason}
                onDirtyChange={setFormDirty}
                onSaved={() => {
                  setFormDirty(false);
                  setSavedNotice(`המקטע של ${formatSlotLabel(slot)} נשמר.`);
                  const following = slots[slotIndex + 1];
                  if (following) setSlotSequence(following.sequence);
                  setFormNonce((value) => value + 1);
                }}
              />
            </div>
          ) : null}
        </div>
      ) : edition !== null ? (
        <p className="text-sm text-ink-2">למהדורה זו אין תמונות.</p>
      ) : null}

      {canEdit && editingEntry?.slot ? (
        <div className="space-y-3 rounded-md border border-accent p-3">
          <SpreadSegmentForm
            key={`edit-${editingEntry.segment.id}`}
            dataset={dataset}
            recording={recording}
            slot={editingEntry.slot}
            segment={editingEntry.segment}
            playerTime={playerTime}
            saveBlockedReason={saveBlockedReason}
            onDirtyChange={setFormDirty}
            onSaved={() => {
              setFormDirty(false);
              setEditingId(null);
              setSavedNotice('התיקון נשמר.');
            }}
            extraActions={
              <Button
                variant="ghost"
                onClick={() => {
                  guard(() => {
                    setFormDirty(false);
                    setEditingId(null);
                  });
                }}
              >
                ביטול התיקון
              </Button>
            }
          />
        </div>
      ) : null}

      <SaveFeedback failure={archiveAction.failure} />

      <div>
        <h5 className="text-sm font-semibold text-ink">
          {`המקטעים בקטע זה (${formatNumber(segments.length)}), לפי זמן ההתחלה`}
        </h5>
        {segments.length === 0 ? (
          <p className="mt-1 text-sm text-ink-2">טרם סומנו מקטעים בקטע זה.</p>
        ) : (
          <ol className="mt-2 space-y-1.5">
            {items.map((item) =>
              item.kind === 'gap' ? (
                <li
                  key={`gap-${String(item.gap.startMs)}`}
                  className="px-3 py-1 text-xs text-ink-3"
                >
                  {'פער של '}
                  <LtrText>{formatRecordingTime(item.gap.endMs - item.gap.startMs)}</LtrText>
                  {' ללא תמונה יציבה (למשל דפדוף)'}
                </li>
              ) : (
                <li
                  key={item.entry.segment.id}
                  aria-current={item.entry.segment.id === editingId ? 'true' : undefined}
                  className="space-y-2 rounded-md border border-line bg-surface-sunken px-3 py-2"
                >
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                    <span className="font-medium text-ink">{segmentLabel(item.entry)}</span>
                    <LtrText className="tabular-nums text-ink">
                      {`${formatRecordingTime(item.entry.segment.startMs)} – ${formatRecordingTime(item.entry.segment.endMs)}`}
                    </LtrText>
                    {item.entry.image ? (
                      <span className="text-xs text-ink-2">{`גרסה ${formatNumber(item.entry.image.revision)}`}</span>
                    ) : null}
                    <span className="text-xs text-ink-2">
                      סוקר/ת: <LtrText mono>{item.entry.segment.reviewerId}</LtrText>
                    </span>
                  </div>
                  {item.entry.flags.length > 0 ? (
                    <div className="flex flex-wrap gap-1.5">
                      {item.entry.flags.map((flag) => (
                        <Badge key={flag} tone="warning" icon={<TriangleAlert size={12} aria-hidden="true" />}>
                          {SEGMENT_FLAG_LABELS[flag]}
                        </Badge>
                      ))}
                    </div>
                  ) : null}
                  <div className="flex flex-wrap gap-2">
                    <Button
                      size="sm"
                      icon={<Play size={14} aria-hidden="true" />}
                      disabled={player === null}
                      aria-label={`הפעלה חוזרת: ${segmentLabel(item.entry)}`}
                      onClick={() => {
                        player?.playRange(item.entry.segment.startMs, item.entry.segment.endMs);
                      }}
                    >
                      הפעלה חוזרת
                    </Button>
                    {canEdit && item.entry.slot ? (
                      <Button
                        size="sm"
                        icon={<PencilLine size={14} aria-hidden="true" />}
                        aria-label={`תיקון: ${segmentLabel(item.entry)}`}
                        onClick={() => {
                          guard(() => {
                            setFormDirty(false);
                            setSavedNotice(null);
                            setEditingId(item.entry.segment.id);
                          });
                        }}
                      >
                        תיקון
                      </Button>
                    ) : null}
                    {canArchive ? (
                      <Button
                        size="sm"
                        variant="ghost"
                        icon={<Archive size={14} aria-hidden="true" />}
                        aria-label={`העברה לארכיון: ${segmentLabel(item.entry)}`}
                        disabled={archiveAction.isBusy}
                        onClick={() => {
                          setArchiveTarget(item.entry.segment);
                        }}
                      >
                        העברה לארכיון
                      </Button>
                    ) : null}
                  </div>
                </li>
              ),
            )}
          </ol>
        )}
        {player === null && segments.length > 0 ? (
          <p className="mt-2 text-xs text-ink-2">ההפעלה החוזרת זמינה כשהווידאו אושר כשייך לקטע.</p>
        ) : null}
        {ownTimeline.archivedCount > 0 ? (
          <p className="mt-2 text-xs text-ink-2">
            {ownTimeline.archivedCount === 1
              ? 'מקטע אחד של קטע זה הועבר לארכיון ואינו מוצג.'
              : `${formatNumber(ownTimeline.archivedCount)} מקטעים של קטע זה הועברו לארכיון ואינם מוצגים.`}
          </p>
        ) : null}
      </div>

      {conditionTimeline && (conditionTimeline.clips.length > 1 || conditionTimeline.flags.length > 0) ? (
        <div className="space-y-2 border-t border-line pt-3 text-sm">
          {conditionTimeline.clips.length > 1 ? (
            <>
              <h5 className="font-semibold text-ink">קטעי התנאי, לפי מועד ההתחלה</h5>
              <p className="text-xs text-ink-2">
                הביקורים נספרים ברצף על פני כל הקטעים של התנאי, למשל כשההקראה נקטעה והמשיכה בקטע
                נוסף.
              </p>
              <ol className="space-y-1">
                {conditionTimeline.clips.map((entry, index) => (
                  <li
                    key={entry.recording.id}
                    aria-current={entry.recording.id === recording.id ? 'true' : undefined}
                    className="flex flex-wrap items-center gap-x-3 text-ink-2"
                  >
                    <span className="text-ink">{`קטע ${formatNumber(index + 1)}`}</span>
                    <LtrText mono className="text-xs">
                      {entry.recording.id}
                    </LtrText>
                    <span>{formatCount(entry.segments.length, 'מקטע אחד', 'מקטעים')}</span>
                    {entry.recording.id === recording.id ? <span className="text-xs">(הקטע המוצג)</span> : null}
                    {entry.startKnown ? null : <span className="text-xs">מועד ההתחלה אינו ידוע</span>}
                  </li>
                ))}
              </ol>
            </>
          ) : null}
          {conditionTimeline.flags.length > 0 ? (
            <ul className="space-y-1 rounded-md border border-warning-line bg-warning-soft px-3 py-2 text-warning-ink">
              {conditionTimeline.flags.map((flag) => (
                <li key={flag} className="flex items-start gap-2">
                  <TriangleAlert size={15} className="mt-0.5 shrink-0" aria-hidden="true" />
                  <span>
                    {TIMELINE_FLAG_LABELS[flag]}
                    {flag === 'skipped_spread'
                      ? ` (${conditionTimeline.skippedSlots.map((entry) => formatSlotLabel(entry)).join(', ')})`
                      : null}
                  </span>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}

      {archiveTarget ? (
        <ConfirmDialog
          title="העברת מקטע לארכיון"
          confirmLabel="העברה לארכיון"
          onConfirm={confirmArchive}
          onCancel={() => {
            setArchiveTarget(null);
          }}
        >
          המקטע לא יימחק: הוא יוסר מהציר ויישאר במסד הנתונים וביומן השינויים.
        </ConfirmDialog>
      ) : null}
      {dialog}
    </section>
  );
}
