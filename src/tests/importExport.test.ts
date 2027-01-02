import { describe, expect, it } from 'vitest';
import type { StudyDataset } from '../models';
import { applyDatasetChanges } from '../repositories';
import {
  BACKUP_FORMAT,
  BACKUP_SCHEMA_VERSION,
  buildBackupExport,
  createBackup,
  parseBackup,
} from '../services/backup';
import {
  MAX_IMPORT_ROWS,
  neutralizeFormula,
  parseCsv,
  toCsv,
  type CsvTable,
} from '../services/csv';
import { validateDataset } from '../services/datasetValidation';
import { generateDemoDataset } from '../services/demoData';
import { createEmptyDataset } from '../services/emptyDataset';
import {
  buildCsvExport,
  buildParticipantsSheet,
  buildQuestionnairesSheet,
  buildRecordingsSheet,
  buildSessionsSheet,
  CSV_EXPORT_KINDS,
} from '../services/exportCsv';
import {
  cleanText,
  getColumnLetter,
  listIgnoredColumns,
  recognizeHeader,
  suggestMapping,
  TEMPLATE_HEADERS,
  validateMapping,
} from '../services/importFields';
import {
  buildImportChanges,
  buildImportPreview,
  countImportableRows,
  type ImportPreview,
} from '../services/importPlan';
import { parseBookCell } from '../services/importRows';
import { buildImportTemplate } from '../services/importTemplate';
import { isChild, listChildren } from '../services/participants';
import { createStoryCatalogue, STORY_IDS } from '../services/studyProtocol';
import {
  aoiSet,
  AS_OF,
  at,
  caregiver,
  child,
  conditionsFor,
  datasetOf,
  h3Decision,
  observation,
  pageTurnCoding,
  questionnaire,
  recording,
  rectRegion,
  referenceImage,
  session,
  spreadSegment,
  stimulusEdition,
} from './fixtures';

const HEADER_LINE = TEMPLATE_HEADERS.join(',');

/** בונה טקסט CSV מכותרות התבנית ומשורות נתונים. כל הנתונים בדויים. */
function csv(...lines: string[]): string {
  return [HEADER_LINE, ...lines].join('\r\n');
}

/** מסיר את המדידה המקומית (גרסה 10), שגרסאות 1–9 של הגיבוי לא הכירו. */
function stripLocalMeasurement(dataset: object): void {
  const record = dataset as Record<string, unknown>;
  delete record.analysisCoordinateVerifications;
  delete record.analysisReviewHistory;
  // וגם את החלטות הכפולה (גרסה 11).
  delete record.spreadDecisions;
  // ואת המבנה המחקרי והחלטות התקינות (גרסה 12).
  delete record.editionStructures;
  delete record.integrityDecisions;
  for (const run of (record.analysisRuns ?? []) as Record<string, unknown>[]) delete run.measurementSource;
  for (const review of (record.analysisSectionReviews ?? []) as Record<string, unknown>[]) delete review.local;
}

/** מסיר את הגדרות ה-AOI (גרסה 9), שגרסאות 1–8 של הגיבוי לא הכירו. */
function stripAoiSets(dataset: object): void {
  stripLocalMeasurement(dataset);
  delete (dataset as Record<string, unknown>).aoiSets;
}

/** מסיר את סביבת הניתוח (גרסה 8), שגרסאות 1–7 של הגיבוי לא הכירו, וגם את הגדרות ה-AOI. */
function stripAnalysis(dataset: object): void {
  const record = dataset as Record<string, unknown>;
  for (const key of ANALYSIS_KEYS) delete record[key];
  stripAoiSets(dataset);
}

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

/** גרסאות 1–6 של הגיבוי לא הכירו את ספריית הגירויים (שלב 12), וגם לא את סביבת הניתוח. */
function stripStimuli(dataset: object): void {
  const record = dataset as Record<string, unknown>;
  delete record.stimulusEditions;
  delete record.referenceImages;
  delete record.spreadSegments;
  stripAnalysis(dataset);
}

function tableOf(text: string): CsvTable {
  const result = parseCsv(text);
  if (!result.ok) throw new Error(`CSV was rejected: ${result.error}`);
  return result.table;
}

function previewOf(text: string, dataset: StudyDataset | null = emptyDataset()): ImportPreview {
  const table = tableOf(text);
  return buildImportPreview(dataset, table, suggestMapping(table.headers));
}

function emptyDataset(): StudyDataset {
  return createEmptyDataset(AS_OF, 'imported');
}

/** מייבא טקסט CSV למערך נתונים ומחזיר את המערך שהתקבל. */
function importInto(dataset: StudyDataset, text: string, includeReviewRows = true): StudyDataset {
  const { changes } = buildImportChanges(dataset, previewOf(text, dataset), { includeReviewRows });
  return applyDatasetChanges(dataset, changes);
}

describe('reading CSV text', () => {
  it('reads Hebrew headers and values as strings', () => {
    const table = tableOf(csv('1,007,33.5,בת,החיבוק הכי שווה (עברית),לא משנה מה (אנגלית),כן'));
    expect(table.headers).toEqual(TEMPLATE_HEADERS);
    expect(table.rows).toEqual([
      ['1', '007', '33.5', 'בת', 'החיבוק הכי שווה (עברית)', 'לא משנה מה (אנגלית)', 'כן'],
    ]);
    expect(table.lineNumbers).toEqual([2]);
  });

  it('removes a byte order mark so the first header is still recognised', () => {
    const table = tableOf(`\uFEFF${csv('1,007,,,,,')}`);
    expect(at(table.headers, 0)).toBe('מספר סידורי');
    expect(suggestMapping(table.headers).serialNumber).toBe(0);
  });

  it('supports quoted fields, commas and quotes inside quoted values', () => {
    const table = tableOf('a,b,c\r\n"one, two","say ""hi""",plain\r\n');
    expect(table.rows).toEqual([['one, two', 'say "hi"', 'plain']]);
  });

  it('keeps empty cells as empty strings and skips blank lines', () => {
    const table = tableOf(csv('1,007,,,,,', '', ' , , , , , , ', '2,008,,בן,,,לא'));
    expect(table.rows).toEqual([
      ['1', '007', '', '', '', '', ''],
      ['2', '008', '', 'בן', '', '', 'לא'],
    ]);
  });

  it('aligns short rows to the header row and drops cells beyond it', () => {
    const table = tableOf('a,b,c\n1,2\n1,2,3,4\n');
    expect(table.rows).toEqual([
      ['1', '2', ''],
      ['1', '2', '3'],
    ]);
  });

  it('accepts line feeds, carriage returns and semicolon-delimited files', () => {
    expect(tableOf('a;b\n1;2\n').rows).toEqual([['1', '2']]);
    expect(tableOf('a,b\r1,2\r').rows).toEqual([['1', '2']]);
  });

  it('rejects empty files, files without data rows and oversized files', () => {
    expect(parseCsv('')).toEqual({ ok: false, error: 'empty' });
    expect(parseCsv('\uFEFF  \r\n')).toEqual({ ok: false, error: 'empty' });
    expect(parseCsv(HEADER_LINE)).toEqual({ ok: false, error: 'no_data_rows' });
    const oversized = ['code', ...Array.from({ length: MAX_IMPORT_ROWS + 1 }, (_, i) => String(i))];
    expect(parseCsv(oversized.join('\n'))).toEqual({ ok: false, error: 'too_many_rows' });
  });

  it('marks a row whose quotes are broken instead of guessing its content', () => {
    const table = tableOf('a,b\n1,2\n"broken,3\n');
    expect(table.malformedRows).toEqual([1]);
  });
});

describe('recognising columns', () => {
  it('recognises the study headers and ignores extra whitespace and invisible characters', () => {
    expect(recognizeHeader('מספר נבדק')).toBe('participantCode');
    expect(recognizeHeader('  מספר   נבדק ')).toBe('participantCode');
    expect(recognizeHeader('\u200Fמספר נבדק\u200F')).toBe('participantCode');
    expect(recognizeHeader('גיל (בחודשים) ביום הניסוי')).toBe('ageMonths');
    expect(recognizeHeader('גיל(בחודשים)ביום הניסוי')).toBe('ageMonths');
    expect(recognizeHeader('ספר ראשון (שם הספר + שפה)')).toBe('firstBook');
    expect(recognizeHeader('ספר שני (שם הספר + שפה)')).toBe('secondBook');
    expect(recognizeHeader('מילאו שאלון?')).toBe('questionnaireCompleted');
    expect(recognizeHeader('מילאו שאלון')).toBe('questionnaireCompleted');
    expect(recognizeHeader('מין')).toBe('sex');
    expect(recognizeHeader('מספר סידורי')).toBe('serialNumber');
  });

  it('does not recognise names, notes, contact details or researcher columns', () => {
    for (const header of ['שם הילד', 'שם ההורה', 'טלפון', 'הערות', 'שם החוקרת', 'דוא"ל', '']) {
      expect(recognizeHeader(header)).toBeNull();
    }
  });

  it('maps recognised columns wherever they appear and lists the rest as ignored', () => {
    const headers = ['הערות', 'מספר נבדק', 'שם הילד', 'מין', 'מספר נבדק'];
    const mapping = suggestMapping(headers);
    expect(mapping).toMatchObject({ participantCode: 1, sex: 3, ageMonths: null });
    expect(listIgnoredColumns(mapping, headers.length)).toEqual([0, 2, 4]);
  });

  it('requires the participant code column and rejects a column used twice', () => {
    expect(validateMapping(suggestMapping(['מין']))).toEqual({
      participantCode: 'required_not_mapped',
    });
    expect(validateMapping({ ...suggestMapping(['מספר נבדק', 'מין']), ageMonths: 1 })).toEqual({
      ageMonths: 'column_mapped_twice',
      sex: 'column_mapped_twice',
    });
    expect(validateMapping(suggestMapping([...TEMPLATE_HEADERS]))).toEqual({});
  });

  it('labels columns by spreadsheet letter', () => {
    expect([0, 1, 25, 26, 27, 701, 702].map(getColumnLetter)).toEqual([
      'A',
      'B',
      'Z',
      'AA',
      'AB',
      'ZZ',
      'AAA',
    ]);
  });

  it('cleans text without changing its meaningful characters', () => {
    expect(cleanText('  לא   משנה\u200F מה ')).toBe('לא משנה מה');
    expect(cleanText('007')).toBe('007');
  });
});

