import { DataOriginNotice } from '../components/DataOriginNotice';
import { DataStatusGate } from '../components/DataStatusGate';
import { PageIntro } from '../components/PageIntro';
import { RecordingsWorkspace } from '../components/recordings/RecordingsWorkspace';

export function RecordingsPage() {
  return (
    <div className="space-y-5 md:space-y-6">
      <PageIntro>
        ניהול הקלטות מעקב העיניים: זמינות הקבצים, בקרת איכות, מיפוי וסימון אזורי עניין. מוצגים
        הפניות ומטא־נתונים בלבד – ללא קובצי וידאו וללא מדדי מבט.
      </PageIntro>
      <DataStatusGate emptyLead="רשימת ההקלטות תוצג כאן לאחר טעינת נתונים.">
        {(dataset) => (
          <>
            <DataOriginNotice origin={dataset.origin} />
            <RecordingsWorkspace dataset={dataset} />
          </>
        )}
      </DataStatusGate>
    </div>
  );
}
