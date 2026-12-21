import { describe, expect, it } from 'vitest';
import type { StudyDataset } from '../models';
import { applyDatasetChanges, InMemoryStudyRepository } from '../repositories';
import { validateDataset } from '../services/datasetValidation';
import { createIdAllocator } from '../services/ids';
import {
  buildArchiveChanges,
  buildCreateChildChanges,
  buildUpdateChildChanges,
  createChildDraft,
  validateChildDraft,
  validateFirstSessionDraft,
  validateParticipantCode,
  type ChildDraft,
} from '../services/participantEditing';
import { isChild, listChildren } from '../services/participants';
import {
  buildQuestionnaireChanges,
  createQuestionnaireDraft,
  validateQuestionnaireDraft,
} from '../services/questionnaireEditing';
import {
  buildRecordingChanges,
  buildRemoveRecordingChanges,
  createRecordingDraft,
  validateRecordingDraft,
} from '../services/recordingEditing';
import {
  applyAssignedOrder,
  buildSessionChanges,
  createNewSessionDraft,
  createSessionDraft,
  getSessionWarnings,
  validateSessionDraft,
} from '../services/sessionEditing';
import { STORY_IDS } from '../services/studyProtocol';
import { numberToInput, parseOptionalNumber } from '../utils/numbers';
import {
  at,
  caregiver,
  child,
  conditionsFor,
  datasetOf,
  questionnaire,
  recording,
  session,
} from './fixtures';

function baseDataset(): StudyDataset {
  return datasetOf({
    participants: [
      child('RL-C-001', { code: '007' }),
      caregiver('RL-P-001'),
      child('RL-C-002', { code: '012A' }),
      caregiver('RL-P-002'),
    ],
    sessions: [session('RL-S-0001', 'RL-C-001')],
    conditions: conditionsFor('RL-S-0001', 'A').map((condition, index) => ({
      ...condition,
      id: `RL-X-000${String(index + 1)}`,
    })),
    recordings: [recording('RL-R-0001', 'RL-S-0001', 'RL-X-0001')],
    questionnaires: [questionnaire('RL-Q-001', 'RL-C-001')],
  });
}

function draftOf(overrides: Partial<ChildDraft> = {}): ChildDraft {
  return { ...createChildDraft(null), code: '020', ...overrides };
}

describe('form number fields', () => {
  it('reads an empty field as a missing value, never as zero', () => {
    expect(parseOptionalNumber('')).toEqual({ valid: true, value: null });
    expect(parseOptionalNumber('   ')).toEqual({ valid: true, value: null });
    expect(parseOptionalNumber('0')).toEqual({ valid: true, value: 0 });
    expect(parseOptionalNumber(' 33.5 ')).toEqual({ valid: true, value: 33.5 });
  });

  it('reports text that is not a number instead of converting it', () => {
    expect(parseOptionalNumber('abc')).toEqual({ valid: false });
    expect(parseOptionalNumber('12,5')).toEqual({ valid: false });
    expect(parseOptionalNumber('1e3')).toEqual({ valid: false });
  });

  it('shows a missing value as an empty field and zero as zero', () => {
    expect(numberToInput(null)).toBe('');
    expect(numberToInput(0)).toBe('0');
  });
});

describe('identifier allocation', () => {
  it('continues after the highest existing number and never reuses a removed one', () => {
    const next = createIdAllocator('S', 4, ['RL-S-0001', 'RL-S-0007', 'RL-R-0100', 'other']);
    expect(next()).toBe('RL-S-0008');
    expect(next()).toBe('RL-S-0009');
    expect(createIdAllocator('Q', 3, [])()).toBe('RL-Q-001');
  });
});

