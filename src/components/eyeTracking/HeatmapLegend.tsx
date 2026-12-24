import { heatColor, HEATMAP_SIGMA_SHARE, type Heatmap, type HeatmapWeighting } from '../../services/heatmap';
import { formatNumber, formatPercent } from '../../utils/format';
import { LtrText } from '../ui/LtrText';

const STEPS = [0.03, 0.2, 0.4, 0.6, 0.8, 1];

/** מקרא מפת החום: הסולם, השקלול והגרעין. הצבע יחסי לשיא של המפה המוצגת בלבד. */
export function HeatmapLegend({ map, weighting }: { map: Heatmap; weighting: HeatmapWeighting }) {
  return (
    <div className="space-y-2 text-sm text-ink-2">
      <div className="flex items-center gap-2">
        <span>נמוך</span>
        <span aria-hidden="true" className="flex overflow-hidden rounded-sm border border-line">
          {STEPS.map((step) => {
            const [red, green, blue] = heatColor(step);
            return <span key={step} className="h-4 w-7" style={{ backgroundColor: `rgb(${String(red)} ${String(green)} ${String(blue)})` }} />;
          })}
        </span>
        <span>השיא במפה זו</span>
      </div>
      <p>
        {formatNumber(map.pointCount)} קיבועים של {map.participantCount === 1 ? 'נבדק/ת אחד/ת' : `${formatNumber(map.participantCount)} נבדקים`}.{' '}
        {weighting === 'total_duration' ? (
          <>
            סך המשך: <LtrText>{`${formatNumber(Math.round(map.total))} ms`}</LtrText>. מי שהביט/ה זמן רב יותר משפיע/ה יותר.
          </>
        ) : (
          'המשכים של כל נבדק/ת נורמלו לסכום 1, ומשקל כולם שווה.'
        )}
      </p>
      <p>
        גרעין גאוס בסטיית תקן של <LtrText>{`${formatNumber(Math.round(map.sigmaPx * 10) / 10)} px`}</LtrText> (
        {formatPercent(HEATMAP_SIGMA_SHARE * 100)} מהצלע הארוכה), חתוך ב-3 סטיות תקן. המפה מתארת את הנתונים שנבחרו ואינה ממצא סטטיסטי.
      </p>
    </div>
  );
}
