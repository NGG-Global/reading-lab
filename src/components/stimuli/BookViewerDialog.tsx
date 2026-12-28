import { ChevronLeft, ChevronRight, Shapes } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useStoredReferenceImages } from '../../hooks/useReferenceImageStore';
import type { ReferenceImage, StudyDataset } from '../../models';
import { findApprovedAoiSet } from '../../services/aoiSets';
import type { BookSummary } from '../../services/bookLibrary';
import { formatNumber } from '../../utils/format';
import { formatSlotLabel } from '../../utils/labels';
import { AoiEditorDialog } from '../aoi/AoiEditorDialog';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';
import { LtrText } from '../ui/LtrText';
import { Modal } from '../ui/Modal';
import { SelectInput } from '../ui/SelectInput';
import { ReferenceImageView } from './ReferenceImageView';
import { editionTitle } from './stimulusText';

/**
 * צפייה בספר, תמונה אחת בכל רגע, לפי הרצף הרשום (לא לפי שפה או כיוון קריאה). בזיכרון
 * מוחזקות התמונה המוצגת ושכנותיה בלבד, והן יורדות מהמאגר לפי הצורך.
 */
export function BookViewerDialog({
  dataset,
  book,
  spreadsOnly,
  initialImageId = null,
  onClose,
}: {
  dataset: StudyDataset;
  book: BookSummary;
  spreadsOnly: boolean;
  /** התמונה שהתצוגה נפתחת עליה. `null` – הראשונה ברצף. */
  initialImageId?: string | null;
  onClose: () => void;
}) {
  const slots = useMemo(() => book.slots.filter((slot) => !spreadsOnly || slot.kind === 'spread'), [book.slots, spreadsOnly]);
  const [index, setIndex] = useState(() => Math.max(0, slots.findIndex((slot) => slot.current.id === initialImageId)));
  const [aoiImage, setAoiImage] = useState<{ image: ReferenceImage; label: string } | null>(null);
  const nearby = useMemo(() => slots.slice(Math.max(0, index - 1), index + 2).map((slot) => slot.current), [slots, index]);
  useStoredReferenceImages(nearby);
  const slot = slots[index];
  if (slot === undefined) {
    return (
      <Modal title="צפייה בספר" onClose={onClose}>
        <p className="text-sm text-ink-2">אין במהדורה זו תמונות להצגה.</p>
      </Modal>
    );
  }
  const label = `${formatSlotLabel(slot)}, גרסת תמונה ${formatNumber(slot.current.revision)}`;
  if (aoiImage !== null) {
    return (
      <AoiEditorDialog
        dataset={dataset}
        image={aoiImage.image}
        imageLabel={aoiImage.label}
        editionArchived={book.edition.archivedOn !== null}
        onClose={() => {
          setAoiImage(null);
        }}
      />
    );
  }
  return (
    <Modal variant="full" title={spreadsOnly ? 'צפייה בכפולות' : 'צפייה בספר'} description={editionTitle(book.edition, dataset.stories)} onClose={onClose}>
      <div className="mx-auto flex max-w-6xl flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Button
              icon={<ChevronRight size={16} aria-hidden="true" />}
              disabled={index === 0}
              onClick={() => {
                setIndex(index - 1);
              }}
            >
              הקודמת
            </Button>
            <Button
              disabled={index === slots.length - 1}
              onClick={() => {
                setIndex(index + 1);
              }}
            >
              הבאה
              <ChevronLeft size={16} aria-hidden="true" />
            </Button>
          </div>
          <SelectInput
            aria-label="מעבר לתמונה"
            className="w-auto"
            value={String(index)}
            options={slots.map((entry, position) => ({ value: String(position), label: formatSlotLabel(entry) }))}
            onChange={(value) => {
              setIndex(Number(value));
            }}
          />
        </div>
        <p role="status" className="flex flex-wrap items-center gap-2 text-sm text-ink-2">
          <span className="font-medium text-ink">{formatSlotLabel(slot)}</span>
          <span>{`${formatNumber(index + 1)} מתוך ${formatNumber(slots.length)}`}</span>
          <span>{`גרסת תמונה ${formatNumber(slot.current.revision)}`}</span>
          {slot.current.pageLabel === null ? null : (
            <span>
              עמוד <LtrText>{slot.current.pageLabel}</LtrText>
            </span>
          )}
          <Badge tone={findApprovedAoiSet(dataset, slot.current.id) === null ? 'neutral' : 'success'} dot>
            {findApprovedAoiSet(dataset, slot.current.id) === null ? 'אין AOI מאושר' : 'AOI מאושר'}
          </Badge>
        </p>
        <ReferenceImageView key={slot.current.id} image={slot.current} label={label} className="max-h-[70vh]" />
        <div>
          <Button
            icon={<Shapes size={16} aria-hidden="true" />}
            onClick={() => {
              setAoiImage({ image: slot.current, label });
            }}
          >
            אזורי העניין של תמונה זו
          </Button>
        </div>
      </div>
    </Modal>
  );
}
