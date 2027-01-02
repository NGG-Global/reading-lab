import { describe, expect, it } from 'vitest';
import type { GazeImportSettings, GazeSectionReview, RecordVersions, StudyDataset } from '../models';
import { applyDatasetChanges } from '../repositories/applyChanges';
import {
  analysisIdOf,
  assessAnalysis,
  buildAnalysisExportTables,
  H1_EXPORT_FILENAME,
  H2_EXPORT_FILENAME,
  RECORDING_METRICS_FILENAME,
  RECORDING_METRICS_HEADERS,
  SPREAD_METRICS_FILENAME,
  SPREAD_METRICS_HEADERS,
  toExportFile,
  type AnalysisOptions,
  type AnalysisExportTable,
} from '../services/analysisExports';
import {
  analysisStateSha256,
  analysisVersionLabel,
  analysisWarnings,
  buildExportRecordChanges,
  buildManifest,
  fileSha256,
  MANIFEST_FILENAME,
} from '../services/analysisManifest';
import {
  buildRunArchive,
  buildRunCreation,
  buildWithdrawal,
  countableSavedSections,
  createRunOverrides,
  findStaleOverrides,
  missingSourceFiles,
  persistedReviewLookup,
  planRunSave,
  recordCdiChange,
  recordReviewBase,
  recordSettingsChange,
  resolveRunState,
  resolveSavedSections,
  runRecordsOf,
  validateRunCode,
  type RunOverrides,
  type RunRecords,
} from '../services/analysisRuns';
import { BACKUP_SCHEMA_VERSION, createBackup, parseBackup } from '../services/backup';
import { parseCsv } from '../services/csv';
import { analyzeGazeImport, EMPTY_PUPIL_IMPORT, sectionKeyOf, type GazeSourceFile } from '../services/gazeImport';
import { changedParts } from '../services/sectionDigests';
import { sha256Text } from '../utils/sha256';
import { at, questionnaire } from './fixtures';
import {
  approvedReview,
  canonicalSettings,
  fixationCsv,
  gazeDataset,
  gazeFile,
  segmentRows,
  stampApprovals,
  type FixationRowSpec,
} from './gazeFixtures';

/*
 * ריצת ניתוח שמורה (שלב 14): יצירה, שמירה, חזרה לעבודה עם הקבצים ובלעדיהם, ביטול
 * תוקף לפי ההקשר, ההגדרות והנתונים, עבודה בו-זמנית, מניפסט וקובצי המדדים. הכול סינתטי.
 * 007 – הדוגמה המחייבת (עברית 0.04, אנגלית 0.06). 012A – אפס אמיתי בעברית, אנגלית חסרה.
 */

const NOW = new Date('2026-12-20T10:00:00.000Z');
const CTX = { researcherCode: 'RA-01', now: NOW };

const base = gazeDataset(['007', '012A']);
const c1 = at(base.children, 0);
const c2 = at(base.children, 1);
if (c1 === undefined || c2 === undefined) throw new Error('fixture');

const DATASET: StudyDataset = {
  ...base.dataset,
  questionnaires: [
    questionnaire('Q-007', c1.childId, { status: 'completed', completedOn: '2026-12-02', vocabularyScore: 120 }),
    questionnaire('Q-012A', c2.childId, { status: 'completed', completedOn: '2026-12-02', vocabularyScore: 0 }),
  ],
};

const ROWS: FixationRowSpec[] = [
  ...segmentRows(c1.hebrewRef, 'he-1', 1000, 9000, 0),
  ...segmentRows(c1.hebrewRef, 'he-2', 1000, 39000, 20000),
  ...segmentRows(c1.englishRef, 'en-1', 3000, 47000, 0),
  ...segmentRows(c2.hebrewRef, 'he-1', 0, 4000, 0),
];
const FILE = gazeFile('fixations', 'fixations.csv', fixationCsv(ROWS));

function rowAt(rows: readonly FixationRowSpec[], index: number): FixationRowSpec {
  const row = at(rows, index);
  if (row === undefined) throw new Error(`no row ${String(index)}`);
  return row;
}
/** 0: 007 he-1, 2: 007 he-2, 4: 007 en-1, 6: 012A he-1. */
const HE1 = rowAt(ROWS, 0);
const EN1 = rowAt(ROWS, 4);
const SETTINGS = canonicalSettings();

function imageOf(recordingRef: string): string {
  if (recordingRef === c1.hebrewRef || recordingRef === c2.hebrewRef) return c1.hebrewImageId;
  if (recordingRef === c1.englishRef) return c1.englishImageId;
  throw new Error(`no image for ${recordingRef}`);
}

function keyOf(file: GazeSourceFile, row: FixationRowSpec): string {
  return sectionKeyOf(file.sha256, row.recording, row.enrichment ?? 'enr-1', row.section);
}

type LocalReviews =
  | Readonly<Record<string, GazeSectionReview>>
  | ((settings: GazeImportSettings) => Readonly<Record<string, GazeSectionReview>>);

/** אישורים מקומיים של כל המקטעים, כמו לחיצה על "אישור" במסך, בהגדרות שבפועל של הריצה. */
function localApprovals(dataset: StudyDataset, file: GazeSourceFile, rows: readonly FixationRowSpec[]): LocalReviews {
  return (settings) => {
    const reviews: Record<string, GazeSectionReview> = {};
    for (const row of rows) reviews[keyOf(file, row)] = approvedReview(imageOf(row.recording));
    return stampApprovals(dataset, [file], settings, reviews);
  };
}