describe('reading book cells', () => {
  const stories = createStoryCatalogue();

  it('recognises both Hebrew titles and the printed language in parentheses', () => {
    expect(parseBookCell('החיבוק הכי שווה (עברית)', stories)).toEqual({
      kind: 'book',
      storyId: STORY_IDS.secondStory,
      printedLanguage: 'hebrew',
    });
    expect(parseBookCell(' לא משנה  מה(אנגלית) ', stories)).toEqual({
      kind: 'book',
      storyId: STORY_IDS.noMatterWhat,
      printedLanguage: 'english',
    });
  });

  it('keeps what was recognised and leaves the rest missing', () => {
    expect(parseBookCell('לא משנה מה', stories)).toEqual({
      kind: 'book',
      storyId: STORY_IDS.noMatterWhat,
      printedLanguage: null,
    });
    expect(parseBookCell('ספר אחר (עברית)', stories)).toEqual({
      kind: 'book',
      storyId: null,
      printedLanguage: 'hebrew',
    });
    expect(parseBookCell('ספר אחר (צרפתית)', stories)).toEqual({ kind: 'unrecognized' });
  });

  it('treats a dash as a dash, not as a book and not as an empty cell', () => {
    for (const dash of ['-', '–', '—', '־', ' - ', "'-"]) {
      expect(parseBookCell(dash, stories)).toEqual({ kind: 'dash' });
    }
    expect(parseBookCell('', stories)).toEqual({ kind: 'empty' });
    expect(parseBookCell('   ', stories)).toEqual({ kind: 'empty' });
  });
});

describe('import preview', () => {
  it('summarises a clean file', () => {
    const preview = previewOf(
      csv(
        '1,007,33.5,בת,החיבוק הכי שווה (עברית),לא משנה מה (אנגלית),כן',
        '2,008,36,בן,לא משנה מה (עברית),החיבוק הכי שווה (אנגלית),לא',
      ),
    );
    expect(preview.counts).toEqual({
      total: 2,
      valid: 2,
      newParticipants: 2,
      existingParticipants: 0,
      existingWithSession: 0,
      duplicates: 0,
      missingRequired: 0,
      requiringReview: 0,
      ready: 2,
      review: 0,
      conflicts: 0,
    });
    expect(at(preview.rows, 0)).toMatchObject({
      lineNumber: 2,
      serialNumber: '1',
      code: '007',
      ageMonths: 33.5,
      sex: 'female',
      questionnaire: 'completed',
      status: 'ready',
      suggestedSession: 'completed',
      issues: [],
    });
    expect(at(preview.rows, 1)).toMatchObject({ sex: 'male', questionnaire: 'not_completed' });
  });

  it('keeps participant codes as strings, with leading zeros and letter suffixes', () => {
    const preview = previewOf(
      csv(',007,,,,,', ',0012,,,,,', ',003a,,,,,', ',003b,,,,,', ',12-B,,,,,'),
    );
    expect(preview.rows.map((row) => row.code)).toEqual(['007', '0012', '003a', '003b', '12-B']);
    expect(preview.rows.every((row) => row.status === 'ready')).toBe(true);
  });

  it('never turns an empty numeric cell into zero', () => {
    const row = at(previewOf(csv('1,007,,בת,החיבוק הכי שווה (עברית),,כן')).rows, 0);
    expect(row.ageMonths).toBeNull();
    expect(row.issues).toEqual([]);
  });

  it('flags values it cannot read and leaves them missing instead of guessing', () => {
    const preview = previewOf(
      csv(
        '1,101,שלושים,בת,,,',
        '2,102,0,בן,,,',
        '3,103,"33,5",בת,,,',
        '4,104,1e2,,,,',
        '5,105,34,אחר,,,אולי',
        '6,106,34,,ספר אחר (צרפתית),לא משנה מה,כן',
      ),
    );
    expect(preview.rows.map((row) => [row.ageMonths, row.issues])).toEqual([
      [null, ['age_not_a_number']],
      [null, ['age_not_positive']],
      [null, ['age_not_a_number']],
      [null, ['age_not_a_number']],
      [34, ['sex_unrecognized', 'questionnaire_unrecognized']],
      [34, ['first_book_unrecognized', 'second_book_unrecognized']],
    ]);
    expect(at(preview.rows, 4)).toMatchObject({ sex: 'unknown', questionnaire: 'unknown' });
    expect(preview.rows.every((row) => row.status === 'review')).toBe(true);
    expect(preview.counts.requiringReview).toBe(6);
  });

  it('reports rows without a valid participant code as missing a required field', () => {
    const preview = previewOf(csv('1,,33,בת,,,', '2,דני כהן,33,בן,,,', '3,007,33,בת,,,'));
    expect(preview.rows.map((row) => [row.status, row.code, row.issues])).toEqual([
      ['invalid', null, ['missing_code']],
      ['invalid', null, ['invalid_code']],
      ['ready', '007', []],
    ]);
    expect(preview.counts).toMatchObject({ total: 3, valid: 1, missingRequired: 2 });
  });

  it('reports a malformed row without reading its cells', () => {
    const preview = previewOf(csv('1,007,33,בת,,,', '2,"008,33,בן,,,'));
    expect(at(preview.rows, 1)).toMatchObject({
      status: 'invalid',
      code: null,
      issues: ['malformed_row'],
    });
  });

  it('detects a participant that appears twice in the file', () => {
    const preview = previewOf(csv('1,007,33,בת,,,', '2,008,34,בן,,,', '3,007,35,בת,,,'));
    expect(preview.rows.map((row) => row.status)).toEqual(['ready', 'ready', 'duplicate']);
    expect(at(preview.rows, 2).issues).toEqual(['duplicate_in_file']);
    expect(preview.counts).toMatchObject({ newParticipants: 2, duplicates: 1 });
  });

  it('flags codes that differ only by leading zeros or letter case for manual review', () => {
    const preview = previewOf(csv(',007,,,,,', ',7,,,,,', ',003a,,,,,', ',003A,,,,,'));
    expect(preview.rows.map((row) => row.status)).toEqual([
      'ready',
      'conflict',
      'ready',
      'conflict',
    ]);
    expect(at(preview.rows, 1).issues).toEqual(['ambiguous_code_in_file']);
    expect(preview.counts).toMatchObject({ conflicts: 2, requiringReview: 2, newParticipants: 2 });
  });

  it('treats twins with letter suffixes as two separate participants', () => {
    const preview = previewOf(csv('1,003a,31.2,בת,,,כן', '2,003b,31.2,בן,,,כן'));
    expect(preview.rows.map((row) => [row.code, row.status])).toEqual([
      ['003a', 'ready'],
      ['003b', 'ready'],
    ]);
  });

  it('compares the file with existing participants and never marks them for change', () => {
    const dataset = datasetOf({
      participants: [
        child('RL-C-001', { code: '007' }),
        child('RL-C-002', { code: '008' }),
        child('RL-C-003', { code: '012A' }),
      ],
      sessions: [session('S1', 'RL-C-001')],
      conditions: conditionsFor('S1', 'A'),
    });
    const preview = previewOf(
      csv(',007,,,,,', ',008,,,,,', ',012a,,,,,', ',8,,,,,', ',020,,,,,'),
      dataset,
    );

    expect(preview.rows.map((row) => [row.code, row.status, row.existingHasSession])).toEqual([
      ['007', 'existing', true],
      ['008', 'existing', false],
      ['012a', 'conflict', false],
      ['8', 'conflict', false],
      ['020', 'ready', false],
    ]);
    expect(at(preview.rows, 2).issues).toEqual(['ambiguous_code_existing']);
    expect(preview.counts).toMatchObject({
      existingParticipants: 2,
      existingWithSession: 1,
      newParticipants: 1,
      conflicts: 2,
    });
  });

  it('suggests no experiment record when the experiment fields are empty', () => {
    const preview = previewOf(csv('1,007,,בת,,,כן', '2,008,34,בן,,,', '3,009,,,-,,'));
    expect(preview.rows.map((row) => row.suggestedSession)).toEqual([
      'none',
      'completed',
      'completed',
    ]);
  });

  it('flags a dash in a book field for review', () => {
    const row = at(previewOf(csv('1,007,33,בת,לא משנה מה (עברית),-,כן')).rows, 0);
    expect(row.secondBook).toEqual({ kind: 'dash' });
    expect(row.issues).toEqual(['second_book_dash']);
    expect(row.status).toBe('review');
  });

  it('flags two books in the same language or with the same title', () => {
    const preview = previewOf(
      csv(
        '1,007,33,בת,לא משנה מה (עברית),החיבוק הכי שווה (עברית),',
        '2,008,33,בת,לא משנה מה (עברית),לא משנה מה (אנגלית),',
      ),
    );
    expect(preview.rows.map((row) => row.issues)).toEqual([
      ['books_same_language'],
      ['books_same_story'],
    ]);
  });

  it('works when no dataset is loaded', () => {
    const preview = previewOf(csv('1,007,33.5,בת,החיבוק הכי שווה (עברית),,כן'), null);
    // ללא קטלוג ספרים שם הספר אינו מזוהה; השפה עדיין מזוהה.
    expect(at(preview.rows, 0).firstBook).toEqual({
      kind: 'book',
      storyId: null,
      printedLanguage: 'hebrew',
    });
  });

  it('counts the rows that will be imported according to the choice about review rows', () => {
    const preview = previewOf(csv(',007,,,,,', ',008,abc,,,,', ',,,,,,x'));
    expect(countImportableRows(preview, { includeReviewRows: true })).toBe(2);
    expect(countImportableRows(preview, { includeReviewRows: false })).toBe(1);
  });
});

