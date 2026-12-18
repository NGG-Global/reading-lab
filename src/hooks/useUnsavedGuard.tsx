import { useCallback, useState, type ReactNode } from 'react';
import { ConfirmDialog } from '../components/ui/ConfirmDialog';

interface UnsavedGuard {
  /** מבצע את הפעולה מיד, או לאחר אישור המשתמש כאשר יש שינויים שלא נשמרו. */
  guard: (action: () => void) => void;
  /** חלון האישור. יש לרנדר אותו ברכיב שמשתמש בהגנה. */
  dialog: ReactNode;
}

/** אזהרה לפני פעולה שתבטל שינויים שלא נשמרו בטופס: סגירה, מעבר לשונית או מעבר מפגש. */
export function useUnsavedGuard(isDirty: boolean): UnsavedGuard {
  const [pendingAction, setPendingAction] = useState<(() => void) | null>(null);

  const guard = useCallback(
    (action: () => void) => {
      if (isDirty) {
        setPendingAction(() => action);
      } else {
        action();
      }
    },
    [isDirty],
  );

  const dialog = pendingAction ? (
    <ConfirmDialog
      title="יש שינויים שלא נשמרו"
      confirmLabel="יציאה ללא שמירה"
      cancelLabel="המשך עריכה"
      onCancel={() => {
        setPendingAction(null);
      }}
      onConfirm={() => {
        setPendingAction(null);
        pendingAction();
      }}
    >
      השינויים שביצעת בטופס לא נשמרו. יציאה כעת תבטל אותם.
    </ConfirmDialog>
  ) : null;

  return { guard, dialog };
}