/** גרסה 1 לכל רשומת ניתוח, ולצידה גרסאות שהשתנו. */
function versionsOf(dataset: StudyDataset, bumped: Record<string, number> = {}): RecordVersions {
  const versions: Record<string, number> = {};
  for (const list of [
    dataset.analysisRuns,
    dataset.analysisSourceFiles,
    dataset.analysisLabelAssignments,
    dataset.analysisReferenceConfirmations,
    dataset.analysisAoiVersions,
    dataset.analysisSectionReviews,
    dataset.analysisSessionChoices,
    dataset.analysisExports,
  ]) {
    for (const record of list) versions[record.id] = 1;
  }
  return { ...versions, ...bumped };
}

function recordsOf(dataset: StudyDataset, runId: string): RunRecords {
  const records = runRecordsOf(dataset, runId);
  if (records === null) throw new Error(`no run ${runId}`);
  return records;
}

function createRun(dataset: StudyDataset, code = 'PILOT-1', cdiScoringVerified = true) {
  const changes = buildRunCreation(
    dataset,
    code,
    { measurementSource: 'pupil_aoi', settings: SETTINGS, confirmations: {}, verifications: {}, sessionSelections: {}, cdiScoringVerified, groups: [] },
    CTX,
  );
  const run = at(changes.analysisRuns ?? [], 0);
  if (run === undefined) throw new Error('no run');
  return { changes, runId: run.id, dataset: applyDatasetChanges(dataset, changes) };
}

interface SaveInput {
  dataset: StudyDataset;
  runId: string;
  localReviews: LocalReviews;
  files?: readonly GazeSourceFile[];
  overrides?: RunOverrides;
  versions?: RecordVersions;
}

function plan({ dataset, runId, localReviews, files = [FILE], overrides = createRunOverrides(), versions }: SaveInput) {
  const records = recordsOf(dataset, runId);
  const effective = resolveRunState(records, overrides, files, []);
  const local = typeof localReviews === 'function' ? localReviews(effective.settings) : localReviews;
  const analysis = analyzeGazeImport(
    dataset,
    files,
    effective.settings,
    local,
    EMPTY_PUPIL_IMPORT,
    persistedReviewLookup(dataset, records),
  );
  return planRunSave({
    dataset,
    records,
    versions: versions ?? versionsOf(dataset),
    overrides,
    localReviews: local,
    effective,
    analysis,
    files,
    groups: [],
    ...CTX,
  });
}

/** חזרה לריצה: ההחלטות השמורות בלבד, עם הקבצים שנבחרו (או בלעדיהם). */
function resume(dataset: StudyDataset, runId: string, files: readonly GazeSourceFile[]) {
  const records = recordsOf(dataset, runId);
  const effective = resolveRunState(records, createRunOverrides(), files, []);
  const analysis = analyzeGazeImport(
    dataset,
    files,
    effective.settings,
    {},
    EMPTY_PUPIL_IMPORT,
    persistedReviewLookup(dataset, records),
  );
  const saved = resolveSavedSections(dataset, records, analysis, {});
  const options: AnalysisOptions = {
    sessionSelections: effective.sessionSelections,
    cdiScoringVerified: effective.cdiScoringVerified,
  };
  const sections = countableSavedSections(saved);
  const analyses = assessAnalysis(dataset, sections, options);
  const tables = buildAnalysisExportTables(dataset, analyses, options, sections);
  return { records, effective, analysis, saved, sections, analyses, tables, options };
}

function statusOf(saved: ReturnType<typeof resume>['saved'], recordingId: string) {
  return saved
    .filter((entry) => entry.review.recordingId === recordingId)
    .map((entry) => ({ status: entry.status, parts: entry.outdatedParts }));
}

function tableOf(tables: readonly AnalysisExportTable[], filename: string): AnalysisExportTable {
  const found = tables.find((table) => table.filename === filename);
  if (found === undefined) throw new Error(`no table ${filename}`);
  return found;
}

function csvRows(table: AnalysisExportTable): string[][] {
  const parsed = parseCsv(toExportFile(table).content.replace(/^\uFEFF/, ''));
  if (!parsed.ok) throw new Error('CSV did not parse');
  return [parsed.table.headers, ...parsed.table.rows];
}

/** ריצה עם כל ההחלטות שמורות: הנקודה שממנה יוצאות רוב הבדיקות. */
function savedRun() {
  const created = createRun(DATASET);
  const first = plan({ dataset: created.dataset, runId: created.runId, localReviews: localApprovals(created.dataset, FILE, ROWS) });
  return { ...created, plan: first, dataset: applyDatasetChanges(created.dataset, first.changes) };
}

/* ---------- יצירה ושמירה ---------- */

