import { FileUp, ShieldCheck } from 'lucide-react';
import { FixationLoader } from '../components/brand/FixationLoader';
import { ExportCard } from '../components/importExport/ExportCard';
import { BackupCard } from '../components/importExport/BackupCard';
import { ImportWizard } from '../components/importExport/ImportWizard';
import { PageIntro } from '../components/PageIntro';
import { Card } from '../components/ui/Card';
import { useStudyData } from '../hooks/useStudyData';

export function ImportExportPage() {
  const { status, dataset } = useStudyData();

  return (
    <div className="space-y-5 md:space-y-6">
      <PageIntro>
        ייבוא רשימת נבדקים מקובץ CSV, ייצוא לקובצי CSV וגיבוי מלא של הנתונים. כל העיבוד מתבצע
        בזיכרון הדפדפן.
      </PageIntro>

      <div className="flex items-start gap-2.5 rounded-lg border border-teal-200 bg-accent-soft px-4 py-3 text-[0.8125rem] leading-relaxed text-teal-900">
        <ShieldCheck size={17} className="mt-0.5 shrink-0 text-accent" aria-hidden="true" />
        <p>
          <strong className="font-semibold">עיבוד מקומי בלבד.</strong> קבצים שנבחרים כאן נקראים
          בדפדפן ואינם נשלחים לשרת או לשירות חיצוני. בשלב זה המערכת מיועדת לנתונים סינתטיים בלבד,
          ואין לטעון אליה נתוני מחקר אמיתיים.
        </p>
      </div>

      {status === 'loading' ? (
        <FixationLoader className="py-16" />
      ) : (
        <>
          <Card
            headingId="import-heading"
            title="ייבוא מקובץ CSV"
            icon={<FileUp size={17} aria-hidden="true" />}
            description="ארבעה שלבים: בחירת קובץ, התאמת עמודות, בדיקת תקינות ואישור. דבר אינו נשמר לפני האישור."
          >
            <ImportWizard dataset={dataset} />
          </Card>

          <div className="grid gap-5 lg:grid-cols-2 lg:gap-6">
            <ExportCard dataset={dataset} />
            <BackupCard dataset={dataset} />
          </div>
        </>
      )}
    </div>
  );
}
