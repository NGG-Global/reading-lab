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
        בגרסאות. במחקר נשמרים מטא-נתונים וגיבוב התוכן של כל תמונה בלבד. התמונות עצמן נבחרות
        מהמכשיר (תיקייה או קובץ ZIP), נשארות בזיכרון הדפדפן ואינן מועלות; בכל ביקור חדש יש לבחור
        אותן שוב. תמונה שהשתנתה נשמרת כגרסה חדשה רק לאחר אישור, והמקטעים שסומנו אינם מועברים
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
