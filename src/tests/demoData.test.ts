import { describe, expect, it } from 'vitest';
import type { ChildParticipant, Session } from '../models';
import { InMemoryStudyRepository } from '../repositories';
import { collectProtocolDeviations, deriveObservedOrder } from '../services/counterbalancing';
import { createAoiClassifier, validateAoiGeometry } from '../services/aoiGeometry';
import { aoiSetGeometry, aoiSetIntegrity, listAoiSets } from '../services/aoiSets';
import { validateDataset } from '../services/datasetValidation';
import {
  DEMO_DYAD_COUNT,
  DEMO_REVIEWER_CODE,
  DEMO_SCENARIOS,
  generateDemoDataset,
  loadDemoData,
} from '../services/demoData';
import { assessH3, type H3ChildAssessment } from '../services/h3Assessment';
import { CURRENT_PAGE_TURN_CODING_VERSION, summarizePageTurnCoding } from '../services/pageTurnCoding';
import { findSiblings, listChildren } from '../services/participants';
import {
  buildSessionConditionOverview,
  findConditionsMissingRecordings,
} from '../services/sessionConditions';
import { buildDemoReferenceImageFiles } from '../services/demoStimuli';
import { activeSpreadDecisions } from '../services/spreadDecisions';
import { buildConditionTimeline, countVisits } from '../services/spreadTimeline';
import { listEditionSlots } from '../services/stimulusLibrary';
import { DEFAULT_SECOND_STORY_TITLE_EN } from '../services/studyProtocol';
import { sha256HexSync } from '../utils/sha256';
import { isIsoDate } from '../utils/dates';
import { buildExperimentDates } from '../services/experimentDate';
import { AS_OF, at } from './fixtures';

const dataset = generateDemoDataset({ referenceDate: AS_OF });
const children = listChildren(dataset.participants);

function childAt(index: number): ChildParticipant {
  return at(children, index - 1);
}

function sessionsOf(index: number): Session[] {
  const { id } = childAt(index);
  return dataset.sessions.filter((session) => session.childId === id);
}

function conditionsOf(session: Session) {
  return dataset.conditions.filter((condition) => condition.sessionId === session.id);
}

function overviewOf(session: Session) {
  return buildSessionConditionOverview(session, dataset.conditions, dataset.recordings);
}

