import { useMemo, useState } from 'react';
import type { LocalGazeCategory, StudyDataset } from '../../models';
import { buildFixationInspection, pointRadius, type InspectionPoint } from '../../services/fixationInspection';
import type { GazeAnalysis, PupilGroupReport } from '../../services/gazeImport';
import { LOCAL_GAZE_CATEGORIES } from '../../services/localMeasurement';
import { cn } from '../../utils/cn';
import { imageDataUrl } from '../../utils/dataUrl';
import { formatNumber } from '../../utils/format';
import { LOCAL_GAZE_CATEGORY_LABELS } from '../../utils/labels';
import { CheckboxField } from '../ui/CheckboxField';
import { Field } from '../ui/Field';
import { LtrText } from '../ui/LtrText';
import { Modal } from '../ui/Modal';
import { SelectInput } from '../ui/SelectInput';
import { EnrichmentFacts } from './EnrichmentFacts';
import { FixationCanvas } from './FixationCanvas';
import { FixationDetails } from './FixationDetails';
import { FIXATION_STYLES } from './fixationStyle';

const ALL_SECTIONS = '';
/** מספר השורות בטבלה החלופית; הספירה המלאה מוצגת תמיד. */
const TABLE_ROWS = 100;
const DURATION_EXAMPLES = [100, 400, 1000, 3000];
/** קטגוריות שאין להן מיקום על התמונה: הן נספרות במקרא, ואין מה להציג. */
const WITHOUT_POSITION: ReadonlySet<LocalGazeCategory> = new Set(['off_book', 'mapping_missing']);

function CategoryMark({ category }: { category: LocalGazeCategory }) {
  const style = FIXATION_STYLES[category];
  return (
    <svg width={22} height={22} aria-hidden="true" className="shrink-0">
      <circle cx={11} cy={11} r={9} fill={style.color} fillOpacity={0.3} stroke={style.color} strokeWidth={2} strokeDasharray={style.dash} />
      <text x={11} y={15} textAnchor="middle" fontSize={11} fontWeight={700} fontFamily="var(--font-mono)" fill="var(--dt-ink)">
        {style.mark}
      </text>
    </svg>
  );
}