describe('creating and saving an analysis run', () => {
  it('validates the run code, and refuses a code that differs only in letter case', () => {
    expect(validateRunCode(DATASET, '')).toBe('run_code_invalid');
    expect(validateRunCode(DATASET, 'PILOT 1')).toBe('run_code_invalid');
    expect(validateRunCode(DATASET, '-PILOT')).toBe('run_code_invalid');
    expect(validateRunCode(DATASET, 'PILOT-1')).toBeNull();
    const { dataset } = createRun(DATASET);
    expect(validateRunCode(dataset, 'pilot-1')).toBe('run_code_duplicate');
  });

  it('stores column headers and label values as SHA-256 only, never as text', () => {
    const { changes } = createRun(DATASET);
    const run = at(changes.analysisRuns ?? [], 0);
    expect(run?.fixationColumns.duration).toBe(sha256Text('duration'));
    for (const sha of Object.values(run?.fixationColumns ?? {})) expect(sha).toMatch(/^[0-9a-f]{64}$/);
    const labels = changes.analysisLabelAssignments ?? [];
    expect(labels.find((entry) => entry.labelSha256 === sha256Text('PRINT'))?.assignment).toBe('print');
    const text = JSON.stringify(changes);
    expect(text).not.toContain('PRINT');
    expect(text).not.toContain('ILLUSTRATION');
    expect(text).not.toContain('fixations.csv');
  });

  it('saves the approved sections with their totals, digests, source files and AOI versions in one batch', () => {
    const { plan: saved } = savedRun();
    expect(saved.blocked).toEqual([]);
    expect(saved.stale).toBe(false);
    expect(saved.counts).toMatchObject({ approvals: 4, rejections: 0, withdrawals: 0, sourceFiles: 1, aoiVersions: 2 });
    const reviews = saved.changes.analysisSectionReviews ?? [];
    expect(reviews).toHaveLength(4);
    const he1 = reviews.find((review) => review.sectionSha256 === sha256Text(keyOf(FILE, HE1)));
    expect(he1).toMatchObject({
      decision: 'approved',
      recordingId: `R-007-HE`,
      printedLanguage: 'hebrew',
      sourceFileSha256s: [FILE.sha256],
    });
    expect(he1?.totals.print).toEqual({ ms: 1000, count: 1 });
    expect(he1?.totals.illustration).toEqual({ ms: 9000, count: 1 });
    const source = at(saved.changes.analysisSourceFiles ?? [], 0);
    expect(source).toMatchObject({ sha256: FILE.sha256, kind: 'generic_fixations', rowCount: ROWS.length, byteSize: FILE.byteSize });
    // אין שם קובץ, ערך תווית או מזהה הקלטה של Pupil Cloud באצווה.
    const text = JSON.stringify(saved.changes);
    expect(text).not.toContain('fixations.csv');
    expect(text).not.toContain('PRINT');
    expect(text).not.toContain(c1.hebrewRef);
    expect(saved.changes.expectedVersions).toEqual({});
  });

  it('archives a run without changing its decisions', () => {
    const { dataset, runId } = savedRun();
    const changes = buildRunArchive(recordsOf(dataset, runId).run, CTX);
    expect(at(changes.analysisRuns ?? [], 0)).toMatchObject({ id: runId, archivedOn: '2026-12-20' });
    expect(changes.analysisSectionReviews).toBeUndefined();
  });
});

/* ---------- חזרה לעבודה ושחזור ---------- */

describe('resuming a saved run', () => {
  it('re-verifies every saved decision when the same files are selected again', () => {
    const { dataset, runId } = savedRun();
    const resumed = resume(dataset, runId, [FILE]);
    expect(resumed.saved.map((entry) => entry.status)).toEqual(['verified', 'verified', 'verified', 'verified']);
    // מיפוי העמודות נמצא לפי גיבוב הכותרות שבקובץ. קובץ סיכומי AOI לא נבחר, ולכן רק שדותיו
    // מסומנים כלא נמצאו – והמיפוי השמור שלהם אינו נמחק.
    expect(resumed.effective.settings.fixationColumns).toEqual(SETTINGS.fixationColumns);
    expect(resumed.effective.unresolvedFields).not.toContain('duration');
    expect(resumed.effective.unresolvedFields).toContain('total_duration');
    expect(resumed.records.run.metricsColumns.total_duration).toBe(sha256Text('total_duration'));
    expect(missingSourceFiles(resumed.records, [FILE], [])).toEqual([]);
    const first = resumed.analyses.find((entry) => entry.child.code === '007');
    expect(first?.pa.hebrew.ratio).toBe(0.04);
    expect(first?.pa.english.ratio).toBe(0.06);
  });

  it('counts the stored totals without the files, and reproduces exactly the same analysis files', () => {
    const { dataset, runId } = savedRun();
    const withFiles = resume(dataset, runId, [FILE]);
    const withoutFiles = resume(dataset, runId, []);
    expect(withoutFiles.saved.map((entry) => entry.status)).toEqual(['stored', 'stored', 'stored', 'stored']);
    expect(withoutFiles.effective.unresolvedFields.length).toBeGreaterThan(0);
    const missing = missingSourceFiles(withoutFiles.records, [], []);
    expect(missing.map((file) => [file.kind, file.sha256, file.rowCount])).toEqual([
      ['generic_fixations', FILE.sha256, ROWS.length],
    ]);
    // אותם ערכים, אותם קבצים – בייט בבייט.
    for (const table of withFiles.tables) {
      expect(toExportFile(tableOf(withoutFiles.tables, table.filename)).content, table.filename).toBe(
        toExportFile(table).content,
      );
    }
    const second = withoutFiles.analyses.find((entry) => entry.child.code === '012A');
    // אפס אמיתי נשאר 0; שפה ללא נתונים נשארת חסרה.
    expect(second?.pa.hebrew.ratio).toBe(0);
    expect(second?.pa.english.ratio).toBeNull();
  });

  it('counts nothing that was only decided locally and never saved', () => {
    const { dataset, runId } = createRun(DATASET);
    const resumed = resume(dataset, runId, [FILE]);
    expect(resumed.saved).toEqual([]);
    expect(resumed.sections).toEqual([]);
  });
});

