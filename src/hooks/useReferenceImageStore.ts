import { useContext, useEffect } from 'react';
import type { ReferenceImage } from '../models';
import { ReferenceImageStoreContext, type ReferenceImageStoreValue } from './referenceImageStoreContext';

/**
 * התמונות של ספריית הגירויים שבזיכרון הדפדפן: נבחרו במכשיר, או הורדו מהמאגר הפרטי של
 * המחקר. הן אינן נשמרות בדפדפן ונמחקות ביציאה מהמערכת או בטעינה מחדש של הדף.
 */
export function useReferenceImageStore(): ReferenceImageStoreValue {
  const value = useContext(ReferenceImageStoreContext);
  if (!value) throw new Error('useReferenceImageStore must be used inside ReferenceImageStoreProvider.');
  return value;
}

/**
 * טוען מהמאגר את התמונות השמורות שהמסך צריך, כל עוד `enabled`. תמונה שכבר בזיכרון אינה
 * יורדת שוב, ולכן מפעילים אותו רק כשהתמונות מוצגות (פתיחת ספר, עורך ה-AOI, ציר הכפולות).
 * כל עוד המסך פתוח התמונות אינן מפונות מהזיכרון.
 */
export function useStoredReferenceImages(images: readonly ReferenceImage[], enabled = true): void {
  const { loadStored, hold } = useReferenceImageStore();
  // הסימון קודם להורדה, כדי שתמונה שהמסך צריך לא תפונה מיד כשהיא מגיעה.
  useEffect(() => (enabled && images.length > 0 ? hold(images) : undefined), [enabled, images, hold]);
  useEffect(() => {
    if (enabled && images.length > 0) loadStored(images);
  }, [enabled, images, loadStored]);
}
