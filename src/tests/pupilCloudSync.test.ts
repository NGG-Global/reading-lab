import { describe, expect, it, vi } from 'vitest';
import type {
  DiscoveredRecording,
  OnboardingDecisions,
  OnboardingParticipant,
  OnboardingPlan,
  RecordingDiscovery,
  StudyDataset,
} from '../models';
import {
  InMemoryStudyRepository,
  MockPupilCloudGateway,
  NotConfiguredPupilCloudGateway,
  PupilCloudError,
  toPupilCloudFailure,
} from '../repositories';
import { validateDataset } from '../services/datasetValidation';
import { generateDemoDataset } from '../services/demoData';
import { listChildren } from '../services/participants';
import {
  buildDemoCloudListing,
  DEMO_NEW_PARTICIPANT_CODES,
  DEMO_SHARED_WEARER_CODE,
} from '../services/pupilCloudDemoListing';
import {
  buildOnboardingChanges,
  buildOnboardingPlan,
  buildSyncBatches,
  cloudIdKey,
  countCloudLinks,
  countUnclassifiedRecordings,
  EMPTY_ONBOARDING_DECISIONS,
  listCandidates,
  selectAllSafe,
  setMapValue,
  SYNC_BATCH_LIMIT,
  toggleKey,
} from '../services/pupilCloudSync';
import { caregiver, child, conditionsFor, datasetOf, recording, session } from './fixtures';

/*
 * שיוך הקלטות שנמצאו ב-Pupil Cloud לנבדקים ולמפגשים. כל הקודים, המזהים והמועדים
 * בדויים. קוד הנבדק/ת מגיע משם ה-Wearer; ההשוואה מדויקת תו לתו.
 */

const WEARER_A = 'aaaaaaaaaaaaaaaa';
const WEARER_B = 'bbbbbbbbbbbbbbbb';

function cloudId(n: number): string {
  return `44444444-4444-4444-8444-${n.toString().padStart(12, '0')}`;
}

/** הקלטה שנקראה בהצלחה, ב-10 במרץ 2026, 10:15 שעון ישראל. */
function found(n: number, overrides: Partial<DiscoveredRecording> = {}): DiscoveredRecording {
  return {
    cloudId: cloudId(n),
    retrieval: 'retrieved',
    issues: [],
    participantCode: '8775',
    wearerRef: WEARER_A,
    recordedAt: '2026-03-10T08:15:30Z',
    localDate: '2026-03-10',
    localTime: '10:15:30',
    durationSeconds: 300,
    processing: 'processed',
    availability: 'available',
    ...overrides,
  };
}

function discovery(
  recordings: DiscoveredRecording[],
  overrides: Partial<RecordingDiscovery> = {},
): RecordingDiscovery {
  return {
    projectRecordingCount: recordings.length,
    recordings,
    complete: true,
    stopReason: null,
    stopDetail: null,
    retryAfterSeconds: null,
    discoveredAt: '2026-12-18T10:00:00.000Z',
    ...overrides,
  };
}

/** מחקר ריק – כמו בתחילת הקליטה. */
const EMPTY_STUDY = datasetOf();

/**
 * מחקר קטן: 0123 עם מפגש ב-11 במרץ; 4410 עם שני מפגשים ב-12 במרץ; 9558A; 020 בארכיון.
 */
