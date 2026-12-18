import type { InterruptionReason, ParticipationStatus } from './common';
import type { ConditionType, PrintedLanguage, StoryId } from './protocol';

/**
 * תנאי ניסוי בתוך מפגש. לכל מפגש קיימות שלוש רשומות – אחת לכל תנאי צפוי –
 * גם כאשר התנאי לא הוצג ואין הקלטה.
 *
 * `type` מציין את התנאי הצפוי לפי מערך המחקר. שאר השדות מתעדים את מה שנצפה
 * בפועל ונשמרים כפי שתועדו, גם אם הם חורגים מהפרוטוקול.
 */
export interface ExperimentalCondition {
  /** מזהה תנאי, למשל RL-X-0093. */
  id: string;
  sessionId: string;
  type: ConditionType;
  /** הסיפור שהוצג בפועל. `null` – לא תועד, או שלא הוגדר סיפור לתנאי. */
  storyId: StoryId | null;
  /** שפת ההדפסה של הספר שהוצג בפועל. `null` – לא תועד. */
  printedLanguage: PrintedLanguage | null;
  /** מיקום התנאי ברצף ההצגה בפועל (1–3). `null` – לא תועד או לא הוצג. */
  presentationOrder: number | null;
  participation: ParticipationStatus;
  /** מספר הכפולות שהוצגו. `0` – ידוע שלא הוצגה אף כפולה; `null` – לא ידוע. */
  spreadsPresented: number | null;
  interruptionReason: InterruptionReason | null;
}
