import { AnalysisWorkspace } from '../components/analysis/AnalysisWorkspace';
import { DataOriginNotice } from '../components/DataOriginNotice';
import { DataStatusGate } from '../components/DataStatusGate';
import { PageIntro } from '../components/PageIntro';

/** הכנה לניתוח: ייבוא נתוני מבט מקבצים מקומיים או מהמאגר, בדיקתם וסקירת המקטעים. */
export function AnalysisPage() {
  return (
    <div className="space-y-5 md:space-y-6">
      <PageIntro>
        ייבוא קובצי מבט שיוצאו מ-Pupil Cloud ונשמרו במכשיר, ובדיקתם לקראת ניתוח ב-JASP. הקבצים נקראים
        ונבדקים בדפדפן. ייצוא מקורי מזוהה לפי הכותרות המתועדות של Pupil Labs, ותוויות ה-AOI
        ותמונת הייחוס משויכות במפורש; קבצים אחרים ממופים עמודה-עמודה. ההתאמה לייצוא של הפיילוט טרם נבדקה. כפילויות,
        הרצות חוזרות, מקטעים חופפים וקיבועים עם כמה תוויות מוכנסים להסגר ואינם נספרים. החלטות הסקירה והסכומים
        המאושרים נשמרים במחקר רק בריצת ניתוח שמורה; הקבצים עצמם נשמרים רק
        לפי בחירה, במאגר הפרטי של המחקר.
      </PageIntro>
      <DataStatusGate emptyLead="הכנת הנתונים לניתוח תוצג כאן לאחר טעינת נתונים.">
        {(dataset) => (
          <>
            <DataOriginNotice origin={dataset.origin} />
            <AnalysisWorkspace dataset={dataset} />
          </>
        )}
      </DataStatusGate>
    </div>
  );
}