function buildStudy(): StudyDataset {
  return datasetOf({
    participants: [
      child('RL-C-001', { code: '0123', dyadId: 'RL-D-001' }),
      caregiver('RL-P-001', { dyadId: 'RL-D-001' }),
      child('RL-C-002', { code: '4410', dyadId: 'RL-D-002' }),
      caregiver('RL-P-002', { dyadId: 'RL-D-002' }),
      child('RL-C-003', { code: '9558A', dyadId: 'RL-D-003' }),
      caregiver('RL-P-003', { dyadId: 'RL-D-003' }),
      child('RL-C-004', { code: '020', dyadId: 'RL-D-004', archivedOn: '2026-12-10' }),
      caregiver('RL-P-004', { dyadId: 'RL-D-004' }),
    ],
    sessions: [
      session('S-1', 'RL-C-001', { experimentDate: '2026-03-11' }),
      session('S-2', 'RL-C-002', { experimentDate: '2026-03-12' }),
      session('S-3', 'RL-C-002', { sequence: 2, experimentDate: '2026-03-12' }),
      session('S-4', 'RL-C-004', { experimentDate: '2026-03-01' }),
    ],
    conditions: [
      ...conditionsFor('S-1', 'A'),
      ...conditionsFor('S-2', 'A'),
      ...conditionsFor('S-3', 'A'),
      ...conditionsFor('S-4', 'A'),
    ],
    recordings: [
      // הפניה קיימת, עם מזהה באותיות גדולות: אותה הקלטה ב-Pupil Cloud.
      recording('R-1', 'S-1', 'S-1:hebrew', { pupilCloudId: cloudId(90).toUpperCase() }),
      // הפניה של נבדק/ת בארכיון.
      recording('R-2', 'S-4', 'S-4:english', { pupilCloudId: cloudId(91) }),
    ],
  });
}

function plan(
  dataset: StudyDataset,
  recordings: DiscoveredRecording[],
  decisions: OnboardingDecisions = EMPTY_ONBOARDING_DECISIONS,
  overrides: Partial<RecordingDiscovery> = {},
): OnboardingPlan {
  return buildOnboardingPlan(dataset, discovery(recordings, overrides), decisions);
}

function group(result: OnboardingPlan, code: string | null): OnboardingParticipant {
  const found = result.participants.find((entry) => entry.code === code);
  if (!found) throw new Error(`No group for ${String(code)}`);
  return found;
}

function decide(overrides: Partial<OnboardingDecisions>): OnboardingDecisions {
  return { ...EMPTY_ONBOARDING_DECISIONS, ...overrides };
}

