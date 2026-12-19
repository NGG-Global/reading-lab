import type { IsoDate } from './common';

/**
 * כיוון התנועה הפיזית של הדף בדפדוף העצמאי הראשון, מנקודת המבט של הילד/ה
 * (השערה H3). זהו קידוד גולמי של צופה אנושי; הערך הנגזר `hebrew_consistent`
 * מחושב ממנו לפי מוסכמה בעלת גרסה, ולעולם אינו מוזן ידנית.
 *
 * `not_reviewed` אינו נשמר: תנאי שאין לו קידוד פעיל הוא "טרם קודד".
 * `assisted` משמש רק בגרסת קידוד 1; מגרסה 2 הסיוע נשמר בשדה נפרד (`assistance`)
 * והכיוון הפיזי נשמר גם כשהפעולה נעשתה בסיוע.
 */
export type PageTurnDirection = 'left_to_right' | 'right_to_left' | 'no_turn' | 'assisted' | 'unclear';

/** האם הספר הוצג לילד/ה כשהוא פתוח באמצע. `unknown` – לא תועד. */
export type OpenAtMiddle = 'yes' | 'no' | 'unknown';

/** האם הקטע מתעד את תחילת ההצגה של הספר, כך שהפעולה שנצפתה היא הראשונה. */
export type StartCaptured = 'yes' | 'no' | 'unknown';

/** מי הפך את הדף בפעולה שנצפתה: הילד/ה לבד, בסיוע, או שלא ניתן לקבוע. */
export type TurnAssistance = 'independent' | 'assisted' | 'unknown';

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
  /**
   * מועד האירוע במילישניות מתחילת קובץ הווידאו של ההקלטה (זמן הנגן, לא חותמת
   * זמן של משקפי המעקב, ולא ברמת דיוק של פריים). `null` – לא זוהה או לא תועד.
   */
  firstTurnTimeMs: number | null;
  /** האם תחילת ההצגה צולמה. `null` – קידוד בגרסה 1, שלא תיעדה זאת. */
  startCaptured: StartCaptured | null;
  /** סיוע בפעולה שנצפתה. `null` – קידוד בגרסה 1 (הסיוע נשמר שם ככיוון `assisted`). */
  assistance: TurnAssistance | null;
  /**
   * קוד החוקר/ת שקודד/ה. מגרסה 2 – החוקר/ת המחובר/ת בלבד; מסד הנתונים דוחה
   * קוד של חבר/ת צוות אחר/ת.
   */
  coderId: string;
  /** גרסת סכמת הקידוד והמוסכמה שלפיה קודד. נקבעת ביצירה ואינה משתנה. */
  codingVersion: string;
  /** התאריך שבו בוצע הקידוד. */
  codedOn: IsoDate;
  /**
   * מועד הסקירה האחרונה (RFC 3339), כפי שנקבע בשמירה. במסד הנתונים נקבע בשרת.
   * `null` – קידוד שנשמר לפני מיגרציה 0010.
   */
  reviewedAt: string | null;
  /** תאריך ההעברה לארכיון. `null` – הקידוד פעיל. */
  archivedOn: IsoDate | null;
}
