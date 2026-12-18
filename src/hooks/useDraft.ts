import { useCallback, useState } from 'react';

interface DraftState<T> {
  baseline: string;
  draft: T;
}

interface Draft<T> {
  draft: T;
  setDraft: (draft: T) => void;
  /** האם הטופס שונה מהרשומה השמורה. */
  isDirty: boolean;
  /** מבטל את השינויים שלא נשמרו ומחזיר את הטופס לרשומה השמורה. */
  reset: () => void;
}

/**
 * מצב עריכה של טופס מעל רשומה שמורה. כאשר הרשומה השמורה משתנה – אחרי שמירה
 * או אחרי ביטול השינוי האחרון – הטופס חוזר לשקף אותה.
 */
export function useDraft<T>(source: T): Draft<T> {
  const baseline = JSON.stringify(source);
  const [state, setState] = useState<DraftState<T>>({ baseline, draft: source });

  // איפוס בזמן הרינדור כאשר המקור השתנה, לפי הדפוס המומלץ ב-React.
  if (state.baseline !== baseline) {
    setState({ baseline, draft: source });
  }
  const draft = state.baseline === baseline ? state.draft : source;

  const setDraft = useCallback(
    (next: T) => {
      setState({ baseline, draft: next });
    },
    [baseline],
  );
  const reset = useCallback(() => {
    setState({ baseline, draft: source });
    // `baseline` מייצג את `source`; אין צורך בתלות נוספת.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [baseline]);

  return { draft, setDraft, isDirty: JSON.stringify(draft) !== baseline, reset };
}
