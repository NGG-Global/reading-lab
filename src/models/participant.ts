import type { IsoDate } from './common';

/**
 * הילד/ה הוא/היא הנבדק/ת במחקר. ההורה המלווה מתועד כרשומה נלווית בלבד,
 * ולעולם אינו נספר כילד/ה.
 */
export type ParticipantRole = 'child' | 'caregiver';

/** סטטוס הרישום למחקר. */
export type ParticipantStatus = 'registered' | 'active' | 'completed' | 'withdrawn';

export type Sex = 'male' | 'female' | 'unknown';

/** חשיפה לשפה אחת. */
export interface LanguageExposure {
  /** קוד שפה לפי ISO 639-1, למשל `he`, `en`, `ru`. */
  language: string;
  /** אחוז החשיפה המשוער (0–100). `null` – לא דווח; אין לפרש כאפס. */
  percent: number | null;
}

interface ParticipantBase {
  /** מזהה פנימי ייחודי, למשל RL-C-014. אינו קוד המחקר של הנבדק. */
  id: string;
  /** קוד הצמד: ילד/ה אחד/ת וההורה המלווה אותו/ה. */
  dyadId: string;
  /** מזהה משפחה משותף לתאומים ולאחים. `null` – לא הוגדר. */
  familyId: string | null;
  /** סטטוס הרישום. */
  status: ParticipantStatus;
  /** תאריך הרישום למחקר. `null` – לא תועד (למשל ברשומה שיובאה מקובץ ללא תאריך). */
  registeredOn: IsoDate | null;
  /**
   * תאריך ההעברה לארכיון. `null` – הרשומה פעילה.
   * רשומה בארכיון נשמרת במלואה, אך אינה נכללת במדדי הסיכום.
   */
  archivedOn: IsoDate | null;
}

/**
 * ילד/ה – הנבדק/ת במחקר.
 * המודל אינו כולל שדות מזהים (שם, תאריך לידה, טלפון, כתובת וכדומה).
 */
export interface ChildParticipant extends ParticipantBase {
  role: 'child';
  /**
   * קוד הנבדק במחקר. נשמר כמחרוזת כפי שהוזן, כדי לשמר אפסים מובילים
   * וסיומות אות (למשל `007`, `012A`).
   */
  code: string;
  sex: Sex;
  /** רשימה ריקה – לא דווח מידע על חשיפה לשפות. */
  languageExposure: LanguageExposure[];
}

/**
 * ההורה המלווה של צמד. זוהי רשומת תפקיד בתוך הצמד ולא זהות של אדם:
 * הורה לתאומים מופיע/ה פעם אחת בכל צמד, והקישור ביניהם הוא `familyId`.
 */
export interface CaregiverParticipant extends ParticipantBase {
  role: 'caregiver';
}

export type Participant = ChildParticipant | CaregiverParticipant;
