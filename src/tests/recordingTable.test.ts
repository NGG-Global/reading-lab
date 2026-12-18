import { describe, expect, it } from 'vitest';
import type { StudyDataset } from '../models';
import { buildRecordingTableExport } from '../services/exportCsv';
import {
  buildRecordingRows,
  countActiveRecordingFilters,
  EMPTY_RECORDING_FILTERS,
  filterRecordingRows,
  groupRecordingRows,
  NOT_RECORDED,
  RECORDING_SUMMARY_PRESETS,
  sortRecordingRows,
  summarizeRecordingRows,
  type RecordingSummaryKey,
} from '../services/recordingTable';
import { child, conditionsFor, datasetOf, recording, session } from './fixtures';

/*
 * שלושה ילדים בדויים:
 * - 007A: מפגש שהושלם; עברית – שתי הקלטות (קטועה ומלאה), כתב מומצא – הקלטה מקושרת
 *   לענן ומאושרת, אנגלית – הוצגה ואין לה הקלטה (חסרה צפויה).
 * - 012: מפגש שהושלם; עברית – הפניה שהקובץ שלה חסר (חסרה צפויה, עם הפניה לא זמינה);
 *   הקלטה שלא שויכה לתנאי; כתב מומצא ואנגלית לא הוצגו.
 * - 020: בארכיון; ההקלטה שלו אינה מוצגת ואינה נספרת.
 */
function buildDataset(): StudyDataset {
  const conditions007 = conditionsFor('S-1', 'A');
  const conditions012 = conditionsFor('S-2', 'B').map((condition) =>
    condition.type === 'hebrew' ? condition : { ...condition, participation: 'none' as const },
  );
  return datasetOf({
    participants: [
      child('RL-C-001', { code: '007A' }),
      child('RL-C-002', { code: '012' }),
      child('RL-C-003', { code: '020', archivedOn: '2026-12-10' }),
    ],
    sessions: [
      session('S-1', 'RL-C-001', { experimentDate: '2026-12-01' }),
      session('S-2', 'RL-C-002', { experimentDate: '2026-12-05' }),
      session('S-3', 'RL-C-003'),
    ],
    conditions: [...conditions007, ...conditions012, ...conditionsFor('S-3', 'A')],
    recordings: [
      recording('R-1', 'S-1', 'S-1:hebrew', { durationSeconds: 95, qualityFlags: ['recording_interrupted'] }),
      recording('R-2', 'S-1', 'S-1:hebrew', { durationSeconds: 410 }),
      recording('R-3', 'S-1', 'S-1:fictional_script', {
        durationSeconds: 300,
        pupilCloudId: 'Cloud-ABC',
        qualityReview: 'approved',
      }),
      recording('R-4', 'S-2', 'S-2:hebrew', { availability: 'missing', durationSeconds: null }),
      recording('R-5', 'S-2', null, { durationSeconds: 120, qualityReview: 'requires_review' }),
      recording('R-6', 'S-3', 'S-3:hebrew'),
    ],
  });
}

const rows = buildRecordingRows(buildDataset());

function keys(list: readonly { key: string }[]): string[] {
  return list.map((row) => row.key);
}

describe('buildRecordingRows', () => {
  it('lists every recording reference, without archived participants', () => {
    const recordings = rows.filter((row) => row.kind === 'recording');
    expect(keys(recordings).sort()).toEqual(['R-1', 'R-2', 'R-3', 'R-4', 'R-5']);
  });

  it('keeps alphanumeric participant codes exactly as recorded', () => {
    expect(rows.find((row) => row.key === 'R-1')?.participantCode).toBe('007A');
  });

  it('adds a missing-recording row for each presented condition without an available file', () => {
    const missing = rows.filter((row) => row.kind === 'missing');
    expect(keys(missing).sort()).toEqual(['missing:S-1:english', 'missing:S-2:hebrew']);
    // שורת "חסרה" אינה הקלטה: אין לה מזהה, סטטוסים או משך.
    for (const row of missing) {
      expect(row.recordingId).toBeNull();
      expect(row.availability).toBeNull();
      expect(row.qualityReview).toBeNull();
      expect(row.durationSeconds).toBeNull();
      expect(row.pupilCloud).toBeNull();
    }
    // לתנאי העברית של 012 יש הפניה, אך הקובץ שלה חסר.
    expect(missing.find((row) => row.key === 'missing:S-2:hebrew')?.unavailableReferences).toBe(1);
  });

  it('does not report conditions that were not presented as missing recordings', () => {
    expect(rows.some((row) => row.key === 'missing:S-2:english')).toBe(false);
    expect(rows.some((row) => row.key === 'missing:S-2:fictional_script')).toBe(false);
  });

  it('keeps an unassigned recording, with no condition, story or language', () => {
    expect(rows.find((row) => row.key === 'R-5')).toMatchObject({
      conditionType: null,
      storyId: null,
      printedLanguage: null,
    });
  });
});

