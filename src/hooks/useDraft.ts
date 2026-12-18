import { useCallback, useState } from 'react';
import type { RecordVersions } from '../models';

const NO_VERSIONS: RecordVersions = {};

interface DraftState<T> {
  /** המקור (והגרסאות) שעליהם התבססה העריכה, כמחרוזת להשוואה. */
  baseKey: string;
  /** הטופס כפי שהיה כשנטען המקור; ממנו נקבע אם יש שינויים. */
  baseline: string;
  baseVersions: RecordVersions;
  draft: T;
  /** לאחר שמירה מוצלחת: המקור הבא שיגיע מחליף את הטופס גם אם לא זהה לו. */
  acceptNextSource: boolean;
}

export interface Draft<T> {
  draft: T;
  setDraft: (draft: T) => void;
  /** האם הטופס שונה מהרשומה שעליה התבססה העריכה. */
  isDirty: boolean;
  /**
   * הרשומה השתנתה במקור (למשל על ידי חוקר/ת אחר/ת) בזמן שבטופס יש שינויים
   * שלא נשמרו. השינויים נשארים בטופס; שמירה תיכשל בהתנגשות גרסאות.
   */
  isOutdated: boolean;
  /** גרסאות הרשומות שעליהן התבססה העריכה. נשלחות עם השמירה. */
  baseVersions: RecordVersions;
  /** מבטל את השינויים שלא נשמרו וטוען את הגרסה העדכנית של הרשומה. */
  reset: () => void;
  /** מסמן שהטופס נשמר: הגרסה השמורה שתגיע מהמקור תחליף את הטופס. */
  markSaved: () => void;
}

function initialState<T>(source: T, baseKey: string, baseVersions: RecordVersions): DraftState<T> {
  return {
    baseKey,
    baseline: JSON.stringify(source),
    baseVersions,
    draft: source,
    acceptNextSource: false,
  };
}

/**
 * מצב עריכה של טופס מעל רשומה שמורה.
 *
 * כאשר הרשומה במקור משתנה – אחרי שמירה, רענון או עדכון של חוקר/ת אחר/ת – טופס
 * ללא שינויים מתעדכן לגרסה החדשה. טופס עם שינויים שלא נשמרו **אינו** מאופס:
 * השינויים נשמרים, הגרסאות שעליהן התבססה העריכה נשמרות, ו-`isOutdated` מסמן
 * שהרשומה השתנתה. כך אין דריסה שקטה של עדכון אחר ואין אובדן שקט של הקלדה.
 */
export function useDraft<T>(source: T, versions: RecordVersions = NO_VERSIONS): Draft<T> {
  const sourceJson = JSON.stringify(source);
  const sourceKey = `${sourceJson}\u0000${JSON.stringify(versions)}`;
  const [state, setState] = useState<DraftState<T>>(() =>
    initialState(source, sourceKey, versions),
  );

  const isDirty = JSON.stringify(state.draft) !== state.baseline;
  const sourceChanged = state.baseKey !== sourceKey;
  // עדכון בזמן הרינדור כאשר המקור השתנה, לפי הדפוס המומלץ ב-React.
  const adopt =
    sourceChanged &&
    (!isDirty || state.acceptNextSource || JSON.stringify(state.draft) === sourceJson);
  if (adopt) {
    setState(initialState(source, sourceKey, versions));
  }
  const current = adopt ? initialState(source, sourceKey, versions) : state;

  const setDraft = useCallback((next: T) => {
    setState((latest) => ({ ...latest, draft: next, acceptNextSource: false }));
  }, []);

  const reset = useCallback(() => {
    setState(initialState(source, sourceKey, versions));
    // `sourceKey` מייצג את `source` ואת `versions`; אין צורך בתלות נוספת.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sourceKey]);

  const markSaved = useCallback(() => {
    setState((latest) => ({ ...latest, acceptNextSource: true }));
  }, []);

  const currentDirty = JSON.stringify(current.draft) !== current.baseline;
  return {
    draft: current.draft,
    setDraft,
    isDirty: currentDirty,
    isOutdated: currentDirty && current.baseKey !== sourceKey,
    baseVersions: current.baseVersions,
    reset,
    markSaved,
  };
}
