import type { IsoDate } from './common';

/**
 * כיוון התנועה הפיזית של הדף בדפדוף העצמאי הראשון, מנקודת המבט של הילד/ה
 * (השערה H3). זהו קידוד גולמי של צופה אנושי; הערך הנגזר `hebrew_consistent`
 * מחושב ממנו לפי מוסכמה בעלת גרסה, ולעולם אינו מוזן ידנית.
 *
 * `not_reviewed` אינו נשמר: תנאי שאין לו קידוד פעיל הוא "טרם קודד".
 */
export type PageTurnDirection = 'left_to_right' | 'right_to_left' | 'no_turn' | 'assisted' | 'unclear';

/** האם הספר הוצג לילד/ה כשהוא פתוח באמצע. `unknown` – לא תועד. */
export type OpenAtMiddle = 'yes' | 'no' | 'unknown';

/**
 * קידוד אחד של הדפדוף העצמאי הראשון בתנאי הכתב המומצא.
 *
 * קידוד נוסף (למשל של מקודד/ת שני/ה) הוא רשומה חדשה ואינו דורס קידוד קיים.
 * קידוד שהוסר מועבר לארכיון ונשאר במערך הנתונים.
 */
export interface PageTurnCoding {
  /** מזהה קידוד, למשל RL-PT-001. */
  id: string;
  /** תנאי הכתב המומצא (`fictional_script`) של המפגש שקודד. */
  conditionId: string;
  /**
   * ההקלטה שבה זוהה האירוע. `null` – לא צוינה (למשל כשלא היה דפדוף).
   * מועד האירוע נמדד מתחילת ההקלטה הזו.
   */
  recordingId: string | null;
  direction: PageTurnDirection;
  presentedOpenAtMiddle: OpenAtMiddle;
  /** מועד האירוע במילישניות מתחילת ההקלטה. `null` – לא זוהה או לא תועד. */
  firstTurnTimeMs: number | null;
  /** קוד החוקר/ת שקודד/ה. */
  coderId: string;
  /** גרסת סכמת הקידוד והמוסכמה שלפיה קודד. נקבעת ביצירה ואינה משתנה. */
  codingVersion: string;
  /** התאריך שבו בוצע הקידוד. */
  codedOn: IsoDate;
  /** תאריך ההעברה לארכיון. `null` – הקידוד פעיל. */
  archivedOn: IsoDate | null;
}
