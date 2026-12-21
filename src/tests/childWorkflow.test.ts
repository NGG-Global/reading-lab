import { describe, expect, it } from 'vitest';
import type { Recording, ResearchTask, StudyDataset } from '../models';
import {
  ATTENTION_FILTER_PRESETS,
  buildChildWorkflows,
  computeAttentionItems,
  countStageStates,
  groupWorkflowsByStatus,
} from '../services/childWorkflow';
import { buildParticipantTableRows, filterParticipantRows } from '../services/participantTable';
import {
  AS_OF,
  child,
  conditionsFor,
  datasetOf,
  questionnaire,
  recording,
  session,
} from './fixtures';

const tasks: ResearchTask[] = [
  { id: 'T1', title: 'overdue', category: 'sessions', status: 'open', dueOn: '2026-12-10', assigneeId: null, participantId: null, recordingId: null },
  { id: 'T2', title: 'soon', category: 'sessions', status: 'in_progress', dueOn: '2026-12-20', assigneeId: null, participantId: null, recordingId: null },
  { id: 'T3', title: 'later', category: 'sessions', status: 'open', dueOn: '2027-01-30', assigneeId: null, participantId: null, recordingId: null },
  { id: 'T4', title: 'done', category: 'sessions', status: 'done', dueOn: '2026-12-01', assigneeId: null, participantId: null, recordingId: null },
];

/** הקלטה זמינה שאושרה בבקרת האיכות, במצב המיפוי הנתון. */
const approved = (
  id: string,
  sessionId: string,
  conditionId: string,
  mapping: Recording['mapping'],
): Recording => recording(id, sessionId, conditionId, { qualityReview: 'approved', mapping });

/**
 * שישה ילדים עם מצבים ברורים:
 * 001 – השתתפות מלאה; שלוש הקלטות אושרו ומופו; שאלון הושלם.
 * 002 – השתתפות מלאה; הקלטה אחת טרם נבדקה, אחת אושרה וממתינה למיפוי, ולתנאי השלישי
 *       אין הקלטה; שאלון נשלח.
 * 003 – טרם תועד ניסוי; שאלון טרם נשלח.
 * 004 – רשומה מהמבנה הקודם של מפגש מתוכנן (לא התקיים); אין רשומת שאלון.
 * 005 – הקלטה שנקטעה (לא שמישה) ואחריה הקלטה שאושרה ומיפויה נכשל; לתנאי אחר הקלטה
 *       יחידה שאינה שמישה; שאלון הושלם.
 * 006 – פרש לאחר מפגש שבוטל; אינו מסומן לטיפול.
 */
const dataset: StudyDataset = datasetOf({
  participants: [
    child('RL-C-001'),
    child('RL-C-002'),
    child('RL-C-003', { status: 'registered' }),
    child('RL-C-004', { status: 'registered' }),
    child('RL-C-005', { status: 'completed' }),
    child('RL-C-006', { status: 'withdrawn' }),
  ],
  sessions: [
    session('S1', 'RL-C-001'),
    session('S2', 'RL-C-002'),
    session('S4', 'RL-C-004', {
      status: 'scheduled',
      participation: 'unknown',
      completionReason: null,
    }),
    session('S5', 'RL-C-005'),
    session('S6', 'RL-C-006', {
      status: 'cancelled',
      participation: 'unknown',
      completionReason: 'family_cancelled',
    }),
  ],
  conditions: [
    ...conditionsFor('S1', 'A'),
    ...conditionsFor('S2', 'A'),
    ...conditionsFor('S5', 'A'),
  ],
  recordings: [
    approved('R1a', 'S1', 'S1:fictional_script', 'completed'),
    approved('R1b', 'S1', 'S1:hebrew', 'completed'),
    approved('R1c', 'S1', 'S1:english', 'completed'),
    recording('R2a', 'S2', 'S2:fictional_script'),
    approved('R2b', 'S2', 'S2:hebrew', 'not_started'),
    recording('R5a', 'S5', 'S5:fictional_script', { qualityReview: 'unusable' }),
    approved('R5b', 'S5', 'S5:fictional_script', 'failed'),
    approved('R5c', 'S5', 'S5:hebrew', 'completed'),
    recording('R5d', 'S5', 'S5:english', { qualityReview: 'unusable' }),
  ],
  questionnaires: [
    questionnaire('Q1', 'RL-C-001', { status: 'completed', completedOn: '2026-12-02' }),
    questionnaire('Q2', 'RL-C-002', { status: 'sent' }),
    questionnaire('Q3', 'RL-C-003'),
    questionnaire('Q5', 'RL-C-005', { status: 'completed', completedOn: '2026-12-02' }),
    questionnaire('Q6', 'RL-C-006'),
  ],
  tasks,
});

const rows = buildParticipantTableRows(dataset);
const workflows = buildChildWorkflows(rows);
const stagesOf = (code: string) =>
  workflows.find((workflow) => workflow.row.child.code === code)?.stages;

