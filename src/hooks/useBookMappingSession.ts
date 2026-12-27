import { useCallback, useEffect, useRef, useState } from 'react';
import type { SceneCamera } from '../services/cameraModel';
import { openBookMappingSession, type BookMappingSession, type SessionImage } from '../services/bookMappingSession';
import { FrameSourceError, type FrameSourceProblem } from '../services/frameSource';

type SessionState =
  | { status: 'idle' | 'preparing'; session: null }
  | { status: 'ready'; session: BookMappingSession }
  | { status: 'failed'; session: null; problem: FrameSourceProblem | 'failed' };

const IDLE: SessionState = { status: 'idle', session: null };

/** מכין את המיפוי בלחיצה, וסוגר אותו כשהמסך נסגר. הכול בזיכרון בלבד. */
export function useBookMappingSession(): SessionState & {
  open: (file: Blob, images: readonly SessionImage[], camera: SceneCamera | null) => void;
} {
  const [state, setState] = useState<SessionState>(IDLE);
  const controller = useRef<AbortController | null>(null);
  const opened = useRef<BookMappingSession | null>(null);

  const stop = useCallback(() => {
    controller.current?.abort();
    opened.current?.close();
    opened.current = null;
  }, []);
  useEffect(() => stop, [stop]);

  const open = useCallback(
    (file: Blob, images: readonly SessionImage[], camera: SceneCamera | null) => {
      stop();
      const current = new AbortController();
      controller.current = current;
      setState({ status: 'preparing', session: null });
      openBookMappingSession(file, images, camera, current.signal).then(
        (session) => {
          if (current.signal.aborted) {
            session.close();
            return;
          }
          opened.current = session;
          setState({ status: 'ready', session });
        },
        (error: unknown) => {
          if (current.signal.aborted) return;
          setState({ status: 'failed', session: null, problem: error instanceof FrameSourceError ? error.problem : 'failed' });
        },
      );
    },
    [stop],
  );
  return { ...state, open };
}
