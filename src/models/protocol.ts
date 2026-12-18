/** מזהה ספר בקטלוג ספרי המחקר, למשל `no_matter_what`. */
export type StoryId = string;

/**
 * ספר סיפור במחקר. זהות הסיפור נפרדת משפת ההדפסה:
 * אותו סיפור מוצג לחלק מהילדים בעברית ולאחרים באנגלית.
 */
export interface Story {
  id: StoryId;
  /** שם התצוגה בעברית. */
  titleHe: string;
  /** שם התצוגה באנגלית. ניתן לשינוי – אין להסתמך עליו כמזהה. */
  titleEn: string;
}

/**
 * שלושת תנאי הניסוי הצפויים בכל מפגש:
 * `fictional_script` – עיון עצמאי בספר בכתב מומצא;
 * `hebrew` / `english` – קריאה משותפת בספר המודפס בעברית / באנגלית (ההקראה תמיד בעברית).
 */
export type ConditionType = 'fictional_script' | 'hebrew' | 'english';

/** שפת ההדפסה של הספר שהוצג בפועל. */
export type PrintedLanguage = 'fictional_script' | 'hebrew' | 'english';

/**
 * סדר האיזון (counterbalancing) של שני ספרי הסיפור. הספר בכתב המומצא תמיד ראשון.
 * A: "לא משנה מה" בעברית ואחריו הספר השני באנגלית.
 * B: "לא משנה מה" באנגלית ואחריו הספר השני בעברית.
 * C: הספר השני בעברית ואחריו "לא משנה מה" באנגלית.
 * D: הספר השני באנגלית ואחריו "לא משנה מה" בעברית.
 */
export type CounterbalancingOrder = 'A' | 'B' | 'C' | 'D';
