import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { StudyDataContext, type StudyDataContextValue } from '../hooks/studyDataContext';
import { useBeforeUnloadWarning } from '../hooks/useBeforeUnloadWarning';
import type { DatasetChanges, StudyDataset } from '../models';
import { applyDatasetChanges, type StudyRepository } from '../repositories';
import { loadDemoData as loadDemoDataIntoRepository } from '../services/demoData';
import { createEmptyDataset } from '../services/emptyDataset';
import { toIsoDate } from '../utils/dates';

interface StudyDataProviderProps {
  repository: StudyRepository;
  children: ReactNode;
}

interface UndoState {
  description: string;
  /** `null` – לפני השינוי לא היו נתונים. */
  before: StudyDataset | null;
  beforeRevision: number;
  beforeChangeCount: number;
}

/**
 * מעקב אחר שינויים שלא יוצאו: לכל מצב של הנתונים מספר גרסה, ונשמרת רשימת הגרסאות
 * שתואמות לקובץ שבידי המשתמש (גיבוי שהורד או שוחזר) או שאין בהן מה לייצא.
 */
interface RevisionState {
  next: number;
  active: number;
  exported: readonly number[];
  changeCount: number;
}

const INITIAL_REVISIONS: RevisionState = { next: 1, active: 0, exported: [0], changeCount: 0 };

/** מצב חדש שתואם לקובץ שבידי המשתמש, או שאין בו מה לייצא. */
function cleanRevision(revisions: RevisionState): RevisionState {
  return {
    next: revisions.next + 1,
    active: revisions.next,
    exported: [...revisions.exported, revisions.next],
    changeCount: 0,
  };
}

/** מצב חדש שנוצר משינוי מקומי. */
function changedRevision(revisions: RevisionState): RevisionState {
  return {
    ...revisions,
    next: revisions.next + 1,
    active: revisions.next,
    changeCount: revisions.changeCount + 1,
  };
}

interface DataState {
  status: StudyDataContextValue['status'];
  dataset: StudyDataset | null;
}

/**
 * מחבר את ממשק המשתמש אל מאגר הנתונים.
 * הרכיב תלוי בממשק `StudyRepository` בלבד, כך שניתן להחליף את המימוש בלי לשנות את העמודים.
 */
