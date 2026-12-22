import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { ReactNode } from 'react';
import { quadrantOf } from '../../services/coordinateVerification';
import type { FixationInspection, InspectionPoint } from '../../services/fixationInspection';
import { nsToMs } from '../../utils/exactTime';
import { formatNumber, MISSING_VALUE } from '../../utils/format';
import {
  FIXATION_QUARANTINE_LABELS,
  GAZE_CATEGORY_LABELS,
  IMAGE_QUADRANT_LABELS,
  LOCAL_GAZE_CATEGORY_LABELS,
  LOCAL_UNKNOWN_REASON_LABELS,
} from '../../utils/labels';
import { Button } from '../ui/Button';
import { LtrText } from '../ui/LtrText';

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3 border-b border-line py-1.5 last:border-b-0">
      <dt className="shrink-0 text-ink-2">{label}</dt>
      <dd className="min-w-0 text-end break-all text-ink">{children}</dd>
    </div>
  );
}

/** פרטי הקיבוע הנבחר, כפי שהם רשומים בקובץ, ומעבר לקיבוע הקודם והבא לפי הסדר. */
export function FixationDetails({
  inspection,
  points,
  selected,
  folder,
  onSelect,
}: {
  inspection: FixationInspection;
  /** הקיבועים המוצגים, לפי הסדר. */
  points: readonly InspectionPoint[];
  selected: InspectionPoint | null;
  folder: string;
  onSelect: (key: string) => void;
}) {
  const index = selected === null ? -1 : points.findIndex((point) => point.key === selected.key);
  const go = (next: number) => {
    const point = points[next];
    if (point !== undefined) onSelect(point.key);
  };
  const first =
    selected === null
      ? undefined
      : inspection.points.find((point) => point.record.sectionKey === selected.record.sectionKey);
  const sinceFirst =
    selected?.record.startNs == null || first?.record.startNs == null
      ? null
      : nsToMs(selected.record.startNs - first.record.startNs);

  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2">
        <Button
          size="sm"
          icon={<ChevronRight size={16} aria-hidden="true" />}
          disabled={points.length === 0 || index === 0}
          onClick={() => {
            go(index === -1 ? points.length - 1 : index - 1);
          }}
        >
          הקודם
        </Button>
        <Button
          size="sm"
          icon={<ChevronLeft size={16} aria-hidden="true" />}
          disabled={points.length === 0 || index === points.length - 1}
          onClick={() => {
            go(index + 1);
          }}
        >
          הבא
        </Button>
        <span className="text-xs text-ink-2 tabular-nums">
          {index === -1 ? `${formatNumber(points.length)} קיבועים מוצגים` : `${formatNumber(index + 1)} מתוך ${formatNumber(points.length)}`}
        </span>
      </div>
      {selected === null ? (
        <p className="text-sm text-ink-2">לא נבחר קיבוע. אפשר ללחוץ על עיגול בתמונה או לעבור בין הקיבועים בכפתורים.</p>
      ) : (
        <dl aria-label="פרטי הקיבוע" className="text-sm" aria-live="polite">
          <Row label="מזהה הקיבוע">
            <LtrText mono>{selected.record.fixationId}</LtrText>
          </Row>
          <Row label="משך">
            {selected.record.durationMs === null ? MISSING_VALUE : <LtrText>{`${formatNumber(selected.record.durationMs)} ms`}</LtrText>}
          </Row>
          <Row label="X בקובץ (px)">
            <LtrText mono>{selected.record.referencePoint?.x ?? ''}</LtrText>
          </Row>
          <Row label="Y בקובץ (px)">
            <LtrText mono>{selected.record.referencePoint?.y ?? ''}</LtrText>
          </Row>
          <Row label="המקום הצפוי בתמונה">
            {!selected.insideImage || inspection.widthPx === null || inspection.heightPx === null
              ? 'מחוץ לגבולות התמונה'
              : IMAGE_QUADRANT_LABELS[quadrantOf(selected.x, selected.y, inspection.widthPx, inspection.heightPx)]}
          </Row>
          <Row label="סיווג מקומי">
            {selected.category === null
              ? `בהסגר: ${selected.quarantine === null ? '' : FIXATION_QUARANTINE_LABELS[selected.quarantine]}`
              : LOCAL_GAZE_CATEGORY_LABELS[selected.category]}
            {selected.unknownReason === null ? null : (
              <span className="block text-xs text-ink-2">{LOCAL_UNKNOWN_REASON_LABELS[selected.unknownReason]}</span>
            )}
            {selected.regionIds.length === 0 ? null : (
              <span className="block text-xs text-ink-2">
                אזור <LtrText mono>{selected.regionIds.join(', ')}</LtrText>
              </span>
            )}
          </Row>
          <Row label="שיוך של Pupil Cloud">
            {selected.pupilCategory === null ? 'בהסגר לפי מקור זה' : GAZE_CATEGORY_LABELS[selected.pupilCategory]}
          </Row>
          <Row label="זמן מהקיבוע הממופה הראשון במקטע">
            {sinceFirst === null ? MISSING_VALUE : <LtrText>{`${formatNumber(sinceFirst)} ms`}</LtrText>}
          </Row>
          <Row label="חותמת ההתחלה (ns)">
            <LtrText mono>{selected.record.startNs?.toString() ?? MISSING_VALUE}</LtrText>
          </Row>
          <Row label="הקלטה">
            <LtrText mono className="whitespace-normal break-all">{selected.record.recordingRef}</LtrText>
          </Row>
          <Row label="מקטע">
            <LtrText mono className="whitespace-normal break-all">{selected.record.sectionId}</LtrText>
          </Row>
          <Row label="תיקיית ההעשרה">
            <LtrText className="whitespace-normal break-all">{folder}</LtrText>
          </Row>
        </dl>
      )}
    </div>
  );
}
