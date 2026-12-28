import type {
  AnalysisAoiVersion,
  AnalysisCoordinateVerification,
  AnalysisExportRecord,
  AnalysisLabelAssignment,
  AnalysisLabelKind,
  AnalysisLabelValue,
  AnalysisMeasurementSource,
  AnalysisReferenceConfirmation,
  AnalysisRun,
  AnalysisSectionReview,
  AnalysisSessionChoice,
  AnalysisSourceFile,
  AnalysisSourceFileKind,
  AnalysisSpecVersion,
  AoiMetricsField,
  ApprovalPart,
  DatasetChanges,
  FixationField,
  GazeCoordinateVerification,
  GazeImportSettings,
  GazeLabelAssignment,
  GazeSectionReview,
  GazeTimeUnit,
  OnReferenceAssignment,
  PupilLabelAssignment,
  PupilReferenceConfirmation,
  RecordVersions,
  RunCodeIssue,
  SavedSectionStatus,
  SectionSaveBlocker,
  StudyDataset,
} from '../models';
import { toIsoDate } from '../utils/dates';
import { sha256Text } from '../utils/sha256';
import { excludeArchived } from './archive';
import {
  AOI_VERSION_PATTERN,
  collectGazeValues,
  createGazeSettings,
  type GazeAnalysis,
  type GazeSectionSummary,
  type GazeSourceFile,
} from './gazeImport';
import { createIdAllocator } from './ids';
import {
  aoiReferenceOf,
  applicableVerification,
  findIntactApprovedSet,
  localAoiLabel,
  localConfigurationDigest,
  localContextDigest,
  verificationSubjectOf,
} from './localMeasurement';
import { isChild } from './participants';
import type { CountableSection } from './printAttention';
import { analyzePupilGroup, usableFiles, type PupilExportGroup } from './pupilExport';
import {
  changedParts,
  contextDigest,
  genericConfigurationDigest,
  pupilConfigurationDigest,
} from './sectionDigests';

/*
 * ריצת ניתוח שמורה (שלב 14). פונקציות טהורות בלבד.
 *
 * ריצה היא שכבת ההחלטות השמורה של הכנת הניתוח. הקבצים עצמם אינם חלק ממנה: חוקר/ת שחוזר/ת
 * לעבודה פותח/ת אותם ממאגר הקבצים (שלב 18C) או בוחר/ת אותם שוב מהמכשיר, והמערכת מזהה
 * אותם לפי גיבוב התוכן. כל החלטה שמורה
 * על מקטע נבדקת מחדש בכל חישוב:
 *
 * - הקבצים נטענו: ההקשר, ההגדרות, שורות הקיבוע כפי שפורשו והסכומים מחושבים מחדש
 *   ומושווים לטביעות השמורות (`verified`).
 * - הקבצים לא נטענו: ההקשר וההגדרות מחושבים מחדש ממערך הנתונים ומהריצה השמורה בלבד,
 *   והסכומים השמורים משמשים לחישוב (`stored`). את שורות הקיבוע עצמן אי אפשר לאמת בלי
 *   הקבצים, וכך זה מוצג.
 *
 * שינוי של הקשר (סיווג ההקלטה, תמונת הייחוס, גרסת ה-AOI), של ההגדרות או של הנתונים
 * הופך את האישור ללא תקף (`outdated`) עד לאישור מחדש במפורש. טביעה שמורה אינה מתעדכנת
 * לעולם מעצמה.
 *
 * שינויים מקומיים שעדיין לא נשמרו נשמרים כ"עקיפות", כל אחת עם הגרסה של הרשומה השמורה
 * שעליה התבססה. שינוי של אותה רשומה בידי אחר/ת בינתיים הופך את הטיוטה ללא עדכנית,
 * והשמירה מושבתת עד לטעינת הגרסה העדכנית.
 */

export const ANALYSIS_SPEC_VERSION: AnalysisSpecVersion = 'daniel-test-analysis-1';

/** קוד ריצה: אות או ספרה, ואחריהם עד 39 תווים מתוך אותיות, ספרות, נקודה, קו תחתון ומקף. */
export const ANALYSIS_RUN_CODE_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$/;

type UnitKey = 'durationUnit' | 'startUnit' | 'metricsUnit';
const UNIT_KEYS: readonly UnitKey[] = ['durationUnit', 'startUnit', 'metricsUnit'];

/* ---------- רשומות הריצה ---------- */

export interface RunRecords {
  run: AnalysisRun;
  sourceFiles: AnalysisSourceFile[];
  labels: AnalysisLabelAssignment[];
  confirmations: AnalysisReferenceConfirmation[];
  /** כל האימותים של הריצה, כולל אלה שבוטלו. */
  verifications: AnalysisCoordinateVerification[];
  reviews: AnalysisSectionReview[];
  choices: AnalysisSessionChoice[];
  exports: AnalysisExportRecord[];
}

/** הריצות של המחקר: פעילות לפני ארכיון, ובכל קבוצה לפי הקוד. */
export function listRuns(dataset: StudyDataset): AnalysisRun[] {
  return [...dataset.analysisRuns].sort(
    (a, b) =>
      Number(a.archivedOn !== null) - Number(b.archivedOn !== null) ||
      a.code.localeCompare(b.code, 'en', { sensitivity: 'base' }),
  );
}

export function runRecordsOf(dataset: StudyDataset, runId: string): RunRecords | null {
  const run = dataset.analysisRuns.find((entry) => entry.id === runId);
  if (run === undefined) return null;
  const own = <T extends { runId: string }>(list: readonly T[]) => list.filter((entry) => entry.runId === runId);
  return {
    run,
    sourceFiles: own(dataset.analysisSourceFiles),
    labels: own(dataset.analysisLabelAssignments),
    confirmations: own(dataset.analysisReferenceConfirmations),
    verifications: own(dataset.analysisCoordinateVerifications),
    reviews: own(dataset.analysisSectionReviews),
    choices: own(dataset.analysisSessionChoices),
    exports: own(dataset.analysisExports),
  };
}

export function validateRunCode(dataset: StudyDataset, code: string): RunCodeIssue | null {
  if (!ANALYSIS_RUN_CODE_PATTERN.test(code)) return 'run_code_invalid';
  const lower = code.toLowerCase();
  return dataset.analysisRuns.some((run) => run.code.toLowerCase() === lower) ? 'run_code_duplicate' : null;
}

function labelKey(kind: AnalysisLabelKind, sha: string): string {
  return `${kind}:${sha}`;
}

function labelIndex(records: RunRecords): Map<string, AnalysisLabelAssignment> {
  return new Map(records.labels.map((entry) => [labelKey(entry.kind, entry.labelSha256), entry]));
}

/** האימות הפעיל של תיקייה בריצה. מסד הנתונים מאפשר אחד לכל היותר. */
export function activeVerificationOf(records: RunRecords, groupSha256: string | null): AnalysisCoordinateVerification | null {
  return (
    records.verifications.find((entry) => entry.withdrawnBy === null && entry.groupSha256 === groupSha256) ?? null
  );
}

export function toGazeVerification(record: AnalysisCoordinateVerification): GazeCoordinateVerification {
  return {
    groupSha256: record.groupSha256,
    referenceImageId: record.referenceImageId,
    libraryImageSha256: record.libraryImageSha256,
    exportImageSha256: record.exportImageSha256,
    imageWidthPx: record.imageWidthPx,
    imageHeightPx: record.imageHeightPx,
    dimensionBasis: record.dimensionBasis,
    sourceFormat: record.sourceFormat,
    convention: record.convention,
    checks: record.checks,
    knownPoints: record.knownPoints,
    verifiedBy: record.decidedBy,
    verifiedAt: record.decidedAt,
    recordId: record.id,
  };
}

