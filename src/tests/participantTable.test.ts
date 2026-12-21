import { describe, expect, it } from 'vitest';
import { excludeArchived } from '../services/archive';
import { generateDemoDataset } from '../services/demoData';
import {
  buildParticipantTableRows,
  countActiveFilters,
  DASHBOARD_FILTER_PRESETS,
  DEFAULT_SORT,
  EMPTY_FILTERS,
  filterParticipantRows,
  findRelevantSession,
  listResearcherIds,
  NO_RESEARCHER,
  sortParticipantRows,
  type ParticipantFilters,
} from '../services/participantTable';
import { computeStudySummary } from '../services/studySummary';
import {
  at,
  caregiver,
  child,
  conditionsFor,
  datasetOf,
  questionnaire,
  recording,
  session,
  unobservedConditionsFor,
} from './fixtures';

function filters(overrides: Partial<ParticipantFilters>): ParticipantFilters {
  return { ...EMPTY_FILTERS, ...overrides };
}

/** שלוש הקלטות זמינות, אחת לכל תנאי של המפגש. */
function recordingsFor(sessionId: string, overrides: Parameters<typeof recording>[3] = {}) {
  return (['fictional_script', 'hebrew', 'english'] as const).map((type) =>
    recording(`${sessionId}-${type}`, sessionId, `${sessionId}:${type}`, overrides),
  );
}

const fixture = datasetOf({
  participants: [
    child('RL-C-001', { code: '010' }),
    caregiver('RL-P-001'),
    child('RL-C-002', { code: '2' }),
    child('RL-C-003', { code: '003a', sex: 'male' }),
    child('RL-C-004', { code: '004', status: 'withdrawn' }),
    child('RL-C-005', { code: '005', archivedOn: '2026-12-10' }),
  ],
  sessions: [
    // 010: מפגש שהתקיים ומפגש מתוכנן.
    session('S1', 'RL-C-001', {
      experimentDate: '2026-11-20',
      ageMonths: 33.1,
    }),
    session('S2', 'RL-C-001', {
      sequence: 2,
      status: 'scheduled',
      experimentDate: '2026-12-28',
      ageMonths: null,
      researcherId: null,
      participation: 'unknown',
      completionReason: null,
    }),
    // 2: מפגש מתוכנן בלבד.
    session('S3', 'RL-C-002', {
      status: 'scheduled',
      experimentDate: '2026-12-22',
      ageMonths: null,
      researcherId: 'RA-02',
      participation: 'unknown',
      completionReason: null,
    }),
    // 004: מפגש שהתקיים, הגיל לא תועד.
    session('S4', 'RL-C-004', {
      experimentDate: '2026-11-25',
      ageMonths: null,
    }),
  ],
  conditions: [
    ...conditionsFor('S1', 'A'),
    ...unobservedConditionsFor('S2', 'unknown'),
    ...unobservedConditionsFor('S3', 'unknown'),
    ...conditionsFor('S4', 'B'),
  ],
  recordings: [
    ...recordingsFor('S1', { qualityReview: 'approved', mapping: 'completed' }),
    // ל-004 יש הקלטה לשני תנאים בלבד.
    recording('S4-fictional_script', 'S4', 'S4:fictional_script'),
    recording('S4-hebrew', 'S4', 'S4:hebrew', {
      qualityReview: 'requires_review',
    }),
  ],
  questionnaires: [
    questionnaire('Q1', 'RL-C-001', {
      status: 'completed',
      completedOn: '2026-11-21',
    }),
    questionnaire('Q2', 'RL-C-002', { status: 'sent' }),
  ],
});

const rows = buildParticipantTableRows(fixture);
const codesOf = (visible: readonly { row: { child: { code: string } } }[]) =>
  visible.map((entry) => entry.row.child.code);