/* ---------- ביטול תוקף ---------- */

describe('invalidating saved decisions', () => {
  it('outdates a decision whose recording classification changed, with or without the files', () => {
    const { dataset, runId } = savedRun();
    const changed: StudyDataset = {
      ...dataset,
      recordings: dataset.recordings.map((entry) =>
        entry.id === 'R-007-EN' ? { ...entry, classificationStatus: 'pending' as const } : entry,
      ),
    };
    for (const files of [[], [FILE]]) {
      const resumed = resume(changed, runId, files);
      expect(statusOf(resumed.saved, 'R-007-EN')).toEqual([{ status: 'outdated', parts: ['context'] }]);
      expect(statusOf(resumed.saved, 'R-007-HE').map((entry) => entry.status)).toEqual(
        files.length === 0 ? ['stored', 'stored'] : ['verified', 'verified'],
      );
      // ללא האנגלית אין יחס באנגלית: הערך חסר, לא 0.
      expect(resumed.analyses.find((entry) => entry.child.code === '007')?.pa.english.ratio).toBeNull();
    }
  });

  it('outdates a decision whose reference image changed', () => {
    const { dataset, runId } = savedRun();
    const changed: StudyDataset = {
      ...dataset,
      referenceImages: dataset.referenceImages.map((image) =>
        image.id === c1.englishImageId ? { ...image, sha256: 'f'.repeat(64) } : image,
      ),
    };
    expect(statusOf(resume(changed, runId, []).saved, 'R-007-EN')).toEqual([{ status: 'outdated', parts: ['context'] }]);
  });

  it('outdates every decision when the stored time unit changes', () => {
    const { dataset, runId } = savedRun();
    const run = recordsOf(dataset, runId).run;
    const changed = applyDatasetChanges(dataset, { analysisRuns: [{ ...run, durationUnit: 's' }] });
    const resumed = resume(changed, runId, []);
    expect(resumed.saved.map((entry) => [entry.status, entry.outdatedParts])).toEqual([
      ['outdated', ['configuration']],
      ['outdated', ['configuration']],
      ['outdated', ['configuration']],
      ['outdated', ['configuration']],
    ]);
    expect(resumed.sections).toEqual([]);
  });

  it('outdates only the sections that contain a label whose assignment changed', () => {
    const { dataset, runId } = savedRun();
    const records = recordsOf(dataset, runId);
    const print = records.labels.find((entry) => entry.labelSha256 === sha256Text('PRINT'));
    if (print === undefined) throw new Error('no PRINT assignment');
    const changed = applyDatasetChanges(dataset, {
      analysisLabelAssignments: [{ ...print, assignment: 'other_print' }],
    });
    const resumed = resume(changed, runId, []);
    // 012A אין בה קיבוע טקסט, ולכן החלטתה עדיין תקפה.
    expect(statusOf(resumed.saved, 'R-012A-HE')).toEqual([{ status: 'stored', parts: [] }]);
    expect(statusOf(resumed.saved, 'R-007-HE')).toEqual([
      { status: 'outdated', parts: ['configuration'] },
      { status: 'outdated', parts: ['configuration'] },
    ]);
  });

  it('reports a data or totals difference only when the current values are known', () => {
    const totals = at(savedRun().plan.changes.analysisSectionReviews ?? [], 0)?.totals;
    if (totals === undefined) throw new Error('no totals');
    const stored = { contextSha256: 'a', configurationSha256: 'b', dataSha256: 'c', totals };
    expect(changedParts(stored, { contextSha256: 'a', configurationSha256: 'b', dataSha256: null, totals: null })).toEqual([]);
    expect(changedParts(stored, { contextSha256: 'a', configurationSha256: 'b', dataSha256: 'd', totals })).toEqual(['data']);
    expect(
      changedParts(stored, {
        contextSha256: 'x',
        configurationSha256: 'b',
        dataSha256: 'c',
        totals: { ...totals, print: { ms: totals.print.ms + 1, count: totals.print.count } },
      }),
    ).toEqual(['context', 'totals']);
  });

  it('withdraws a saved approval explicitly, after which it is neither counted nor shown as approved', () => {
    const { dataset, runId } = savedRun();
    const records = recordsOf(dataset, runId);
    const review = records.reviews.find((entry) => entry.recordingId === 'R-007-EN');
    if (review === undefined) throw new Error('no review');
    const changes = buildWithdrawal(review, versionsOf(dataset), CTX);
    expect(changes.expectedVersions).toEqual({ [review.id]: 1 });
    expect(at(changes.analysisSectionReviews ?? [], 0)).toMatchObject({ decision: 'withdrawn', reason: null });
    const withdrawn = applyDatasetChanges(dataset, changes);
    const resumed = resume(withdrawn, runId, [FILE]);
    expect(statusOf(resumed.saved, 'R-007-EN')).toEqual([{ status: 'withdrawn', parts: [] }]);
    expect(persistedReviewLookup(withdrawn, recordsOf(withdrawn, runId))(keyOf(FILE, EN1))?.status).toBe('pending');
  });
});

