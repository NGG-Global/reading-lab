import { useMemo, useState } from 'react';
import type { FixationCategory } from '../../models';
import type { FixationObservation } from '../../services/fixationDataset';
import { buildHeatmap, heatmapPixels, type HeatmapWeighting } from '../../services/heatmap';
import { LOCAL_GAZE_CATEGORIES } from '../../services/localMeasurement';
import { drawnObservations, heatPoints, limitPoints, type ViewableImage } from '../../services/observationView';
import { encodeRgbaPng } from '../../services/pngEncoder';
import { imageDataUrl, pngDataUrl } from '../../utils/dataUrl';
import { formatNumber } from '../../utils/format';
import { LOCAL_GAZE_CATEGORY_LABELS } from '../../utils/labels';
import { CategoryMark } from '../analysis/CategoryMark';
import { FixationCanvas } from '../analysis/FixationCanvas';
import { LibraryImagePreview } from '../stimuli/LibraryImagePreview';
import { CheckboxField } from '../ui/CheckboxField';
import { ChoiceGroup } from '../ui/ChoiceGroup';
import { Field } from '../ui/Field';
import { SegmentedControl } from '../ui/SegmentedControl';
import { SelectInput } from '../ui/SelectInput';
import { HeatmapLegend } from './HeatmapLegend';

type VisualMode = 'map' | 'scanpath' | 'heatmap' | 'aoi';

const MODES: readonly { value: VisualMode; label: string }[] = [
  { value: 'map', label: 'מפת קיבועים' },
  { value: 'scanpath', label: 'רצף סריקה' },
  { value: 'heatmap', label: 'מפת חום' },
  { value: 'aoi', label: 'אזורי AOI' },
];
const WEIGHTING_OPTIONS: readonly { value: HeatmapWeighting; label: string }[] = [
  { value: 'total_duration', label: 'לפי משך כולל' },
  { value: 'equal_participants', label: 'משקל שווה לכל נבדק/ת' },
];
/** קטגוריות שיכול להיות להן מיקום על התמונה. */
const POSITIONED = LOCAL_GAZE_CATEGORIES.filter((category) => category !== 'off_book' && category !== 'mapping_missing');

interface VisualExplorerProps {
  images: readonly ViewableImage[];
  rows: readonly FixationObservation[];
  onOpen: (key: string) => void;
}