describe('summarizeRecordingRows', () => {
  it('counts recordings and missing expected recordings separately', () => {
    expect(summarizeRecordingRows(rows)).toEqual({
      total: 5,
      available: 4,
      pendingQualityReview: 3,
      approved: 1,
      missingExpected: 2,
      awaitingMapping: 1,
    });
  });

  it('opens exactly the rows each summary card counts', () => {
    const summary = summarizeRecordingRows(rows);
    for (const key of Object.keys(RECORDING_SUMMARY_PRESETS) as RecordingSummaryKey[]) {
      expect(filterRecordingRows(rows, RECORDING_SUMMARY_PRESETS[key])).toHaveLength(summary[key]);
    }
  });
});

describe('filterRecordingRows', () => {
  it('shows recordings only by default, and missing rows only on request', () => {
    expect(filterRecordingRows(rows, EMPTY_RECORDING_FILTERS)).toHaveLength(5);
    expect(filterRecordingRows(rows, { ...EMPTY_RECORDING_FILTERS, scope: 'missing' })).toHaveLength(2);
    expect(filterRecordingRows(rows, { ...EMPTY_RECORDING_FILTERS, scope: 'all' })).toHaveLength(7);
  });

  it('searches participant codes, recording identifiers and Pupil Cloud identifiers, ignoring case', () => {
    const search = (text: string) =>
      keys(filterRecordingRows(rows, { ...EMPTY_RECORDING_FILTERS, search: text }));
    expect(search('007a')).toEqual(['R-1', 'R-2', 'R-3']);
    expect(search('r-5')).toEqual(['R-5']);
    expect(search('cloud-abc')).toEqual(['R-3']);
    expect(search('999')).toEqual([]);
  });

  it('combines several values within a filter and several filters together', () => {
    const filtered = filterRecordingRows(rows, {
      ...EMPTY_RECORDING_FILTERS,
      qualityReview: ['not_reviewed', 'requires_review'],
      conditionTypes: ['hebrew', NOT_RECORDED],
    });
    expect(keys(filtered)).toEqual(['R-1', 'R-2', 'R-4', 'R-5']);
  });

  it('filters by quality flag, story, language and Pupil Cloud link', () => {
    expect(
      keys(filterRecordingRows(rows, { ...EMPTY_RECORDING_FILTERS, qualityFlags: ['recording_interrupted'] })),
    ).toEqual(['R-1']);
    expect(keys(filterRecordingRows(rows, { ...EMPTY_RECORDING_FILTERS, pupilCloud: ['linked'] }))).toEqual([
      'R-3',
    ]);
    expect(
      keys(filterRecordingRows(rows, { ...EMPTY_RECORDING_FILTERS, printedLanguages: [NOT_RECORDED] })),
    ).toEqual(['R-5']);
    // הסיפור נקבע לפי סדר האיזון של כל מפגש, ולכן משווים לסיפור שבשורה עצמה.
    const story = rows.find((row) => row.key === 'R-1')?.storyId ?? '';
    const expected = rows
      .filter((row) => row.kind === 'recording' && row.storyId === story)
      .map((row) => row.key);
    expect(expected).toContain('R-1');
    expect(
      keys(filterRecordingRows(rows, { ...EMPTY_RECORDING_FILTERS, stories: [story] })),
    ).toEqual(expected);
  });

  it('applies a duration range in seconds and leaves out recordings of unknown duration', () => {
    const inRange = filterRecordingRows(rows, {
      ...EMPTY_RECORDING_FILTERS,
      durationMinSeconds: 100,
      durationMaxSeconds: 400,
    });
    expect(keys(inRange)).toEqual(['R-3', 'R-5']);
    const fromZero = filterRecordingRows(rows, { ...EMPTY_RECORDING_FILTERS, durationMinSeconds: 0 });
    // R-4 – משך לא ידוע – אינו נחשב כאפס.
    expect(keys(fromZero)).not.toContain('R-4');
  });

  it('does not show missing rows when a recording-status filter is active', () => {
    const filtered = filterRecordingRows(rows, {
      ...EMPTY_RECORDING_FILTERS,
      scope: 'all',
      availability: ['available'],
    });
    expect(filtered.every((row) => row.kind === 'recording')).toBe(true);
  });

  it('counts active filters without the search text and the row scope', () => {
    expect(countActiveRecordingFilters(EMPTY_RECORDING_FILTERS)).toBe(0);
    expect(
      countActiveRecordingFilters({
        ...EMPTY_RECORDING_FILTERS,
        search: '007',
        scope: 'all',
        mapping: ['completed'],
        durationMaxSeconds: 60,
      }),
    ).toBe(2);
  });
});

