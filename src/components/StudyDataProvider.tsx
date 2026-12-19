import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  StudyDataContext,
  type StudyDataContextValue,
  type SyncState,
} from '../hooks/studyDataContext';
import { useBeforeUnloadWarning } from '../hooks/useBeforeUnloadWarning';
import type {
  DatasetChanges,
  RecordHistory,
  SaveOutcome,
  StudyDataset,
  StudySnapshot,
  WriteEntity,
  WriteFailureReason,
} from '../models';
import {
  applyDatasetChanges,
  isLocalRepository,
  toWriteFailureReason,
  WriteError,
  type StudyRepository,
} from '../repositories';
import { loadDemoData as loadDemoDataIntoRepository } from '../services/demoData';
import { createEmptyDataset } from '../services/emptyDataset';
import { MAX_OPERATIONS_PER_SAVE, planWriteOperations } from '../services/writePlan';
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
 * מעקב אחר שינויים שלא יוצאו (נתונים מקומיים בלבד): לכל מצב של הנתונים מספר גרסה,
 * ונשמרת רשימת הגרסאות שתואמות לקובץ שבידי המשתמש (גיבוי שהורד או שוחזר) או שאין
 * בהן מה לייצא.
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
  snapshot: StudySnapshot | null;
}

/** משך ההצגה של "נשמר בהצלחה" לפני החזרה ל"מחובר". */
export const SAVED_STATUS_MS = 4000;

const NO_VERSIONS = {};

function plan(changes: DatasetChanges) {
  const operations = planWriteOperations(changes);
  if (operations.length > MAX_OPERATIONS_PER_SAVE) throw new WriteError('too_large');
  return operations;
}

/** כישלונות שבעקבותיהם המאגר טען את הגרסה העדכנית של הנתונים. */
const RELOADING_FAILURES: ReadonlySet<WriteFailureReason> = new Set([
  'conflict',
  'duplicate',
  'not_found',
]);

/**
 * מחבר את ממשק המשתמש אל מאגר הנתונים.
 * הרכיב תלוי בממשק `StudyRepository` בלבד, כך שניתן להחליף את המימוש בלי לשנות את העמודים.
 *
 * - שמירה מדווחת כהצלחה רק לאחר שהמאגר אישר אותה; לאחריה הרשומות שהשתנו נקראות מחדש,
 *   וכל החישובים (לוח הבקרה, הטבלה) נגזרים מתמונת המצב העדכנית.
 * - שמירה נוספת בזמן שמירה נדחית ואינה נשלחת (מניעת שליחה כפולה).
 * - בנתונים משותפים אין ביטול, ניקוי, החלפה או טעינת נתוני הדגמה.
 */
