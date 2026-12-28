import { describe, expect, it } from 'vitest';
import type { StudyDataset } from '../models';
import { assessAnalysis, buildAnalysisExportTables } from '../services/analysisExports';
import { COVERAGE_ISSUE_TYPES, EMPTY_ISSUE_FILTERS, filterIssues, findOpenTask, ISSUE_SEVERITIES, taskDraftOf } from '../services/coverageIssues';
import { summarizeCoverage } from '../services/coverageSummary';
import { buildTaskChanges } from '../services/taskEditing';
import {
  approvedLocally,
  assessCoverage,
  CODE,
  decision,
  measurementOf,
  savedStudy,
  snapshotOf,
  storedEnrichment,
  storedFile,
  study8775,
} from './coverageFixtures';
import { at, observation, h3Decision, present, recording, spreadSegment } from './fixtures';
import { placedFixations } from './localFixtures';
import { applyDatasetChanges } from '../repositories/applyChanges';

const VERIFIED_SCORE = { sessionSelections: {}, cdiScoringVerified: true };

async function saved() {
  const run = await savedStudy();
  const opened = measurementOf(run.dataset, run.runId, []);
  return { ...run, ...opened, ...assessCoverage(run.dataset, opened.measurement, { analyses: [...opened.analyses] }) };
}

describe('participant 8775 from the saved run to the readiness table', () => {
  it('shows the ratios of the export pipeline exactly', async () => {
    const { readiness, tables } = await saved();
    const entry = at(readiness, 0);
    expect(entry.child.code).toBe(CODE);
    expect(entry.analysis.pa).toMatchObject({
      hebrew: { ratio: 0.2, printMs: 1000, illustrationMs: 4000 },
      english: { ratio: 0.1, printMs: 300, illustrationMs: 2700 },
      paMean: 0.15,
      paDifference: 0.1,
    });
    const h1 = present(tables.find((table) => table.filename === 'H1_Paired_T_Test.csv'));
    const h2 = present(tables.find((table) => table.filename === 'H2_Multiple_Regression.csv'));
    const value = (table: typeof h1, header: string) => table.rows[0]?.[table.headers.indexOf(header)];
    expect(value(h1, 'participant_id')).toBe(CODE);
    expect(value(h1, 'pa_he')).toBe(entry.analysis.pa.hebrew.ratio);
    expect(value(h1, 'pa_en')).toBe(entry.analysis.pa.english.ratio);
    expect(value(h2, 'pa_mean')).toBe(entry.analysis.pa.paMean);
    expect(entry.h1).toMatchObject({ status: 'ready', isPartial: false });
    expect(entry.h2.status).toBe('ready');
  });

  it('sums durations before the ratio when the two recordings are uneven', async () => {
    const base = study8775();
    // 0.5 מתוך 200 ms ו-0.1 מתוך 9,800 ms: ממוצע היחסים 0.3, היחס הנכון 0.108.
    const uneven = {
      ...base,
      hebrewRows: [
        ...placedFixations(base.child.hebrewRef, 'section-he-a', [['print', 100], ['illustration', 100]]),
        ...placedFixations(base.secondRef, 'section-he-b', [['print', 980], ['illustration', 8820]]),
      ],
    };
    const { readiness } = assessCoverage(uneven.dataset, await approvedLocally(uneven));
    expect(readiness[0]?.analysis.pa.hebrew.ratio).toBe(0.108);
  });

  it('changes nothing when the same export is imported again', async () => {
    const run = await savedStudy();
    const once = measurementOf(run.dataset, run.runId, run.groups);
    const files = [storedFile('F-1', { recordingIds: ['R-8775-HE', 'R-8775-HE2'] })];
    const again = snapshotOf(files, [storedEnrichment('E-1', run.hebrew.id, files)]);
    const before = assessCoverage(run.dataset, once.measurement, { analyses: [...once.analyses] });
    const after = assessCoverage(run.dataset, once.measurement, { analyses: [...once.analyses], snapshot: again });
    expect(after.readiness.map((entry) => entry.analysis.pa.paMean)).toEqual([0.15]);
    expect(after.model.rows.map((row) => row.metrics.approved)).toEqual(before.model.rows.map((row) => row.metrics.approved));
  });
});

