import { useEffect, type ReactNode } from 'react';
import { cn } from '../../utils/cn';
import { BrandLogo } from '../brand/BrandLogo';

interface AuthLayoutProps {
  /** כותרת הלשונית בדפדפן. */
  documentTitle: string;
  /** מוצג מתחת למשטח: מידע משלים קצר. */
  footer?: ReactNode;
  /** משטח רחב יותר, למשל לרשימת מחקרים. */
  wide?: boolean;
  /** כאשר הכותרת הראשית היא הלוגו עצמו, הלוגו אינו מוצג פעמיים. */
  showLogo?: boolean;
  children: ReactNode;
}

/**
 * מעטפת למסכים שמחוץ לממשק המחקר: כניסה, הרשאה, בחירת מחקר ושגיאות הגדרה.
 * משטח לבן ממורכז על רקע הבד, בלי סרגל ניווט ובלי נתוני מחקר.
 */
export function AuthLayout({
  documentTitle,
  footer,
  wide = false,
  showLogo = true,
  children,
}: AuthLayoutProps) {
  useEffect(() => {
    document.title = `${documentTitle} | Daniel Test`;
  }, [documentTitle]);

  return (
    <div className="flex min-h-dvh flex-col items-center justify-center bg-canvas px-4 py-8 md:py-12">
      <main className={cn('animate-enter w-full', wide ? 'max-w-lg' : 'max-w-[26rem]')}>
        {showLogo ? (
          <div className="mb-6 flex justify-center">
            <BrandLogo variant="full" className="h-7" />
          </div>
        ) : null}
        <div className="rounded-xl border border-line bg-surface px-5 py-6 shadow-xs sm:px-8 sm:py-8">
          {children}
        </div>
        {footer ? (
          <div className="mt-5 space-y-1 text-center text-xs leading-relaxed text-ink-3">{footer}</div>
        ) : null}
      </main>
    </div>
  );
}
