import type { ReactNode } from 'react';
import { Button } from '../ui/Button';

interface WizardActionsProps {
  onCancel: () => void;
  onBack: () => void;
  /** כפתור ההמשך של השלב. */
  children: ReactNode;
  isBusy?: boolean;
}

/** שורת הפעולות של שלב באשף: ביטול הייבוא, חזרה לשלב הקודם והמשך. */
export function WizardActions({ onCancel, onBack, children, isBusy = false }: WizardActionsProps) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
      <Button variant="ghost" onClick={onCancel} disabled={isBusy}>
        ביטול הייבוא
      </Button>
      <div className="flex flex-wrap items-center gap-3">
        <Button onClick={onBack} disabled={isBusy}>
          חזרה
        </Button>
        {children}
      </div>
    </div>
  );
}
