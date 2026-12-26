import { createContext } from 'react';
import type { ReferenceImage } from '../models';

/**
 * מצב התמונה בביקור: `loaded` – בזיכרון; `loading` – יורדת ממאגר הקבצים; `stored` –
 * שמורה במאגר וטרם נטענה; `failed` – ההורדה או בדיקת התוכן נכשלו; `not_stored` – אין לה
 * עותק זמין, ויש לבחור אותה במכשיר; `unknown` – המרשם טרם נקרא.
 */
export type ReferenceImageState = 'loaded' | 'loading' | 'stored' | 'failed' | 'not_stored' | 'unknown';

/** תמונת ייחוס בזיכרון: נבחרה במכשיר, או הורדה ממאגר הקבצים ונבדקה מול הגיבוב. */
export interface StoredReferenceImage {
  sha256: string;
  /** כתובת `data:` להצגה. נשארת בזיכרון הדפדפן בלבד. */
  dataUrl: string;
}

export interface ReferenceImageStoreValue {
  /** התמונה לפי גיבוב התוכן, אם נבחרה במכשיר בביקור הנוכחי. */
  get: (sha256: string) => StoredReferenceImage | null;
  /** מוסיף תמונות שנבחרו במכשיר. רק תמונות שתוכנן תואם גרסה שמורה. */
  register: (images: readonly { sha256: string; bytes: Uint8Array }[]) => void;
  /** מוריד מהמאגר תמונות שמורות שאינן בזיכרון. תמונה שנכשלה נטענת שוב רק עם `retry`. */
  loadStored: (images: readonly Pick<ReferenceImage, 'sha256'>[], options?: { retry?: boolean }) => void;
  /**
   * מסמן שהתמונות מוצגות כעת, כדי שלא יפונו מהזיכרון. מחזיר פונקציה לביטול הסימון.
   */
  hold: (images: readonly Pick<ReferenceImage, 'sha256'>[]) => () => void;
  stateOf: (sha256: string) => ReferenceImageState;
  /** מסיר את כל התמונות מהזיכרון. */
  clear: () => void;
  /** מספר התמונות בזיכרון. */
  size: number;
}

export const ReferenceImageStoreContext = createContext<ReferenceImageStoreValue | null>(null);
