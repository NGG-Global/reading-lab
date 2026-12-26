import { useContext } from 'react';
import { RecordingViewsContext, type RecordingViewsValue } from './recordingViewsContext';

export function useRecordingViews(): RecordingViewsValue {
  const value = useContext(RecordingViewsContext);
  if (value === null) throw new Error('useRecordingViews must be used within RecordingViewsProvider');
  return value;
}
