import { HardDrive } from 'lucide-react';
import type { ReactNode } from 'react';

interface LocalDataNoticeProps {
  actions?: ReactNode;
}

/**
 * הודעה לנתונים שמקורם בקובץ שיובא או בגיבוי ששוחזר: הם מעובדים בדפדפן בלבד,
 * ובשלב זה מותר להשתמש בנתונים סינתטיים בלבד.
 */
export function LocalDataNotice({ actions }: LocalDataNoticeProps) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3">
      <p className="flex min-w-0 flex-1 basis-64 items-start gap-2.5 text-sm text-amber-950">
        <HardDrive size={18} className="mt-0.5 shrink-0 text-amber-700" aria-hidden="true" />
        <span>
          <strong className="font-semibold">נתונים מקובץ מקומי.</strong> הרשומות נקראו מקובץ
          ומוחזקות בזיכרון הדפדפן בלבד; דבר אינו נשלח לשרת. בשלב זה המערכת מיועדת לנתונים סינתטיים
          בלבד, ואין לטעון אליה נתוני מחקר אמיתיים.
        </span>
      </p>
      {actions}
    </div>
  );
}
