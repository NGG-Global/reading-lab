import { useContext } from 'react';
import { EyeTrackingContext, type EyeTrackingValue } from './eyeTrackingContext';

export function useEyeTracking(): EyeTrackingValue {
  const value = useContext(EyeTrackingContext);
  if (value === null) throw new Error('useEyeTracking must be used within EyeTrackingProvider');
  return value;
}
