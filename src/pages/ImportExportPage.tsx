import { FileUp, Lock, ShieldCheck } from 'lucide-react';
import { FixationLoader } from '../components/brand/FixationLoader';
import { ExportCard } from '../components/importExport/ExportCard';
import { BackupCard } from '../components/importExport/BackupCard';
import { ImportWizard } from '../components/importExport/ImportWizard';
import { PageIntro } from '../components/PageIntro';
import { Card } from '../components/ui/Card';
import { useStudyData } from '../hooks/useStudyData';
import { useCapabilities, useWorkspace } from '../hooks/useWorkspace';

/**
 * במסד הנתונים הייצוא והגיבוי אינם זמינים בשלב זה: ייצוא של נתוני מחקר לקובץ מוציא
 * אותם מהמערכת, ונדרש לכך נוהל מאושר של צוות המחקר. ייבוא זמין לחוקרים ולמנהלי מחקר.
 */
function DatabaseExportUnavailableCard({ canImport }: { canImport: boolean }) {
  return (
    <Card
      headingId="import-export-unavailable-heading"
      title={canImport ? 'ייצוא וגיבוי אינם זמינים במסד הנתונים' : 'ייבוא וייצוא אינם זמינים'}
      icon={<Lock size={17} aria-hidden="true" />}
    >
      <div className="space-y-2 text-sm leading-relaxed text-ink-2">
        {canImport ? null : (
          <p>התפקיד שלך במחקר מאפשר צפייה בנתונים בלבד, ולכן ייבוא מקובץ אינו זמין.</p>
        )}
        <p>
          ייצוא לקובצי CSV וגיבוי מלא של נתוני מסד הנתונים אינם זמינים, כדי שנתוני מחקר לא יוצאו
          לקבצים לפני שנקבע לכך נוהל מאושר. הייצוא והגיבוי המקומיים זמינים במצב הדגמה, עם נתונים
          סינתטיים בלבד.
        </p>
      </div>
    </Card>
  );
}

export function ImportExportPage() {
  const { status, dataset } = useStudyData();
  const workspace = useWorkspace();
  const { canImport } = useCapabilities();

  if (workspace.kind === 'database') {
    return (
      <div className="space-y-5 md:space-y-6">
        <PageIntro>
          {canImport
            ? 'ייבוא רשימת נבדקים מקובץ CSV אל מסד הנתונים המשותף, לאחר תצוגה מקדימה ובדיקה.'
            : 'ייבוא, ייצוא וגיבוי של נתונים.'}
        </PageIntro>
        {canImport && status !== 'loading' && dataset ? (
          <>
            <div className="flex items-start gap-2.5 rounded-lg border border-warning-line bg-warning-soft px-4 py-3 text-[0.8125rem] leading-relaxed text-[#5c3a0a]">
              <ShieldCheck size={17} className="mt-0.5 shrink-0 text-warning" aria-hidden="true" />
              <p>
                <strong className="font-semibold">ייבוא למסד הנתונים המשותף.</strong> הקובץ נקרא
                בדפדפן; רק הרשומות שאושרו בשלב האחרון נשלחות למסד הנתונים. הייבוא יוצר רשומות
                חדשות בלבד, אינו משנה רשומות קיימות ואין לו ביטול. בשלב זה מותר לייבא נתונים
                סינתטיים בלבד.
              </p>
            </div>
            <Card
              headingId="import-heading"
              title="ייבוא מקובץ CSV"
              icon={<FileUp size={17} aria-hidden="true" />}
              description="ארבעה שלבים: בחירת קובץ, התאמת עמודות, בדיקת תקינות ואישור. דבר אינו נשמר לפני האישור."
            >
              <ImportWizard dataset={dataset} />
            </Card>
          </>
        ) : null}
        <DatabaseExportUnavailableCard canImport={canImport} />
      </div>
    );
  }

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