describe('applying changes', () => {
  it('replaces records by identifier, appends new ones and leaves the input untouched', () => {
    const dataset = baseDataset();
    const result = applyDatasetChanges(dataset, {
      participants: [child('RL-C-001', { code: '007', sex: 'male' }), child('RL-C-003')],
      removedRecordingIds: ['RL-R-0001'],
    });

    expect(result.participants.map((p) => p.id)).toEqual([
      'RL-C-001',
      'RL-P-001',
      'RL-C-002',
      'RL-P-002',
      'RL-C-003',
    ]);
    expect(at(listChildren(result.participants), 0).sex).toBe('male');
    expect(result.recordings).toEqual([]);
    expect(result.sessions).toEqual(dataset.sessions);
    expect(at(listChildren(dataset.participants), 0).sex).toBe('female');
    expect(dataset.recordings).toHaveLength(1);
  });

  it('is applied by the repository, which notifies its subscribers', async () => {
    const repository = new InMemoryStudyRepository(baseDataset());
    let notifications = 0;
    repository.subscribe(() => {
      notifications += 1;
    });
    await repository.applyChanges({
      questionnaires: [questionnaire('RL-Q-002', 'RL-C-002')],
    });

    expect((await repository.listQuestionnaires()).map((q) => q.id)).toEqual([
      'RL-Q-001',
      'RL-Q-002',
    ]);
    expect(notifications).toBe(1);
  });

  it('is rejected when no dataset is loaded', async () => {
    await expect(new InMemoryStudyRepository().applyChanges({})).rejects.toThrow();
  });
});

describe('participant code validation', () => {
  const children = listChildren(baseDataset().participants);

  it('requires a code made of letters, digits, hyphens and underscores', () => {
    expect(validateParticipantCode('  ', children, null)).toBe('required');
    expect(validateParticipantCode('01 2', children, null)).toBe('invalid_identifier');
    expect(validateParticipantCode('דן', children, null)).toBe('invalid_identifier');
    expect(validateParticipantCode('0'.repeat(25), children, null)).toBe('too_long');
    expect(validateParticipantCode('020', children, null)).toBeNull();
  });

  it('rejects a code that already exists', () => {
    expect(validateParticipantCode('007', children, null)).toBe('duplicate_code');
    expect(validateParticipantCode(' 012A ', children, null)).toBe('duplicate_code');
  });

  it('rejects a code that differs only by leading zeros or letter case', () => {
    expect(validateParticipantCode('7', children, null)).toBe('ambiguous_code');
    expect(validateParticipantCode('0007', children, null)).toBe('ambiguous_code');
    expect(validateParticipantCode('012a', children, null)).toBe('ambiguous_code');
  });

  it('accepts a letter suffix that distinguishes twins', () => {
    expect(validateParticipantCode('007A', children, null)).toBeNull();
    expect(validateParticipantCode('012B', children, null)).toBeNull();
  });

  it('lets a child keep its own code while being edited', () => {
    expect(validateParticipantCode('007', children, 'RL-C-001')).toBeNull();
    expect(validateParticipantCode('012A', children, 'RL-C-001')).toBe('duplicate_code');
  });
});

describe('child form validation', () => {
  const dataset = baseDataset();

  it('accepts a minimal draft', () => {
    expect(validateChildDraft(draftOf(), dataset, null)).toEqual({});
  });

  it('reports the family identifier and code, and asks for no registration date', () => {
    expect(
      validateChildDraft(draftOf({ code: '007', familyId: 'משפחה' }), dataset, null),
    ).toEqual({
      code: 'duplicate_code',
      familyId: 'invalid_identifier',
    });
    // הרישום מתנהל במערכת אחרת: בטופס אין תאריך רישום ואין סטטוס רישום.
    expect(Object.keys(draftOf()).sort()).toEqual(
      ['code', 'familyId', 'languageExposure', 'sex', 'withdrawn'].sort(),
    );
  });

  it('validates language exposure without inventing percentages', () => {
    const exposure = (languageExposure: ChildDraft['languageExposure']) =>
      validateChildDraft(draftOf({ languageExposure }), dataset, null);

    expect(exposure([{ language: 'he', percent: '' }])).toEqual({});
    expect(
      exposure([
        { language: 'he', percent: '70' },
        { language: 'en', percent: '30' },
      ]),
    ).toEqual({});
    expect(
      exposure([
        { language: 'he', percent: '70' },
        { language: 'en', percent: '20' },
      ]),
    ).toEqual({ languageExposure: 'percent_total' });
    expect(
      exposure([
        { language: 'he', percent: '120' },
        { language: 'HE', percent: 'x' },
        { language: '', percent: '' },
      ]),
    ).toEqual({
      'languageExposure.0.percent': 'percent_out_of_range',
      'languageExposure.1.language': 'duplicate_language',
      'languageExposure.1.percent': 'invalid_number',
      'languageExposure.2.language': 'required',
    });
  });

  it('asks no date for an experiment documented with a new participant, and checks the researcher code', () => {
    expect(validateFirstSessionDraft({ researcherId: '', assignedOrder: '' })).toEqual({});
    expect(
      validateFirstSessionDraft({ researcherId: 'שם פרטי', assignedOrder: 'A' }),
    ).toEqual({ 'session.researcherId': 'invalid_identifier' });
  });
});