describe('participant matching by wearer name', () => {
  it('matches an existing participant only on an identical code', () => {
    const result = plan(buildStudy(), [found(1, { participantCode: '0123', localDate: '2026-03-11' })]);
    const entry = group(result, '0123');
    expect(entry.match).toEqual({ kind: 'existing', childId: 'RL-C-001', code: '0123' });
    expect(entry.resolution).toEqual({
      kind: 'existing',
      childId: 'RL-C-001',
      code: '0123',
      manual: false,
    });
    expect(entry.reviewRequired).toBe(false);
    expect(entry.sessions[0]?.resolution).toEqual({
      kind: 'existing',
      sessionId: 'S-1',
      manual: false,
      storedDate: 'same',
    });
    expect(entry.sessions[0]?.recordings[0]).toMatchObject({ ready: true, safe: true, selected: false });
  });

  it('keeps leading zeros: 123 is not 0123', () => {
    const entry = group(plan(buildStudy(), [found(1, { participantCode: '123' })]), '123');
    expect(entry.match).toEqual({ kind: 'new', code: '123' });
    expect(entry.similarCodes).toEqual(['0123']);
    expect(entry.similarReasons).toEqual(['code_differs_by_leading_zeros']);
    expect(entry.reviewRequired).toBe(true);
    expect(entry.resolution).toEqual({ kind: 'needs_review' });
    expect(entry.sessions[0]?.recordings[0]).toMatchObject({ ready: false, safe: false });
  });

  it('distinguishes upper and lower case', () => {
    const entry = group(plan(buildStudy(), [found(1, { participantCode: '9558a' })]), '9558a');
    expect(entry.match.kind).toBe('new');
    expect(entry.similarCodes).toEqual(['9558A']);
    expect(entry.similarReasons).toEqual(['code_differs_by_case']);
    expect(entry.resolution.kind).toBe('needs_review');
  });

  it('flags twin suffixes in both directions and never matches them', () => {
    const twins = datasetOf({
      participants: [child('RL-C-001', { code: '9558a' }), child('RL-C-002', { code: '9558b' })],
    });
    const missing = group(plan(twins, [found(1, { participantCode: '9558' })]), '9558');
    expect(missing.match.kind).toBe('new');
    expect(missing.similarCodes).toEqual(['9558a', '9558b']);
    expect(missing.similarReasons).toEqual(['twin_suffix_missing']);

    const single = datasetOf({ participants: [child('RL-C-001', { code: '8282' })] });
    const added = group(plan(single, [found(1, { participantCode: '8282b' })]), '8282b');
    expect(added.match.kind).toBe('new');
    expect(added.similarReasons).toEqual(['twin_suffix_added']);

    // שני התאומים במחקר: כל קוד משויך רק לעצמו.
    const both = plan(twins, [
      found(2, { participantCode: '9558a', wearerRef: WEARER_A }),
      found(3, { participantCode: '9558b', wearerRef: WEARER_B }),
    ]);
    expect(group(both, '9558a').match).toMatchObject({ kind: 'existing', childId: 'RL-C-001' });
    expect(group(both, '9558b').match).toMatchObject({ kind: 'existing', childId: 'RL-C-002' });
  });

  it('marks a wearer without a valid code as not found ("נבדק לא נמצא")', () => {
    const result = plan(buildStudy(), [found(1, { participantCode: null, issues: ['wearer_name_invalid'] })]);
    const [entry] = result.participants;
    expect(entry?.key).toBe(`wearer:${WEARER_A}`);
    expect(entry?.match).toEqual({ kind: 'unknown' });
    expect(entry?.resolution).toEqual({ kind: 'unresolved' });
    expect(entry?.sessions[0]?.resolution).toEqual({ kind: 'pending_participant' });
    expect(result.counters.unmatchedParticipants).toBe(1);
  });

  it('lets an authorised user assign an unmatched group to an existing participant', () => {
    const recordings = [found(1, { participantCode: null, localDate: '2026-03-11' })];
    const key = `wearer:${WEARER_A}`;
    const result = plan(buildStudy(), recordings, decide({ assignments: new Map([[key, 'RL-C-001']]) }));
    const [entry] = result.participants;
    expect(entry?.resolution).toEqual({ kind: 'existing', childId: 'RL-C-001', code: '0123', manual: true });
    expect(entry?.sessions[0]?.resolution).toEqual({
      kind: 'existing',
      sessionId: 'S-1',
      manual: false,
      storedDate: 'same',
    });
    expect(entry?.sessions[0]?.recordings[0]).toMatchObject({ ready: true, manual: true, safe: false });
  });

  it('flags a code shared by several wearers and waits for confirmation', () => {
    const recordings = [
      found(1, { participantCode: '8775', wearerRef: WEARER_A }),
      found(2, { participantCode: '8775', wearerRef: WEARER_B }),
    ];
    const pending = plan(EMPTY_STUDY, recordings);
    const entry = group(pending, '8775');
    expect(entry.wearerCount).toBe(2);
    expect(entry.reviewRequired).toBe(true);
    expect(entry.resolution).toEqual({ kind: 'needs_review' });
    expect(pending.counters.possibleDuplicates).toBe(1);

    const confirmed = plan(
      EMPTY_STUDY,
      recordings,
      decide({ confirmedGroups: new Set(['code:8775']), approvedParticipants: new Set(['8775']) }),
    );
    expect(group(confirmed, '8775').resolution).toEqual({ kind: 'create', code: '8775' });
  });

  it('never re-creates an archived participant', () => {
    const entry = group(plan(buildStudy(), [found(1, { participantCode: '020' })]), '020');
    expect(entry.match).toEqual({ kind: 'archived', code: '020' });
    expect(entry.resolution).toEqual({ kind: 'blocked', reason: 'participant_archived' });
  });
});

