import { describe, expect, it } from 'vitest';
import type { GazeSectionReview, StudyDataset } from '../models';
import {
  assessAnalysis,
  buildAnalysisExports,
  buildAnalysisExportTables,
  DATA_DICTIONARY,
  DICTIONARY_EXPORT_FILENAME,
  EXCLUSIONS_EXPORT_FILENAME,
  H1_EXPORT_FILENAME,
  H1_EXPORT_HEADERS,
  H2_EXPORT_FILENAME,
  H2_EXPORT_HEADERS,
  MASTER_EXPORT_FILENAME,
  MASTER_EXPORT_HEADERS,
  RECORDING_METRICS_FILENAME,
  RECORDING_METRICS_HEADERS,
  SPREAD_METRICS_FILENAME,
  SPREAD_METRICS_HEADERS,
  type AnalysisOptions,
  type ChildAnalysis,
} from '../services/analysisExports';
import { formatCsvNumber, parseCsv } from '../services/csv';
import {
  addGazeFile,
  listQuarantinedFixations,
  sectionKeyOf,
  type GazeSourceFile,
} from '../services/gazeImport';
import {
  buildH3Exports,
  H3_EXCLUSION_HEADERS,
  H3_EXPORT_FILENAME,
  H3_EXPORT_HEADERS,
} from '../services/h3Assessment';
import { paDifference, paMean, printAttentionRatio, roundRatio, sumSegments } from '../services/printAttention';
import {
  at,
  conditionsFor,
  h3Decision,
  observation,
  questionnaire,
  recording,
  session,
  verifiedAs,
} from './fixtures';
import {
  analyzeApproved,
  approvedReview,
  canonicalSettings,
  fixationCsv,
  gazeDataset,
  gazeFile,
  segmentRows,
  type FixationRowSpec,
  type GazeChildFixture,
} from './gazeFixtures';

/*
 * מדד הקשב לטקסט, הזכאות לפי השערה וקובצי הניתוח (שלב 13). כל הנתונים סינתטיים. כל זוג
 * במקטעים הוא (טקסט, איור) במילישניות.
 */

const VERIFIED: AnalysisOptions = { sessionSelections: {}, cdiScoringVerified: true };
const NOT_VERIFIED: AnalysisOptions = { sessionSelections: {}, cdiScoringVerified: false };

function bodyLines(content: string): string[] {
  return content.replace(/^\uFEFF/, '').split('\r\n').filter((line) => line !== '');
}

function imageResolver(children: readonly GazeChildFixture[]) {
  const images = new Map<string, string>();
  for (const entry of children) {
    images.set(entry.hebrewRef, entry.hebrewImageId);
    images.set(entry.englishRef, entry.englishImageId);
  }
  return (ref: string): string => {
    const found = images.get(ref.replace(/-s2$/, ''));
    if (found === undefined) throw new Error(`no image for ${ref}`);
    return found;
  };
}

/** מאשר את כל המקטעים של הקבצים (עם תמונת הייחוס המתאימה וגרסת AOI). */
function approveAll(
  files: readonly GazeSourceFile[],
  rows: readonly FixationRowSpec[],
  imageOf: (ref: string) => string,
): Record<string, GazeSectionReview> {
  const reviews: Record<string, GazeSectionReview> = {};
  for (const file of files) {
    for (const row of rows) {
      reviews[sectionKeyOf(file.sha256, row.recording, row.enrichment ?? 'enr-1', row.section)] = approvedReview(
        imageOf(row.recording),
      );
    }
  }
  return reviews;
}

function analysisOf(analyses: readonly ChildAnalysis[], code: string): ChildAnalysis {
  const found = analyses.find((entry) => entry.child.code === code);
  if (found === undefined) throw new Error(`no analysis for ${code}`);
  return found;
}

function tableOf(content: string): string[][] {
  const parsed = parseCsv(content.replace(/^\uFEFF/, ''));
  if (!parsed.ok) throw new Error('CSV did not parse');
  return [parsed.table.headers, ...parsed.table.rows];
}