describe('ignored columns', () => {
  const sensitive = [
    'מספר סידורי,שם הילד,מספר נבדק,טלפון,מין,הערות,שם החוקרת,מילאו שאלון?',
    '1,דנה ישראלי,007,050-0000000,בת,הערה חופשית על המשפחה,רונית,כן',
  ].join('\r\n');

  it('never reads names, contact details, notes or researcher names into the preview', () => {
    const table = tableOf(sensitive);
    const mapping = suggestMapping(table.headers);
    const preview = buildImportPreview(emptyDataset(), table, mapping);

    expect(listIgnoredColumns(mapping, table.headers.length)).toEqual([1, 3, 5, 6]);
    expect(at(preview.rows, 0)).toMatchObject({ code: '007', sex: 'female', status: 'ready' });
    const serialized = JSON.stringify(preview);
    for (const secret of ['דנה', 'ישראלי', '050-0000000', 'הערה חופשית', 'רונית']) {
      expect(serialized).not.toContain(secret);
    }
  });

  it('keeps ignored content out of the imported records and out of every export', () => {
    const dataset = importInto(emptyDataset(), sensitive);
    const outputs = [
      JSON.stringify(dataset),
      buildBackupExport(dataset, new Date('2026-12-18T10:00:00Z')).content,
      ...CSV_EXPORT_KINDS.map((kind) => buildCsvExport(kind, dataset, AS_OF).content),
    ];
    for (const output of outputs) {
      for (const secret of ['דנה', 'ישראלי', '050-0000000', 'הערה חופשית', 'רונית']) {
        expect(output).not.toContain(secret);
      }
    }
    expect(listChildren(dataset.participants).map((c) => c.code)).toEqual(['007']);
  });

  it('does not echo the content of a cell it could not read', () => {
    const preview = previewOf(csv('1,דני כהן,גיל לא ידוע,ילד,ספר של דני,,אמא אמרה שכן'));
    const serialized = JSON.stringify(preview);
    for (const text of ['דני', 'גיל לא ידוע', 'ילד', 'אמא אמרה']) {
      expect(serialized).not.toContain(text);
    }
  });
});

describe('importing', () => {
  it('creates the child, the caregiver, a session with three conditions and a questionnaire', () => {
    const dataset = importInto(
      emptyDataset(),
      csv('1,007,33.5,בת,החיבוק הכי שווה (עברית),לא משנה מה (אנגלית),כן'),
    );

    expect(dataset.origin).toBe('imported');
    expect(dataset.participants).toEqual([
      {
        id: 'RL-C-001',
        dyadId: 'RL-D-001',
        familyId: null,
        role: 'child',
        code: '007',
        sex: 'female',
        languageExposure: [],
        status: 'active',
        registeredOn: null,
        archivedOn: null,
      },
      {
        id: 'RL-P-001',
        dyadId: 'RL-D-001',
        familyId: null,
        role: 'caregiver',
        status: 'active',
        registeredOn: null,
        archivedOn: null,
      },
    ]);
    expect(dataset.sessions).toEqual([
      {
        id: 'RL-S-0001',
        childId: 'RL-C-001',
        sequence: 1,
        status: 'completed',
        experimentDate: null,
        ageMonths: 33.5,
        researcherId: null,
        protocolVersion: null,
        assignedOrder: null,
        participation: 'unknown',
        completionReason: null,
        interruptionReasons: [],
      },
    ]);
    expect(
      dataset.conditions.map((c) => [c.type, c.storyId, c.printedLanguage, c.presentationOrder]),
    ).toEqual([
      ['fictional_script', null, null, null],
      ['hebrew', STORY_IDS.secondStory, 'hebrew', 2],
      ['english', STORY_IDS.noMatterWhat, 'english', 3],
    ]);
    expect(dataset.questionnaires).toEqual([
      {
        id: 'RL-Q-001',
        childId: 'RL-C-001',
        sessionId: null,
        type: 'CDI-III',
        version: null,
        status: 'completed',
        completedOn: null,
        vocabularyScore: null,
        grammaticalComplexityScore: null,
        languageUseScore: null,
      },
    ]);
    expect(validateDataset(dataset)).toEqual([]);
  });

  it('does not invent recordings, participation, spreads or dates', () => {
    const dataset = importInto(
      emptyDataset(),
      csv('1,007,33.5,בת,החיבוק הכי שווה (עברית),לא משנה מה (אנגלית),כן'),
    );
    // ספר שמופיע בגיליון אינו ראיה לקיום הקלטה או לאיכותה.
    expect(dataset.recordings).toEqual([]);
    expect(dataset.conditions.every((c) => c.participation === 'unknown')).toBe(true);
    expect(dataset.conditions.every((c) => c.spreadsPresented === null)).toBe(true);
    expect(at(dataset.sessions, 0).experimentDate).toBeNull();
  });

  it('imports a partially completed session without deciding what the dash means', () => {
    const dataset = importInto(emptyDataset(), csv('1,007,33,בת,לא משנה מה (עברית),-,כן'));

    expect(at(dataset.sessions, 0)).toMatchObject({
      status: 'completed',
      participation: 'unknown',
    });
    expect(
      dataset.conditions.map((c) => [c.type, c.storyId, c.presentationOrder, c.participation]),
    ).toEqual([
      ['fictional_script', null, null, 'unknown'],
      ['hebrew', STORY_IDS.noMatterWhat, 2, 'unknown'],
      ['english', null, null, 'unknown'],
    ]);
    expect(dataset.recordings).toEqual([]);
  });

  it('creates the child only when the experiment fields are empty, even if the questionnaire was completed', () => {
    const dataset = importInto(emptyDataset(), csv('1,007,,בת,,,כן'));
    // שאלון שמולא אינו ראיה לכך שהניסוי התקיים או שמעקב העיניים הצליח; הזימון
    // מתנהל במערכת אחרת, ולכן אין מפגש מתוכנן.
    expect(listChildren(dataset.participants).map((item) => item.code)).toEqual(['007']);
    expect(dataset.sessions).toEqual([]);
    expect(dataset.conditions).toEqual([]);
    expect(at(dataset.questionnaires, 0).status).toBe('completed');
    expect(dataset.recordings).toEqual([]);
    expect(validateDataset(dataset)).toEqual([]);
  });

  it('creates no questionnaire record when the status is "no", empty or unreadable', () => {
    const dataset = importInto(
      emptyDataset(),
      csv('1,101,33,בת,,,לא', '2,102,33,בת,,,', '3,103,33,בת,,,אולי', '4,104,33,בת,,,כן'),
    );
    expect(dataset.questionnaires.map((q) => [q.childId, q.status])).toEqual([
      ['RL-C-004', 'completed'],
    ]);
  });

  it('imports twins as two children and does not infer a family from the code', () => {
    const dataset = importInto(emptyDataset(), csv('1,003a,31.2,בת,,,כן', '2,003b,31.2,בן,,,כן'));
    const children = listChildren(dataset.participants);
    expect(children.map((c) => [c.code, c.sex, c.familyId])).toEqual([
      ['003a', 'female', null],
      ['003b', 'male', null],
    ]);
    expect(validateDataset(dataset)).toEqual([]);
  });

  it('skips invalid, duplicate, conflicting and existing rows', () => {
    const existing = datasetOf({
      participants: [child('RL-C-001', { code: '007', sex: 'male' }), caregiver('RL-P-001')],
      sessions: [session('RL-S-0001', 'RL-C-001')],
      conditions: conditionsFor('RL-S-0001', 'A'),
      questionnaires: [questionnaire('RL-Q-001', 'RL-C-001')],
    });
    const dataset = importInto(
      existing,
      csv(
        '1,007,40,בת,לא משנה מה (אנגלית),,כן',
        '2,7,40,בת,,,',
        '3,020,34,בן,,,',
        '4,020,35,בת,,,',
        '5,,36,בת,,,',
      ),
    );

    // הרשומות הקיימות לא השתנו.
    expect(dataset.participants.slice(0, 2)).toEqual(existing.participants);
    expect(at(dataset.sessions, 0)).toEqual(at(existing.sessions, 0));
    expect(at(dataset.questionnaires, 0)).toEqual(at(existing.questionnaires, 0));
    expect(dataset.conditions.slice(0, 3)).toEqual(existing.conditions);

    expect(listChildren(dataset.participants).map((c) => [c.id, c.code, c.sex])).toEqual([
      ['RL-C-001', '007', 'male'],
      ['RL-C-002', '020', 'male'],
    ]);
    expect(dataset.sessions.map((s) => [s.id, s.childId, s.ageMonths])).toEqual([
      ['RL-S-0001', 'RL-C-001', 33.4],
      ['RL-S-0002', 'RL-C-002', 34],
    ]);
    expect(validateDataset(dataset)).toEqual([]);
  });

  it('imports nothing new when the same file is imported twice', () => {
    const text = csv('1,007,33,בת,,,כן', '2,008,34,בן,,,לא');
    const once = importInto(emptyDataset(), text);
    const preview = previewOf(text, once);
    const { changes, importedCount } = buildImportChanges(once, preview, {
      includeReviewRows: true,
    });

    expect(preview.counts).toMatchObject({ existingParticipants: 2, newParticipants: 0 });
    expect(importedCount).toBe(0);
    expect(applyDatasetChanges(once, changes)).toEqual(once);
  });

  it('leaves out rows marked for review when the user chooses to', () => {
    const text = csv('1,007,33,בת,,,כן', '2,008,abc,בן,,,');
    expect(listChildren(importInto(emptyDataset(), text, false).participants)).toHaveLength(1);
    const withReview = importInto(emptyDataset(), text, true);
    expect(listChildren(withReview.participants)).toHaveLength(2);
    // הערך שלא זוהה נשמר כחסר.
    expect(at(withReview.sessions, 1).ageMonths).toBeNull();
  });

  it('continues the identifier sequences of the existing dataset', () => {
    const demo = generateDemoDataset({ referenceDate: AS_OF });
    const dataset = importInto(demo, csv('1,901,33,בת,לא משנה מה (עברית),,כן'));
    const added = dataset.participants.filter(isChild).at(-1);

    expect(added?.id).toBe('RL-C-041');
    expect(new Set(dataset.sessions.map((s) => s.id)).size).toBe(dataset.sessions.length);
    expect(new Set(dataset.conditions.map((c) => c.id)).size).toBe(dataset.conditions.length);
    expect(validateDataset(dataset)).toEqual([]);
    expect(dataset.origin).toBe('imported');
  });
});

