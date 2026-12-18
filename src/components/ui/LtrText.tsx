import type { ReactNode } from 'react';
import { cn } from '../../utils/cn';

interface LtrTextProps {
  children: ReactNode;
  className?: string;
  /** גופן ברוחב קבוע – למזהים טכניים (קודי נבדקים, הקלטות). */
  mono?: boolean;
}

/**
 * מציג מזהה טכני או ערך מספרי בכיוון שמאל-לימין בתוך טקסט עברי,
 * כך שסדר התווים (למשל RL-C-014) לא ישתבש.
 */
export function LtrText({ children, className, mono = false }: LtrTextProps) {
  return (
    <bdi
      dir="ltr"
      className={cn('ltr-text', mono && 'font-mono text-[0.92em] tracking-tight', className)}
    >
      {children}
    </bdi>
  );
}