describe('sessions and recordings', () => {
  it('groups recordings by date, in chronological order, and proposes one experiment on the earliest date', () => {
    const result = plan(EMPTY_STUDY, [
      found(3, { recordedAt: '2026-03-10T08:40:00Z', localTime: '10:40:00' }),
      found(1, { recordedAt: '2026-03-10T08:15:30Z' }),
      found(2, { recordedAt: '2026-03-10T08:20:00Z', localTime: '10:20:00', durationSeconds: 61.5 }),
      found(4, { recordedAt: '2026-03-17T08:00:00Z', localDate: '2026-03-17', localTime: '10:00:00' }),
    ]);
    const entry = group(result, '8775');
    expect(entry.sessions.map((item) => item.localDate)).toEqual(['2026-03-10', '2026-03-17']);
    expect(entry.sessions[0]?.recordings.map((item) => item.recording.cloudId)).toEqual([
      cloudId(1),
      cloudId(2),
      cloudId(3),
    ]);
    // כל ילד/ה משתתף/ת בניסוי אחד: ניסוי חדש מוצע רק בתאריך ההקלטה המוקדמת, והקלטות
    // מתאריך אחר ממתינות לסנכרון הבא, שבו יצורפו לאותו ניסוי.
    expect(entry.sessions[1]?.resolution).toEqual({ kind: 'blocked', reason: 'other_date' });
    expect(entry.sessions[1]?.recordings[0]).toMatchObject({ ready: false, safe: false });
    expect(result.counters).toMatchObject({ newRecordings: 4, proposedSessions: 1, newParticipants: 1 });
  });

  it('keeps an interrupted recording and its continuation as separate, unclassified candidates', () => {
    const result = plan(EMPTY_STUDY, [
      found(1, { durationSeconds: 61.5, processing: 'processing' }),
      found(2, { recordedAt: '2026-03-10T08:17:30Z', localTime: '10:17:30', durationSeconds: 412 }),
    ]);
    const candidates = listCandidates(result);
    expect(candidates).toHaveLength(2);
    expect(candidates.every((entry) => entry.safe)).toBe(true);
    // אין שדה תנאי בתוכנית: הסיווג לספר ולשפה נעשה ידנית אחר כך.
    expect(JSON.stringify(result)).not.toMatch(/condition/i);
  });

  it('proposes an experiment for an existing participant without one, after approval only', () => {
    const recordings = [found(1, { participantCode: '9558A', localDate: '2026-03-20' })];
    const pending = group(plan(buildStudy(), recordings), '9558A');
    expect(pending.sessions[0]?.resolution).toEqual({ kind: 'awaiting_approval', localDate: '2026-03-20' });
    expect(pending.sessions[0]?.recordings[0]).toMatchObject({ ready: false, safe: true });

    const key = 'code:9558A|2026-03-20';
    const approved = group(plan(buildStudy(), recordings, decide({ approvedSessions: new Set([key]) })), '9558A');
    expect(approved.sessions[0]?.resolution).toEqual({ kind: 'create', localDate: '2026-03-20' });
  });

  it('joins a recording from another date to the only experiment, flagged and never selected automatically', () => {
    const recordings = [found(1, { participantCode: '0123', localDate: '2026-03-20' })];
    const result = plan(buildStudy(), recordings);
    const entry = group(result, '0123');
    // אין הצעה לניסוי שני: ההקלטה מצורפת לניסוי היחיד, והתאריך השונה מסומן.
    expect(entry.sessions[0]?.resolution).toEqual({
      kind: 'existing',
      sessionId: 'S-1',
      manual: false,
      storedDate: 'other',
    });
    expect(entry.sessions[0]?.recordings[0]).toMatchObject({ ready: true, safe: false, manual: false });
    expect(result.counters.proposedSessions).toBe(0);
    expect(selectAllSafe(result, EMPTY_ONBOARDING_DECISIONS).selected.size).toBe(0);
  });

  it('joins recordings to an experiment documented without a date, as a safe match', () => {
    const study = buildStudy();
    const undated = {
      ...study,
      sessions: study.sessions.map((item) =>
        item.id === 'S-1' ? { ...item, experimentDate: null } : item,
      ),
    };
    const entry = group(plan(undated, [found(1, { participantCode: '0123', localDate: '2026-03-20' })]), '0123');
    expect(entry.sessions[0]?.resolution).toEqual({
      kind: 'existing',
      sessionId: 'S-1',
      manual: false,
      storedDate: 'none',
    });
    expect(entry.sessions[0]?.recordings[0]).toMatchObject({ ready: true, safe: true });
  });

  it('requires a manual choice when the participant has several sessions on the date', () => {
    const recordings = [found(1, { participantCode: '4410', localDate: '2026-03-12' })];
    const pending = group(plan(buildStudy(), recordings), '4410');
    expect(pending.sessions[0]?.resolution).toEqual({ kind: 'choose' });
    expect(pending.sessions[0]?.existingOnDate).toEqual(['S-2', 'S-3']);
    expect(pending.sessions[0]?.recordings[0]).toMatchObject({ ready: false, safe: false });

    const chosen = group(
      plan(buildStudy(), recordings, decide({ sessionChoices: new Map([['code:4410|2026-03-12', 'S-3']]) })),
      '4410',
    );
    expect(chosen.sessions[0]?.resolution).toEqual({
      kind: 'existing',
      sessionId: 'S-3',
      manual: true,
      storedDate: 'same',
    });
    expect(chosen.sessions[0]?.recordings[0]).toMatchObject({ ready: true, manual: true });
  });

  it('does not guess a date: an unknown start needs a manual session, or blocks a new participant', () => {
    const undated = { recordedAt: null, localDate: null, localTime: null, issues: ['recorded_at_missing' as const] };
    const existing = group(plan(buildStudy(), [found(1, { participantCode: '0123', ...undated })]), '0123');
    expect(existing.sessions[0]?.resolution).toEqual({ kind: 'choose' });

    const created = group(
      plan(EMPTY_STUDY, [found(1, undated)], decide({ approvedParticipants: new Set(['8775']) })),
      '8775',
    );
    expect(created.sessions[0]?.resolution).toEqual({ kind: 'blocked', reason: 'date_unknown' });
  });

  it('never selects a recording before its participant and session are resolved', () => {
    const recordings = [found(1)];
    const selected = decide({ selected: new Set([cloudIdKey(cloudId(1))]) });
    expect(listCandidates(plan(EMPTY_STUDY, recordings, selected))[0]?.selected).toBe(false);

    const approved = decide({
      ...selected,
      approvedParticipants: new Set(['8775']),
      approvedSessions: new Set(['code:8775|2026-03-10']),
    });
    const result = plan(EMPTY_STUDY, recordings, approved);
    expect(listCandidates(result)[0]?.selected).toBe(true);
    expect(result.selection).toEqual({ recordings: 1, participants: 1, sessions: 1, manual: 0 });
  });
});

