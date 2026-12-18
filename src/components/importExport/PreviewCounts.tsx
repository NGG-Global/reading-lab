import type { ImportPreviewCounts } from '../../services/importPlan';
import { formatNumber } from '../../utils/format';

interface PreviewCountsProps {
  counts: ImportPreviewCounts;
}

/** סיכום התצוגה המקדימה של הייבוא. */
export function PreviewCounts({ counts }: PreviewCountsProps) {
  const items: { label: string; value: number; hint: string }[] = [
    { label: 'רשומות תקינות', value: counts.valid, hint: 'שורות עם מספר נבדק תקין' },
    { label: 'נבדקים חדשים', value: counts.newParticipants, hint: 'אינם קיימים במערכת' },
    {
      label: 'נבדקים קיימים',
      value: counts.existingParticipants,
      hint: 'הרשומות הקיימות אינן משתנות',
    },
    { label: 'רשומות כפולות', value: counts.duplicates, hint: 'אותו מספר נבדק חוזר בקובץ' },
    { label: 'חסר שדה חובה', value: counts.missingRequired, hint: 'ללא מספר נבדק תקין' },
    {
      label: 'דורשות בדיקה',
      value: counts.requiringReview,
      hint: 'ערך שלא זוהה או שאינו חד-משמעי',
    },
  ];

  return (
    <dl className="grid grid-cols-2 gap-3 md:grid-cols-3">
      {items.map((item) => (
        <div key={item.label} className="rounded-lg border border-line bg-white px-4 py-3">
          <dt className="text-sm font-medium text-navy-900">{item.label}</dt>
          <dd className="mt-1 text-2xl font-semibold text-navy-900 tabular-nums">
            {formatNumber(item.value)}
          </dd>
          <dd className="mt-0.5 text-xs text-slate-600">{item.hint}</dd>
        </div>
      ))}
    </dl>
  );
}