/* ---------- מערך הנתונים של הבדיקות ---------- */

/**
 * 001 – הדוגמה המחייבת. 002 – אין CDI-III. 003 – אנגלית חסרה. 004 – מכנה 0 באנגלית.
 * 005 – אפס אמיתי בעברית, וגיל שלא הוזן. 006 – H3 בלבד, ללא נתוני מבט. 007 – קיבוע עם
 * תוויות סותרות.
 */
function buildStudy(): { dataset: StudyDataset; children: GazeChildFixture[]; rows: FixationRowSpec[] } {
  const base = gazeDataset(['001', '002', '003', '004', '005', '006', '007']);
  const [c1, c2, c3, c4, c5, c6, c7] = [0, 1, 2, 3, 4, 5, 6].map((index) => at(base.children, index));
  if (!c1 || !c2 || !c3 || !c4 || !c5 || !c6 || !c7) throw new Error('fixture');

  const rows: FixationRowSpec[] = [
    // 001: עברית (1000, 9000) + (1000, 39000); אנגלית (3000, 47000).
    ...segmentRows(c1.hebrewRef, 'spread-1', 1000, 9000, 0),
    ...segmentRows(c1.hebrewRef, 'spread-2', 1000, 39000, 20000),
    ...segmentRows(c1.englishRef, 'spread-1', 3000, 47000, 0),
    // 002: יחסים תקפים, אין שאלון.
    ...segmentRows(c2.hebrewRef, 'spread-1', 500, 1500, 0),
    ...segmentRows(c2.englishRef, 'spread-1', 1000, 1000, 0),
    // 003: עברית בלבד.
    ...segmentRows(c3.hebrewRef, 'spread-1', 1000, 1000, 0),
    // 004: עברית תקפה; באנגלית רק קיבוע שלא סווג (טקסט 0, איור 0).
    ...segmentRows(c4.hebrewRef, 'spread-1', 1000, 3000, 0),
    { recording: c4.englishRef, section: 'spread-1', fixation: 'u1', start: 0, duration: 800, label: 'OTHER' },
    // 005: אפס אמיתי בעברית (טקסט 0, איור 4000); אנגלית (1000, 3000).
    ...segmentRows(c5.hebrewRef, 'spread-1', 0, 4000, 0),
    ...segmentRows(c5.englishRef, 'spread-1', 1000, 3000, 0),
    // 007: שני קיבועים תקינים, וקיבוע אחד בשתי שורות עם תוויות שונות (5000 כל אחת).
    ...segmentRows(c7.hebrewRef, 'spread-1', 2000, 2000, 0),
    { recording: c7.hebrewRef, section: 'spread-1', fixation: 'c1', start: 5000, duration: 5000, label: 'PRINT' },
    { recording: c7.hebrewRef, section: 'spread-1', fixation: 'c1', start: 5000, duration: 5000, label: 'ILLUSTRATION' },
    ...segmentRows(c7.englishRef, 'spread-1', 1000, 3000, 0),
  ];

  const completed = (id: string, childId: string, score: number | null) =>
    questionnaire(id, childId, { status: 'completed', completedOn: '2026-12-02', vocabularyScore: score });
  const fictional = (sessionId: string) => {
    const found = base.dataset.conditions.find(
      (condition) => condition.sessionId === sessionId && condition.type === 'fictional_script',
    );
    if (found === undefined) throw new Error('no fictional condition');
    return found.id;
  };
  const dataset: StudyDataset = {
    ...base.dataset,
    sessions: base.dataset.sessions.map((entry) => (entry.id === c5.sessionId ? { ...entry, ageMonths: null } : entry)),
    questionnaires: [
      completed('Q-001', c1.childId, 120),
      completed('Q-003', c3.childId, 90),
      completed('Q-004', c4.childId, 75),
      completed('Q-005', c5.childId, 60),
      completed('Q-006', c6.childId, 101),
      completed('Q-007', c7.childId, 88),
    ],
    pageTurnCodings: [observation('PT-006', fictional(c6.sessionId), { direction: 'right_to_left' })],
    h3Decisions: [h3Decision('H3-006', c6.childId, { codingId: 'PT-006' })],
  };
  return { dataset, children: base.children, rows };
}