describe('generateDemoDataset', () => {
  it('is deterministic for the same reference date and seed', () => {
    expect(generateDemoDataset({ referenceDate: AS_OF })).toEqual(dataset);
  });

  it('produces different data for a different seed', () => {
    expect(generateDemoDataset({ referenceDate: AS_OF, seed: 7 })).not.toEqual(dataset);
  });

  it('is marked as synthetic and anchored to the reference date', () => {
    expect(dataset.origin).toBe('synthetic');
    expect(dataset.asOf).toBe(AS_OF);
  });

  it('creates one child and one caregiver record per dyad', () => {
    expect(dataset.participants).toHaveLength(DEMO_DYAD_COUNT * 2);
    expect(children).toHaveLength(DEMO_DYAD_COUNT);
    const dyadIds = new Set(dataset.participants.map((participant) => participant.dyadId));
    expect(dyadIds.size).toBe(DEMO_DYAD_COUNT);
    for (const dyadId of dyadIds) {
      const roles = dataset.participants
        .filter((participant) => participant.dyadId === dyadId)
        .map((participant) => participant.role)
        .sort();
      expect(roles).toEqual(['caregiver', 'child']);
    }
  });

  it('uses unique internal identifiers in the expected format', () => {
    const allIds = [
      ...dataset.participants,
      ...dataset.sessions,
      ...dataset.conditions,
      ...dataset.recordings,
      ...dataset.questionnaires,
      ...dataset.tasks,
      ...dataset.pageTurnCodings,
    ].map((record) => record.id);
    expect(new Set(allIds).size).toBe(allIds.length);
    for (const id of allIds) {
      expect(id).toMatch(/^RL-(?:[CPSXRQT]|PT)-\d{3,4}$/);
    }
  });

  it('contains no identifying fields – only codes and research attributes', () => {
    const childKeys = [
      'archivedOn',
      'code',
      'dyadId',
      'familyId',
      'id',
      'languageExposure',
      'registeredOn',
      'role',
      'sex',
      'status',
    ];
    const caregiverKeys = [
      'archivedOn',
      'dyadId',
      'familyId',
      'id',
      'registeredOn',
      'role',
      'status',
    ];
    for (const participant of dataset.participants) {
      expect(Object.keys(participant).sort()).toEqual(
        participant.role === 'child' ? childKeys : caregiverKeys,
      );
    }
  });

  it('passes dataset validation without any issue', () => {
    expect(validateDataset(dataset)).toEqual([]);
  });

  it('stays valid for other seeds and sizes', () => {
    for (const seed of [1, 2, 3, 99]) {
      expect(validateDataset(generateDemoDataset({ referenceDate: AS_OF, seed }))).toEqual([]);
    }
    for (const dyadCount of [0, 1, 6, 12, 75]) {
      const sized = generateDemoDataset({ referenceDate: AS_OF, dyadCount });
      expect(listChildren(sized.participants)).toHaveLength(dyadCount);
      expect(validateDataset(sized)).toEqual([]);
    }
  });

  it('records three expected conditions for every session, whatever its status', () => {
    expect(dataset.conditions).toHaveLength(dataset.sessions.length * 3);
    for (const session of dataset.sessions) {
      expect(
        conditionsOf(session)
          .map((condition) => condition.type)
          .sort(),
      ).toEqual(['english', 'fictional_script', 'hebrew']);
    }
  });

  it('assigns the four counterbalancing orders evenly', () => {
    const firstSessions = children.map((child) =>
      dataset.sessions.find((session) => session.childId === child.id),
    );
    const counts = new Map<string, number>();
    for (const session of firstSessions) {
      if (session?.assignedOrder) {
        counts.set(session.assignedOrder, (counts.get(session.assignedOrder) ?? 0) + 1);
      }
    }
    expect([...counts.keys()].sort()).toEqual(['A', 'B', 'C', 'D']);
    const values = [...counts.values()];
    expect(Math.max(...values) - Math.min(...values)).toBeLessThanOrEqual(3);
  });

  it('records age at the session in months with decimal precision', () => {
    const ages = dataset.sessions
      .map((session) => session.ageMonths)
      .filter((age): age is number => age !== null);
    expect(ages.length).toBeGreaterThan(0);
    expect(ages.some((age) => !Number.isInteger(age))).toBe(true);
    for (const age of ages) {
      expect(age).toBeGreaterThanOrEqual(30);
      expect(age).toBeLessThan(40);
      expect(Math.round(age * 10) / 10).toBe(age);
    }
  });

  it('keeps dates chronologically consistent', () => {
    // כל ניסוי בהדגמה כבר התקיים: אין מפגשים מתוכננים, ותאריך הניסוי אינו אחרי יום הייחוס.
    for (const session of dataset.sessions) {
      const date = session.experimentDate ?? '';
      expect(session.status).toBe('completed');
      expect(isIsoDate(date)).toBe(true);
      expect(date <= AS_OF).toBe(true);
    }
    // הרישום מתנהל במערכת אחרת: להדגמה אין תאריכי רישום.
    for (const participant of dataset.participants) {
      expect(participant.registeredOn).toBeNull();
    }
    for (const questionnaire of dataset.questionnaires) {
      expect(questionnaire.completedOn === null).toBe(questionnaire.status !== 'completed');
      expect((questionnaire.completedOn ?? '') <= AS_OF).toBe(true);
    }
  });

  it('only records recordings for sessions that took place', () => {
    const sessionsById = new Map(dataset.sessions.map((session) => [session.id, session]));
    for (const recording of dataset.recordings) {
      expect(sessionsById.get(recording.sessionId)?.status).toBe('completed');
    }
  });

  it('maps only available recordings that passed quality review', () => {
    for (const recording of dataset.recordings) {
      const reviewable = recording.availability === 'available';
      if (!reviewable || recording.qualityReview !== 'approved') {
        expect(['not_started', 'not_applicable']).toContain(recording.mapping);
        expect(['not_started', 'not_applicable']).toContain(recording.aoiAnnotation);
      }
    }
  });

  it('keeps the English display name of the second storybook configurable', () => {
    expect(at(dataset.stories, 1).titleEn).toBe(DEFAULT_SECOND_STORY_TITLE_EN);
    const custom = generateDemoDataset({ referenceDate: AS_OF, secondStoryTitleEn: 'Other' });
    expect(at(custom.stories, 1).titleEn).toBe('Other');
    expect(custom.conditions).toEqual(dataset.conditions);
  });
});

