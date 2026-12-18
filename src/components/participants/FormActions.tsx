import { useCanEdit } from '../../hooks/useWorkspace';
import type { WriteFailureReason } from '../../models';
import { SaveFeedback } from '../sync/SaveFeedback';
import { Button } from '../ui/Button';

interface FormActionsProps {
  isDirty: boolean;
  isBusy: boolean;
  hasErrors: boolean;
  failure: WriteFailureReason | null;
  /** הרשומה השתנתה במקור בזמן העריכה. השמירה חסומה עד לטעינת הגרסה העדכנית. */
  isOutdated?: boolean;
  onReloadLatest?: () => void;
  saveLabel?: string;
  onCancel: () => void;
}

/** שמירה וביטול מפורשים. דבר אינו נשמר עד ללחיצה על "שמירה". */
export function FormActions({
  isDirty,
  isBusy,
  hasErrors,
  failure,
  isOutdated = false,
  onReloadLatest,
  saveLabel = 'שמירה',
  onCancel,
}: FormActionsProps) {
  const canEdit = useCanEdit();
  // לקריאה בלבד: אין שמירה ואין ביטול. ההסבר מוצג פעם אחת בחלונית הנבדק.
  if (!canEdit) return null;
  return (
    <div className="space-y-3 border-t border-line pt-4">
      {hasErrors ? (
        <p
          role="alert"
          className="rounded-md border border-danger-line bg-danger-soft px-3 py-2 text-sm text-danger-ink"
        >
          לא ניתן לשמור: יש לתקן את השדות המסומנים.
        </p>
      ) : null}
      <SaveFeedback
        failure={failure}
        isOutdated={isOutdated}
        {...(onReloadLatest ? { onReloadLatest } : {})}
      />
      <div className="flex flex-wrap items-center gap-3">
        <Button
          variant="primary"
          type="submit"
          disabled={!isDirty || isBusy || isOutdated}
          aria-busy={isBusy}
        >
          {saveLabel}
        </Button>
        <Button onClick={onCancel} disabled={!isDirty || isBusy}>
          ביטול השינויים
        </Button>
        <p className="text-sm text-ink-2" role="status">
          {isBusy ? 'השמירה מתבצעת…' : isDirty ? 'יש שינויים שלא נשמרו.' : 'אין שינויים שלא נשמרו.'}
        </p>
      </div>
    </div>
  );
}
