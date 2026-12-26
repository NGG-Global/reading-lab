import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  ReferenceImageStoreContext,
  type ReferenceImageStoreValue,
  type StoredReferenceImage,
} from '../hooks/referenceImageStoreContext';
import { useResearchFiles } from '../hooks/useResearchFiles';
import { storedFileOfImage } from '../services/researchFiles';
import { pngDataUrl } from '../utils/dataUrl';

const PARALLEL_DOWNLOADS = 4;

/**
 * נפח ה-PNG המרבי שנשאר בזיכרון. מעבר לו מפונות התמונות שלא הוצגו הכי הרבה זמן, ורק כאלה
 * שיש להן עותק במאגר ואינן מוצגות כעת: תמונה שנבחרה במכשיר ואין לה עותק אינה מפונה.
 */
export const MAX_IMAGE_MEMORY_BYTES = 200_000_000;

/**
 * מחזיק את תמונות הייחוס של הביקור, לפי גיבוב התוכן: תמונות שנבחרו במכשיר, ותמונות
 * שהורדו מהמאגר הפרטי של המחקר (שלב 18C) ונבדקו מול הגיבוב. הרכיב יושב מתחת
 * ל-`ResearchApp`, ולכן התמונות נמחקות מהזיכרון ביציאה מהמערכת, בהחלפת מחקר ובטעינה
 * מחדש. אין כאן שום כתיבה לאחסון הדפדפן.
 */
export function ReferenceImageStoreProvider({
  children,
  memoryLimitBytes = MAX_IMAGE_MEMORY_BYTES,
}: {
  children: ReactNode;
  memoryLimitBytes?: number;
}) {
  const { snapshot, status, download } = useResearchFiles();
  const [images, setImages] = useState<ReadonlyMap<string, StoredReferenceImage>>(() => new Map());
  const [transfers, setTransfers] = useState<ReadonlyMap<string, 'loading' | 'failed'>>(() => new Map());
  // המצב העדכני, כדי שבקשה חוזרת לאותה תמונה לא תוריד אותה פעמיים.
  // המפתחות מסודרים מהתמונה שלא הייתה בשימוש הכי הרבה זמן לאחרונה, עם נפח כל תמונה.
  const known = useRef(new Map<string, number>());
  const holds = useRef(new Map<string, number>());
  const snapshotRef = useRef(snapshot);
  const requested = useRef(new Map<string, 'loading' | 'failed'>());
  const waiting = useRef<(() => Promise<void>)[]>([]);
  const running = useRef(0);
  const controller = useRef<AbortController | null>(null);

  useEffect(() => {
    const current = new AbortController();
    controller.current = current;
    return () => {
      current.abort();
    };
  }, []);

  useEffect(() => {
    snapshotRef.current = snapshot;
  }, [snapshot]);

  const evict = useCallback(() => {
    let total = [...known.current.values()].reduce((sum, bytes) => sum + bytes, 0);
    const removed: string[] = [];
    for (const [sha256, bytes] of known.current) {
      if (total <= memoryLimitBytes) break;
      const files = snapshotRef.current?.files;
      if (holds.current.has(sha256) || files === undefined || storedFileOfImage(files, { sha256 }) === null) continue;
      removed.push(sha256);
      total -= bytes;
    }
    if (removed.length === 0) return;
    for (const sha256 of removed) known.current.delete(sha256);
    setImages((current) => {
      const next = new Map(current);
      for (const sha256 of removed) next.delete(sha256);
      return next;
    });
  }, [memoryLimitBytes]);

  const hold = useCallback<ReferenceImageStoreValue['hold']>(
    (held) => {
      const shas = held.map((image) => image.sha256);
      for (const sha256 of shas) {
        holds.current.set(sha256, (holds.current.get(sha256) ?? 0) + 1);
        const bytes = known.current.get(sha256);
        if (bytes !== undefined) {
          known.current.delete(sha256);
          known.current.set(sha256, bytes);
        }
      }
      return () => {
        for (const sha256 of shas) {
          const count = (holds.current.get(sha256) ?? 1) - 1;
          if (count === 0) holds.current.delete(sha256);
          else holds.current.set(sha256, count);
        }
        evict();
      };
    },
    [evict],
  );

  const register = useCallback((incoming: readonly { sha256: string; bytes: Uint8Array }[]) => {
    if (incoming.length === 0) return;
    for (const image of incoming) known.current.set(image.sha256, image.bytes.length);
    setImages((current) => {
      const next = new Map(current);
      for (const image of incoming) {
        if (!next.has(image.sha256)) {
          next.set(image.sha256, { sha256: image.sha256, dataUrl: pngDataUrl(image.bytes) });
        }
      }
      return next;
    });
    evict();
  }, [evict]);

  const setTransfer = useCallback((sha256: string, state: 'loading' | 'failed' | null) => {
    if (state === null) requested.current.delete(sha256);
    else requested.current.set(sha256, state);
    setTransfers(new Map(requested.current));
  }, []);

  /** מוריד את הממתינות, עד `PARALLEL_DOWNLOADS` במקביל. */
  const pump = useCallback(() => {
    const work = async () => {
      running.current += 1;
      for (let next = waiting.current.shift(); next !== undefined; next = waiting.current.shift()) await next();
      running.current -= 1;
    };
    const free = Math.min(PARALLEL_DOWNLOADS - running.current, waiting.current.length);
    for (let count = 0; count < free; count += 1) void work();
  }, []);

  const loadStored = useCallback<ReferenceImageStoreValue['loadStored']>(
    (wanted, options = {}) => {
      if (snapshot === null) return;
      for (const image of wanted) {
        const { sha256 } = image;
        const state = requested.current.get(sha256);
        if (known.current.has(sha256) || state === 'loading' || (state === 'failed' && options.retry !== true)) continue;
        const file = storedFileOfImage(snapshot.files, image);
        if (file === null) continue;
        setTransfer(sha256, 'loading');
        waiting.current.push(async () => {
          const signal = controller.current?.signal;
          if (signal === undefined || signal.aborted) return;
          try {
            const bytes = await download(file, signal);
            if (signal.aborted) return;
            register([{ sha256, bytes }]);
            setTransfer(sha256, null);
          } catch {
            setTransfer(sha256, signal.aborted ? null : 'failed');
          }
        });
      }
      pump();
    },
    [snapshot, download, register, setTransfer, pump],
  );

  const clear = useCallback(() => {
    known.current.clear();
    setImages(new Map());
  }, []);

  const value = useMemo<ReferenceImageStoreValue>(
    () => ({
      get: (sha256) => images.get(sha256) ?? null,
      register,
      loadStored,
      hold,
      stateOf: (sha256) => {
        if (images.has(sha256)) return 'loaded';
        const transfer = transfers.get(sha256);
        if (transfer !== undefined) return transfer;
        if (snapshot === null) return status === 'loading' ? 'unknown' : 'not_stored';
        return storedFileOfImage(snapshot.files, { sha256 }) === null ? 'not_stored' : 'stored';
      },
      clear,
      size: images.size,
    }),
    [images, transfers, snapshot, status, register, loadStored, hold, clear],
  );
  return <ReferenceImageStoreContext value={value}>{children}</ReferenceImageStoreContext>;
}
