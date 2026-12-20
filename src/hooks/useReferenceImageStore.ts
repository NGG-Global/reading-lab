import { useContext } from 'react';
import { ReferenceImageStoreContext, type ReferenceImageStoreValue } from './referenceImageStoreContext';

/**
 * התמונות של ספריית הגירויים שנבחרו במכשיר בביקור הנוכחי. הן בזיכרון בלבד: לא נשמרות
 * בדפדפן, לא נשלחות ונמחקות ביציאה מהמערכת או בטעינה מחדש של הדף.
 */
export function useReferenceImageStore(): ReferenceImageStoreValue {
  const value = useContext(ReferenceImageStoreContext);
  if (!value) throw new Error('useReferenceImageStore must be used inside ReferenceImageStoreProvider.');
  return value;
}