const study = buildStudy();
const imageOf = imageResolver(study.children);
const fixationFile = gazeFile('fixations', 'fixations.csv', fixationCsv(study.rows));
const gaze = analyzeApproved(
  study.dataset,
  [fixationFile],
  canonicalSettings(),
  approveAll([fixationFile], study.rows, imageOf),
);
const analyses = assessAnalysis(study.dataset, gaze.sections, VERIFIED);
const files = buildAnalysisExports(study.dataset, analyses, VERIFIED);

function fileContent(filename: string): string {
  const found = files.find((file) => file.filename === filename);
  if (found === undefined) throw new Error(`no file ${filename}`);
  return found.content;
}

/* ---------- בדיקות ---------- */

describe('print attention ratio', () => {
  it('returns null for a zero denominator and 0 for print 0 with illustration', () => {
    expect(printAttentionRatio(0, 0)).toBeNull();
    expect(printAttentionRatio(0, 4000)).toBe(0);
    expect(printAttentionRatio(2000, 48000)).toBe(0.04);
    expect(printAttentionRatio(-1, 10)).toBeNull();
    expect(printAttentionRatio(Number.NaN, 10)).toBeNull();
  });

  it('sums segments before the ratio instead of averaging per-segment ratios', () => {
    const sums = sumSegments([
      { printMs: 1000, illustrationMs: 9000 },
      { printMs: 1000, illustrationMs: 39000 },
    ]);
    expect(sums).toEqual({ printMs: 2000, illustrationMs: 48000 });
    expect(printAttentionRatio(sums.printMs, sums.illustrationMs)).toBe(0.04);
    // ממוצע היחסים של שתי הכפולות היה נותן 0.0625 – ערך שגוי.
    expect((0.1 + 0.025) / 2).toBe(0.0625);
  });

  it('computes the mean and difference only when both ratios exist, without floating noise', () => {
    expect(paMean(0.04, 0.06)).toBe(0.05);
    expect(paDifference(0.04, 0.06)).toBe(-0.02);
    expect(0.04 - 0.06).not.toBe(-0.02);
    expect(paMean(0.04, null)).toBeNull();
    expect(paDifference(null, 0.06)).toBeNull();
    expect(Object.is(roundRatio(-0), 0)).toBe(true);
  });
});

