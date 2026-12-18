import { describe, expect, it } from 'vitest';
import type { Participant, Questionnaire, Recording, Session, StudyDataset } from '../models';
import {
  buildDyadOverviews,
  computeAttentionItems,
  countStageStates,
  groupDyadsByStatus,
} from '../services/dyadOverview';
import {
  buildParticipantRows,
  EMPTY_PARTICIPANT_QUERY,
  queryParticipantRows,
  sortParticipantRows,
} from '../services/participantOverview';

const child = (index: number, status: Participant['status'], ageMonths: number): Participant => ({
  id: `T-C-${index}`,
  dyadId: `T-D-${index}`,
  role: 'child',
  status,
  ageMonths,
  registeredOn: `2026-11-0${index}`,
});
const caregiver = (index: number, status: Participant['status']): Participant => ({
  id: `T-P-${index}`,
  dyadId: `T-D-${index}`,
  role: 'caregiver',
  status,
  ageMonths: null,
  registeredOn: `2026-11-0${index}`,
});
const session = (
  id: string,
  dyad: number,
  sequence: number,
  status: Session['status'],
): Session => ({ id, dyadId: `T-D-${dyad}`, sequence, status, scheduledOn: '2026-12-01' });
const recording = (
  sessionId: string,
  qualityReview: Recording['qualityReview'],
  mapping: Recording['mapping'] = 'not_started',
): Recording => ({ id: `R-${sessionId}`, sessionId, durationSeconds: 600, qualityReview, mapping });
const cdi = (dyad: number, status: Questionnaire['status']): Questionnaire => ({
  id: `Q-${dyad}`,
  childId: `T-C-${dyad}`,
  type: 'CDI-III',
  status,
  completedOn: status === 'completed' ? '2026-12-01' : null,
});

/**
 * ארבעה צמדים עם מצבים ברורים:
 * 1 – שני מפגשים, הקלטה אחת אושרה ומופתה, השנייה ממתינה לבקרה; שאלון הושלם.
 * 2 – מפגש אחד שהתקיים ללא הקלטה, ומפגש שני מתוזמן; שאלון נשלח.
 * 3 – רשום ללא מפגשים; שאלון טרם נשלח.
 * 4 – פרש; הקלטה נפסלה. אינו מסומן לטיפול.
 */
const dataset: StudyDataset = {
  origin: 'synthetic',
  asOf: '2026-12-18',
  participants: [
    child(1, 'active', 30),
    caregiver(1, 'active'),
    child(2, 'active', 34),
    caregiver(2, 'active'),
    child(3, 'registered', 32),
    caregiver(3, 'registered'),
    child(4, 'withdrawn', 31),
    caregiver(4, 'withdrawn'),
  ],
  sessions: [
    session('S1', 1, 1, 'completed'),
    session('S2', 1, 2, 'completed'),
    session('S3', 2, 1, 'completed'),
    session('S4', 2, 2, 'scheduled'),
    session('S5', 4, 1, 'completed'),
  ],
  recordings: [
    recording('S1', 'approved', 'completed'),
    recording('S2', 'pending'),
    recording('S5', 'rejected'),
  ],
  questionnaires: [cdi(1, 'completed'), cdi(2, 'sent'), cdi(3, 'not_sent'), cdi(4, 'not_sent')],
  tasks: [
    { id: 'T1', title: 'overdue', category: 'sessions', status: 'open', dueOn: '2026-12-10' },
    { id: 'T2', title: 'soon', category: 'sessions', status: 'in_progress', dueOn: '2026-12-20' },
    { id: 'T3', title: 'later', category: 'sessions', status: 'open', dueOn: '2027-01-30' },
    { id: 'T4', title: 'done', category: 'sessions', status: 'done', dueOn: '2026-12-01' },
  ],
};

const dyads = buildDyadOverviews(dataset);
const byId = (id: string) => dyads.find((dyad) => dyad.dyadId === id);