export function StudyDataProvider({ repository, children }: StudyDataProviderProps) {
  const [state, setState] = useState<DataState>({ status: 'loading', dataset: null });
  const [isBusy, setIsBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  // מצב הביטול נשמר בזיכרון בלבד: תמונת המצב שלפני השינוי האחרון.
  const [undoState, setUndoState] = useState<UndoState | null>(null);
  const [revisions, setRevisions] = useState<RevisionState>(INITIAL_REVISIONS);
  // מונה ניסיונות הטעינה: הגדלתו טוענת את הנתונים מחדש לאחר תקלה.
  const [loadAttempt, setLoadAttempt] = useState(0);

  useEffect(() => {
    let isActive = true;
    let latestRequest = 0;

    const refresh = () => {
      latestRequest += 1;
      const request = latestRequest;
      repository.getDataset().then(
        (dataset) => {
          if (isActive && request === latestRequest) {
            setState({ status: 'ready', dataset });
          }
        },
        () => {
          if (isActive && request === latestRequest) {
            setState({ status: 'error', dataset: null });
          }
        },
      );
    };

    refresh();
    const unsubscribe = repository.subscribe(refresh);
    return () => {
      isActive = false;
      unsubscribe();
    };
  }, [repository, loadAttempt]);

  const retryLoad = useCallback(() => {
    setState({ status: 'loading', dataset: null });
    setLoadAttempt((attempt) => attempt + 1);
  }, []);

  const runAction = useCallback(async (action: () => Promise<void>, failureMessage: string) => {
    setIsBusy(true);
    setActionError(null);
    try {
      await action();
    } catch {
      setActionError(failureMessage);
    } finally {
      setIsBusy(false);
    }
  }, []);

  const resetLocalChanges = useCallback(() => {
    setUndoState(null);
    setRevisions(cleanRevision);
  }, []);

  const loadDemoData = useCallback(
    () =>
      runAction(async () => {
        await loadDemoDataIntoRepository(repository);
        resetLocalChanges();
      }, 'טעינת נתוני ההדגמה נכשלה. אפשר לנסות שוב.'),
    [repository, runAction, resetLocalChanges],
  );

  const clearData = useCallback(
    () =>
      runAction(async () => {
        await repository.clear();
        resetLocalChanges();
      }, 'ניקוי הנתונים נכשל. אפשר לנסות שוב.'),
    [repository, runAction, resetLocalChanges],
  );

  /** מבצע שינוי בנתונים ושומר את המצב שלפניו לצורך ביטול. */
  const runChange = useCallback(
    async (
      description: string,
      failureMessage: string,
      nextRevision: (revisions: RevisionState) => RevisionState,
      change: (before: StudyDataset | null) => Promise<void>,
    ) => {
      let saved = false;
      await runAction(async () => {
        const before = await repository.getDataset();
        await change(before);
        setUndoState({
          description,
          before,
          beforeRevision: revisions.active,
          beforeChangeCount: revisions.changeCount,
        });
        setRevisions(nextRevision);
        saved = true;
      }, failureMessage);
      return saved;
    },
    [repository, runAction, revisions],
  );

  const applyChanges = useCallback(
    (changes: DatasetChanges, description: string) =>
      runChange(description, 'שמירת השינוי נכשלה. אפשר לנסות שוב.', changedRevision, () =>
        repository.applyChanges(changes),
      ),
    [repository, runChange],
  );

  const importChanges = useCallback(
    (changes: DatasetChanges, description: string) =>
      runChange(description, 'הייבוא נכשל. הנתונים לא השתנו.', changedRevision, (before) => {
        if (before) return repository.applyChanges(changes);
        // אין נתונים טעונים: השינויים מיושמים על מערך ריק, בפעולה אחת.
        const empty = createEmptyDataset(toIsoDate(new Date()), 'imported');
        return repository.replaceDataset(applyDatasetChanges(empty, changes));
      }),
    [repository, runChange],
  );

  const restoreDataset = useCallback(
    (dataset: StudyDataset, description: string) =>
      // המערך המשוחזר זהה לקובץ שבידי המשתמש, ולכן אין בו שינויים שלא יוצאו.
      runChange(description, 'שחזור הגיבוי נכשל. הנתונים לא השתנו.', cleanRevision, () =>
        repository.replaceDataset(dataset),
      ),
    [repository, runChange],
  );

  const undoLastChange = useCallback(async () => {
    if (!undoState) return;
    await runAction(async () => {
      if (undoState.before) {
        await repository.replaceDataset(undoState.before);
      } else {
        await repository.clear();
      }
      setUndoState(null);
      setRevisions((latest) => ({
        ...latest,
        active: undoState.beforeRevision,
        changeCount: undoState.beforeChangeCount,
      }));
    }, 'ביטול השינוי נכשל. אפשר לנסות שוב.');
  }, [repository, runAction, undoState]);

  const markExported = useCallback(() => {
    setRevisions((latest) => ({ ...latest, exported: [...latest.exported, latest.active] }));
  }, []);

  const localChangeCount = revisions.changeCount;
  const hasUnexportedChanges =
    state.dataset !== null && !revisions.exported.includes(revisions.active);
  useBeforeUnloadWarning(hasUnexportedChanges);

  const lastChange = undoState?.description ?? null;

  const value = useMemo<StudyDataContextValue>(
    () => ({
      ...state,
      retryLoad,
      isBusy,
      actionError,
      loadDemoData,
      clearData,
      applyChanges,
      importChanges,
      restoreDataset,
      lastChange,
      undoLastChange,
      localChangeCount,
      hasUnexportedChanges,
      markExported,
    }),
    [
      state,
      retryLoad,
      isBusy,
      actionError,
      loadDemoData,
      clearData,
      applyChanges,
      importChanges,
      restoreDataset,
      lastChange,
      undoLastChange,
      localChangeCount,
      hasUnexportedChanges,
      markExported,
    ],
  );

  return <StudyDataContext value={value}>{children}</StudyDataContext>;
}
