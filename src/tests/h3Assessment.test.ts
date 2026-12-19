import { describe, expect, it } from 'vitest';
import type { ChildParticipant, H3Decision, PageTurnCoding, Recording, StudyDataset } from '../models';
import {
  assessChildH3,
  assessH3,
  buildH3ExclusionRows,
  buildH3ExportRows,
  buildH3Exports,
  countH3StatusGroups,
  H3_EXCLUSION_HEADERS,
  H3_EXCLUSIONS_FILENAME,
  H3_EXPORT_FILENAME,
  H3_EXPORT_HEADERS,
  listChildObservations,
  type H3ChildAssessment,
} from '../services/h3Assessment';
import {
  buildH3DecisionChanges,
  createH3DecisionDraft,
  isDraftReasonRequired,
  validateH3DecisionDraft,
} from '../services/h3DecisionEditing';
import { validateDataset } from '../services/datasetValidation';
import {
  caregiver,
  child,
  conditionsFor,
  datasetOf,
  h3Decision,
  observation,
  pageTurnCoding,
  recording,
  session,
} from './fixtures';

/*
 * הכרעה וזכאות להשערה H3 (שלב 10C). כל הנתונים בדויים. לכל ילד/ה מפגש אחד עם
 * שלושת התנאים, וקטע אחד שסווג לתנאי הכתב המומצא, אלא אם צוין אחרת. ההכרעות מאוחרות
 * ממועד הסקירה של התצפיות (`observation()` נסקרה ב-10.12, `h3Decision()` ב-11.12).
 */

const fictionalOf = (sessionId: string) => `${sessionId}:fictional_script`;

interface ChildCase {
  child: ChildParticipant;
  sessions?: number;
  recordings?: Recording[];
  codings?: PageTurnCoding[];
  decisions?: H3Decision[];
}

/** בונה מערך נתונים: לכל ילד/ה מפגש S-<קוד>, התנאים שלו, וקטע R-<קוד> בתנאי הכתב המומצא. */
function build(cases: readonly ChildCase[], extra: Partial<StudyDataset> = {}): StudyDataset {
  const sessions = cases.flatMap(({ child: entry, sessions: count = 1 }) =>
    Array.from({ length: count }, (_, index) =>
      session(`S-${entry.code}${index === 0 ? '' : `-${String(index + 1)}`}`, entry.id, {
        sequence: index + 1,
        experimentDate: `2026-1${String(index + 1)}-01`,
      }),
    ),
  );
  return datasetOf({
    participants: cases.map((entry) => entry.child),
    sessions,
    conditions: sessions.flatMap((entry) => conditionsFor(entry.id, 'A')),
    recordings: cases.flatMap(
      (entry) =>
        entry.recordings ?? [
          recording(`R-${entry.child.code}`, `S-${entry.child.code}`, fictionalOf(`S-${entry.child.code}`), {
            recordedAt: '2026-12-01T09:00:00+02:00',
          }),
        ],
    ),
    pageTurnCodings: cases.flatMap((entry) => entry.codings ?? []),
    h3Decisions: cases.flatMap((entry) => entry.decisions ?? []),
    ...extra,
  });
}

/** ילד/ה עם תצפית אחת בקטע היחיד, ואולי הכרעה שמאשרת אותה. */
function single(
  code: string,
  overrides: Partial<PageTurnCoding> = {},
  decision: Partial<H3Decision> | null = {},
): ChildCase {
  const entry = child(`RL-C-${code}`, { code });
  const coding = observation(`PT-${code}`, fictionalOf(`S-${code}`), { recordingId: `R-${code}`, ...overrides });
  return {
    child: entry,
    codings: [coding],
    decisions: decision === null ? [] : [h3Decision(`H3-${code}`, entry.id, { codingId: coding.id, ...decision })],
  };
}

function assessmentOf(dataset: StudyDataset, code: string): H3ChildAssessment {
  const found = assessH3(dataset).find((assessment) => assessment.child.code === code);
  if (!found) throw new Error(`no assessment for ${code}`);
  return found;
}

