import { cn } from '../../utils/cn';

interface SkeletonProps {
  className?: string;
}

/** מציין מקום בזמן טעינה. */
export function Skeleton({ className }: SkeletonProps) {
  return (
    <div
      aria-hidden="true"
      className={cn('rounded-md bg-navy-100/70', className)}
      style={{
        backgroundImage:
          'linear-gradient(90deg, transparent 0%, rgb(255 255 255 / 0.6) 50%, transparent 100%)',
        backgroundSize: '200% 100%',
        animation: 'dt-shimmer 1.4s linear infinite',
      }}
    />
  );
}
