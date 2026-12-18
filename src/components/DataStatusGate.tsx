import { TriangleAlert } from 'lucide-react';
import type { ReactNode } from 'react';
import { useStudyData } from '../hooks/useStudyData';
import type { StudyDataset } from '../models';
import { NoDataState } from './NoDataState';

interface DataStatusGateProps {
  /** משפט המתאר מה יוצג בעמוד לאחר טעינת נתונים – מוצג במצב הריק. */
  emptyLead: string;
  children: (dataset: StudyDataset) => ReactNode;
}

/** מטפל במצבי טעינה, שגיאה והיעדר נתונים, ומציג את התוכן רק כאשר יש נתונים. */
export function DataStatusGate({ emptyLead, children }: DataStatusGateProps) {
  const { status, dataset } = useStudyData();

  if (status === 'loading') {
    return (
      <p role="status" className="py-12 text-center text-sm text-slate-600">
        טוען נתונים…
      </p>
    );
  }

  if (status === 'error') {
    return (
      <div
        role="alert"
        className="flex items-start gap-2.5 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900"
      >
        <TriangleAlert size={18} className="mt-0.5 shrink-0" aria-hidden="true" />
        <span>לא ניתן היה לקרוא את הנתונים. רענון העמוד עשוי לפתור את הבעיה.</span>
      </div>
    );
  }

  if (!dataset) {
    return <NoDataState lead={emptyLead} />;
  }

  return <>{children(dataset)}</>;
}
