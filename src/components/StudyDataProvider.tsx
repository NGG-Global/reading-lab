import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { StudyDataContext, type StudyDataContextValue } from '../hooks/studyDataContext';
import type { DatasetChanges, StudyDataset } from '../models';
import type { StudyRepository } from '../repositories';
import { loadDemoData as loadDemoDataIntoRepository } from '../services/demoData';

interface StudyDataProviderProps {
  repository: StudyRepository;
  children: ReactNode;
}

interface UndoState {
  description: string;
  before: StudyDataset;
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
  const [localChangeCount, setLocalChangeCount] = useState(0);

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
  }, [repository]);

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
    setLocalChangeCount(0);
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

  const applyChanges = useCallback(
    async (changes: DatasetChanges, description: string) => {
      let saved = false;
      await runAction(async () => {
        const before = await repository.getDataset();
        await repository.applyChanges(changes);
        if (before) setUndoState({ description, before });
        setLocalChangeCount((count) => count + 1);
        saved = true;
      }, 'שמירת השינוי נכשלה. אפשר לנסות שוב.');
      return saved;
    },
    [repository, runAction],
  );

  const undoLastChange = useCallback(async () => {
    if (!undoState) return;
    await runAction(async () => {
      await repository.replaceDataset(undoState.before);
      setUndoState(null);
      setLocalChangeCount((count) => Math.max(0, count - 1));
    }, 'ביטול השינוי נכשל. אפשר לנסות שוב.');
  }, [repository, runAction, undoState]);

  const lastChange = undoState?.description ?? null;

  const value = useMemo<StudyDataContextValue>(
    () => ({
      ...state,
      isBusy,
      actionError,
      loadDemoData,
      clearData,
      applyChanges,
      lastChange,
      undoLastChange,
      localChangeCount,
    }),
    [
      state,
      isBusy,
      actionError,
      loadDemoData,
      clearData,
      applyChanges,
      lastChange,
      undoLastChange,
      localChangeCount,
    ],
  );

  return <StudyDataContext value={value}>{children}</StudyDataContext>;
}
