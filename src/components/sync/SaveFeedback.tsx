import { RefreshCw, TriangleAlert } from 'lucide-react';
import type { WriteFailureReason } from '../../models';
import { SAVE_FAILURE_MESSAGES } from '../../utils/labels';
import { Button } from '../ui/Button';

interface SaveFeedbackProps {
  failure: WriteFailureReason | null;
  /** הרשומה השתנתה במקור בזמן שבטופס יש שינויים שלא נשמרו. */
  isOutdated?: boolean;
  /** טעינת הגרסה העדכנית (מבטלת את השינויים בטופס). */
  onReloadLatest?: () => void;
}

export const OUTDATED_MESSAGE =
  'חוקר/ת אחר/ת עדכן/ה רשומה זו לאחר שהתחלת לערוך. השינויים שלך עדיין מוצגים בטופס ולא נשמרו. כדי שלא לדרוס את העדכון, אי אפשר לשמור אותם כך: יש לטעון את הגרסה העדכנית ולהזין את השינויים מחדש.';

/**
 * משוב על שמירה שנכשלה או על התנגשות עריכה. ההודעה מוכרזת לקוראי מסך, אינה מצטטת
 * ערכים או הודעות שרת, ומבהירה שהשינויים לא נשמרו.
 */
export function SaveFeedback({ failure, isOutdated = false, onReloadLatest }: SaveFeedbackProps) {
  const isConflict = isOutdated || failure === 'conflict';
  if (!isConflict && failure === null) return null;
  const message = isConflict
    ? failure === 'conflict'
      ? SAVE_FAILURE_MESSAGES.conflict
      : OUTDATED_MESSAGE
    : SAVE_FAILURE_MESSAGES[failure ?? 'failed'];

  return (
    <div
      role="alert"
      className="flex flex-col gap-3 rounded-md border border-danger-line bg-danger-soft px-3 py-2 text-sm text-danger-ink"
    >
      <p className="flex items-start gap-2 leading-relaxed">
        <TriangleAlert size={16} aria-hidden="true" className="mt-0.5 shrink-0" />
        <span>{message}</span>
      </p>
      {isConflict && onReloadLatest ? (
        <div>
          <Button icon={<RefreshCw size={16} aria-hidden="true" />} onClick={onReloadLatest}>
            טעינת הגרסה העדכנית
          </Button>
        </div>
      ) : null}
    </div>
  );
}