describe('synthetic edge cases', () => {
  it('includes twins who share a family identifier and a code number with letter suffixes', () => {
    const twinA = childAt(DEMO_SCENARIOS.twinA);
    const twinB = childAt(DEMO_SCENARIOS.twinB);

    expect(twinA.familyId).not.toBeNull();
    expect(twinB.familyId).toBe(twinA.familyId);
    expect([twinA.code, twinB.code]).toEqual(['007A', '007B']);
    expect(findSiblings(children, twinA)).toEqual([twinB]);
    expect(twinA.id).not.toBe(twinB.id);
    expect(twinA.dyadId).not.toBe(twinB.dyadId);

    const [sessionA] = sessionsOf(DEMO_SCENARIOS.twinA);
    const [sessionB] = sessionsOf(DEMO_SCENARIOS.twinB);
    expect(sessionA?.experimentDate).toBe(sessionB?.experimentDate);
    expect(sessionA?.ageMonths).toBe(sessionB?.ageMonths);
    expect(sessionA?.id).not.toBe(sessionB?.id);
  });

  it('preserves leading zeros in participant codes and keeps them unique', () => {
    expect(childAt(1).code).toBe('001');
    // התאומים חולקים מספר, ולכן הקוד של הילד/ה שאחריהם ממשיך ברצף.
    expect(childAt(DEMO_SCENARIOS.twinB + 1).code).toBe('008');
    const codes = children.map((participant) => participant.code);
    expect(new Set(codes).size).toBe(codes.length);
    expect(codes.every((code) => typeof code === 'string' && /^\d{3}[A-Z]?$/.test(code))).toBe(
      true,
    );
    expect(children.filter((participant) => participant.familyId !== null)).toHaveLength(2);
  });

  it('includes a child who refused the glasses, in their one experiment', () => {
    const sessions = sessionsOf(DEMO_SCENARIOS.refusedGlasses);
    expect(sessions).toHaveLength(1);
    const [only] = sessions;
    expect(only).toMatchObject({
      sequence: 1,
      status: 'completed',
      participation: 'none',
      completionReason: 'not_started',
      interruptionReasons: ['refused_glasses'],
    });
    if (!only) throw new Error('expected one session');

    expect(conditionsOf(only).map((condition) => condition.participation)).toEqual([
      'none',
      'none',
      'none',
    ]);
    expect(dataset.recordings.filter((recording) => recording.sessionId === only.id)).toEqual([]);
    expect(overviewOf(only).slots).toHaveLength(3);
  });

  it('includes a session with partial participation and a structured interruption reason', () => {
    const [session] = sessionsOf(DEMO_SCENARIOS.partialParticipation);
    expect(session).toMatchObject({
      status: 'completed',
      participation: 'partial',
      completionReason: 'ended_early',
      interruptionReasons: ['child_fatigue'],
    });
    if (!session) throw new Error('expected a session');

    const interrupted = conditionsOf(session).find(
      (condition) => condition.participation === 'partial',
    );
    expect(interrupted).toMatchObject({
      presentationOrder: 3,
      spreadsPresented: 5,
      interruptionReason: 'child_fatigue',
    });
    expect(deriveObservedOrder(conditionsOf(session))).toBe(session.assignedOrder);
  });

  it('includes a condition with several recordings after an interrupted recording', () => {
    const [session] = sessionsOf(DEMO_SCENARIOS.restartedRecording);
    if (!session) throw new Error('expected a session');
    const restarted = overviewOf(session).slots.filter((slot) => slot.recordings.length > 1);

    expect(restarted).toHaveLength(1);
    const [first, second] = at(restarted, 0).recordings;
    expect(first?.qualityFlags).toContain('recording_interrupted');
    expect(second?.qualityFlags).toEqual([]);
    expect(first?.conditionId).toBe(second?.conditionId);
    expect(first?.id).not.toBe(second?.id);
  });

  it('includes presented conditions without a usable recording', () => {
    const missingFor = (index: number) => {
      const [session] = sessionsOf(index);
      if (!session) throw new Error('expected a session');
      return findConditionsMissingRecordings(overviewOf(session));
    };

    // אין רשומת הקלטה כלל.
    const noRecord = missingFor(DEMO_SCENARIOS.conditionWithoutRecording);
    expect(noRecord).toHaveLength(1);
    expect(at(noRecord, 0).recordings).toEqual([]);
    expect(at(noRecord, 0).condition?.participation).toBe('full');

    // יש רשומה, אך הקובץ חסר: המשך והמזהה בענן אינם ידועים (null ולא אפס).
    const fileMissing = at(missingFor(DEMO_SCENARIOS.recordingFileMissing), 0);
    expect(at(fileMissing.recordings, 0)).toMatchObject({
      availability: 'missing',
      durationSeconds: null,
      pupilCloudId: null,
      qualityReview: 'not_reviewed',
    });

    expect(missingFor(DEMO_SCENARIOS.recordingPendingTransfer)).toHaveLength(3);
    expect(
      at(missingFor(DEMO_SCENARIOS.corruptedRecordingAndFailedMapping), 0).recordings.map(
        (recording) => recording.availability,
      ),
    ).toEqual(['corrupted']);
  });

  it('includes an approved recording whose mapping failed', () => {
    const [session] = sessionsOf(DEMO_SCENARIOS.corruptedRecordingAndFailedMapping);
    const failed = dataset.recordings.filter(
      (recording) => recording.sessionId === session?.id && recording.mapping === 'failed',
    );
    expect(failed).toHaveLength(1);
    expect(at(failed, 0).qualityReview).toBe('approved');
  });

  it('includes children without a questionnaire record and questionnaires in every status', () => {
    const withQuestionnaire = new Set(dataset.questionnaires.map((q) => q.childId));
    expect(withQuestionnaire.has(childAt(DEMO_SCENARIOS.noQuestionnaireRecord).id)).toBe(false);
    expect(dataset.questionnaires).toHaveLength(DEMO_DYAD_COUNT - 1);
    expect(new Set(dataset.questionnaires.map((q) => q.status))).toEqual(
      new Set(['not_sent', 'sent', 'completed']),
    );
  });

  it('distinguishes a questionnaire score of zero from a score that was not entered', () => {
    const questionnaireOf = (index: number) =>
      dataset.questionnaires.find((q) => q.childId === childAt(index).id);

    const zero = questionnaireOf(DEMO_SCENARIOS.questionnaireZeroScore);
    expect(zero?.status).toBe('completed');
    expect(zero?.grammaticalComplexityScore).toBe(0);
    expect(zero?.vocabularyScore).not.toBeNull();

    const notEntered = questionnaireOf(DEMO_SCENARIOS.questionnaireScoresNotEntered);
    expect(notEntered?.status).toBe('completed');
    expect(notEntered).toMatchObject({
      vocabularyScore: null,
      grammaticalComplexityScore: null,
      languageUseScore: null,
    });

    for (const questionnaire of dataset.questionnaires) {
      if (questionnaire.status !== 'completed') {
        expect(questionnaire.vocabularyScore).toBeNull();
        expect(questionnaire.grammaticalComplexityScore).toBeNull();
        expect(questionnaire.languageUseScore).toBeNull();
      }
    }
  });

  it('includes a child with unknown sex and unreported exposure percentages', () => {
    const participant = childAt(DEMO_SCENARIOS.unknownSexAndExposure);
    expect(participant.sex).toBe('unknown');
    expect(participant.languageExposure).toEqual([
      { language: 'he', percent: null },
      { language: 'ru', percent: null },
    ]);
  });

  it('includes a completed session whose details were not documented', () => {
    const [session] = sessionsOf(DEMO_SCENARIOS.undocumentedSession);
    expect(session).toMatchObject({
      status: 'completed',
      participation: 'unknown',
      ageMonths: null,
      researcherId: null,
      protocolVersion: null,
      completionReason: null,
    });
    if (!session) throw new Error('expected a session');
    expect(deriveObservedOrder(conditionsOf(session))).toBeNull();
  });

  it('includes a child with no experiment yet and a child who withdrew before one', () => {
    // הזימון מתנהל במערכת אחרת: אין בהדגמה מפגשים מתוכננים, מבוטלים או שלא הגיעו אליהם.
    expect(sessionsOf(DEMO_SCENARIOS.noExperimentYet)).toEqual([]);
    expect(childAt(DEMO_SCENARIOS.noExperimentYet).status).not.toBe('withdrawn');
    expect(sessionsOf(DEMO_SCENARIOS.withdrawnBeforeExperiment)).toEqual([]);
    expect(childAt(DEMO_SCENARIOS.withdrawnBeforeExperiment).status).toBe('withdrawn');
    expect(dataset.sessions.some((session) => session.status !== 'completed')).toBe(false);
  });

  it('includes exactly the two scripted protocol deviations, left as observed', () => {
    const deviations = collectProtocolDeviations(dataset);
    const sessionIdOf = (index: number) => at(sessionsOf(index), 0).id;

    expect(deviations).toEqual([
      {
        code: 'order_differs_from_assignment',
        sessionId: sessionIdOf(DEMO_SCENARIOS.orderDiffersFromAssignment),
        conditionType: null,
      },
      {
        code: 'fictional_script_not_first',
        sessionId: sessionIdOf(DEMO_SCENARIOS.fictionalScriptNotFirst),
        conditionType: 'fictional_script',
      },
    ]);

    const [deviating] = sessionsOf(DEMO_SCENARIOS.orderDiffersFromAssignment);
    if (!deviating) throw new Error('expected a session');
    const observed = deriveObservedOrder(conditionsOf(deviating));
    expect(observed).not.toBeNull();
    expect(observed).not.toBe(deviating.assignedOrder);
  });

  it('gives every child at most one experiment, dated by its recordings', () => {
    const sessionCounts = children.map(
      (participant) =>
        dataset.sessions.filter((session) => session.childId === participant.id).length,
    );
    expect(sessionCounts.every((count) => count <= 1)).toBe(true);
    expect(sessionCounts.filter((count) => count === 0).length).toBeGreaterThan(0);
    for (const session of dataset.sessions) expect(session.sequence).toBe(1);

    // תאריך הניסוי הוא תאריך ההקלטה: בהדגמה התאריך השמור זהה לתאריך ההקלטות בשעון ישראל.
    const dates = buildExperimentDates(dataset);
    for (const session of dataset.sessions) {
      const derived = dates.get(session.id);
      expect(derived?.storedDiffers).toBe(false);
      expect(derived?.recordingDates.length ?? 0).toBeLessThanOrEqual(1);
    }
  });
});

