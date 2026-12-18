import { ShieldCheck, TriangleAlert } from 'lucide-react';
import { Link } from 'react-router';
import { useStudyData } from '../../hooks/useStudyData';
import { formatNumber } from '../../utils/format';

const BAR_CLASS = 'flex items-start gap-2.5 border-b px-4 py-2.5 text-sm md:px-6 lg:px-8';

/**
 * הודעה קבועה על מצב הנתונים שבזיכרון.
 * כל עוד יש שינויים שלא נכללו בקובץ גיבוי – אזהרה שהם יאבדו עם רענון העמוד.
 * לאחר הורדת גיבוי – אישור שהגיבוי עדכני, והבהרה שהנתונים עדיין זמניים.
 */
export function TemporaryChangesNotice() {
  const { localChangeCount, hasUnexportedChanges } = useStudyData();

  if (hasUnexportedChanges) {
    return (
      <div role="status" className={`${BAR_CLASS} border-amber-300 bg-amber-50 text-amber-950`}>
        <TriangleAlert size={18} className="mt-0.5 shrink-0 text-amber-700" aria-hidden="true" />
        <div className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-x-4">
          <p className="min-w-0 flex-1 basis-72">
            <strong className="font-semibold">שינויים זמניים.</strong>{' '}
            {localChangeCount === 0
              ? 'הנתונים שבזיכרון שונים מקובץ הגיבוי האחרון.'
              : localChangeCount === 1
                ? 'בוצע שינוי אחד שאינו נשמר.'
                : `בוצעו ${formatNumber(localChangeCount)} שינויים שאינם נשמרים.`}{' '}
            הנתונים מוחזקים בזיכרון הדפדפן בלבד, והשינויים יאבדו עם רענון העמוד או סגירתו. כדי לשמור
            אותם יש להוריד גיבוי מלא בעמוד ייבוא וייצוא.
          </p>
          <Link
            to="/import-export"
            className="inline-flex min-h-10 shrink-0 items-center font-medium underline underline-offset-2"
          >
            מעבר לגיבוי
          </Link>
        </div>
      </div>
    );
  }

  if (localChangeCount === 0) return null;

  return (
    <div role="status" className={`${BAR_CLASS} border-line bg-white text-slate-700`}>
      <ShieldCheck size={18} className="mt-0.5 shrink-0 text-teal-700" aria-hidden="true" />
      <p>
        <strong className="font-semibold text-navy-900">הגיבוי עדכני.</strong> כל השינויים כלולים
        בקובץ הגיבוי שהורד. הנתונים עדיין מוחזקים בזיכרון הדפדפן בלבד, ויימחקו ממנו עם רענון העמוד
        או סגירתו.
      </p>
    </div>
  );
}
