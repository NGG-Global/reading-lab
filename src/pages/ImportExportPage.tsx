import { ShieldCheck } from 'lucide-react';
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

      <div className="flex items-start gap-2.5 rounded-lg border border-teal-200 bg-teal-50 px-4 py-3 text-sm text-teal-950">
        <ShieldCheck size={18} className="mt-0.5 shrink-0 text-teal-700" aria-hidden="true" />
        <p>
          <strong className="font-semibold">עיבוד מקומי בלבד.</strong> קבצים שנבחרים כאן נקראים
          בדפדפן ואינם נשלחים לשרת או לשירות חיצוני. בשלב זה המערכת מיועדת לנתונים סינתטיים בלבד,
          ואין לטעון אליה נתוני מחקר אמיתיים.
        </p>
      </div>

      {status === 'loading' ? (
        <p role="status" className="py-12 text-center text-sm text-slate-600">
          טוען נתונים…
        </p>
      ) : (
        <>
          <Card
            headingId="import-heading"
            title="ייבוא מקובץ CSV"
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