describe('participant table rows', () => {
  it('has one row per child and none for caregivers', () => {
    expect(rows.map((row) => row.child.code)).toEqual(['010', '2', '003a', '004', '005']);
  });

  it('keeps every session of a child, in sequence order', () => {
    expect(at(rows, 0).sessions.map((view) => view.session.id)).toEqual(['S1', 'S2']);
    expect(at(rows, 2).sessions).toEqual([]);
  });

  it('always exposes the three experimental conditions of a session', () => {
    for (const view of rows.flatMap((row) => row.sessions)) {
      expect(view.slots.map((slot) => slot.type)).toEqual([
        'fictional_script',
        'hebrew',
        'english',
      ]);
    }
  });

  it('shows the latest session that took place, otherwise the next scheduled one', () => {
    expect(at(rows, 0).relevantSessionId).toBe('S1');
    expect(at(rows, 1).relevantSessionId).toBe('S3');
    expect(at(rows, 2).relevantSessionId).toBeNull();
    expect(findRelevantSession([])).toBeNull();
  });

  it('reports presented conditions without an available recording, for completed sessions only', () => {
    expect(at(at(rows, 3).sessions, 0).missingRecordingTypes).toEqual(['english']);
    expect(at(at(rows, 0).sessions, 0).missingRecordingTypes).toEqual([]);
    expect(at(at(rows, 0).sessions, 1).missingRecordingTypes).toEqual([]);
  });

  it('distinguishes a missing questionnaire record from a questionnaire that was not sent', () => {
    expect(at(rows, 0).questionnaire?.status).toBe('completed');
    expect(at(rows, 2).questionnaire).toBeNull();
  });
});

describe('overall research status', () => {
  const statusOf = (code: string) => {
    const row = rows.find((candidate) => candidate.child.code === code);
    return [row?.researchStatus, row?.researchStatusReasons];
  };

  it('is complete only when recordings, review, mapping and questionnaire are all done', () => {
    expect(statusOf('010')).toEqual(['data_complete', []]);
  });

  it('follows the session state when no experiment has taken place', () => {
    // רשומה מהמבנה הקודם של מפגש מתוכנן: אינה ניסוי שהתקיים, ודורשת בדיקה.
    expect(statusOf('2')).toEqual(['needs_attention', ['session_not_completed']]);
    expect(statusOf('003a')).toEqual(['awaiting_session', []]);
  });

  it('gives withdrawal and archiving precedence over processing state', () => {
    expect(statusOf('004')).toEqual(['withdrawn', []]);
    expect(statusOf('005')).toEqual(['archived', []]);
  });

  it('lists the reasons when attention or processing is still required', () => {
    const active = buildParticipantTableRows({
      ...fixture,
      participants: [child('RL-C-004', { code: '004' })],
    });
    expect(at(active, 0).researchStatus).toBe('needs_attention');
    expect(at(active, 0).researchStatusReasons).toEqual([
      'missing_recording',
      'questionnaire_pending',
      'review_pending',
    ]);
  });

  it('reports pending mapping as processing, not as a problem', () => {
    const pending = buildParticipantTableRows(
      datasetOf({
        participants: [child('RL-C-001')],
        sessions: [session('S1', 'RL-C-001')],
        conditions: conditionsFor('S1', 'A'),
        recordings: recordingsFor('S1', { qualityReview: 'approved' }),
        questionnaires: [questionnaire('Q1', 'RL-C-001', { status: 'completed' })],
      }),
    );
    expect(at(pending, 0).researchStatus).toBe('in_processing');
    expect(at(pending, 0).researchStatusReasons).toEqual(['mapping_pending']);
  });

  it('flags a completed session without documented participation', () => {
    const undocumented = buildParticipantTableRows(
      datasetOf({
        participants: [child('RL-C-001')],
        sessions: [session('S1', 'RL-C-001', { participation: 'unknown' })],
        conditions: unobservedConditionsFor('S1', 'unknown'),
      }),
    );
    expect(at(undocumented, 0).researchStatus).toBe('needs_attention');
    expect(at(undocumented, 0).researchStatusReasons).toEqual(['participation_unknown']);
  });
});