describe('repeated synchronisation and project scope', () => {
  it('treats recordings that already have a reference as synchronised, whatever the letter case', () => {
    const result = plan(buildStudy(), [
      found(90, { participantCode: '0123', localDate: '2026-03-11' }),
      found(91, { participantCode: '020' }),
    ]);
    expect(result.participants).toEqual([]);
    expect(result.others.map((entry) => [entry.state, entry.existingRecordingId])).toEqual([
      ['synced', 'R-1'],
      ['synced', 'R-2'],
    ]);
    expect(result.counters).toMatchObject({ syncedRecordings: 2, newRecordings: 0 });
    // גם לאחר בחירה מפורשת, הקלטה מסונכרנת אינה נשלחת שוב.
    const again = plan(
      buildStudy(),
      [found(90, { participantCode: '0123', localDate: '2026-03-11' })],
      decide({ selected: new Set([cloudIdKey(cloudId(90))]) }),
    );
    expect(buildSyncBatches(buildStudy(), again)).toEqual([]);
  });

  it('keeps trashed recordings and failed reads out of the candidates, and counts them', () => {
    const result = plan(
      EMPTY_STUDY,
      [
        found(1),
        found(2, { availability: 'trashed' }),
        found(3, {
          retrieval: 'failed',
          issues: ['fetch_timeout'],
          participantCode: null,
          wearerRef: null,
          recordedAt: null,
          localDate: null,
          localTime: null,
          durationSeconds: null,
          processing: null,
          availability: null,
        }),
      ],
      EMPTY_ONBOARDING_DECISIONS,
      // הפרויקט מונה הקלטה נוספת שלא נבדקה (גילוי חלקי).
      { projectRecordingCount: 4, complete: false, stopReason: 'time_limit' },
    );
    expect(result.others.map((entry) => entry.state)).toEqual(['trashed', 'retrieval_failed']);
    expect(result.counters).toEqual({
      projectRecordings: 4,
      uniqueParticipants: 1,
      newParticipants: 1,
      existingParticipants: 0,
      unmatchedParticipants: 1,
      proposedSessions: 1,
      newRecordings: 1,
      syncedRecordings: 0,
      unassignedRecordings: 0,
      needsClarification: 1,
      possibleDuplicates: 0,
      retrievalErrors: 2,
    });
  });

  it('reports an empty project as empty, not as a failure', () => {
    const result = plan(EMPTY_STUDY, []);
    expect(result.participants).toEqual([]);
    expect(result.counters.projectRecordings).toBe(0);
    expect(result.counters.retrievalErrors).toBe(0);
  });
});