describe('creating a participant', () => {
  it('adds the child and the caregiver of a new dyad, keeping the code as entered', () => {
    const dataset = baseDataset();
    const { changes, childId } = buildCreateChildChanges(
      dataset,
      draftOf({
        code: ' 003b ',
        sex: 'male',
        familyId: 'RL-F-009',
        languageExposure: [
          { language: 'HE', percent: '80' },
          { language: 'ru', percent: '' },
        ],
      }),
      null,
    );
    const result = applyDatasetChanges(dataset, changes);

    expect(childId).toBe('RL-C-003');
    expect(result.participants.slice(-2)).toEqual([
      {
        id: 'RL-C-003',
        dyadId: 'RL-D-003',
        familyId: 'RL-F-009',
        role: 'child',
        code: '003b',
        sex: 'male',
        languageExposure: [
          { language: 'he', percent: 80 },
          { language: 'ru', percent: null },
        ],
        status: 'active',
        registeredOn: null,
        archivedOn: null,
      },
      {
        id: 'RL-P-003',
        dyadId: 'RL-D-003',
        familyId: 'RL-F-009',
        role: 'caregiver',
        status: 'active',
        registeredOn: null,
        archivedOn: null,
      },
    ]);
    expect(changes.sessions).toBeUndefined();
    expect(result.sessions).toHaveLength(1);
    expect(validateDataset(result)).toEqual([]);
  });

  it('records a child who withdrew with the withdrawn status on both records of the dyad', () => {
    const { changes } = buildCreateChildChanges(baseDataset(), draftOf({ withdrawn: true }), null);
    expect(changes.participants?.map((participant) => participant.status)).toEqual([
      'withdrawn',
      'withdrawn',
    ]);
  });

  it('optionally documents the experiment, undated until a recording, with the chosen book order', () => {
    const dataset = baseDataset();
    const { changes } = buildCreateChildChanges(dataset, draftOf(), {
      researcherId: ' RA-02 ',
      assignedOrder: 'C',
    });
    const result = applyDatasetChanges(dataset, changes);

    expect(changes.sessions).toEqual([
      {
        id: 'RL-S-0002',
        childId: 'RL-C-003',
        sequence: 1,
        status: 'completed',
        experimentDate: null,
        ageMonths: null,
        researcherId: 'RA-02',
        protocolVersion: null,
        assignedOrder: 'C',
        participation: 'unknown',
        completionReason: null,
        interruptionReasons: [],
      },
    ]);
    // סדר C: הכתב המומצא ראשון, ואחריו הספר השני בעברית והספר האחר באנגלית.
    expect(
      changes.conditions?.map((c) => [
        c.id,
        c.type,
        c.participation,
        c.storyId,
        c.printedLanguage,
        c.presentationOrder,
      ]),
    ).toEqual([
      ['RL-X-0004', 'fictional_script', 'unknown', null, 'fictional_script', 1],
      ['RL-X-0005', 'hebrew', 'unknown', STORY_IDS.secondStory, 'hebrew', 2],
      ['RL-X-0006', 'english', 'unknown', STORY_IDS.noMatterWhat, 'english', 3],
    ]);
    expect(changes.conditions?.every((c) => c.spreadsPresented === null)).toBe(true);
    expect(validateDataset(result)).toEqual([]);
  });
});

