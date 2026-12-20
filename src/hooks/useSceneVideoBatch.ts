import { useContext } from 'react';
import { SceneVideoBatchContext, type SceneVideoBatchValue } from './sceneVideoBatchContext';

/**
 * תיקיית הייצוא של וידאו הסצנה שנבחרה בביקור הנוכחי. ידיות הקבצים מוחזקות בזיכרון בלבד:
 * לא נשמרות בדפדפן, לא נשלחות ונמחקות ביציאה מהמערכת, בהחלפת מחקר ובטעינה מחדש.
 */
export function useSceneVideoBatch(): SceneVideoBatchValue {
  const value = useContext(SceneVideoBatchContext);
  if (!value) throw new Error('useSceneVideoBatch must be used inside SceneVideoBatchProvider.');
  return value;
}
