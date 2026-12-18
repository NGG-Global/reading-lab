import { Database, FlaskConical } from 'lucide-react';
import { useStudyData } from '../hooks/useStudyData';
import { Button } from './ui/Button';
import { EmptyState } from './ui/EmptyState';

interface NoDataStateProps {
  /** משפט המתאר מה יוצג בעמוד לאחר טעינת נתונים. */
  lead: string;
}

/** מצב ריק אחיד לעמודים המציגים נתונים, עם כפתור לטעינת נתוני ההדגמה. */
export function NoDataState({ lead }: NoDataStateProps) {
  const { loadDemoData, isBusy, actionError } = useStudyData();

  return (
    <EmptyState
      icon={Database}
      title="עדיין אין נתונים להצגה"
      description={
        <>
          {lead} בשלב זה אפשר לטעון נתוני הדגמה סינתטיים כדי להתנסות בממשק. הנתונים נשמרים
          בזיכרון הדפדפן בלבד ונמחקים עם רענון העמוד.
        </>
      }
      action={
        <div className="flex flex-col items-center gap-3">
          <Button
            variant="primary"
            icon={<FlaskConical size={18} aria-hidden="true" />}
            disabled={isBusy}
            onClick={() => {
              void loadDemoData();
            }}
          >
            טעינת נתוני הדגמה
          </Button>
          {actionError ? (
            <p role="alert" className="text-sm text-red-700">
              {actionError}
            </p>
          ) : null}
        </div>
      }
    />
  );
}