function toVerificationRecord(
  verification: GazeCoordinateVerification,
  id: string,
  runId: string,
  decidedBy: string,
  decidedAt: string,
): AnalysisCoordinateVerification {
  return {
    id,
    runId,
    groupSha256: verification.groupSha256,
    referenceImageId: verification.referenceImageId,
    libraryImageSha256: verification.libraryImageSha256,
    exportImageSha256: verification.exportImageSha256,
    imageWidthPx: verification.imageWidthPx,
    imageHeightPx: verification.imageHeightPx,
    dimensionBasis: verification.dimensionBasis,
    sourceFormat: verification.sourceFormat,
    convention: verification.convention,
    checks: [...verification.checks],
    knownPoints: { ...verification.knownPoints },
    decidedBy,
    decidedAt,
    withdrawnBy: null,
    withdrawnAt: null,
  };
}

/** האימות תקף לתיקייה ולשיוך שלה כפי שיישמרו. אימות אחר אינו נשמר. */
function isSavableVerification(
  dataset: StudyDataset,
  verification: GazeCoordinateVerification,
  imageId: string | null,
  exportImageSha256: string | null,
): boolean {
  const image = dataset.referenceImages.find((entry) => entry.id === imageId) ?? null;
  const subject = verificationSubjectOf(verification.groupSha256, image, exportImageSha256);
  return applicableVerification(verification, subject) !== null;
}

function aoiCodeOf(dataset: StudyDataset, aoiVersionId: string | null): string {
  if (aoiVersionId === null) return '';
  return dataset.analysisAoiVersions.find((entry) => entry.id === aoiVersionId)?.code ?? '';
}

/* ---------- המצב השמור, לפי הקבצים שנטענו ---------- */

const pupilLabelCache = new WeakMap<PupilExportGroup, string[]>();

/** מזהי תוויות ה-AOI של תיקייה. אינם תלויים בשיוך, ולכן נשמרים במטמון לכל תיקייה. */
function pupilLabelIds(group: PupilExportGroup): string[] {
  let ids = pupilLabelCache.get(group);
  if (ids === undefined) {
    ids = [...analyzePupilGroup(group, {}).labels.keys()];
    pupilLabelCache.set(group, ids);
  }
  return ids;
}

function headersOf(files: readonly GazeSourceFile[], kind: GazeSourceFile['kind']): Map<string, string> {
  const bySha = new Map<string, string>();
  for (const file of files) {
    if (file.kind !== kind || file.table === null) continue;
    for (const header of file.table.headers) bySha.set(sha256Text(header), header);
  }
  return bySha;
}

/** עקיפה מקומית של רשומה שמורה: הערך החדש והגרסה שעליה התבסס. */
export interface Override<T> {
  value: T;
  /** הרשומה השמורה בזמן העקיפה. `null` – לא הייתה רשומה. */
  baseId: string | null;
  baseVersion: number | null;
}

/** שינויים מקומיים בריצה שעדיין לא נשמרו. */
export interface RunOverrides {
  /** גרסת רשומת הריצה כשהשתנה לראשונה אחד משדותיה. `null` – לא השתנה. */
  runBaseVersion: number | null;
  units: Partial<Record<UnitKey, GazeTimeUnit | null>>;
  /** שדה → כותרת העמודה; `null` – המיפוי בוטל. */
  fixationColumns: Partial<Record<FixationField, string | null>>;
  metricsColumns: Partial<Record<AoiMetricsField, string | null>>;
  cdiScoringVerified: boolean | null;
  /** לפי סוג התווית ואז לפי ערך התווית כפי שהופיע בקובץ. */
  labels: Partial<Record<AnalysisLabelKind, Record<string, Override<AnalysisLabelValue | null>>>>;
  /** לפי מזהה התיקייה (גיבוב התיקייה). */
  confirmations: Record<string, Override<PupilReferenceConfirmation | null>>;
  /** אימותי קואורדינטות לפי מזהה התיקייה; `null` – האימות בוטל. */
  verifications: Record<string, Override<GazeCoordinateVerification | null>>;
  /** לפי מזהה הילד/ה. */
  choices: Record<string, Override<string | null>>;
  /** הבסיס של כל סקירה מקומית, לפי מפתח המקטע. */
  reviews: Record<string, { baseId: string | null; baseVersion: number | null }>;
}

export function createRunOverrides(): RunOverrides {
  return {
    runBaseVersion: null,
    units: {},
    fixationColumns: {},
    metricsColumns: {},
    cdiScoringVerified: null,
    labels: {},
    confirmations: {},
    verifications: {},
    choices: {},
    reviews: {},
  };
}

/** הערכים בפועל: המצב השמור, ועליו השינויים המקומיים. */
export interface EffectiveRunState {
  settings: GazeImportSettings;
  confirmations: Record<string, PupilReferenceConfirmation>;
  verifications: Record<string, GazeCoordinateVerification>;
  sessionSelections: Record<string, string>;
  cdiScoringVerified: boolean;
  /** שדות שממופים בריצה, אך כותרת העמודה שלהם לא נמצאה בקבצים שנבחרו. */
  unresolvedFields: (FixationField | AoiMetricsField)[];
}

/**
 * מחשב את הערכים בפועל של ריצה: מיפוי העמודות לפי גיבוב הכותרות שבקבצים שנבחרו, שיוך
 * התוויות לפי גיבוב הערכים שבקבצים, אישורי תמונות הייחוס של התיקיות שנבחרו, בחירות
 * המפגשים ואישור שדה ה-CDI-III – ועליהם השינויים המקומיים.
 */
