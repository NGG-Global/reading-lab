import { useId, useMemo, useState } from 'react';
import { createAoiClassifier, parseExactDecimal, type AoiGeometryInput } from '../../services/aoiGeometry';
import { AOI_CATEGORY_LABELS, AOI_POINT_OUTCOME_LABELS } from '../../utils/labels';
import { LtrText } from '../ui/LtrText';

/**
 * בדיקת נקודה מול הגיאומטריה המוצגת, בקואורדינטות התמונה המקורית ובדיוק מלא (המספר
 * נקרא כשבר, ללא עיגול). ממחישה את כללי הגבול: נקודה על הגבול השמאלי או העליון של
 * מלבן שייכת לו, ועל הגבול הימני או התחתון – לא.
 */
export function AoiPointProbe({ geometry }: { geometry: AoiGeometryInput }) {
  const xId = useId();
  const yId = useId();
  const [x, setX] = useState('');
  const [y, setY] = useState('');
  const classifier = useMemo(() => createAoiClassifier(geometry), [geometry]);
  const exactX = parseExactDecimal(x.trim());
  const exactY = parseExactDecimal(y.trim());
  const outcome = exactX && exactY ? classifier.classify(exactX, exactY) : null;

  const field = (id: string, label: string, value: string, onChange: (next: string) => void) => (
    <div className="min-w-0 flex-1">
      <label htmlFor={id} className="block text-xs font-medium text-ink-2">
        {label}
      </label>
      <input
        id={id}
        dir="ltr"
        inputMode="decimal"
        autoComplete="off"
        value={value}
        onChange={(event) => {
          onChange(event.target.value);
        }}
        className="mt-1 block min-h-10 w-full rounded-md border border-line-strong bg-surface px-2 font-mono text-sm text-ink"
      />
    </div>
  );

  return (
    <div className="space-y-2">
      <div className="flex gap-2">
        {field(xId, 'x (פיקסלים)', x, setX)}
        {field(yId, 'y (פיקסלים)', y, setY)}
      </div>
      <p role="status" className="min-h-5 text-sm text-ink">
        {x.trim() === '' || y.trim() === '' ? (
          <span className="text-ink-3">מזינים נקודה, למשל 12.5 ו-7.</span>
        ) : outcome === null ? (
          <span className="text-danger-ink">יש להזין מספרים.</span>
        ) : outcome.kind === 'category' ? (
          <>
            {`${AOI_POINT_OUTCOME_LABELS.category}: ${AOI_CATEGORY_LABELS[outcome.category]} `}
            <LtrText mono>{`(${outcome.regionIds.join(', ')})`}</LtrText>
          </>
        ) : outcome.kind === 'ignored' || outcome.kind === 'unresolved' ? (
          <>
            {`${AOI_POINT_OUTCOME_LABELS[outcome.kind]} `}
            <LtrText mono>{`(${outcome.regionIds.join(', ')})`}</LtrText>
          </>
        ) : (
          AOI_POINT_OUTCOME_LABELS[outcome.kind]
        )}
      </p>
      <p className="text-xs leading-relaxed text-ink-3">
        כלל הגבול: נקודה על גבול של אזור שייכת לו אם הנקודה הסמוכה לה מימין (ומעט מתחתיה)
        נמצאת בתוכו. למלבן: הצלע השמאלית והעליונה כלולות, הימנית והתחתונה לא. התמונה עצמה היא
        הטווח שמ-0 ועד לפני הרוחב והגובה.
      </p>
    </div>
  );
}
