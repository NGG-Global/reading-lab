import { useEffect, useState } from 'react';
import { useReferenceImageStore } from '../../hooks/useReferenceImageStore';
import { useResearchFiles } from '../../hooks/useResearchFiles';
import type { ResearchFileFailure, ResearchFileSnapshot, StudyDataset } from '../../models';
import { toResearchFileFailure } from '../../repositories';
import type { PendingReference } from '../../services/enrichmentWorkspace';
import { findReferenceMatches, listAllReferenceChoices } from '../../services/gazeImport';
import { imageDataUrl } from '../../utils/dataUrl';
import { RESEARCH_FILE_FAILURE_LABELS } from '../../utils/labels';
import { referenceChoiceLabel } from '../files/referenceChoiceLabel';
import { LibraryImagePreview } from '../stimuli/LibraryImagePreview';
import { Button } from '../ui/Button';
import { CheckboxField } from '../ui/CheckboxField';
import { Field } from '../ui/Field';
import { Modal } from '../ui/Modal';
import { SelectInput } from '../ui/SelectInput';

interface ReferenceApprovalDialogProps {
  dataset: StudyDataset;
  snapshot: ResearchFileSnapshot;
  reference: PendingReference;
  isSaving: boolean;
  failure: ResearchFileFailure | null;
  onClose: () => void;
  onApprove: (imageId: string) => void;
}

/** התמונה שבייצוא לצד התמונה שבספרייה. בלי תוכן זהה נדרשת הצהרה מפורשת על ההשוואה. */
export function ReferenceApprovalDialog({ dataset, snapshot, reference, isSaving, failure, onClose, onApprove }: ReferenceApprovalDialogProps) {
  const { download } = useResearchFiles();
  const library = useReferenceImageStore();
  const matches = findReferenceMatches(dataset, reference.sha256);
  const exact = new Set(matches.map((choice) => choice.imageId));
  const [imageId, setImageId] = useState(matches.length === 1 ? (matches[0]?.imageId ?? '') : '');
  const [isCompared, setIsCompared] = useState(false);
  const [picture, setPicture] = useState<{ url: string } | { failure: ResearchFileFailure } | null>(null);
  const file = snapshot.files.find((entry) => entry.kind === 'export_reference_image' && entry.sha256 === reference.sha256 && entry.uploadStatus === 'stored');
  useEffect(() => {
    if (file === undefined) return;
    const controller = new AbortController();
    download(file, controller.signal).then(
      (bytes) => {
        if (!controller.signal.aborted) setPicture({ url: imageDataUrl(bytes, file.mimeType === 'image/png' ? 'image/png' : 'image/jpeg') });
      },
      (error: unknown) => {
        if (!controller.signal.aborted) setPicture({ failure: toResearchFileFailure(error) });
      },
    );
    return () => {
      controller.abort();
    };
  }, [download, file]);

  const image = dataset.referenceImages.find((entry) => entry.id === imageId);
  const isExact = exact.has(imageId);
  const sameSize = image?.widthPx === reference.widthPx && image.heightPx === reference.heightPx;
  const isLibraryShown = image !== undefined && library.get(image.sha256) !== null;
  const shownUrl = picture !== null && 'url' in picture ? picture.url : null;
  return (
    <Modal
      title="אישור תמונת ייחוס"
      description="האישור יחול על כל ייצוא שנושא בדיוק את התמונה הזו."
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>ביטול</Button>
          <Button
            variant="primary"
            disabled={isSaving || image === undefined || (!isExact && (!isCompared || shownUrl === null || !isLibraryShown))}
            onClick={() => {
              onApprove(imageId);
            }}
          >
            אישור השיוך
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label="הכפולה בספרייה">
          {(control) => (
            <SelectInput
              {...control}
              value={imageId}
              options={[
                { value: '', label: 'לא נבחרה' },
                ...listAllReferenceChoices(dataset).map((choice) => ({
                  value: choice.imageId,
                  label: `${referenceChoiceLabel(choice)}${exact.has(choice.imageId) ? ' – תוכן זהה' : ''}`,
                })),
              ]}
              onChange={(value) => {
                setImageId(value);
                setIsCompared(false);
              }}
            />
          )}
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <figure className="space-y-1">
            {shownUrl !== null ? (
              <img src={shownUrl} alt="תמונת הייחוס שבייצוא" className="max-h-56 rounded-md border border-line" />
            ) : (
              <p className="text-sm text-ink-2">
                {picture !== null && 'failure' in picture ? RESEARCH_FILE_FAILURE_LABELS[picture.failure] : file === undefined ? 'התמונה אינה זמינה במאגר.' : 'התמונה נטענת…'}
              </p>
            )}
            <figcaption className="text-xs text-ink-2">התמונה שבייצוא</figcaption>
          </figure>
          {image === undefined ? <p className="text-sm text-ink-2">יש לבחור כפולה להשוואה.</p> : <LibraryImagePreview key={image.id} image={image} />}
        </div>
        {image !== undefined && !isExact ? (
          <>
            <p className="text-sm text-warning-ink">
              {sameSize
                ? 'המידות זהות, אבל התוכן אינו זהה בית בבית. ייתכן ש-Pupil Cloud קודד את התמונה מחדש.'
                : 'המידות שונות. קיבועים של הייצוא לא יסווגו לפי אזורי העניין של תמונה זו.'}
            </p>
            {isLibraryShown && shownUrl !== null ? null : (
              <p className="text-sm text-ink-2">אפשר לאשר רק כששתי התמונות מוצגות. תמונה שאינה שמורה בענן נבחרת בעמוד "ספרי הניסוי".</p>
            )}
            <CheckboxField checked={isCompared} onChange={setIsCompared} disabled={!isLibraryShown || shownUrl === null}>
              השוויתי בעין את שתי התמונות, והן מציגות אותה כפולה, באותה שפה ובאותה מהדורה
            </CheckboxField>
          </>
        ) : null}
        {failure === null ? null : (
          <p role="alert" className="text-sm text-danger-ink">
            {RESEARCH_FILE_FAILURE_LABELS[failure]}
          </p>
        )}
      </div>
    </Modal>
  );
}