export function resolveRunState(
  records: RunRecords,
  overrides: RunOverrides,
  files: readonly GazeSourceFile[],
  groups: readonly PupilExportGroup[],
): EffectiveRunState {
  const { run } = records;
  const settings = createGazeSettings();
  const unresolved: (FixationField | AoiMetricsField)[] = [];

  for (const key of UNIT_KEYS) {
    settings[key] = key in overrides.units ? (overrides.units[key] ?? null) : run[key];
  }
  const resolveColumns = <F extends string>(
    stored: Partial<Record<F, string>>,
    local: Partial<Record<F, string | null>>,
    headers: Map<string, string>,
  ): Partial<Record<F, string>> => {
    const result: Partial<Record<F, string>> = {};
    const fields = new Set<F>([...(Object.keys(stored) as F[]), ...(Object.keys(local) as F[])]);
    for (const field of fields) {
      if (field in local) {
        const header = local[field];
        if (header !== null && header !== undefined) result[field] = header;
        continue;
      }
      const sha = stored[field];
      if (sha === undefined) continue;
      const header = headers.get(sha);
      if (header === undefined) unresolved.push(field as unknown as FixationField);
      else result[field] = header;
    }
    return result;
  };
  settings.fixationColumns = resolveColumns(run.fixationColumns, overrides.fixationColumns, headersOf(files, 'fixations'));
  settings.metricsColumns = resolveColumns(run.metricsColumns, overrides.metricsColumns, headersOf(files, 'aoi_metrics'));

  // ערכי התוויות שבקבצים, לפי המיפוי בפועל, כדי לשייך אליהם את השיוך השמור לפי גיבוב.
  const { labelValues, onReferenceValues } = collectGazeValues(files, settings);
  const stored = labelIndex(records);
  const resolveLabels = <V extends AnalysisLabelValue>(
    kind: AnalysisLabelKind,
    values: Iterable<string>,
  ): Record<string, V> => {
    const result: Record<string, V> = {};
    const local = overrides.labels[kind] ?? {};
    for (const value of new Set([...values, ...Object.keys(local)])) {
      const override = local[value];
      const assignment =
        override !== undefined ? override.value : (stored.get(labelKey(kind, sha256Text(value)))?.assignment ?? null);
      if (assignment !== null) result[value] = assignment as V;
    }
    return result;
  };
  settings.labelAssignments = resolveLabels<GazeLabelAssignment>(
    'generic_aoi_label',
    labelValues.map((entry) => entry.value),
  );
  settings.onReferenceAssignments = resolveLabels<OnReferenceAssignment>(
    'generic_on_reference',
    onReferenceValues.map((entry) => entry.value),
  );
  settings.pupilLabelAssignments = resolveLabels<PupilLabelAssignment>(
    'pupil_aoi_label',
    groups.flatMap(pupilLabelIds),
  );

  const confirmations: Record<string, PupilReferenceConfirmation> = {};
  for (const group of groups) {
    const override = overrides.confirmations[group.id];
    if (override !== undefined) {
      if (override.value !== null) confirmations[group.id] = override.value;
      continue;
    }
    const saved = records.confirmations.find((entry) => entry.groupSha256 === group.id);
    if (saved?.referenceImageId != null && saved.basis !== null) {
      confirmations[group.id] = { imageId: saved.referenceImageId, basis: saved.basis, confirmedBy: saved.decidedBy };
    }
  }

  const verifications: Record<string, GazeCoordinateVerification> = {};
  for (const group of groups) {
    const override = overrides.verifications[group.id];
    const active = activeVerificationOf(records, group.id);
    const value = override !== undefined ? override.value : active === null ? null : toGazeVerification(active);
    if (value !== null) verifications[group.id] = value;
  }

  const sessionSelections: Record<string, string> = {};
  for (const choice of records.choices) {
    if (choice.sessionId !== null) sessionSelections[choice.childId] = choice.sessionId;
  }
  for (const [childId, override] of Object.entries(overrides.choices)) {
    if (override.value === null) delete sessionSelections[childId];
    else sessionSelections[childId] = override.value;
  }

  return {
    settings,
    confirmations,
    verifications,
    sessionSelections,
    cdiScoringVerified: overrides.cdiScoringVerified ?? run.cdiScoringVerified,
    unresolvedFields: [...new Set(unresolved)],
  };
}

/* ---------- רישום שינויים מקומיים ---------- */

function baseOf(id: string | null, versions: RecordVersions): { baseId: string | null; baseVersion: number | null } {
  return id === null ? { baseId: null, baseVersion: null } : { baseId: id, baseVersion: versions[id] ?? null };
}

function withRunBase(overrides: RunOverrides, records: RunRecords, versions: RecordVersions): RunOverrides {
  return overrides.runBaseVersion !== null
    ? overrides
    : { ...overrides, runBaseVersion: versions[records.run.id] ?? null };
}

/**
 * רושם שינוי הגדרות כעקיפות: כל ערך שהשתנה בין `before` ל-`after` נשמר עם הגרסה של
 * הרשומה השמורה שעליה התבסס (בפעם הראשונה שהשתנה בלבד).
 */
export function recordSettingsChange(
  overrides: RunOverrides,
  before: GazeImportSettings,
  after: GazeImportSettings,
  records: RunRecords,
  versions: RecordVersions,
): RunOverrides {
  let next: RunOverrides = overrides;
  for (const key of UNIT_KEYS) {
    if (before[key] !== after[key]) {
      next = withRunBase(next, records, versions);
      next = { ...next, units: { ...next.units, [key]: after[key] } };
    }
  }
  const columns = <F extends string>(
    previous: Partial<Record<F, string>>,
    current: Partial<Record<F, string>>,
    local: Partial<Record<F, string | null>>,
  ): Partial<Record<F, string | null>> | null => {
    let changed = false;
    const result: Partial<Record<F, string | null>> = { ...local };
    for (const field of new Set([...(Object.keys(previous) as F[]), ...(Object.keys(current) as F[])])) {
      if (previous[field] !== current[field]) {
        changed = true;
        result[field] = current[field] ?? null;
      }
    }
    return changed ? result : null;
  };
  const fixationColumns = columns(before.fixationColumns, after.fixationColumns, next.fixationColumns);
  if (fixationColumns !== null) next = { ...withRunBase(next, records, versions), fixationColumns };
  const metricsColumns = columns(before.metricsColumns, after.metricsColumns, next.metricsColumns);
  if (metricsColumns !== null) next = { ...withRunBase(next, records, versions), metricsColumns };

  const stored = labelIndex(records);
  const labels = (kind: AnalysisLabelKind, previous: Readonly<Record<string, string>>, current: Readonly<Record<string, string>>) => {
    const local = { ...(next.labels[kind] ?? {}) };
    let changed = false;
    for (const value of new Set([...Object.keys(previous), ...Object.keys(current)])) {
      if (previous[value] === current[value]) continue;
      changed = true;
      const existing = local[value];
      const base =
        existing === undefined
          ? baseOf(stored.get(labelKey(kind, sha256Text(value)))?.id ?? null, versions)
          : { baseId: existing.baseId, baseVersion: existing.baseVersion };
      local[value] = { value: (current[value] ?? null) as AnalysisLabelValue | null, ...base };
    }
    if (changed) next = { ...next, labels: { ...next.labels, [kind]: local } };
  };
  labels('generic_aoi_label', before.labelAssignments, after.labelAssignments);
  labels('generic_on_reference', before.onReferenceAssignments, after.onReferenceAssignments);
  labels('pupil_aoi_label', before.pupilLabelAssignments, after.pupilLabelAssignments);
  return next;
}

export function recordConfirmationChange(
  overrides: RunOverrides,
  groupId: string,
  value: PupilReferenceConfirmation | null,
  records: RunRecords,
  versions: RecordVersions,
): RunOverrides {
  const existing = overrides.confirmations[groupId];
  const base =
    existing === undefined
      ? baseOf(records.confirmations.find((entry) => entry.groupSha256 === groupId)?.id ?? null, versions)
      : { baseId: existing.baseId, baseVersion: existing.baseVersion };
  return { ...overrides, confirmations: { ...overrides.confirmations, [groupId]: { value, ...base } } };
}

export function recordVerificationChange(
  overrides: RunOverrides,
  groupId: string,
  value: GazeCoordinateVerification | null,
  records: RunRecords,
  versions: RecordVersions,
): RunOverrides {
  const existing = overrides.verifications[groupId];
  const base =
    existing === undefined
      ? baseOf(activeVerificationOf(records, groupId)?.id ?? null, versions)
      : { baseId: existing.baseId, baseVersion: existing.baseVersion };
  return { ...overrides, verifications: { ...overrides.verifications, [groupId]: { value, ...base } } };
}

export function recordChoiceChange(
  overrides: RunOverrides,
  childId: string,
  sessionId: string | null,
  records: RunRecords,
  versions: RecordVersions,
): RunOverrides {
  const existing = overrides.choices[childId];
  const base =
    existing === undefined
      ? baseOf(records.choices.find((entry) => entry.childId === childId)?.id ?? null, versions)
      : { baseId: existing.baseId, baseVersion: existing.baseVersion };
  return { ...overrides, choices: { ...overrides.choices, [childId]: { value: sessionId, ...base } } };
}