describe('updating and archiving a participant', () => {
  it('updates the child and keeps the shared fields of the caregiver in step', () => {
    const dataset = baseDataset();
    const child001 = at(listChildren(dataset.participants), 0);
    const changes = buildUpdateChildChanges(dataset, 'RL-C-001', {
      ...createChildDraft(child001),
      sex: 'unknown',
      withdrawn: true,
      familyId: 'RL-F-002',
    });
    const result = applyDatasetChanges(dataset, changes);

    expect(changes.participants?.map((p) => p.id)).toEqual(['RL-C-001', 'RL-P-001']);
    expect(result.participants.slice(0, 2).map((p) => [p.status, p.familyId])).toEqual([
      ['withdrawn', 'RL-F-002'],
      ['withdrawn', 'RL-F-002'],
    ]);
    const updated = at(result.participants, 0);
    expect(isChild(updated) ? [updated.code, updated.sex] : null).toEqual(['007', 'unknown']);
    expect(result.participants.slice(2)).toEqual(dataset.participants.slice(2));
  });

  it('archives and restores the dyad without removing any record', () => {
    const dataset = baseDataset();
    const archived = applyDatasetChanges(
      dataset,
      buildArchiveChanges(dataset, 'RL-C-001', '2026-12-18'),
    );
    expect(archived.participants.map((p) => p.archivedOn)).toEqual([
      '2026-12-18',
      '2026-12-18',
      null,
      null,
    ]);
    expect(archived.sessions).toEqual(dataset.sessions);
    expect(archived.recordings).toEqual(dataset.recordings);
    expect(archived.questionnaires).toEqual(dataset.questionnaires);

    const restored = applyDatasetChanges(archived, buildArchiveChanges(archived, 'RL-C-001', null));
    expect(restored).toEqual(dataset);
  });

  it('fails loudly for an unknown child instead of creating one', () => {
    expect(() => buildArchiveChanges(baseDataset(), 'RL-C-999', null)).toThrow(RangeError);
  });
});

