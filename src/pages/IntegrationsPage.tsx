import { PupilCloudCard } from '../components/integrations/PupilCloudCard';
import { DataDiagnosticsCard } from '../components/integrations/DataDiagnosticsCard';
import { PageIntro } from '../components/PageIntro';

/** חיבורי מערכת: מצב השילוב עם שירותים חיצוניים. כרגע – Pupil Labs בלבד. */
export function IntegrationsPage() {
  return (
    <div className="space-y-5 md:space-y-6">
      <PageIntro>
        מצב החיבורים למערכות חיצוניות. החיבורים פועלים דרך שירותים מאובטחים בצד השרת בלבד;
        אסימוני גישה אינם מוזנים בממשק ואינם נשמרים בדפדפן.
      </PageIntro>
      <PupilCloudCard />
      <DataDiagnosticsCard />
    </div>
  );
}
