import type {
  CounterbalancingOrder,
  ExperimentalCondition,
  ProtocolDeviation,
  Session,
  Story,
  StudyDataset,
} from '../models';
import { findOrderByFirstStorybook, getPlannedSequence } from './studyProtocol';

/** תנאי שהוצג לילד/ה, באופן מלא או חלקי. */
export function wasPresented(condition: ExperimentalCondition): boolean {
  return condition.participation === 'full' || condition.participation === 'partial';
}

/**
 * גוזר את סדר האיזון שנצפה בפועל מתוך תנאי הניסוי של מפגש אחד.
 *
 * מחזיר `null` כאשר לא ניתן לקבוע את הסדר: לא הוצג אף ספר סיפור, חסר תיעוד,
 * או שהצירוף שנצפה אינו אחד מארבעת הסדרים. הפונקציה אינה משנה את הנתונים.
 */
export function deriveObservedOrder(
  conditions: readonly ExperimentalCondition[],
): CounterbalancingOrder | null {
  const storybooks = conditions.filter((condition) => condition.type !== 'fictional_script');
  if (storybooks.some((condition) => condition.participation === 'unknown')) return null;

  const presented = storybooks
    .filter(wasPresented)
    .sort((a, b) => (a.presentationOrder ?? 0) - (b.presentationOrder ?? 0));
  const [first, second, ...rest] = presented;
  if (!first || rest.length > 0) return null;
  if (
    presented.some(
      (condition) =>
        condition.storyId === null ||
        condition.printedLanguage === null ||
        condition.presentationOrder === null,
    )
  ) {
    return null;
  }
  if (first.storyId === null || first.printedLanguage === null) return null;

  const order = findOrderByFirstStorybook(first.storyId, first.printedLanguage);
  if (order === null || !second) return order;

  if (second.presentationOrder === first.presentationOrder) return null;
  const plannedSecond = getPlannedSequence(order)[2];
  return plannedSecond?.storyId === second.storyId &&
    plannedSecond.printedLanguage === second.printedLanguage
    ? order
    : null;
}

/**
 * מזהה חריגות מפרוטוקול הניסוי במפגש אחד.
 *
 * הבדיקה מתייחסת רק למה שתועד בפועל: ערך חסר (`null`) אינו נחשב חריגה.
 * הנתונים שנצפו נשארים כפי שהם – החריגות מדווחות, לא מתוקנות ולא נדחות.
 */
export function detectProtocolDeviations(
  session: Session,
  conditions: readonly ExperimentalCondition[],
  stories: readonly Story[],
): ProtocolDeviation[] {
  if (session.status !== 'completed') return [];

  const own = conditions.filter((condition) => condition.sessionId === session.id);
  const presented = own.filter(wasPresented);
  const knownStoryIds = new Set(stories.map((story) => story.id));
  const deviations: ProtocolDeviation[] = [];
  const report = (
    code: ProtocolDeviation['code'],
    conditionType: ProtocolDeviation['conditionType'] = null,
  ) => {
    deviations.push({ code, sessionId: session.id, conditionType });
  };

  for (const condition of presented) {
    if (condition.printedLanguage !== null && condition.printedLanguage !== condition.type) {
      report('printed_language_mismatch', condition.type);
    }
    if (
      condition.type !== 'fictional_script' &&
      condition.storyId !== null &&
      !knownStoryIds.has(condition.storyId)
    ) {
      report('unknown_story', condition.type);
    }
  }

  const fictional = own.find((condition) => condition.type === 'fictional_script');
  const presentedStorybooks = presented.filter(
    (condition) => condition.type !== 'fictional_script',
  );
  if (fictional && presentedStorybooks.length > 0) {
    const fictionalOrder = fictional.presentationOrder;
    if (fictional.participation === 'none') {
      report('fictional_script_skipped', 'fictional_script');
    } else if (
      wasPresented(fictional) &&
      fictionalOrder !== null &&
      presentedStorybooks.some(
        (condition) =>
          condition.presentationOrder !== null && condition.presentationOrder < fictionalOrder,
      )
    ) {
      report('fictional_script_not_first', 'fictional_script');
    }
  }

  const knownOrders = presented
    .map((condition) => condition.presentationOrder)
    .filter((order): order is number => order !== null);
  if (new Set(knownOrders).size !== knownOrders.length) {
    report('duplicate_presentation_order');
  }

  const [firstStorybook, secondStorybook] = presentedStorybooks;
  if (
    firstStorybook &&
    secondStorybook &&
    firstStorybook.storyId !== null &&
    firstStorybook.storyId === secondStorybook.storyId
  ) {
    report('story_repeated');
  }

  const observedOrder = deriveObservedOrder(own);
  if (
    observedOrder !== null &&
    session.assignedOrder !== null &&
    observedOrder !== session.assignedOrder
  ) {
    report('order_differs_from_assignment');
  }

  return deviations;
}

/** כל חריגות הפרוטוקול במערך הנתונים. */
export function collectProtocolDeviations(dataset: StudyDataset): ProtocolDeviation[] {
  return dataset.sessions.flatMap((session) =>
    detectProtocolDeviations(session, dataset.conditions, dataset.stories),
  );
}
