import { describe, expect, it } from 'vitest';
import type { RecordVersions, StudyDataset } from '../models';
import { applyDatasetChanges } from '../repositories';
import { parseCsv } from '../services/csv';
import { suggestMapping, TEMPLATE_HEADERS } from '../services/importFields';
import { buildImportChanges, buildImportPreview, type ImportPreview } from '../services/importPlan';
import {
  buildCompletionPlan,
  buildReconciledImport,
  selectAppliedCompletions,
  type CompletionPlan,
  type ReconciliationOptions,
} from '../services/importReconciliation';
import { listChildren } from '../services/participants';
import { STORY_IDS } from '../services/studyProtocol';
import {
  at,
  caregiver,
  child,
  datasetOf,
  questionnaire,
  session,
  unobservedConditionsFor,
} from './fixtures';

/** כל הקודים והערכים בקבצים שלהלן בדויים. */
function csv(...lines: string[]): string {
  return [TEMPLATE_HEADERS.join(','), ...lines].join('\r\n');
}

function previewOf(text: string, dataset: StudyDataset): ImportPreview {
  const result = parseCsv(text);
  if (!result.ok) throw new Error(`CSV was rejected: ${result.error}`);
  return buildImportPreview(dataset, result.table, suggestMapping(result.table.headers));
}

/** גרסה 1 לכל רשומה, כמו בתמונת מצב שזה עתה נקראה. */
function versionsOf(dataset: StudyDataset): Record<string, number> {
  const ids = [
    ...dataset.participants,
    ...dataset.sessions,
    ...dataset.conditions,
    ...dataset.questionnaires,
  ].map((record) => record.id);
  return Object.fromEntries(ids.map((id) => [id, 1]));
}

function reconcile(
  dataset: StudyDataset,
  text: string,
  options: Partial<ReconciliationOptions> = {},
) {
  const preview = previewOf(text, dataset);
  const plan = buildCompletionPlan(dataset, preview);
  const built = buildReconciledImport(dataset, preview, plan, {
    includeReviewRows: true,
    mode: 'complete',
    replace: new Set(),
    versions: versionsOf(dataset),
    ...options,
  });
  return { preview, plan, built, after: applyDatasetChanges(dataset, built.changes) };
}

function fieldsOf(plan: CompletionPlan, code: string) {
  return plan.participants.find((entry) => entry.code === code)?.fields ?? [];
}

function keyOf(plan: CompletionPlan, code: string, field: string): string {
  const found = fieldsOf(plan, code).find((entry) => entry.field === field);
  if (!found) throw new Error(`No ${field} completion for ${code}`);
  return found.key;
}

/** נבדקת שנרשמה ללא פרטים: מין לא ידוע, מפגש ללא גיל, תנאים שלא תועדו, ללא שאלון. */
function sparseDataset(): StudyDataset {
  return datasetOf({
    participants: [
      child('RL-C-001', { code: '007', sex: 'unknown' }),
      caregiver('RL-P-001'),
      child('RL-C-002', { code: '012A', sex: 'male' }),
      caregiver('RL-P-002'),
    ],
    sessions: [
      session('S1', 'RL-C-001', { ageMonths: null }),
      session('S2', 'RL-C-002', { ageMonths: 30 }),
    ],
    conditions: [
      ...unobservedConditionsFor('S1', 'unknown'),
      ...unobservedConditionsFor('S2', 'unknown').map((condition) =>
        condition.type === 'hebrew'
          ? {
              ...condition,
              storyId: STORY_IDS.noMatterWhat,
              printedLanguage: 'hebrew' as const,
              presentationOrder: 2,
            }
          : condition,
      ),
    ],
    questionnaires: [questionnaire('Q1', 'RL-C-002', { status: 'sent' })],
  });
}

const FULL_ROW_007 = '1,007,33.5,בת,החיבוק הכי שווה (עברית),לא משנה מה (אנגלית),כן';
const FULL_ROW_012A = '2,012A,36,בת,החיבוק הכי שווה (עברית),,כן';

