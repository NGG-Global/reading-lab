import type { ResearchFileKind } from '../models';

/** קבצים של ייצוא הקלטה ("Timeseries Data"), לפי סדר העדיפות למשיכה. המבט, הגדול מכולם, אחרון. */
export const RECORDING_DATA_KINDS = [
  'raw_fixations',
  'raw_events',
  'raw_blinks',
  'raw_saccades',
  'scene_timestamps',
  'raw_gaze',
] as const satisfies readonly ResearchFileKind[];

export type RecordingDataKind = (typeof RECORDING_DATA_KINDS)[number];

export function isRecordingDataKind(kind: ResearchFileKind): kind is RecordingDataKind {
  return (RECORDING_DATA_KINDS as readonly ResearchFileKind[]).includes(kind);
}