export function recordCdiChange(
  overrides: RunOverrides,
  verified: boolean,
  records: RunRecords,
  versions: RecordVersions,
): RunOverrides {
  return { ...withRunBase(overrides, records, versions), cdiScoringVerified: verified };
}

/** רושם את הבסיס של סקירה מקומית חדשה (בפעם הראשונה שהמקטע שונה מקומית בלבד). */
export function recordReviewBase(
  overrides: RunOverrides,
  key: string,
  persistedId: string | null,
  versions: RecordVersions,
): RunOverrides {
  if (overrides.reviews[key] !== undefined) return overrides;
  return { ...overrides, reviews: { ...overrides.reviews, [key]: baseOf(persistedId, versions) } };
}

/* ---------- סקירות שמורות ---------- */

function reviewBySectionSha(records: RunRecords): Map<string, AnalysisSectionReview> {
  return new Map(records.reviews.map((review) => [review.sectionSha256, review]));
}

/** ההחלטות השמורות של הריצה כסקירות של מקטעים, לפי מפתח המקטע (לחישוב). */
export function persistedReviewLookup(
  dataset: StudyDataset,
  records: RunRecords,
): (key: string) => GazeSectionReview | undefined {
  const bySha = reviewBySectionSha(records);
  return (key) => {
    const review = bySha.get(sha256Text(key));
    if (review === undefined) return undefined;
    return {
      status: review.decision === 'withdrawn' ? 'pending' : review.decision,
      referenceImageId: review.referenceImageId,
      aoiVersion: aoiCodeOf(dataset, review.aoiVersionId),
      reviewerCode: review.decidedBy,
      approvedFingerprint: null,
      rejectionReason: review.reason,
      persisted: {
        id: review.id,
        contextSha256: review.contextSha256,
        configurationSha256: review.configurationSha256,
        dataSha256: review.dataSha256,
        totals: review.totals,
        local: review.local,
      },
    };
  };
}

export interface SavedSection {
  review: AnalysisSectionReview;
  status: SavedSectionStatus;
  outdatedParts: ApprovalPart[];
  /** המקטע שנותח מהקבצים שבזיכרון. `null` – הקבצים לא נבחרו בביקור. */
  loaded: GazeSectionSummary | null;
  /** יש למקטע סקירה מקומית שעדיין לא נשמרה. */
  locallyChanged: boolean;
  /** המקטע כפי שהוא נספר בחישוב. `null` – אינו נספר. */
  countable: CountableSection | null;
}

export function storedContext(dataset: StudyDataset, records: RunRecords, review: AnalysisSectionReview) {
  const recording = dataset.recordings.find((entry) => entry.id === review.recordingId) ?? null;
  const session = recording === null ? null : (dataset.sessions.find((entry) => entry.id === recording.sessionId) ?? null);
  const condition =
    recording?.conditionId == null ? null : (dataset.conditions.find((entry) => entry.id === recording.conditionId) ?? null);
  const participant = session === null ? undefined : dataset.participants.find((entry) => entry.id === session.childId);
  const child = participant !== undefined && isChild(participant) ? participant : null;
  const referenceImageId =
    review.origin === 'pupil_native'
      ? (records.confirmations.find((entry) => entry.groupSha256 === review.groupSha256)?.referenceImageId ?? null)
      : review.referenceImageId;
  const image =
    referenceImageId === null ? undefined : dataset.referenceImages.find((entry) => entry.id === referenceImageId);
  return { recording, session, condition, child, referenceImageId, image };
}

/** טביעת ההגדרות של החלטה שמורה, מהריצה השמורה בלבד (בלי הקבצים). */
function storedConfigurationDigest(records: RunRecords, review: AnalysisSectionReview): string {
  const stored = labelIndex(records);
  const assignment = (kind: AnalysisLabelKind, sha: string) => stored.get(labelKey(kind, sha))?.assignment ?? null;
  if (review.origin === 'pupil_native') {
    return pupilConfigurationDigest({
      groupSha256: review.groupSha256 ?? '',
      fileSha256s: review.sourceFileSha256s,
      labelSha256s: review.labelSha256s,
      assignmentOf: (sha) => assignment('pupil_aoi_label', sha) as PupilLabelAssignment | null,
    });
  }
  return genericConfigurationDigest({
    durationUnit: records.run.durationUnit,
    startUnit: records.run.startUnit,
    fixationColumnShas: records.run.fixationColumns,
    labelSha256s: review.labelSha256s,
    aoiAssignmentOf: (sha) => assignment('generic_aoi_label', sha) as GazeLabelAssignment | null,
    onReferenceAssignmentOf: (sha) => assignment('generic_on_reference', sha) as OnReferenceAssignment | null,
  });
}

/**
 * טביעות ההקשר וההגדרות של החלטה מקומית, בלי הקבצים: האימות הפעיל בריצה, השיוך השמור
 * וגרסת ה-AOI המאושרת כעת. גרסת AOI חדשה, תמונה אחרת או אימות שבוטל משנים אותן.
 */
function storedLocalDigests(
  dataset: StudyDataset,
  records: RunRecords,
  review: AnalysisSectionReview,
  context: ReturnType<typeof storedContext>,
): { contextSha256: string; configurationSha256: string } {
  const image = context.image ?? null;
  const exportImageSha256 =
    records.confirmations.find((entry) => entry.groupSha256 === review.groupSha256)?.exportImageSha256 ?? null;
  const active = activeVerificationOf(records, review.groupSha256);
  const approved = findIntactApprovedSet(dataset, image);
  return {
    contextSha256: localContextDigest({
      recordingId: context.recording?.id ?? null,
      sessionId: context.session?.id ?? null,
      conditionId: context.condition?.id ?? null,
      printedLanguage: context.condition?.printedLanguage ?? null,
      childId: context.child?.id ?? null,
      classificationStatus: context.recording?.classificationStatus ?? null,
      observedPrintedLanguage: context.recording?.observedPrintedLanguage ?? null,
      referenceImageId: context.referenceImageId,
      referenceImageSha256: image?.sha256 ?? null,
      verification: applicableVerification(
        active === null ? undefined : toGazeVerification(active),
        verificationSubjectOf(review.groupSha256, image, exportImageSha256),
      ),
    }),
    configurationSha256: localConfigurationDigest({
      groupSha256: review.groupSha256,
      fileSha256s: review.sourceFileSha256s,
      aoi: approved === null ? null : aoiReferenceOf(approved),
    }),
  };
}

/**
 * בודק כל החלטה שמורה של הריצה. מקטע שהקבצים שלו נטענו ואין לו שינוי מקומי נבדק מול
 * החישוב המלא; אחרת – ההקשר מול מערך הנתונים וההגדרות מול הריצה השמורה, עם הסכומים
 * השמורים. רק `verified` ו-`stored` נספרים.
 */
