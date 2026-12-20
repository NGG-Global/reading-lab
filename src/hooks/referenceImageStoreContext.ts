import { createContext } from 'react';

/** תמונת ייחוס שנבחרה במכשיר ומוחזקת בזיכרון בלבד. */
export interface StoredReferenceImage {
  sha256: string;
  /** כתובת `data:` להצגה. אינה נשמרת ואינה נשלחת. */
  dataUrl: string;
}

export interface ReferenceImageStoreValue {
  /** התמונה לפי גיבוב התוכן, אם נבחרה במכשיר בביקור הנוכחי. */
  get: (sha256: string) => StoredReferenceImage | null;
  /** מוסיף תמונות שנבחרו במכשיר. רק תמונות שתוכנן תואם גרסה שמורה. */
  register: (images: readonly { sha256: string; bytes: Uint8Array }[]) => void;
  /** מסיר את כל התמונות מהזיכרון. */
  clear: () => void;
  /** מספר התמונות בזיכרון. */
  size: number;
}

export const ReferenceImageStoreContext = createContext<ReferenceImageStoreValue | null>(null);
