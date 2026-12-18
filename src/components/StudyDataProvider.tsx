import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { StudyDataContext, type StudyDataContextValue } from '../hooks/studyDataContext';
import type { StudyDataset } from '../models';
import type { StudyRepository } from '../repositories';
import { loadDemoData as loadDemoDataIntoRepository } from '../services/demoData';

interface StudyDataProviderProps {
  repository: StudyRepository;
  children: ReactNode;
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

  const loadDemoData = useCallback(
    () =>
      runAction(
        () => loadDemoDataIntoRepository(repository),
        'טעינת נתוני ההדגמה נכשלה. אפשר לנסות שוב.',
      ),
    [repository, runAction],
  );

  const clearData = useCallback(
    () => runAction(() => repository.clear(), 'ניקוי הנתונים נכשל. אפשר לנסות שוב.'),
    [repository, runAction],
  );

  const value = useMemo<StudyDataContextValue>(
    () => ({ ...state, isBusy, actionError, loadDemoData, clearData }),
    [state, isBusy, actionError, loadDemoData, clearData],
  );

  return <StudyDataContext value={value}>{children}</StudyDataContext>;
}