/* ---------- עבודה בו-זמנית ---------- */

describe('concurrent editing of a run', () => {
  it('marks a label change as stale when another researcher saved the same label first', () => {
    const { dataset, runId } = savedRun();
    const records = recordsOf(dataset, runId);
    const versions = versionsOf(dataset);
    const mine = recordSettingsChange(
      createRunOverrides(),
      SETTINGS,
      { ...SETTINGS, labelAssignments: { ...SETTINGS.labelAssignments, OTHER: 'off_book' } },
      records,
      versions,
    );
    const other = records.labels.find((entry) => entry.labelSha256 === sha256Text('OTHER'));
    if (other === undefined) throw new Error('no OTHER label');
    expect(mine.labels.generic_aoi_label?.OTHER).toEqual({ value: 'off_book', baseId: other.id, baseVersion: 1 });
    expect(findStaleOverrides(records, mine, versions)).toBe(false);

    const ours = plan({ dataset, runId, localReviews: {}, overrides: mine, versions });
    expect(ours.changes.expectedVersions).toEqual({ [other.id]: 1 });
    expect(ours.counts.labels).toBe(1);

    // חוקר/ת אחר/ת שמר/ה את אותה תווית: הגרסה עלתה.
    const theirs = versionsOf(dataset, { [other.id]: 2 });
    expect(findStaleOverrides(records, mine, theirs)).toBe(true);
    expect(plan({ dataset, runId, localReviews: {}, overrides: mine, versions: theirs }).stale).toBe(true);
  });

  it('marks a new label as stale when another researcher created the same label first', () => {
    const { dataset, runId } = savedRun();
    const records = recordsOf(dataset, runId);
    const mine = recordSettingsChange(
      createRunOverrides(),
      SETTINGS,
      { ...SETTINGS, labelAssignments: { ...SETTINGS.labelAssignments, NEW: 'other_print' } },
      records,
      versionsOf(dataset),
    );
    const theirs = applyDatasetChanges(dataset, {
      analysisLabelAssignments: [
        {
          id: 'RL-AL-99999',
          runId,
          kind: 'generic_aoi_label',
          labelSha256: sha256Text('NEW'),
          assignment: 'print',
          decidedBy: 'RA-02',
          decidedAt: NOW.toISOString(),
        },
      ],
    });
    expect(findStaleOverrides(recordsOf(theirs, runId), mine, versionsOf(theirs))).toBe(true);
  });

  it('marks run settings and section decisions as stale after a newer save of the same records', () => {
    const { dataset, runId } = savedRun();
    const records = recordsOf(dataset, runId);
    const versions = versionsOf(dataset);
    const cdi = recordCdiChange(createRunOverrides(), false, records, versions);
    expect(cdi.runBaseVersion).toBe(1);
    expect(findStaleOverrides(records, cdi, versionsOf(dataset, { [runId]: 2 }))).toBe(true);

    const review = at(records.reviews, 0);
    if (review === undefined) throw new Error('no review');
    const key = keyOf(FILE, HE1);
    const reviewed = recordReviewBase(createRunOverrides(), key, review.id, versions);
    expect(findStaleOverrides(records, reviewed, versions)).toBe(false);
    expect(findStaleOverrides(records, reviewed, versionsOf(dataset, { [review.id]: 2 }))).toBe(true);
  });

  it('saves a local withdrawal with the version it started from, before any approval in the batch', () => {
    const { dataset, runId } = savedRun();
    const records = recordsOf(dataset, runId);
    const versions = versionsOf(dataset);
    const row = HE1;
    const key = keyOf(FILE, row);
    const saved = records.reviews.find((entry) => entry.sectionSha256 === sha256Text(key));
    if (saved === undefined) throw new Error('no saved review');
    const overrides = recordReviewBase(createRunOverrides(), key, saved.id, versions);
    const pending: GazeSectionReview = { ...approvedReview(imageOf(row.recording)), status: 'pending' };
    const result = plan({ dataset, runId, localReviews: { [key]: pending }, overrides, versions });
    expect(result.counts.withdrawals).toBe(1);
    expect(result.changes.expectedVersions).toEqual({ [saved.id]: 1 });
    expect(at(result.changes.analysisSectionReviews ?? [], 0)).toMatchObject({ id: saved.id, decision: 'withdrawn' });
  });
});

/* ---------- החלטות שאינן נשמרות ---------- */

