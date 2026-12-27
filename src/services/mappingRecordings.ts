import type { Recording, StudyDataset } from '../models';
import { formatDateTime } from '../utils/format';
import { compareRecordedAt } from '../utils/researchTime';
import { recordingKeyFor } from './analysisExports';
import { excludeArchived } from './archive';
import { isChild } from './participants';

export interface MappingRecording {
  recording: Recording;
  participantCode: string;
  /** מפתח ההקלטה, ולהקלטה שטרם סווגה – קוד הנבדק/ת. */
  name: string;
  recordedAt: string | null;
}

/** ההקלטות שאפשר לפתוח: פעילות, מקושרות ל-Pupil Cloud, ושהילד/ה לא פרש/ה. */
export function mappingRecordings(source: StudyDataset): MappingRecording[] {
  const dataset = excludeArchived(source);
  const codes = new Map(
    dataset.participants.flatMap((entry) => (isChild(entry) && entry.status !== 'withdrawn' ? [[entry.id, entry.code] as const] : [])),
  );
  const children = new Map(dataset.sessions.map((session) => [session.id, session.childId]));
  return dataset.recordings
    .flatMap((recording) => {
      const participantCode = codes.get(children.get(recording.sessionId) ?? '');
      if (participantCode === undefined || recording.pupilCloudId === null) return [];
      return [
        {
          recording,
          participantCode,
          name: recordingKeyFor(dataset, recording) ?? participantCode,
          recordedAt: recording.recordedAt === null ? null : formatDateTime(recording.recordedAt),
        },
      ];
    })
    .sort(
      (a, b) =>
        a.participantCode.localeCompare(b.participantCode, 'en', { numeric: true }) ||
        compareRecordedAt(a.recording.recordedAt, b.recording.recordedAt),
    );
}
