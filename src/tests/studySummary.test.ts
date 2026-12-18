import { describe, expect, it } from 'vitest';
import type { Recording, Session, StudyDataset } from '../models';
import { generateDemoDataset } from '../services/demoData';
import {
  computeRecordingStages,
  computeStudySummary,
  computeWeeklySessions,
  getRecordingStage,
} from '../services/studySummary';

const AS_OF = '2026-12-18';

function recording(
  id: string,
  sessionId: string,
  qualityReview: Recording['qualityReview'],
  mapping: Recording['mapping'],
): Recording {
  return { id, sessionId, durationSeconds: 600, qualityReview, mapping };
}

/** מערך נתונים קטן שערכיו נקבעו ידנית, כדי שהתוצאות הצפויות יהיו ברורות. */
const fixture: StudyDataset = {
  origin: 'synthetic',
  asOf: AS_OF,
  participants: [
    { id: 'RL-C-001', dyadId: 'RL-D-001', role: 'child', status: 'completed', ageMonths: 31, registeredOn: '2026-11-01' },
    { id: 'RL-P-001', dyadId: 'RL-D-001', role: 'caregiver', status: 'completed', ageMonths: null, registeredOn: '2026-11-01' },
    { id: 'RL-C-002', dyadId: 'RL-D-002', role: 'child', status: 'active', ageMonths: 34, registeredOn: '2026-11-10' },
    { id: 'RL-P-002', dyadId: 'RL-D-002', role: 'caregiver', status: 'active', ageMonths: null, registeredOn: '2026-11-10' },
    { id: 'RL-C-003', dyadId: 'RL-D-003', role: 'child', status: 'registered', ageMonths: 36, registeredOn: '2026-12-01' },
    { id: 'RL-P-003', dyadId: 'RL-D-003', role: 'caregiver', status: 'registered', ageMonths: null, registeredOn: '2026-12-01' },
    { id: 'RL-C-004', dyadId: 'RL-D-004', role: 'child', status: 'withdrawn', ageMonths: 33, registeredOn: '2026-11-05' },
    { id: 'RL-P-004', dyadId: 'RL-D-004', role: 'caregiver', status: 'withdrawn', ageMonths: null, registeredOn: '2026-11-05' },
  ],
  sessions: [
    { id: 'RL-S-0001', dyadId: 'RL-D-001', sequence: 1, status: 'completed', scheduledOn: '2026-11-30' },
    { id: 'RL-S-0002', dyadId: 'RL-D-001', sequence: 2, status: 'completed', scheduledOn: '2026-12-08' },
    { id: 'RL-S-0003', dyadId: 'RL-D-002', sequence: 1, status: 'completed', scheduledOn: '2026-12-14' },
    { id: 'RL-S-0004', dyadId: 'RL-D-002', sequence: 2, status: 'scheduled', scheduledOn: '2026-12-22' },
    { id: 'RL-S-0005', dyadId: 'RL-D-003', sequence: 1, status: 'scheduled', scheduledOn: '2026-12-21' },
    { id: 'RL-S-0006', dyadId: 'RL-D-004', sequence: 1, status: 'completed', scheduledOn: '2026-11-20' },
    { id: 'RL-S-0007', dyadId: 'RL-D-004', sequence: 2, status: 'cancelled', scheduledOn: '2026-11-27' },
  ],
  recordings: [
    recording('RL-R-0001', 'RL-S-0001', 'approved', 'completed'),
    recording('RL-R-0002', 'RL-S-0002', 'approved', 'in_progress'),
    recording('RL-R-0003', 'RL-S-0003', 'pending', 'not_started'),
    recording('RL-R-0004', 'RL-S-0006', 'rejected', 'not_started'),
  ],
  questionnaires: [
    { id: 'RL-Q-001', childId: 'RL-C-001', type: 'CDI-III', status: 'completed', completedOn: '2026-11-04' },
    { id: 'RL-Q-002', childId: 'RL-C-002', type: 'CDI-III', status: 'sent', completedOn: null },
    { id: 'RL-Q-003', childId: 'RL-C-003', type: 'CDI-III', status: 'not_sent', completedOn: null },
    { id: 'RL-Q-004', childId: 'RL-C-004', type: 'CDI-III', status: 'completed', completedOn: '2026-11-08' },
  ],
  tasks: [],
};

