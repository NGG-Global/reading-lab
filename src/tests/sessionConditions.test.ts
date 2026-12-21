import { describe, expect, it } from 'vitest';
import {
  buildSessionConditionOverview,
  findConditionsMissingRecordings,
  summarizeParticipation,
} from '../services/sessionConditions';
import { computeDataQualityReport } from '../services/dataQuality';
import { validateDataset } from '../services/datasetValidation';
import {
  at,
  child,
  conditionsFor,
  datasetOf,
  recording,
  session,
  unobservedConditionsFor,
} from './fixtures';

const current = session('S1', 'RL-C-001');

describe('buildSessionConditionOverview', () => {
  it('always returns the three expected conditions in a fixed order', () => {
    const overview = buildSessionConditionOverview(current, conditionsFor('S1', 'D'), []);
    expect(overview.slots.map((slot) => slot.type)).toEqual([
      'fictional_script',
      'hebrew',
      'english',
    ]);
  });

  it('represents an expected condition even when it has no record and no recording', () => {
    const conditions = conditionsFor('S1', 'A').filter((c) => c.type !== 'english');
    const overview = buildSessionConditionOverview(current, conditions, []);
    expect(overview.slots).toHaveLength(3);
    expect(at(overview.slots, 2)).toEqual({ type: 'english', condition: null, recordings: [] });
  });

  it('represents conditions that were not presented', () => {
    const overview = buildSessionConditionOverview(
      current,
      unobservedConditionsFor('S1', 'none'),
      [],
    );
    expect(overview.slots.map((slot) => slot.condition?.participation)).toEqual([
      'none',
      'none',
      'none',
    ]);
    expect(overview.slots.every((slot) => slot.recordings.length === 0)).toBe(true);
  });

  it('groups several recording files under one condition', () => {
    const recordings = [
      recording('R1', 'S1', 'S1:hebrew', {
        durationSeconds: 95,
        qualityFlags: ['recording_interrupted'],
      }),
      recording('R2', 'S1', 'S1:hebrew', { durationSeconds: 310 }),
      recording('R3', 'S1', 'S1:english'),
    ];
    const overview = buildSessionConditionOverview(current, conditionsFor('S1', 'A'), recordings);

    expect(at(overview.slots, 1).recordings.map((r) => r.id)).toEqual(['R1', 'R2']);
    expect(at(overview.slots, 2).recordings.map((r) => r.id)).toEqual(['R3']);
    expect(at(overview.slots, 0).recordings).toEqual([]);
    expect(overview.unassignedRecordings).toEqual([]);
  });

  it('accepts several recordings for one condition as valid data', () => {
    const dataset = datasetOf({
      participants: [child('RL-C-001')],
      sessions: [current],
      conditions: conditionsFor('S1', 'A'),
      recordings: [recording('R1', 'S1', 'S1:hebrew'), recording('R2', 'S1', 'S1:hebrew')],
    });
    expect(validateDataset(dataset)).toEqual([]);
  });

  it('keeps recordings of the session that are not assigned to a condition', () => {
    const overview = buildSessionConditionOverview(current, conditionsFor('S1', 'A'), [
      recording('R1', 'S1', null),
      recording('R2', 'S2', 'S2:hebrew'),
    ]);
    expect(overview.unassignedRecordings.map((r) => r.id)).toEqual(['R1']);
  });

  it('ignores conditions and recordings of other sessions', () => {
    const overview = buildSessionConditionOverview(
      current,
      [...conditionsFor('S2', 'A')],
      [recording('R1', 'S2', 'S2:hebrew')],
    );
    expect(overview.slots.every((slot) => slot.condition === null)).toBe(true);
    expect(overview.unassignedRecordings).toEqual([]);
  });
});

describe('missing recordings', () => {
  const conditions = conditionsFor('S1', 'A');

  it('finds presented conditions that have no recording record at all', () => {
    const overview = buildSessionConditionOverview(current, conditions, [
      recording('R1', 'S1', 'S1:fictional_script'),
      recording('R2', 'S1', 'S1:hebrew'),
    ]);
    expect(findConditionsMissingRecordings(overview).map((slot) => slot.type)).toEqual(['english']);
  });

  it('treats a recording whose file is missing, corrupted or not yet transferred as missing', () => {
    const overview = buildSessionConditionOverview(current, conditions, [
      recording('R1', 'S1', 'S1:fictional_script', {
        availability: 'missing',
        durationSeconds: null,
      }),
      recording('R2', 'S1', 'S1:hebrew', { availability: 'corrupted', durationSeconds: null }),
      recording('R3', 'S1', 'S1:english', {
        availability: 'pending_transfer',
        durationSeconds: null,
      }),
    ]);
    expect(findConditionsMissingRecordings(overview)).toHaveLength(3);
  });

  it('does not report a condition that has one usable file among several', () => {
    const overview = buildSessionConditionOverview(current, conditions, [
      recording('R1', 'S1', 'S1:fictional_script'),
      recording('R2', 'S1', 'S1:hebrew', { availability: 'corrupted' }),
      recording('R3', 'S1', 'S1:hebrew'),
      recording('R4', 'S1', 'S1:english'),
    ]);
    expect(findConditionsMissingRecordings(overview)).toEqual([]);
  });

  it('does not expect a recording for a condition that was not presented', () => {
    const overview = buildSessionConditionOverview(
      current,
      unobservedConditionsFor('S1', 'none'),
      [],
    );
    expect(findConditionsMissingRecordings(overview)).toEqual([]);
  });

  it('counts missing recordings in the data-quality report, for completed sessions only', () => {
    const dataset = datasetOf({
      participants: [child('RL-C-001'), child('RL-C-002', { code: '002' })],
      sessions: [
        current,
        // רשומה מהמבנה הקודם של מפגש שלא התקיים: אינה נספרת.
        session('S2', 'RL-C-002', { status: 'scheduled', participation: 'unknown' }),
      ],
      conditions: [...conditions, ...unobservedConditionsFor('S2', 'unknown')],
      recordings: [recording('R1', 'S1', 'S1:hebrew')],
    });
    const report = computeDataQualityReport(dataset);
    expect(report.conditionsMissingRecordings).toBe(2);
    expect(report.deviations).toEqual([]);
    expect(report.issues).toEqual([]);
  });
});

describe('summarizeParticipation', () => {
  const [first, second, third] = conditionsFor('S1', 'A');
  if (!first || !second || !third) throw new Error('fixture');

  it('is full only when all three conditions were completed', () => {
    expect(summarizeParticipation([first, second, third])).toBe('full');
  });

  it('is partial when a condition was interrupted or not presented', () => {
    expect(
      summarizeParticipation([first, second, { ...third, participation: 'partial' }]),
    ).toBe('partial');
    expect(summarizeParticipation([first, second, { ...third, participation: 'none' }])).toBe(
      'partial',
    );
  });

  it('is none when no condition was presented', () => {
    expect(summarizeParticipation(unobservedConditionsFor('S1', 'none'))).toBe('none');
  });

  it('is unknown, not none, when documentation is missing', () => {
    expect(summarizeParticipation([first, second, { ...third, participation: 'unknown' }])).toBe(
      'unknown',
    );
    expect(summarizeParticipation([first, second, null])).toBe('unknown');
    expect(summarizeParticipation([])).toBe('unknown');
  });
});
