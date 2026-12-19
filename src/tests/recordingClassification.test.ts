import { describe, expect, it } from 'vitest';
import type { Recording, StudyDataset } from '../models';
import {
  buildClassificationChanges,
  buildClassificationQueue,
  createClassificationDraft,
  findClassificationDeviations,
  FICTIONAL_BOOK,
  isConsistentClassification,
  isReopening,
  matchObservedCondition,
  nextInQueue,
  previousInQueue,
  validateClassificationDraft,
  type ClassificationDraft,
} from '../services/recordingClassification';
import { STORY_IDS } from '../services/studyProtocol';
import { at, child, conditionsFor, datasetOf, recording, session, verifiedAs } from './fixtures';

/*
 * נתונים בדויים: לילד 027 מפגש שבו חמישה קטעים ממתינים (שניים של אותו ספר, אחד שנקטע),
 * עם מזהים שסדרם האלפביתי הפוך לסדר הכרונולוגי; לילד 012A מפגש אחד שסווג; לילד 005
 * בארכיון קטע ממתין שאינו נספר. סדר האיזון של 027 הוא A: "לא משנה מה" בעברית
 * ו"החיבוק הכי שווה" באנגלית.
 */
function buildDataset(): StudyDataset {
  const conditions027 = conditionsFor('S-27', 'A');
  const conditions012 = conditionsFor('S-12', 'B');
  const hebrew012 = at(
    conditions012.filter((condition) => condition.type === 'hebrew'),
    0,
  );
  return datasetOf({
    participants: [
      child('RL-C-027', { code: '027' }),
      child('RL-C-012', { code: '012A' }),
      child('RL-C-005', { code: '005', archivedOn: '2026-12-10' }),
    ],
    sessions: [
      session('S-27', 'RL-C-027', { experimentDate: '2026-12-15' }),
      session('S-12', 'RL-C-012', { experimentDate: '2026-12-10' }),
      session('S-5', 'RL-C-005'),
    ],
    conditions: [...conditions027, ...conditions012, ...conditionsFor('S-5', 'A')],
    recordings: [
      // המזהים ממוינים הפוך לסדר הצילום: Z ראשון, A אחרון.
      recording('R-Z', 'S-27', null, { recordedAt: '2026-12-15T08:00:00Z', durationSeconds: 40 }),
      recording('R-Y', 'S-27', null, { recordedAt: '2026-12-15T10:05:00+02:00' }),
      recording('R-X', 'S-27', null, {
        recordedAt: '2026-12-15T08:20:00Z',
        durationSeconds: 80,
        qualityFlags: ['recording_interrupted'],
      }),
      recording('R-A', 'S-27', null, { recordedAt: null }),
      recording('R-B', 'S-27', null, { recordedAt: '2026-12-15T08:30:00Z' }),
      recording('R-12', 'S-12', null, {
        ...verifiedAs(hebrew012),
        recordedAt: '2026-12-10T08:00:00Z',
      }),
      recording('R-12T', 'S-12', null, {
        recordedAt: '2026-12-10T07:55:00Z',
        classificationStatus: 'test_clip',
      }),
      recording('R-5', 'S-5', null),
    ],
  });
}

function target(dataset: StudyDataset, id: string): Recording {
  const found = dataset.recordings.find((entry) => entry.id === id);
  if (!found) throw new Error(`fixture has no ${id}`);
  return found;
}

function draft(overrides: Partial<ClassificationDraft>): ClassificationDraft {
  return {
    status: 'verified',
    book: '',
    printedLanguage: '',
    conditionId: '',
    qualityFlags: [],
    ...overrides,
  };
}

describe('isConsistentClassification', () => {
  const base = recording('R-1', 'S-1', null);
  it.each([
    ['a pending clip without an observation', { classificationStatus: 'pending' }, true],
    ['a pending clip assigned before the review', { classificationStatus: 'pending', conditionId: 'S-1:hebrew' }, true],
    ['a pending clip with an observation', { classificationStatus: 'pending', observedPrintedLanguage: 'hebrew' }, false],
    [
      'a verified storybook clip',
      { classificationStatus: 'verified', conditionId: 'S-1:hebrew', observedStoryId: 'x', observedPrintedLanguage: 'hebrew' },
      true,
    ],
    [
      'a verified fictional-script clip',
      { classificationStatus: 'verified', conditionId: 'S-1:fictional_script', observedPrintedLanguage: 'fictional_script' },
      true,
    ],
    [
      'a verified clip without a condition',
      { classificationStatus: 'verified', observedStoryId: 'x', observedPrintedLanguage: 'hebrew' },
      false,
    ],
    [
      'a verified storybook clip without a story',
      { classificationStatus: 'verified', conditionId: 'S-1:hebrew', observedPrintedLanguage: 'hebrew' },
      false,
    ],
    [
      'a fictional-script clip with a story',
      {
        classificationStatus: 'verified',
        conditionId: 'S-1:fictional_script',
        observedStoryId: 'x',
        observedPrintedLanguage: 'fictional_script',
      },
      false,
    ],
    ['a test clip', { classificationStatus: 'test_clip' }, true],
    ['a test clip with a condition', { classificationStatus: 'test_clip', conditionId: 'S-1:hebrew' }, false],
    ['a clip that cannot be determined', { classificationStatus: 'cannot_determine' }, true],
    [
      'a clip that cannot be determined, with a language',
      { classificationStatus: 'cannot_determine', observedPrintedLanguage: 'english' },
      false,
    ],
  ] as const)('%s', (_name, overrides, expected) => {
    expect(isConsistentClassification({ ...base, ...overrides })).toBe(expected);
  });
});

