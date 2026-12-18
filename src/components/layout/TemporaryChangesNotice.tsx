import { TriangleAlert } from 'lucide-react';
import { useStudyData } from '../../hooks/useStudyData';
import { formatNumber } from '../../utils/format';

/**
 * הודעה קבועה המוצגת כל עוד בוצעו שינויים מקומיים: הנתונים מוחזקים בזיכרון בלבד,
 * ולכן השינויים יאבדו עם רענון העמוד או סגירתו.
 */
export function TemporaryChangesNotice() {
  const { localChangeCount } = useStudyData();
  if (localChangeCount === 0) return null;

  return (
    <div
      role="status"
      className="flex items-start gap-2.5 border-b border-amber-300 bg-amber-50 px-4 py-2.5 text-sm text-amber-950 md:px-6 lg:px-8"
    >
      <TriangleAlert size={18} className="mt-0.5 shrink-0 text-amber-700" aria-hidden="true" />
      <p>
        <strong className="font-semibold">שינויים זמניים.</strong>{' '}
        {localChangeCount === 1
          ? 'בוצע שינוי אחד שאינו נשמר.'
          : `בוצעו ${formatNumber(localChangeCount)} שינויים שאינם נשמרים.`}{' '}
        הנתונים מוחזקים בזיכרון הדפדפן בלבד, והשינויים יאבדו עם רענון העמוד או סגירתו.
      </p>
    </div>
  );
}
