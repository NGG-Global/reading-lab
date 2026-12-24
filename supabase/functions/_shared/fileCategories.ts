// Categories of the native files of a recording, by documented names. Shared by the
// data diagnostic (18A) and the asset check (18D). A file name never leaves the server.

export const FILE_CATEGORIES = [
  'fixations',
  'gaze',
  'scene_video',
  'eye_video',
  'eye_state',
  'blinks',
  'worn',
  'motion',
  'events',
  'calibration',
  'metadata',
  'other',
] as const;
export type FileCategory = (typeof FILE_CATEGORIES)[number];

/**
 * Category of a native recording file, by the names the official library
 * pupil-labs-neon-recording reads. The names themselves are never returned; an
 * unknown name is `other`.
 */
export function categorizeFile(name: string): FileCategory {
  const lower = name.toLowerCase();
  if (/^fixations\b/.test(lower)) return 'fixations';
  if (/^gaze(_|\b)/.test(lower)) return 'gaze';
  if (/^neon scene camera\b.*\.mp4$/.test(lower)) return 'scene_video';
  if (/^neon sensor module\b.*\.mp4$/.test(lower)) return 'eye_video';
  if (/^eye_state\b/.test(lower)) return 'eye_state';
  if (/^blinks\b/.test(lower)) return 'blinks';
  if (/^worn(_|\b)/.test(lower)) return 'worn';
  if (/^(ext)?imu\b/.test(lower)) return 'motion';
  if (/^event\b/.test(lower)) return 'events';
  if (/^calibration\b/.test(lower)) return 'calibration';
  if (/^(info|template|wearer)\.json$/.test(lower)) return 'metadata';
  return 'other';
}
