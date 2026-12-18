import { describe, expect, it } from 'vitest';
import type { CounterbalancingOrder, ExperimentalCondition } from '../models';
import {
  collectProtocolDeviations,
  deriveObservedOrder,
  detectProtocolDeviations,
} from '../services/counterbalancing';
import {
  COUNTERBALANCING_ORDERS,
  createStoryCatalogue,
  DEFAULT_SECOND_STORY_TITLE_EN,
  findOrderByFirstStorybook,
  getPlannedSequence,
  renameStory,
  STORY_IDS,
} from '../services/studyProtocol';
import { at, conditionsFor, datasetOf, session, unobservedConditionsFor } from './fixtures';

const stories = createStoryCatalogue();
const { noMatterWhat, secondStory } = STORY_IDS;

function storybooks(order: CounterbalancingOrder): [string | null, string][] {
  return getPlannedSequence(order)
    .slice(1)
    .map((planned) => [planned.storyId, planned.printedLanguage]);
}

function codesFor(conditions: ExperimentalCondition[], assignedOrder: CounterbalancingOrder | null) {
  return detectProtocolDeviations(
    session('S1', 'RL-C-001', { assignedOrder }),
    conditions,
    stories,
  ).map((deviation) => deviation.code);
}

describe('story catalogue', () => {
  it('lists the two storybooks with separate Hebrew and English display names', () => {
    expect(stories).toEqual([
      { id: noMatterWhat, titleHe: 'לא משנה מה', titleEn: 'No Matter What' },
      { id: secondStory, titleHe: 'החיבוק הכי שווה', titleEn: DEFAULT_SECOND_STORY_TITLE_EN },
    ]);
  });

  it('keeps the English display name of the second storybook configurable', () => {
    const custom = createStoryCatalogue({ secondStoryTitleEn: 'A Different Title' });
    expect(at(custom, 1)).toEqual({
      id: secondStory,
      titleHe: 'החיבוק הכי שווה',
      titleEn: 'A Different Title',
    });

    const renamed = renameStory(stories, secondStory, 'Renamed');
    expect(at(renamed, 1).titleEn).toBe('Renamed');
    expect(at(renamed, 1).id).toBe(secondStory);
    expect(at(stories, 1).titleEn).toBe(DEFAULT_SECOND_STORY_TITLE_EN);
  });

  it('does not treat a renamed story as a protocol deviation', () => {
    const renamed = renameStory(stories, secondStory, 'Renamed');
    expect(
      detectProtocolDeviations(session('S1', 'RL-C-001'), conditionsFor('S1', 'A'), renamed),
    ).toEqual([]);
  });
});

describe('counterbalancing orders', () => {
  it('defines the four orders exactly as specified in the protocol', () => {
    expect(storybooks('A')).toEqual([
      [noMatterWhat, 'hebrew'],
      [secondStory, 'english'],
    ]);
    expect(storybooks('B')).toEqual([
      [noMatterWhat, 'english'],
      [secondStory, 'hebrew'],
    ]);
    expect(storybooks('C')).toEqual([
      [secondStory, 'hebrew'],
      [noMatterWhat, 'english'],
    ]);
    expect(storybooks('D')).toEqual([
      [secondStory, 'english'],
      [noMatterWhat, 'hebrew'],
    ]);
  });

  it('always places the fictional-script book first', () => {
    for (const order of COUNTERBALANCING_ORDERS) {
      const [first, second, third] = getPlannedSequence(order);
      expect(first).toEqual({
        type: 'fictional_script',
        storyId: null,
        printedLanguage: 'fictional_script',
        presentationOrder: 1,
      });
      expect(second?.presentationOrder).toBe(2);
      expect(third?.presentationOrder).toBe(3);
    }
  });

  it('uses each story once and each printed language once in every order', () => {
    for (const order of COUNTERBALANCING_ORDERS) {
      const books = storybooks(order);
      expect(new Set(books.map(([storyId]) => storyId)).size).toBe(2);
      expect(books.map(([, language]) => language).sort()).toEqual(['english', 'hebrew']);
    }
  });

  it('keeps story identity and printed language as independent variables', () => {
    // כל סיפור מופיע בשתי שפות ההדפסה, וכל שפה מופיעה עם שני הסיפורים.
    const pairs = new Set(
      COUNTERBALANCING_ORDERS.flatMap((order) =>
        storybooks(order).map(([storyId, language]) => `${String(storyId)}|${language}`),
      ),
    );
    expect(pairs.size).toBe(4);
  });

  it('identifies an order from the first storybook presented', () => {
    expect(findOrderByFirstStorybook(noMatterWhat, 'hebrew')).toBe('A');
    expect(findOrderByFirstStorybook(noMatterWhat, 'english')).toBe('B');
    expect(findOrderByFirstStorybook(secondStory, 'hebrew')).toBe('C');
    expect(findOrderByFirstStorybook(secondStory, 'english')).toBe('D');
    expect(findOrderByFirstStorybook('some_other_book', 'hebrew')).toBeNull();
    expect(findOrderByFirstStorybook(noMatterWhat, 'fictional_script')).toBeNull();
  });
});