describe('local decisions that cannot be saved', () => {
  it('requires a reason for a rejection and a countable section for an approval', () => {
    const { dataset, runId } = createRun(DATASET);
    const [first, second] = [HE1, EN1];
    const rejected: GazeSectionReview = { ...approvedReview(imageOf(first.recording)), status: 'rejected' };
    const unreferenced: GazeSectionReview = { ...approvedReview(imageOf(second.recording)), referenceImageId: null };
    const result = plan({
      dataset,
      runId,
      localReviews: { [keyOf(FILE, first)]: rejected, [keyOf(FILE, second)]: unreferenced },
    });
    expect(result.blocked).toEqual([
      { key: keyOf(FILE, first), blocker: 'rejection_reason_missing' },
      { key: keyOf(FILE, second), blocker: 'not_countable' },
    ]);
    expect(result.empty).toBe(true);

    const withReason = plan({
      dataset,
      runId,
      localReviews: { [keyOf(FILE, first)]: { ...rejected, rejectionReason: 'protocol_deviation' } },
    });
    expect(withReason.blocked).toEqual([]);
    expect(at(withReason.changes.analysisSectionReviews ?? [], 0)).toMatchObject({
      decision: 'rejected',
      reason: 'protocol_deviation',
      aoiVersionId: null,
    });
  });

  it('refuses a second approval of the same section from another file, and of a recording whose other approvals cannot be checked', () => {
    const { dataset, runId } = savedRun();
    // ייצוא חוזר של אותם מקטעים בקובץ אחר, ומקטע חדש באותה הקלטה.
    const rows: FixationRowSpec[] = [
      ...segmentRows(c1.hebrewRef, 'he-1', 1000, 9000, 0),
      ...segmentRows(c1.hebrewRef, 'he-3', 500, 500, 90000),
    ];
    const other = gazeFile('fixations', 'fixations-again.csv', fixationCsv(rows));
    const result = plan({ dataset, runId, files: [other], localReviews: localApprovals(dataset, other, rows) });
    const he1 = rowAt(rows, 0);
    const he3 = rowAt(rows, 2);
    expect(result.blocked).toEqual([
      { key: keyOf(other, he1), blocker: 'logical_approved_elsewhere' },
      { key: keyOf(other, he3), blocker: 'other_approvals_not_loaded' },
    ]);
    expect(result.counts.approvals).toBe(0);
  });
});

/* ---------- מניפסט, אזהרות ורישום הייצוא ---------- */

describe('the analysis manifest and the export record', () => {
  const { dataset, runId } = savedRun();
  const resumed = resume(dataset, runId, []);
  const files = resumed.tables.map(toExportFile);
  const stateSha256 = analysisStateSha256({
    runCode: 'PILOT-1',
    files,
    sections: resumed.sections,
    sessionSelections: {},
    cdiScoringVerified: true,
  });
  const warnings = analysisWarnings(resumed.analyses, {
    cdiScoringVerified: true,
    storedSectionCount: 4,
    outdatedSectionCount: 0,
  });
  const manifestInput = {
    measurementSource: 'pupil_aoi' as const,
    verifications: [],
    runCode: 'PILOT-1',
    stateSha256,
    workspace: 'database' as const,
    asOf: '2026-12-20',
    tables: resumed.tables,
    analyses: resumed.analyses,
    sections: resumed.sections,
    verifiedSectionCount: 0,
    storedSectionCount: 4,
    warnings,
    referenceCodes: ['TEST-1/spread-1/r1'],
  };

  it('names the missing data by code and count', () => {
    expect(warnings).toEqual([
      { code: 'h1_pa_missing', count: 1 },
      { code: 'h2_pa_mean_missing', count: 1 },
      { code: 'h3_not_reviewed', count: 2 },
      { code: 'pa_en_missing', count: 1 },
      { code: 'sections_counted_from_stored_totals', count: 4 },
    ]);
    expect(
      analysisWarnings(resumed.analyses, { cdiScoringVerified: false, storedSectionCount: 0, outdatedSectionCount: 2 }).map(
        (warning) => warning.code,
      ),
    ).toContain('cdi_scoring_not_verified');
  });

  it('identifies the analysis state deterministically, and changes it with any input that shapes the data', () => {
    const again = analysisStateSha256({
      runCode: 'PILOT-1',
      files: resume(dataset, runId, [FILE]).tables.map(toExportFile),
      sections: resumed.sections,
      sessionSelections: {},
      cdiScoringVerified: true,
    });
    expect(again).toBe(stateSha256);
    expect(analysisVersionLabel('PILOT-1', stateSha256)).toBe(`PILOT-1@${stateSha256.slice(0, 12)}`);
    const variants = [
      { cdiScoringVerified: false },
      { sessionSelections: { [c1.childId]: c1.sessionId } },
      { runCode: 'PILOT-2' },
      { sections: resumed.sections.slice(1) },
    ];
    for (const variant of variants) {
      expect(
        analysisStateSha256({
          runCode: 'PILOT-1',
          files,
          sections: resumed.sections,
          sessionSelections: {},
          cdiScoringVerified: true,
          ...variant,
        }),
      ).not.toBe(stateSha256);
    }
  });

  it('describes every file by hash, rows and columns, without identities, names, times or record identifiers', () => {
    const manifest = buildManifest(manifestInput);
    expect(manifest.filename).toBe(MANIFEST_FILENAME);
    expect(buildManifest(manifestInput).content).toBe(manifest.content);
    const parsed = JSON.parse(manifest.content) as {
      analysis_version: string;
      statistics: string;
      counts: Record<string, number>;
      files: { name: string; sha256: string; rows: number; columns: string[] }[];
      provenance: { gaze_source_sha256: string[]; aoi_versions: string[] };
    };
    expect(parsed.analysis_version).toBe(analysisVersionLabel('PILOT-1', stateSha256));
    expect(parsed.statistics).toMatch(/^none/);
    expect(parsed.counts).toMatchObject({ children: 2, h1_rows: 1, h2_rows: 1, h3_rows: 0, sections_counted: 4 });
    expect(parsed.files.map((file) => file.name)).toEqual(resumed.tables.map((table) => table.filename));
    for (const file of parsed.files) {
      const table = tableOf(resumed.tables, file.name);
      expect(file.sha256).toBe(fileSha256(toExportFile(table).content));
      expect(file.rows).toBe(table.rows.length);
      expect(file.columns).toEqual(table.headers);
    }
    expect(parsed.provenance).toEqual({
      gaze_source_sha256: [FILE.sha256],
      reference_images: ['TEST-1/spread-1/r1'],
      aoi_versions: ['AOI-1'],
    });
    for (const forbidden of ['RA-01', 'fixations.csv', 'R-007-HE', c1.hebrewRef, 'C-007', '2026-12-01T', 'RL-AR']) {
      expect(manifest.content, forbidden).not.toContain(forbidden);
    }
  });

  it('records the export with the run, the state, every file hash and row count, and the exporter only', () => {
    const manifest = buildManifest(manifestInput);
    const chosen = [tableOf(resumed.tables, H1_EXPORT_FILENAME), tableOf(resumed.tables, H2_EXPORT_FILENAME)];
    const exported = [...chosen.map(toExportFile), manifest];
    const changes = buildExportRecordChanges({
      dataset,
      runId,
      stateSha256,
      files: exported,
      rowCounts: { [H1_EXPORT_FILENAME]: 1, [H2_EXPORT_FILENAME]: 1, [MANIFEST_FILENAME]: 0 },
      warnings,
      analyses: resumed.analyses,
      ...{ researcherCode: 'RA-02', now: NOW },
    });
    const record = at(changes.analysisExports ?? [], 0);
    expect(record).toMatchObject({
      runId,
      analysisStateSha256: stateSha256,
      specVersion: 'daniel-test-analysis-1',
      childCount: 2,
      h1Count: 1,
      h2Count: 1,
      h3Count: 0,
      exportedBy: 'RA-02',
      exportedAt: NOW.toISOString(),
    });
    expect(record?.files).toEqual(
      exported.map((file) => ({
        name: file.filename,
        sha256: fileSha256(file.content),
        rowCount: file.filename === MANIFEST_FILENAME ? 0 : 1,
      })),
    );
    // הרישום אינו מכיל קוד נבדק או ערך מחקרי.
    expect(JSON.stringify(record)).not.toContain('"007"');
    expect(JSON.stringify(record)).not.toContain('012A');
  });
});