describe('buildDyadOverviews', () => {
  it('builds one overview per dyad, ordered by dyad code', () => {
    expect(dyads.map((dyad) => dyad.dyadId)).toEqual(['T-D-1', 'T-D-2', 'T-D-3', 'T-D-4']);
  });

  it('derives the state of every workflow stage', () => {
    expect(byId('T-D-1')?.stages).toEqual({
      session1: 'done',
      session2: 'done',
      quality: 'todo',
      mapping: 'done',
      cdi: 'done',
    });
    expect(byId('T-D-2')?.stages).toEqual({
      session1: 'done',
      session2: 'active',
      quality: 'none',
      mapping: 'none',
      cdi: 'active',
    });
    expect(byId('T-D-3')?.stages.session1).toBe('none');
    expect(byId('T-D-3')?.stages.cdi).toBe('todo');
    expect(byId('T-D-4')?.stages.quality).toBe('issue');
  });

  it('attaches each recording to its session and finds the next scheduled session', () => {
    expect(byId('T-D-1')?.sessions.map((item) => item.recording?.id)).toEqual(['R-S1', 'R-S2']);
    expect(byId('T-D-2')?.nextSessionOn).toBe('2026-12-01');
    expect(byId('T-D-1')?.nextSessionOn).toBeNull();
  });

  it('flags open issues, but never for a dyad that withdrew', () => {
    expect(byId('T-D-1')?.attention).toEqual(['quality_pending']);
    expect(byId('T-D-2')?.attention).toEqual(['cdi_incomplete', 'missing_recording']);
    expect(byId('T-D-3')?.attention).toEqual(['cdi_incomplete', 'unscheduled']);
    expect(byId('T-D-4')?.attention).toEqual([]);
  });
});

describe('computeAttentionItems', () => {
  it('counts the records behind each open issue and skips empty ones', () => {
    const items = computeAttentionItems(dyads, dataset.tasks, dataset.asOf);
    expect(items).toEqual([
      { key: 'quality_pending', count: 1, dyads: 1 },
      { key: 'missing_recording', count: 1, dyads: 1 },
      { key: 'cdi_incomplete', count: 2, dyads: 2 },
      { key: 'unscheduled', count: 1, dyads: 1 },
      { key: 'tasks_due', count: 2, dyads: 0 },
    ]);
  });
});

describe('countStageStates and groupDyadsByStatus', () => {
  it('counts how many dyads are in each state, per stage', () => {
    const counts = countStageStates(dyads);
    expect(counts.session1).toEqual({ done: 3, active: 0, todo: 0, issue: 0, none: 1 });
    expect(counts.cdi).toEqual({ done: 1, active: 1, todo: 2, issue: 0, none: 0 });
  });

  it('groups active dyads first and withdrawn dyads last', () => {
    expect(groupDyadsByStatus(dyads).map((group) => group.status)).toEqual([
      'active',
      'registered',
      'withdrawn',
    ]);
  });
});

describe('participant rows: search, filters and sorting', () => {
  const rows = buildParticipantRows(dataset);

  it('shows dyad-level data on the child row only', () => {
    const childRow = rows.find((row) => row.id === 'T-C-1');
    const caregiverRow = rows.find((row) => row.id === 'T-P-1');
    expect(childRow?.cdi).toBe('done');
    expect(caregiverRow?.cdi).toBe('none');
    expect(childRow?.recordingCount).toBe(2);
  });

  it('searches by participant or dyad code, ignoring case', () => {
    const found = queryParticipantRows(rows, { ...EMPTY_PARTICIPANT_QUERY, search: 't-d-2' });
    expect(found.map((row) => row.id)).toEqual(['T-C-2', 'T-P-2']);
  });

  it('filters by status and by open issue, keeping both members of a dyad', () => {
    expect(
      queryParticipantRows(rows, { ...EMPTY_PARTICIPANT_QUERY, statuses: ['registered'] }).map(
        (row) => row.id,
      ),
    ).toEqual(['T-C-3', 'T-P-3']);
    expect(
      queryParticipantRows(rows, { ...EMPTY_PARTICIPANT_QUERY, attention: 'unscheduled' }).map(
        (row) => row.id,
      ),
    ).toEqual(['T-C-3', 'T-P-3']);
  });

  it('sorts by dyad, keeping each caregiver directly after the child', () => {
    const byAge = sortParticipantRows(rows, 'ageMonths', 'desc').map((row) => row.id);
    expect(byAge).toEqual(['T-C-2', 'T-P-2', 'T-C-3', 'T-P-3', 'T-C-4', 'T-P-4', 'T-C-1', 'T-P-1']);
  });
});