/** ארבע תצוגות של הקיבועים המסוננים על תמונת ייחוס אחת. תיאור בלבד, בלי מסקנה סטטיסטית. */
export function VisualExplorer({ images, rows, onOpen }: VisualExplorerProps) {
  const [mode, setMode] = useState<VisualMode>('map');
  const [imageId, setImageId] = useState('');
  const [recording, setRecording] = useState('');
  const [hidden, setHidden] = useState<ReadonlySet<FixationCategory>>(() => new Set());
  const [showRegions, setShowRegions] = useState(true);
  const [showLabels, setShowLabels] = useState(false);
  const [weighting, setWeighting] = useState<HeatmapWeighting | null>(null);
  const view = images.find((entry) => entry.image.id === imageId) ?? images[0] ?? null;
  const recordings = useMemo(
    () => [
      ...new Set(rows.flatMap((entry) => (entry.context.referenceImageId === view?.image.id && entry.context.recordingKey !== null ? [entry.context.recordingKey] : []))),
    ].sort((a, b) => a.localeCompare(b, 'en', { numeric: true })),
    [rows, view],
  );
  // רצף סריקה הוא תמיד של הקלטה אחת. בשאר התצוגות אפשר לראות את כולן יחד.
  const chosen = recordings.includes(recording) ? recording : '';
  const recordingKey = mode === 'scanpath' ? chosen || (recordings[0] ?? '') : chosen;
  const drawn = useMemo(
    () => (view === null ? null : drawnObservations(rows, view.image, { recordingKey: recordingKey === '' ? null : recordingKey, hidden })),
    [rows, view, recordingKey, hidden],
  );
  const isAggregate = recordingKey === '' && recordings.length > 1;
  // צירוף של כמה הקלטות דורש בחירה מפורשת של השקלול.
  const effectiveWeighting = isAggregate ? weighting : (weighting ?? 'total_duration');
  const heatmap = useMemo(
    () =>
      mode !== 'heatmap' || view === null || drawn === null || effectiveWeighting === null
        ? null
        : buildHeatmap(heatPoints(rows, drawn.points), view.image.widthPx, view.image.heightPx, effectiveWeighting),
    [mode, view, drawn, rows, effectiveWeighting],
  );
  const overlayUrl = useMemo(
    () => (heatmap === null ? null : pngDataUrl(encodeRgbaPng(heatmap.columns, heatmap.rows, heatmapPixels(heatmap)))),
    [heatmap],
  );
  const dataUrl = useMemo(
    () => (view?.picture.bytes == null ? null : imageDataUrl(view.picture.bytes, view.picture.format === 'png' ? 'image/png' : 'image/jpeg')),
    [view],
  );
  const all = useMemo(() => drawn?.points ?? [], [drawn]);
  const points = useMemo(() => (mode === 'heatmap' || mode === 'aoi' ? [] : limitPoints(all, null)), [all, mode]);

  if (view === null || drawn === null) {
    return (
      <p className="rounded-md border border-line bg-surface-sunken px-3 py-2.5 text-sm text-ink-2">
        אין תמונה להצגה. קיבועים מצוירים על ספר רק אחרי שהתמונה של הייצוא שויכה והקואורדינטות שלו אומתו בעמוד ההכנה לניתוח.
      </p>
    );
  }
  const regions = mode === 'aoi' || showRegions ? (view.aoiSet?.regions ?? []) : [];
  return (
    <div className="space-y-4">
      <div className="scroll-thin relative overflow-x-auto">
        <SegmentedControl label="סוג התצוגה" options={MODES} value={mode} onChange={setMode} />
      </div>
      <div className="flex flex-wrap gap-3">
        <Field label="תמונת ייחוס" className="w-full sm:w-64">
          {(control) => (
            <SelectInput
              {...control}
              value={view.image.id}
              options={images.map((entry) => ({ value: entry.image.id, label: entry.code }))}
              onChange={setImageId}
            />
          )}
        </Field>
        <Field label="הקלטה" className="w-full sm:w-64">
          {(control) => (
            <SelectInput
              {...control}
              value={recordingKey}
              options={[
                ...(mode === 'scanpath' && recordings.length > 0 ? [] : [{ value: '', label: `כל ההקלטות (${formatNumber(recordings.length)})` }]),
                ...recordings.map((key) => ({ value: key, label: key })),
              ]}
              onChange={setRecording}
            />
          )}
        </Field>
      </div>
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_17rem]">
        <div className="space-y-2">
          <div className="h-[60vh] min-h-80">
            <FixationCanvas
              widthPx={view.image.widthPx}
              heightPx={view.image.heightPx}
              dataUrl={dataUrl}
              label={
                mode === 'heatmap'
                  ? `מפת חום של ${formatNumber(heatmap?.pointCount ?? 0)} קיבועים`
                  : mode === 'aoi'
                    ? `${formatNumber(regions.length)} אזורי AOI על תמונת הייחוס`
                    : `${formatNumber(points.length)} קיבועים על תמונת הייחוס`
              }
              regions={regions}
              regionLabels={showLabels}
              points={points}
              showPath={mode === 'scanpath'}
              overlayUrl={overlayUrl}
              selectedKey={null}
              onSelect={(key) => {
                if (key !== null) onOpen(key);
              }}
            />
          </div>
          <p role="status" className="text-sm text-ink-2">
            {formatNumber(all.length)} קיבועים ממופים ומאומתים בתמונה זו.
            {points.length > 0 && points.length < all.length ? ` מצוירים ${formatNumber(points.length)} הארוכים שבהם; מפת החום כוללת את כולם.` : ''}
            {drawn.withoutPosition > 0 ? ` ל-${formatNumber(drawn.withoutPosition)} תצפיות אין מיקום מאומת, והן אינן מצוירות.` : ''}
          </p>
        </div>
        <div className="space-y-4">
          <LibraryImagePreview key={view.image.id} image={view.image} />
          {mode === 'heatmap' ? (
            <section className="space-y-3">
              <ChoiceGroup legend="שקלול הקיבועים" name="heatmap-weighting" options={WEIGHTING_OPTIONS} value={effectiveWeighting ?? ''} onChange={setWeighting} />
              {heatmap !== null && effectiveWeighting !== null ? (
                <HeatmapLegend map={heatmap} weighting={effectiveWeighting} />
              ) : (
                <p className="text-sm text-ink-2">
                  {effectiveWeighting === null ? 'המפה מצרפת כמה הקלטות. יש לבחור את השקלול כדי להציג אותה.' : 'אין קיבועים להצגה.'}
                </p>
              )}
            </section>
          ) : null}
          {mode === 'scanpath' ? (
            <p className="text-sm text-ink-2">
              הקו מחבר קיבועים עוקבים של אותו מקטע. קיבוע שאינו מוצג, אין לו מיפוי או הפסקה של יותר משנייה קוטעים אותו.
            </p>
          ) : null}
          <section aria-label="אזורים">
            <CheckboxField checked={mode === 'aoi' || showRegions} disabled={mode === 'aoi' || view.aoiSet === null} onChange={setShowRegions}>
              גבולות האזורים
            </CheckboxField>
            <CheckboxField checked={showLabels} disabled={regions.length === 0} onChange={setShowLabels}>
              שמות האזורים
            </CheckboxField>
            {view.aoiSet === null ? <p className="text-xs text-ink-2">אין גרסת AOI מאושרת שניתן להחיל על התמונה.</p> : null}
          </section>
          {mode === 'aoi' ? null : (
            <section aria-label="קטגוריות">
              <p className="text-sm font-semibold text-ink">קטגוריות</p>
              <ul>
                {POSITIONED.map((category) => (
                  <li key={category} className="flex items-center gap-2">
                    <CategoryMark category={category} />
                    <CheckboxField
                      checked={!hidden.has(category)}
                      onChange={(checked) => {
                        setHidden((current) => {
                          const next = new Set(current);
                          if (checked) next.delete(category);
                          else next.add(category);
                          return next;
                        });
                      }}
                    >
                      {LOCAL_GAZE_CATEGORY_LABELS[category]}
                    </CheckboxField>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      </div>
    </div>
  );
}
