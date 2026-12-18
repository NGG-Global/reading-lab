import type {
  ConditionType,
  CounterbalancingOrder,
  PrintedLanguage,
  Story,
  StoryId,
} from '../models';

/** מזהי שני ספרי הסיפור. המזהים קבועים; שמות התצוגה ניתנים לשינוי בקטלוג. */
export const STORY_IDS = {
  noMatterWhat: 'no_matter_what',
  secondStory: 'best_hug',
} as const;

/** שם התצוגה באנגלית של הספר השני הוא זמני וניתן להחלפה (ראו `createStoryCatalogue`). */
export const DEFAULT_SECOND_STORY_TITLE_EN = 'The Best Hug';

export interface StoryCatalogueOptions {
  secondStoryTitleEn?: string;
}

/** קטלוג ספרי הסיפור של המחקר. */
export function createStoryCatalogue(options: StoryCatalogueOptions = {}): Story[] {
  return [
    { id: STORY_IDS.noMatterWhat, titleHe: 'לא משנה מה', titleEn: 'No Matter What' },
    {
      id: STORY_IDS.secondStory,
      titleHe: 'החיבוק הכי שווה',
      titleEn: options.secondStoryTitleEn ?? DEFAULT_SECOND_STORY_TITLE_EN,
    },
  ];
}

/** מחזיר קטלוג חדש שבו שונה שם התצוגה באנגלית של ספר אחד. המזהה אינו משתנה. */
export function renameStory(stories: readonly Story[], id: StoryId, titleEn: string): Story[] {
  return stories.map((story) => (story.id === id ? { ...story, titleEn } : story));
}

/** שלושת תנאי הניסוי הצפויים בכל מפגש. */
export const CONDITION_TYPES: readonly ConditionType[] = ['fictional_script', 'hebrew', 'english'];

export const COUNTERBALANCING_ORDERS: readonly CounterbalancingOrder[] = ['A', 'B', 'C', 'D'];

/** ההקראה בשני תנאי הקריאה המשותפת היא תמיד בעברית, בלי קשר לשפת ההדפסה. */
export const SHARED_READING_NARRATION_LANGUAGE = 'hebrew';

export interface PlannedCondition {
  type: ConditionType;
  /** `null` בתנאי הכתב המומצא – זהות הספר בתנאי זה טרם הוגדרה בקטלוג. */
  storyId: StoryId | null;
  printedLanguage: PrintedLanguage;
  presentationOrder: number;
}

type StorybookSlot = readonly [storyId: StoryId, printedLanguage: 'hebrew' | 'english'];

const STORYBOOK_ORDERS: Record<CounterbalancingOrder, readonly [StorybookSlot, StorybookSlot]> = {
  A: [
    [STORY_IDS.noMatterWhat, 'hebrew'],
    [STORY_IDS.secondStory, 'english'],
  ],
  B: [
    [STORY_IDS.noMatterWhat, 'english'],
    [STORY_IDS.secondStory, 'hebrew'],
  ],
  C: [
    [STORY_IDS.secondStory, 'hebrew'],
    [STORY_IDS.noMatterWhat, 'english'],
  ],
  D: [
    [STORY_IDS.secondStory, 'english'],
    [STORY_IDS.noMatterWhat, 'hebrew'],
  ],
};

/** רצף ההצגה המתוכנן לסדר איזון נתון: הכתב המומצא ראשון, ואחריו שני ספרי הסיפור. */
export function getPlannedSequence(order: CounterbalancingOrder): PlannedCondition[] {
  const storybooks = STORYBOOK_ORDERS[order].map(
    ([storyId, printedLanguage], index): PlannedCondition => ({
      type: printedLanguage,
      storyId,
      printedLanguage,
      presentationOrder: index + 2,
    }),
  );
  return [
    {
      type: 'fictional_script',
      storyId: null,
      printedLanguage: 'fictional_script',
      presentationOrder: 1,
    },
    ...storybooks,
  ];
}

/** סדר האיזון שנקבע על ידי ספר הסיפור הראשון שהוצג, או `null` אם הצירוף אינו מוכר. */
export function findOrderByFirstStorybook(
  storyId: StoryId,
  printedLanguage: PrintedLanguage,
): CounterbalancingOrder | null {
  return (
    COUNTERBALANCING_ORDERS.find((order) => {
      const [first] = STORYBOOK_ORDERS[order];
      return first[0] === storyId && first[1] === printedLanguage;
    }) ?? null
  );
}