describe('selection', () => {
  const mixed = () => [
    found(1, { participantCode: '0123', localDate: '2026-03-11' }), // existing participant and session
    found(2, { participantCode: '7001', wearerRef: WEARER_B }), // new participant
    found(3, { participantCode: '123', wearerRef: 'cccccccccccccccc' }), // similar to 0123
    found(4, { participantCode: '4410', localDate: '2026-03-12', wearerRef: 'dddddddddddddddd' }), // two sessions
    found(5, { participantCode: null, wearerRef: 'eeeeeeeeeeeeeeee' }), // no valid code
  ];

  it('selects all safe matches only, and approves the participants and sessions they need', () => {
    const initial = plan(buildStudy(), mixed());
    const decisions = selectAllSafe(initial, EMPTY_ONBOARDING_DECISIONS);
    expect([...decisions.selected].sort()).toEqual([cloudIdKey(cloudId(1)), cloudIdKey(cloudId(2))]);
    expect([...decisions.approvedParticipants]).toEqual(['7001']);
    expect([...decisions.approvedSessions]).toEqual(['code:7001|2026-03-10']);

    const result = plan(buildStudy(), mixed(), decisions);
    expect(result.selection).toEqual({ recordings: 2, participants: 1, sessions: 1, manual: 0 });
    expect(result.counters).toMatchObject({
      newRecordings: 5,
      unassignedRecordings: 3,
      unmatchedParticipants: 3,
      possibleDuplicates: 1,
    });
  });

  it('allows deselecting an individual candidate', () => {
    const decisions = selectAllSafe(plan(buildStudy(), mixed()), EMPTY_ONBOARDING_DECISIONS);
    const narrowed = { ...decisions, selected: toggleKey(decisions.selected, cloudIdKey(cloudId(2)), false) };
    expect(plan(buildStudy(), mixed(), narrowed).selection.recordings).toBe(1);
    expect(decisions.selected.size).toBe(2);
  });

  it('updates maps and sets without changing the original', () => {
    const original = new Map([['a', '1']]);
    expect(setMapValue(original, 'b', '2')).toEqual(new Map([['a', '1'], ['b', '2']]));
    expect(setMapValue(original, 'a', null)).toEqual(new Map());
    expect(original).toEqual(new Map([['a', '1']]));
  });
});

describe('buildSyncBatches', () => {
  it('splits a large selection into requests of at most 25 recordings that stand on their own', () => {
    const recordings = Array.from({ length: 30 }, (_, index) =>
      found(index + 1, {
        cloudId: cloudId(index + 1).toUpperCase(),
        recordedAt: `2026-03-10T08:${String(index).padStart(2, '0')}:00Z`,
      }),
    );
    const decisions = selectAllSafe(plan(EMPTY_STUDY, recordings), EMPTY_ONBOARDING_DECISIONS);
    const batches = buildSyncBatches(EMPTY_STUDY, plan(EMPTY_STUDY, recordings, decisions));
    expect(batches.map((batch) => batch.recordings.length)).toEqual([SYNC_BATCH_LIMIT, 5]);
    for (const batch of batches) {
      expect(batch.participants).toEqual([{ ref: 'p1', code: '8775', dyadCode: 'RL-D-001' }]);
      expect(batch.sessions).toEqual([{ ref: 's1', participant: { ref: 'p1' }, localDate: '2026-03-10' }]);
      expect(batch.recordings.every((entry) => 'ref' in entry.session && entry.session.ref === 's1' && !entry.manual)).toBe(true);
    }
    expect(batches[0]?.recordings[0]?.recordingId).toBe(cloudId(1));
    // אין בבקשה תנאי, ספר או שפה – ואין בה פרטי Pupil Cloud מלבד מזהה ההקלטה.
    expect(JSON.stringify(batches)).not.toMatch(/condition|story|language|durationSeconds|recordedAt/i);
  });

  it('refers to existing participants and experiments by identifier, never creating a second one', () => {
    const recordings = [
      found(1, { participantCode: '0123', localDate: '2026-03-11' }),
      found(2, { participantCode: '0123', localDate: '2026-03-25' }),
    ];
    const decisions = decide({
      selected: new Set([cloudIdKey(cloudId(1)), cloudIdKey(cloudId(2))]),
    });
    const [batch] = buildSyncBatches(buildStudy(), plan(buildStudy(), recordings, decisions));
    // ההקלטה מתאריך אחר נשלחת כשיוך מפורש לניסוי היחיד, כי השרת בודק את התאריך רק
    // בשיוך שאינו ידני.
    expect(batch).toEqual({
      participants: [],
      sessions: [],
      recordings: [
        { recordingId: cloudId(1), session: { id: 'S-1' }, manual: false },
        { recordingId: cloudId(2), session: { id: 'S-1' }, manual: true },
      ],
    });
  });
});