describe('loadDemoData', () => {
  it('replaces the repository contents with a synthetic dataset', async () => {
    const repository = new InMemoryStudyRepository();
    await loadDemoData(repository, { referenceDate: AS_OF });
    await expect(repository.getDataset()).resolves.toEqual(dataset);
  });
});

describe('synthetic page-turn codings (H3)', () => {
  function fictionalConditionOf(index: number) {
    const [session] = sessionsOf(index);
    if (!session) throw new Error(`no session for child ${String(index)}`);
    const condition = conditionsOf(session).find((candidate) => candidate.type === 'fictional_script');
    if (!condition) throw new Error(`no fictional-script condition for child ${String(index)}`);
    return condition;
  }

  it('codes only fictional-script conditions of completed sessions at least three days old', () => {
    expect(dataset.pageTurnCodings.length).toBeGreaterThan(5);
    for (const coding of dataset.pageTurnCodings) {
      const condition = dataset.conditions.find((candidate) => candidate.id === coding.conditionId);
      const session = dataset.sessions.find((candidate) => candidate.id === condition?.sessionId);
      expect(condition?.type).toBe('fictional_script');
      expect(session?.status).toBe('completed');
      expect(session?.experimentDate !== null && session?.experimentDate !== undefined).toBe(true);
      expect(coding.codedOn >= (session?.experimentDate ?? '')).toBe(true);
      expect(coding.codedOn <= AS_OF).toBe(true);
      expect(coding.codingVersion).toBe(CURRENT_PAGE_TURN_CODING_VERSION);
      // תצפית בגרסה 2: כיוון פיזי בלבד, סיוע ותחילת הצגה מתועדים, ומועד סקירה.
      expect(coding.direction).not.toBe('assisted');
      expect(coding.assistance).not.toBeNull();
      expect(coding.startCaptured).not.toBeNull();
      expect(coding.reviewedAt?.startsWith(coding.codedOn)).toBe(true);
    }
  });

  it('leaves some eligible conditions uncoded, so "not reviewed" appears in the demo', () => {
    const coded = new Set(dataset.pageTurnCodings.map((coding) => coding.conditionId));
    const uncoded = dataset.conditions.filter(
      (condition) =>
        condition.type === 'fictional_script' &&
        condition.participation === 'full' &&
        !coded.has(condition.id),
    );
    expect(uncoded.length).toBeGreaterThan(0);
  });

  it('measures every event time from a recording of the coded condition', () => {
    for (const coding of dataset.pageTurnCodings) {
      if (coding.firstTurnTimeMs === null) continue;
      const recording = dataset.recordings.find((candidate) => candidate.id === coding.recordingId);
      expect(recording?.conditionId).toBe(coding.conditionId);
      expect(coding.direction).not.toBe('no_turn');
      expect(coding.firstTurnTimeMs).toBeLessThan((recording?.durationSeconds ?? 0) * 1000);
    }
  });

  it('includes a condition coded by two researchers, which stays undecided', () => {
    const state = summarizePageTurnCoding(
      dataset.pageTurnCodings,
      fictionalConditionOf(DEMO_SCENARIOS.pageTurnTwoCoders).id,
    );
    expect(state.status).toBe('multiple');
    expect(state.status === 'multiple' && state.codings.map((coding) => coding.coderId)).toEqual([
      'RA-01',
      'RA-02',
    ]);
  });

  it('includes a condition without any page turn, with no event time', () => {
    const state = summarizePageTurnCoding(
      dataset.pageTurnCodings,
      fictionalConditionOf(DEMO_SCENARIOS.pageTurnNoTurn).id,
    );
    expect(state).toMatchObject({
      status: 'coded',
      coding: { direction: 'no_turn', firstTurnTimeMs: null },
      derived: { value: null, conventionVersion: CURRENT_PAGE_TURN_CODING_VERSION },
    });
  });
});

