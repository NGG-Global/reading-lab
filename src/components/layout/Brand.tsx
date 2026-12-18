import { BookOpen } from 'lucide-react';
import { cn } from '../../utils/cn';

interface BrandProps {
  /** `dark` – להצגה על רקע כהה (הכותרת העליונה); `light` – על רקע לבן. */
  tone: 'dark' | 'light';
}

/** שם המערכת וכותרת המשנה. */
export function Brand({ tone }: BrandProps) {
  const isDark = tone === 'dark';
  return (
    <span className="flex min-w-0 items-center gap-2.5">
      <span
        className={cn(
          'flex size-8 shrink-0 items-center justify-center rounded-md',
          isDark ? 'bg-white/10 text-teal-300' : 'bg-navy-900 text-teal-300',
        )}
      >
        <BookOpen size={18} aria-hidden="true" />
      </span>
      <span className="flex min-w-0 flex-col items-start leading-tight">
        <span
          lang="en"
          dir="ltr"
          className={cn(
            'text-[0.9375rem] font-semibold tracking-tight',
            isDark ? 'text-white' : 'text-navy-900',
          )}
        >
          Reading Lab
        </span>
        <span className={cn('truncate text-xs', isDark ? 'text-navy-200' : 'text-slate-600')}>
          מעבדת קריאה משותפת
        </span>
      </span>
    </span>
  );
}
