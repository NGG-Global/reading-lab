import { DataOriginNotice } from '../components/DataOriginNotice';
import { DataStatusGate } from '../components/DataStatusGate';
import { PageIntro } from '../components/PageIntro';
import { StimulusLibrary } from '../components/stimuli/StimulusLibrary';

/** ספרי הניסוי: מהדורות, תמונות ייחוס וגרסאותיהן, לסימון ציר הכפולות בתור הסיווג. */
export function StimuliPage() {
  return (
    <div className="space-y-5 md:space-y-6">
      <PageIntro>
        ספריית הגירויים של המחקר: לכל ספר ושפת הדפסה – מהדורה, ולכל מקום ברצף – תמונת ייחוס
        בגרסאות. בוחרים את התמונות מהמכשיר (תיקייה, קובץ ZIP או תמונה בודדת), והן נבדקות
        בדפדפן. כשהשמירה מופעלת במחקר, התמונות נשמרות באישור במאגר הפרטי ונטענות אוטומטית
        בפתיחת הספר; אחרת נשמרים מטא-נתונים וגיבוב התוכן בלבד, ובכל ביקור יש לבחור אותן שוב.
        תמונה שהשתנתה נשמרת כגרסה חדשה רק לאחר אישור, והמקטעים שסומנו אינם מועברים
        אליה.
      </PageIntro>
      <DataStatusGate emptyLead="ספריית הגירויים תוצג כאן לאחר טעינת נתונים.">
        {(dataset) => (
          <>
            <DataOriginNotice origin={dataset.origin} />
            <StimulusLibrary dataset={dataset} />
          </>
        )}
      </DataStatusGate>
    </div>
  );
}
