import type { LocalGazeCategory } from '../../models';
import { AOI_CATEGORY_STYLES } from '../aoi/aoiCategoryStyle';

/** סימון של קיבוע לפי הסיווג המקומי: צבע, קו ואות. הקטגוריה אינה מוצגת בצבע בלבד. */
export interface FixationStyle {
  color: string;
  dash: string;
  /** אות בתוך העיגול, במפה ובמקרא. */
  mark: string;
}

const QUARANTINED: FixationStyle = { color: 'var(--color-danger)', dash: '2 3', mark: '!' };

export const FIXATION_STYLES: Record<LocalGazeCategory, FixationStyle> = {
  print: { color: AOI_CATEGORY_STYLES.print.color, dash: '', mark: 'P' },
  illustration: { color: AOI_CATEGORY_STYLES.illustration.color, dash: '', mark: 'I' },
  other_print: { color: AOI_CATEGORY_STYLES.other_print.color, dash: '', mark: 'T' },
  other_page: { color: AOI_CATEGORY_STYLES.other_page.color, dash: '', mark: 'G' },
  ignore: { color: AOI_CATEGORY_STYLES.ignore.color, dash: '4 3', mark: 'X' },
  outside_all_aois: { color: 'var(--color-warning-ink)', dash: '4 3', mark: 'O' },
  off_book: { color: 'var(--dt-ink-3)', dash: '2 3', mark: '-' },
  mapping_missing: { color: 'var(--dt-ink-3)', dash: '2 3', mark: '-' },
  unknown: { color: 'var(--dt-ink-2)', dash: '2 3', mark: '?' },
};

export function fixationStyleOf(category: LocalGazeCategory | null): FixationStyle {
  return category === null ? QUARANTINED : FIXATION_STYLES[category];
}
