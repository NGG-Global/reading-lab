import { Download, ShieldCheck, Upload } from 'lucide-react';
import { PageIntro } from '../components/PageIntro';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';

const PLANNED_IMPORTS = [
  'רשימת נבדקים מקובץ CSV',
  'נתוני שאלונים שמולאו',
  'מטא-נתונים של הקלטות מעקב עיניים',
];

const PLANNED_EXPORTS = [
  'טבלת נבדקים וסטטוס השתתפות',
  'סיכום מפגשים והקלטות',
  'דוח התקדמות של בקרת האיכות והמיפוי',
];

function PlannedList({ items }: { items: readonly string[] }) {
  return (
    <ul className="list-disc space-y-1 ps-5 text-sm text-slate-700 marker:text-navy-300">
      {items.map((item) => (
        <li key={item}>{item}</li>
      ))}
    </ul>
  );
}

export function ImportExportPage() {
  return (
    <div className="space-y-5 md:space-y-6">
      <PageIntro>
        ייבוא נתונים אל המערכת וייצוא שלהם לצורכי ניתוח ודיווח. היכולות המפורטות כאן מתוכננות
        לשלבי הפיתוח הבאים ואינן פעילות עדיין.
      </PageIntro>

      <div className="grid gap-5 md:grid-cols-2 md:gap-6">
        <Card
          headingId="import-heading"
          title="ייבוא נתונים"
          actions={<Badge>בתכנון</Badge>}
        >
          <PlannedList items={PLANNED_IMPORTS} />
          <Button
            className="mt-5"
            disabled
            icon={<Upload size={16} aria-hidden="true" />}
            aria-describedby="import-export-availability"
          >
            בחירת קובץ לייבוא
          </Button>
        </Card>

        <Card
          headingId="export-heading"
          title="ייצוא נתונים"
          actions={<Badge>בתכנון</Badge>}
        >
          <PlannedList items={PLANNED_EXPORTS} />
          <Button
            className="mt-5"
            disabled
            icon={<Download size={16} aria-hidden="true" />}
            aria-describedby="import-export-availability"
          >
            ייצוא לקובץ
          </Button>
        </Card>
      </div>

      <p id="import-export-availability" className="text-sm text-slate-600">
        הכפתורים אינם פעילים בשלב זה.
      </p>

      <div className="flex items-start gap-2.5 rounded-lg border border-teal-200 bg-teal-50 px-4 py-3 text-sm text-teal-950">
        <ShieldCheck size={18} className="mt-0.5 shrink-0 text-teal-700" aria-hidden="true" />
        <p>
          <strong className="font-semibold">עקרון פרטיות.</strong> קבצים שייבחרו לייבוא יעובדו
          בדפדפן בלבד ולא יועלו לשירות חיצוני כלשהו. חיבור לשרת מחקר מאובטח יתווסף רק לאחר
          שיוגדרו הרשאות ובקרות גישה.
        </p>
      </div>
    </div>
  );
}
