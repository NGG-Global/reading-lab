import { DataOriginNotice } from '../components/DataOriginNotice';
import { DataStatusGate } from '../components/DataStatusGate';
import { PageIntro } from '../components/PageIntro';
import { ParticipantsWorkspace } from '../components/participants/ParticipantsWorkspace';

export function ParticipantsPage() {
  return (
    <div className="space-y-5 md:space-y-6">
      <PageIntro>
        ניהול הילדים הרשומים במחקר: מפגשים, תנאי הניסוי, הקלטות ושאלונים. הנבדקים מזוהים באמצעות קוד
        נבדק בלבד, ללא שמות וללא פרטים מזהים.
      </PageIntro>
      <DataStatusGate emptyLead="רשימת הנבדקים תוצג כאן לאחר טעינת נתונים.">
        {(dataset) => (
          <>
            <DataOriginNotice origin={dataset.origin} />
            <ParticipantsWorkspace dataset={dataset} />
          </>
        )}
      </DataStatusGate>
    </div>
  );
}
