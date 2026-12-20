import { useCallback, useMemo, useRef, useState, type ReactNode } from 'react';
import { GazeImportContext, type GazeImportValue } from '../hooks/gazeImportContext';
import type { GazeImportSettings, GazeSectionReview, PupilReferenceConfirmation } from '../models';
import { addGazeFile, createGazeSettings, type GazeSourceFile } from '../services/gazeImport';
import { addPupilGroups as addGroups, pupilFileShas, usableFiles, type PupilExportGroup } from '../services/pupilExport';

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
  const [pupilGroups, setPupilGroups] = useState<readonly PupilExportGroup[]>([]);
  const [referenceConfirmations, setReferenceConfirmations] = useState<
    Readonly<Record<string, PupilReferenceConfirmation>>
  >({});
  // הרשימות העדכניות, כדי שהוספה של כמה קבצים ברצף תזהה כפילות גם לפני רינדור נוסף.
  const filesRef = useRef<readonly GazeSourceFile[]>(files);
  const groupsRef = useRef<readonly PupilExportGroup[]>(pupilGroups);

  const addFile = useCallback((file: GazeSourceFile) => {
    const outcome = addGazeFile(filesRef.current, file, pupilFileShas(groupsRef.current));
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

  const addPupilGroups = useCallback((candidates: readonly PupilExportGroup[]) => {
    const result = addGroups(
      groupsRef.current,
      new Set(filesRef.current.map((file) => file.sha256)),
      candidates,
    );
    groupsRef.current = result.groups;
    setPupilGroups(result.groups);
    return result.outcomes;
  }, []);

  const removePupilGroup = useCallback((groupId: string) => {
    const group = groupsRef.current.find((entry) => entry.id === groupId);
    const next = groupsRef.current.filter((entry) => entry.id !== groupId);
    groupsRef.current = next;
    setPupilGroups(next);
    setReferenceConfirmations((current) =>
      Object.fromEntries(Object.entries(current).filter(([key]) => key !== groupId)),
    );
    const shas = (group === undefined ? [] : usableFiles(group, 'fixations')).flatMap((file) =>
      file.sha256 === null ? [] : [file.sha256],
    );
    setReviewState((current) =>
      Object.fromEntries(Object.entries(current).filter(([key]) => !shas.some((sha) => belongsToFile(key, sha)))),
    );
  }, []);

  const confirmReference = useCallback((groupId: string, confirmation: PupilReferenceConfirmation | null) => {
    setReferenceConfirmations((current) => {
      const next = Object.fromEntries(Object.entries(current).filter(([key]) => key !== groupId));
      return confirmation === null ? next : { ...next, [groupId]: confirmation };
    });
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
    groupsRef.current = [];
    setPupilGroups([]);
    setReferenceConfirmations({});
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
      pupilGroups,
      addPupilGroups,
      removePupilGroup,
      referenceConfirmations,
      confirmReference,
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
      pupilGroups,
      addPupilGroups,
      removePupilGroup,
      referenceConfirmations,
      confirmReference,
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
