import { RefreshCw, TriangleAlert } from 'lucide-react';
import type { ReactNode } from 'react';
import { useStudyData } from '../hooks/useStudyData';
import { useWorkspace } from '../hooks/useWorkspace';
import type { StudyDataset } from '../models';
import { FixationLoader } from './brand/FixationLoader';
import { NoDataState } from './NoDataState';
import { Button } from './ui/Button';

interface DataStatusGateProps {
  /** משפט המתאר מה יוצג בעמוד לאחר טעינת נתונים – מוצג במצב הריק. */
  emptyLead: string;
  children: (dataset: StudyDataset) => ReactNode;
}

/**
 * מטפל במצבי טעינה, שגיאה והיעדר נתונים, ומציג את התוכן רק כאשר יש נתונים.
 * תקלה בקריאה ממסד הנתונים אינה מובילה לעולם לנתוני הדגמה או לנתונים חלופיים.
 */
export function DataStatusGate({ emptyLead, children }: DataStatusGateProps) {
  const { status, dataset, retryLoad } = useStudyData();
  const workspace = useWorkspace();

  if (status === 'loading') {
    return <FixationLoader className="py-16" />;
  }

  if (status === 'error') {
    return (
      <div
        role="alert"
        className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 rounded-lg border border-danger-line bg-danger-soft px-4 py-3 text-sm text-danger-ink"
      >
        <p className="flex min-w-0 flex-1 basis-72 items-start gap-2.5">
          <TriangleAlert size={18} className="mt-0.5 shrink-0" aria-hidden="true" />
          <span>
            {workspace.kind === 'database'
              ? 'לא ניתן היה לטעון את נתוני המחקר ממסד הנתונים. לא מוצגים נתונים חלופיים. יש לבדוק את החיבור לרשת ולנסות שוב.'
              : 'לא ניתן היה לקרוא את הנתונים. רענון העמוד עשוי לפתור את הבעיה.'}
          </span>
        </p>
        {workspace.kind === 'database' ? (
          <Button size="sm" icon={<RefreshCw size={15} aria-hidden="true" />} onClick={retryLoad}>
            ניסיון חוזר
          </Button>
        ) : null}
      </div>
    );
  }

  if (!dataset) {
    return <NoDataState lead={emptyLead} />;
  }

  return <>{children(dataset)}</>;
}