export function resolveSavedSections(
  source: StudyDataset,
  records: RunRecords,
  analysis: Pick<GazeAnalysis, 'sections'>,
  localReviews: Readonly<Record<string, GazeSectionReview>>,
  /** תיקיות שהייצוא שלהן הוחלף במאגר הקבצים (שלב 18C). אישור שלהן אינו נספר. */
  replacedGroups: ReadonlySet<string> = new Set(),
): SavedSection[] {
  const dataset = excludeArchived(source);
  const loadedBySha = new Map(analysis.sections.map((section) => [sha256Text(section.key), section]));
  return records.reviews.map((review): SavedSection => {
    const loaded = loadedBySha.get(review.sectionSha256) ?? null;
    const locallyChanged = loaded !== null && localReviews[loaded.key] !== undefined;
    const base = { review, loaded, locallyChanged };
    if (review.decision === 'rejected') return { ...base, status: 'rejected', outdatedParts: [], countable: null };
    if (review.decision === 'withdrawn') return { ...base, status: 'withdrawn', outdatedParts: [], countable: null };

    if (review.groupSha256 !== null && replacedGroups.has(review.groupSha256)) {
      return { ...base, status: 'outdated', outdatedParts: ['source'], countable: null };
    }

    if (loaded !== null && !locallyChanged) {
      if (loaded.counted) return { ...base, status: 'verified', outdatedParts: [], countable: loaded };
      if (loaded.approvalOutdated) {
        return { ...base, status: 'outdated', outdatedParts: loaded.outdatedParts, countable: null };
      }
      return { ...base, status: 'blocked', outdatedParts: [], countable: null };
    }

    const context = storedContext(dataset, records, review);
    const aoiVersion = aoiCodeOf(dataset, review.aoiVersionId);
    const localDigests =
      review.local === null ? null : storedLocalDigests(dataset, records, review, context);
    const contextSha256 = localDigests?.contextSha256 ?? contextDigest({
      origin: review.origin === 'pupil_native' ? 'pupil' : 'mapped',
      recordingId: context.recording?.id ?? null,
      sessionId: context.session?.id ?? null,
      conditionId: context.condition?.id ?? null,
      printedLanguage: context.condition?.printedLanguage ?? null,
      childId: context.child?.id ?? null,
      classificationStatus: context.recording?.classificationStatus ?? null,
      observedPrintedLanguage: context.recording?.observedPrintedLanguage ?? null,
      referenceImageId: context.referenceImageId,
      referenceImageSha256: context.image?.sha256 ?? null,
      aoiVersion,
    });
    const parts = changedParts(review, {
      contextSha256,
      configurationSha256: localDigests?.configurationSha256 ?? storedConfigurationDigest(records, review),
      dataSha256: null,
      totals: null,
    });
    if (parts.length > 0) return { ...base, status: 'outdated', outdatedParts: parts, countable: null };
    return {
      ...base,
      status: 'stored',
      outdatedParts: [],
      countable: {
        key: review.sectionSha256,
        counted: true,
        recording: context.recording,
        session: context.session,
        child: context.child,
        printedLanguage: context.condition?.printedLanguage ?? null,
        totals: review.totals,
        sourceFileShas: review.sourceFileSha256s,
        referenceImageId: context.referenceImageId,
        aoiVersion: review.local === null ? aoiVersion : localAoiLabel(review.local.aoi),
        measurementSource: records.run.measurementSource,
        local: review.local,
        rowCount: review.rowCount,
        quarantinedRowCount: review.quarantinedRowCount,
      },
    };
  });
}

/** המקטעים שנספרים בריצה: החלטות שמורות שאומתו מחדש, או שנספרות לפי הסכומים השמורים. */
export function countableSavedSections(saved: readonly SavedSection[]): CountableSection[] {
  return saved.flatMap((entry) => (entry.countable === null ? [] : [entry.countable]));
}

/* ---------- יצירת ריצה ---------- */

export interface LocalAnalysisState {
  /** נבחר במפורש ביצירת הריצה, ואינו משתנה אחריה. */
  measurementSource: AnalysisMeasurementSource;
  settings: GazeImportSettings;
  confirmations: Readonly<Record<string, PupilReferenceConfirmation>>;
  verifications: Readonly<Record<string, GazeCoordinateVerification>>;
  sessionSelections: Readonly<Record<string, string>>;
  cdiScoringVerified: boolean;
  groups: readonly PupilExportGroup[];
}

function columnShas<F extends string>(columns: Partial<Record<F, string>>): Partial<Record<F, string>> {
  const result: Partial<Record<F, string>> = {};
  for (const [field, header] of Object.entries(columns) as [F, string | undefined][]) {
    if (header !== undefined) result[field] = sha256Text(header);
  }
  return result;
}

/**
 * ריצה חדשה מהמצב המקומי הנוכחי: ההגדרות, שיוך התוויות, אישורי תמונות הייחוס ובחירות
 * המפגשים. ההחלטות על מקטעים נשארות מקומיות עד לשמירה הבאה, שבה הן נבדקות אחת-אחת.
 */
export function buildRunCreation(
  dataset: StudyDataset,
  code: string,
  local: LocalAnalysisState,
  context: { researcherCode: string; now: Date },
): DatasetChanges {
  const decidedAt = context.now.toISOString();
  const decidedBy = context.researcherCode;
  const run: AnalysisRun = {
    id: createIdAllocator('AR', 3, dataset.analysisRuns.map((entry) => entry.id))(),
    code,
    measurementSource: local.measurementSource,
    durationUnit: local.settings.durationUnit,
    startUnit: local.settings.startUnit,
    metricsUnit: local.settings.metricsUnit,
    fixationColumns: columnShas(local.settings.fixationColumns),
    metricsColumns: columnShas(local.settings.metricsColumns),
    cdiScoringVerified: local.cdiScoringVerified,
    decidedBy,
    decidedAt,
    archivedOn: null,
  };
  const nextLabel = createIdAllocator('AL', 5, dataset.analysisLabelAssignments.map((entry) => entry.id));
  const labels: AnalysisLabelAssignment[] = [];
  const addLabels = (kind: AnalysisLabelKind, assignments: Readonly<Record<string, AnalysisLabelValue>>) => {
    for (const [value, assignment] of Object.entries(assignments)) {
      labels.push({ id: nextLabel(), runId: run.id, kind, labelSha256: sha256Text(value), assignment, decidedBy, decidedAt });
    }
  };
  addLabels('generic_aoi_label', local.settings.labelAssignments);
  addLabels('generic_on_reference', local.settings.onReferenceAssignments);
  addLabels('pupil_aoi_label', local.settings.pupilLabelAssignments);
  const nextConfirmation = createIdAllocator(
    'AC',
    4,
    dataset.analysisReferenceConfirmations.map((entry) => entry.id),
  );
  const confirmations = Object.entries(local.confirmations).map(
    ([groupId, confirmation]): AnalysisReferenceConfirmation => ({
      id: nextConfirmation(),
      runId: run.id,
      groupSha256: groupId,
      referenceImageId: confirmation.imageId,
      basis: confirmation.basis,
      exportImageSha256: local.groups.find((group) => group.id === groupId)?.referenceImage?.sha256 ?? null,
      decidedBy,
      decidedAt,
    }),
  );
  // אימות נשמר רק בריצת `local_aoi`, ורק אם הוא תקף לשיוך שנשמר איתו.
  const nextVerification = createIdAllocator('AP', 4, dataset.analysisCoordinateVerifications.map((entry) => entry.id));
  const verifications =
    local.measurementSource === 'local_aoi'
      ? Object.values(local.verifications).flatMap((verification) => {
          const saved = confirmations.find((entry) => entry.groupSha256 === verification.groupSha256);
          return saved !== undefined &&
            isSavableVerification(dataset, verification, saved.referenceImageId, saved.exportImageSha256)
            ? [toVerificationRecord(verification, nextVerification(), run.id, decidedBy, decidedAt)]
            : [];
        })
      : [];
  const nextChoice = createIdAllocator('AX', 5, dataset.analysisSessionChoices.map((entry) => entry.id));
  const choices = Object.entries(local.sessionSelections).map(
    ([childId, sessionId]): AnalysisSessionChoice => ({
      id: nextChoice(),
      runId: run.id,
      childId,
      sessionId,
      decidedBy,
      decidedAt,
    }),
  );
  return {
    analysisRuns: [run],
    analysisLabelAssignments: labels,
    analysisReferenceConfirmations: confirmations,
    analysisCoordinateVerifications: verifications,
    analysisSessionChoices: choices,
  };
}