describe('import template', () => {
  it('matches the expected Hebrew column structure and starts with a byte order mark', () => {
    const template = buildImportTemplate();
    expect(template.filename).toBe('reading-lab-import-template.csv');
    expect(template.content.startsWith('\uFEFF')).toBe(true);
    expect(tableOf(template.content).headers).toEqual([
      'מספר סידורי',
      'מספר נבדק',
      'גיל (בחודשים) ביום הניסוי',
      'מין',
      'ספר ראשון (שם הספר + שפה)',
      'ספר שני (שם הספר + שפה)',
      'מילאו שאלון?',
    ]);
  });

  it('can be imported as it is, without issues', () => {
    const preview = previewOf(buildImportTemplate().content);
    expect(preview.rows.map((row) => row.code)).toEqual(['901', '902', '903a', '903b', '904']);
    expect(preview.counts).toMatchObject({ ready: 5, review: 0, missingRequired: 0 });
    expect(at(preview.rows, 4).suggestedSession).toBe('none');
    expect(validateDataset(importInto(emptyDataset(), buildImportTemplate().content))).toEqual([]);
  });
});

describe('writing CSV', () => {
  it('starts with a byte order mark and ends lines with CRLF, so Excel shows Hebrew', () => {
    const text = toCsv(['קוד נבדק', 'מין'], [['007', 'בת']]);
    expect(text).toBe('\uFEFFקוד נבדק,מין\r\n007,בת\r\n');
  });

  it('writes missing values as empty cells, never as zero', () => {
    expect(toCsv(['a', 'b', 'c'], [[null, 0, '']])).toBe('\uFEFFa,b,c\r\n,0,\r\n');
  });

  it('quotes values that contain commas, quotes or line breaks', () => {
    expect(toCsv(['a'], [['one, two'], ['say "hi"'], ['line\nbreak']])).toBe(
      '\uFEFFa\r\n"one, two"\r\n"say ""hi"""\r\n"line\nbreak"\r\n',
    );
  });

  it('neutralises values a spreadsheet would run as a formula', () => {
    expect(neutralizeFormula('=1+1')).toBe("'=1+1");
    expect(neutralizeFormula('+1')).toBe("'+1");
    expect(neutralizeFormula('-1+2')).toBe("'-1+2");
    expect(neutralizeFormula('@SUM(A1)')).toBe("'@SUM(A1)");
    expect(neutralizeFormula('\t=1')).toBe("'\t=1");
    expect(neutralizeFormula('\r=1')).toBe("'\r=1");
    expect(neutralizeFormula('  =HYPERLINK("x")')).toBe('\'  =HYPERLINK("x")');
    expect(neutralizeFormula('007')).toBe('007');
    expect(neutralizeFormula('RL-C-001')).toBe('RL-C-001');
    expect(neutralizeFormula('לא משנה מה')).toBe('לא משנה מה');
  });

  it('applies the protection to every text cell and header, but not to numbers', () => {
    const text = toCsv(['=header'], [['=cmd|"/c calc"!A1'], [-5], ['-5']]);
    expect(tableOf(text)).toMatchObject({
      headers: ["'=header"],
      rows: [['\'=cmd|"/c calc"!A1'], ['-5'], ["'-5"]],
    });
  });

  it('protects exported records whose identifiers start with a formula character', () => {
    const dataset = datasetOf({
      participants: [child('RL-C-001', { code: '=007', familyId: '@family' })],
      sessions: [session('S1', 'RL-C-001', { researcherId: '+RA', protocolVersion: '-1' })],
      conditions: conditionsFor('S1', 'A'),
      recordings: [recording('R1', 'S1', 'S1:hebrew', { pupilCloudId: '=cloud' })],
      questionnaires: [questionnaire('Q1', 'RL-C-001', { version: '@v' })],
    });
    for (const kind of CSV_EXPORT_KINDS) {
      const table = tableOf(buildCsvExport(kind, dataset, AS_OF).content);
      for (const cell of table.rows.flat()) {
        expect(cell).not.toMatch(/^[=+\-@]/);
      }
    }
    expect(at(at(tableOf(buildCsvExport('participants', dataset, AS_OF).content).rows, 0), 0)).toBe(
      "'=007",
    );
  });
});