describe('matching an observation to the conditions of the session', () => {
  it('finds exactly one condition with the same story and printed language', () => {
    const dataset = buildDataset();
    const match = matchObservedCondition(dataset, target(dataset, 'R-Z'), {
      storyId: STORY_IDS.secondStory,
      printedLanguage: 'english',
    });
    expect(match.kind === 'exact' && match.condition.id).toBe('S-27:english');
    const fictional = matchObservedCondition(dataset, target(dataset, 'R-Z'), {
      storyId: null,
      printedLanguage: 'fictional_script',
    });
    expect(fictional.kind === 'exact' && fictional.condition.id).toBe('S-27:fictional_script');
  });

  it('finds no condition for an edition that the session did not document', () => {
    const dataset = buildDataset();
    expect(
      matchObservedCondition(dataset, target(dataset, 'R-Z'), {
        storyId: STORY_IDS.noMatterWhat,
        printedLanguage: 'english',
      }),
    ).toEqual({ kind: 'none' });
  });

  it('reports several conditions documented with the same edition, and never chooses between them', () => {
    const dataset = buildDataset();
    dataset.conditions = dataset.conditions.map((condition) =>
      condition.id === 'S-27:english'
        ? { ...condition, storyId: STORY_IDS.noMatterWhat, printedLanguage: 'hebrew' }
        : condition,
    );
    const match = matchObservedCondition(dataset, target(dataset, 'R-Z'), {
      storyId: STORY_IDS.noMatterWhat,
      printedLanguage: 'hebrew',
    });
    expect(match.kind).toBe('several');
    expect(match.kind === 'several' && match.conditions.map((condition) => condition.id)).toEqual([
      'S-27:hebrew',
      'S-27:english',
    ]);
  });
});

describe('protocol deviations', () => {
  it('reports a different story or printed language, and leaves the condition as documented', () => {
    const dataset = buildDataset();
    const clip = {
      ...target(dataset, 'R-Z'),
      classificationStatus: 'verified' as const,
      conditionId: 'S-27:hebrew',
      observedStoryId: STORY_IDS.secondStory,
      observedPrintedLanguage: 'english' as const,
    };
    expect(findClassificationDeviations(dataset, clip)).toEqual([
      'printed_language_differs',
      'story_differs',
    ]);
    expect(dataset.conditions.find((condition) => condition.id === 'S-27:hebrew')).toMatchObject({
      storyId: STORY_IDS.noMatterWhat,
      printedLanguage: 'hebrew',
    });
  });

  it('reports a condition whose story or language was not documented', () => {
    const dataset = buildDataset();
    dataset.conditions = dataset.conditions.map((condition) =>
      condition.id === 'S-27:english' ? { ...condition, storyId: null, printedLanguage: null } : condition,
    );
    const clip = {
      ...target(dataset, 'R-Z'),
      classificationStatus: 'verified' as const,
      conditionId: 'S-27:english',
      observedStoryId: STORY_IDS.secondStory,
      observedPrintedLanguage: 'english' as const,
    };
    expect(findClassificationDeviations(dataset, clip)).toEqual(['condition_not_documented']);
  });

  it('reports nothing for a clip that was not verified', () => {
    const dataset = buildDataset();
    expect(findClassificationDeviations(dataset, target(dataset, 'R-Z'))).toEqual([]);
  });
});

