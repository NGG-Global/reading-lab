import { Button } from '../ui/Button';

interface FormActionsProps {
  isDirty: boolean;
  isBusy: boolean;
  hasErrors: boolean;
  saveFailed: boolean;
  saveLabel?: string;
  onCancel: () => void;
}

/** שמירה וביטול מפורשים. דבר אינו נשמר עד ללחיצה על "שמירה". */
export function FormActions({
  isDirty,
  isBusy,
  hasErrors,
  saveFailed,
  saveLabel = 'שמירה',
  onCancel,
}: FormActionsProps) {
  return (
    <div className="space-y-3 border-t border-line pt-4">
      {hasErrors ? (
        <p
          role="alert"
          className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800"
        >
          לא ניתן לשמור: יש לתקן את השדות המסומנים.
        </p>
      ) : null}
      {saveFailed ? (
        <p role="alert" className="text-sm text-red-700">
          השמירה נכשלה. אפשר לנסות שוב.
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="primary" type="submit" disabled={!isDirty || isBusy}>
          {saveLabel}
        </Button>
        <Button onClick={onCancel} disabled={!isDirty || isBusy}>
          ביטול השינויים
        </Button>
        <p className="text-sm text-slate-600" role="status">
          {isDirty ? 'יש שינויים שלא נשמרו.' : 'אין שינויים שלא נשמרו.'}
        </p>
      </div>
    </div>
  );
}