/** העברת ריצה לארכיון (מנהלי מחקר בלבד; המסד אוכף). */
export function buildRunArchive(run: AnalysisRun, context: { researcherCode: string; now: Date }): DatasetChanges {
  return {
    analysisRuns: [
      { ...run, archivedOn: toIsoDate(context.now), decidedBy: context.researcherCode, decidedAt: context.now.toISOString() },
    ],
  };
}

/* ---------- שמירה ---------- */

export interface RunSaveCounts {
  settings: number;
  labels: number;
  confirmations: number;
  verifications: number;
  choices: number;
  approvals: number;
  rejections: number;
  withdrawals: number;
  sourceFiles: number;
  aoiVersions: number;
}

export interface RunSavePlan {
  changes: DatasetChanges;
  counts: RunSaveCounts;
  /** החלטות מקומיות שלא ייכללו בשמירה, עם הסיבה. */
  blocked: { key: string; blocker: SectionSaveBlocker }[];
  /** שינוי מקומי שהתבסס על גרסה שכבר אינה עדכנית. השמירה מושבתת. */
  stale: boolean;
  /** אין מה לשמור. */
  empty: boolean;
}

export interface RunSaveInput {
  dataset: StudyDataset;
  records: RunRecords;
  versions: RecordVersions;
  overrides: RunOverrides;
  localReviews: Readonly<Record<string, GazeSectionReview>>;
  effective: EffectiveRunState;
  analysis: GazeAnalysis;
  files: readonly GazeSourceFile[];
  groups: readonly PupilExportGroup[];
  researcherCode: string;
  now: Date;
}

function isStale(base: { baseId: string | null; baseVersion: number | null }, currentId: string | null, versions: RecordVersions) {
  if (base.baseId !== currentId) return true;
  return base.baseId !== null && versions[base.baseId] !== base.baseVersion;
}

/** האם שינוי מקומי כלשהו התבסס על גרסה שכבר אינה עדכנית. */
export function findStaleOverrides(
  records: RunRecords,
  overrides: RunOverrides,
  versions: RecordVersions,
): boolean {
  if (overrides.runBaseVersion !== null && versions[records.run.id] !== overrides.runBaseVersion) return true;
  const stored = labelIndex(records);
  for (const [kind, entries] of Object.entries(overrides.labels) as [AnalysisLabelKind, Record<string, Override<unknown>>][]) {
    for (const [value, override] of Object.entries(entries)) {
      if (isStale(override, stored.get(labelKey(kind, sha256Text(value)))?.id ?? null, versions)) return true;
    }
  }
  for (const [groupId, override] of Object.entries(overrides.confirmations)) {
    const current = records.confirmations.find((entry) => entry.groupSha256 === groupId)?.id ?? null;
    if (isStale(override, current, versions)) return true;
  }
  for (const [groupId, override] of Object.entries(overrides.verifications)) {
    if (isStale(override, activeVerificationOf(records, groupId)?.id ?? null, versions)) return true;
  }
  for (const [childId, override] of Object.entries(overrides.choices)) {
    const current = records.choices.find((entry) => entry.childId === childId)?.id ?? null;
    if (isStale(override, current, versions)) return true;
  }
  const reviews = reviewBySectionSha(records);
  for (const [key, base] of Object.entries(overrides.reviews)) {
    if (isStale(base, reviews.get(sha256Text(key))?.id ?? null, versions)) return true;
  }
  return false;
}

function sourceFileKind(group: PupilExportGroup | undefined, sha: string, files: readonly GazeSourceFile[]) {
  const generic = files.find((file) => file.sha256 === sha);
  if (generic !== undefined) {
    return {
      kind: (generic.kind === 'fixations' ? 'generic_fixations' : 'generic_aoi_metrics') as AnalysisSourceFileKind,
      byteSize: generic.byteSize,
      rowCount: generic.table?.rows.length ?? null,
      groupSha256: null,
    };
  }
  if (group === undefined) return null;
  if (group.referenceImage?.sha256 === sha) {
    return {
      kind: 'pupil_reference_image' as AnalysisSourceFileKind,
      byteSize: group.referenceImage.byteSize,
      rowCount: null,
      groupSha256: group.id,
    };
  }
  const file = group.files.find((entry) => entry.sha256 === sha);
  if (file === undefined) return null;
  const kinds: Partial<Record<string, AnalysisSourceFileKind>> = {
    fixations: 'pupil_fixations',
    aoi_fixations: 'pupil_aoi_fixations',
    aoi_metrics: 'pupil_aoi_metrics',
    sections: 'pupil_sections',
  };
  const kind = kinds[file.kind];
  return kind === undefined
    ? null
    : { kind, byteSize: file.byteSize, rowCount: file.table?.rows.length ?? null, groupSha256: group.id };
}

/** קובצי המקור של מקטע לעקיבות: קובצי המקטע, ובנוסף קובצי הסיכומים ושאר קובצי התיקייה. */
function provenanceShas(section: GazeSectionSummary, files: readonly GazeSourceFile[], group: PupilExportGroup | undefined) {
  const shas = new Set(section.sourceFileShas);
  if (group === undefined) {
    for (const file of files) if (file.kind === 'aoi_metrics') shas.add(file.sha256);
  } else {
    for (const kind of ['fixations', 'aoi_fixations', 'aoi_metrics', 'sections'] as const) {
      for (const file of usableFiles(group, kind)) if (file.sha256 !== null) shas.add(file.sha256);
    }
    if (group.referenceImage !== null) shas.add(group.referenceImage.sha256);
  }
  return [...shas];
}

/**
 * אצוות השמירה של הריצה: ההגדרות ששונו, שיוך התוויות, אישורי תמונות הייחוס, בחירות
 * המפגשים וההחלטות על מקטעים – כל רשומה שמורה בגרסה שעליה התבסס השינוי. אישור נשמר רק
 * אם המקטע נספר בחישוב המקומי ואין אישור שמור שלא ניתן לבדוק מולו.
 */
