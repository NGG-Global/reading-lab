import { describe, expect, it } from 'vitest';
import type { StudyDataset } from '../models';
import { generateDemoDataset } from '../services/demoData';
import {
  computeRecordingStages,
  computeStudySummary,
  computeWeeklySessions,
  getRecordingStage,
} from '../services/studySummary';
import { AS_OF, caregiver, child, datasetOf, questionnaire, recording, session } from './fixtures';

/**
 * מערך נתונים קטן שערכיו נקבעו ידנית, כדי שהתוצאות הצפויות יהיו ברורות.
 *
 * הנתונים כוללים גם רשומות מהמבנה הקודם (מפגש שני, מפגש מתוכנן ומפגש שבוטל), כדי
 * לוודא שהן נספרות נכון. רשומות חדשות הן ניסוי אחד שהתקיים לכל ילד/ה.
 *
 * C1 – סירב/ה למשקפיים במפגש הראשון והשתתף/ה במלואו בשני (מבנה קודם).
 * C2 – השתתפות חלקית, ומפגש נוסף מתוכנן (מבנה קודם).
 * C3 – מפגש מתוכנן בלבד (מבנה קודם).
 * C4 – השתתף/ה ופרש/ה.
 * C5, C6 – תאומים. C5 סירב/ה למשקפיים; ל-C6 אין מפגשים. לשניהם אין רשומת שאלון.
 */
const fixture: StudyDataset = datasetOf({
  participants: [
    child('RL-C-001', { status: 'completed' }),
    caregiver('RL-P-001', { status: 'completed' }),
    child('RL-C-002'),
    caregiver('RL-P-002'),
    child('RL-C-003', { status: 'registered' }),
    caregiver('RL-P-003', { status: 'registered' }),
    child('RL-C-004', { status: 'withdrawn' }),
    caregiver('RL-P-004', { status: 'withdrawn' }),
    child('RL-C-005', { code: '005A', familyId: 'RL-F-001' }),
    caregiver('RL-P-005', { familyId: 'RL-F-001' }),
    child('RL-C-006', { code: '005B', familyId: 'RL-F-001' }),
    caregiver('RL-P-006', { familyId: 'RL-F-001' }),
  ],
  sessions: [
    session('S1', 'RL-C-001', {
      experimentDate: '2026-11-30',
      participation: 'none',
      completionReason: 'not_started',
      interruptionReasons: ['refused_glasses'],
    }),
    session('S2', 'RL-C-001', { sequence: 2, experimentDate: '2026-12-08' }),
    session('S3', 'RL-C-002', {
      experimentDate: '2026-12-14',
      participation: 'partial',
      completionReason: 'ended_early',
      interruptionReasons: ['child_fatigue'],
    }),
    session('S4', 'RL-C-002', {
      sequence: 2,
      status: 'scheduled',
      experimentDate: '2026-12-22',
      participation: 'unknown',
      completionReason: null,
    }),
    session('S5', 'RL-C-003', {
      status: 'scheduled',
      experimentDate: '2026-12-21',
      participation: 'unknown',
      completionReason: null,
    }),
    session('S6', 'RL-C-004', { experimentDate: '2026-11-20' }),
    session('S7', 'RL-C-004', {
      sequence: 2,
      status: 'cancelled',
      experimentDate: '2026-11-27',
      participation: 'none',
      completionReason: 'family_cancelled',
    }),
    session('S8', 'RL-C-005', {
      experimentDate: '2026-12-15',
      participation: 'none',
      completionReason: 'not_started',
      interruptionReasons: ['refused_glasses'],
    }),
  ],
  recordings: [
    recording('R1', 'S2', null, { qualityReview: 'approved', mapping: 'completed' }),
    recording('R2', 'S2', null, { qualityReview: 'approved', mapping: 'in_progress' }),
    recording('R3', 'S2', null, { qualityReview: 'approved', mapping: 'failed' }),
    recording('R4', 'S3', null),
    recording('R5', 'S3', null, { qualityReview: 'requires_review' }),
    recording('R6', 'S6', null, { qualityReview: 'unusable', mapping: 'not_applicable' }),
    recording('R7', 'S6', null, { availability: 'missing', durationSeconds: null }),
    recording('R8', 'S6', null, { qualityReview: 'approved', mapping: 'not_applicable' }),
    // הקובץ נפגם לאחר שאושר: אינו נספר עוד כהקלטה מאושרת.
    recording('R9', 'S3', null, { availability: 'corrupted', qualityReview: 'approved' }),
  ],
  questionnaires: [
    questionnaire('Q1', 'RL-C-001', { status: 'completed', completedOn: '2026-12-09' }),
    questionnaire('Q2', 'RL-C-002', { status: 'sent' }),
    questionnaire('Q3', 'RL-C-003'),
    questionnaire('Q4', 'RL-C-004', { status: 'completed', completedOn: '2026-11-22' }),
  ],
});