function PointTable({ points, onSelect }: { points: readonly InspectionPoint[]; onSelect: (key: string) => void }) {
  return (
    <details className="rounded-md border border-line">
      <summary className="flex min-h-11 cursor-pointer items-center px-3 text-sm font-medium text-ink">
        הקיבועים המוצגים כטבלה ({formatNumber(points.length)})
      </summary>
      <div role="region" aria-label="טבלת הקיבועים" tabIndex={0} className="relative max-h-80 overflow-auto border-t border-line">
        <table className="w-full min-w-[26rem] text-[0.8125rem]">
          {points.length > TABLE_ROWS ? (
            <caption className="px-3 py-2 text-start text-xs text-ink-2">
              {formatNumber(TABLE_ROWS)} הראשונים מתוך {formatNumber(points.length)}
            </caption>
          ) : null}
          <thead className="bg-surface-sunken text-ink-2">
            <tr>
              {['סדר', 'קיבוע', 'X', 'Y', 'משך (ms)', 'סיווג'].map((heading) => (
                <th key={heading} scope="col" className="px-2 py-2 text-start font-medium">
                  {heading}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {points.slice(0, TABLE_ROWS).map((point) => (
              <tr key={point.key}>
                <td className="px-2 tabular-nums">{formatNumber(point.order)}</td>
                <td className="px-2">
                  <button
                    type="button"
                    className="min-h-10 min-w-10 rounded-md px-1 text-accent-ink underline underline-offset-2"
                    aria-label={`הצגת הקיבוע ${point.record.fixationId}`}
                    onClick={() => {
                      onSelect(point.key);
                    }}
                  >
                    <LtrText mono>{point.record.fixationId}</LtrText>
                  </button>
                </td>
                <td className="px-2">
                  <LtrText mono>{point.record.referencePoint?.x ?? ''}</LtrText>
                </td>
                <td className="px-2">
                  <LtrText mono>{point.record.referencePoint?.y ?? ''}</LtrText>
                </td>
                <td className="px-2 tabular-nums">{point.record.durationMs === null ? '' : formatNumber(point.record.durationMs)}</td>
                <td className="px-2">{point.category === null ? 'בהסגר' : LOCAL_GAZE_CATEGORY_LABELS[point.category]}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}

/**
 * תצוגת הקיבועים של כפולה אחת (שלב 18B): תמונת הייחוס שבייצוא, אזורי ה-AOI המאושרים
 * והקיבועים שיובאו, בצבע ובאות לפי הסיווג המקומי. לצפייה בלבד, גם בלי תוויות של Pupil
 * Cloud; אינה משנה סיווג, אישור או סכום, ודבר ממנה אינו נשמר או נשלח.
 */
export function FixationInspectionDialog({
  dataset,
  analysis,
  report,
  folder,
  initialSectionKey,
  onClose,
}: {
  dataset: StudyDataset;
  analysis: GazeAnalysis;
  report: PupilGroupReport;
  folder: string;
  initialSectionKey: string | null;
  onClose: () => void;
}) {
  const [sectionKey, setSectionKey] = useState<string | null>(initialSectionKey);
  const [hidden, setHidden] = useState<ReadonlySet<LocalGazeCategory>>(() => new Set());
  const [showAoi, setShowAoi] = useState(true);
  const [showPoints, setShowPoints] = useState(true);
  const [showPath, setShowPath] = useState(false);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const inspection = useMemo(
    () => buildFixationInspection(dataset, analysis, report, sectionKey),
    [dataset, analysis, report, sectionKey],
  );
  const sections = useMemo(
    () => buildFixationInspection(dataset, analysis, report, null).sections,
    [dataset, analysis, report],
  );
  const image = report.group.referenceImage;
  const dataUrl = useMemo(
    () => (image?.bytes == null ? null : imageDataUrl(image.bytes, image.format === 'png' ? 'image/png' : 'image/jpeg')),
    [image],
  );
  // קיבוע בהסגר נשאר מוצג תמיד: הוא אינו שייך לקטגוריה שניתן להסתיר.
  const points = showPoints ? inspection.points.filter((point) => point.category === null || !hidden.has(point.category)) : [];
  const selected = points.find((point) => point.key === selectedKey) ?? null;

  return (
    <Modal
      title="תצוגת קיבועים"
      description="הקיבועים שמופו אל תמונת הייחוס, במקום הרשום בקובץ. לצפייה בלבד: הסיווג והסכומים אינם משתנים כאן."
      variant="full"
      onClose={onClose}
    >
      <div className="grid gap-4 lg:h-full lg:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="h-[55vh] min-h-80 lg:h-full">
          {inspection.widthPx === null || inspection.heightPx === null ? (
            <p className="rounded-md border border-warning-line bg-warning-soft px-3 py-2.5 text-sm text-warning-ink">
              אין בתיקייה תמונת ייחוס שניתן לקרוא את מידותיה, ולכן אין על מה להציג את הקיבועים.
            </p>
          ) : (
            <FixationCanvas
              widthPx={inspection.widthPx}
              heightPx={inspection.heightPx}
              dataUrl={dataUrl}
              label={`${formatNumber(points.length)} קיבועים על תמונת הייחוס`}
              regions={showAoi ? (inspection.aoiSet?.regions ?? []) : []}
              points={points}
              showPath={showPath && showPoints}
              selectedKey={selected?.key ?? null}
              onSelect={setSelectedKey}
            />
          )}
        </div>
        <div className="scroll-thin relative space-y-5 lg:overflow-y-auto lg:pe-1">
          <Field label="המקטע המוצג">
            {(control) => (
              <SelectInput
                {...control}
                value={sectionKey ?? ALL_SECTIONS}
                options={[
                  { value: ALL_SECTIONS, label: `כל המקטעים (${formatNumber(sections.length)})` },
                  ...sections.map((section) => ({ value: section.key, label: `${section.sectionId} · ${section.recordingRef}` })),
                ]}
                onChange={(value) => {
                  setSectionKey(value === ALL_SECTIONS ? null : value);
                  setSelectedKey(null);
                }}
              />
            )}
          </Field>

          <section aria-labelledby="inspection-layers">
            <h3 id="inspection-layers" className="text-sm font-semibold text-ink">
              שכבות
            </h3>
            <CheckboxField checked={showAoi} onChange={setShowAoi} disabled={inspection.aoiSet === null}>
              אזורי AOI מאושרים
            </CheckboxField>
            <CheckboxField checked={showPoints} onChange={setShowPoints}>
              קיבועים
            </CheckboxField>
            <CheckboxField
              checked={showPath}
              onChange={setShowPath}
              disabled={!showPoints}
              hint="קו בין הקיבועים המוצגים לפי זמן ההתחלה, בכל מקטע בנפרד."
            >
              רצף הסריקה
            </CheckboxField>
          </section>

          <section aria-labelledby="inspection-categories">
            <h3 id="inspection-categories" className="text-sm font-semibold text-ink">
              סיווג מקומי
            </h3>
            <ul>
              {LOCAL_GAZE_CATEGORIES.map((category) => {
                const total = inspection.totals[category];
                const positioned = !WITHOUT_POSITION.has(category);
                return (
                  <li key={category} className={cn('flex min-h-10 items-center gap-2 text-sm', total.count === 0 && 'text-ink-3')}>
                    <CategoryMark category={category} />
                    {positioned ? (
                      <CheckboxField
                        checked={!hidden.has(category)}
                        disabled={!showPoints}
                        className="flex-1"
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
                    ) : (
                      <span className="flex-1">{LOCAL_GAZE_CATEGORY_LABELS[category]} (אין מיקום)</span>
                    )}
                    <span className="text-xs tabular-nums">
                      {formatNumber(total.count)} · <LtrText>{`${formatNumber(total.ms)} ms`}</LtrText>
                    </span>
                  </li>
                );
              })}
            </ul>
            {inspection.quarantinedCount > 0 ? (
              <p className="text-xs text-warning-ink">
                בהסגר (אינם נספרים, מסומנים בסימן קריאה): {formatNumber(inspection.quarantinedCount)}
              </p>
            ) : null}
            <div className="mt-2 flex items-end gap-3" aria-label="גודל העיגול לפי משך הקיבוע" role="img">
              {DURATION_EXAMPLES.map((ms) => (
                <span key={ms} className="flex flex-col items-center gap-1 text-xs text-ink-2">
                  <svg width={pointRadius(ms) * 2 + 2} height={pointRadius(ms) * 2 + 2} aria-hidden="true">
                    <circle cx={pointRadius(ms) + 1} cy={pointRadius(ms) + 1} r={pointRadius(ms)} fill="none" stroke="var(--dt-ink-2)" />
                  </svg>
                  <LtrText>{`${formatNumber(ms)} ms`}</LtrText>
                </span>
              ))}
            </div>
          </section>

          <section aria-labelledby="inspection-fixation" className="space-y-2">
            <h3 id="inspection-fixation" className="text-sm font-semibold text-ink">
              הקיבוע הנבחר
            </h3>
            <FixationDetails inspection={inspection} points={points} selected={selected} folder={folder} onSelect={setSelectedKey} />
          </section>
          <PointTable points={points} onSelect={setSelectedKey} />
          <section aria-labelledby="inspection-facts">
            <h3 id="inspection-facts" className="text-sm font-semibold text-ink">
              התמונה והייצוא
            </h3>
            <EnrichmentFacts report={report} setup={inspection.setup} folder={folder} />
          </section>
        </div>
      </div>
    </Modal>
  );
}
