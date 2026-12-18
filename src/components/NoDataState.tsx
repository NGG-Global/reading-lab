import { FlaskConical } from 'lucide-react';
import { useStudyData } from '../hooks/useStudyData';
import { useWorkspace } from '../hooks/useWorkspace';
import { Button } from './ui/Button';
import { EmptyState } from './ui/EmptyState';

interface NoDataStateProps {
  /** משפט המתאר מה יוצג בעמוד לאחר טעינת נתונים. */
  lead: string;
}

/**
 * מצב ריק אחיד לעמודים המציגים נתונים. במצב הדגמה – עם כפתור לטעינת נתוני ההדגמה;
 * במסד הנתונים לא מוצעים לעולם נתוני הדגמה.
 */
export function NoDataState({ lead }: NoDataStateProps) {
  const { loadDemoData, isBusy, actionError } = useStudyData();
  const workspace = useWorkspace();

  if (workspace.kind === 'database') {
    return (
      <EmptyState
        title="אין נתונים להצגה"
        description={<>{lead} במחקר זה עדיין אין רשומות שההרשאה מאפשרת להציג.</>}
      />
    );
  }

  return (
    <EmptyState
      title="עדיין אין נתונים להצגה"
      description={
        <>
          {lead} בשלב זה אפשר לטעון נתוני הדגמה סינתטיים כדי להתנסות בממשק. הנתונים נשמרים בזיכרון
          הדפדפן בלבד ונמחקים עם רענון העמוד.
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
            <p role="alert" className="text-sm text-danger-ink">
              {actionError}
            </p>
          ) : null}
        </div>
      }
    />
  );
}