describe('sortRecordingRows', () => {
  it('sorts participant codes naturally', () => {
    const sorted = sortRecordingRows(
      filterRecordingRows(rows, { ...EMPTY_RECORDING_FILTERS, scope: 'all' }),
      { key: 'participant', direction: 'asc' },
    );
    expect(sorted.map((row) => row.participantCode)).toEqual([
      '007A',
      '007A',
      '007A',
      '007A',
      '012',
      '012',
      '012',
    ]);
    // בתוך נבדק: לפי סדר התנאים, והשורה החסרה אחרי ההקלטות של אותו תנאי.
    expect(keys(sorted).slice(4)).toEqual(['R-4', 'missing:S-2:hebrew', 'R-5']);
  });

  it('keeps unknown values last in both directions', () => {
    const recordings = filterRecordingRows(rows, EMPTY_RECORDING_FILTERS);
    expect(keys(sortRecordingRows(recordings, { key: 'duration', direction: 'asc' }))).toEqual([
      'R-1',
      'R-5',
      'R-3',
      'R-2',
      'R-4',
    ]);
    expect(keys(sortRecordingRows(recordings, { key: 'duration', direction: 'desc' }))).toEqual([
      'R-2',
      'R-3',
      'R-5',
      'R-1',
      'R-4',
    ]);
  });
});

describe('groupRecordingRows', () => {
  const all = filterRecordingRows(rows, { ...EMPTY_RECORDING_FILTERS, scope: 'all' });

  it('groups by participant, in code order, keeping missing rows with their participant', () => {
    const groups = groupRecordingRows(all, 'participant');
    expect(groups.map((group) => (group.kind === 'participant' ? group.participantCode : null))).toEqual([
      '007A',
      '012',
    ]);
    expect(groups[0]?.rows).toHaveLength(4);
    expect(groups[1]?.rows.map((row) => row.kind)).toContain('missing');
  });

  it('groups by condition in protocol order, with unassigned recordings last', () => {
    const groups = groupRecordingRows(all, 'condition');
    expect(groups.map((group) => (group.kind === 'condition' ? group.conditionType : 'x'))).toEqual([
      'fictional_script',
      'hebrew',
      'english',
      null,
    ]);
    expect(groups.at(-1)?.rows.map((row) => row.key)).toEqual(['R-5']);
  });
});

describe('buildRecordingTableExport', () => {
  it('exports the visible rows with metadata only, marking missing expected recordings', () => {
    const dataset = buildDataset();
    const visible = filterRecordingRows(rows, { ...EMPTY_RECORDING_FILTERS, scope: 'all' });
    const file = buildRecordingTableExport(visible, dataset.stories, '2026-12-18');
    expect(file.filename).toBe('reading-lab-recordings-view-2026-12-18.csv');
    const lines = file.content.replace(/^\uFEFF/, '').split('\r\n');
    expect(lines[0]).toBe(
      'סוג השורה,קוד נבדק,מספר מפגש,תאריך הניסוי,תנאי הניסוי,ספר,שפת הטקסט המודפס,מזהה הקלטה,משך (שניות),זמינות הקובץ,בקרת איכות,מיפוי,סימון אזורי עניין,דגלי איכות,קישור ל-Pupil Cloud',
    );
    expect(lines.filter((line) => line.startsWith('הקלטה צפויה חסרה'))).toHaveLength(2);
    // הקוד נשמר כמחרוזת, ומשך לא ידוע נשאר תא ריק.
    expect(lines.some((line) => line.includes(',007A,'))).toBe(true);
    expect(lines.find((line) => line.includes(',R-4,'))).toMatch(/,R-4,,/);
  });
});
