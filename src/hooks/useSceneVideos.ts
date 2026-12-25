import { useContext } from 'react';
import { SceneVideosContext, type SceneVideosValue } from './sceneVideosContext';

/** העותקים הפרטיים של וידאו הסצנה בסביבת העבודה הפעילה. */
export function useSceneVideos(): SceneVideosValue {
  const value = useContext(SceneVideosContext);
  if (!value) throw new Error('useSceneVideos must be used inside SceneVideosProvider.');
  return value;
}