describe('completing existing participants from a CSV file', () => {
  it('matches only identical codes: leading zeros, letter case and twin suffixes are kept', () => {
    const dataset = sparseDataset();
    const { preview, plan } = reconcile(
      dataset,
      csv(FULL_ROW_007, '2,7,30,בן,,,', '3,012a,30,בן,,,', '4,012B,30,בן,,,'),
    );

    expect(preview.rows.map((row) => [row.code, row.status])).toEqual([
      ['007', 'existing'],
      ['7', 'conflict'],
      ['012a', 'conflict'],
      ['012B', 'ready'],
    ]);
    // רק הקוד הזהה תו לתו משלים מידע; קוד דומה אינו משלים דבר.
    expect(plan.participants.map((entry) => entry.code)).toEqual(['007']);
  });

  it('fills empty fields and reports different stored values as conflicts', () => {
    const { plan } = reconcile(sparseDataset(), csv(FULL_ROW_007, FULL_ROW_012A));

    expect(fieldsOf(plan, '007').map((field) => [field.field, field.kind])).toEqual([
      ['sex', 'fill'],
      ['ageMonths', 'fill'],
      ['firstBook', 'fill'],
      ['secondBook', 'fill'],
      ['questionnaire', 'fill'],
    ]);
    expect(fieldsOf(plan, '012A').map((field) => [field.field, field.kind])).toEqual([
      ['sex', 'conflict'],
      ['ageMonths', 'conflict'],
      ['firstBook', 'conflict'],
      ['questionnaire', 'conflict'],
    ]);
    expect(plan).toMatchObject({ fills: 5, conflicts: 4, participantsWithChanges: 2 });
    expect(fieldsOf(plan, '012A')[0]).toMatchObject({
      current: { field: 'sex', value: 'male' },
      incoming: { field: 'sex', value: 'female' },
    });
  });

  it('keeps every stored value by default and fills only what is empty', () => {
    const dataset = sparseDataset();
    const { built, after } = reconcile(dataset, csv(FULL_ROW_007, FULL_ROW_012A));

    const children = listChildren(after.participants);
    expect(children.map((entry) => [entry.code, entry.sex])).toEqual([
      ['007', 'female'],
      ['012A', 'male'],
    ]);
    expect(after.sessions.map((entry) => [entry.id, entry.ageMonths])).toEqual([
      ['S1', 33.5],
      ['S2', 30],
    ]);
    const hebrew007 = after.conditions.find((entry) => entry.id === 'S1:hebrew');
    const english007 = after.conditions.find((entry) => entry.id === 'S1:english');
    expect(hebrew007).toMatchObject({
      storyId: STORY_IDS.secondStory,
      printedLanguage: 'hebrew',
      presentationOrder: 2,
      // השתתפות וכפולות אינן מוסקות מהקובץ.
      participation: 'unknown',
      spreadsPresented: null,
    });
    expect(english007).toMatchObject({ storyId: STORY_IDS.noMatterWhat, presentationOrder: 3 });
    expect(after.conditions.find((entry) => entry.id === 'S2:hebrew')).toMatchObject({
      storyId: STORY_IDS.noMatterWhat,
    });
    // שאלון שהושלם נוצר רק לנבדקת שאין לה שאלון; לשאלון שנשלח לא נוגעים.
    expect(after.questionnaires.map((entry) => [entry.childId, entry.status])).toEqual([
      ['RL-C-002', 'sent'],
      ['RL-C-001', 'completed'],
    ]);
    expect(built).toMatchObject({
      createdCount: 0,
      completedParticipants: 1,
      filledFields: 5,
      replaced: [],
    });
  });

  it('replaces a stored value only where the user chose to, conflict by conflict', () => {
    const dataset = sparseDataset();
    const first = reconcile(dataset, csv(FULL_ROW_012A));
    const { built, after } = reconcile(dataset, csv(FULL_ROW_012A), {
      replace: new Set([keyOf(first.plan, '012A', 'sex')]),
    });

    expect(listChildren(after.participants).find((entry) => entry.code === '012A')?.sex).toBe(
      'female',
    );
    // ההתנגשויות האחרות נשארות בערך השמור.
    expect(after.sessions.find((entry) => entry.id === 'S2')?.ageMonths).toBe(30);
    expect(after.questionnaires.find((entry) => entry.id === 'Q1')?.status).toBe('sent');
    expect(built.replaced.map((field) => field.field)).toEqual(['sex']);
    expect(built.changes.expectedVersions).toEqual({ 'RL-C-002': 1 });
  });

  it('replaces a questionnaire status without inventing a date or scores', () => {
    const dataset = sparseDataset();
    const first = reconcile(dataset, csv(FULL_ROW_012A));
    const { after } = reconcile(dataset, csv(FULL_ROW_012A), {
      replace: new Set([keyOf(first.plan, '012A', 'questionnaire')]),
    });

    expect(after.questionnaires.find((entry) => entry.id === 'Q1')).toMatchObject({
      status: 'completed',
      completedOn: null,
      vocabularyScore: null,
      version: 'test-1',
    });
  });

  it('does not apply a choice made for a value that has changed since', () => {
    const dataset = sparseDataset();
    const staleKey = keyOf(reconcile(dataset, csv(FULL_ROW_012A)).plan, '012A', 'sex');
    const changed = applyDatasetChanges(dataset, {
      participants: [child('RL-C-002', { code: '012A', sex: 'unknown' })],
    });
    const { plan, after } = reconcile(changed, csv('2,012A,,בן,,,'), {
      replace: new Set([staleKey]),
    });

    // הערך השמור השתנה ל"לא ידוע": השדה מושלם, והבחירה הישנה אינה חלה.
    expect(fieldsOf(plan, '012A').map((field) => field.kind)).toEqual(['fill']);
    expect(listChildren(after.participants).find((entry) => entry.code === '012A')?.sex).toBe(
      'male',
    );
  });

  it('fills only the missing parts of a book and keeps what was recorded', () => {
    const dataset = datasetOf({
      participants: [child('RL-C-001', { code: '007' })],
      sessions: [session('S1', 'RL-C-001')],
      conditions: unobservedConditionsFor('S1', 'unknown').map((condition) =>
        condition.type === 'english'
          ? { ...condition, storyId: STORY_IDS.noMatterWhat }
          : condition,
      ),
    });
    const { plan, after } = reconcile(dataset, csv('1,007,,,לא משנה מה (אנגלית),,'));

    expect(fieldsOf(plan, '007').map((field) => [field.field, field.kind])).toEqual([
      ['firstBook', 'fill'],
    ]);
    expect(after.conditions.find((entry) => entry.id === 'S1:english')).toMatchObject({
      storyId: STORY_IDS.noMatterWhat,
      printedLanguage: 'english',
      presentationOrder: 2,
    });
  });

  it('completes age and books only when exactly one session is recorded', () => {
    const dataset = datasetOf({
      participants: [
        child('RL-C-001', { code: '007', sex: 'unknown' }),
        child('RL-C-002', { code: '008', sex: 'unknown' }),
      ],
      sessions: [
        session('S2', 'RL-C-002', { ageMonths: null }),
        session('S3', 'RL-C-002', { ageMonths: null, sequence: 2 }),
      ],
      conditions: [
        ...unobservedConditionsFor('S2', 'unknown'),
        ...unobservedConditionsFor('S3', 'unknown'),
      ],
    });
    const { plan, after } = reconcile(
      dataset,
      csv('1,007,33,בת,לא משנה מה (עברית),,', '2,008,34,בן,לא משנה מה (עברית),,'),
    );

    expect(plan.participants.map((entry) => [entry.code, entry.notes])).toEqual([
      ['007', ['no_session']],
      ['008', ['several_sessions']],
    ]);
    // המין מושלם; הגיל והספר אינם משויכים למפגש בניחוש.
    expect(plan.participants.map((entry) => entry.fields.map((field) => field.field))).toEqual([
      ['sex'],
      ['sex'],
    ]);
    expect(after.sessions.every((entry) => entry.ageMonths === null)).toBe(true);
    expect(after.conditions.every((entry) => entry.storyId === null)).toBe(true);
    expect(plan.participantsWithNotes).toBe(2);
  });

  it('leaves questionnaires alone when the file says "no", is empty or several are recorded', () => {
    const dataset = datasetOf({
      participants: [
        child('RL-C-001', { code: '007' }),
        child('RL-C-002', { code: '008' }),
        child('RL-C-003', { code: '009' }),
      ],
      questionnaires: [
        questionnaire('Q1', 'RL-C-002'),
        questionnaire('Q2', 'RL-C-002'),
        questionnaire('Q3', 'RL-C-003', { status: 'completed' }),
      ],
    });
    const { plan, built } = reconcile(dataset, csv('1,007,,,,,לא', '2,008,,,,,כן', '3,009,,,,,כן'));

    expect(plan.participants.map((entry) => [entry.code, entry.notes, entry.fields.length])).toEqual(
      [
        ['007', [], 0],
        ['008', ['several_questionnaires'], 0],
        ['009', [], 0],
      ],
    );
    expect(plan.unchanged).toBe(1);
    expect(built.changes.questionnaires).toEqual([]);
  });

  it('completes nothing for an archived participant', () => {
    const dataset = datasetOf({
      participants: [child('RL-C-001', { code: '007', sex: 'unknown', archivedOn: '2026-12-01' })],
    });
    const { plan, built } = reconcile(dataset, csv('1,007,,בת,,,כן'));

    expect(plan.participants).toEqual([
      expect.objectContaining({ code: '007', fields: [], notes: ['participant_archived'] }),
    ]);
    expect(built.completedParticipants).toBe(0);
  });

  it('sends every updated record with the version it was read at', () => {
    const dataset = sparseDataset();
    const versions: RecordVersions = { ...versionsOf(dataset), 'RL-C-001': 4, S1: 7 };
    const { built } = reconcile(dataset, csv(FULL_ROW_007), { versions });

    expect(built.changes.expectedVersions).toEqual({
      'RL-C-001': 4,
      S1: 7,
      'S1:hebrew': 1,
      'S1:english': 1,
    });
    // השאלון החדש אינו עדכון, ולכן אין לו גרסה צפויה.
    expect(built.changes.questionnaires?.map((entry) => entry.id)).toEqual(['RL-Q-001']);
  });

  it('refuses to build an update for a record without a known version', () => {
    const dataset = sparseDataset();
    const preview = previewOf(csv(FULL_ROW_007), dataset);
    const plan = buildCompletionPlan(dataset, preview);

    expect(() =>
      buildReconciledImport(dataset, preview, plan, {
        includeReviewRows: true,
        mode: 'complete',
        replace: new Set(),
        versions: {},
      }),
    ).toThrow(RangeError);
  });

  it('creates nothing new in completion mode and changes nothing existing in creation mode', () => {
    const dataset = sparseDataset();
    const text = csv(FULL_ROW_007, '3,0300,30,בן,,,כן');

    const completion = reconcile(dataset, text, { mode: 'complete' });
    expect(completion.built.createdCount).toBe(0);
    expect(listChildren(completion.after.participants).map((entry) => entry.code)).toEqual([
      '007',
      '012A',
    ]);

    const creation = reconcile(dataset, text, { mode: 'create' });
    const preview = previewOf(text, dataset);
    expect(creation.built.changes).toEqual(
      buildImportChanges(dataset, preview, { includeReviewRows: true }).changes,
    );
    expect(creation.built.changes.expectedVersions).toBeUndefined();
    expect(listChildren(creation.after.participants).find((entry) => entry.code === '007')?.sex).toBe(
      'unknown',
    );
  });

  it('creates and completes in one batch without reusing an identifier', () => {
    const dataset = sparseDataset();
    const { built, after } = reconcile(dataset, csv(FULL_ROW_007, '3,0300,30,בן,,,כן'), {
      mode: 'both',
    });

    expect(built).toMatchObject({ createdCount: 1, completedParticipants: 1 });
    const ids = after.questionnaires.map((entry) => entry.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(after.questionnaires).toHaveLength(3);
    expect(after.origin).toBe('imported');
    expect(Object.keys(built.changes.expectedVersions ?? {})).not.toContain('RL-C-003');
  });

  it('lists the applied completions: every fill and only the chosen replacements', () => {
    const dataset = sparseDataset();
    const { plan } = reconcile(dataset, csv(FULL_ROW_007, FULL_ROW_012A));
    const replace = new Set([keyOf(plan, '012A', 'ageMonths')]);
    const applied = selectAppliedCompletions(plan, replace);

    expect(applied.filter((field) => field.kind === 'fill')).toHaveLength(5);
    expect(applied.filter((field) => field.kind === 'conflict').map((field) => field.field)).toEqual(
      ['ageMonths'],
    );
    expect(at(applied, 0).code).toBe('007');
  });
});
