import { useContext } from 'react';
import {
  RecordingFiltersContext,
  type RecordingFiltersContextValue,
} from './recordingFiltersContext';

/** סינון, מיון וקיבוץ של טבלת ההקלטות. המצב נשמר בזיכרון בלבד ואינו מופיע בכתובת העמוד. */
export function useRecordingFilters(): RecordingFiltersContextValue {
  const value = useContext(RecordingFiltersContext);
  if (!value) {
    throw new Error('useRecordingFilters must be used inside RecordingFiltersProvider.');
  }
  return value;
}
