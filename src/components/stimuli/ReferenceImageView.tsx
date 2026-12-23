import { ImageOff } from 'lucide-react';
import { Link } from 'react-router';
import { useReferenceImageStore } from '../../hooks/useReferenceImageStore';
import type { ReferenceImage } from '../../models';
import { cn } from '../../utils/cn';
import { Button } from '../ui/Button';

interface ReferenceImageViewProps {
  image: ReferenceImage;
  /** תיאור התמונה לקוראי מסך, למשל "כפולה 3, גרסה 2". */
  label: string;
  className?: string;
  /** קישור לעמוד ספרי הניסוי כשהתמונה לא נטענה. */
  showLoadHint?: boolean;
}

/**
 * תמונת ייחוס מתוך הזיכרון. אם התמונה לא נבחרה במכשיר ולא הורדה מהמאגר, מוצג מקום ריק במידות
 * התמונה – לעולם לא תמונה אחרת במקומה.
 */
export function ReferenceImageView({ image, label, className, showLoadHint = false }: ReferenceImageViewProps) {
  const store = useReferenceImageStore();
  const stored = store.get(image.sha256);
  const ratio = `${String(image.widthPx)} / ${String(image.heightPx)}`;
  if (stored) {
    return (
      <img
        src={stored.dataUrl}
        alt={label}
        style={{ aspectRatio: ratio }}
        className={cn('block w-full rounded-md border border-line bg-surface-sunken object-contain', className)}
      />
    );
  }
  const state = store.stateOf(image.sha256);
  const text =
    state === 'loading' || state === 'stored'
      ? 'התמונה נטענת מהמאגר…'
      : state === 'failed'
        ? 'טעינת התמונה מהמאגר נכשלה'
        : 'התמונה לא נטענה בביקור זה';
  return (
    <div
      style={{ aspectRatio: ratio }}
      className={cn(
        'flex w-full flex-col items-center justify-center gap-1.5 rounded-md border border-dashed border-line-strong bg-surface-sunken p-3 text-center text-xs text-ink-2',
        className,
      )}
    >
      <div role="img" aria-label={`${label} – ${text}`} className="flex flex-col items-center gap-1.5">
        <ImageOff size={18} className="text-ink-3" aria-hidden="true" />
        <span aria-hidden="true">{text}</span>
      </div>
      {state === 'failed' ? (
        <Button
          size="sm"
          onClick={() => {
            store.loadStored([image], { retry: true });
          }}
        >
          ניסיון חוזר
        </Button>
      ) : null}
      {showLoadHint && (state === 'not_stored' || state === 'failed') ? (
        <Link to="/stimuli" className="font-medium text-accent-ink underline underline-offset-2">
          בחירת התמונות בעמוד ספרי הניסוי
        </Link>
      ) : null}
    </div>
  );
}