export function planRunSave(input: RunSaveInput): RunSavePlan {
  const { dataset, records, versions, overrides, effective, researcherCode, now } = input;
  const decidedAt = now.toISOString();
  const decidedBy = researcherCode;
  const counts: RunSaveCounts = {
    settings: 0,
    labels: 0,
    confirmations: 0,
    verifications: 0,
    choices: 0,
    approvals: 0,
    rejections: 0,
    withdrawals: 0,
    sourceFiles: 0,
    aoiVersions: 0,
  };
  const expected: Record<string, number> = {};
  const changes: DatasetChanges = {};

  /* ריצה */
  const { run } = records;
  const fixationColumns = { ...run.fixationColumns };
  for (const [field, header] of Object.entries(overrides.fixationColumns) as [FixationField, string | null][]) {
    if (header === null) delete fixationColumns[field];
    else fixationColumns[field] = sha256Text(header);
  }
  const metricsColumns = { ...run.metricsColumns };
  for (const [field, header] of Object.entries(overrides.metricsColumns) as [AoiMetricsField, string | null][]) {
    if (header === null) delete metricsColumns[field];
    else metricsColumns[field] = sha256Text(header);
  }
  const nextRun: AnalysisRun = {
    ...run,
    durationUnit: effective.settings.durationUnit,
    startUnit: effective.settings.startUnit,
    metricsUnit: effective.settings.metricsUnit,
    fixationColumns,
    metricsColumns,
    cdiScoringVerified: effective.cdiScoringVerified,
  };
  const sameColumns = (a: Partial<Record<string, string>>, b: Partial<Record<string, string>>) =>
    JSON.stringify(Object.entries(a).sort()) === JSON.stringify(Object.entries(b).sort());
  if (
    UNIT_KEYS.some((key) => nextRun[key] !== run[key]) ||
    !sameColumns(nextRun.fixationColumns, run.fixationColumns) ||
    !sameColumns(nextRun.metricsColumns, run.metricsColumns) ||
    nextRun.cdiScoringVerified !== run.cdiScoringVerified
  ) {
    changes.analysisRuns = [{ ...nextRun, decidedBy, decidedAt }];
    expected[run.id] = overrides.runBaseVersion ?? versions[run.id] ?? 0;
    counts.settings = 1;
  }

  /* תוויות */
  const stored = labelIndex(records);
  const nextLabel = createIdAllocator('AL', 5, dataset.analysisLabelAssignments.map((entry) => entry.id));
  const labels: AnalysisLabelAssignment[] = [];
  for (const [kind, entries] of Object.entries(overrides.labels) as [
    AnalysisLabelKind,
    Record<string, Override<AnalysisLabelValue | null>>,
  ][]) {
    for (const [value, override] of Object.entries(entries)) {
      const labelSha256 = sha256Text(value);
      const existing = stored.get(labelKey(kind, labelSha256));
      if (existing !== undefined) {
        if (existing.assignment === override.value) continue;
        labels.push({ ...existing, assignment: override.value, decidedBy, decidedAt });
        if (override.baseId !== null && override.baseVersion !== null) expected[existing.id] = override.baseVersion;
      } else if (override.value !== null) {
        labels.push({ id: nextLabel(), runId: run.id, kind, labelSha256, assignment: override.value, decidedBy, decidedAt });
      }
    }
  }
  if (labels.length > 0) changes.analysisLabelAssignments = labels;
  counts.labels = labels.length;

  /* אישורי תמונות ייחוס */
  const nextConfirmation = createIdAllocator(
    'AC',
    4,
    dataset.analysisReferenceConfirmations.map((entry) => entry.id),
  );
  const confirmations: AnalysisReferenceConfirmation[] = [];
  for (const [groupId, override] of Object.entries(overrides.confirmations)) {
    const existing = records.confirmations.find((entry) => entry.groupSha256 === groupId);
    const group = input.groups.find((entry) => entry.id === groupId);
    const imageId = override.value?.imageId ?? null;
    const basis = override.value?.basis ?? null;
    if (existing !== undefined) {
      if (existing.referenceImageId === imageId && existing.basis === basis) continue;
      confirmations.push({
        ...existing,
        referenceImageId: imageId,
        basis,
        exportImageSha256: group?.referenceImage?.sha256 ?? existing.exportImageSha256,
        decidedBy,
        decidedAt,
      });
      if (override.baseVersion !== null) expected[existing.id] = override.baseVersion;
    } else if (imageId !== null) {
      confirmations.push({
        id: nextConfirmation(),
        runId: run.id,
        groupSha256: groupId,
        referenceImageId: imageId,
        basis,
        exportImageSha256: group?.referenceImage?.sha256 ?? null,
        decidedBy,
        decidedAt,
      });
    }
  }
  if (confirmations.length > 0) changes.analysisReferenceConfirmations = confirmations;
  counts.confirmations = confirmations.length;

  /* אימותי קואורדינטות: אימות אינו משתנה – הקודם מבוטל, והחדש נרשם במקומו. */
  const isLocal = run.measurementSource === 'local_aoi';
  const nextVerification = createIdAllocator('AP', 4, dataset.analysisCoordinateVerifications.map((entry) => entry.id));
  const withdrawnVerifications: AnalysisCoordinateVerification[] = [];
  const newVerifications: AnalysisCoordinateVerification[] = [];
  for (const [groupId, override] of isLocal ? Object.entries(overrides.verifications) : []) {
    const active = activeVerificationOf(records, groupId);
    if (override.value !== null && override.value.recordId !== null && override.value.recordId === active?.id) continue;
    const savedConfirmation =
      confirmations.find((entry) => entry.groupSha256 === groupId) ??
      records.confirmations.find((entry) => entry.groupSha256 === groupId);
    const savable =
      override.value !== null &&
      isSavableVerification(
        dataset,
        override.value,
        savedConfirmation?.referenceImageId ?? null,
        savedConfirmation?.exportImageSha256 ?? null,
      );
    if (override.value !== null && !savable) continue;
    if (active !== null) {
      withdrawnVerifications.push({ ...active, withdrawnBy: researcherCode, withdrawnAt: decidedAt });
      if (override.baseVersion !== null) expected[active.id] = override.baseVersion;
    }
    if (override.value !== null) {
      newVerifications.push(toVerificationRecord(override.value, nextVerification(), run.id, decidedBy, decidedAt));
    }
  }
  // הביטולים קודמים: לכל תיקייה אימות פעיל אחד לכל היותר, גם בתוך האצווה.
  const verifications = [...withdrawnVerifications, ...newVerifications];
  if (verifications.length > 0) changes.analysisCoordinateVerifications = verifications;
  // החלפה של אימות היא פעולה אחת.
  counts.verifications = new Set(verifications.map((entry) => entry.groupSha256)).size;
  const verificationIdOf = (groupId: string | null): string | null =>
    newVerifications.find((entry) => entry.groupSha256 === groupId)?.id ??
    (withdrawnVerifications.some((entry) => entry.groupSha256 === groupId)
      ? null
      : (activeVerificationOf(records, groupId)?.id ?? null));

  /* בחירות מפגש */
  const nextChoice = createIdAllocator('AX', 5, dataset.analysisSessionChoices.map((entry) => entry.id));
  const choices: AnalysisSessionChoice[] = [];
  for (const [childId, override] of Object.entries(overrides.choices)) {
    const existing = records.choices.find((entry) => entry.childId === childId);
    if (existing !== undefined) {
      if (existing.sessionId === override.value) continue;
      choices.push({ ...existing, sessionId: override.value, decidedBy, decidedAt });
      if (override.baseVersion !== null) expected[existing.id] = override.baseVersion;
    } else if (override.value !== null) {
      choices.push({ id: nextChoice(), runId: run.id, childId, sessionId: override.value, decidedBy, decidedAt });
    }
  }
  if (choices.length > 0) changes.analysisSessionChoices = choices;
  counts.choices = choices.length;

  /* החלטות על מקטעים */
  const savedBySha = reviewBySectionSha(records);
  const loadedShas = new Set(input.analysis.sections.map((section) => sha256Text(section.key)));
  const sectionByKey = new Map(input.analysis.sections.map((section) => [section.key, section]));
  const registered = new Set(records.sourceFiles.map((file) => file.sha256));
  const nextFile = createIdAllocator('AF', 5, dataset.analysisSourceFiles.map((entry) => entry.id));
  const nextVersion = createIdAllocator('AV', 4, dataset.analysisAoiVersions.map((entry) => entry.id));
  const nextReview = createIdAllocator('AS', 5, dataset.analysisSectionReviews.map((entry) => entry.id));
  const sourceFiles: AnalysisSourceFile[] = [];
  const aoiVersions: AnalysisAoiVersion[] = [];
  const blocked: RunSavePlan['blocked'] = [];
  const releases: AnalysisSectionReview[] = [];
  const approvals: AnalysisSectionReview[] = [];

  const aoiVersionId = (referenceImageId: string, code: string): string => {
    const lower = code.toLowerCase();
    const match = (entry: AnalysisAoiVersion) =>
      entry.referenceImageId === referenceImageId && entry.code.toLowerCase() === lower;
    const existing = dataset.analysisAoiVersions.find(match) ?? aoiVersions.find(match);
    if (existing !== undefined) return existing.id;
    const created: AnalysisAoiVersion = { id: nextVersion(), referenceImageId, code, decidedBy, decidedAt };
    aoiVersions.push(created);
    return created.id;
  };
  const register = (section: GazeSectionSummary) => {
    const group = section.groupId === null ? undefined : input.groups.find((entry) => entry.id === section.groupId);
    for (const sha of provenanceShas(section, input.files, group)) {
      if (registered.has(sha)) continue;
      const described = sourceFileKind(group, sha, input.files);
      if (described === null) continue;
      registered.add(sha);
      sourceFiles.push({ id: nextFile(), runId: run.id, sha256: sha, ...described, decidedBy, decidedAt });
    }
  };

  for (const [key, local] of Object.entries(input.localReviews)) {
    const section = sectionByKey.get(key);
    if (section === undefined) continue;
    const sectionSha256 = sha256Text(key);
    const existing = savedBySha.get(sectionSha256);
    const base = overrides.reviews[key];
    const expect = (record: AnalysisSectionReview) => {
      if (base?.baseVersion != null) expected[record.id] = base.baseVersion;
    };

    if (local.status === 'pending') {
      if (existing === undefined || existing.decision === 'withdrawn') continue;
      releases.push({ ...existing, decision: 'withdrawn', reason: null, decidedBy, decidedAt });
      expect(existing);
      counts.withdrawals += 1;
      continue;
    }
    if (section.recording === null || section.session === null) {
      blocked.push({ key, blocker: 'recording_unresolved' });
      continue;
    }
    if (local.status === 'rejected' && local.rejectionReason === null) {
      blocked.push({ key, blocker: 'rejection_reason_missing' });
      continue;
    }
    if (local.status === 'approved') {
      if (!section.counted || section.dataSha256 === null) {
        blocked.push({ key, blocker: 'not_countable' });
        continue;
      }
      const logicalSha256 = sha256Text(section.logicalKey);
      const others = records.reviews.filter(
        (review) => review.decision === 'approved' && review.sectionSha256 !== sectionSha256,
      );
      if (others.some((review) => review.logicalSha256 === logicalSha256 && !loadedShas.has(review.sectionSha256))) {
        blocked.push({ key, blocker: 'logical_approved_elsewhere' });
        continue;
      }
      if (others.some((review) => review.recordingId === section.recording?.id && !loadedShas.has(review.sectionSha256))) {
        blocked.push({ key, blocker: 'other_approvals_not_loaded' });
        continue;
      }
    }
    // בריצה מקומית נשמרות החלטות על ייצוא מקורי בלבד; קובץ במיפוי כללי אינו יכול להימדד בה.
    if (section.dataSha256 === null || (isLocal && section.origin !== 'pupil')) {
      blocked.push({ key, blocker: 'not_countable' });
      continue;
    }

    const approved = local.status === 'approved';
    const referenceImageId = section.referenceImageId;
    const record: AnalysisSectionReview = {
      id: existing?.id ?? nextReview(),
      runId: run.id,
      sectionSha256,
      logicalSha256: sha256Text(section.logicalKey),
      origin: section.origin === 'pupil' ? 'pupil_native' : 'generic',
      groupSha256: section.groupId,
      recordingId: section.recording.id,
      sessionId: section.session.id,
      conditionId: section.condition?.id ?? null,
      printedLanguage: section.printedLanguage,
      decision: approved ? 'approved' : 'rejected',
      reason: approved ? null : local.rejectionReason,
      referenceImageId,
      aoiVersionId:
        !isLocal && approved && referenceImageId !== null && AOI_VERSION_PATTERN.test(section.aoiVersion)
          ? aoiVersionId(referenceImageId, section.aoiVersion)
          : null,
      sourceFileSha256s: [...section.sourceFileShas],
      labelSha256s: section.labelSha256s,
      contextSha256: section.contextSha256,
      configurationSha256: section.configurationSha256,
      dataSha256: section.dataSha256,
      rowCount: section.rowCount,
      quarantinedRowCount: section.quarantinedRowCount,
      totals: structuredClone(section.totals),
      local:
        section.local === null
          ? null
          : { ...structuredClone(section.local), verificationId: verificationIdOf(section.groupId) },
      flags: [...section.flags],
      quarantineReasons: section.quarantineReasons,
      decidedBy,
      decidedAt,
    };
    if (existing !== undefined) {
      const same =
        existing.decision === record.decision &&
        existing.reason === record.reason &&
        existing.contextSha256 === record.contextSha256 &&
        existing.configurationSha256 === record.configurationSha256 &&
        existing.dataSha256 === record.dataSha256;
      if (same) continue;
      expect(existing);
    }
    register(section);
    if (approved) {
      approvals.push(record);
      counts.approvals += 1;
    } else {
      releases.push(record);
      counts.rejections += 1;
    }
  }
  // ביטולים ודחיות לפני אישורים: אישור לוגי אחד בלבד בכל ריצה גם בתוך האצווה.
  const reviews = [...releases, ...approvals];
  if (reviews.length > 0) changes.analysisSectionReviews = reviews;
  if (sourceFiles.length > 0) changes.analysisSourceFiles = sourceFiles;
  if (aoiVersions.length > 0) changes.analysisAoiVersions = aoiVersions;
  counts.sourceFiles = sourceFiles.length;
  counts.aoiVersions = aoiVersions.length;

  const empty =
    counts.settings + counts.labels + counts.confirmations + verifications.length + counts.choices + reviews.length === 0;
  changes.expectedVersions = expected;
  return {
    changes,
    counts,
    blocked,
    stale: findStaleOverrides(records, overrides, versions),
    empty,
  };
}