describe('buildOnboardingChanges (demo workspace)', () => {
  it('creates code-only participants, dated sessions and unclassified references – nothing invented', () => {
    const recordings = [
      found(1, { participantCode: '0099' }),
      found(2, { participantCode: '0099', availability: 'upload_incomplete', durationSeconds: null }),
    ];
    const decisions = selectAllSafe(plan(EMPTY_STUDY, recordings), EMPTY_ONBOARDING_DECISIONS);
    const changes = buildOnboardingChanges(EMPTY_STUDY, plan(EMPTY_STUDY, recordings, decisions));

    const [created] = listChildren(changes.participants ?? []);
    expect(created).toMatchObject({
      code: '0099',
      sex: 'unknown',
      status: 'registered',
      registeredOn: null,
      archivedOn: null,
    });
    expect(changes.participants?.filter((entry) => entry.role === 'caregiver')).toHaveLength(1);
    expect(changes.sessions).toEqual([
      expect.objectContaining({
        status: 'completed',
        experimentDate: '2026-03-10',
        participation: 'unknown',
        ageMonths: null,
        researcherId: null,
        sequence: 1,
      }),
    ]);
    expect(changes.conditions?.map((condition) => [condition.type, condition.storyId, condition.participation])).toEqual([
      ['fictional_script', null, 'unknown'],
      ['hebrew', null, 'unknown'],
      ['english', null, 'unknown'],
    ]);
    expect(changes.recordings?.map((entry) => [entry.pupilCloudId, entry.conditionId, entry.availability, entry.durationSeconds, entry.recordedAt])).toEqual([
      [cloudId(1), null, 'available', 300, '2026-03-10T08:15:30Z'],
      [cloudId(2), null, 'pending_transfer', null, '2026-03-10T08:15:30Z'],
    ]);
  });

  it('adds a recording from another date to the existing experiment, never a second session', () => {
    const recordings = [found(1, { participantCode: '0123', localDate: '2026-03-25' })];
    const decisions = decide({ selected: new Set([cloudIdKey(cloudId(1))]) });
    const changes = buildOnboardingChanges(buildStudy(), plan(buildStudy(), recordings, decisions));
    expect(changes.participants).toBeUndefined();
    expect(changes.sessions ?? []).toEqual([]);
    expect(changes.recordings?.map((entry) => entry.sessionId)).toEqual(['S-1']);
  });

  it('counts unclassified references and cloud links without archived records', () => {
    const recordings = [found(1), found(2)];
    const decisions = selectAllSafe(plan(EMPTY_STUDY, recordings), EMPTY_ONBOARDING_DECISIONS);
    const changes = buildOnboardingChanges(EMPTY_STUDY, plan(EMPTY_STUDY, recordings, decisions));
    const after = datasetOf({
      participants: changes.participants ?? [],
      sessions: changes.sessions ?? [],
      conditions: changes.conditions ?? [],
      recordings: changes.recordings ?? [],
    });
    expect(countUnclassifiedRecordings(after)).toBe(2);
    expect(countCloudLinks(after)).toEqual({ linked: 2, unlinked: 0 });
    expect(countUnclassifiedRecordings(buildStudy())).toBe(0);
  });
});