describe('filtering', () => {
  it('hides archived records unless they are requested', () => {
    expect(codesOf(filterParticipantRows(rows, EMPTY_FILTERS))).toEqual([
      '010',
      '2',
      '003a',
      '004',
    ]);
    expect(codesOf(filterParticipantRows(rows, filters({ includeArchived: true })))).toContain(
      '005',
    );
  });

  it('searches by part of the participant code, ignoring letter case and surrounding spaces', () => {
    expect(codesOf(filterParticipantRows(rows, filters({ search: ' 003A ' })))).toEqual(['003a']);
    expect(codesOf(filterParticipantRows(rows, filters({ search: '00' })))).toEqual([
      '003a',
      '004',
    ]);
    expect(filterParticipantRows(rows, filters({ search: 'zzz' }))).toEqual([]);
  });

  it('filters by researcher, including sessions without a researcher', () => {
    expect(codesOf(filterParticipantRows(rows, filters({ researchers: ['RA-02'] })))).toEqual([
      '2',
    ]);
    const unassigned = filterParticipantRows(rows, filters({ researchers: [NO_RESEARCHER] }));
    expect(codesOf(unassigned)).toEqual(['010']);
    // מוצג המפגש שעומד בסינון, לא המפגש שמוצג כברירת מחדל.
    expect(at(unassigned, 0).session?.session.id).toBe('S2');
  });

  it('filters by session status, including children without any session', () => {
    expect(
      codesOf(filterParticipantRows(rows, filters({ sessionStatuses: ['scheduled'] }))),
    ).toEqual(['010', '2']);
    expect(
      codesOf(filterParticipantRows(rows, filters({ sessionStatuses: ['no_session'] }))),
    ).toEqual(['003a']);
    expect(
      codesOf(
        filterParticipantRows(rows, filters({ sessionStatuses: ['completed', 'no_session'] })),
      ),
    ).toEqual(['010', '003a', '004']);
  });

  it('filters by missing recordings, questionnaire status, quality review and mapping', () => {
    expect(codesOf(filterParticipantRows(rows, filters({ missingRecordings: true })))).toEqual([
      '004',
    ]);
    expect(
      codesOf(filterParticipantRows(rows, filters({ questionnaireStatuses: ['no_record'] }))),
    ).toEqual(['003a', '004']);
    expect(
      codesOf(
        filterParticipantRows(rows, filters({ questionnaireStatuses: ['sent', 'completed'] })),
      ),
    ).toEqual(['010', '2']);
    expect(
      codesOf(filterParticipantRows(rows, filters({ qualityReview: ['requires_review'] }))),
    ).toEqual(['004']);
    expect(codesOf(filterParticipantRows(rows, filters({ mapping: ['completed'] })))).toEqual([
      '010',
    ]);
  });

  it('requires session criteria to hold together in the same session', () => {
    // ל-010 יש מפגש שהושלם ומפגש ללא חוקר/ת, אך לא מפגש אחד שהוא גם וגם.
    expect(
      filterParticipantRows(
        rows,
        filters({
          sessionStatuses: ['completed'],
          researchers: [NO_RESEARCHER],
        }),
      ),
    ).toEqual([]);
  });

  it('shows the session the user selected for a child', () => {
    const visible = filterParticipantRows(rows, EMPTY_FILTERS, new Map([['RL-C-001', 'S2']]));
    expect(at(visible, 0).session?.session.id).toBe('S2');
    expect(at(visible, 1).session?.session.id).toBe('S3');
    expect(at(visible, 2).session).toBeNull();
  });

  it('counts active filters without the search text', () => {
    expect(countActiveFilters(EMPTY_FILTERS)).toBe(0);
    expect(
      countActiveFilters(
        filters({
          search: '01',
          researchers: ['RA-01', 'RA-02'],
          missingRecordings: true,
        }),
      ),
    ).toBe(2);
  });

  it('lists the researcher identifiers that appear in sessions', () => {
    expect(listResearcherIds(fixture)).toEqual(['RA-01', 'RA-02']);
  });
});