describe('computeStudySummary', () => {
  const summary = computeStudySummary(fixture);

  it('counts children only – caregivers are never counted as children', () => {
    expect(summary.children.registered).toBe(6);
    expect(fixture.participants).toHaveLength(12);
  });

  it('is unaffected by the number of caregiver records', () => {
    const withoutCaregivers = computeStudySummary({
      ...fixture,
      participants: fixture.participants.filter((p) => p.role === 'child'),
    });
    expect(withoutCaregivers).toEqual(summary);

    const caregiversOnly = computeStudySummary(
      datasetOf({ participants: [caregiver('RL-P-001'), caregiver('RL-P-002')] }),
    );
    expect(caregiversOnly.children).toEqual({
      registered: 0,
      participating: 0,
      withdrawn: 0,
      families: 0,
    });
    expect(caregiversOnly.cdi.expected).toBe(0);
  });

  it('counts twins as two children of one family', () => {
    expect(summary.children.families).toBe(5);
  });

  it('counts a child as participating only after actual participation', () => {
    // C1 (מלאה במפגש השני) ו-C2 (חלקית). C4 פרש/ה; C5 סירב/ה למשקפיים; C3 ו-C6 טרם נבדקו.
    expect(summary.children.participating).toBe(2);
    expect(summary.children.withdrawn).toBe(1);
  });

  it('does not treat a completed appointment as participation', () => {
    const refusalOnly = computeStudySummary(
      datasetOf({
        participants: [child('RL-C-001')],
        sessions: [session('S1', 'RL-C-001', { participation: 'none' })],
      }),
    );
    expect(refusalOnly.sessions.completed).toBe(1);
    expect(refusalOnly.children.participating).toBe(0);

    const undocumented = computeStudySummary(
      datasetOf({
        participants: [child('RL-C-001')],
        sessions: [session('S1', 'RL-C-001', { participation: 'unknown' })],
      }),
    );
    expect(undocumented.children.participating).toBe(0);
    expect(undocumented.sessions.participation.unknown).toBe(1);
  });

  it('counts a child with several sessions once', () => {
    const repeated = computeStudySummary(
      datasetOf({
        participants: [child('RL-C-001')],
        sessions: [
          session('S1', 'RL-C-001'),
          session('S2', 'RL-C-001', { sequence: 2, experimentDate: '2026-12-08' }),
          session('S3', 'RL-C-001', { sequence: 3, experimentDate: '2026-12-15' }),
        ],
      }),
    );
    expect(repeated.children.registered).toBe(1);
    expect(repeated.children.participating).toBe(1);
    expect(repeated.sessions.completed).toBe(3);
  });

  it('counts sessions by status and by participation', () => {
    expect(summary.sessions).toEqual({
      total: 8,
      completed: 5,
      participation: { unknown: 0, none: 2, partial: 1, full: 2 },
    });
  });

  it('keeps child, session and recording counts separate', () => {
    expect(summary.children.registered).toBe(6);
    expect(summary.sessions.total).toBe(8);
    expect(summary.recordings.total).toBe(9);
  });

  it('counts completed questionnaires against registered children and reports missing ones', () => {
    expect(summary.cdi).toEqual({ completed: 2, expected: 6, missing: 2 });
  });

  it('ignores a questionnaire that is attached to a caregiver', () => {
    const misattached = computeStudySummary({
      ...fixture,
      questionnaires: [
        ...fixture.questionnaires,
        questionnaire('Q9', 'RL-P-005', { status: 'completed', completedOn: AS_OF }),
      ],
    });
    expect(misattached.cdi).toEqual(summary.cdi);
  });

  it('counts recordings by availability first, then by quality review', () => {
    expect(summary.recordings).toEqual({
      total: 9,
      notReviewed: 1,
      requiresReview: 1,
      approved: 4,
      unusable: 1,
      unavailable: 2,
    });
  });

  it('measures mapping against approved recordings for which mapping applies', () => {
    expect(summary.mapping).toEqual({
      completed: 1,
      inProgress: 1,
      notStarted: 0,
      failed: 1,
      eligible: 3,
      percent: 33,
    });
  });

  it('does not confuse recording quality with mapping success', () => {
    // R3 אושרה בבקרת האיכות ובכל זאת המיפוי שלה נכשל.
    expect(summary.recordings.approved).toBe(4);
    expect(summary.mapping.failed).toBe(1);
    expect(summary.mapping.completed).toBe(1);
  });

  it('reports mapping progress as null, not zero, when there is nothing to map', () => {
    const empty = computeStudySummary(datasetOf());
    expect(empty.children.registered).toBe(0);
    expect(empty.recordings.total).toBe(0);
    expect(empty.mapping.eligible).toBe(0);
    expect(empty.mapping.percent).toBeNull();
  });

  it('reports mapping progress as zero when approved recordings exist but none is mapped', () => {
    const notMapped = computeStudySummary(
      datasetOf({ recordings: [recording('R1', 'S1', null, { qualityReview: 'approved' })] }),
    );
    expect(notMapped.mapping.percent).toBe(0);
    expect(notMapped.mapping.percent).not.toBeNull();
  });

  it('stays internally consistent on the generated demo dataset', () => {
    const demo = generateDemoDataset({ referenceDate: AS_OF });
    const { children, sessions, recordings, mapping, cdi } = computeStudySummary(demo);

    expect(children.registered).toBe(demo.participants.length / 2);
    expect(children.participating).toBeLessThanOrEqual(children.registered);
    expect(children.families).toBeLessThan(children.registered);
    // בנתוני ההדגמה אין מפגשים מתוכננים או מבוטלים: כל רשומת ניסוי היא ניסוי שהתקיים.
    expect(sessions.completed).toBe(sessions.total);
    expect(Object.values(sessions.participation).reduce((sum, count) => sum + count, 0)).toBe(
      sessions.completed,
    );
    expect(
      recordings.notReviewed +
        recordings.requiresReview +
        recordings.approved +
        recordings.unusable +
        recordings.unavailable,
    ).toBe(recordings.total);
    expect(mapping.completed + mapping.inProgress + mapping.notStarted + mapping.failed).toBe(
      mapping.eligible,
    );
    expect(cdi.completed + cdi.missing).toBeLessThanOrEqual(cdi.expected);
  });
});

