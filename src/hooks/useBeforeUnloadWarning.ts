import { useEffect } from 'react';

/**
 * מבקש מהדפדפן להציג אזהרה לפני סגירת העמוד או רענונו, כל עוד `isActive`.
 * נוסח האזהרה נקבע על ידי הדפדפן ואינו ניתן לשינוי.
 */
export function useBeforeUnloadWarning(isActive: boolean): void {
  useEffect(() => {
    if (!isActive) return;
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload);
    };
  }, [isActive]);
}
