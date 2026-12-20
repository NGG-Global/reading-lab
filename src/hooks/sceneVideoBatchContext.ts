import { createContext } from 'react';
import type { SceneVideoBatch } from '../services/sceneVideoBatch';

/** תיקיית הייצוא של וידאו הסצנה שנבחרה במכשיר (שלב 15). בזיכרון בלבד. */
export interface SceneVideoBatchValue {
  /** הבחירה האחרונה שנקראה, או `null`. ידיות הקבצים בלבד: תוכן הווידאו אינו נקרא. */
  batch: SceneVideoBatch<File> | null;
  /** מתחלף בכל בחירה שנקראה ובכל הסרה, כדי שהנגן ייטען מחדש עם הבחירה החדשה. */
  version: number;
  /** קבצי `info.json` של הבחירה נקראים כעת. */
  reading: boolean;
  /** קורא בחירה חדשה, שמחליפה את הקודמת. בחירה ריקה (ביטול) אינה משנה דבר. */
  select: (files: readonly File[]) => void;
  /** מסיר את הבחירה מהזיכרון ומבטל קריאה שטרם הסתיימה. */
  clear: () => void;
}

export const SceneVideoBatchContext = createContext<SceneVideoBatchValue | null>(null);
