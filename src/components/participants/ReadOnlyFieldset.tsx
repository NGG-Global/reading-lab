import type { ReactNode } from 'react';
import { useCanEdit } from '../../hooks/useWorkspace';
import { cn } from '../../utils/cn';

interface ReadOnlyFieldsetProps {
  className?: string;
  children: ReactNode;
}

/**
 * עוטף שדות של טופס. כאשר הנתונים לקריאה בלבד (מסד הנתונים בגרסה זו), כל השדות
 * והכפתורים שבתוכו מושבתים, והערכים מוצגים כפי שהם.
 */
export function ReadOnlyFieldset({ className, children }: ReadOnlyFieldsetProps) {
  const canEdit = useCanEdit();
  return (
    <fieldset disabled={!canEdit} className={cn('min-w-0', className)}>
      {children}
    </fieldset>
  );
}
