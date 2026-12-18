import { useContext } from 'react';
import type { PupilCloudGateway } from '../repositories';
import { PupilCloudContext } from './pupilCloudContext';

/**
 * השער ל-Pupil Cloud: במצב הדגמה – מימוש מדומה עם נתונים סינתטיים; במסד הנתונים –
 * השירות בצד השרת (כל עוד לא הוגדר – ללא בקשות כלל).
 */
export function usePupilCloud(): PupilCloudGateway {
  const gateway = useContext(PupilCloudContext);
  if (!gateway) {
    throw new Error('usePupilCloud must be used inside ResearchApp.');
  }
  return gateway;
}