describe('CSV exports', () => {
  const dataset = datasetOf({
    participants: [
      child('RL-C-001', {
        code: '007',
        familyId: 'RL-F-001',
        languageExposure: [
          { language: 'he', percent: 70 },
          { language: 'en', percent: null },
        ],
      }),
      caregiver('RL-P-001'),
      child('RL-C-002', {
        code: '008',
        sex: 'unknown',
        registeredOn: null,
        archivedOn: '2026-12-10',
      }),
    ],
    sessions: [
      session('S1', 'RL-C-001', { interruptionReasons: ['child_fatigue', 'time_limit'] }),
      session('S2', 'RL-C-002', {
        status: 'scheduled',
        experimentDate: null,
        ageMonths: null,
        researcherId: null,
        protocolVersion: null,
        assignedOrder: null,
        participation: 'unknown',
        completionReason: null,
      }),
    ],
    conditions: conditionsFor('S1', 'A'),
    recordings: [
      recording('R1', 'S1', 'S1:hebrew', {
        durationSeconds: null,
        qualityFlags: ['poor_calibration', 'short_duration'],
      }),
    ],
    questionnaires: [
      questionnaire('Q1', 'RL-C-001', {
        status: 'completed',
        completedOn: '2026-12-02',
        vocabularyScore: 0,
        grammaticalComplexityScore: null,
        languageUseScore: 12,
      }),
    ],
  });

  it('exports one participant row per child, with missing values left empty', () => {
    const sheet = buildParticipantsSheet(dataset);
    expect(sheet.rows).toHaveLength(2);
    // אין בקובץ סטטוס רישום ותאריך רישום: הרישום מתנהל במערכת אחרת.
    expect(at(sheet.rows, 0)).toEqual([
      '007',
      'RL-C-001',
      'RL-D-001',
      'RL-F-001',
      'בת',
      'לא',
      'עברית 70%; אנגלית',
      1,
      '2026-12-01',
      33.4,
      'השתתפות מלאה',
      'הושלם',
      at(at(sheet.rows, 0), 12),
      null,
    ]);
    expect(at(sheet.rows, 1).slice(4, 14)).toEqual([
      'לא ידוע',
      'לא',
      null,
      1,
      null,
      null,
      'לא ידוע',
      'אין רשומה',
      'בארכיון',
      '2026-12-10',
    ]);
    expect(sheet.headers).toHaveLength(at(sheet.rows, 0).length);
  });

  it('exports one session row with its three conditions, even when condition records are missing', () => {
    const sheet = buildSessionsSheet(dataset);
    expect(sheet.headers).toHaveLength(12 + 3 * 6);
    expect(at(sheet.rows, 0).slice(0, 12)).toEqual([
      '007',
      'S1',
      1,
      'הושלם',
      '2026-12-01',
      33.4,
      'RA-01',
      'test-1',
      'A',
      'השתתפות מלאה',
      at(at(sheet.rows, 0), 10),
      'עייפות; מגבלת זמן',
    ]);
    expect(at(sheet.rows, 0).slice(12, 18)).toEqual([
      null,
      'כתב מומצא',
      1,
      'השתתפות מלאה',
      12,
      null,
    ]);
    // למפגש השני אין רשומות תנאי: התאים ריקים, ואינם נכתבים כ"ללא השתתפות".
    expect(at(sheet.rows, 1).slice(4, 9)).toEqual([null, null, null, null, null]);
    expect(at(sheet.rows, 1).slice(12)).toEqual(Array.from({ length: 18 }, () => null));
  });

  it('exports recordings with their four independent statuses', () => {
    expect(buildRecordingsSheet(dataset).rows).toEqual([
      [
        '007',
        'S1',
        'ספר בעברית',
        'R1',
        null,
        null,
        'זמינה',
        'טרם נבדקה',
        'טרם התחיל',
        'טרם התחיל',
        at(at(buildRecordingsSheet(dataset).rows, 0), 10),
      ],
    ]);
  });

  it('exports raw questionnaire scores as entered, keeping zero and missing apart', () => {
    expect(buildQuestionnairesSheet(dataset).rows).toEqual([
      ['007', 'Q1', 'CDI-III', 'test-1', 'הושלם', '2026-12-02', 0, null, 12],
    ]);
    const text = buildCsvExport('questionnaires', dataset, AS_OF).content;
    expect(text.trimEnd().split('\r\n').at(-1)).toBe(
      '007,Q1,CDI-III,test-1,הושלם,2026-12-02,0,,12',
    );
  });

  it('names files by kind and export date only', () => {
    expect(CSV_EXPORT_KINDS.map((kind) => buildCsvExport(kind, dataset, AS_OF).filename)).toEqual([
      'reading-lab-participants-2026-12-18.csv',
      'reading-lab-sessions-2026-12-18.csv',
      'reading-lab-recordings-2026-12-18.csv',
      'reading-lab-questionnaires-2026-12-18.csv',
    ]);
  });

  it('keeps Hebrew readable after a round trip through the CSV reader', () => {
    const table = tableOf(buildCsvExport('participants', dataset, AS_OF).content);
    expect(at(table.headers, 0)).toBe('קוד נבדק');
    expect(at(at(table.rows, 0), 0)).toBe('007');
    expect(at(at(table.rows, 0), 6)).toBe('עברית 70%; אנגלית');
  });
});