describe('readiness by hypothesis', () => {
  const statusesOf = (dataset: StudyDataset, input: Awaited<ReturnType<typeof approvedLocally>> | null, options = VERIFIED_SCORE) =>
    at(assessCoverage(dataset, input, { analyses: assessAnalysis(dataset, input?.analysis.sections ?? [], options) }).readiness, 0);

  it('is undetermined for H1 and H2 without a run or open files, never "missing" or zero', () => {
    const { dataset } = study8775();
    const entry = statusesOf(dataset, null);
    expect([entry.h1.status, entry.h2.status]).toEqual(['undetermined', 'undetermined']);
    expect(entry.h1.reasons).toEqual(['no_run']);
    expect(entry.analysis.pa.paMean).toBeNull();
  });

  it('decides each hypothesis on its own: no English book, no questionnaire, no age', async () => {
    const study = study8775();
    const input = await approvedLocally(study);
    const hebrewOnly = { ...study.dataset, recordings: study.dataset.recordings.filter((entry) => entry.conditionId !== study.child.english.id) };
    const one = statusesOf(hebrewOnly, await approvedLocally({ ...study, dataset: hebrewOnly }));
    expect(one).toMatchObject({ hebrew: { status: 'ready' }, english: { status: 'missing', reasons: ['missing_recording'] }, h1: { status: 'missing' }, h2: { status: 'missing' } });

    const noQuestionnaire = statusesOf({ ...study.dataset, questionnaires: [] }, input);
    expect(noQuestionnaire).toMatchObject({ h1: { status: 'ready' }, questionnaire: { status: 'missing', reasons: ['cdi_missing'] }, h2: { status: 'missing', reasons: ['cdi_missing'] } });

    const noAge = statusesOf({ ...study.dataset, sessions: study.dataset.sessions.map((entry) => ({ ...entry, ageMonths: null })) }, input);
    expect(noAge).toMatchObject({ h1: { status: 'ready' }, age: { status: 'missing' }, h2: { status: 'missing' } });

    const unconfirmed = statusesOf(study.dataset, input, { ...VERIFIED_SCORE, cdiScoringVerified: false });
    expect(unconfirmed.h2).toMatchObject({ status: 'awaiting_approval', reasons: ['cdi_scoring_not_verified'] });
  });

  it('keeps H3 independent of gaze, enrichments and the other hypotheses', () => {
    const { dataset, child } = study8775();
    const fictional = present(dataset.conditions.find((entry) => entry.type === 'fictional_script'));
    expect(statusesOf(dataset, null).h3.status).toBe('missing');
    const coded = { ...dataset, pageTurnCodings: [observation('PT-1', fictional.id)] };
    expect(statusesOf(coded, null).h3.status).toBe('awaiting_approval');
    const decided = { ...coded, h3Decisions: [h3Decision('H3-1', child.childId, { codingId: 'PT-1', reason: 'other' })] };
    expect(statusesOf(decided, null).h3.status).toBe('ready');
  });

  it('marks an eligible child as partial while a presented spread is not approved', async () => {
    const study = study8775();
    const edition = present(study.dataset.referenceImages.find((image) => image.id === study.child.hebrewImageId)).editionId;
    const dataset = { ...study.dataset, spreadDecisions: [decision(study.child.hebrew.id, edition, 2)] };
    const entry = statusesOf(dataset, await approvedLocally({ ...study, dataset }));
    expect(entry.h1).toMatchObject({ status: 'ready', isPartial: true });
    expect(entry.hebrew).toMatchObject({ status: 'missing', reasons: ['missing_enrichment'], isPartial: true });
    expect(entry.action).toBe('document_presentation');
  });

  it('includes no withdrawn child in any hypothesis', () => {
    const { dataset } = study8775();
    const withdrawn = { ...dataset, participants: dataset.participants.map((entry) => ({ ...entry, status: 'withdrawn' as const })) };
    const entry = statusesOf(withdrawn, null);
    expect([entry.h1.status, entry.h2.status, entry.h3.status]).toEqual(['not_included', 'not_included', 'not_included']);
    expect(entry.action).toBe('none');
  });

  it('asks to choose a session instead of summing two sessions with data', async () => {
    const base = study8775();
    const first = present(base.dataset.sessions[0]);
    const secondSession = { ...first, id: 'S-SECOND', sequence: 2 };
    const secondHebrew = { ...base.child.hebrew, id: 'S-SECOND:hebrew', sessionId: 'S-SECOND' };
    const dataset = {
      ...base.dataset,
      sessions: [...base.dataset.sessions, secondSession],
      conditions: [...base.dataset.conditions, secondHebrew],
      recordings: base.dataset.recordings.map((entry) =>
        entry.id === 'R-8775-HE2' ? { ...entry, sessionId: 'S-SECOND', conditionId: secondHebrew.id } : entry,
      ),
    };
    const entry = statusesOf(dataset, await approvedLocally({ ...base, dataset }));
    expect(entry.analysis.pa.hebrew.ratio).toBeNull();
    expect(entry.h1.status).not.toBe('ready');
    expect(entry.h1.reasons).toContain('session_selection_required');
  });
});

