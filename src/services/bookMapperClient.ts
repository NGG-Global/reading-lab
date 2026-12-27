import { createBookMapper, type BookMapper, type BookPage, type FrameMapping, type ScenePosition } from './bookMapping';
import type { SceneCamera } from './cameraModel';
import type { GrayImage } from './imageFeatures';

export type MapperRequest =
  | { id: number; type: 'prepare'; pages: readonly BookPage[]; camera: SceneCamera | null }
  | { id: number; type: 'locate'; frame: GrayImage; points: readonly ScenePosition[] };

export interface MapperResponse {
  id: number;
  mapping: FrameMapping | null;
}

export interface BookMapperClient {
  locate: (frame: GrayImage, points: readonly ScenePosition[]) => Promise<FrameMapping | null>;
  close: () => void;
}

/** בלי Web Worker (דפדפן ישן, בדיקות) אותו חישוב נעשה בשרשור הראשי. */
function inThread(mapper: BookMapper): BookMapperClient {
  return { locate: (frame, points) => Promise.resolve(mapper.locate(frame, points)), close: () => undefined };
}

export async function startBookMapper(pages: readonly BookPage[], camera: SceneCamera | null): Promise<BookMapperClient> {
  if (typeof Worker === 'undefined') return inThread(createBookMapper(pages, camera));
  const worker = new Worker(new URL('../workers/bookMapping.worker.ts', import.meta.url), { type: 'module' });
  const waiting = new Map<number, { resolve: (mapping: FrameMapping | null) => void; reject: (error: Error) => void }>();
  let lastId = 0;
  const close = () => {
    worker.terminate();
    for (const { reject } of waiting.values()) reject(new Error('mapper_closed'));
    waiting.clear();
  };
  worker.addEventListener('message', (event: MessageEvent<MapperResponse>) => {
    waiting.get(event.data.id)?.resolve(event.data.mapping);
    waiting.delete(event.data.id);
  });
  worker.addEventListener('error', close);
  const send = (request: MapperRequest, transfer: Transferable[]) =>
    new Promise<FrameMapping | null>((resolve, reject) => {
      waiting.set(request.id, { resolve, reject });
      worker.postMessage(request, transfer);
    });
  const nextId = () => (lastId += 1);
  await send({ id: nextId(), type: 'prepare', pages, camera }, []);
  return {
    locate: (frame, points) => send({ id: nextId(), type: 'locate', frame, points }, [frame.data.buffer]),
    close,
  };
}
