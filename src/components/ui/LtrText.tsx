import type { ReactNode } from 'react';
import { cn } from '../../utils/cn';

interface LtrTextProps {
  children: ReactNode;
  className?: string;
}

/**
 * מציג מזהה טכני או ערך מספרי בכיוון שמאל-לימין בתוך טקסט עברי,
 * כך שסדר התווים (למשל RL-C-014) לא ישתבש.
 */
export function LtrText({ children, className }: LtrTextProps) {
  return (
    <bdi dir="ltr" className={cn('ltr-text', className)}>
      {children}
    </bdi>
  );
}
