import { DataOriginNotice } from '../components/DataOriginNotice';
import { DataStatusGate } from '../components/DataStatusGate';
import { EnrichmentsWorkspace } from '../components/enrichments/EnrichmentsWorkspace';
import { PageIntro } from '../components/PageIntro';

/** ניהול העשרות: איסוף מרוכז מ-Pupil Cloud, שיוך לכפולות והחלטות פתוחות. */
export function EnrichmentsPage() {
  return (
    <div className="space-y-5 md:space-y-6">
      <PageIntro>
        העשרות מיפוי שנוצרו ב-Pupil Cloud נאספות לכאן יחד, נבדקות מול ההקלטות והספרים של המחקר ונשמרות. דבר אינו נוצר,
        משתנה או נמחק ב-Pupil Cloud, והאיסוף אינו מאשר מדידות.
      </PageIntro>
      <DataStatusGate emptyLead="ההעשרות יוצגו כאן לאחר טעינת נתונים.">
        {(dataset) => (
          <>
            <DataOriginNotice origin={dataset.origin} />
            <EnrichmentsWorkspace dataset={dataset} />
          </>
        )}
      </DataStatusGate>
    </div>
  );
}
