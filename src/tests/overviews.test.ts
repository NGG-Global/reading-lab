import { describe, expect, it } from 'vitest';
import type { ResearchTask } from '../models';
import { sortTasks } from '../services/taskOverview';

describe('sortTasks', () => {
  const task = (
    id: string,
    status: ResearchTask['status'],
    dueOn: string | null,
  ): ResearchTask => ({ id, title: id, category: 'sessions', status, dueOn, assigneeId: null, participantId: null, recordingId: null });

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
