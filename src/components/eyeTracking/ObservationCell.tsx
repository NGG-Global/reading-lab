import type { Story } from '../../models';
import { fixationColumn, type FixationColumnId, type RecordingStarts } from '../../services/fixationColumns';
import { isIncluded, mappingStatusOf, observationFlags, type FixationObservation } from '../../services/fixationDataset';
import { formatNumber } from '../../utils/format';
import {
  CONDITION_TYPE_LABELS,
  FIXATION_CATEGORY_FILTER_LABELS,
  FIXATION_EXCLUSION_LABELS,
  FIXATION_FLAG_LABELS,
  FIXATION_MAPPING_LABELS,
  MEASUREMENT_SOURCE_LABELS,
  PRINTED_LANGUAGE_LABELS,
} from '../../utils/labels';
import { LtrText } from '../ui/LtrText';
import { MissingValue } from '../ui/MissingValue';

/** הערך בעברית לעמודות שבהן הקוד המיוצא אינו קריא. `undefined` – הערך מוצג כפי שהוא. */
function hebrewText(id: FixationColumnId, entry: FixationObservation, stories: readonly Story[]): string | null | undefined {
  const { context } = entry;
  switch (id) {
    case 'condition':
      return context.conditionType === null ? null : CONDITION_TYPE_LABELS[context.conditionType];
    case 'book_id':
      return context.storyId === null ? null : (stories.find((story) => story.id === context.storyId)?.titleHe ?? context.storyId);
    case 'printed_language':
      return context.printedLanguage === null ? null : PRINTED_LANGUAGE_LABELS[context.printedLanguage];
    case 'mapping_status':
      return FIXATION_MAPPING_LABELS[mappingStatusOf(entry)];
    case 'coordinates_verified':
      return context.coordinatesVerified ? 'כן' : 'לא';
    case 'pupil_aoi_category':
      return entry.record.quarantine === null ? FIXATION_CATEGORY_FILTER_LABELS[entry.record.category ?? 'unknown'] : null;
    case 'local_aoi_category':
      return entry.localCategory === null ? null : FIXATION_CATEGORY_FILTER_LABELS[entry.localCategory];
    case 'selected_aoi_category':
      return FIXATION_CATEGORY_FILTER_LABELS[entry.category ?? 'quarantined'];
    case 'selected_measurement_source':
      return MEASUREMENT_SOURCE_LABELS[context.measurementSource];
    case 'included_in_pa':
      return isIncluded(entry) ? 'נכללת' : 'אינה נכללת';
    case 'exclusion_reason':
      return entry.exclusion === null ? null : FIXATION_EXCLUSION_LABELS[entry.exclusion];
    case 'quality_flags': {
      const flags = observationFlags(entry);
      return flags.length === 0 ? null : flags.map((flag) => FIXATION_FLAG_LABELS[flag]).join(', ');
    }
    default:
      return undefined;
  }
}

/** תא אחד בטבלת התצפיות. ערך חסר מוצג כ"–" ולעולם לא כאפס. */
export function ObservationCell({
  id,
  entry,
  starts,
  stories,
}: {
  id: FixationColumnId;
  entry: FixationObservation;
  starts: RecordingStarts;
  stories: readonly Story[];
}) {
  const hebrew = hebrewText(id, entry, stories);
  if (hebrew !== undefined) return hebrew === null ? <MissingValue label="אין ערך" /> : <>{hebrew}</>;
  const value = fixationColumn(id).value(entry, starts);
  if (value === null || value === '') return <MissingValue label="אין ערך" />;
  // קואורדינטה מוצגת כפי שנכתבה בקובץ, בלי עיגול.
  if (id === 'reference_x_px' || id === 'reference_y_px') {
    return <LtrText mono>{id === 'reference_x_px' ? entry.record.referencePoint?.x : entry.record.referencePoint?.y}</LtrText>;
  }
  if (typeof value === 'number') return <LtrText>{formatNumber(value)}</LtrText>;
  return (
    <LtrText mono>{id === 'source_file_hash' ? `${value.slice(0, 12)}…` : value}</LtrText>
  );
}