describe('the classification form', () => {
  it('starts from the stored review, with the flags in a fixed order', () => {
    const dataset = buildDataset();
    expect(createClassificationDraft(target(dataset, 'R-Z'))).toEqual(draft({ status: 'pending' }));
    expect(createClassificationDraft(target(dataset, 'R-12'))).toEqual(
      draft({ book: STORY_IDS.secondStory, printedLanguage: 'hebrew', conditionId: 'S-12:hebrew' }),
    );
    expect(
      createClassificationDraft({
        ...target(dataset, 'R-Z'),
        qualityFlags: ['manual_review_required', 'recording_interrupted'],
      }).qualityFlags,
    ).toEqual(['recording_interrupted', 'manual_review_required']);
  });

  it('requires a book, then a condition when no single documented condition matches', () => {
    const dataset = buildDataset();
    const clip = target(dataset, 'R-Z');
    expect(validateClassificationDraft(dataset, clip, draft({}))).toEqual({ book: 'required' });
    expect(
      validateClassificationDraft(dataset, clip, draft({ book: STORY_IDS.secondStory })),
    ).toEqual({ printedLanguage: 'required' });
    expect(
      validateClassificationDraft(dataset, clip, draft({ book: STORY_IDS.secondStory, printedLanguage: 'english' })),
    ).toEqual({});
    const undocumented = draft({ book: STORY_IDS.noMatterWhat, printedLanguage: 'english' });
    expect(validateClassificationDraft(dataset, clip, undocumented)).toEqual({ conditionId: 'required' });
    // תנאי ממפגש אחר אינו בחירה תקפה.
    expect(
      validateClassificationDraft(dataset, clip, { ...undocumented, conditionId: 'S-12:english' }),
    ).toEqual({ conditionId: 'required' });
    expect(
      validateClassificationDraft(dataset, clip, { ...undocumented, conditionId: 'S-27:english' }),
    ).toEqual({});
    expect(validateClassificationDraft(dataset, clip, draft({ status: 'test_clip' }))).toEqual({});
  });

  it('saves the review, the observation, the condition and the flags as one update of the same record', () => {
    const dataset = buildDataset();
    const clip = target(dataset, 'R-X');
    const changes = buildClassificationChanges(
      dataset,
      clip,
      draft({
        book: STORY_IDS.noMatterWhat,
        printedLanguage: 'hebrew',
        qualityFlags: ['recording_interrupted', 'glasses_removed'],
      }),
    );
    expect(Object.keys(changes)).toEqual(['recordings']);
    expect(changes.recordings).toEqual([
      {
        ...clip,
        classificationStatus: 'verified',
        conditionId: 'S-27:hebrew',
        observedStoryId: STORY_IDS.noMatterWhat,
        observedPrintedLanguage: 'hebrew',
        // סדר הדגלים קבוע, כמו בבקרת האיכות.
        qualityFlags: ['glasses_removed', 'recording_interrupted'],
      },
    ]);
    // סיווג אינו משנה את בקרת האיכות, הזמינות, המשך או מועד ההתחלה.
    const [saved] = changes.recordings ?? [];
    expect(saved).toMatchObject({
      id: 'R-X',
      qualityReview: clip.qualityReview,
      availability: clip.availability,
      durationSeconds: 80,
      recordedAt: '2026-12-15T08:20:00Z',
    });
  });

  it('keeps an explicit condition choice for an undocumented edition, as a deviation', () => {
    const dataset = buildDataset();
    const clip = target(dataset, 'R-Z');
    const changes = buildClassificationChanges(
      dataset,
      clip,
      draft({ book: STORY_IDS.noMatterWhat, printedLanguage: 'english', conditionId: 'S-27:english' }),
    );
    const saved = at(changes.recordings ?? [], 0);
    expect(saved).toMatchObject({ conditionId: 'S-27:english', observedStoryId: STORY_IDS.noMatterWhat });
    expect(isConsistentClassification(saved)).toBe(true);
    expect(findClassificationDeviations(dataset, saved)).toEqual(['story_differs']);
  });

  it('stores the fictional book without a story', () => {
    const dataset = buildDataset();
    const saved = at(
      buildClassificationChanges(dataset, target(dataset, 'R-Z'), draft({ book: FICTIONAL_BOOK })).recordings ?? [],
      0,
    );
    expect(saved).toMatchObject({
      conditionId: 'S-27:fictional_script',
      observedStoryId: null,
      observedPrintedLanguage: 'fictional_script',
    });
  });

  it('clears the condition of a test clip or an undeterminable clip', () => {
    const dataset = buildDataset();
    const assigned = { ...target(dataset, 'R-Z'), conditionId: 'S-27:hebrew' };
    for (const status of ['test_clip', 'cannot_determine'] as const) {
      const saved = at(buildClassificationChanges(dataset, assigned, draft({ status })).recordings ?? [], 0);
      expect(saved).toMatchObject({
        classificationStatus: status,
        conditionId: null,
        observedStoryId: null,
        observedPrintedLanguage: null,
      });
    }
  });

  it('reopens a verified clip without its condition, and keeps the condition of a clip that was already pending', () => {
    const dataset = buildDataset();
    const verified = target(dataset, 'R-12');
    expect(isReopening(verified, draft({ status: 'pending' }))).toBe(true);
    expect(at(buildClassificationChanges(dataset, verified, draft({ status: 'pending' })).recordings ?? [], 0)).toMatchObject({
      classificationStatus: 'pending',
      conditionId: null,
      observedStoryId: null,
      observedPrintedLanguage: null,
    });

    const assignedBefore = { ...target(dataset, 'R-Z'), conditionId: 'S-27:hebrew' };
    expect(isReopening(assignedBefore, draft({ status: 'pending' }))).toBe(false);
    const flagged = buildClassificationChanges(
      dataset,
      assignedBefore,
      draft({ status: 'pending', qualityFlags: ['recording_interrupted'] }),
    );
    expect(at(flagged.recordings ?? [], 0)).toMatchObject({
      classificationStatus: 'pending',
      conditionId: 'S-27:hebrew',
      qualityFlags: ['recording_interrupted'],
    });
  });

  it('refuses to build a verified review without a book, a language and a condition', () => {
    const dataset = buildDataset();
    expect(() => buildClassificationChanges(dataset, target(dataset, 'R-Z'), draft({}))).toThrow(RangeError);
  });
});