describe('print attention per child', () => {
  it('reproduces the required fixture: HE .04, EN .06, mean .05, HE minus EN −.02', () => {
    const entry = analysisOf(analyses, '001');
    expect(entry.pa.hebrew).toMatchObject({ status: 'computed', printMs: 2000, illustrationMs: 48000, ratio: 0.04 });
    expect(entry.pa.hebrew.sections).toHaveLength(2);
    expect(entry.pa.english).toMatchObject({ status: 'computed', printMs: 3000, illustrationMs: 47000, ratio: 0.06 });
    expect(entry.pa.paMean).toBe(0.05);
    expect(entry.pa.paDifference).toBe(-0.02);
    expect(entry.pa.basis).toBe('only_session_with_data');
    expect(entry.h1).toEqual({ eligible: true });
    expect(entry.h2).toEqual({ eligible: true });
    expect(entry.ageMonths).toBe(34.5);
    expect(entry.cdiVocabularyRaw).toBe(120);
  });

  it('keeps one missing language missing and does not substitute the other', () => {
    const entry = analysisOf(analyses, '003');
    expect(entry.pa.hebrew.ratio).toBe(0.5);
    expect(entry.pa.english).toMatchObject({ status: 'no_approved_sections', printMs: null, ratio: null });
    expect(entry.pa.paMean).toBeNull();
    expect(entry.pa.paDifference).toBeNull();
    expect(entry.h1).toEqual({ eligible: false, reason: 'pa_missing', details: ['en_no_approved_sections'] });
    expect(entry.h2).toMatchObject({ eligible: false, reason: 'pa_mean_missing' });
  });

  it('treats a zero denominator as missing, never as 0', () => {
    const entry = analysisOf(analyses, '004');
    expect(entry.pa.english).toMatchObject({
      status: 'zero_denominator',
      printMs: 0,
      illustrationMs: 0,
      ratio: null,
    });
    expect(entry.pa.english.sections).toHaveLength(1);
    expect(entry.h1).toEqual({ eligible: false, reason: 'pa_missing', details: ['en_zero_denominator'] });
  });

  it('keeps a genuine zero (print 0 with illustration) as 0', () => {
    const entry = analysisOf(analyses, '005');
    expect(entry.pa.hebrew).toMatchObject({ status: 'computed', printMs: 0, illustrationMs: 4000, ratio: 0 });
    expect(entry.pa.english.ratio).toBe(0.25);
    expect(entry.pa.paMean).toBe(0.125);
    expect(entry.pa.paDifference).toBe(-0.25);
    expect(entry.h1).toEqual({ eligible: true });
    // הגיל לא הוזן במפגש: H2 אינו זכאי, H1 כן.
    expect(entry.ageMonths).toBeNull();
    expect(entry.h2).toEqual({ eligible: false, reason: 'age_missing', details: [] });
  });

  it('quarantines a fixation with conflicting labels instead of counting it twice', () => {
    const entry = analysisOf(analyses, '007');
    expect(entry.pa.hebrew).toMatchObject({ printMs: 2000, illustrationMs: 2000, ratio: 0.5 });
    const quarantined = listQuarantinedFixations(gaze).filter((row) => row.fixationId === 'c1');
    expect(quarantined).toHaveLength(2);
    expect(quarantined.every((row) => row.quarantine === 'multiple_labels')).toBe(true);
    expect(entry.h1).toEqual({ eligible: true });
  });

  it('lets a child be eligible for H3 only, independently of gaze data and CDI-III', () => {
    const entry = analysisOf(analyses, '006');
    expect(entry.h3.outcome).toMatchObject({ status: 'eligible', firstTurn: 'right_to_left', hebrewConsistent: 0 });
    expect(entry.h1).toEqual({ eligible: false, reason: 'no_approved_gaze_data', details: [] });
    expect(entry.h2).toMatchObject({ eligible: false, reason: 'pa_mean_missing' });
    expect(entry.pa.session).toBeNull();
  });

  it('excludes H2 for a missing questionnaire, and for everyone until the CDI-III field is verified', () => {
    expect(analysisOf(analyses, '002').h1).toEqual({ eligible: true });
    expect(analysisOf(analyses, '002').h2).toEqual({ eligible: false, reason: 'cdi_missing', details: [] });

    const unverified = assessAnalysis(study.dataset, gaze.sections, NOT_VERIFIED);
    expect(analysisOf(unverified, '001').h1).toEqual({ eligible: true });
    expect(analysisOf(unverified, '001').h2).toEqual({
      eligible: false,
      reason: 'cdi_scoring_not_verified',
      details: [],
    });
    expect(analysisOf(unverified, '002').h2).toEqual({
      eligible: false,
      reason: 'cdi_scoring_not_verified',
      details: ['cdi_missing'],
    });
    expect(unverified.every((entry) => !entry.h2.eligible)).toBe(true);
  });

  it('never infers a score from completion and keeps the raw score as entered', () => {
    const dataset: StudyDataset = {
      ...study.dataset,
      questionnaires: [
        questionnaire('Q-001', at(study.children, 0).childId, { status: 'completed', vocabularyScore: null }),
        questionnaire('Q-007', at(study.children, 6).childId, { status: 'sent', vocabularyScore: 77 }),
        questionnaire('Q-002a', at(study.children, 1).childId, { status: 'completed', vocabularyScore: 10 }),
        questionnaire('Q-002b', at(study.children, 1).childId, { status: 'completed', vocabularyScore: 12 }),
      ],
    };
    const result = assessAnalysis(dataset, gaze.sections, VERIFIED);
    expect(analysisOf(result, '001').h2).toEqual({ eligible: false, reason: 'cdi_score_missing', details: [] });
    expect(analysisOf(result, '001').cdiVocabularyRaw).toBeNull();
    // שאלון שלא הושלם אינו ציון, גם כשהוזן בו מספר.
    expect(analysisOf(result, '007').h2).toEqual({ eligible: false, reason: 'cdi_not_completed', details: [] });
    // שני שאלונים – אין בחירה אוטומטית ביניהם.
    expect(analysisOf(result, '002').h2).toEqual({ eligible: false, reason: 'cdi_multiple', details: [] });
    expect(analysisOf(result, '002').cdiVocabularyRaw).toBeNull();
    expect(result.every((entry) => entry.h1.eligible === analysisOf(analyses, entry.child.code).h1.eligible)).toBe(true);
  });

  it('excludes a withdrawn child from every hypothesis but keeps the computed values', () => {
    const dataset: StudyDataset = {
      ...study.dataset,
      participants: study.dataset.participants.map((entry) =>
        entry.id === at(study.children, 0).childId ? { ...entry, status: 'withdrawn' as const } : entry,
      ),
    };
    const entry = analysisOf(assessAnalysis(dataset, gaze.sections, VERIFIED), '001');
    expect(entry.pa.hebrew.ratio).toBe(0.04);
    expect(entry.h1).toEqual({ eligible: false, reason: 'withdrawn', details: [] });
    expect(entry.h2).toEqual({ eligible: false, reason: 'withdrawn', details: [] });
    expect(entry.h3.outcome).toMatchObject({ status: 'excluded', reason: 'withdrawn' });
  });

  it('does not count sections that are not approved', () => {
    const pending = analyzeApproved(study.dataset, [fixationFile], canonicalSettings(), {});
    const result = assessAnalysis(study.dataset, pending.sections, VERIFIED);
    expect(result.every((entry) => entry.pa.session === null && !entry.h1.eligible)).toBe(true);
  });
});

