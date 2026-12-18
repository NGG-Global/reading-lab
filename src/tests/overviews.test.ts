import { describe, expect, it } from 'vitest';
import type { ResearchTask } from '../models';
import { generateDemoDataset } from '../services/demoData';
import {
  buildParticipantRows,
  filterParticipantRows,
  findLatestCompletedSession,
} from '../services/participantOverview';
import { sortTasks } from '../services/taskOverview';
import { at, child, datasetOf, session } from './fixtures';

const dataset = generateDemoDataset({ referenceDate: '2026-12-18' });

describe('participant overview', () => {
  const rows = buildParticipantRows(dataset);

  it('lists each dyad together, child first', () => {
    expect(rows).toHaveLength(dataset.participants.length);
    for (let index = 0; index < rows.length; index += 2) {
      const child = rows[index];
      const caregiver = rows[index + 1];
      expect(child?.role).toBe('child');
      expect(caregiver?.role).toBe('caregiver');
      expect(child?.dyadId).toBe(caregiver?.dyadId);
    }
  });

  it('attaches the number of sessions completed with the child of the dyad', () => {
    const childIdByDyad = new Map(
      dataset.participants.filter((p) => p.role === 'child').map((p) => [p.dyadId, p.id]),
    );
    for (const row of rows) {
      const expected = dataset.sessions.filter(
        (session) =>
          session.childId === childIdByDyad.get(row.dyadId) && session.status === 'completed',
      ).length;
      expect(row.completedSessions).toBe(expected);
    }
  });

  it('shows research attributes for children only', () => {
    for (const row of rows) {
      if (row.role === 'caregiver') {
        expect(row.code).toBeNull();
        expect(row.sex).toBeNull();
        expect(row.latestAgeMonths).toBeNull();
      } else {
        expect(row.code).not.toBeNull();
        expect(row.sex).not.toBeNull();
      }
    }
  });

  it('filters by role', () => {
    expect(filterParticipantRows(rows, 'all')).toHaveLength(rows.length);
    const children = filterParticipantRows(rows, 'child');
    expect(children).toHaveLength(rows.length / 2);
    expect(children.every((row) => row.role === 'child')).toBe(true);
  });
});

describe('age at the latest session', () => {
  const fixture = datasetOf({
    participants: [child('RL-C-001'), child('RL-C-002'), child('RL-C-003')],
    sessions: [
      session('S1', 'RL-C-001', { experimentDate: '2026-11-01', ageMonths: 32.1 }),
      session('S2', 'RL-C-001', { sequence: 2, experimentDate: '2026-12-01', ageMonths: 33.1 }),
      session('S3', 'RL-C-001', {
        sequence: 3,
        status: 'scheduled',
        experimentDate: '2026-12-28',
        ageMonths: 34,
        participation: 'unknown',
      }),
      session('S4', 'RL-C-002', { ageMonths: null }),
    ],
  });
  const rows = buildParticipantRows(fixture);

  it('uses the most recent session that took place, not a scheduled one', () => {
    expect(findLatestCompletedSession(fixture.sessions, 'RL-C-001')?.id).toBe('S2');
    expect(at(rows, 0).latestAgeMonths).toBe(33.1);
    expect(at(rows, 0).completedSessions).toBe(2);
  });

  it('is null, not zero, when the age was not documented or no session took place', () => {
    expect(at(rows, 1).latestAgeMonths).toBeNull();
    expect(at(rows, 1).completedSessions).toBe(1);
    expect(at(rows, 2).latestAgeMonths).toBeNull();
    expect(at(rows, 2).completedSessions).toBe(0);
    expect(findLatestCompletedSession(fixture.sessions, 'RL-C-003')).toBeNull();
  });
});

describe('sortTasks', () => {
  const task = (
    id: string,
    status: ResearchTask['status'],
    dueOn: string | null,
  ): ResearchTask => ({ id, title: id, category: 'sessions', status, dueOn });

  it('orders by status, then by due date, with undated tasks last', () => {
    const sorted = sortTasks([
      task('done', 'done', '2026-12-01'),
      task('open-late', 'open', '2026-12-30'),
      task('open-undated', 'open', null),
      task('open-early', 'open', '2026-12-20'),
      task('active', 'in_progress', '2026-12-25'),
    ]);
    expect(sorted.map((item) => item.id)).toEqual([
      'active',
      'open-early',
      'open-late',
      'open-undated',
      'done',
    ]);
  });

  it('does not mutate its input', () => {
    const input = [task('b', 'done', null), task('a', 'open', null)];
    sortTasks(input);
    expect(input.map((item) => item.id)).toEqual(['b', 'a']);
  });
});