describe('H3 eligibility', () => {
  it('derives 1 for a sheet moving from the child’s left to right and 0 for the reverse, only after explicit approval', () => {
    const dataset = build([
      single('001', { direction: 'left_to_right' }),
      single('002', { direction: 'right_to_left' }),
      single('003', { direction: 'left_to_right' }, null),
    ]);
    expect(assessmentOf(dataset, '001').outcome).toMatchObject({
      status: 'eligible',
      firstTurn: 'left_to_right',
      hebrewConsistent: 1,
      conventionVersion: '2',
    });
    expect(assessmentOf(dataset, '002').outcome).toMatchObject({
      status: 'eligible',
      firstTurn: 'right_to_left',
      hebrewConsistent: 0,
    });
    // תצפית תקינה ללא הכרעה ממתינה לאישור, ואינה ערך לניתוח.
    expect(assessmentOf(dataset, '003').outcome).toEqual({
      status: 'excluded',
      reason: 'pending_approval',
      details: [],
    });
  });

  it('turns two valid directions and three non-scorable children into two H3 rows and three exclusions', () => {
    const dataset = build([
      single('001', { direction: 'left_to_right' }),
      single('002', { direction: 'right_to_left' }),
      // אין דפדוף: התצפית אושרה כתצפית הפרוטוקול, והערך חסר.
      single('003', { direction: 'no_turn', assistance: 'unknown', firstTurnTimeMs: null }),
      // הפעולה הראשונה בסיוע: אושרה כתצפית הפרוטוקול, והערך חסר.
      single('004', { direction: 'left_to_right', assistance: 'assisted' }),
      // תחילת ההצגה לא צולמה: מסומן להכרעה, ואין ערך עד להחלטה מנומקת.
      single('005', { direction: 'right_to_left', startCaptured: 'no' }, null),
    ]);
    const assessments = assessH3(dataset);
    expect(buildH3ExportRows(assessments)).toEqual([
      ['001', 'left_to_right', 1],
      ['002', 'right_to_left', 0],
    ]);
    expect(buildH3ExclusionRows(assessments)).toEqual([
      ['003', 'H3', 'no_turn', null],
      ['004', 'H3', 'assisted', null],
      ['005', 'H3', 'needs_adjudication', 'start_not_captured'],
    ]);
    expect(countH3StatusGroups(assessments)).toEqual({
      needs_adjudication: 1,
      pending_approval: 0,
      eligible: 2,
      excluded: 2,
      not_reviewed: 0,
    });
  });

  it('leaves no turn, an assisted turn, an unclear direction and unknown independence missing, even when approved', () => {
    const dataset = build([
      single('001', { direction: 'no_turn', assistance: 'unknown' }),
      single('002', { direction: 'right_to_left', assistance: 'assisted' }),
      single('003', { direction: 'unclear', assistance: 'unknown' }),
      single('004', { direction: 'left_to_right', assistance: 'unknown' }),
    ]);
    expect(assessH3(dataset).map((assessment) => assessment.outcome)).toEqual([
      { status: 'excluded', reason: 'no_turn', details: [] },
      { status: 'excluded', reason: 'assisted', details: [] },
      { status: 'excluded', reason: 'unclear', details: [] },
      { status: 'excluded', reason: 'assistance_unknown', details: [] },
    ]);
    expect(buildH3ExportRows(assessH3(dataset))).toEqual([]);
  });

  it('flags a missed or unknown start and a non-standard presentation, and scores it only after a reasoned approval', () => {
    const dataset = build([
      single('001', { startCaptured: 'no' }, null),
      single('002', { startCaptured: 'unknown' }, null),
      single('003', { presentedOpenAtMiddle: 'no' }, null),
      single('004', { presentedOpenAtMiddle: 'unknown' }, null),
      // אישור בלי נימוק של תצפית מסומנת אינו מספיק.
      single('005', { startCaptured: 'no' }, { reason: null }),
      single('006', { startCaptured: 'no' }, { reason: 'start_verified' }),
    ]);
    expect(assessmentOf(dataset, '001').outcome).toEqual({
      status: 'excluded',
      reason: 'needs_adjudication',
      details: ['start_not_captured'],
    });
    expect(assessmentOf(dataset, '002').outcome).toMatchObject({ details: ['start_not_captured'] });
    expect(assessmentOf(dataset, '003').outcome).toMatchObject({ details: ['non_standard_presentation'] });
    expect(assessmentOf(dataset, '004').outcome).toMatchObject({ details: ['non_standard_presentation'] });
    expect(assessmentOf(dataset, '005').outcome).toMatchObject({
      status: 'excluded',
      reason: 'needs_adjudication',
    });
    expect(assessmentOf(dataset, '006').outcome).toMatchObject({ status: 'eligible', hebrewConsistent: 1 });
  });

  it('orders clips by their start instant, never by identifier, and flags an assisted first action instead of taking the later turn', () => {
    const entry = child('RL-C-010', { code: '010' });
    const fictional = fictionalOf('S-010');
    // המזהים הפוכים לסדר האלפביתי: הקטע המוקדם הוא R-Z.
    const clips = [
      recording('R-A', 'S-010', fictional, { recordedAt: '2026-12-01T09:05:00+02:00' }),
      recording('R-Z', 'S-010', fictional, { recordedAt: '2026-12-01T09:00:00+02:00' }),
    ];
    const codings = [
      observation('PT-A', fictional, { recordingId: 'R-A', direction: 'right_to_left' }),
      observation('PT-Z', fictional, { recordingId: 'R-Z', direction: 'left_to_right', assistance: 'assisted' }),
    ];
    const pending = build([{ child: entry, recordings: clips, codings }]);
    const assessment = assessmentOf(pending, '010');
    expect(assessment.observations.map((entry) => [entry.coding.id, entry.clipPosition, entry.firstTurn])).toEqual([
      ['PT-Z', 1, 'assisted'],
      ['PT-A', 2, 'right_to_left'],
    ]);
    expect(assessment.childFlags).toEqual(['assisted_first_action', 'conflicting_observations']);
    expect(assessment.observations[1]?.flags).toEqual(['later_clip']);
    // שני קטעים אינם שתי תוצאות: אין שורה עד להכרעה, ואז שורה אחת בלבד.
    expect(assessment.outcome).toMatchObject({ status: 'excluded', reason: 'needs_adjudication' });
    expect(buildH3ExportRows(assessH3(pending))).toEqual([]);

    const approveLater = (reason: H3Decision['reason']) =>
      build([
        {
          child: entry,
          recordings: clips,
          codings,
          decisions: [h3Decision('H3-010', entry.id, { codingId: 'PT-A', reason })],
        },
      ]);
    expect(assessmentOf(approveLater(null), '010').outcome).toMatchObject({ reason: 'needs_adjudication' });
    const decided = approveLater('first_independent_after_assisted');
    expect(buildH3ExportRows(assessH3(decided))).toEqual([['010', 'right_to_left', 0]]);
  });

  it('marks the chronology as uncertain when a clip has no start time or an observation names no clip', () => {
    const entry = child('RL-C-011', { code: '011' });
    const fictional = fictionalOf('S-011');
    const dataset = build([
      {
        child: entry,
        recordings: [
          recording('R-1', 'S-011', fictional, { recordedAt: '2026-12-01T09:00:00+02:00' }),
          recording('R-2', 'S-011', fictional, { recordedAt: null }),
        ],
        codings: [observation('PT-1', fictional, { recordingId: 'R-2' })],
      },
    ]);
    const [only] = assessmentOf(dataset, '011').observations;
    expect(only?.clipPosition).toBeNull();
    expect(only?.flags).toEqual(['chronology_uncertain']);

    const noClip = build([
      {
        child: entry,
        recordings: [
          recording('R-1', 'S-011', fictional, { recordedAt: '2026-12-01T09:00:00+02:00' }),
          recording('R-2', 'S-011', fictional, { recordedAt: '2026-12-01T09:10:00+02:00' }),
        ],
        codings: [observation('PT-1', fictional, { recordingId: null })],
      },
    ]);
    expect(assessmentOf(noClip, '011').observations[0]?.flags).toEqual(['chronology_uncertain']);
  });

  it('requires an explicit choice of the protocol session, with a reason, when two sessions were coded', () => {
    const entry = child('RL-C-020', { code: '020' });
    const codings = [
      // התצפית של המפגש השני נרשמה ראשונה: הסדר נקבע לפי מספר המפגש.
      observation('PT-1', fictionalOf('S-020-2'), { direction: 'left_to_right' }),
      observation('PT-2', fictionalOf('S-020'), { direction: 'right_to_left' }),
    ];
    const withDecision = (decision: Partial<H3Decision> | null) =>
      build([
        {
          child: entry,
          sessions: 2,
          recordings: [],
          codings,
          decisions: decision === null ? [] : [h3Decision('H3-020', entry.id, decision)],
        },
      ]);
    const pending = assessmentOf(withDecision(null), '020');
    expect(pending.observations.map((entry) => entry.session.sequence)).toEqual([1, 2]);
    expect(pending.childFlags).toEqual(['multiple_sessions', 'conflicting_observations']);
    expect(pending.outcome).toMatchObject({ reason: 'needs_adjudication' });

    expect(assessmentOf(withDecision({ codingId: 'PT-2', reason: null }), '020').outcome).toMatchObject({
      reason: 'needs_adjudication',
    });
    expect(
      assessmentOf(withDecision({ codingId: 'PT-2', reason: 'protocol_session' }), '020').outcome,
    ).toMatchObject({ status: 'eligible', hebrewConsistent: 0 });
  });

  it('requires adjudication of two reviewers who disagree about one clip, and never votes', () => {
    const entry = child('RL-C-030', { code: '030' });
    const fictional = fictionalOf('S-030');
    const codings = [
      observation('PT-1', fictional, { recordingId: 'R-030', coderId: 'RA-01' }),
      observation('PT-2', fictional, { recordingId: 'R-030', coderId: 'RA-02', direction: 'right_to_left' }),
      observation('PT-3', fictional, { recordingId: 'R-030', coderId: 'RA-03', direction: 'right_to_left' }),
    ];
    const pending = assessmentOf(build([{ child: entry, codings }]), '030');
    expect(pending.childFlags).toEqual(['conflicting_observations']);
    expect(pending.outcome).toMatchObject({ status: 'excluded', reason: 'needs_adjudication' });

    // שני סוקרים שרשמו אותו דבר אינם סותרים זה את זה; עדיין נדרש אישור מפורש.
    const agreeing = assessmentOf(build([{ child: entry, codings: codings.slice(1) }]), '030');
    expect(agreeing.childFlags).toEqual([]);
    expect(agreeing.outcome).toMatchObject({ reason: 'pending_approval' });
  });

  it('treats a decision as outdated when an observation was reviewed after it or its observation was archived', () => {
    const later = single('001', { reviewedAt: '2026-12-12T08:00:00.000Z' });
    const archived = single('002', { archivedOn: '2026-12-12' });
    const dataset = build([later, archived]);
    expect(assessmentOf(dataset, '001').outcome).toEqual({
      status: 'excluded',
      reason: 'decision_outdated',
      details: [],
    });
    expect(assessmentOf(dataset, '002').outcome).toMatchObject({ reason: 'decision_outdated' });
  });

  it('flags several active decisions, keeps an exclusion decision with its reason, and ignores archived decisions', () => {
    const twice = single('001');
    twice.decisions?.push(h3Decision('H3-001-B', twice.child.id, { codingId: 'PT-001' }));
    const excluded = single('002', {}, { outcome: 'excluded', codingId: null, reason: 'protocol_deviation' });
    const archivedDecision = single('003', {}, { archivedOn: '2026-12-12' });
    const dataset = build([twice, excluded, archivedDecision]);
    expect(assessmentOf(dataset, '001')).toMatchObject({
      decision: null,
      childFlags: ['multiple_decisions'],
      outcome: { status: 'excluded', reason: 'needs_adjudication', details: ['multiple_decisions'] },
    });
    expect(assessmentOf(dataset, '002').outcome).toEqual({
      status: 'excluded',
      reason: 'excluded_by_decision',
      details: ['protocol_deviation'],
    });
    expect(assessmentOf(dataset, '003')).toMatchObject({ decision: null, outcome: { reason: 'pending_approval' } });
  });

  it('does not depend on mapping, quality review, the shared-reading conditions or the CDI-III questionnaire', () => {
    const entry = single('001');
    const dataset = build([entry], {
      recordings: [
        recording('R-001', 'S-001', fictionalOf('S-001'), {
          recordedAt: '2026-12-01T09:00:00+02:00',
          qualityReview: 'requires_review',
          mapping: 'failed',
          aoiAnnotation: 'not_started',
          qualityFlags: ['recording_interrupted'],
        }),
      ],
    });
    dataset.conditions = dataset.conditions.map((condition) =>
      condition.type === 'fictional_script' ? condition : { ...condition, participation: 'none' },
    );
    expect(dataset.questionnaires).toEqual([]);
    expect(assessmentOf(dataset, '001').outcome).toMatchObject({ status: 'eligible', hebrewConsistent: 1 });
  });

  it('excludes a withdrawn child, and leaves out archived children and caregivers', () => {
    const withdrawn = single('001');
    withdrawn.child = { ...withdrawn.child, status: 'withdrawn' };
    const archivedChild = single('002');
    archivedChild.child = { ...archivedChild.child, archivedOn: '2026-12-12' };
    const dataset = build([withdrawn, archivedChild]);
    dataset.participants.push(caregiver('RL-P-001'));
    const assessments = assessH3(dataset);
    expect(assessments.map((assessment) => assessment.child.code)).toEqual(['001']);
    expect(assessments[0]?.outcome).toEqual({ status: 'excluded', reason: 'withdrawn', details: [] });
  });

  it('reports a child without any observation as not reviewed', () => {
    const dataset = build([{ child: child('RL-C-001', { code: '001' }) }]);
    expect(assessmentOf(dataset, '001')).toMatchObject({
      observations: [],
      outcome: { status: 'excluded', reason: 'not_reviewed' },
    });
  });

  it('keeps a version 1 coding as recorded, flagged because the start was not documented', () => {
    const entry = child('RL-C-001', { code: '001' });
    const coding = pageTurnCoding('PT-001', fictionalOf('S-001'), { recordingId: 'R-001' });
    const pending = assessmentOf(build([{ child: entry, codings: [coding] }]), '001');
    expect(pending.observations[0]?.flags).toEqual(['start_not_captured']);
    const v1Assisted = pageTurnCoding('PT-002', fictionalOf('S-001'), { direction: 'assisted' });
    expect(listChildObservations(build([{ child: entry, codings: [v1Assisted] }]), entry.id)[0]?.firstTurn).toBe(
      'assisted',
    );
  });

  it('assesses one child the same way as the whole study', () => {
    const entry = single('001');
    const dataset = build([entry, single('002', { direction: 'right_to_left' })]);
    expect(assessChildH3(dataset, entry.child)).toEqual(assessH3(dataset)[0]);
  });
});