describe('computeWeeklySessions', () => {
  it('places an experiment in the week of its recording, not of a stored date', () => {
    const dataset = datasetOf({
      participants: [child('RL-C-001')],
      // התאריך השמור (מבנה קודם) שונה מתאריך ההקלטה; הספירה לפי ההקלטה.
      sessions: [session('S1', 'RL-C-001', { experimentDate: '2026-11-23' })],
      recordings: [recording('R1', 'S1', null, { recordedAt: '2026-12-15T09:00:00+02:00' })],
    });
    expect(computeWeeklySessions(dataset, AS_OF, 4).map((week) => week.count)).toEqual([
      0, 0, 0, 1,
    ]);
    const undated = datasetOf({
      participants: [child('RL-C-001')],
      sessions: [session('S1', 'RL-C-001', { experimentDate: null })],
    });
    expect(computeWeeklySessions(undated, AS_OF, 4).every((week) => week.count === 0)).toBe(true);
  });

  it('returns consecutive Sunday-based weeks, oldest first, ending with the current week', () => {
    const weeks = computeWeeklySessions(fixture, AS_OF, 4);
    expect(weeks.map((week) => week.weekStart)).toEqual([
      '2026-11-22',
      '2026-11-29',
      '2026-12-06',
      '2026-12-13',
    ]);
  });

  it('counts only completed sessions inside the window, by experiment date', () => {
    const weeks = computeWeeklySessions(fixture, AS_OF, 4);
    // 20.11 מחוץ לחלון; 27.11 בוטל; 21.12 ו-22.12 מתוכננים.
    expect(weeks.map((week) => week.count)).toEqual([0, 1, 1, 2]);
  });

  it('includes every completed demo session in the default eight-week window', () => {
    const demo = generateDemoDataset({ referenceDate: AS_OF });
    const weeks = computeWeeklySessions(demo, demo.asOf);
    const completed = demo.sessions.filter((item) => item.status === 'completed');
    expect(weeks).toHaveLength(8);
    expect(weeks.reduce((sum, week) => sum + week.count, 0)).toBe(completed.length);
  });
});

describe('recording stages', () => {
  const stageOf = (overrides: Parameters<typeof recording>[3]) =>
    getRecordingStage(recording('R', 'S', null, overrides));

  it('derives the stage from availability, quality review and mapping, in that order', () => {
    expect(stageOf({})).toBe('pending_review');
    expect(stageOf({ qualityReview: 'requires_review' })).toBe('requires_review');
    expect(stageOf({ qualityReview: 'unusable' })).toBe('unusable');
    expect(stageOf({ qualityReview: 'approved' })).toBe('awaiting_mapping');
    expect(stageOf({ qualityReview: 'approved', mapping: 'in_progress' })).toBe(
      'mapping_in_progress',
    );
    expect(stageOf({ qualityReview: 'approved', mapping: 'completed' })).toBe('mapped');
    expect(stageOf({ qualityReview: 'approved', mapping: 'failed' })).toBe('mapping_failed');
    expect(stageOf({ qualityReview: 'approved', mapping: 'not_applicable' })).toBe(
      'mapping_not_applicable',
    );
  });

  it('treats a missing, corrupted or untransferred file as unavailable whatever its other statuses', () => {
    for (const availability of ['missing', 'corrupted', 'pending_transfer'] as const) {
      expect(stageOf({ availability, qualityReview: 'approved', mapping: 'completed' })).toBe(
        'unavailable',
      );
    }
  });

  it('lists every stage in pipeline order, including empty ones', () => {
    expect(computeRecordingStages(fixture.recordings)).toEqual([
      { stage: 'unavailable', count: 2 },
      { stage: 'pending_review', count: 1 },
      { stage: 'requires_review', count: 1 },
      { stage: 'awaiting_mapping', count: 0 },
      { stage: 'mapping_in_progress', count: 1 },
      { stage: 'mapped', count: 1 },
      { stage: 'mapping_failed', count: 1 },
      { stage: 'mapping_not_applicable', count: 1 },
      { stage: 'unusable', count: 1 },
    ]);
  });
});