describe('deriveObservedOrder', () => {
  it('recovers each of the four orders from the observed conditions', () => {
    for (const order of COUNTERBALANCING_ORDERS) {
      expect(deriveObservedOrder(conditionsFor('S1', order))).toBe(order);
    }
  });

  it('recovers the order when the session stopped after the first storybook', () => {
    const conditions = conditionsFor('S1', 'C');
    Object.assign(at(conditions, 2), {
      participation: 'none',
      presentationOrder: null,
      spreadsPresented: 0,
    });
    expect(deriveObservedOrder(conditions)).toBe('C');
  });

  it('returns null when the observation is missing or incomplete', () => {
    expect(deriveObservedOrder(unobservedConditionsFor('S1', 'unknown'))).toBeNull();
    expect(deriveObservedOrder(unobservedConditionsFor('S1', 'none'))).toBeNull();

    const undocumentedStory = conditionsFor('S1', 'A');
    at(undocumentedStory, 1).storyId = null;
    expect(deriveObservedOrder(undocumentedStory)).toBeNull();
  });

  it('returns null for a combination that is not one of the four orders', () => {
    const conditions = conditionsFor('S1', 'A');
    at(conditions, 2).storyId = noMatterWhat;
    expect(deriveObservedOrder(conditions)).toBeNull();
  });
});

describe('detectProtocolDeviations', () => {
  it('reports nothing when the session followed its assigned order', () => {
    for (const order of COUNTERBALANCING_ORDERS) {
      expect(codesFor(conditionsFor('S1', order), order)).toEqual([]);
    }
  });

  it('reports a presentation order that differs from the assigned order', () => {
    const deviations = detectProtocolDeviations(
      session('S1', 'RL-C-001', { assignedOrder: 'A' }),
      conditionsFor('S1', 'C'),
      stories,
    );
    expect(deviations).toEqual([
      { code: 'order_differs_from_assignment', sessionId: 'S1', conditionType: null },
    ]);
  });

  it('reports a fictional-script book that was not presented first', () => {
    const conditions = conditionsFor('S1', 'A');
    at(conditions, 0).presentationOrder = 2;
    at(conditions, 1).presentationOrder = 1;
    expect(codesFor(conditions, 'A')).toEqual(['fictional_script_not_first']);
  });

  it('reports a fictional-script book that was skipped while storybooks were read', () => {
    const conditions = conditionsFor('S1', 'A');
    Object.assign(at(conditions, 0), { participation: 'none', presentationOrder: null });
    expect(codesFor(conditions, 'A')).toEqual(['fictional_script_skipped']);
  });

  it('reports a printed language that does not match the condition', () => {
    const conditions = conditionsFor('S1', 'A');
    at(conditions, 1).printedLanguage = 'english';
    expect(codesFor(conditions, null)).toEqual(['printed_language_mismatch']);
  });

  it('reports the same story read in both shared-reading conditions', () => {
    const conditions = conditionsFor('S1', 'A');
    at(conditions, 2).storyId = noMatterWhat;
    expect(codesFor(conditions, 'A')).toEqual(['story_repeated']);
  });

  it('reports a story that is not in the catalogue', () => {
    const conditions = conditionsFor('S1', 'A');
    at(conditions, 2).storyId = 'some_other_book';
    expect(codesFor(conditions, 'A')).toEqual(['unknown_story']);
  });

  it('reports two conditions recorded at the same position', () => {
    const conditions = conditionsFor('S1', 'A');
    at(conditions, 2).presentationOrder = 2;
    expect(codesFor(conditions, 'A')).toEqual(['duplicate_presentation_order']);
  });

  it('does not treat missing documentation as a deviation', () => {
    expect(codesFor(unobservedConditionsFor('S1', 'unknown'), 'A')).toEqual([]);
    expect(codesFor(unobservedConditionsFor('S1', 'none'), 'A')).toEqual([]);

    const noOrderRecorded = conditionsFor('S1', 'B').map((condition) => ({
      ...condition,
      presentationOrder: null,
    }));
    expect(codesFor(noOrderRecorded, 'B')).toEqual([]);
    expect(codesFor(conditionsFor('S1', 'B'), null)).toEqual([]);
  });

  it('does not treat an interrupted session as a deviation', () => {
    const conditions = conditionsFor('S1', 'D');
    Object.assign(at(conditions, 2), { participation: 'partial', spreadsPresented: 4 });
    expect(codesFor(conditions, 'D')).toEqual([]);
  });

  it('ignores sessions that have not taken place', () => {
    for (const status of ['scheduled', 'cancelled'] as const) {
      expect(
        detectProtocolDeviations(
          session('S1', 'RL-C-001', { status, assignedOrder: 'A' }),
          conditionsFor('S1', 'C'),
          stories,
        ),
      ).toEqual([]);
    }
  });

  it('only considers the conditions of the session being checked', () => {
    const conditions = [...conditionsFor('S1', 'A'), ...conditionsFor('S2', 'C')];
    expect(codesFor(conditions, 'A')).toEqual([]);
  });

  it('reports deviations without rejecting or modifying the observed data', () => {
    const conditions = conditionsFor('S1', 'C');
    at(conditions, 0).presentationOrder = 3;
    at(conditions, 2).presentationOrder = 1;
    const dataset = datasetOf({
      sessions: [session('S1', 'RL-C-001', { assignedOrder: 'A' })],
      conditions,
    });
    const before = structuredClone(dataset);

    const deviations = collectProtocolDeviations(dataset);

    expect(deviations.length).toBeGreaterThan(0);
    expect(dataset).toEqual(before);
    expect(dataset.conditions).toHaveLength(3);
  });
});