/* ---------- קובצי המדדים ---------- */

describe('Recording_Metrics.csv and Spread_Metrics.csv', () => {
  const { dataset, runId } = savedRun();
  const { tables } = resume(dataset, runId, [FILE]);

  it('writes one row per recording with summed durations, true zeros as 0 and unknown values as blanks', () => {
    const rows = csvRows(tableOf(tables, RECORDING_METRICS_FILENAME));
    expect(rows[0]).toEqual([...RECORDING_METRICS_HEADERS]);
    const column = (name: string) => RECORDING_METRICS_HEADERS.indexOf(name);
    const pick = (row: readonly string[] | undefined, names: readonly string[]) => names.map((name) => row?.[column(name)]);
    const names = [
      'participant_id',
      'analysis_id',
      'session_number',
      'printed_language',
      'recording_key',
      'clip_index',
      'section_count',
      'print_ms',
      'print_count',
      'illustration_ms',
      'off_book_ms',
      'in_selected_session',
    ];
    expect(rows.slice(1).map((row) => pick(row, names))).toEqual([
      ['007', 'P_007', '1', 'hebrew', '007-S1-HE-1', '1', '2', '2000', '2', '48000', '0', '1'],
      ['007', 'P_007', '1', 'english', '007-S1-EN-1', '1', '1', '3000', '1', '47000', '0', '1'],
      ['012A', 'P_012A', '1', 'hebrew', '012A-S1-HE-1', '1', '1', '0', '0', '4000', '0', '1'],
    ]);
    expect(rows[1]?.[column('gaze_source_sha256')]).toBe(FILE.sha256);
    expect(rows[1]?.[column('aoi_versions')]).toBe('AOI-1');
  });

  it('writes one row per recording and reference image, numbering spreads by their place among the spreads', () => {
    const rows = csvRows(tableOf(tables, SPREAD_METRICS_FILENAME));
    expect(rows[0]).toEqual([...SPREAD_METRICS_HEADERS]);
    const column = (name: string) => SPREAD_METRICS_HEADERS.indexOf(name);
    expect(
      rows.slice(1).map((row) =>
        ['participant_id', 'recording_key', 'image_kind', 'spread_number', 'section_count', 'print_ms', 'illustration_ms'].map(
          (name) => row[column(name)],
        ),
      ),
    ).toEqual([
      ['007', '007-S1-HE-1', 'spread', '1', '2', '2000', '48000'],
      ['007', '007-S1-EN-1', 'spread', '1', '1', '3000', '47000'],
      ['012A', '012A-S1-HE-1', 'spread', '1', '1', '0', '4000'],
    ]);
  });

  it('keeps H1 and H2 independent of H3, one participant per row, with codes as text', () => {
    const h1 = csvRows(tableOf(tables, H1_EXPORT_FILENAME));
    const h2 = csvRows(tableOf(tables, H2_EXPORT_FILENAME));
    // אין תצפית H3 לאף ילד/ה, ו-007 עדיין נכלל/ת ב-H1 וב-H2.
    expect(h1.slice(1).map((row) => row[0])).toEqual(['007']);
    expect(h2.slice(1).map((row) => row[0])).toEqual(['007']);
    expect(analysisIdOf('007')).toBe('P_007');
    expect(analysisIdOf('012A')).toBe('P_012A');
  });
});

