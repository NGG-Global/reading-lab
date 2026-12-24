import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { Story } from '../../models';
import { orderedColumns, type FixationColumnId, type RecordingStarts } from '../../services/fixationColumns';
import { isIncluded, observationFlags, observationKey, type FixationObservation } from '../../services/fixationDataset';
import { formatNumber } from '../../utils/format';
import { FIXATION_EXCLUSION_LABELS, FIXATION_FLAG_LABELS } from '../../utils/labels';
import { Button } from '../ui/Button';
import { ObservationCell } from './ObservationCell';

const DETAIL_COLUMNS: readonly FixationColumnId[] = [
  'fixation_id',
  'chronological_order',
  'duration_ms',
  'start_timestamp_ns',
  'end_timestamp_ns',
  'recording_relative_start_ms',
  'reference_x_px',
  'reference_y_px',
  'mapping_status',
  'coordinates_verified',
  'selected_aoi_category',
  'selected_measurement_source',
  'pupil_aoi_category',
  'local_aoi_category',
  'aoi_region_id',
  'aoi_version',
  'reference_image_id',
  'recording_id',
  'analysis_run_id',
  'source_file_hash',
  'source_row_number',
];

interface ObservationDetailsProps {
  /** כל התצפיות של המקטע, לפי הזמן, כולל אלה שאין להן מקום על התמונה. */
  sequence: readonly FixationObservation[];
  selected: FixationObservation | null;
  starts: RecordingStarts;
  stories: readonly Story[];
  onSelect: (key: string) => void;
}

/** פרטי התצפית הנבחרת, ההסבר להכללתה, ומעבר לקודמת ולבאה לפי הזמן. */
export function ObservationDetails({ sequence, selected, starts, stories, onSelect }: ObservationDetailsProps) {
  const index = selected === null ? -1 : sequence.indexOf(selected);
  const go = (next: number) => {
    const entry = sequence[next];
    if (entry !== undefined) onSelect(observationKey(entry));
  };
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2">
        <Button size="sm" icon={<ChevronRight size={16} aria-hidden="true" />} disabled={index <= 0} onClick={() => { go(index - 1); }}>
          הקודם
        </Button>
        <Button size="sm" icon={<ChevronLeft size={16} aria-hidden="true" />} disabled={index >= sequence.length - 1} onClick={() => { go(index + 1); }}>
          הבא
        </Button>
        <span className="text-xs text-ink-2 tabular-nums">
          {index === -1 ? `${formatNumber(sequence.length)} קיבועים` : `${formatNumber(index + 1)} מתוך ${formatNumber(sequence.length)}`}
        </span>
      </div>
      {selected === null ? (
        <p className="text-sm text-ink-2">לא נבחר קיבוע. אפשר ללחוץ על עיגול בתמונה או לעבור ביניהם בכפתורים.</p>
      ) : (
        <>
          <div className={`rounded-md border px-3 py-2 text-sm ${isIncluded(selected) ? 'border-line bg-success-soft text-success-ink' : 'border-line bg-surface-sunken text-ink'}`}>
            <p className="font-medium">{isIncluded(selected) ? 'נכלל בקשב לטקסט' : 'אינו נכלל בקשב לטקסט'}</p>
            {selected.exclusion === null ? null : <p>{FIXATION_EXCLUSION_LABELS[selected.exclusion]}</p>}
          </div>
          <dl aria-label="פרטי הקיבוע" aria-live="polite" className="text-sm">
            {orderedColumns(DETAIL_COLUMNS).map((column) => (
              <div key={column.id} className="flex items-baseline justify-between gap-3 border-b border-line py-1.5 last:border-b-0">
                <dt className="shrink-0 text-ink-2">{column.labelHe}</dt>
                <dd className="min-w-0 text-end break-all text-ink">
                  <ObservationCell id={column.id} entry={selected} starts={starts} stories={stories} />
                </dd>
              </div>
            ))}
          </dl>
          {observationFlags(selected).length === 0 ? null : (
            <div className="text-sm">
              <p className="font-medium text-ink">דגלי איכות</p>
              <ul className="list-disc ps-5 text-ink-2">
                {observationFlags(selected).map((flag) => (
                  <li key={flag}>{FIXATION_FLAG_LABELS[flag]}</li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}
    </div>
  );
}