describe('issues and tasks', () => {
  it('lists every missing item of a new child with a severity and one entry per spread problem', () => {
    const { dataset, child } = study8775();
    const bare = {
      ...dataset,
      questionnaires: [],
      sessions: dataset.sessions.map((entry) => ({ ...entry, ageMonths: null })),
      recordings: [...dataset.recordings, recording('R-NEW', child.sessionId, null)],
      spreadSegments: [spreadSegment('SS-1', 'R-8775-HE', child.hebrewImageId, 0, 1000)],
    };
    const { issues } = assessCoverage(bare, null);
    const types = new Set(issues.map((entry) => entry.type));
    for (const type of ['missing_cdi', 'missing_age', 'unclassified_recording', 'missing_enrichment', 'presentation_unknown', 'missing_reference_image', 'unresolved_page_turn'] as const) {
      expect(types).toContain(type);
    }
    expect(issues.find((entry) => entry.type === 'presentation_unknown' && entry.language === 'english')).toMatchObject({ count: 2, ordinal: 1 });
    expect(issues.every((entry) => entry.severity === ISSUE_SEVERITIES[entry.type])).toBe(true);
    expect(new Set(issues.map((entry) => entry.key)).size).toBe(issues.length);
    expect(COVERAGE_ISSUE_TYPES).toHaveLength(21);
  });

  it('filters by code, type, language and researcher', () => {
    const { issues } = assessCoverage(study8775().dataset, null);
    expect(filterIssues(issues, { ...EMPTY_ISSUE_FILTERS, search: '877', type: 'presentation_unknown', language: 'hebrew' })).toHaveLength(1);
    expect(filterIssues(issues, { ...EMPTY_ISSUE_FILTERS, researcherId: 'nobody' })).toEqual([]);
  });

  it('prefills a task without the code in the title and finds the open one instead of a second', () => {
    const { dataset } = study8775();
    const entry = at(assessCoverage(dataset, null).issues, 0);
    const draft = taskDraftOf(entry, 'תיעוד כפולות');
    expect(draft).toMatchObject({ participantId: 'C-8775', title: 'תיעוד כפולות' });
    expect(draft.title).not.toContain(CODE);
    expect(findOpenTask(dataset, draft)).toBeNull();
    const withTask = applyDatasetChanges(dataset, buildTaskChanges(dataset, null, draft).changes);
    expect(findOpenTask(withTask, draft)).not.toBeNull();
    const done = { ...withTask, tasks: withTask.tasks.map((task) => ({ ...task, status: 'done' as const })) };
    expect(findOpenTask(done, draft)).toBeNull();
  });
});

describe('overview figures', () => {
  const summaryOf = (dataset: StudyDataset, result: ReturnType<typeof assessCoverage>, measurement: Parameters<typeof assessCoverage>[1]) =>
    summarizeCoverage({ dataset, ...result, measurement, snapshot: snapshotOf(), registry: 'ready', verifiedGroups: new Set() });

  it('shows unknown values as null before a run is chosen', () => {
    const { dataset } = study8775();
    const summary = summaryOf(dataset, assessCoverage(dataset, null), null);
    expect(summary).toMatchObject({
      participants: 1,
      participantsWithRecordings: 1,
      recordings: 3,
      awaitingClassification: 0,
      enrichments: 0,
      expectedCombinations: 0,
      unknownPresentation: 4,
      awaitingVerification: null,
      approvedCombinations: null,
      ready: { h1: null, h2: null, h3: 0 },
    });
    expect(summary.progress.approval).toBeNull();
    expect(summary.progress.coordinates).toBeNull();
    expect(summary.progress.classification).toEqual({ numerator: 3, denominator: 3 });
    expect(summary.progress.aoi).toEqual({ numerator: 2, denominator: 4 });
  });

  it('counts recording-spread combinations from evidence, not from every recording and spread', async () => {
    const result = await saved();
    const summary = summaryOf(result.dataset, result, result.measurement);
    // שתי הקלטות עברית ואחת אנגלית, כל אחת בכפולה אחת; שתי הכפולות האחרות לא ידועות.
    expect(summary).toMatchObject({ expectedCombinations: 3, combinationsWithData: 3, approvedCombinations: 3, unknownPresentation: 2 });
    expect(summary.ready).toMatchObject({ h1: 1, h2: 1 });
    expect(summary.progress.approval).toEqual({ numerator: 2, denominator: 2 });
    expect(summary.progress.coordinates).toMatchObject({ denominator: 2 });
  });

  it('reports the registry as unknown for a role that can not read it', () => {
    const { dataset } = study8775();
    const result = assessCoverage(dataset, null);
    const summary = summarizeCoverage({ dataset, ...result, measurement: null, snapshot: null, registry: 'denied', verifiedGroups: new Set() });
    expect(summary.enrichments).toBeNull();
    expect(summary.progress.references).toBeNull();
    expect(summary.progress.enrichment).toBeNull();
  });
});

it('keeps the analysis tables of a dataset untouched by a spread decision', async () => {
  const run = await savedStudy();
  const edition = present(run.dataset.referenceImages.find((image) => image.id === run.study.child.hebrewImageId)).editionId;
  const before = measurementOf(run.dataset, run.runId, []);
  const decided = { ...run.dataset, spreadDecisions: [decision(run.study.child.hebrew.id, edition, 1, { decision: 'excluded', reason: 'other' })] };
  const after = measurementOf(decided, run.runId, []);
  const tables = (dataset: StudyDataset, state: typeof before) => buildAnalysisExportTables(dataset, state.analyses, VERIFIED_SCORE, state.sections);
  expect(tables(decided, after)).toEqual(tables(run.dataset, before));
});