/**
 * ביטול מיידי של אישור שמור (למשל של מקטע שהקבצים שלו לא נבחרו, לפני אישור אותו מקטע
 * מקובץ אחר). נשמר בגרסה הנוכחית של הרשומה.
 */
export function buildWithdrawal(
  review: AnalysisSectionReview,
  versions: RecordVersions,
  context: { researcherCode: string; now: Date },
): DatasetChanges {
  return {
    analysisSectionReviews: [
      { ...review, decision: 'withdrawn', reason: null, decidedBy: context.researcherCode, decidedAt: context.now.toISOString() },
    ],
    expectedVersions: { [review.id]: versions[review.id] ?? 0 },
  };
}

/** קובצי המקור הרשומים בריצה שלא נבחרו בביקור הנוכחי. */
export function missingSourceFiles(
  records: RunRecords,
  files: readonly GazeSourceFile[],
  groups: readonly PupilExportGroup[],
): AnalysisSourceFile[] {
  const loaded = new Set<string>(files.map((file) => file.sha256));
  for (const group of groups) {
    for (const file of group.files) if (file.sha256 !== null) loaded.add(file.sha256);
    if (group.referenceImage !== null) loaded.add(group.referenceImage.sha256);
  }
  return records.sourceFiles.filter((file) => !loaded.has(file.sha256));
}