describe('synthetic H3 adjudication (Phase 10C)', () => {
  const assessments = assessH3(dataset);
  function assessmentOf(index: number): H3ChildAssessment {
    const { id } = childAt(index);
    const assessment = assessments.find((candidate) => candidate.child.id === id);
    if (!assessment) throw new Error(`no assessment for child ${String(index)}`);
    return assessment;
  }

  it('shows every status group, with eligible children of both directions', () => {
    const reasons = new Set(
      assessments.flatMap((assessment) =>
        assessment.outcome.status === 'excluded' ? [assessment.outcome.reason] : [],
      ),
    );
    for (const reason of ['not_reviewed', 'pending_approval', 'needs_adjudication', 'no_turn'] as const) {
      expect(reasons.has(reason)).toBe(true);
    }
    const values = new Set(
      assessments.flatMap((assessment) =>
        assessment.outcome.status === 'eligible' ? [assessment.outcome.hebrewConsistent] : [],
      ),
    );
    expect(values).toEqual(new Set([0, 1]));
  });

  it('decides only single observations without flags, and never a scripted case that needs review', () => {
    expect(dataset.h3Decisions.length).toBeGreaterThan(3);
    for (const decision of dataset.h3Decisions) {
      const assessment = assessments.find((candidate) => candidate.child.id === decision.childId);
      expect(assessment?.observations).toHaveLength(1);
      expect(assessment?.childFlags).toEqual([]);
      expect(assessment?.observations[0]?.flags).toEqual([]);
      expect(decision).toMatchObject({ outcome: 'approved', reason: null, archivedOn: null });
      expect(decision.codingId).toBe(assessment?.observations[0]?.coding.id);
    }
    // ההחלטה אינה מתבססת על דבר שנסקר אחריה.
    expect(assessments.some((assessment) =>
      assessment.outcome.status === 'excluded' && assessment.outcome.reason === 'decision_outdated',
    )).toBe(false);
  });

  it('approves the no-turn observation as the protocol observation, which stays missing', () => {
    expect(assessmentOf(DEMO_SCENARIOS.pageTurnNoTurn).outcome).toEqual({
      status: 'excluded',
      reason: 'no_turn',
      details: [],
    });
  });

  it('flags the two coders, the missed start, the presentation and the assisted first action', () => {
    expect(assessmentOf(DEMO_SCENARIOS.pageTurnTwoCoders)).toMatchObject({
      childFlags: ['conflicting_observations'],
      decision: null,
      outcome: { status: 'excluded', reason: 'needs_adjudication' },
    });
    const missedStart = assessmentOf(DEMO_SCENARIOS.h3StartNotCaptured);
    expect(missedStart.observations[0]?.flags).toEqual(['start_not_captured']);
    expect(missedStart.outcome).toMatchObject({ status: 'excluded', reason: 'needs_adjudication' });

    const notOpenAtMiddle = assessmentOf(DEMO_SCENARIOS.h3NotOpenAtMiddle);
    expect(notOpenAtMiddle.observations).toHaveLength(1);
    expect(notOpenAtMiddle.observations[0]?.flags).toContain('non_standard_presentation');
    expect(notOpenAtMiddle.childFlags).not.toContain('multiple_sessions');
    expect(notOpenAtMiddle.outcome).toMatchObject({ status: 'excluded', reason: 'needs_adjudication' });

    const assisted = assessmentOf(DEMO_SCENARIOS.h3AssistedFirstTwoClips);
    expect(assisted.observations.map((entry) => [entry.firstTurn, entry.clipPosition])).toEqual([
      ['assisted', 1],
      ['right_to_left', 2],
    ]);
    expect(assisted.childFlags).toContain('assisted_first_action');
    expect(assisted.observations[1]?.flags).toEqual(['start_not_captured', 'later_clip']);
    expect(assisted.outcome).toMatchObject({ status: 'excluded', reason: 'needs_adjudication' });
  });

  it('records the demo reviewer as a researcher code, never a name', () => {
    expect(DEMO_REVIEWER_CODE).toMatch(/^RA-\d{2}$/);
    for (const decision of dataset.h3Decisions) expect(decision.decidedBy).toMatch(/^RA-\d{2}$/);
  });
});

