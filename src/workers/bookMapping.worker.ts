import { createBookMapper, type BookMapper } from '../services/bookMapping';
import type { MapperRequest, MapperResponse } from '../services/bookMapperClient';

/* החישוב של המיפוי הניסיוני מחוץ לשרשור של הממשק. אין כאן רשת, אחסון או רישום. */

let mapper: BookMapper | null = null;

addEventListener('message', (event: MessageEvent<MapperRequest>) => {
  const request = event.data;
  let response: MapperResponse;
  if (request.type === 'prepare') {
    mapper = createBookMapper(request.pages, request.camera);
    response = { id: request.id, mapping: null };
  } else {
    response = { id: request.id, mapping: mapper?.locate(request.frame, request.points) ?? null };
  }
  postMessage(response);
});