describe('session editing', () => {
  it('round-trips an existing session without changing it', () => {
    const dataset = baseDataset();
    const existing = at(dataset.sessions, 0);
    const draft = createSessionDraft(existing, dataset.conditions);
    const { changes, sessionId } = buildSessionChanges(dataset, 'RL-C-001', existing.id, draft);

    expect(sessionId).toBe('RL-S-0001');
    expect(changes.sessions).toEqual([existing]);
    expect(changes.conditions).toEqual(dataset.conditions);
  });

  it('keeps empty numeric fields as null, never as zero', () => {
    const dataset = baseDataset();
    const draft = createSessionDraft(at(dataset.sessions, 0), dataset.conditions);
    const { changes } = buildSessionChanges(dataset, 'RL-C-001', 'RL-S-0001', {
      ...draft,
      ageMonths: '',
      researcherId: ' ',
      conditions: draft.conditions.map((condition) => ({
        ...condition,
        spreadsPresented: '',
      })),
    });

    expect(at(changes.sessions ?? [], 0).ageMonths).toBeNull();
    expect(at(changes.sessions ?? [], 0).researcherId).toBeNull();
    expect(changes.conditions?.map((c) => c.spreadsPresented)).toEqual([null, null, null]);
  });

  it('documents a new experiment as one that took place, undated, with three conditions', () => {
    const dataset = baseDataset();
    const { changes, sessionId } = buildSessionChanges(
      dataset,
      'RL-C-002',
      null,
      createNewSessionDraft(''),
    );
    const result = applyDatasetChanges(dataset, changes);

    expect(sessionId).toBe('RL-S-0002');
    expect(at(changes.sessions ?? [], 0)).toMatchObject({
      childId: 'RL-C-002',
      sequence: 1,
      status: 'completed',
      experimentDate: null,
      participation: 'unknown',
      ageMonths: null,
    });
    expect(changes.conditions?.map((c) => c.id)).toEqual(['RL-X-0004', 'RL-X-0005', 'RL-X-0006']);
    expect(validateDataset(result)).toEqual([]);
  });

  it('validates the date, age, identifiers and spread counts', () => {
    const draft = createNewSessionDraft('2026-02-30');
    expect(
      validateSessionDraft({
        ...draft,
        ageMonths: '0',
        researcherId: 'שם',
        protocolVersion: '1.2',
        conditions: draft.conditions.map((condition, index) => ({
          ...condition,
          spreadsPresented: ['-1', '2.5', 'x'][index] ?? '',
        })),
      }),
    ).toEqual({
      experimentDate: 'invalid_date',
      ageMonths: 'must_be_positive',
      researcherId: 'invalid_identifier',
      'conditions.fictional_script.spreadsPresented': 'must_not_be_negative',
      'conditions.hebrew.spreadsPresented': 'must_be_whole',
      'conditions.english.spreadsPresented': 'invalid_number',
    });
    expect(validateSessionDraft(createNewSessionDraft('2027-01-05'))).toEqual({});
    // תאריך ריק פירושו שהתאריך לא תועד או טרם נקבע.
    expect(validateSessionDraft(createNewSessionDraft(''))).toEqual({});
  });

  it('fills the planned book order on request, leaving observed participation untouched', () => {
    const draft = {
      ...createNewSessionDraft('2027-01-05'),
      assignedOrder: 'A' as const,
    };
    const filled = applyAssignedOrder(draft);

    expect(filled.conditions.map((c) => [c.type, c.presentationOrder])).toEqual([
      ['fictional_script', '1'],
      ['hebrew', '2'],
      ['english', '3'],
    ]);
    expect(at(filled.conditions, 0).storyId).toBe('');
    expect(
      filled.conditions
        .slice(1)
        .map((c) => c.storyId)
        .sort(),
    ).toEqual([STORY_IDS.noMatterWhat, STORY_IDS.secondStory].sort());
    expect(filled.conditions.every((c) => c.participation === 'unknown')).toBe(true);
    expect(applyAssignedOrder({ ...draft, assignedOrder: '' })).toEqual({
      ...draft,
      assignedOrder: '',
    });
  });

  it('warns about deviations and inconsistent statuses without blocking or correcting them', () => {
    const dataset = baseDataset();
    const draft = createSessionDraft(at(dataset.sessions, 0), dataset.conditions);
    expect(getSessionWarnings(dataset, draft)).toEqual([]);

    const partial = {
      ...draft,
      conditions: draft.conditions.map((condition) =>
        condition.type === 'english'
          ? {
              ...condition,
              participation: 'none' as const,
              spreadsPresented: '',
            }
          : condition,
      ),
    };
    expect(getSessionWarnings(dataset, partial)).toContainEqual({
      kind: 'participation_differs_from_conditions',
      derived: 'partial',
    });
    // הנתונים נשמרים כפי שהוזנו, גם כאשר יש אזהרה.
    const { changes } = buildSessionChanges(dataset, 'RL-C-001', 'RL-S-0001', partial);
    expect(at(changes.sessions ?? [], 0).participation).toBe('full');

    // רשומה מהמבנה הקודם של מפגש מתוכנן שסומנה בה השתתפות.
    expect(
      getSessionWarnings(dataset, {
        ...createNewSessionDraft(''),
        status: 'scheduled',
        participation: 'full',
      }),
    ).toEqual([{ kind: 'participation_without_completed_session' }]);
  });
});