describe('computeStudySummary', () => {
  const summary = computeStudySummary(fixture);

  it('counts registered participants by role', () => {
    expect(summary.participants).toEqual({ registered: 8, children: 4, caregivers: 4 });
  });

  it('counts children who completed a session and did not withdraw', () => {
    // RL-C-001 ו-RL-C-002 השלימו מפגש; RL-C-004 השלים מפגש אך פרש; RL-C-003 טרם השתתף.
    expect(summary.participatingChildren).toBe(2);
  });

  it('counts sessions by status', () => {
    expect(summary.sessions).toEqual({ completed: 4, scheduled: 2, cancelled: 1 });
  });

  it('counts completed CDI-III questionnaires', () => {
    expect(summary.cdi).toEqual({ completed: 2, total: 4 });
  });

  it('counts recordings by quality-review status', () => {
    expect(summary.recordings).toEqual({ total: 4, pendingReview: 1, approved: 2, rejected: 1 });
  });

  it('measures mapping progress against approved recordings only', () => {
    expect(summary.mapping).toEqual({
      completed: 1,
      inProgress: 1,
      notStarted: 0,
      eligible: 2,
      percent: 50,
    });
  });

  it('returns zeros for an empty dataset', () => {
    const empty = computeStudySummary({
      ...fixture,
      participants: [],
      sessions: [],
      recordings: [],
      questionnaires: [],
    });
    expect(empty.participants.registered).toBe(0);
    expect(empty.participatingChildren).toBe(0);
    expect(empty.mapping.percent).toBe(0);
  });

  it('stays internally consistent on the generated demo dataset', () => {
    const demo = generateDemoDataset({ referenceDate: AS_OF });
    const demoSummary = computeStudySummary(demo);
    expect(demoSummary.participants.registered).toBe(
      demoSummary.participants.children + demoSummary.participants.caregivers,
    );
    expect(demoSummary.participatingChildren).toBeLessThanOrEqual(
      demoSummary.participants.children,
    );
    expect(demoSummary.recordings.total).toBe(demoSummary.sessions.completed);
    expect(
      demoSummary.recordings.pendingReview +
        demoSummary.recordings.approved +
        demoSummary.recordings.rejected,
    ).toBe(demoSummary.recordings.total);
    expect(
      demoSummary.mapping.completed + demoSummary.mapping.inProgress + demoSummary.mapping.notStarted,
    ).toBe(demoSummary.mapping.eligible);
  });
});

describe('computeWeeklySessions', () => {
  it('returns consecutive Sunday-based weeks, oldest first, ending with the current week', () => {
    const weeks = computeWeeklySessions(fixture.sessions, AS_OF, 4);
    expect(weeks.map((week) => week.weekStart)).toEqual([
      '2026-11-22',
      '2026-11-29',
      '2026-12-06',
      '2026-12-13',
    ]);
  });

  it('counts only completed sessions inside the window', () => {
    const weeks = computeWeeklySessions(fixture.sessions, AS_OF, 4);
    // 20.11 מחוץ לחלון; 27.11 בוטל; 22.12 ו-21.12 מתוכננים.
    expect(weeks.map((week) => week.count)).toEqual([0, 1, 1, 1]);
  });

  it('includes every completed demo session in the default eight-week window', () => {
    const demo = generateDemoDataset({ referenceDate: AS_OF });
    const weeks = computeWeeklySessions(demo.sessions, demo.asOf);
    const completed = demo.sessions.filter((session: Session) => session.status === 'completed');
    expect(weeks).toHaveLength(8);
    expect(weeks.reduce((sum, week) => sum + week.count, 0)).toBe(completed.length);
  });
});

describe('recording stages', () => {
  it('derives the processing stage from quality review and mapping status', () => {
    expect(getRecordingStage(recording('a', 's', 'pending', 'not_started'))).toBe('pending_review');
    expect(getRecordingStage(recording('a', 's', 'rejected', 'not_started'))).toBe('rejected');
    expect(getRecordingStage(recording('a', 's', 'approved', 'not_started'))).toBe(
      'awaiting_mapping',
    );
    expect(getRecordingStage(recording('a', 's', 'approved', 'in_progress'))).toBe(
      'mapping_in_progress',
    );
    expect(getRecordingStage(recording('a', 's', 'approved', 'completed'))).toBe('mapped');
  });

  it('lists every stage in pipeline order, including empty ones', () => {
    expect(computeRecordingStages(fixture.recordings)).toEqual([
      { stage: 'pending_review', count: 1 },
      { stage: 'awaiting_mapping', count: 0 },
      { stage: 'mapping_in_progress', count: 1 },
      { stage: 'mapped', count: 1 },
      { stage: 'rejected', count: 1 },
    ]);
  });
});
