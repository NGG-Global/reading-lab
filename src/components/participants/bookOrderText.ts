import type { CounterbalancingOrder, Story } from '../../models';
import { getPlannedSequence } from '../../services/studyProtocol';
import { PRINTED_LANGUAGE_LABELS } from '../../utils/labels';

/** הספר הראשון בכל מפגש, בכל ארבעת הסדרים. */
export const FICTIONAL_SCRIPT_STEP = 'ספר בכתב מומצא (ג׳יבריש), פתוח באמצע';

function storyTitle(stories: readonly Story[], storyId: string): string {
  return stories.find((story) => story.id === storyId)?.titleHe ?? storyId;
}

/**
 * שלושת הספרים של סדר איזון, לפי מקומם ברצף: הכתב המומצא, ספר סיפור בשפה אחת,
 * והספר האחר בשפה האחרת. האות (A–D) היא קוד בלבד ואינה מתארת את הרצף.
 */
export function bookOrderSteps(
  order: CounterbalancingOrder,
  stories: readonly Story[],
): [string, string, string] {
  const [first, second, third] = getPlannedSequence(order).map((planned) =>
    planned.storyId === null
      ? FICTIONAL_SCRIPT_STEP
      : `${storyTitle(stories, planned.storyId)} · ${PRINTED_LANGUAGE_LABELS[planned.printedLanguage]}`,
  );
  return [first ?? FICTIONAL_SCRIPT_STEP, second ?? '', third ?? ''];
}

/** הרצף המלא בשורה אחת, למשל "ספר בכתב מומצא … ← לא משנה מה · עברית ← …". */
export function bookOrderText(order: CounterbalancingOrder, stories: readonly Story[]): string {
  return bookOrderSteps(order, stories).join(' ← ');
}
