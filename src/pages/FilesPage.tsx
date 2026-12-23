import { DataOriginNotice } from '../components/DataOriginNotice';
import { DataStatusGate } from '../components/DataStatusGate';
import { FileCenter } from '../components/files/FileCenter';
import { PageIntro } from '../components/PageIntro';

/** מרכז הקבצים: כל העותקים של חומרי המחקר שבמאגר הפרטי של המחקר, מצבם ושיוכם. */
export function FilesPage() {
  return (
    <div className="space-y-5 md:space-y-6">
      <PageIntro>
        העותקים של חומרי המחקר השמורים במאגר הפרטי של המחקר: תמונות הספרים, ייצוא ההעשרות
        ונתוני המעקב הגולמיים. המקור נשאר ב-Pupil Cloud ואינו משתנה. שמות הקבצים המקוריים
        אינם נשמרים; הקובץ מזוהה לפי סוגו, ההקלטות שבו וגיבוב התוכן.
      </PageIntro>
      <DataStatusGate emptyLead="הקבצים יוצגו כאן לאחר טעינת נתונים.">
        {(dataset) => (
          <>
            <DataOriginNotice origin={dataset.origin} />
            <FileCenter dataset={dataset} />
          </>
        )}
      </DataStatusGate>
    </div>
  );
}