describe('JSON backup', () => {
  const exportedAt = new Date('2026-12-18T10:30:00.000Z');
  const demo = generateDemoDataset({ referenceDate: AS_OF });

  it('carries a schema version and the complete dataset', () => {
    const backup = createBackup(demo, exportedAt);
    expect(backup).toMatchObject({
      format: BACKUP_FORMAT,
      schemaVersion: BACKUP_SCHEMA_VERSION,
      exportedAt: '2026-12-18T10:30:00.000Z',
    });
    expect(backup.dataset).toBe(demo);
    expect(buildBackupExport(demo, exportedAt).filename).toBe('reading-lab-backup-2026-12-18.json');
  });

  it('restores exactly what was exported', () => {
    const result = parseBackup(buildBackupExport(demo, exportedAt).content);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.dataset).toEqual(demo);
    expect(result.exportedAt).toBe('2026-12-18T10:30:00.000Z');
    expect(result.issues).toEqual([]);
  });

  it('round-trips imported data, including missing dates and zero scores', () => {
    const imported = importInto(emptyDataset(), csv('1,007,33,בת,לא משנה מה (עברית),-,כן'));
    const withZero: StudyDataset = {
      ...imported,
      questionnaires: imported.questionnaires.map((q) => ({ ...q, vocabularyScore: 0 })),
    };
    const result = parseBackup(buildBackupExport(withZero, exportedAt).content);
    expect(result.ok && result.dataset).toEqual(withZero);
  });

  it('reports consistency findings of a restored dataset without rejecting it', () => {
    const inconsistent = datasetOf({
      participants: [child('RL-C-001')],
      sessions: [session('S1', 'RL-C-404')],
    });
    const result = parseBackup(buildBackupExport(inconsistent, exportedAt).content);
    expect(result.ok).toBe(true);
    expect(result.ok && result.issues.length).toBeGreaterThan(0);
  });

  it('rejects text that is not JSON, without throwing', () => {
    for (const text of ['', 'not json', '{"format":', HEADER_LINE]) {
      expect(parseBackup(text)).toEqual({ ok: false, error: 'not_json', paths: [] });
    }
  });

  it('rejects JSON that is not a Reading Lab backup', () => {
    for (const value of [null, 42, 'text', [], {}, { format: 'other', schemaVersion: 1 }, demo]) {
      expect(parseBackup(JSON.stringify(value))).toEqual({
        ok: false,
        error: 'not_a_backup',
        paths: [],
      });
    }
  });

  it('rejects an unsupported schema version', () => {
    for (const schemaVersion of [0, 13, '1', '2', '3', '4', '5', '6', '7', '8', '9', null, undefined]) {
      const text = JSON.stringify({ ...createBackup(demo, exportedAt), schemaVersion });
      expect(parseBackup(text)).toMatchObject({ ok: false, error: 'unsupported_version' });
    }
  });

  it('reads a version 1 backup, whose tasks have no assignee or links', () => {
    const dataset = datasetOf({ participants: [child('RL-C-001')] });
    dataset.tasks.push({
      id: 'RL-T-001',
      title: 'בקרת איכות',
      category: 'quality_review',
      status: 'open',
      dueOn: null,
      assigneeId: null,
      participantId: null,
      recordingId: null,
    });
    const v1 = structuredClone(createBackup(dataset, exportedAt)) as unknown as {
      schemaVersion: number;
      dataset: { tasks: Record<string, unknown>[]; pageTurnCodings?: unknown; h3Decisions?: unknown };
    };
    v1.schemaVersion = 1;
    stripStimuli(v1.dataset);
    delete v1.dataset.pageTurnCodings;
    delete v1.dataset.h3Decisions;
    for (const task of v1.dataset.tasks) {
      delete task.assigneeId;
      delete task.participantId;
      delete task.recordingId;
    }
    const parsed = parseBackup(JSON.stringify(v1));
    expect(parsed).toMatchObject({ ok: true });
    expect(parsed.ok && parsed.dataset.tasks).toEqual(dataset.tasks);
  });

  it('keeps the recording start time in version 3, and reads it as unknown from version 2', () => {
    const dataset = datasetOf({
      participants: [child('RL-C-001')],
      sessions: [session('S-1', 'RL-C-001')],
      conditions: conditionsFor('S-1', 'A'),
      recordings: [
        recording('R-1', 'S-1', null, { pupilCloudId: 'demo-cloud-0001', recordedAt: '2026-03-10T08:15:30.123456789Z' }),
      ],
    });
    const current = parseBackup(JSON.stringify(createBackup(dataset, exportedAt)));
    expect(current.ok && current.dataset.recordings[0]).toMatchObject({
      conditionId: null,
      recordedAt: '2026-03-10T08:15:30.123456789Z',
    });

    const v2 = structuredClone(createBackup(dataset, exportedAt)) as unknown as {
      schemaVersion: number;
      dataset: { recordings: Record<string, unknown>[]; pageTurnCodings?: unknown; h3Decisions?: unknown };
    };
    v2.schemaVersion = 2;
    stripStimuli(v2.dataset);
    delete v2.dataset.pageTurnCodings;
    delete v2.dataset.h3Decisions;
    for (const entry of v2.dataset.recordings) removeClassification(entry);
    // קובץ מגרסה 2 עם השדה החדש אינו תקין: הגרסה לא הכירה אותו.
    expect(parseBackup(JSON.stringify(v2))).toMatchObject({ ok: false, error: 'invalid_structure' });
    for (const entry of v2.dataset.recordings) delete entry.recordedAt;
    const older = parseBackup(JSON.stringify(v2));
    expect(older.ok && older.dataset.recordings[0]?.recordedAt).toBeNull();
  });

  it('keeps page-turn codings in version 4, and reads version 3 without any', () => {
    const conditions = conditionsFor('S-1', 'A');
    const fictional = conditions.find((condition) => condition.type === 'fictional_script');
    if (!fictional) throw new Error('fixture without a fictional-script condition');
    const dataset = datasetOf({
      participants: [child('RL-C-001')],
      sessions: [session('S-1', 'RL-C-001')],
      conditions,
      recordings: [recording('R-1', 'S-1', fictional.id)],
      pageTurnCodings: [
        pageTurnCoding('RL-PT-001', fictional.id, { recordingId: 'R-1', firstTurnTimeMs: 12_500 }),
        pageTurnCoding('RL-PT-002', fictional.id, {
          direction: 'no_turn',
          coderId: 'RA-02',
          archivedOn: '2026-12-12',
        }),
      ],
    });
    const current = parseBackup(JSON.stringify(createBackup(dataset, exportedAt)));
    expect(current).toMatchObject({ ok: true, issues: [] });
    expect(current.ok && current.dataset.pageTurnCodings).toEqual(dataset.pageTurnCodings);

    const v3 = structuredClone(createBackup(dataset, exportedAt)) as unknown as {
      schemaVersion: number;
      dataset: { recordings: Record<string, unknown>[]; pageTurnCodings?: unknown; h3Decisions?: unknown };
    };
    v3.schemaVersion = 3;
    stripStimuli(v3.dataset);
    delete v3.dataset.h3Decisions;
    for (const entry of v3.dataset.recordings) removeClassification(entry);
    // גרסה 3 לא הכירה קידודי דפדוף: קובץ שכולל אותם אינו תקין.
    expect(parseBackup(JSON.stringify(v3))).toMatchObject({ ok: false, error: 'invalid_structure' });
    delete v3.dataset.pageTurnCodings;
    const older = parseBackup(JSON.stringify(v3));
    expect(older.ok && older.dataset.pageTurnCodings).toEqual([]);
  });

  it('keeps the classification review in version 5, and reads version 4 as pending', () => {
    const conditions = conditionsFor('S-1', 'A');
    const hebrew = conditions.find((condition) => condition.type === 'hebrew');
    if (!hebrew) throw new Error('fixture without a Hebrew condition');
    const dataset = datasetOf({
      participants: [child('RL-C-001')],
      sessions: [session('S-1', 'RL-C-001')],
      conditions,
      recordings: [
        recording('R-1', 'S-1', hebrew.id, {
          classificationStatus: 'verified',
          observedStoryId: hebrew.storyId,
          observedPrintedLanguage: 'hebrew',
          qualityFlags: ['recording_interrupted'],
        }),
        recording('R-2', 'S-1', null, { classificationStatus: 'test_clip' }),
      ],
    });
    const current = parseBackup(JSON.stringify(createBackup(dataset, exportedAt)));
    expect(current).toMatchObject({ ok: true, issues: [] });
    expect(current.ok && current.dataset.recordings).toEqual(dataset.recordings);

    const v4 = structuredClone(createBackup(dataset, exportedAt)) as unknown as {
      schemaVersion: number;
      dataset: { recordings: Record<string, unknown>[]; h3Decisions?: unknown };
    };
    v4.schemaVersion = 4;
    stripStimuli(v4.dataset);
    delete v4.dataset.h3Decisions;
    // גרסה 4 לא הכירה את סקירת הסיווג: קובץ שכולל אותה אינו תקין.
    expect(parseBackup(JSON.stringify(v4))).toMatchObject({ ok: false, error: 'invalid_structure' });
    for (const entry of v4.dataset.recordings) removeClassification(entry);
    const older = parseBackup(JSON.stringify(v4));
    // נקרא כ"ממתינה" – לא מנוחש מהשיוך לתנאי.
    expect(older.ok && older.dataset.recordings.map((entry) => entry.classificationStatus)).toEqual([
      'pending',
      'pending',
    ]);
    expect(older.ok && older.dataset.recordings[0]?.conditionId).toBe(hebrew.id);
  });

  it('keeps observations and H3 decisions in version 6, and reads version 5 without decisions', () => {
    const conditions = conditionsFor('S-1', 'A');
    const fictional = conditions.find((condition) => condition.type === 'fictional_script');
    if (!fictional) throw new Error('fixture without a fictional-script condition');
    const dataset = datasetOf({
      participants: [child('RL-C-001')],
      sessions: [session('S-1', 'RL-C-001')],
      conditions,
      recordings: [recording('R-1', 'S-1', fictional.id)],
      pageTurnCodings: [
        observation('RL-PT-001', fictional.id, { recordingId: 'R-1', firstTurnTimeMs: 12_500 }),
        pageTurnCoding('RL-PT-002', fictional.id, { coderId: 'RA-02' }),
      ],
      h3Decisions: [h3Decision('H3-001', 'RL-C-001', { codingId: 'RL-PT-001', reason: 'first_observed_turn' })],
    });
    const current = parseBackup(JSON.stringify(createBackup(dataset, exportedAt)));
    expect(current).toMatchObject({ ok: true, issues: [] });
    expect(current.ok && current.dataset.pageTurnCodings).toEqual(dataset.pageTurnCodings);
    expect(current.ok && current.dataset.h3Decisions).toEqual(dataset.h3Decisions);

    const v5 = structuredClone(createBackup(dataset, exportedAt)) as unknown as {
      schemaVersion: number;
      dataset: { pageTurnCodings: Record<string, unknown>[]; h3Decisions?: unknown };
    };
    v5.schemaVersion = 5;
    stripStimuli(v5.dataset);
    // גרסה 5 לא הכירה הכרעות ושדות תצפית: קובץ שכולל אותם אינו תקין.
    expect(parseBackup(JSON.stringify(v5))).toMatchObject({ ok: false, error: 'invalid_structure' });
    delete v5.dataset.h3Decisions;
    expect(parseBackup(JSON.stringify(v5))).toMatchObject({ ok: false, error: 'invalid_structure' });
    v5.dataset.pageTurnCodings = v5.dataset.pageTurnCodings.filter((entry) => entry.codingVersion === '1');
    for (const entry of v5.dataset.pageTurnCodings) {
      delete entry.startCaptured;
      delete entry.assistance;
      delete entry.reviewedAt;
    }
    const older = parseBackup(JSON.stringify(v5));
    expect(older).toMatchObject({ ok: true });
    expect(older.ok && older.dataset.h3Decisions).toEqual([]);
    expect(older.ok && older.dataset.pageTurnCodings).toEqual([
      pageTurnCoding('RL-PT-002', fictional.id, { coderId: 'RA-02' }),
    ]);
  });

  it('keeps the stimulus library in version 7, and reads version 6 without it', () => {
    const conditions = conditionsFor('S-1', 'A');
    const hebrew = conditions.find((condition) => condition.type === 'hebrew');
    if (!hebrew) throw new Error('fixture without a Hebrew condition');
    const dataset = datasetOf({
      participants: [child('RL-C-001')],
      sessions: [session('S-1', 'RL-C-001')],
      conditions,
      recordings: [recording('R-1', 'S-1', hebrew.id, { durationSeconds: 120 })],
      stimulusEditions: [
        stimulusEdition('ED-1', { storyId: hebrew.storyId }),
        stimulusEdition('ED-2', { storyId: null, printedLanguage: 'fictional_script', archivedOn: '2026-12-12' }),
      ],
      referenceImages: [
        referenceImage('IMG-1', 'ED-1', 1, { kind: 'cover' }),
        referenceImage('IMG-2', 'ED-1', 2, { pageLabel: '2-3' }),
        referenceImage('IMG-3', 'ED-1', 2, { revision: 2, pageLabel: '2-3' }),
      ],
      spreadSegments: [
        spreadSegment('SEG-1', 'R-1', 'IMG-2', 1_000, 9_000),
        spreadSegment('SEG-2', 'R-1', 'IMG-3', 10_500, 18_250, { reviewerId: 'RA-02', archivedOn: '2026-12-13' }),
      ],
    });
    const current = parseBackup(JSON.stringify(createBackup(dataset, exportedAt)));
    expect(current).toMatchObject({ ok: true, issues: [] });
    expect(current.ok && current.dataset.stimulusEditions).toEqual(dataset.stimulusEditions);
    expect(current.ok && current.dataset.referenceImages).toEqual(dataset.referenceImages);
    expect(current.ok && current.dataset.spreadSegments).toEqual(dataset.spreadSegments);

    const v6 = structuredClone(createBackup(dataset, exportedAt)) as unknown as {
      schemaVersion: number;
      dataset: object;
    };
    v6.schemaVersion = 6;
    // גרסה 6 לא הכירה את ספריית הגירויים: קובץ שכולל אותה אינו תקין.
    stripAnalysis(v6.dataset);
    expect(parseBackup(JSON.stringify(v6))).toMatchObject({ ok: false, error: 'invalid_structure' });
    stripStimuli(v6.dataset);
    const older = parseBackup(JSON.stringify(v6));
    expect(older).toMatchObject({ ok: true });
    expect(older.ok && [older.dataset.stimulusEditions, older.dataset.referenceImages, older.dataset.spreadSegments]).toEqual(
      [[], [], []],
    );
  });

  it('keeps AOI definitions in version 9, and reads version 8 without them', () => {
    const image = referenceImage('IMG-1', 'ED-1', 2);
    const approved = aoiSet('AOI-1', image, {
      status: 'approved',
      reviewedBy: 'RA-02',
      approvedBy: 'RA-01',
      regions: [rectRegion('R1', 'print', 8, 4, 56, 12, image), rectRegion('R2', 'other_print', 30, 8, 40, 20, image)],
      resolutions: [{ regionA: 'R1', regionB: 'R2', winner: 'R2' }],
    });
    const dataset = datasetOf({
      stimulusEditions: [stimulusEdition('ED-1')],
      referenceImages: [image],
      aoiSets: [approved, aoiSet('AOI-2', image, { versionNumber: 2, basedOnSetId: 'AOI-1', archivedOn: '2026-12-13' })],
    });
    const current = parseBackup(JSON.stringify(createBackup(dataset, exportedAt)));
    expect(current).toMatchObject({ ok: true, issues: [] });
    expect(current.ok && current.dataset.aoiSets).toEqual(dataset.aoiSets);

    const v8 = structuredClone(createBackup(dataset, exportedAt)) as unknown as { schemaVersion: number; dataset: object };
    v8.schemaVersion = 8;
    // גרסה 8 לא הכירה הגדרות AOI: קובץ שכולל אותן אינו תקין.
    expect(parseBackup(JSON.stringify(v8))).toMatchObject({ ok: false, error: 'invalid_structure' });
    stripAoiSets(v8.dataset);
    const older = parseBackup(JSON.stringify(v8));
    expect(older).toMatchObject({ ok: true });
    expect(older.ok && older.dataset.aoiSets).toEqual([]);
  });

  it('keeps spread decisions in version 11, refuses them in version 10 and refuses a reason that does not fit', () => {
    const decision = {
      id: 'SD-1',
      conditionId: 'S1:hebrew',
      editionId: 'ED-1',
      sequence: 2,
      revision: 1,
      decision: 'not_presented' as const,
      reason: 'spread_skipped' as const,
      decidedBy: 'RA-01',
      decidedAt: '2026-12-13T09:00:00.000Z',
    };
    const dataset = datasetOf({
      participants: [child('RL-C-001')],
      sessions: [session('S1', 'RL-C-001')],
      conditions: conditionsFor('S1', 'A'),
      stimulusEditions: [stimulusEdition('ED-1')],
      referenceImages: [referenceImage('IMG-1', 'ED-1', 2)],
      spreadDecisions: [decision],
    });
    const current = parseBackup(JSON.stringify(createBackup(dataset, exportedAt)));
    expect(current.ok && current.dataset.spreadDecisions).toEqual([decision]);

    const v10 = structuredClone(createBackup(dataset, exportedAt)) as unknown as { schemaVersion: number; dataset: Record<string, unknown> };
    v10.schemaVersion = 10;
    delete v10.dataset.editionStructures;
    delete v10.dataset.integrityDecisions;
    expect(parseBackup(JSON.stringify(v10))).toMatchObject({ ok: false, error: 'invalid_structure' });
    delete v10.dataset.spreadDecisions;
    const older = parseBackup(JSON.stringify(v10));
    expect(older.ok && older.dataset.spreadDecisions).toEqual([]);

    const wrong = createBackup({ ...dataset, spreadDecisions: [{ ...decision, reason: null }] }, exportedAt);
    expect(parseBackup(JSON.stringify(wrong))).toMatchObject({ ok: false });
  });

  it('keeps structures and integrity decisions in version 12, and refuses what the database would refuse', () => {
    const entries = [{ sequence: 2, role: 'story_spread' as const, researchNumber: 1, isExpected: true }];
    const editionStructure = { id: 'ES-1', editionId: 'ED-1', revision: 1, entries, decidedBy: 'RA-01', decidedAt: '2026-12-29T09:00:00.000Z' };
    const integrity = {
      id: 'ID-1',
      findingType: 'excluded_but_counted' as const,
      subjectSha256: 'a'.repeat(64),
      evidenceSha256: 'b'.repeat(64),
      conditionId: null,
      recordingId: null,
      runId: null,
      revision: 1,
      resolution: 'keep' as const,
      reason: 'source_checked' as const,
      decidedBy: 'RA-01',
      decidedAt: '2026-12-29T09:00:00.000Z',
    };
    const dataset = datasetOf({
      stimulusEditions: [stimulusEdition('ED-1')],
      referenceImages: [referenceImage('IMG-1', 'ED-1', 2)],
      editionStructures: [editionStructure],
      integrityDecisions: [integrity],
    });
    const parsed = parseBackup(JSON.stringify(createBackup(dataset, exportedAt)));
    expect(parsed.ok && [parsed.dataset.editionStructures, parsed.dataset.integrityDecisions]).toEqual([[editionStructure], [integrity]]);
    const v11 = structuredClone(createBackup(dataset, exportedAt)) as unknown as { schemaVersion: number; dataset: Record<string, unknown> };
    v11.schemaVersion = 11;
    expect(parseBackup(JSON.stringify(v11))).toMatchObject({ ok: false, error: 'invalid_structure' });
    delete v11.dataset.editionStructures;
    delete v11.dataset.integrityDecisions;
    const older = parseBackup(JSON.stringify(v11));
    expect(older.ok && [older.dataset.editionStructures, older.dataset.integrityDecisions]).toEqual([[], []]);
    expect(parseBackup(JSON.stringify(createBackup({ ...dataset, integrityDecisions: [{ ...integrity, reason: 'video_compared' }] }, exportedAt)))).toMatchObject({ ok: false });
  });

  it('rejects AOI geometry that could not be saved, and never carries an image or a file name', () => {
    const image = referenceImage('IMG-1', 'ED-1', 2);
    const base = createBackup(
      datasetOf({ stimulusEditions: [stimulusEdition('ED-1')], referenceImages: [image], aoiSets: [aoiSet('AOI-1', image)] }),
      exportedAt,
    );
    const variants: Record<string, unknown>[] = [
      { status: 'deleted' },
      { imageSha256: 'A'.repeat(64) },
      { imageWidthPx: 0 },
      { regions: [{ id: 'R1', category: 'off_book', shape: 'rectangle', points: [{ x: 0, y: 0 }, { x: 4, y: 4 }], normalized: [{ x: 0, y: 0 }, { x: 0.0625, y: 0.1 }] }] },
      { regions: [{ id: 'R1', category: 'print', shape: 'rectangle', points: [{ x: 0, y: 0 }, { x: 70, y: 4 }], normalized: [{ x: 0, y: 0 }, { x: 1.09375, y: 0.1 }] }] },
      { regions: [{ id: 'R1', category: 'print', shape: 'rectangle', points: [{ x: 0.5, y: 0 }, { x: 4, y: 4 }], normalized: [{ x: 0.0078125, y: 0 }, { x: 0.0625, y: 0.1 }] }] },
      { imageDataUrl: 'data:image/png;base64,AAAA' },
      { fileName: 'spread-01.png' },
    ];
    for (const change of variants) {
      const draft = structuredClone(base) as unknown as { dataset: Record<string, Record<string, unknown>[]> };
      const entries = draft.dataset.aoiSets;
      if (!entries) throw new Error('missing list');
      Object.assign(at(entries, 0), change);
      expect(parseBackup(JSON.stringify(draft))).toMatchObject({ ok: false, error: 'invalid_structure' });
    }
  });

  it('rejects stimulus records that the database would refuse, and never carries an image or a file name', () => {
    const dataset = datasetOf({
      participants: [child('RL-C-001')],
      sessions: [session('S-1', 'RL-C-001')],
      conditions: conditionsFor('S-1', 'A'),
      recordings: [recording('R-1', 'S-1', null)],
      stimulusEditions: [stimulusEdition('ED-1')],
      referenceImages: [referenceImage('IMG-1', 'ED-1', 1)],
      spreadSegments: [spreadSegment('SEG-1', 'R-1', 'IMG-1', 1_000, 2_000)],
    });
    const base = createBackup(dataset, exportedAt);
    const variants: [keyof StudyDataset, Record<string, unknown>][] = [
      ['stimulusEditions', { storyId: null }],
      ['stimulusEditions', { editionCode: 'קוד' }],
      ['referenceImages', { sha256: 'A'.repeat(64) }],
      ['referenceImages', { sha256: 'a'.repeat(63) }],
      ['referenceImages', { sequence: 0 }],
      ['referenceImages', { kind: 'preview' }],
      ['referenceImages', { widthPx: 0 }],
      ['referenceImages', { pageLabel: '=1+1' }],
      ['referenceImages', { fileName: 'spread-01.png' }],
      ['referenceImages', { dataUrl: 'data:image/png;base64,AAAA' }],
      ['spreadSegments', { endMs: 1_000 }],
      ['spreadSegments', { startMs: -1 }],
      ['spreadSegments', { startMs: 1.5 }],
      ['spreadSegments', { timebase: 'gaze_ns' }],
    ];
    for (const [list, change] of variants) {
      const draft = structuredClone(base) as unknown as { dataset: Record<string, Record<string, unknown>[]> };
      const entries = draft.dataset[list];
      if (!entries) throw new Error('missing list');
      Object.assign(at(entries, 0), change);
      expect(parseBackup(JSON.stringify(draft))).toMatchObject({ ok: false, error: 'invalid_structure' });
    }
  });

  it('rejects an observation or a decision that the database would refuse', () => {
    const conditions = conditionsFor('S-1', 'A');
    const fictional = conditions.find((condition) => condition.type === 'fictional_script');
    if (!fictional) throw new Error('fixture without a fictional-script condition');
    const base = createBackup(
      datasetOf({
        participants: [child('RL-C-001')],
        sessions: [session('S-1', 'RL-C-001')],
        conditions,
        pageTurnCodings: [observation('RL-PT-001', fictional.id)],
        h3Decisions: [h3Decision('H3-001', 'RL-C-001', { codingId: 'RL-PT-001' })],
      }),
      exportedAt,
    );
    const invalidCodings: Record<string, unknown>[] = [
      { direction: 'assisted' },
      { startCaptured: null },
      { assistance: null },
      { assistance: 'partly' },
      { reviewedAt: '2026-12-10' },
    ];
    for (const change of invalidCodings) {
      const draft = structuredClone(base) as unknown as { dataset: { pageTurnCodings: Record<string, unknown>[] } };
      Object.assign(at(draft.dataset.pageTurnCodings, 0), change);
      expect(parseBackup(JSON.stringify(draft))).toMatchObject({ ok: false, error: 'invalid_structure' });
    }
    const invalidDecisions: Record<string, unknown>[] = [
      { codingId: null },
      { outcome: 'excluded' },
      { outcome: 'excluded', codingId: null, reason: null },
      { outcome: 'pending' },
      { reason: 'guess' },
      { decidedAt: 'yesterday' },
      { comment: 'free text' },
    ];
    for (const change of invalidDecisions) {
      const draft = structuredClone(base) as unknown as { dataset: { h3Decisions: Record<string, unknown>[] } };
      Object.assign(at(draft.dataset.h3Decisions, 0), change);
      expect(parseBackup(JSON.stringify(draft))).toMatchObject({ ok: false, error: 'invalid_structure' });
    }
  });

  it('rejects a classification that the database would refuse', () => {
    const conditions = conditionsFor('S-1', 'A');
    const base = createBackup(
      datasetOf({
        participants: [child('RL-C-001')],
        sessions: [session('S-1', 'RL-C-001')],
        conditions,
        recordings: [recording('R-1', 'S-1', null)],
      }),
      exportedAt,
    );
    for (const change of [
      { classificationStatus: 'verified' },
      { classificationStatus: 'verified', conditionId: at(conditions, 1).id, observedPrintedLanguage: 'hebrew' },
      { classificationStatus: 'test_clip', conditionId: at(conditions, 1).id },
      { classificationStatus: 'pending', observedPrintedLanguage: 'english' },
      { classificationStatus: 'guessed' },
    ]) {
      const draft = structuredClone(base) as unknown as {
        dataset: { recordings: Record<string, unknown>[] };
      };
      Object.assign(at(draft.dataset.recordings, 0), change);
      expect(parseBackup(JSON.stringify(draft))).toMatchObject({ ok: false, error: 'invalid_structure' });
    }
  });

  it('rejects a page-turn coding with a value outside the model', () => {
    const conditions = conditionsFor('S-1', 'A');
    const base = createBackup(
      datasetOf({
        participants: [child('RL-C-001')],
        sessions: [session('S-1', 'RL-C-001')],
        conditions,
        pageTurnCodings: [pageTurnCoding('RL-PT-001', at(conditions, 0).id)],
      }),
      exportedAt,
    );
    for (const change of [
      { direction: 'not_reviewed' },
      { direction: 'up' },
      { firstTurnTimeMs: -1 },
      { firstTurnTimeMs: 1.5 },
      { presentedOpenAtMiddle: 'maybe' },
      { codingVersion: '' },
      { note: 'free text' },
    ]) {
      const draft = structuredClone(base) as unknown as {
        dataset: { pageTurnCodings: Record<string, unknown>[] };
      };
      Object.assign(at(draft.dataset.pageTurnCodings, 0), change);
      expect(parseBackup(JSON.stringify(draft))).toMatchObject({
        ok: false,
        error: 'invalid_structure',
      });
    }
  });

  it('rejects a recording start time that is not an RFC 3339 instant', () => {
    const base = createBackup(
      datasetOf({
        participants: [child('RL-C-001')],
        sessions: [session('S-1', 'RL-C-001')],
        recordings: [recording('R-1', 'S-1', null)],
      }),
      exportedAt,
    );
    for (const value of ['2026-03-10', '2026-03-10 08:15:30', '2026-03-10T08:15:30', '2026-02-30T08:00:00Z', 'yesterday']) {
      const draft = structuredClone(base) as unknown as { dataset: { recordings: Record<string, unknown>[] } };
      Object.assign(at(draft.dataset.recordings, 0), { recordedAt: value });
      expect(parseBackup(JSON.stringify(draft))).toMatchObject({ ok: false, error: 'invalid_structure' });
    }
  });

  it('rejects task links in a version 1 backup, which did not have them', () => {
    const dataset = datasetOf({ participants: [child('RL-C-001')] });
    dataset.tasks.push({
      id: 'RL-T-001',
      title: 'בקרת איכות',
      category: 'quality_review',
      status: 'open',
      dueOn: null,
      assigneeId: 'RA-01',
      participantId: null,
      recordingId: null,
    });
    const text = JSON.stringify({ ...createBackup(dataset, exportedAt), schemaVersion: 1 });
    expect(parseBackup(text)).toMatchObject({ ok: false });
  });

  it('rejects fields that are not part of the permitted model, such as names and notes', () => {
    const backup = createBackup(datasetOf({ participants: [child('RL-C-001')] }), exportedAt);
    const withName = structuredClone(backup) as unknown as {
      dataset: { participants: Record<string, unknown>[] };
    };
    Object.assign(at(withName.dataset.participants, 0), { name: 'דנה ישראלי', notes: 'הערה' });

    const result = parseBackup(JSON.stringify(withName));
    expect(result).toMatchObject({ ok: false, error: 'invalid_structure' });
    // הדיווח כולל מיקום בלבד, ולא את התוכן שנדחה.
    expect(JSON.stringify(result)).not.toContain('דנה');
    expect(!result.ok && result.paths).toEqual(['dataset.participants.0']);
  });

  it('rejects wrong types, unknown status values and missing collections', () => {
    const base = createBackup(datasetOf({ participants: [child('RL-C-001')] }), exportedAt);
    const mutate = (change: (draft: Record<string, unknown>) => void) => {
      const draft = structuredClone(base) as unknown as { dataset: Record<string, unknown> };
      change(draft.dataset);
      return parseBackup(JSON.stringify(draft));
    };

    expect(mutate((d) => (d.sessions = 'none'))).toMatchObject({ error: 'invalid_structure' });
    expect(mutate((d) => delete d.recordings)).toMatchObject({ error: 'invalid_structure' });
    expect(mutate((d) => (d.origin = 'production'))).toMatchObject({ error: 'invalid_structure' });
    expect(mutate((d) => (d.asOf = '18/12/2026'))).toMatchObject({ error: 'invalid_structure' });
    expect(
      mutate((d) => (d.participants = [{ ...child('RL-C-001'), sex: 'other' }])),
    ).toMatchObject({ error: 'invalid_structure', paths: ['dataset.participants.0.sex'] });
    expect(
      mutate((d) => (d.sessions = [{ ...session('S1', 'RL-C-001'), ageMonths: '33' }])),
    ).toMatchObject({ error: 'invalid_structure', paths: ['dataset.sessions.0.ageMonths'] });
    expect(mutate((d) => (d.extra = []))).toMatchObject({ error: 'invalid_structure' });
  });

  it('rejects an oversized file before parsing it', () => {
    expect(parseBackup(' '.repeat(5 * 1024 * 1024 + 1))).toMatchObject({
      ok: false,
      error: 'too_large',
    });
  });
});

/** מסיר את שדות סקירת הסיווג מהקלטה בגיבוי, כדי לדמות קובץ מגרסה 4 או קודמת. */
function removeClassification(entry: Record<string, unknown>): void {
  delete entry.classificationStatus;
  delete entry.observedStoryId;
  delete entry.observedPrintedLanguage;
}