describe('H3 export files (demo only)', () => {
  it('writes one row per eligible child with the agreed columns, text identifiers and numeric 0/1, and nothing else', () => {
    const twinA = single('012A', { direction: 'left_to_right', firstTurnTimeMs: 14_250 });
    const leadingZero = single('007', { direction: 'right_to_left', firstTurnTimeMs: 2_400 });
    const noTurn = single('003', { direction: 'no_turn', assistance: 'unknown' });
    const dataset = build([twinA, leadingZero, noTurn, { child: child('RL-C-004', { code: '004' }) }]);
    const { analysis, exclusions } = buildH3Exports(dataset);

    expect(analysis.filename).toBe(H3_EXPORT_FILENAME);
    expect(analysis.filename).toBe('H3_Binomial_Test.csv');
    expect(exclusions.filename).toBe(H3_EXCLUSIONS_FILENAME);
    expect(analysis.mimeType).toMatch(/^text\/csv/);
    expect(analysis.content).toBe(
      '\uFEFFparticipant_id,first_turn,hebrew_consistent\r\n012A,left_to_right,1\r\n007,right_to_left,0\r\n',
    );
    expect(H3_EXPORT_HEADERS).toEqual(['participant_id', 'first_turn', 'hebrew_consistent']);
    expect(exclusions.content).toBe(
      '\uFEFFparticipant_id,hypothesis,reason_code,detail_codes\r\n003,H3,no_turn,\r\n004,H3,not_reviewed,\r\n',
    );
    expect(H3_EXCLUSION_HEADERS).toEqual(['participant_id', 'hypothesis', 'reason_code', 'detail_codes']);

    // אין זמנים, מדיה, מזהי הקלטות, מזהי רשומות או זהות של סוקרים.
    for (const content of [analysis.content, exclusions.content]) {
      for (const forbidden of ['14250', '2400', '14.25', 'R-', 'PT-', 'H3-', 'RA-0', 'RL-C-', '2026-', 'T0', 'convention']) {
        expect(content).not.toContain(forbidden);
      }
    }
  });

  it('uses the same participant identifier in both files and covers every active child exactly once', () => {
    const dataset = build([single('001'), single('002', { startCaptured: 'no' }, null), single('003')]);
    const assessments = assessH3(dataset);
    const ids = [...buildH3ExportRows(assessments), ...buildH3ExclusionRows(assessments)].map((row) => row[0]);
    expect([...ids].sort()).toEqual(['001', '002', '003']);
  });
});

