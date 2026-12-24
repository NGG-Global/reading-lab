import { useMemo } from 'react';
import { encodeRgbaPng } from '../../services/pngEncoder';
import type { RawSamples } from '../../services/rawEyeTracking';
import { buildScenePlot } from '../../services/scenePlot';
import { pngDataUrl } from '../../utils/dataUrl';
import { formatNumber } from '../../utils/format';
import { LtrText } from '../ui/LtrText';

/** פיזור הדגימות בקואורדינטות של מצלמת הסצנה, בלי תמונת ספר. הטבלה שמתחתיו היא המקבילה המלאה. */
export function ScenePlotView({ samples }: { samples: RawSamples }) {
  const plot = useMemo(() => buildScenePlot(samples), [samples]);
  const url = useMemo(() => (plot === null ? null : pngDataUrl(encodeRgbaPng(plot.columns, plot.rows, plot.pixels))), [plot]);
  if (plot === null || url === null) return <p className="text-sm text-ink-2">אין דגימות עם מיקום.</p>;
  const range = (from: number, to: number) => `${formatNumber(Math.round(from))} – ${formatNumber(Math.round(to))} px`;
  return (
    <figure className="max-w-xl space-y-2">
      <img
        src={url}
        alt={`פיזור של ${formatNumber(plot.plotted)} דגימות בפיקסלים של מצלמת הסצנה`}
        width={plot.columns}
        height={plot.rows}
        className="h-auto w-full rounded-md border border-line bg-surface [image-rendering:pixelated]"
      />
      <figcaption className="space-y-0.5 text-sm text-ink-2">
        <p>
          מצלמת הסצנה, לא הספר: ציר X משמאל לימין <LtrText>{range(plot.minX, plot.maxX)}</LtrText>, ציר Y מלמעלה למטה{' '}
          <LtrText>{range(plot.minY, plot.maxY)}</LtrText>. המצלמה זזה עם הראש, ולכן המקום בתרשים אינו מקום בעמוד.
        </p>
        <p>
          תא כהה יותר מכיל יותר דגימות (סולם לוגריתמי, עד {formatNumber(plot.maxPerCell)} בתא).
          {plot.withoutPosition > 0 ? ` ${formatNumber(plot.withoutPosition)} דגימות בלי מיקום אינן מוצגות.` : ''}
        </p>
      </figcaption>
    </figure>
  );
}
