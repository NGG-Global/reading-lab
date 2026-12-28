import { CoverageWorkspace } from '../components/dataCoverage/CoverageWorkspace';
import { DataOriginNotice } from '../components/DataOriginNotice';
import { DataStatusGate } from '../components/DataStatusGate';
import { PageIntro } from '../components/PageIntro';

/** כיסוי נתוני המחקר: מה הוצג, מה מופה, מה אושר ומה חסר, לכל ילד/ה ולכל כפולה. */
export function CoveragePage() {
  return (
    <div className="space-y-5 md:space-y-6">
      <PageIntro>
        תמונת מצב של איסוף הנתונים והכנתם: אילו כפולות הוצגו, לאילו יש מיפוי, מה אושר ומה חסר לכל השערה. העמוד
        נגזר מהרשומות ומריצת הניתוח שנבחרה, ואינו מחשב מבחנים סטטיסטיים.
      </PageIntro>
      <DataStatusGate emptyLead="כיסוי הנתונים יוצג כאן לאחר טעינת נתונים.">
        {(dataset) => (
          <>
            <DataOriginNotice origin={dataset.origin} />
            <CoverageWorkspace dataset={dataset} />
          </>
        )}
      </DataStatusGate>
    </div>
  );
}
