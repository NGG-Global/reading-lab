import { toGray, type GrayImage } from './imageFeatures';
import { SCENE_HEIGHT_PX, SCENE_WIDTH_PX } from './sceneGaze';

/*
 * פריימים מהווידאו ותמונות מהמאגר, כמערכי בהירות בזיכרון הדפדפן. נגן נסתר נפרד קורא את
 * הווידאו, כך שהצפייה עצמה אינה מופרעת. דבר אינו נשמר ואינו נשלח.
 */

export type FrameSourceProblem = 'unplayable' | 'size';

export class FrameSourceError extends Error {
  readonly problem: FrameSourceProblem;

  constructor(problem: FrameSourceProblem) {
    super(problem);
    this.name = 'FrameSourceError';
    this.problem = problem;
  }
}

export interface FrameSource {
  frameAt: (seconds: number) => Promise<GrayImage>;
  close: () => void;
}

const WAIT_MS = 15_000;

function pixels(source: CanvasImageSource, width: number, height: number): GrayImage {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (context === null) throw new FrameSourceError('unplayable');
  context.imageSmoothingQuality = 'high';
  context.drawImage(source, 0, 0, width, height);
  return toGray(context.getImageData(0, 0, width, height).data, width, height);
}

function waitFor(video: HTMLVideoElement, event: 'loadeddata' | 'seeked', start: () => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const finish = (isDone: boolean) => {
      clearTimeout(timer);
      video.removeEventListener(event, onEvent);
      video.removeEventListener('error', onError);
      if (isDone) resolve();
      else reject(new FrameSourceError('unplayable'));
    };
    const onEvent = () => {
      finish(true);
    };
    const onError = () => {
      finish(false);
    };
    const timer = setTimeout(onError, WAIT_MS);
    video.addEventListener(event, onEvent);
    video.addEventListener('error', onError);
    start();
  });
}

/** פותח את הווידאו לקריאת פריימים. גודל שונה מזה של מצלמת הסצנה נדחה: המבט רשום בפיקסלים שלה. */
export async function openFrameSource(file: Blob): Promise<FrameSource> {
  const video = document.createElement('video');
  video.muted = true;
  video.preload = 'auto';
  video.playsInline = true;
  const url = URL.createObjectURL(file);
  const close = () => {
    video.removeAttribute('src');
    video.load();
    URL.revokeObjectURL(url);
  };
  try {
    await waitFor(video, 'loadeddata', () => {
      video.src = url;
    });
    if (video.videoWidth !== SCENE_WIDTH_PX || video.videoHeight !== SCENE_HEIGHT_PX) throw new FrameSourceError('size');
  } catch (error) {
    close();
    throw error;
  }
  return {
    frameAt: async (seconds) => {
      const target = Math.min(Math.max(seconds, 0), video.duration);
      if (Math.abs(video.currentTime - target) > 1e-4) {
        await waitFor(video, 'seeked', () => {
          video.currentTime = target;
        });
      }
      return pixels(video, SCENE_WIDTH_PX, SCENE_HEIGHT_PX);
    },
    close,
  };
}

/** תמונת ספר מהזיכרון, מוקטנת לצלע ארוכה של `maxPx` לכל היותר. */
export async function decodeBookImage(dataUrl: string, maxPx: number): Promise<GrayImage> {
  const image = new Image();
  image.src = dataUrl;
  await image.decode();
  const factor = Math.min(1, maxPx / Math.max(image.naturalWidth, image.naturalHeight));
  return pixels(image, Math.round(image.naturalWidth * factor), Math.round(image.naturalHeight * factor));
}
