import { Link } from 'react-router';
import { cn } from '../../utils/cn';
import { BrandLogo } from '../brand/BrandLogo';

interface BrandProps {
  /** `full` – הלוגו המלא; `mark` – האות D עם העין, לסרגל מצומצם ולמסכים צרים. */
  variant: 'full' | 'mark';
  className?: string;
}

/** הלוגו כקישור לעמוד הסקירה הכללית. */
export function Brand({ variant, className }: BrandProps) {
  return (
    <Link
      to="/"
      aria-label="Daniel Test – מעבר לסקירה הכללית"
      className={cn('flex shrink-0 items-center rounded-sm', className)}
    >
      <BrandLogo
        variant={variant}
        className={variant === 'full' ? 'h-[1.375rem]' : 'h-7'}
        decorative
      />
    </Link>
  );
}