describe('buildChildWorkflows', () => {
  it('builds one workflow per child, in the order of the rows', () => {
    expect(workflows.map((workflow) => workflow.row.child.code)).toEqual([
      '001',
      '002',
      '003',
      '004',
      '005',
      '006',
    ]);
  });

  it('derives the state of every workflow stage', () => {
    expect(stagesOf('001')).toEqual({
      session: 'done',
      recordings: 'done',
      quality: 'done',
      mapping: 'done',
      cdi: 'done',
    });
    expect(stagesOf('002')).toEqual({
      session: 'done',
      recordings: 'issue',
      quality: 'todo',
      mapping: 'todo',
      cdi: 'active',
    });
    expect(stagesOf('003')).toEqual({
      session: 'todo',
      recordings: 'none',
      quality: 'none',
      mapping: 'none',
      cdi: 'todo',
    });
    // רשומה ישנה של מפגש שלא התקיים דורשת החלטה: אינה ניסוי שהתקיים.
    expect(stagesOf('004')).toEqual({
      session: 'issue',
      recordings: 'none',
      quality: 'none',
      mapping: 'none',
      cdi: 'none',
    });
  });

  it('treats an unusable recording as an issue only when its condition has no other recording', () => {
    // בתנאי הראשון ההקלטה שנקטעה הוחלפה בהקלטה שאושרה; בתנאי השלישי אין הקלטה אחרת.
    expect(stagesOf('005')?.quality).toBe('issue');
    expect(stagesOf('005')?.mapping).toBe('issue');

    const restartedOnly = buildChildWorkflows(
      buildParticipantTableRows({
        ...dataset,
        recordings: dataset.recordings.filter((item) => item.id !== 'R5d'),
      }),
    ).find((workflow) => workflow.row.child.code === '005');
    expect(restartedOnly?.stages.quality).toBe('done');
    expect(restartedOnly?.stages.recordings).toBe('issue');
  });

  it('does not ask for action on a child who withdrew', () => {
    expect(stagesOf('006')).toEqual({
      session: 'none',
      recordings: 'none',
      quality: 'none',
      mapping: 'none',
      cdi: 'todo',
    });
  });

  it('marks a session that took place without documented participation as an issue', () => {
    const undocumented = buildChildWorkflows(
      buildParticipantTableRows({
        ...dataset,
        sessions: [session('S3', 'RL-C-003', { participation: 'unknown' })],
      }),
    ).find((workflow) => workflow.row.child.code === '003');
    expect(undocumented?.stages.session).toBe('issue');
  });
});

describe('computeAttentionItems', () => {
  const items = computeAttentionItems(rows, tasks, AS_OF);

  it('counts the records behind each open issue and skips empty ones', () => {
    expect(items).toEqual([
      { key: 'review_pending', count: 1, children: 1 },
      { key: 'missing_recording', count: 1, children: 1 },
      { key: 'quality_unusable', count: 2, children: 1 },
      { key: 'mapping_failed', count: 1, children: 1 },
      { key: 'mapping_waiting', count: 1, children: 1 },
      { key: 'cdi_incomplete', count: 1, children: 1 },
      { key: 'no_experiment', count: 1, children: 1 },
      { key: 'tasks_due', count: 2, children: 0 },
    ]);
  });

  it('reports the number of children that the matching table filter will show', () => {
    for (const item of items) {
      if (item.key === 'tasks_due') continue;
      expect(item.children).toBe(
        filterParticipantRows(rows, ATTENTION_FILTER_PRESETS[item.key]).length,
      );
    }
  });

  it('never flags a child who withdrew or a record in the archive', () => {
    const withdrawn = buildParticipantTableRows({
      ...dataset,
      participants: dataset.participants.map((participant) =>
        participant.id === 'RL-C-002'
          ? { ...participant, status: 'withdrawn' as const }
          : participant.id === 'RL-C-005'
            ? { ...participant, archivedOn: AS_OF }
            : participant,
      ),
    });
    expect(computeAttentionItems(withdrawn, [], AS_OF)).toEqual([
      { key: 'no_experiment', count: 1, children: 1 },
    ]);
  });
});

describe('countStageStates and groupWorkflowsByStatus', () => {
  it('counts how many children are in each state, per stage', () => {
    const counts = countStageStates(workflows);
    expect(counts.session).toEqual({ done: 3, active: 0, todo: 1, issue: 1, none: 1 });
    expect(counts.recordings).toEqual({ done: 2, active: 0, todo: 0, issue: 1, none: 3 });
    expect(counts.cdi).toEqual({ done: 2, active: 1, todo: 2, issue: 0, none: 1 });
  });

  it('groups children by withdrawal, those who withdrew last', () => {
    expect(
      groupWorkflowsByStatus(workflows).map((group) => [
        group.status,
        group.children.map((workflow) => workflow.row.child.code),
      ]),
    ).toEqual([
      ['participating', ['001', '002', '003', '004', '005']],
      ['withdrawn', ['006']],
    ]);
  });
});