describe('duplicate files and repeated runs', () => {
  it('refuses a file whose content was already selected', () => {
    const outcome = addGazeFile([fixationFile], gazeFile('fixations', 'copy.csv', fixationCsv(study.rows)));
    expect(outcome.status).toBe('duplicate_file');
  });

  it('quarantines a repeated run and never adds the two files together', () => {
    const c1 = at(study.children, 0);
    const own = study.rows.filter((row) => row.recording === c1.hebrewRef || row.recording === c1.englishRef);
    const firstFile = gazeFile('fixations', 'run-1.csv', fixationCsv(own));
    // אותו תוכן עם שורת רווח בסוף: גיבוב אחר, אותם מקטעים.
    const secondFile = gazeFile('fixations', 'run-2.csv', `${fixationCsv(own)}\r\n`);
    expect(firstFile.sha256).not.toBe(secondFile.sha256);
    const reviews = approveAll([firstFile, secondFile], own, imageOf);

    const both = analyzeApproved(study.dataset, [firstFile, secondFile], canonicalSettings(), reviews);
    expect(both.sections.every((section) => section.conflicts.includes('repeated_run') && !section.counted)).toBe(true);
    const blocked = analysisOf(assessAnalysis(study.dataset, both.sections, VERIFIED), '001');
    expect(blocked.pa.session).toBeNull();
    expect(blocked.h1).toMatchObject({ eligible: false, reason: 'no_approved_gaze_data' });

    // לאחר דחיית המקטעים של ההרצה השנייה – הסכומים של הרצה אחת בלבד.
    const rejected = Object.fromEntries(
      Object.entries(reviews).map(([key, review]) => [
        key,
        key.includes(secondFile.sha256) ? { ...review, status: 'rejected' as const } : review,
      ]),
    );
    const resolved = analyzeApproved(study.dataset, [firstFile, secondFile], canonicalSettings(), rejected);
    const entry = analysisOf(assessAnalysis(study.dataset, resolved.sections, VERIFIED), '001');
    expect(entry.pa.hebrew).toMatchObject({ printMs: 2000, illustrationMs: 48000, ratio: 0.04 });
    expect(entry.pa.english).toMatchObject({ printMs: 3000, illustrationMs: 47000, ratio: 0.06 });
  });
});