describe('recording references', () => {
  it('adds a reference to a condition and edits it without moving it', () => {
    const dataset = baseDataset();
    const added = buildRecordingChanges(
      dataset,
      { sessionId: 'RL-S-0001', conditionId: 'RL-X-0002' },
      null,
      {
        ...createRecordingDraft(null),
        durationSeconds: '',
        pupilCloudId: ' abc-123 ',
      },
    );
    expect(added.recordingId).toBe('RL-R-0002');
    expect(at(added.changes.recordings ?? [], 0)).toMatchObject({
      sessionId: 'RL-S-0001',
      conditionId: 'RL-X-0002',
      pupilCloudId: 'abc-123',
      durationSeconds: null,
      availability: 'available',
      qualityReview: 'not_reviewed',
      mapping: 'not_started',
    });

    const existing = at(dataset.recordings, 0);
    const edited = buildRecordingChanges(
      dataset,
      { sessionId: 'other', conditionId: null },
      existing.id,
      {
        ...createRecordingDraft(existing),
        qualityReview: 'approved',
        mapping: 'in_progress',
      },
    );
    expect(at(edited.changes.recordings ?? [], 0)).toEqual({
      ...existing,
      qualityReview: 'approved',
      mapping: 'in_progress',
    });
  });

  it('validates the duration and the Pupil Cloud identifier', () => {
    const draft = createRecordingDraft(null);
    expect(validateRecordingDraft(draft)).toEqual({});
    expect(
      validateRecordingDraft({
        ...draft,
        durationSeconds: '-5',
        pupilCloudId: 'https://x',
      }),
    ).toEqual({
      durationSeconds: 'must_not_be_negative',
      pupilCloudId: 'invalid_identifier',
    });
    expect(validateRecordingDraft({ ...draft, pupilCloudId: 'a'.repeat(65) })).toEqual({
      pupilCloudId: 'too_long',
    });
  });

  it('removes only the reference record', () => {
    const dataset = baseDataset();
    const result = applyDatasetChanges(dataset, buildRemoveRecordingChanges('RL-R-0001'));
    expect(result.recordings).toEqual([]);
    expect(result.conditions).toEqual(dataset.conditions);
  });
});

describe('questionnaire editing', () => {
  it('stores raw scores as entered: zero stays zero and an empty field stays null', () => {
    const dataset = baseDataset();
    const changes = buildQuestionnaireChanges(dataset, 'RL-C-001', {
      ...createQuestionnaireDraft(at(dataset.questionnaires, 0)),
      status: 'completed',
      completedOn: '2026-12-02',
      vocabularyScore: '0',
      grammaticalComplexityScore: '',
      languageUseScore: '11.5',
    });
    expect(at(changes.questionnaires ?? [], 0)).toMatchObject({
      id: 'RL-Q-001',
      status: 'completed',
      completedOn: '2026-12-02',
      vocabularyScore: 0,
      grammaticalComplexityScore: null,
      languageUseScore: 11.5,
    });
  });

  it('sets no maximum score and rejects only values that are not non-negative numbers', () => {
    const draft = createQuestionnaireDraft(null);
    expect(validateQuestionnaireDraft({ ...draft, vocabularyScore: '99999' })).toEqual({});
    expect(
      validateQuestionnaireDraft({
        ...draft,
        completedOn: '2026-02-31',
        vocabularyScore: '-1',
        languageUseScore: 'גבוה',
      }),
    ).toEqual({
      completedOn: 'invalid_date',
      vocabularyScore: 'must_not_be_negative',
      languageUseScore: 'invalid_number',
    });
  });

  it('keeps a completion date only for a completed questionnaire', () => {
    const dataset = baseDataset();
    const changes = buildQuestionnaireChanges(dataset, 'RL-C-001', {
      ...createQuestionnaireDraft(null),
      status: 'sent',
      completedOn: '2026-12-02',
    });
    expect(at(changes.questionnaires ?? [], 0).completedOn).toBeNull();
    expect(validateDataset(applyDatasetChanges(dataset, changes))).toEqual([]);
  });

  it('creates the missing record of a child without inventing scores or a session link', () => {
    const dataset = baseDataset();
    const changes = buildQuestionnaireChanges(dataset, 'RL-C-002', createQuestionnaireDraft(null));
    expect(changes.questionnaires).toEqual([
      {
        id: 'RL-Q-002',
        childId: 'RL-C-002',
        sessionId: null,
        type: 'CDI-III',
        version: null,
        status: 'not_sent',
        completedOn: null,
        vocabularyScore: null,
        grammaticalComplexityScore: null,
        languageUseScore: null,
      },
    ]);
  });
});
