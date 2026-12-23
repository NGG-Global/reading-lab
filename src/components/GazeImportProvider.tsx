import { useCallback, useMemo, useRef, useState, type ReactNode } from 'react';
import { GazeImportContext, type GazeImportValue, type InspectionRequest } from '../hooks/gazeImportContext';
import { useReportUnsaved } from '../hooks/useReportUnsaved';
import { useStudyData } from '../hooks/useStudyData';
import type {
  AnalysisMeasurementSource,
  GazeCoordinateVerification,
  GazeImportSettings,
  GazeSectionReview,
  PupilReferenceConfirmation,
} from '../models';
import {
  createRunOverrides,
  persistedReviewLookup,
  recordCdiChange,
  recordChoiceChange,
  recordConfirmationChange,
  recordReviewBase,
  recordSettingsChange,
  recordVerificationChange,
  resolveRunState,
  runRecordsOf,
  type RunOverrides,
} from '../services/analysisRuns';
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

function hasOverrides(overrides: RunOverrides): boolean {
  return (
    overrides.runBaseVersion !== null ||
    Object.keys(overrides.units).length > 0 ||
    Object.keys(overrides.fixationColumns).length > 0 ||
    Object.keys(overrides.metricsColumns).length > 0 ||
    overrides.cdiScoringVerified !== null ||
    Object.values(overrides.labels).some((entries) => Object.keys(entries).length > 0) ||
    Object.keys(overrides.confirmations).length > 0 ||
    Object.keys(overrides.verifications).length > 0 ||
    Object.keys(overrides.choices).length > 0
  );
}

/**
 * מחזיק את ייבוא נתוני המבט של הביקור. הרכיב יושב מתחת ל-`ResearchApp`, ולכן הכול נמחק
 * ביציאה מהמערכת, בהחלפת מחקר ובטעינה מחדש. אין כאן כתיבה לאחסון הדפדפן ואין בקשת רשת:
 * שמירה בריצת ניתוח נעשית בכרטיס הריצה, דרך `applyChanges`.
 */