describe('synthetic post-session coding queue (Phase 10B.1)', () => {
  const recordingsOf = (sessionId: string) =>
    dataset.recordings.filter((recording) => recording.sessionId === sessionId);

  it('leaves the clips of the one experiment pending, without a condition, flag included', () => {
    const sessions = sessionsOf(DEMO_SCENARIOS.postSessionCodingQueue);
    expect(sessions).toHaveLength(1);
    const [only] = sessions;
    if (!only) throw new Error('expected one session');
    const clips = recordingsOf(only.id);
    expect(clips).toHaveLength(7);
    const pending = clips.filter((clip) => clip.classificationStatus === 'pending');
    expect(pending).toHaveLength(5);
    expect(pending.every((clip) => clip.conditionId === null)).toBe(true);
    // קטע שנקטע נשאר ממתין כמו האחרים: הדגל אינו הוצאה מהמחקר.
    expect(pending.filter((clip) => clip.qualityFlags.includes('recording_interrupted'))).toHaveLength(1);
    expect(clips.every((clip) => clip.recordedAt !== null)).toBe(true);
  });

  it('keeps a test clip and an undeterminable clip of the same experiment without a condition', () => {
    const [only] = sessionsOf(DEMO_SCENARIOS.postSessionCodingQueue);
    if (!only) throw new Error('expected one session');
    const statuses = recordingsOf(only.id).map((clip) => [clip.classificationStatus, clip.conditionId === null]);
    expect(statuses).toContainEqual(['test_clip', true]);
    expect(statuses).toContainEqual(['cannot_determine', true]);
  });

  it('verifies the other available clips with the book and language documented for their condition', () => {
    const conditions = new Map(dataset.conditions.map((condition) => [condition.id, condition]));
    for (const clip of dataset.recordings.filter((entry) => entry.classificationStatus === 'verified')) {
      const condition = clip.conditionId === null ? undefined : conditions.get(clip.conditionId);
      expect(condition?.printedLanguage).toBe(clip.observedPrintedLanguage);
      expect(condition?.storyId).toBe(clip.observedStoryId);
    }
  });
});