describe('H3 decision editing', () => {
  const entry = child('RL-C-001', { code: '001' });
  const fictional = fictionalOf('S-001');
  const flagged = build([
    {
      child: entry,
      codings: [
        observation('PT-001', fictional, { recordingId: 'R-001', startCaptured: 'no' }),
        observation('PT-002', fictional, { recordingId: 'R-001', coderId: 'RA-02' }),
      ],
    },
  ]);
  const assessment = assessmentOf(flagged, '001');

  it('starts with nothing selected', () => {
    expect(createH3DecisionDraft(null)).toEqual({ outcome: '', codingId: '', reason: '' });
    expect(validateH3DecisionDraft(createH3DecisionDraft(null), assessment, 'RA-01')).toEqual({
      outcome: 'required',
    });
  });

  it('requires an observation of this child for an approval, and a reason when flagged or excluded', () => {
    // לילד/ה תצפיות סותרות (תחילת ההצגה), ולכן גם הנימוק חובה.
    expect(assessment.childFlags).toEqual(['conflicting_observations']);
    expect(validateH3DecisionDraft({ outcome: 'approved', codingId: '', reason: '' }, assessment, 'RA-01')).toEqual({
      codingId: 'required',
      reason: 'reason_required',
    });
    expect(
      validateH3DecisionDraft({ outcome: 'approved', codingId: 'PT-999', reason: 'other' }, assessment, 'RA-01'),
    ).toEqual({ codingId: 'observation_not_available' });
    expect(isDraftReasonRequired({ outcome: 'approved', codingId: 'PT-002', reason: '' }, assessment)).toBe(true);
    expect(
      validateH3DecisionDraft({ outcome: 'approved', codingId: 'PT-002', reason: '' }, assessment, 'RA-01'),
    ).toEqual({ reason: 'reason_required' });
    expect(
      validateH3DecisionDraft({ outcome: 'excluded', codingId: '', reason: '' }, assessment, 'RA-01'),
    ).toEqual({ reason: 'reason_required' });
    expect(
      validateH3DecisionDraft({ outcome: 'excluded', codingId: '', reason: 'video_insufficient' }, assessment, null),
    ).toEqual({ decidedBy: 'reviewer_unknown' });

    const clean = assessmentOf(build([single('009', {}, null)]), '009');
    expect(isDraftReasonRequired({ outcome: 'approved', codingId: 'PT-009', reason: '' }, clean)).toBe(false);
  });

  it('records the signed-in reviewer and the save time, and keeps the identifier and archive state on correction', () => {
    const now = new Date('2026-12-15T10:30:00.000Z');
    const created = buildH3DecisionChanges(
      flagged,
      entry.id,
      { outcome: 'approved', codingId: 'PT-002', reason: 'consensus_review' },
      null,
      { reviewer: 'RA-03', now },
    );
    expect(created.h3Decisions).toEqual([
      {
        id: 'RL-H3-001',
        childId: entry.id,
        outcome: 'approved',
        codingId: 'PT-002',
        reason: 'consensus_review',
        decidedBy: 'RA-03',
        decidedAt: '2026-12-15T10:30:00.000Z',
        archivedOn: null,
      },
    ]);
    const [first] = created.h3Decisions ?? [];
    if (!first) throw new Error('no decision');
    const corrected = buildH3DecisionChanges(
      flagged,
      entry.id,
      // בהחרגה התצפית שנבחרה קודם אינה נשמרת.
      { outcome: 'excluded', codingId: 'PT-002', reason: 'video_insufficient' },
      first,
      { reviewer: 'RA-01', now },
    );
    expect(corrected.h3Decisions).toEqual([
      { ...first, outcome: 'excluded', codingId: null, reason: 'video_insufficient', decidedBy: 'RA-01' },
    ]);
  });
});

describe('dataset validation of H3 decisions', () => {
  it('reports a decision about a caregiver, another child’s observation or an inconsistent outcome, and changes nothing', () => {
    const first = single('001');
    const second = single('002');
    const dataset = build([first, second]);
    dataset.participants.push(caregiver('RL-P-001'));
    dataset.h3Decisions.push(
      h3Decision('H3-X1', 'RL-P-001', { outcome: 'excluded', reason: 'other' }),
      h3Decision('H3-X2', first.child.id, { codingId: 'PT-002' }),
      h3Decision('H3-X3', second.child.id, { codingId: null }),
    );
    const before = structuredClone(dataset);
    const issues = validateDataset(dataset).filter((issue) => issue.entity === 'h3_decision');
    expect(issues.map((issue) => [issue.code, issue.id, issue.detail])).toEqual([
      ['caregiver_referenced_as_child', 'H3-X1', 'childId'],
      ['h3_decision_coding_mismatch', 'H3-X2', 'codingId'],
      ['inconsistent_status', 'H3-X3', 'outcome'],
    ]);
    expect(dataset).toEqual(before);
  });
});