export function GazeImportProvider({ children }: { children: ReactNode }) {
  const { dataset, versions } = useStudyData();
  const [files, setFiles] = useState<readonly GazeSourceFile[]>([]);
  const [localSettings, setLocalSettings] = useState<GazeImportSettings>(createGazeSettings);
  const [reviews, setReviewState] = useState<Readonly<Record<string, GazeSectionReview>>>({});
  const [localSelections, setLocalSelections] = useState<Readonly<Record<string, string>>>({});
  const [localCdi, setLocalCdi] = useState(false);
  const [pupilGroups, setPupilGroups] = useState<readonly PupilExportGroup[]>([]);
  const [localConfirmations, setLocalConfirmations] = useState<
    Readonly<Record<string, PupilReferenceConfirmation>>
  >({});
  const [localSource, setLocalSource] = useState<AnalysisMeasurementSource>('pupil_aoi');
  const [localVerifications, setLocalVerifications] = useState<
    Readonly<Record<string, GazeCoordinateVerification>>
  >({});
  const [activeRunId, setActiveRunId] = useState<string | null>(null);
  const [overrides, setOverrides] = useState<RunOverrides>(createRunOverrides);
  // הרשימות העדכניות, כדי שהוספה של כמה קבצים ברצף תזהה כפילות גם לפני רינדור נוסף.
  const filesRef = useRef<readonly GazeSourceFile[]>(files);
  const groupsRef = useRef<readonly PupilExportGroup[]>(pupilGroups);

  const runRecords = useMemo(
    () => (activeRunId === null || dataset === null ? null : runRecordsOf(dataset, activeRunId)),
    [activeRunId, dataset],
  );
  const effectiveRun = useMemo(
    () => (runRecords === null ? null : resolveRunState(runRecords, overrides, files, pupilGroups)),
    [runRecords, overrides, files, pupilGroups],
  );
  const persistedReviews = useMemo(
    () => (runRecords === null || dataset === null ? undefined : persistedReviewLookup(dataset, runRecords)),
    [runRecords, dataset],
  );

  const settings = effectiveRun?.settings ?? localSettings;
  const referenceConfirmations = effectiveRun?.confirmations ?? localConfirmations;
  const measurementSource = runRecords?.run.measurementSource ?? localSource;
  const coordinateVerifications = effectiveRun?.verifications ?? localVerifications;
  const sessionSelections = effectiveRun?.sessionSelections ?? localSelections;
  const cdiScoringVerified = effectiveRun?.cdiScoringVerified ?? localCdi;
  const hasRunChanges = runRecords !== null && (hasOverrides(overrides) || Object.keys(reviews).length > 0);
  useReportUnsaved(hasRunChanges);

  const dropReviews = useCallback((keep: (key: string) => boolean) => {
    setReviewState((current) => Object.fromEntries(Object.entries(current).filter(([key]) => keep(key))));
    setOverrides((current) => ({
      ...current,
      reviews: Object.fromEntries(Object.entries(current.reviews).filter(([key]) => keep(key))),
    }));
  }, []);

  const addFile = useCallback((file: GazeSourceFile) => {
    const outcome = addGazeFile(filesRef.current, file, pupilFileShas(groupsRef.current));
    if (outcome.status === 'added') {
      filesRef.current = outcome.files;
      setFiles(outcome.files);
    }
    return outcome;
  }, []);

  const removeFile = useCallback(
    (sha256: string) => {
      const next = filesRef.current.filter((file) => file.sha256 !== sha256);
      filesRef.current = next;
      setFiles(next);
      dropReviews((key) => !belongsToFile(key, sha256));
    },
    [dropReviews],
  );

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

  const removePupilGroup = useCallback(
    (groupId: string) => {
      const group = groupsRef.current.find((entry) => entry.id === groupId);
      const next = groupsRef.current.filter((entry) => entry.id !== groupId);
      groupsRef.current = next;
      setPupilGroups(next);
      setLocalConfirmations((current) =>
        Object.fromEntries(Object.entries(current).filter(([key]) => key !== groupId)),
      );
      setLocalVerifications((current) =>
        Object.fromEntries(Object.entries(current).filter(([key]) => key !== groupId)),
      );
      setOverrides((current) => ({
        ...current,
        confirmations: Object.fromEntries(Object.entries(current.confirmations).filter(([key]) => key !== groupId)),
        verifications: Object.fromEntries(Object.entries(current.verifications).filter(([key]) => key !== groupId)),
      }));
      const shas = (group === undefined ? [] : usableFiles(group, 'fixations')).flatMap((file) =>
        file.sha256 === null ? [] : [file.sha256],
      );
      dropReviews((key) => !shas.some((sha) => belongsToFile(key, sha)));
    },
    [dropReviews],
  );

  const confirmReference = useCallback(
    (groupId: string, confirmation: PupilReferenceConfirmation | null) => {
      if (runRecords !== null) {
        setOverrides((current) => recordConfirmationChange(current, groupId, confirmation, runRecords, versions));
        return;
      }
      setLocalConfirmations((current) => {
        const next = Object.fromEntries(Object.entries(current).filter(([key]) => key !== groupId));
        return confirmation === null ? next : { ...next, [groupId]: confirmation };
      });
    },
    [runRecords, versions],
  );

  const verifyCoordinates = useCallback(
    (groupId: string, verification: GazeCoordinateVerification | null) => {
      if (runRecords !== null) {
        setOverrides((current) => recordVerificationChange(current, groupId, verification, runRecords, versions));
        return;
      }
      setLocalVerifications((current) => {
        const next = Object.fromEntries(Object.entries(current).filter(([key]) => key !== groupId));
        return verification === null ? next : { ...next, [groupId]: verification };
      });
    },
    [runRecords, versions],
  );

  const updateSettings = useCallback(
    (update: (current: GazeImportSettings) => GazeImportSettings) => {
      if (runRecords !== null && effectiveRun !== null) {
        const before = effectiveRun.settings;
        const after = update(before);
        setOverrides((current) => recordSettingsChange(current, before, after, runRecords, versions));
        return;
      }
      setLocalSettings(update);
    },
    [runRecords, effectiveRun, versions],
  );

  const setReviews = useCallback(
    (update: (current: Readonly<Record<string, GazeSectionReview>>) => Record<string, GazeSectionReview>) => {
      if (runRecords === null) {
        setReviewState(update);
        return;
      }
      const next = update(reviews);
      // סקירה ששונתה מקומית אינה עוד ההחלטה השמורה: הבסיס שלה נרשם לשמירה בגרסה הנכונה.
      const changed: Record<string, GazeSectionReview> = {};
      for (const [key, review] of Object.entries(next)) {
        changed[key] = review === reviews[key] ? review : { ...review, persisted: null };
      }
      setReviewState(changed);
      setOverrides((current) => {
        let result = current;
        for (const key of Object.keys(changed)) {
          if (changed[key] === reviews[key]) continue;
          result = recordReviewBase(result, key, persistedReviews?.(key)?.persisted?.id ?? null, versions);
        }
        return result;
      });
    },
    [runRecords, reviews, persistedReviews, versions],
  );

  const selectSession = useCallback(
    (childId: string, sessionId: string | null) => {
      if (runRecords !== null) {
        setOverrides((current) => recordChoiceChange(current, childId, sessionId, runRecords, versions));
        return;
      }
      setLocalSelections((current) => {
        const next = Object.fromEntries(Object.entries(current).filter(([key]) => key !== childId));
        return sessionId === null ? next : { ...next, [childId]: sessionId };
      });
    },
    [runRecords, versions],
  );

  const setCdiScoringVerified = useCallback(
    (verified: boolean) => {
      if (runRecords !== null) {
        setOverrides((current) => recordCdiChange(current, verified, runRecords, versions));
        return;
      }
      setLocalCdi(verified);
    },
    [runRecords, versions],
  );

  const resetRunState = useCallback(() => {
    setOverrides(createRunOverrides());
    setReviewState({});
  }, []);

  const openRun = useCallback(
    (runId: string) => {
      resetRunState();
      setActiveRunId(runId);
    },
    [resetRunState],
  );

  const enterCreatedRun = useCallback(
    (runId: string) => {
      // ההחלטות המקומיות נשארות כשינויים שעדיין לא נשמרו; אין להן החלטה שמורה קודמת.
      setOverrides({
        ...createRunOverrides(),
        reviews: Object.fromEntries(Object.keys(reviews).map((key) => [key, { baseId: null, baseVersion: null }])),
      });
      setActiveRunId(runId);
    },
    [reviews],
  );

  const closeRun = useCallback(() => {
    if (effectiveRun !== null) {
      setLocalSettings(effectiveRun.settings);
      setLocalConfirmations(effectiveRun.confirmations);
      // האימותים ממשיכים כאימותים מקומיים: הרשומות השמורות נשארות בריצה בלבד.
      setLocalVerifications(
        Object.fromEntries(
          Object.entries(effectiveRun.verifications).map(([key, entry]) => [key, { ...entry, recordId: null }]),
        ),
      );
      setLocalSource(measurementSource);
      setLocalSelections(effectiveRun.sessionSelections);
      setLocalCdi(effectiveRun.cdiScoringVerified);
    }
    resetRunState();
    setActiveRunId(null);
  }, [effectiveRun, measurementSource, resetRunState]);

  const markRunSaved = useCallback((keptReviewKeys: readonly string[]) => {
    const keep = new Set(keptReviewKeys);
    setReviewState((current) => Object.fromEntries(Object.entries(current).filter(([key]) => keep.has(key))));
    setOverrides((current) => ({
      ...createRunOverrides(),
      reviews: Object.fromEntries(Object.entries(current.reviews).filter(([key]) => keep.has(key))),
    }));
  }, []);

  const [inspectionRequest, requestInspection] = useState<InspectionRequest | null>(null);

  const clear = useCallback(() => {
    requestInspection(null);
    filesRef.current = [];
    setFiles([]);
    groupsRef.current = [];
    setPupilGroups([]);
    setLocalConfirmations({});
    setLocalSettings(createGazeSettings());
    setReviewState({});
    setLocalSelections({});
    setLocalCdi(false);
    setLocalSource('pupil_aoi');
    setLocalVerifications({});
    setOverrides(createRunOverrides());
    setActiveRunId(null);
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
      measurementSource,
      setMeasurementSource: setLocalSource,
      coordinateVerifications,
      verifyCoordinates,
      inspectionRequest,
      requestInspection,
      updateSettings,
      setReviews,
      sessionSelections,
      selectSession,
      cdiScoringVerified,
      setCdiScoringVerified,
      clear,
      activeRun: runRecords?.run ?? null,
      runRecords,
      runOverrides: overrides,
      effectiveRun,
      persistedReviews,
      hasRunChanges,
      openRun,
      enterCreatedRun,
      closeRun,
      discardRunChanges: resetRunState,
      markRunSaved,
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
      measurementSource,
      coordinateVerifications,
      verifyCoordinates,
      inspectionRequest,
      updateSettings,
      setReviews,
      sessionSelections,
      selectSession,
      cdiScoringVerified,
      setCdiScoringVerified,
      clear,
      runRecords,
      overrides,
      effectiveRun,
      persistedReviews,
      hasRunChanges,
      openRun,
      enterCreatedRun,
      closeRun,
      resetRunState,
      markRunSaved,
    ],
  );
  return <GazeImportContext value={value}>{children}</GazeImportContext>;
}
