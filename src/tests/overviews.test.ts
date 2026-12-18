import { describe, expect, it } from 'vitest';
import type { ResearchTask } from '../models';
import { generateDemoDataset } from '../services/demoData';
import { buildParticipantRows, filterParticipantRows } from '../services/participantOverview';
import { sortTasks } from '../services/taskOverview';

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

  it('attaches the number of sessions the dyad completed', () => {
    for (const row of rows) {
      const expected = dataset.sessions.filter(
        (session) => session.dyadId === row.dyadId && session.status === 'completed',
      ).length;
      expect(row.completedSessions).toBe(expected);
    }
  });

  it('filters by role', () => {
    expect(filterParticipantRows(rows, 'all')).toHaveLength(rows.length);
    const children = filterParticipantRows(rows, 'child');
    expect(children).toHaveLength(rows.length / 2);
    expect(children.every((row) => row.role === 'child')).toBe(true);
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
