import type { Recording, SceneVideo, SceneVideoSnapshot } from '../models';
import { SceneVideoError } from '../repositories';
import type { CopyOptions, RecordingView, SceneVideoGateway, ViewOptions } from '../repositories';

export function storedVideo(recordingId: string, overrides: Partial<SceneVideo> = {}): SceneVideo {
  return {
    id: `video-${recordingId}`,
    recordingId,
    status: 'stored',
    byteSize: 52_428_800,
    crc32: '0a1b2c3d',
    copiedBy: 'RA-01',
    reservedAt: '2026-12-25T08:00:00Z',
    storedAt: '2026-12-25T08:05:00Z',
    archivedAt: null,
    version: 2,
    ...overrides,
  };
}

/** העותקים של מחקר אחד בזיכרון. אין כאן וידאו: רק רשומות וכתובות בדויות. */
export class FakeSceneVideoGateway implements SceneVideoGateway {
  enabled = false;
  videos: SceneVideo[] = [];
  loadError: SceneVideoError | null = null;
  copyError: SceneVideoError | null = null;
  loads = 0;
  readonly copied: string[] = [];
  /** ההקלטה שנפתחת לצפייה בלי עותק. `null` – הפונקציה לא הותקנה. */
  viewResult: ((recording: Recording, options: ViewOptions) => Promise<RecordingView>) | null = null;
  readonly viewed: string[] = [];
  readonly urls: string[] = [];
  /** מחזיק את ההעתקה עד שהבדיקה משחררת אותה. */
  hold: ((options: CopyOptions) => Promise<void>) | null = null;

  constructor(state: { enabled?: boolean; videos?: SceneVideo[] } = {}) {
    this.enabled = state.enabled ?? false;
    this.videos = state.videos ?? [];
  }

  load(): Promise<SceneVideoSnapshot> {
    this.loads += 1;
    return this.loadError ? Promise.reject(this.loadError) : Promise.resolve({ enabled: this.enabled, videos: [...this.videos] });
  }

  async copy(recording: Recording, options: CopyOptions): Promise<void> {
    this.copied.push(recording.id);
    if (this.hold) await this.hold(options);
    if (this.copyError) throw this.copyError;
    this.videos.push(storedVideo(recording.id));
  }

  view(recording: Recording, options: ViewOptions): Promise<RecordingView> {
    this.viewed.push(recording.id);
    return this.viewResult === null
      ? Promise.reject(new SceneVideoError('function_not_deployed'))
      : this.viewResult(recording, options);
  }

  playbackUrl(video: SceneVideo): Promise<string> {
    const url = `https://fake-project.supabase.test/storage/v1/object/sign/study-recordings/study/${video.id}?token=synthetic-${String(this.urls.length + 1)}`;
    this.urls.push(url);
    return Promise.resolve(url);
  }

  archive(video: SceneVideo): Promise<void> {
    this.videos = this.videos.map((entry) => (entry.id === video.id ? { ...entry, archivedAt: '2026-12-25T09:00:00Z' } : entry));
    return Promise.resolve();
  }
}
