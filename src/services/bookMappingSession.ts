import type { ReferenceImage } from '../models';
import { startBookMapper } from './bookMapperClient';
import { PAGE_WORKING_PX, type BookPage, type FrameMapping, type ScenePosition } from './bookMapping';
import type { SceneCamera } from './cameraModel';
import { decodeBookImage, openFrameSource } from './frameSource';

/** וידאו אחד מול התמונות של מהדורה אחת. הבקשות מבוצעות אחת אחרי השנייה. */
export interface BookMappingSession {
  /** `null` – אף תמונה לא זוהתה בפריים. בקשה שבוטלה לפני תורה אינה מחושבת. */
  mapAt: (seconds: number, points: readonly ScenePosition[], signal: AbortSignal) => Promise<FrameMapping | null>;
  close: () => void;
}

export interface SessionImage {
  image: Pick<ReferenceImage, 'id' | 'widthPx' | 'heightPx'>;
  dataUrl: string;
}

export async function openBookMappingSession(
  file: Blob,
  images: readonly SessionImage[],
  camera: SceneCamera | null,
  signal: AbortSignal,
): Promise<BookMappingSession> {
  const source = await openFrameSource(file);
  try {
    const pages: BookPage[] = [];
    for (const { image, dataUrl } of images) {
      signal.throwIfAborted();
      pages.push({ id: image.id, widthPx: image.widthPx, heightPx: image.heightPx, image: await decodeBookImage(dataUrl, PAGE_WORKING_PX) });
    }
    signal.throwIfAborted();
    const mapper = await startBookMapper(pages, camera);
    const close = () => {
      mapper.close();
      source.close();
    };
    if (signal.aborted) {
      mapper.close();
      signal.throwIfAborted();
    }
    let last: Promise<unknown> = Promise.resolve();
    return {
      mapAt: (seconds, points, requestSignal) => {
        const run = last.then(async () => {
          requestSignal.throwIfAborted();
          const frame = await source.frameAt(seconds);
          requestSignal.throwIfAborted();
          return mapper.locate(frame, points);
        });
        last = run.catch(() => undefined);
        return run;
      },
      close,
    };
  } catch (error) {
    source.close();
    throw error;
  }
}