describe('session selection', () => {
  /** ל-001 מפגש שני עם נתונים אחרים: עברית (1000, 1000), אנגלית (1000, 3000). */
  function twoSessions() {
    const c1 = at(study.children, 0);
    const second = session('S-001-B', c1.childId, { sequence: 2, ageMonths: 40.2 });
    const conditions = conditionsFor(second.id, 'A');
    const hebrew = conditions.find((condition) => condition.type === 'hebrew');
    const english = conditions.find((condition) => condition.type === 'english');
    if (!hebrew || !english) throw new Error('fixture');
    const dataset: StudyDataset = {
      ...study.dataset,
      sessions: [...study.dataset.sessions, second],
      conditions: [...study.dataset.conditions, ...conditions],
      recordings: [
        ...study.dataset.recordings,
        recording('R-001-HE-B', second.id, null, { ...verifiedAs(hebrew), pupilCloudId: `${c1.hebrewRef}-s2` }),
        recording('R-001-EN-B', second.id, null, { ...verifiedAs(english), pupilCloudId: `${c1.englishRef}-s2` }),
      ],
    };
    const rows = [
      ...study.rows,
      ...segmentRows(`${c1.hebrewRef}-s2`, 'spread-1', 1000, 1000, 0),
      ...segmentRows(`${c1.englishRef}-s2`, 'spread-1', 1000, 3000, 0),
    ];
    const file = gazeFile('fixations', 'two-sessions.csv', fixationCsv(rows));
    const sections = analyzeApproved(dataset, [file], canonicalSettings(), approveAll([file], rows, imageOf)).sections;
    return { dataset, sections, c1, second };
  }

  it('requires an explicit choice when several sessions have data and never averages across them', () => {
    const { dataset, sections, c1, second } = twoSessions();
    const unselected = analysisOf(assessAnalysis(dataset, sections, VERIFIED), '001');
    expect(unselected.pa.selectionRequired).toBe(true);
    expect(unselected.pa.candidateSessions.map((entry) => entry.sequence)).toEqual([1, 2]);
    expect(unselected.pa.hebrew.ratio).toBeNull();
    expect(unselected.pa.paMean).toBeNull();
    expect(unselected.h1).toEqual({
      eligible: false,
      reason: 'session_selection_required',
      details: ['session_1', 'session_2'],
    });

    const chosen = analysisOf(
      assessAnalysis(dataset, sections, { ...VERIFIED, sessionSelections: { [c1.childId]: second.id } }),
      '001',
    );
    expect(chosen.pa.basis).toBe('researcher_choice');
    expect(chosen.pa.hebrew).toMatchObject({ printMs: 1000, illustrationMs: 1000, ratio: 0.5 });
    expect(chosen.pa.english.ratio).toBe(0.25);
    expect(chosen.ageMonths).toBe(40.2);
    expect(chosen.h1).toEqual({ eligible: true });

    const first = analysisOf(
      assessAnalysis(dataset, sections, { ...VERIFIED, sessionSelections: { [c1.childId]: c1.sessionId } }),
      '001',
    );
    expect(first.pa.hebrew.ratio).toBe(0.04);
    expect(first.ageMonths).toBe(34.5);
  });
});