export function StudyDataProvider({ repository, children }: StudyDataProviderProps) {
  const isLocal = isLocalRepository(repository);
  const [state, setState] = useState<DataState>({ status: 'loading', snapshot: null });
  const [isBusy, setIsBusy] = useState(false);
  // הגנה סינכרונית מפני שליחה כפולה: מצב React מתעדכן רק ברינדור הבא.
  const busyRef = useRef(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [lastSaveFailure, setLastSaveFailure] = useState<WriteFailureReason | null>(null);
  const [sync, setSync] = useState<SyncState>({ status: 'syncing', lastSyncedAt: null });
  // מצב הביטול נשמר בזיכרון בלבד: תמונת המצב שלפני השינוי האחרון.
  const [undoState, setUndoState] = useState<UndoState | null>(null);
  const [revisions, setRevisions] = useState<RevisionState>(INITIAL_REVISIONS);
  // מונה ניסיונות הטעינה: הגדלתו טוענת את הנתונים מחדש לאחר תקלה.
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [unsavedForms, setUnsavedForms] = useState<ReadonlySet<string>>(new Set());

  const showSnapshot = useCallback((snapshot: StudySnapshot | null) => {
    setState({ status: 'ready', snapshot });
    if (snapshot) {
      setSync((current) => ({ ...current, lastSyncedAt: snapshot.syncedAt }));
    }
  }, []);

  useEffect(() => {
    let isActive = true;
    let latestRequest = 0;

    const read = (isInitial: boolean) => {
      latestRequest += 1;
      const request = latestRequest;
      repository.getSnapshot().then(
        (snapshot) => {
          if (!isActive || request !== latestRequest) return;
          showSnapshot(snapshot);
          if (isInitial) setSync((current) => ({ ...current, status: 'connected' }));
        },
        () => {
          if (!isActive || request !== latestRequest) return;
          // נתונים שכבר מוצגים אינם נמחקים בגלל קריאה שנכשלה.
          setState((current) =>
            current.snapshot ? current : { status: 'error', snapshot: null },
          );
          setSync((current) => ({ ...current, status: 'offline' }));
        },
      );
    };

    // המצב ההתחלתי, וכל ניסיון טעינה חוזר (`retryLoad`), מוצגים כ"מסנכרן".
    read(true);
    const unsubscribe = repository.subscribe(() => {
      read(false);
    });
    return () => {
      isActive = false;
      unsubscribe();
    };
  }, [repository, loadAttempt, showSnapshot]);

  // "נשמר בהצלחה" מוצג לזמן קצר, ואחריו "מחובר".
  useEffect(() => {
    if (sync.status !== 'saved') return;
    const timer = window.setTimeout(() => {
      setSync((current) => (current.status === 'saved' ? { ...current, status: 'connected' } : current));
    }, SAVED_STATUS_MS);
    return () => {
      window.clearTimeout(timer);
    };
  }, [sync.status]);

  const retryLoad = useCallback(() => {
    setState({ status: 'loading', snapshot: null });
    setSync((current) => ({ ...current, status: 'syncing' }));
    setLoadAttempt((attempt) => attempt + 1);
  }, []);

  const refresh = useCallback(async () => {
    setSync((current) => ({ ...current, status: 'syncing' }));
    try {
      await repository.refresh();
      showSnapshot(await repository.getSnapshot());
      setSync((current) => ({ ...current, status: 'connected' }));
    } catch {
      setSync((current) => ({ ...current, status: 'offline' }));
    }
  }, [repository, showSnapshot]);

  // מצב הרשת של הדפדפן: ניתוק מוצג מיד, וכשהחיבור חוזר הנתונים נקראים מחדש.
  useEffect(() => {
    if (isLocal) return;
    const handleOffline = () => {
      setSync((current) => ({ ...current, status: 'offline' }));
    };
    const handleOnline = () => {
      void refresh();
    };
    window.addEventListener('offline', handleOffline);
    window.addEventListener('online', handleOnline);
    return () => {
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('online', handleOnline);
    };
  }, [isLocal, refresh]);

  /** מסמן פעולה בעיצומה. מחזיר `false` אם כבר מתבצעת פעולה. */
  const begin = useCallback(() => {
    if (busyRef.current) return false;
    busyRef.current = true;
    setIsBusy(true);
    return true;
  }, []);

  const end = useCallback(() => {
    busyRef.current = false;
    setIsBusy(false);
  }, []);

  const runLocalAction = useCallback(
    async (action: () => Promise<void>, failureMessage: string): Promise<boolean> => {
      if (!begin()) return false;
      setActionError(null);
      try {
        await action();
        return true;
      } catch {
        setActionError(failureMessage);
        return false;
      } finally {
        end();
      }
    },
    [begin, end],
  );

  const resetLocalChanges = useCallback(() => {
    setUndoState(null);
    setRevisions(cleanRevision);
  }, []);

  const loadDemoData = useCallback(async () => {
    if (!isLocalRepository(repository)) return;
    await runLocalAction(async () => {
      await loadDemoDataIntoRepository(repository);
      resetLocalChanges();
    }, 'טעינת נתוני ההדגמה נכשלה. אפשר לנסות שוב.');
  }, [repository, runLocalAction, resetLocalChanges]);

  const clearData = useCallback(async () => {
    if (!isLocalRepository(repository)) return;
    await runLocalAction(async () => {
      await repository.clear();
      resetLocalChanges();
    }, 'ניקוי הנתונים נכשל. אפשר לנסות שוב.');
  }, [repository, runLocalAction, resetLocalChanges]);

  /**
   * שמירה דרך המאגר. ההצלחה מוחזרת רק לאחר אישור המאגר ולאחר שתמונת המצב העדכנית
   * הוצגה. בנתונים מקומיים נשמר המצב שלפני השינוי לצורך ביטול.
   */
  const save = useCallback(
    async (
      description: string,
      write: () => Promise<Readonly<Record<string, string>>>,
    ): Promise<SaveOutcome> => {
      if (!begin()) return { ok: false, reason: 'busy' };
      setLastSaveFailure(null);
      // הדפדפן מדווח שאין רשת: השמירה אינה נשלחת, והמשתמש מקבל תשובה מיד במקום
      // להמתין לניסיונות החוזרים של הספרייה. תוכן הטופס נשאר.
      if (!isLocal && !navigator.onLine) {
        setLastSaveFailure('network');
        setSync((current) => ({ ...current, status: 'offline' }));
        end();
        return { ok: false, reason: 'network' };
      }
      setSync((current) => ({ ...current, status: 'syncing' }));
      try {
        let createdIds: Readonly<Record<string, string>>;
        let before: StudyDataset | null = null;
        try {
          if (isLocal) before = await repository.getDataset();
          createdIds = await write();
        } catch (error) {
          const reason = toWriteFailureReason(error);
          setLastSaveFailure(reason);
          setSync((current) => ({
            ...current,
            status: reason === 'network' ? 'offline' : 'save_error',
          }));
          if (RELOADING_FAILURES.has(reason)) {
            // המאגר טען את הגרסה העדכנית; הטפסים שומרים את מה שהמשתמש הזין.
            await repository.getSnapshot().then(showSnapshot, () => undefined);
          }
          return { ok: false, reason };
        }

        // השמירה אושרה. קריאת תמונת המצב העדכנית אינה משנה את התוצאה: אם נכשלה,
        // הנתונים המוצגים נשארים והרענון הבא יביא את הגרסה השמורה.
        await repository.getSnapshot().then(showSnapshot, () => undefined);
        if (isLocal) {
          setUndoState({
            description,
            before,
            beforeRevision: revisions.active,
            beforeChangeCount: revisions.changeCount,
          });
          setRevisions(changedRevision);
        }
        setSync((current) => ({ ...current, status: 'saved' }));
        return { ok: true, createdIds };
      } finally {
        end();
      }
    },
    [begin, end, isLocal, repository, revisions, showSnapshot],
  );

  const applyChanges = useCallback(
    (changes: DatasetChanges, description: string) =>
      save(description, async () => {
        const receipt = await repository.save(plan(changes));
        return receipt.createdIds;
      }),
    [repository, save],
  );

  const importChanges = useCallback(
    (changes: DatasetChanges, description: string) =>
      save(description, async () => {
        if (isLocalRepository(repository)) {
          // ייבוא מקומי: מקור הנתונים מסומן כ"מיובא"; כאשר אין נתונים – מערך ריק.
          const current = await repository.getDataset();
          // השלמת מידע לנבדקים קיימים: כל רשומה מתעדכנת רק בגרסה שממנה התחילה
          // הבדיקה, בדיוק כמו בשמירה למסד הנתונים.
          const expected = Object.entries(changes.expectedVersions ?? {});
          if (expected.length > 0) {
            const snapshot = await repository.getSnapshot();
            for (const [id, version] of expected) {
              if (snapshot?.versions[id] !== version) throw new WriteError('conflict', id);
            }
          }
          if (current) {
            await repository.applyChanges(changes);
          } else {
            const empty = createEmptyDataset(toIsoDate(new Date()), 'imported');
            await repository.replaceDataset(applyDatasetChanges(empty, changes));
          }
          return {};
        }
        // מסד הנתונים: רשומות חדשות, ועדכונים מול הגרסה שממנה התחילה הבדיקה – כולם או
        // אף אחד. מקור הנתונים של המחקר אינו משתנה.
        const { origin: _origin, ...records } = changes;
        const receipt = await repository.save(plan(records));
        return receipt.createdIds;
      }),
    [repository, save],
  );

  const restoreDataset = useCallback(
    async (dataset: StudyDataset, description: string) => {
      if (!isLocalRepository(repository)) return false;
      const before = await repository.getDataset();
      const restored = await runLocalAction(async () => {
        await repository.replaceDataset(dataset);
      }, 'שחזור הגיבוי נכשל. הנתונים לא השתנו.');
      if (restored) {
        setUndoState({
          description,
          before,
          beforeRevision: revisions.active,
          beforeChangeCount: revisions.changeCount,
        });
        // המערך המשוחזר זהה לקובץ שבידי המשתמש, ולכן אין בו שינויים שלא יוצאו.
        setRevisions(cleanRevision);
      }
      return restored;
    },
    [repository, runLocalAction, revisions],
  );

  const undoLastChange = useCallback(async () => {
    if (!undoState || !isLocalRepository(repository)) return;
    await runLocalAction(async () => {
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
  }, [repository, runLocalAction, undoState]);

  const markExported = useCallback(() => {
    setRevisions((latest) => ({ ...latest, exported: [...latest.exported, latest.active] }));
  }, []);

  const reportUnsavedForm = useCallback((formId: string, isDirty: boolean) => {
    setUnsavedForms((current) => {
      if (current.has(formId) === isDirty) return current;
      const next = new Set(current);
      if (isDirty) next.add(formId);
      else next.delete(formId);
      return next;
    });
  }, []);

  const dataset = state.snapshot?.dataset ?? null;
  const localChangeCount = isLocal ? revisions.changeCount : 0;
  const hasUnexportedChanges =
    isLocal && dataset !== null && !revisions.exported.includes(revisions.active);
  const hasUnsavedWork = unsavedForms.size > 0 || isBusy;
  // אזהרה לפני סגירת העמוד: שינויים מקומיים שלא יוצאו, טופס שלא נשמר, או שמירה בעיצומה.
  useBeforeUnloadWarning(hasUnexportedChanges || hasUnsavedWork);

  const lastChange = isLocal ? (undoState?.description ?? null) : null;

  const getRecordHistory = useCallback(
    (entity: WriteEntity, id: string): Promise<RecordHistory> =>
      repository.getRecordHistory(entity, id),
    [repository],
  );

  const value = useMemo<StudyDataContextValue>(
    () => ({
      status: state.status,
      dataset,
      versions: state.snapshot?.versions ?? NO_VERSIONS,
      researcherCodes: state.snapshot?.researcherCodes ?? null,
      storage: repository.storage,
      sync,
      refresh,
      retryLoad,
      isBusy,
      actionError,
      lastSaveFailure,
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
      reportUnsavedForm,
      hasUnsavedWork,
      getRecordHistory,
    }),
    [
      state,
      dataset,
      repository.storage,
      sync,
      refresh,
      retryLoad,
      isBusy,
      actionError,
      lastSaveFailure,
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
      reportUnsavedForm,
      hasUnsavedWork,
      getRecordHistory,
    ],
  );

  return <StudyDataContext value={value}>{children}</StudyDataContext>;
}
