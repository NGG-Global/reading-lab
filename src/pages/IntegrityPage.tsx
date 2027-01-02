import { IntegrityWorkspace } from '../components/dataIntegrity/IntegrityWorkspace';
import { DataOriginNotice } from '../components/DataOriginNotice';
import { DataStatusGate } from '../components/DataStatusGate';
import { PageIntro } from '../components/PageIntro';

/** תקינות נתוני המחקר: כפילויות, ערכים לא תקינים, בעיות שיוך וסתירות לפני הייצוא. */
export function IntegrityPage() {
  return (
    <div className="space-y-5 md:space-y-6">
      <PageIntro>
        בדיקה שהכיסוי, המדידות המאושרות וקובצי הניתוח מתארים אותם נתונים. סתירה מהותית עוצרת את הקבצים שהיא נוגעת להם
        עד שחוקר/ת מכריע/ה בה. העמוד אינו משנה נתונים ואינו מחשב מבחנים סטטיסטיים.
      </PageIntro>
      <DataStatusGate emptyLead="תקינות הנתונים תוצג כאן לאחר טעינת נתונים.">
        {(dataset) => (
          <>
            <DataOriginNotice origin={dataset.origin} />
            <IntegrityWorkspace dataset={dataset} />
          </>
        )}
      </DataStatusGate>
    </div>
  );
}
