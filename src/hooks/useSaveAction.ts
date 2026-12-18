import { useCallback, useState } from 'react';
import type { DatasetChanges, SaveOutcome, WriteFailureReason } from '../models';
import { useStudyData } from './useStudyData';

export interface SaveAction {
  /** שומר אצווה של פעולת משתמש אחת. הכישלון נשמר להצגה בטופס. */
  save: (changes: DatasetChanges, description: string) => Promise<SaveOutcome>;
  /** סיבת הכישלון של השמירה האחרונה בטופס זה, או `null`. */
  failure: WriteFailureReason | null;
  clearFailure: () => void;
  /** שמירה (בטופס זה או באחר) מתבצעת כעת. */
  isBusy: boolean;
  /**
   * טעינת הגרסה העדכנית לאחר התנגשות: מבטל את השינויים בטופס (`reset`) וקורא מחדש
   * את הנתונים מהמקור. הטופס מתעדכן לגרסה שתתקבל.
   */
  reloadLatest: (reset: () => void) => void;
}

/** שמירה מטופס, עם הודעת כישלון מקומית לטופס. */
export function useSaveAction(): SaveAction {
  const { applyChanges, isBusy, refresh } = useStudyData();
  const [failure, setFailure] = useState<WriteFailureReason | null>(null);

  const save = useCallback(
    async (changes: DatasetChanges, description: string) => {
      setFailure(null);
      const outcome = await applyChanges(changes, description);
      // שמירה שנדחתה כי אחרת מתבצעת אינה כישלון של הטופס: השמירה הקודמת תדווח בעצמה.
      if (!outcome.ok && outcome.reason !== 'busy') setFailure(outcome.reason);
      return outcome;
    },
    [applyChanges],
  );

  const clearFailure = useCallback(() => {
    setFailure(null);
  }, []);

  const reloadLatest = useCallback(
    (reset: () => void) => {
      reset();
      setFailure(null);
      void refresh();
    },
    [refresh],
  );

  return { save, failure, clearFailure, isBusy, reloadLatest };
}
