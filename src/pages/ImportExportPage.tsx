import { CircleDashed, Download, FileDown, FileUp, ShieldCheck, Upload } from 'lucide-react';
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
    <ul className="space-y-2 text-sm text-ink-2">
      {items.map((item) => (
        <li key={item} className="flex items-start gap-2.5">
          <CircleDashed size={15} className="mt-0.5 shrink-0 text-ink-3" aria-hidden="true" />
          {item}
        </li>
      ))}
    </ul>
  );
}

export function ImportExportPage() {
  return (
    <div className="space-y-5 md:space-y-6">
      <PageIntro>
        ייבוא נתונים אל המערכת וייצוא שלהם לצורכי ניתוח ודיווח. היכולות המפורטות כאן מתוכננות לשלבי
        הפיתוח הבאים ואינן פעילות עדיין.
      </PageIntro>

      <div className="grid gap-5 md:grid-cols-2 md:gap-6">
        <Card
          headingId="import-heading"
          title="ייבוא נתונים"
          icon={<FileUp size={17} aria-hidden="true" />}
          actions={<Badge tone="pending">בתכנון</Badge>}
        >
          <PlannedList items={PLANNED_IMPORTS} />
          <Button
            className="mt-6"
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
          icon={<FileDown size={17} aria-hidden="true" />}
          actions={<Badge tone="pending">בתכנון</Badge>}
        >
          <PlannedList items={PLANNED_EXPORTS} />
          <Button
            className="mt-6"
            disabled
            icon={<Download size={16} aria-hidden="true" />}
            aria-describedby="import-export-availability"
          >
            ייצוא לקובץ
          </Button>
        </Card>
      </div>

      <p id="import-export-availability" className="text-[0.8125rem] text-ink-3">
        הכפתורים אינם פעילים בשלב זה.
      </p>

      <div className="flex items-start gap-2.5 rounded-lg border border-teal-200 bg-accent-soft px-4 py-3 text-[0.8125rem] leading-relaxed text-teal-900">
        <ShieldCheck size={17} className="mt-0.5 shrink-0 text-accent" aria-hidden="true" />
        <p>
          <strong className="font-semibold">עקרון פרטיות.</strong> קבצים שייבחרו לייבוא יעובדו
          בדפדפן בלבד ולא יועלו לשירות חיצוני כלשהו. חיבור לשרת מחקר מאובטח יתווסף רק לאחר שיוגדרו
          הרשאות ובקרות גישה.
        </p>
      </div>
    </div>
  );
}
