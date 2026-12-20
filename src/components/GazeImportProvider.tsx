import { useCallback, useMemo, useRef, useState, type ReactNode } from 'react';
import { GazeImportContext, type GazeImportValue } from '../hooks/gazeImportContext';
import type { GazeImportSettings, GazeSectionReview } from '../models';
import { addGazeFile, createGazeSettings, type GazeSourceFile } from '../services/gazeImport';

/** האם מפתח מקטע שייך לקובץ (המפתח הוא מערך JSON שהאיבר הראשון בו הוא גיבוב הקובץ). */
function belongsToFile(sectionKey: string, sha256: string): boolean {
  try {
    const parsed: unknown = JSON.parse(sectionKey);
    return Array.isArray(parsed) && parsed[0] === sha256;
  } catch {
    return false;
  }
}

/**
 * מחזיק את ייבוא נתוני המבט של הביקור. הרכיב יושב מתחת ל-`ResearchApp`, ולכן הכול נמחק
 * ביציאה מהמערכת, בהחלפת מחקר ובטעינה מחדש. אין כאן כתיבה לאחסון הדפדפן ואין בקשת רשת.
 */
export function GazeImportProvider({ children }: { children: ReactNode }) {
  const [files, setFiles] = useState<readonly GazeSourceFile[]>([]);
  const [settings, setSettings] = useState<GazeImportSettings>(createGazeSettings);
  const [reviews, setReviewState] = useState<Readonly<Record<string, GazeSectionReview>>>({});
  const [sessionSelections, setSessionSelections] = useState<Readonly<Record<string, string>>>({});
  const [cdiScoringVerified, setCdiScoringVerified] = useState(false);
  // הרשימה העדכנית, כדי שהוספה של כמה קבצים ברצף תזהה כפילות גם לפני רינדור נוסף.
  const filesRef = useRef<readonly GazeSourceFile[]>(files);

  const addFile = useCallback((file: GazeSourceFile) => {
    const outcome = addGazeFile(filesRef.current, file);
    if (outcome.status === 'added') {
      filesRef.current = outcome.files;
      setFiles(outcome.files);
    }
    return outcome;
  }, []);

  const removeFile = useCallback((sha256: string) => {
    const next = filesRef.current.filter((file) => file.sha256 !== sha256);
    filesRef.current = next;
    setFiles(next);
    setReviewState((current) =>
      Object.fromEntries(Object.entries(current).filter(([key]) => !belongsToFile(key, sha256))),
    );
  }, []);

  const updateSettings = useCallback((update: (current: GazeImportSettings) => GazeImportSettings) => {
    setSettings(update);
  }, []);

  const setReviews = useCallback(
    (update: (current: Readonly<Record<string, GazeSectionReview>>) => Record<string, GazeSectionReview>) => {
      setReviewState(update);
    },
    [],
  );

  const selectSession = useCallback((childId: string, sessionId: string | null) => {
    setSessionSelections((current) => {
      const next = Object.fromEntries(Object.entries(current).filter(([key]) => key !== childId));
      return sessionId === null ? next : { ...next, [childId]: sessionId };
    });
  }, []);

  const clear = useCallback(() => {
    filesRef.current = [];
    setFiles([]);
    setSettings(createGazeSettings());
    setReviewState({});
    setSessionSelections({});
    setCdiScoringVerified(false);
  }, []);

  const value = useMemo<GazeImportValue>(
    () => ({
      files,
      settings,
      reviews,
      addFile,
      removeFile,
      updateSettings,
      setReviews,
      sessionSelections,
      selectSession,
      cdiScoringVerified,
      setCdiScoringVerified,
      clear,
    }),
    [
      files,
      settings,
      reviews,
      addFile,
      removeFile,
      updateSettings,
      setReviews,
      sessionSelections,
      selectSession,
      cdiScoringVerified,
      clear,
    ],
  );
  return <GazeImportContext value={value}>{children}</GazeImportContext>;
}
