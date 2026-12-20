import { useCallback, useMemo, useState, type ReactNode } from 'react';
import {
  ReferenceImageStoreContext,
  type ReferenceImageStoreValue,
  type StoredReferenceImage,
} from '../hooks/referenceImageStoreContext';
import { pngDataUrl } from '../utils/dataUrl';

/**
 * מחזיק את תמונות הייחוס שנבחרו במכשיר, לפי גיבוב התוכן. הרכיב יושב מתחת ל-`ResearchApp`,
 * ולכן התמונות נמחקות ביציאה מהמערכת, בהחלפת מחקר ובטעינה מחדש. אין כאן שום כתיבה
 * לאחסון הדפדפן ושום בקשת רשת.
 */
export function ReferenceImageStoreProvider({ children }: { children: ReactNode }) {
  const [images, setImages] = useState<ReadonlyMap<string, StoredReferenceImage>>(() => new Map());

  const register = useCallback((incoming: readonly { sha256: string; bytes: Uint8Array }[]) => {
    if (incoming.length === 0) return;
    setImages((current) => {
      const next = new Map(current);
      for (const image of incoming) {
        if (!next.has(image.sha256)) {
          next.set(image.sha256, { sha256: image.sha256, dataUrl: pngDataUrl(image.bytes) });
        }
      }
      return next;
    });
  }, []);

  const clear = useCallback(() => {
    setImages(new Map());
  }, []);

  const value = useMemo<ReferenceImageStoreValue>(
    () => ({
      get: (sha256) => images.get(sha256) ?? null,
      register,
      clear,
      size: images.size,
    }),
    [images, register, clear],
  );
  return <ReferenceImageStoreContext value={value}>{children}</ReferenceImageStoreContext>;
}