describe('analysis exports', () => {
  it('writes the eight CSV files in order', () => {
    expect(files.map((file) => file.filename)).toEqual([
      H1_EXPORT_FILENAME,
      H2_EXPORT_FILENAME,
      H3_EXPORT_FILENAME,
      MASTER_EXPORT_FILENAME,
      EXCLUSIONS_EXPORT_FILENAME,
      'Recording_Metrics.csv',
      'Spread_Metrics.csv',
      DICTIONARY_EXPORT_FILENAME,
    ]);
    expect(H1_EXPORT_FILENAME).toBe('H1_Paired_T_Test.csv');
    expect(H2_EXPORT_FILENAME).toBe('H2_Multiple_Regression.csv');
    expect(MASTER_EXPORT_FILENAME).toBe('Daniel_Test_Master.csv');
    expect(DICTIONARY_EXPORT_FILENAME).toBe('Data_Dictionary.csv');
    for (const file of files) {
      expect(file.content.startsWith('\uFEFF')).toBe(true);
      expect(file.content).not.toContain('%');
    }
  });

  it('writes the exact H1 and H2 files from the required fixture', () => {
    expect(bodyLines(fileContent(H1_EXPORT_FILENAME))).toEqual([
      H1_EXPORT_HEADERS.join(','),
      '001,0.04,0.06,-0.02,2000,48000,3000,47000',
      '002,0.25,0.5,-0.25,500,1500,1000,1000',
      '005,0,0.25,-0.25,0,4000,1000,3000',
      '007,0.5,0.25,0.25,2000,2000,1000,3000',
    ]);
    expect(bodyLines(fileContent(H2_EXPORT_FILENAME))).toEqual([
      H2_EXPORT_HEADERS.join(','),
      '001,0.05,120,34.5',
      '007,0.375,88,34.5',
    ]);
  });

  it('reuses the H3 implementation unchanged', () => {
    const h3 = buildH3Exports(study.dataset);
    expect(fileContent(H3_EXPORT_FILENAME)).toBe(h3.analysis.content);
    expect(bodyLines(fileContent(H3_EXPORT_FILENAME))).toEqual([H3_EXPORT_HEADERS.join(','), '006,right_to_left,0']);
    const ownH3 = bodyLines(fileContent(EXCLUSIONS_EXPORT_FILENAME)).filter((line) => line.includes(',H3,'));
    expect(ownH3).toEqual(bodyLines(h3.exclusions.content).slice(1));
  });

  it('lists every exclusion per hypothesis with its reason and details', () => {
    const lines = bodyLines(fileContent(EXCLUSIONS_EXPORT_FILENAME));
    expect(lines[0]).toBe(H3_EXCLUSION_HEADERS.join(','));
    expect(lines).toContain('003,H1,pa_missing,en_no_approved_sections');
    expect(lines).toContain('004,H1,pa_missing,en_zero_denominator');
    expect(lines).toContain('006,H1,no_approved_gaze_data,');
    expect(lines).toContain('002,H2,cdi_missing,');
    expect(lines).toContain('005,H2,age_missing,');
    expect(lines).toContain(
      '006,H2,pa_mean_missing,h1_no_approved_gaze_data',
    );
    expect(lines.filter((line) => line.startsWith('001,'))).toEqual(['001,H3,not_reviewed,']);
  });

  it('writes one master row per child with blanks for missing values and provenance', () => {
    const rows = tableOf(fileContent(MASTER_EXPORT_FILENAME));
    const header = at(rows, 0);
    expect(header).toEqual([...MASTER_EXPORT_HEADERS]);
    const column = (name: string) => header.indexOf(name);
    const row = (code: string) => {
      const found = rows.find((entry) => entry[0] === code);
      if (found === undefined) throw new Error(`no row ${code}`);
      return found;
    };
    expect(rows).toHaveLength(8);
    const first = row('001');
    expect(first[column('pa_he')]).toBe('0.04');
    expect(first[column('pa_en')]).toBe('0.06');
    expect(first[column('pa_mean')]).toBe('0.05');
    expect(first[column('pa_he_minus_en')]).toBe('-0.02');
    expect(first[column('sections_he')]).toBe('2');
    expect(first[column('pa_session_number')]).toBe('1');
    expect(first[column('pa_session_basis')]).toBe('only_session_with_data');
    expect(first[column('cdi_scoring_verified')]).toBe('1');
    expect(first[column('eligible_h1')]).toBe('1');
    expect(first[column('gaze_source_sha256')]).toBe(fixationFile.sha256);
    expect(first[column('aoi_versions')]).toBe('AOI-1');
    expect(first[column('reference_images')]).toMatch(/^TEST-\d\/1\/r1;TEST-\d\/1\/r1$/);

    const zero = row('004');
    expect(zero[column('print_ms_en')]).toBe('0');
    expect(zero[column('pa_en')]).toBe('');
    expect(zero[column('pa_mean')]).toBe('');

    const genuine = row('005');
    expect(genuine[column('pa_he')]).toBe('0');
    expect(genuine[column('age_months')]).toBe('');

    const h3Only = row('006');
    expect(h3Only[column('pa_session_number')]).toBe('');
    expect(h3Only[column('sections_he')]).toBe('');
    expect(h3Only[column('first_turn')]).toBe('right_to_left');
    expect(h3Only[column('hebrew_consistent')]).toBe('0');
    expect(h3Only[column('eligible_h3')]).toBe('1');
    expect(h3Only[column('reason_h1')]).toBe('no_approved_gaze_data');
  });

  it('keeps media, times, recording identifiers and reviewer codes out of the analysis files', () => {
    const analysisFiles = files.filter((file) => file.filename !== DICTIONARY_EXPORT_FILENAME);
    for (const file of analysisFiles) {
      expect(file.content).not.toMatch(/pc-\d{3}-(he|en)/);
      expect(file.content).not.toMatch(/R-\d{3}-(HE|EN)/);
      expect(file.content).not.toContain('RA-0');
      expect(file.content).not.toContain('fixations.csv');
      expect(file.content).not.toContain('2026-12-01T');
    }
  });

  it('documents every exported variable in the data dictionary', () => {
    const variables = new Set(DATA_DICTIONARY.map((entry) => entry.variable));
    for (const header of [
      ...H1_EXPORT_HEADERS,
      ...H2_EXPORT_HEADERS,
      ...H3_EXPORT_HEADERS,
      ...MASTER_EXPORT_HEADERS,
      ...H3_EXCLUSION_HEADERS,
      ...RECORDING_METRICS_HEADERS,
      ...SPREAD_METRICS_HEADERS,
    ]) {
      expect(variables.has(header), header).toBe(true);
    }
    expect(variables.size).toBe(DATA_DICTIONARY.length);
    // כל משתנה מתועד עם הקבצים שבהם הוא מופיע.
    const filesOf = (variable: string) => DATA_DICTIONARY.find((entry) => entry.variable === variable)?.files ?? [];
    for (const header of RECORDING_METRICS_HEADERS) expect(filesOf(header), header).toContain(RECORDING_METRICS_FILENAME);
    for (const header of SPREAD_METRICS_HEADERS) expect(filesOf(header), header).toContain(SPREAD_METRICS_FILENAME);
  });

  it('keeps participant codes as text with leading zeros and twin suffixes', () => {
    const base = gazeDataset(['007A']);
    const entry = at(base.children, 0);
    const rows = [
      ...segmentRows(entry.hebrewRef, 'spread-1', 1000, 3000, 0),
      ...segmentRows(entry.englishRef, 'spread-1', 1000, 1000, 0),
    ];
    const file = gazeFile('fixations', 'twin.csv', fixationCsv(rows));
    const sections = analyzeApproved(
      base.dataset,
      [file],
      canonicalSettings(),
      approveAll([file], rows, imageResolver(base.children)),
    ).sections;
    const tables = buildAnalysisExportTables(base.dataset, assessAnalysis(base.dataset, sections, VERIFIED), VERIFIED);
    expect(at(tables, 0).rows).toEqual([['007A', 0.25, 0.5, -0.25, 1000, 3000, 1000, 1000]]);
  });
});

describe('CSV numbers', () => {
  it('writes decimal points without exponents', () => {
    expect(formatCsvNumber(0.04)).toBe('0.04');
    expect(formatCsvNumber(-0.02)).toBe('-0.02');
    expect(formatCsvNumber(1e-7)).toBe('0.0000001');
    expect(formatCsvNumber(-2.5e-8)).toBe('-0.000000025');
    expect(formatCsvNumber(34.5)).toBe('34.5');
    expect(formatCsvNumber(Number.NaN)).toBe('');
  });
});
