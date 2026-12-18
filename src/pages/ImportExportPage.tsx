import { FileUp, Lock, ShieldCheck } from 'lucide-react';
import { FixationLoader } from '../components/brand/FixationLoader';
import { ExportCard } from '../components/importExport/ExportCard';
import { BackupCard } from '../components/importExport/BackupCard';
import { ImportWizard } from '../components/importExport/ImportWizard';
import { PageIntro } from '../components/PageIntro';
import { Card } from '../components/ui/Card';
import { useStudyData } from '../hooks/useStudyData';
import { useWorkspace } from '../hooks/useWorkspace';

/**
 * במסד הנתונים הייבוא, הייצוא והגיבוי אינם זמינים בגרסה זו: ייבוא דורש כתיבה למסד,
 * וייצוא של נתוני מחקר לקובץ מוציא אותם מהמערכת – שתי פעולות שטעונות החלטה של צוות המחקר.
 */
function DatabaseUnavailableCard() {
  return (
    <Card
      headingId="import-export-unavailable-heading"
      title="ייבוא וייצוא אינם זמינים במסד הנתונים"
      icon={<Lock size={17} aria-hidden="true" />}
    >
      <div className="space-y-2 text-sm leading-relaxed text-ink-2">
        <p>
          בגרסה זו נתוני המחקר ממסד הנתונים מוצגים לקריאה בלבד. ייבוא מקובץ, ייצוא לקובצי CSV
          וגיבוי מלא אינם זמינים, כדי שנתוני מחקר לא ייכתבו למסד ולא יוצאו ממנו לקבצים לפני
          שנקבע לכך נוהל מאושר.
        </p>
        <p>הייבוא, הייצוא והגיבוי המקומיים זמינים במצב הדגמה, עם נתונים סינתטיים בלבד.</p>
      </div>
    </Card>
  );
}

export function ImportExportPage() {
  const { status, dataset } = useStudyData();
  const workspace = useWorkspace();

  if (workspace.kind === 'database') {
    return (
      <div className="space-y-5 md:space-y-6">
        <PageIntro>ייבוא, ייצוא וגיבוי של נתונים.</PageIntro>
        <DatabaseUnavailableCard />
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