describe('synthetic stimulus library and spread timeline (Phase 12)', () => {
  /** התנאי של ילד/ה (המפגש הראשון) שיש לו מקטעים בציר הכפולות. */
  function markedConditionsOf(index: number) {
    const sessionIds = new Set(sessionsOf(index).map((session) => session.id));
    const marked = new Set(
      dataset.spreadSegments.flatMap((segment) => {
        const clip = dataset.recordings.find((entry) => entry.id === segment.recordingId);
        return clip?.conditionId != null && sessionIds.has(clip.sessionId) ? [clip.conditionId] : [];
      }),
    );
    return dataset.conditions.filter((condition) => marked.has(condition.id));
  }

  it('builds editions with different layouts per language, without assuming printed page numbers', () => {
    expect(dataset.stimulusEditions.every((edition) => edition.editionCode.startsWith('DEMO-'))).toBe(true);
    const hebrew = dataset.stimulusEditions.find(
      (edition) => edition.storyId === 'no_matter_what' && edition.printedLanguage === 'hebrew',
    );
    const english = dataset.stimulusEditions.find(
      (edition) => edition.storyId === 'no_matter_what' && edition.printedLanguage === 'english',
    );
    if (!hebrew || !english) throw new Error('expected both editions of the first book');
    const kinds = (editionId: string) => listEditionSlots(dataset, editionId).map((slot) => slot.kind);
    expect(kinds(hebrew.id).slice(0, 3)).toEqual(['cover', 'title', 'spread']);
    expect(kinds(english.id).slice(0, 2)).toEqual(['cover', 'spread']);
    expect(dataset.stimulusEditions.filter((edition) => edition.storyId === null).map((edition) => edition.printedLanguage)).toEqual([
      'fictional_script',
    ]);
  });

  it('provides synthetic images whose content hash equals the saved revision, only on request', () => {
    const files = buildDemoReferenceImageFiles(dataset.stimulusEditions, dataset.referenceImages);
    expect(files).toHaveLength(dataset.referenceImages.length);
    const saved = new Set(dataset.referenceImages.map((image) => image.sha256));
    for (const file of files) {
      expect(sha256HexSync(file.bytes)).toBe(file.sha256);
      expect(saved.has(file.sha256)).toBe(true);
    }
  });

  it('continues the visits of an interrupted reading across its two clips, in time order', () => {
    const [condition] = markedConditionsOf(DEMO_SCENARIOS.spreadInterruptedClips);
    if (!condition) throw new Error('expected a marked condition');
    const timeline = buildConditionTimeline(dataset, condition.id);
    expect(timeline.clips.filter((clip) => clip.segments.length > 0)).toHaveLength(2);
    const [first, second] = timeline.clips;
    const lastOfFirst = first?.segments.at(-1);
    const firstOfSecond = second?.segments[0];
    expect(lastOfFirst?.image?.sequence).toBe(firstOfSecond?.image?.sequence);
    expect([lastOfFirst?.visit, firstOfSecond?.visit]).toEqual([1, 2]);
    expect(timeline.flags).not.toContain('skipped_spread');
  });

  it('includes a return to an earlier spread and a segment on a superseded revision', () => {
    const timelines = markedConditionsOf(DEMO_SCENARIOS.spreadRevisit).map((condition) =>
      buildConditionTimeline(dataset, condition.id),
    );
    expect(timelines.some((timeline) => [...countVisits(timeline).values()].some((count) => count >= 2))).toBe(true);
    const superseded = timelines.flatMap((timeline) =>
      timeline.clips.flatMap((clip) => clip.segments.filter((entry) => entry.flags.includes('superseded_revision'))),
    );
    expect(superseded.length).toBeGreaterThan(0);
    expect(DEMO_SCENARIOS.spreadSupersededRevision).toBe(DEMO_SCENARIOS.spreadRevisit);
  });

  it('includes a skipped spread, reported and never filled in', () => {
    const timelines = markedConditionsOf(DEMO_SCENARIOS.spreadSkipped).map((condition) =>
      buildConditionTimeline(dataset, condition.id),
    );
    expect(timelines.some((timeline) => timeline.flags.includes('skipped_spread'))).toBe(true);
  });

  it('marks segments in video milliseconds within each recording, by researcher codes only', () => {
    const durations = new Map(dataset.recordings.map((clip) => [clip.id, clip.durationSeconds]));
    for (const segment of dataset.spreadSegments) {
      expect(segment.timebase).toBe('scene_video_ms');
      expect(segment.startMs).toBeGreaterThanOrEqual(0);
      expect(segment.endMs).toBeGreaterThan(segment.startMs);
      const duration = durations.get(segment.recordingId);
      expect(duration == null || segment.endMs <= duration * 1000).toBe(true);
      expect(segment.reviewerId).toMatch(/^RA-\d{2}$/);
    }
  });
});