describe('sorting', () => {
  const visible = filterParticipantRows(rows, EMPTY_FILTERS);

  it('orders participant codes naturally without changing them', () => {
    expect(codesOf(sortParticipantRows(visible, DEFAULT_SORT))).toEqual([
      '2',
      '003a',
      '004',
      '010',
    ]);
    expect(codesOf(sortParticipantRows(visible, { key: 'code', direction: 'desc' }))).toEqual([
      '010',
      '004',
      '003a',
      '2',
    ]);
  });

  it('places missing values last in both directions, never treating them as zero', () => {
    expect(codesOf(sortParticipantRows(visible, { key: 'ageMonths', direction: 'asc' }))).toEqual([
      '010',
      '2',
      '003a',
      '004',
    ]);
    expect(codesOf(sortParticipantRows(visible, { key: 'ageMonths', direction: 'desc' }))).toEqual([
      '010',
      '2',
      '003a',
      '004',
    ]);
  });

  it('sorts by session date and does not mutate its input', () => {
    const before = codesOf(visible);
    expect(
      codesOf(sortParticipantRows(visible, { key: 'sessionDate', direction: 'desc' })),
    ).toEqual(['2', '004', '010', '003a']);
    expect(codesOf(visible)).toEqual(before);
  });
});

describe('dashboard filter presets', () => {
  const demo = generateDemoDataset({ referenceDate: '2026-12-18' });
  const demoRows = buildParticipantTableRows(demo);
  const summary = computeStudySummary(demo);
  const count = (metric: keyof typeof DASHBOARD_FILTER_PRESETS) =>
    filterParticipantRows(demoRows, DASHBOARD_FILTER_PRESETS[metric]).length;

  it('shows every registered child for the registered-participants metric', () => {
    expect(count('registered')).toBe(summary.children.registered);
  });

  it('shows exactly the children counted as participating', () => {
    expect(count('participating')).toBe(summary.children.participating);
  });

  it('shows exactly the children whose questionnaire was completed', () => {
    expect(count('questionnaires')).toBe(summary.cdi.completed);
  });

  it('shows the children who own the recordings counted by the recording metrics', () => {
    const childOf = new Map(demo.sessions.map((entry) => [entry.id, entry.childId]));
    const owners = (matches: (r: (typeof demo.recordings)[number]) => boolean) =>
      new Set(
        demo.recordings
          .filter((r) => r.availability === 'available' && matches(r))
          .map((r) => childOf.get(r.sessionId)),
      ).size;

    expect(count('review')).toBe(
      owners((r) => r.qualityReview === 'not_reviewed' || r.qualityReview === 'requires_review'),
    );
    expect(count('mapping')).toBe(
      owners((r) => r.qualityReview === 'approved' && r.mapping === 'completed'),
    );
  });
});

describe('excludeArchived', () => {
  it('removes archived children with their sessions, conditions, recordings and questionnaires', () => {
    const archived = datasetOf({
      participants: [
        child('RL-C-001'),
        caregiver('RL-P-001'),
        child('RL-C-002', { archivedOn: '2026-12-10' }),
        caregiver('RL-P-002', { archivedOn: '2026-12-10' }),
      ],
      sessions: [session('S1', 'RL-C-001'), session('S2', 'RL-C-002')],
      conditions: [...conditionsFor('S1', 'A'), ...conditionsFor('S2', 'B')],
      recordings: [...recordingsFor('S1'), ...recordingsFor('S2')],
      questionnaires: [questionnaire('Q1', 'RL-C-001'), questionnaire('Q2', 'RL-C-002')],
    });
    const active = excludeArchived(archived);

    expect(active.participants.map((p) => p.id)).toEqual(['RL-C-001', 'RL-P-001']);
    expect(active.sessions.map((s) => s.id)).toEqual(['S1']);
    expect(active.conditions).toHaveLength(3);
    expect(active.recordings).toHaveLength(3);
    expect(active.questionnaires.map((q) => q.id)).toEqual(['Q1']);
    expect(computeStudySummary(active).children.registered).toBe(1);
    // הנתונים המקוריים אינם משתנים.
    expect(archived.sessions).toHaveLength(2);
  });

  it('returns the dataset unchanged when nothing is archived', () => {
    const dataset = datasetOf({ participants: [child('RL-C-001')] });
    expect(excludeArchived(dataset)).toBe(dataset);
  });
});
