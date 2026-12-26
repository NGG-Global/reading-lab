import type { ReferenceImage } from '../../models';
import { formatNumber } from '../../utils/format';
import { LazyReferenceImage } from './LazyReferenceImage';

/**
 * התמונה השמורה בספריית הספרים, להשוואה בעין לתמונה שבייצוא. נטענת מהענן מעצמה. קיבועים
 * אינם מצוירים עליה: הם מצוירים רק על התמונה שהקואורדינטות שייכות לה.
 */
export function LibraryImagePreview({ image }: { image: ReferenceImage }) {
  return (
    <figure className="space-y-1">
      <LazyReferenceImage image={image} label={`התמונה בספריית הספרים, גרסה ${formatNumber(image.revision)}`} className="max-h-56" />
      <figcaption className="text-xs text-ink-2">{`התמונה בספריית הספרים, גרסה ${formatNumber(image.revision)}`}</figcaption>
    </figure>
  );
}
