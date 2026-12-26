import { useMemo, useState } from 'react';
import type { StudyDataset } from '../../models';
import type { RecordingStarts } from '../../services/fixationColumns';
import { observationKey, type FixationObservation } from '../../services/fixationDataset';
import type { PupilGroupReport } from '../../services/gazeImport';
import { limitPoints, toDrawnPoint, viewableImages } from '../../services/observationView';
import { imageDataUrl } from '../../utils/dataUrl';
import { formatNumber } from '../../utils/format';
import { FixationCanvas } from '../analysis/FixationCanvas';
import { LibraryImagePreview } from '../stimuli/LibraryImagePreview';
import { CheckboxField } from '../ui/CheckboxField';
import { LtrText } from '../ui/LtrText';
import { Modal } from '../ui/Modal';
import { ObservationDetails } from './ObservationDetails';

interface ObservationInspectionDialogProps {
  dataset: StudyDataset;
  reports: readonly PupilGroupReport[];
  observations: readonly FixationObservation[];
  initialKey: string;
  starts: RecordingStarts;
  onClose: () => void;
}

/**
 * קיבוע אחד על תמונת הייחוס, עם שאר הקיבועים של המקטע. לצפייה בלבד. בלי קואורדינטות
 * מאומתות מוצגים הפרטים בלבד, ושום קיבוע אינו מצויר על הספר.
 */
export function ObservationInspectionDialog({ dataset, reports, observations, initialKey, starts, onClose }: ObservationInspectionDialogProps) {
  const [selectedKey, setSelectedKey] = useState<string | null>(initialKey);
  const [showAoi, setShowAoi] = useState(true);
  const [showPath, setShowPath] = useState(false);
  const [onlySelected, setOnlySelected] = useState(false);
  const context = useMemo(
    () => observations.find((entry) => observationKey(entry) === initialKey)?.context ?? null,
    [observations, initialKey],
  );
  const sequence = useMemo(() => observations.filter((entry) => entry.context === context), [observations, context]);
  const view = useMemo(
    () => viewableImages(dataset, reports, sequence).find((entry) => entry.image.id === context?.referenceImageId) ?? null,
    [dataset, reports, sequence, context],
  );
  const drawn = useMemo(
    () => (view === null ? [] : sequence.flatMap((entry) => toDrawnPoint(entry, view.image) ?? [])),
    [sequence, view],
  );
  const dataUrl = useMemo(
    () => (view?.picture.bytes == null ? null : imageDataUrl(view.picture.bytes, view.picture.format === 'png' ? 'image/png' : 'image/jpeg')),
    [view],
  );
  const selected = sequence.find((entry) => observationKey(entry) === selectedKey) ?? null;
  const selectedPoint = drawn.find((point) => point.key === selectedKey) ?? null;
  const points = onlySelected ? (selectedPoint === null ? [] : [selectedPoint]) : limitPoints(drawn, selectedKey);
  return (
    <Modal
      title="קיבוע על תמונת הייחוס"
      description="לצפייה בלבד: הסיווג, האישורים והסכומים אינם משתנים כאן."
      variant="full"
      onClose={onClose}
    >
      <div className="grid gap-4 lg:h-full lg:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="flex h-[55vh] min-h-80 flex-col gap-2 lg:h-full">
          {view === null ? (
            <p className="rounded-md border border-warning-line bg-warning-soft px-3 py-2.5 text-sm text-warning-ink">
              הקואורדינטות של הייצוא הזה לא אומתו מול תמונת הייחוס, ולכן הקיבועים אינם מצוירים על הספר. את האימות עורכים
              בעמוד ההכנה לניתוח.
            </p>
          ) : (
            <>
              {selected !== null && selectedPoint === null ? (
                <p role="status" className="rounded-md border border-line bg-surface-sunken px-3 py-2 text-sm text-ink-2">
                  לקיבוע הנבחר אין מיקום על תמונת הייחוס, ולכן אינו מסומן.
                </p>
              ) : null}
              <div className="min-h-0 flex-1">
                <FixationCanvas
                  widthPx={view.image.widthPx}
                  heightPx={view.image.heightPx}
                  dataUrl={dataUrl}
                  label={`${formatNumber(points.length)} קיבועים על תמונת הייחוס`}
                  regions={showAoi ? (view.aoiSet?.regions ?? []) : []}
                  points={points}
                  showPath={showPath && !onlySelected}
                  selectedKey={selectedPoint?.key ?? null}
                  onSelect={setSelectedKey}
                />
              </div>
            </>
          )}
        </div>
        <div className="scroll-thin relative space-y-4 lg:overflow-y-auto lg:pe-1">
          {view === null ? null : (
            <section aria-label="שכבות">
              <p className="text-sm text-ink-2">
                תמונה <LtrText mono>{view.code}</LtrText>
              </p>
              <LibraryImagePreview key={view.image.id} image={view.image} />
              <CheckboxField checked={showAoi} disabled={view.aoiSet === null} onChange={setShowAoi}>
                אזורי AOI מאושרים
              </CheckboxField>
              <CheckboxField checked={onlySelected} onChange={setOnlySelected}>
                הקיבוע הנבחר בלבד
              </CheckboxField>
              <CheckboxField checked={showPath} disabled={onlySelected} onChange={setShowPath}>
                רצף הסריקה של המקטע
              </CheckboxField>
            </section>
          )}
          <ObservationDetails sequence={sequence} selected={selected} starts={starts} stories={dataset.stories} onSelect={setSelectedKey} />
        </div>
      </div>
    </Modal>
  );
}