describe('demo listing and gateways', () => {
  const REFERENCE_DATE = '2026-12-18';

  it('covers every onboarding case on the synthetic demo data, and its import leaves no validation issue', async () => {
    const dataset = generateDemoDataset({ referenceDate: REFERENCE_DATE });
    const listing = buildDemoCloudListing(dataset);
    const initial = buildOnboardingPlan(dataset, discovery(listing), EMPTY_ONBOARDING_DECISIONS);

    for (const code of DEMO_NEW_PARTICIPANT_CODES) {
      expect(group(initial, code).match.kind).not.toBe('existing');
    }
    expect(group(initial, DEMO_SHARED_WEARER_CODE).wearerCount).toBe(2);
    expect(initial.others.map((entry) => entry.state)).toEqual(
      expect.arrayContaining(['synced', 'trashed', 'retrieval_failed']),
    );
    expect(initial.participants.some((entry) => entry.match.kind === 'unknown')).toBe(true);

    const decisions = selectAllSafe(initial, EMPTY_ONBOARDING_DECISIONS);
    const ready = buildOnboardingPlan(dataset, discovery(listing), decisions);
    expect(ready.selection.recordings).toBeGreaterThan(0);

    const repository = new InMemoryStudyRepository(dataset);
    await repository.applyChanges(buildOnboardingChanges(dataset, ready));
    const after = await repository.getDataset();
    expect(after && validateDataset(after)).toEqual([]);
    // סנכרון חוזר: אין עוד מה להוסיף מההקלטות שנבחרו.
    const repeated = buildOnboardingPlan(after ?? dataset, discovery(buildDemoCloudListing(after ?? dataset)), decisions);
    expect(repeated.selection.recordings).toBe(0);
  });

  it('simulates discovery with progress and never reports the demo as connected', async () => {
    const dataset = generateDemoDataset({ referenceDate: REFERENCE_DATE });
    const gateway = new MockPupilCloudGateway(new InMemoryStudyRepository(dataset), buildDemoCloudListing);
    const onProgress = vi.fn();
    const result = await gateway.discoverRecordings({ onProgress });
    expect(result.complete).toBe(true);
    expect(result.projectRecordingCount).toBe(result.recordings.length);
    expect(onProgress).toHaveBeenCalledWith({ processed: 0, total: result.recordings.length });
    expect(onProgress).toHaveBeenLastCalledWith({
      processed: result.recordings.length,
      total: result.recordings.length,
    });
    expect((await gateway.getStatus()).connection).toBe('simulated');
    await expect(gateway.synchronize({ participants: [], sessions: [], recordings: [] })).rejects.toMatchObject({
      reason: 'not_enabled',
    });
    await gateway.recordSynchronization();
    expect((await gateway.getStatus()).lastSyncedAt).not.toBeNull();
  });

  it('reports a simulated failure as a failure, not as an empty project', async () => {
    const gateway = new MockPupilCloudGateway(new InMemoryStudyRepository(null), buildDemoCloudListing);
    gateway.failNext('unavailable');
    await expect(gateway.discoverRecordings()).rejects.toBeInstanceOf(PupilCloudError);
    expect(await gateway.discoverRecordings()).toMatchObject({ projectRecordingCount: 0, complete: true });
  });

  it('sends nothing when the integration is not configured', async () => {
    const gateway = new NotConfiguredPupilCloudGateway();
    expect(gateway.features).toEqual({ connectionTest: false, discovery: false, diagnostics: false, acquisition: false, serverSync: false });
    expect((await gateway.getStatus()).connection).toBe('not_configured');
    await expect(gateway.discoverRecordings()).rejects.toMatchObject({ reason: 'not_configured' });
    await expect(gateway.synchronize({ participants: [], sessions: [], recordings: [] })).rejects.toMatchObject({
      reason: 'not_configured',
    });
    expect(toPupilCloudFailure(new Error('x'))).toBe('failed');
  });
});