/* ---------- גיבוי ---------- */

describe('backup version 8', () => {
  const exportedAt = new Date('2026-12-20T12:00:00.000Z');
  const ANALYSIS_KEYS = [
    'analysisRuns',
    'analysisSourceFiles',
    'analysisLabelAssignments',
    'analysisReferenceConfirmations',
    'analysisAoiVersions',
    'analysisSectionReviews',
    'analysisSessionChoices',
    'analysisExports',
  ] as const;

  function withExport() {
    const { dataset, runId } = savedRun();
    const resumed = resume(dataset, runId, [FILE]);
    const files = resumed.tables.map(toExportFile);
    const changes = buildExportRecordChanges({
      dataset,
      runId,
      stateSha256: 'a'.repeat(64),
      files,
      rowCounts: Object.fromEntries(resumed.tables.map((table) => [table.filename, table.rows.length])),
      warnings: [{ code: 'h3_not_reviewed', count: 2 }],
      analyses: resumed.analyses,
      researcherCode: 'RA-01',
      now: NOW,
    });
    // אישור תמונת ייחוס של תיקיית ייצוא מקורי ובחירת מפגש, כדי שכל סוגי הרשומות ייבדקו.
    return applyDatasetChanges(dataset, {
      ...changes,
      analysisReferenceConfirmations: [
        {
          id: 'RL-AC-0001',
          runId,
          groupSha256: 'b'.repeat(64),
          referenceImageId: c1.hebrewImageId,
          basis: 'manual',
          exportImageSha256: 'c'.repeat(64),
          decidedBy: 'RA-01',
          decidedAt: NOW.toISOString(),
        },
      ],
      analysisSessionChoices: [
        { id: 'RL-AX-00001', runId, childId: c1.childId, sessionId: c1.sessionId, decidedBy: 'RA-01', decidedAt: NOW.toISOString() },
      ],
    });
  }

  it('keeps every analysis record, and reads version 7 without them', () => {
    const dataset = withExport();
    expect(BACKUP_SCHEMA_VERSION).toBe(12);
    const restored = parseBackup(JSON.stringify(createBackup(dataset, exportedAt)));
    expect(restored).toMatchObject({ ok: true });
    for (const key of ANALYSIS_KEYS) {
      expect(restored.ok && restored.dataset[key], key).toEqual(dataset[key]);
      expect(dataset[key].length, key).toBeGreaterThan(0);
    }

    const v7 = structuredClone(createBackup(dataset, exportedAt)) as unknown as {
      schemaVersion: number;
      dataset: Record<string, unknown>;
    };
    v7.schemaVersion = 7;
    // גרסה 7 לא הכירה את סביבת הניתוח: קובץ שכולל אותה אינו תקין.
    expect(parseBackup(JSON.stringify(v7))).toMatchObject({ ok: false, error: 'invalid_structure' });
    for (const key of ANALYSIS_KEYS) delete v7.dataset[key];
    // גרסה 7 גם לא הכירה את הגדרות ה-AOI (גרסה 9).
    delete v7.dataset.aoiSets;
    // ולא את המדידה המקומית (גרסה 10).
    delete v7.dataset.analysisCoordinateVerifications;
    delete v7.dataset.analysisReviewHistory;
    // ולא את החלטות הכפולה (גרסה 11).
    delete v7.dataset.spreadDecisions;
    // ולא את המבנה המחקרי והחלטות התקינות (גרסה 12).
    delete v7.dataset.editionStructures;
    delete v7.dataset.integrityDecisions;
    const older = parseBackup(JSON.stringify(v7));
    expect(older).toMatchObject({ ok: true });
    for (const key of ANALYSIS_KEYS) expect(older.ok && older.dataset[key], key).toEqual([]);
  });

  it('rejects analysis records that the database would refuse', () => {
    const dataset = withExport();
    const review = at(dataset.analysisSectionReviews, 0);
    if (review === undefined) throw new Error('no review');
    const invalid: StudyDataset[] = [
      // אישור ללא גרסת AOI.
      { ...dataset, analysisSectionReviews: [{ ...review, aoiVersionId: null }] },
      // דחייה ללא סיבה.
      { ...dataset, analysisSectionReviews: [{ ...review, decision: 'rejected', reason: null }] },
      // גיבוב שאינו SHA-256.
      { ...dataset, analysisSectionReviews: [{ ...review, sectionSha256: 'fixations.csv' }] },
      // קוד ריצה עם רווח.
      { ...dataset, analysisRuns: dataset.analysisRuns.map((run) => ({ ...run, code: 'PILOT 1' })) },
    ];
    for (const entry of invalid) {
      expect(parseBackup(JSON.stringify(createBackup(entry, exportedAt)))).toMatchObject({ ok: false });
    }
  });
});
