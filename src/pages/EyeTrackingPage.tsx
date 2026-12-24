import { DataOriginNotice } from '../components/DataOriginNotice';
import { DataStatusGate } from '../components/DataStatusGate';
import { EyeTrackingWorkspace } from '../components/eyeTracking/EyeTrackingWorkspace';
import { PageIntro } from '../components/PageIntro';

/** נתוני מבט: כל קיבוע בנפרד – טבלה, סינון, תצוגה על תמונת הספר, איכות וייצוא. */
export function EyeTrackingPage() {
  return (
    <div className="space-y-5 md:space-y-6">
      <PageIntro>
        כל קיבוע שנרשם בקבצים הפתוחים, עם ההקלטה, הכפולה, הסיווג והסיבה שבגללה הוא נכלל או אינו נכלל
        בקשב לטקסט. הסיווג, האישורים והסכומים נקבעים בעמוד ההכנה לניתוח ואינם משתנים כאן. העמוד אינו
        מחשב מבחנים סטטיסטיים.
      </PageIntro>
      <DataStatusGate emptyLead="נתוני המבט יוצגו כאן לאחר טעינת נתונים.">
        {(dataset) => (
          <>
            <DataOriginNotice origin={dataset.origin} />
            <EyeTrackingWorkspace dataset={dataset} />
          </>
        )}
      </DataStatusGate>
    </div>
  );
}