describe('synthetic AOI definitions (Phase 16)', () => {
  const hebrew = dataset.stimulusEditions.find((edition) => edition.printedLanguage === 'hebrew');
  const imageAt = (sequence: number) => {
    const image = dataset.referenceImages.find(
      (entry) => entry.editionId === hebrew?.id && entry.sequence === sequence && entry.revision === 1,
    );
    if (!image) throw new Error(`expected an image at position ${String(sequence)}`);
    return image;
  };

  it('binds every set to its image by hash and dimensions, with a matching geometry hash', () => {
    expect(dataset.aoiSets.length).toBeGreaterThan(0);
    for (const set of dataset.aoiSets) {
      const image = dataset.referenceImages.find((entry) => entry.id === set.referenceImageId) ?? null;
      expect(aoiSetIntegrity(set, image)).toEqual([]);
      expect(set.createdBy).toMatch(/^RA-\d{2}$/);
    }
  });

  it('keeps an approved version next to a draft based on it, without changing the approved geometry', () => {
    const sets = listAoiSets(dataset, imageAt(DEMO_SCENARIOS.aoiApprovedWithDraft).id);
    expect(sets.map((set) => [set.versionNumber, set.status])).toEqual([
      [1, 'approved'],
      [2, 'draft'],
    ]);
    const [approved, draft] = sets;
    if (!approved) throw new Error('expected an approved set');
    expect(draft?.basedOnSetId).toBe(approved.id);
    expect(validateAoiGeometry(aoiSetGeometry(approved)).approvable).toBe(true);
    expect(approved.reviewedBy).not.toBe(approved.approvedBy);
    // טקסט משולב באיור: חפיפה שהוכרעה במפורש לטובת `other_print`.
    expect(approved.resolutions).toEqual([{ regionA: 'R2', regionB: 'R3', winner: 'R3' }]);
  });

  it('includes a draft with an unresolved overlap that cannot be approved', () => {
    const [set] = listAoiSets(dataset, imageAt(DEMO_SCENARIOS.aoiUnresolvedOverlap).id);
    if (!set) throw new Error('expected a draft');
    expect(set.status).toBe('draft');
    const report = validateAoiGeometry(aoiSetGeometry(set));
    expect(report.savable).toBe(true);
    expect(report.approvable).toBe(false);
    expect(report.issues.map((issue) => issue.code)).toContain('overlap_unresolved');
  });

  it('includes a reviewed version waiting for approval', () => {
    const [set] = listAoiSets(dataset, imageAt(DEMO_SCENARIOS.aoiReviewed).id);
    expect(set?.status).toBe('reviewed');
    expect(set?.reviewedBy).toMatch(/^RA-\d{2}$/);
    expect(set?.approvedBy).toBeNull();
  });

  it('never draws the derived gaze states and leaves undrawn pixels unclassified', () => {
    for (const set of dataset.aoiSets) {
      for (const region of set.regions) {
        expect(['print', 'illustration', 'other_print', 'other_page', 'ignore']).toContain(region.category);
      }
    }
    const [approved] = listAoiSets(dataset, imageAt(DEMO_SCENARIOS.aoiApprovedWithDraft).id);
    if (!approved) throw new Error('expected an approved set');
    const classifier = createAoiClassifier(aoiSetGeometry(approved));
    // פינה ימנית תחתונה, מחוץ לכל אזור: אינה איור.
    expect(classifier.classify({ n: 95n, d: 1n }, { n: 51n, d: 1n })).toEqual({ kind: 'none' });
  });
});

describe('demo structures and visit decisions (Phase 21B)', () => {
  it('defines the research structure of one edition, with an endpaper stored as a spread', () => {
    const [structure] = dataset.editionStructures ?? [];
    expect(dataset.editionStructures).toHaveLength(1);
    expect(structure?.editionId).toBe(dataset.stimulusEditions[DEMO_SCENARIOS.structuredEdition]?.id);
    expect(structure?.entries.filter((entry) => entry.role === 'opening_endpapers')).toHaveLength(1);
    expect(structure?.entries.flatMap((entry) => entry.researchNumber ?? [])).toEqual(Array.from({ length: 11 }, (_, index) => index + 1));
  });

  it('excludes one visit of a spread that was visited twice, and nothing else', () => {
    const decisions = dataset.integrityDecisions ?? [];
    expect(decisions.map((entry) => [entry.findingType, entry.resolution])).toEqual([['visit_coverage', 'visit_excluded']]);
    const recording = dataset.recordings.find((entry) => entry.id === decisions[0]?.recordingId);
    const session = dataset.sessions.find((entry) => entry.id === recording?.sessionId);
    expect(session?.childId).toBe(childAt(DEMO_SCENARIOS.excludedVisit).id);
  });
});

describe('demo spread decisions (Phase 21A)', () => {
  const decisions = dataset.spreadDecisions ?? [];
  const childOf = (conditionId: string) => {
    const condition = dataset.conditions.find((entry) => entry.id === conditionId);
    return dataset.sessions.find((entry) => entry.id === condition?.sessionId)?.childId;
  };

  it('documents a spread that was skipped between two marked spreads', () => {
    const own = decisions.filter((entry) => childOf(entry.conditionId) === childAt(DEMO_SCENARIOS.spreadDecisionSkipped).id);
    expect(own.length).toBeGreaterThan(0);
    expect(own.every((entry) => entry.decision === 'not_presented' && entry.reason === 'pages_turned_together')).toBe(true);
  });

  it('includes an exclusion and a withdrawn exclusion, and never decides for another child', () => {
    const own = decisions.filter((entry) => childOf(entry.conditionId) === childAt(DEMO_SCENARIOS.spreadDecisionExcluded).id);
    expect(own.map((entry) => [entry.revision, entry.decision])).toEqual([[1, 'excluded'], [1, 'excluded'], [2, 'withdrawn']]);
    expect(activeSpreadDecisions(own).size).toBe(1);
    expect(new Set(decisions.map((entry) => childOf(entry.conditionId))).size).toBe(2);
  });
});
