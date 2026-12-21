import { Download } from 'lucide-react';
import type { StudyDataset } from '../../models';
import { buildCsvExport, CSV_EXPORT_KINDS, type CsvExportKind } from '../../services/exportCsv';
import { toIsoDate } from '../../utils/dates';
import { downloadFile } from '../../utils/download';
import { Button } from '../ui/Button';
import { Card } from '../ui/Card';

const EXPORTS: Record<CsvExportKind, { title: string; description: string }> = {
  participants: {
    title: 'סיכום נבדקים',
    description: 'שורה לכל ילד/ה: קוד, מין, פרישה מהמחקר, הניסוי ומצב השאלון.',
  },
  sessions: {
    title: 'ניסויים',
    description: 'שורה לכל רשומת ניסוי, עם תאריך ההקלטה ושלושת התנאים שלה.',
  },
  recordings: {
    title: 'הקלטות',
    description: 'שורה לכל הפניה להקלטה, עם ארבעת הסטטוסים שלה.',
  },
  questionnaires: {
    title: 'שאלוני CDI-III',
    description: 'שורה לכל שאלון, עם הציונים הגולמיים כפי שהוזנו.',
  },
};

interface ExportCardProps {
  dataset: StudyDataset | null;
}

/** ייצוא לקובצי CSV. הקבצים נוצרים בדפדפן ומורדים למכשיר; דבר אינו נשלח לשרת. */
export function ExportCard({ dataset }: ExportCardProps) {
  return (
    <Card
      headingId="export-heading"
      title="ייצוא לקובצי CSV"
      description="קבצים בקידוד UTF-8 שנפתחים ב-Excel עם עברית תקינה. ערכים חסרים נשארים תאים ריקים."
    >
      <ul className="divide-y divide-line">
        {CSV_EXPORT_KINDS.map((kind) => (
          <li
            key={kind}
            className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3 first:pt-0 last:pb-0"
          >
            <div className="min-w-0 flex-1 basis-56">
              <p className="text-sm font-medium text-ink">{EXPORTS[kind].title}</p>
              <p className="text-sm text-ink-2">{EXPORTS[kind].description}</p>
            </div>
            <Button
              disabled={!dataset}
              icon={<Download size={16} aria-hidden="true" />}
              aria-label={`הורדת הקובץ ${EXPORTS[kind].title}`}
              onClick={() => {
                if (dataset) downloadFile(buildCsvExport(kind, dataset, toIsoDate(new Date())));
              }}
            >
              הורדה
            </Button>
          </li>
        ))}
      </ul>
      <p className="mt-4 text-sm text-ink-2">
        {dataset
          ? 'הקבצים כוללים גם רשומות שהועברו לארכיון. קוד נבדק עם אפסים מובילים נשמר בקובץ במלואו, אך Excel עשוי להציג אותו כמספר; כדי לשמור על האפסים יש לייבא את העמודה כטקסט. תא שמתחיל בסימן של נוסחה נכתב עם גרש מקדים.'
          : 'אין נתונים לייצוא. אפשר לטעון נתוני הדגמה בלוח הבקרה או לייבא קובץ.'}
      </p>
    </Card>
  );
}
