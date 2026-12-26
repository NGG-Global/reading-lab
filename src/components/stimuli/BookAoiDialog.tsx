import { useState } from 'react';
import { useCapabilities } from '../../hooks/useWorkspace';
import type { ReferenceImage, StudyDataset } from '../../models';
import { aoiSummaryOfImage } from '../../services/aoiSets';
import type { BookSummary } from '../../services/bookLibrary';
import { formatNumber } from '../../utils/format';
import { AOI_SET_STATUS_LABELS, formatSlotLabel } from '../../utils/labels';
import { AoiEditorDialog } from '../aoi/AoiEditorDialog';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';
import { Modal } from '../ui/Modal';
import { editionTitle } from './stimulusText';

/** בחירת התמונה שאת אזורי העניין שלה פותחים, עם מצב ה-AOI של כל מקום ברצף. */
export function BookAoiDialog({ dataset, book, onClose }: { dataset: StudyDataset; book: BookSummary; onClose: () => void }) {
  const { canEdit } = useCapabilities();
  const [open, setOpen] = useState<{ image: ReferenceImage; label: string } | null>(null);
  const editable = canEdit && book.edition.archivedOn === null;
  if (open !== null) {
    return (
      <AoiEditorDialog
        dataset={dataset}
        image={open.image}
        imageLabel={open.label}
        editionArchived={book.edition.archivedOn !== null}
        onClose={() => {
          setOpen(null);
        }}
      />
    );
  }
  return (
    <Modal
      title={editable ? 'עריכת אזורי עניין' : 'אזורי עניין'}
      description={editionTitle(book.edition, dataset.stories)}
      onClose={onClose}
    >
      <ul className="divide-y divide-line">
        {book.slots.map((slot) => {
          const { approved, open: draft } = aoiSummaryOfImage(dataset, slot.current.id);
          const label = `${formatSlotLabel(slot)}, גרסת תמונה ${formatNumber(slot.current.revision)}`;
          return (
            <li key={slot.sequence} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <span className="flex flex-wrap items-center gap-2 text-sm text-ink">
                {formatSlotLabel(slot)}
                <Badge tone={approved === null ? 'neutral' : 'success'} dot>
                  {approved === null ? 'אין AOI מאושר' : `${AOI_SET_STATUS_LABELS.approved} (גרסה ${formatNumber(approved.versionNumber)})`}
                </Badge>
                {draft === null ? null : <Badge tone="pending">{`${AOI_SET_STATUS_LABELS[draft.status]} (גרסה ${formatNumber(draft.versionNumber)})`}</Badge>}
              </span>
              <Button
                size="sm"
                aria-label={`פתיחת אזורי העניין: ${label}`}
                onClick={() => {
                  setOpen({ image: slot.current, label });
                }}
              >
                פתיחה
              </Button>
            </li>
          );
        })}
      </ul>
    </Modal>
  );
}
