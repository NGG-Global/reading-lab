import { DataOriginNotice } from '../components/DataOriginNotice';
import { DataStatusGate } from '../components/DataStatusGate';
import { PageIntro } from '../components/PageIntro';
import { StimulusLibrary } from '../components/stimuli/StimulusLibrary';

/** ספרי הניסוי: מהדורות, תמונות ייחוס וגרסאותיהן, לסימון ציר הכפולות בתור הסיווג. */
export function StimuliPage() {
  return (
    <div className="space-y-5 md:space-y-6">
      <PageIntro>
        ספריית הספרים של המחקר. מעלים כל ספר פעם אחת, והוא נשמר במאגר הפרטי ונפתח מכל מכשיר ולכל
        חבר/ת מחקר, בלי לבחור קבצים שוב. התמונות נשמרות בדיוק כפי שהן. הקבצים נבדקים בדפדפן, ודבר אינו
        מועלה לפני אישור. כשהשמירה בענן מופעלת במחקר התמונות נשמרות כעותקים; אחרת נשמרים מטא-נתונים
        וגיבוב התוכן בלבד. תמונה שהשתנתה נשמרת כגרסה חדשה רק לאחר אישור, ואזורי העניין והמקטעים
        נשארים על הגרסה שעליה סומנו.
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
