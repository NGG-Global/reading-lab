import { useCallback, useEffect, useState } from 'react';
import { cn } from '../../utils/cn';
import { LogoBootAnimation } from './LogoBootAnimation';
import { buildLogoBootTimeline, logoBootDuration } from './logoBootTimeline';

/** משך היעלמות מסך הפתיחה אחרי סיום הרצף או דילוג. */
export const BOOT_SPLASH_FADE_MS = 250;

/**
 * המסך נעלם לכל המאוחר כעבור הזמן הזה, גם אם הדפדפן לא דיווח על סיום הרצף,
 * כך שיחד עם ההיעלמות הוא לעולם אינו נמשך יותר מ-5 שניות (WCAG 2.2.2).
 */
export const BOOT_SPLASH_LIMIT_MS = logoBootDuration(buildLogoBootTimeline(false)) + 500;

type Phase = 'playing' | 'leaving' | 'gone';

function canAnimate(): boolean {
  return typeof Element !== 'undefined' && 'animate' in Element.prototype;
}

function prefersReducedMotion(): boolean {
  return (
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

/**
 * אנימציית הפתיחה של הלוגו, פעם אחת בכל טעינה של הדף, מעל הממשק שנטען מתחתיה.
 * מקש כלשהו או נגיעה מדלגים עליה; בדפדפן ללא Web Animations API היא אינה מוצגת.
 * דקורטיבית (מוסתרת מקוראי מסך), אינה מעכבת את טעינת הממשק ואינה שומרת דבר.
 */
export function BootSplash() {
  const [phase, setPhase] = useState<Phase>(() => (canAnimate() ? 'playing' : 'gone'));
  const [reducedMotion] = useState(prefersReducedMotion);

  const leave = useCallback(() => {
    setPhase((current) => (current === 'playing' ? 'leaving' : current));
  }, []);

  useEffect(() => {
    if (phase !== 'playing') return undefined;
    const limit = window.setTimeout(leave, BOOT_SPLASH_LIMIT_MS);
    window.addEventListener('keydown', leave);
    return () => {
      window.clearTimeout(limit);
      window.removeEventListener('keydown', leave);
    };
  }, [phase, leave]);

  useEffect(() => {
    if (phase !== 'leaving') return undefined;
    const timer = window.setTimeout(() => {
      setPhase('gone');
    }, BOOT_SPLASH_FADE_MS);
    return () => {
      window.clearTimeout(timer);
    };
  }, [phase]);

  if (phase === 'gone') return null;

  return (
    <div
      aria-hidden="true"
      data-boot-splash={phase}
      onPointerDown={leave}
      className={cn(
        'fixed inset-0 z-[70] flex items-center justify-center bg-canvas px-6',
        'transition-opacity duration-250 ease-out-soft',
        phase === 'leaving' && 'pointer-events-none opacity-0',
      )}
    >
      <div className="w-[min(22.5rem,80vw)]">
        <LogoBootAnimation reducedMotion={reducedMotion} onComplete={leave} />
      </div>
    </div>
  );
}