describe('the queue "ממתינות לסיווג"', () => {
  it('groups pending clips by child and session, in chronological order and never by identifier', () => {
    const queue = buildClassificationQueue(buildDataset());
    expect(queue.groups.map((group) => [group.participantCode, group.sessionSequence])).toEqual([['027', 1]]);
    const [group] = queue.groups;
    // 08:00Z, 08:05Z (10:05+02:00), 08:20Z, 08:30Z, ומועד לא ידוע בסוף.
    expect(group?.clips.map((clip) => clip.recording.id)).toEqual(['R-Z', 'R-Y', 'R-X', 'R-B', 'R-A']);
    expect(group?.clips.map((clip) => clip.positionInSession)).toEqual([1, 2, 3, 4, 5]);
    expect(group?.clips.every((clip) => clip.sessionClipCount === 5)).toBe(true);
    expect(group?.clips.map((clip) => clip.startKnown)).toEqual([true, true, true, true, false]);
    expect(queue.order).toEqual(['R-Z', 'R-Y', 'R-X', 'R-B', 'R-A']);
  });

  it('counts every review status of the study, without archived children', () => {
    expect(buildClassificationQueue(buildDataset()).counts).toEqual({
      pending: 5,
      verified: 1,
      test_clip: 1,
      cannot_determine: 0,
    });
  });

  it('lists another status on request, with the position of each clip among all clips of its session', () => {
    const queue = buildClassificationQueue(buildDataset(), ['verified', 'test_clip']);
    expect(queue.groups.map((group) => group.participantCode)).toEqual(['012A']);
    expect(queue.groups[0]?.clips.map((clip) => [clip.recording.id, clip.positionInSession])).toEqual([
      ['R-12T', 1],
      ['R-12', 2],
    ]);
  });

  it('keeps clips without a start time in the order of the dataset', () => {
    const dataset = buildDataset();
    dataset.recordings = dataset.recordings.map((entry) =>
      entry.sessionId === 'S-27' ? { ...entry, recordedAt: null } : entry,
    );
    expect(buildClassificationQueue(dataset).order).toEqual(['R-Z', 'R-Y', 'R-X', 'R-A', 'R-B']);
  });

  it('orders groups by the participant code as text, then by the session number', () => {
    const dataset = buildDataset();
    dataset.recordings = dataset.recordings.map((entry) =>
      entry.id === 'R-12' ? { ...entry, classificationStatus: 'pending', observedStoryId: null, observedPrintedLanguage: null } : entry,
    );
    expect(buildClassificationQueue(dataset).groups.map((group) => group.participantCode)).toEqual(['012A', '027']);
  });

  it('moves to the following clip after a save, and back to the first remaining at the end', () => {
    const before = ['R-Z', 'R-Y', 'R-X', 'R-B', 'R-A'];
    // R-Y נשמרה ויצאה מהתור.
    expect(nextInQueue(before, ['R-Z', 'R-X', 'R-B', 'R-A'], 'R-Y')).toBe('R-X');
    // R-Y נשמרה אך נשארה בתור (למשל דגל בלבד).
    expect(nextInQueue(before, before, 'R-Y')).toBe('R-X');
    // R-X נסקרה בינתיים בידי חבר/ת צוות אחר/ת.
    expect(nextInQueue(before, ['R-Z', 'R-B', 'R-A'], 'R-Y')).toBe('R-B');
    expect(nextInQueue(before, ['R-Z', 'R-Y', 'R-X', 'R-B'], 'R-A')).toBe('R-Z');
    expect(nextInQueue(['R-A'], [], 'R-A')).toBeNull();
    expect(previousInQueue(before, 'R-Y')).toBe('R-Z');
    expect(previousInQueue(before, 'R-Z')).toBeNull();
  });
});
