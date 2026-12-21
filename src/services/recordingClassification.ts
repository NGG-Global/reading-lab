import type {
  ClassificationDeviation,
  ClassificationStatus,
  DatasetChanges,
  ExperimentalCondition,
  IsoDate,
  PrintedLanguage,
  QualityFlag,
  Recording,
  StoryId,
  StudyDataset,
} from '../models';
import { recordedAtInstant } from '../utils/researchTime';
import { excludeArchived } from './archive';
import { deriveExperimentDate } from './experimentDate';
import { listClassificationTargets, QUALITY_FLAGS } from './recordingEditing';
import { isChild } from './participants';
import type { ValidationErrors } from './validationErrors';

/**
 * סקירת הסיווג הידנית של הקלטות (שלב 10B.1).
 *
 * הסוקר/ת צופה בווידאו של הקטע ומתעד/ת מה נראה בו: הספר ושפת ההדפסה. התיעוד נשמר
 * עם ההקלטה, בנפרד מהשיוך לתנאי. השיוך לתנאי נקבע רק כאשר תנאי אחד בדיוק של המפגש
 * תועד עם אותו ספר ואותה שפה; בכל מקרה אחר הסוקר/ת בוחר/ת את התנאי במפורש. שום
 * דבר אינו נגזר מסדר, ממשך או ממספר הקטעים.
 */

/** ארבע תוצאות הסקירה, בסדר התצוגה. */
export const CLASSIFICATION_STATUSES: readonly ClassificationStatus[] = [
  'pending',
  'verified',
  'test_clip',
  'cannot_determine',
];

/** ערך הבחירה של הספר בכתב המומצא. לספר זה אין רשומה בקטלוג הסיפורים. */
export const FICTIONAL_BOOK = 'fictional_script';

/** שפות ההדפסה של ספרי הסיפור. ההקראה בשני תנאי הקריאה המשותפת היא תמיד בעברית. */
export const STORYBOOK_LANGUAGES = ['hebrew', 'english'] as const;
export type StorybookLanguage = (typeof STORYBOOK_LANGUAGES)[number];

type ClassificationFields = Pick<
  Recording,
  'classificationStatus' | 'conditionId' | 'observedStoryId' | 'observedPrintedLanguage'
>;

/**
 * הכללים של מיגרציה 0009 (`recordings_classification_consistent`): קטע מאומת משויך
 * לתנאי ומתעד שפה, וסיפור רק כשהשפה אינה הכתב המומצא; קטע ממתין אינו מתעד תצפית;
 * קטע בדיקה וקטע שאי אפשר לקבוע אינם משויכים לתנאי ואינם מתעדים תצפית.
 */
export function isConsistentClassification(recording: ClassificationFields): boolean {
  switch (recording.classificationStatus) {
    case 'verified':
      return (
        recording.conditionId !== null &&
        recording.observedPrintedLanguage !== null &&
        (recording.observedPrintedLanguage === 'fictional_script') ===
          (recording.observedStoryId === null)
      );
    case 'pending':
      return recording.observedStoryId === null && recording.observedPrintedLanguage === null;
    case 'test_clip':
    case 'cannot_determine':
      return (
        recording.conditionId === null &&
        recording.observedStoryId === null &&
        recording.observedPrintedLanguage === null
      );
  }
}

/** מה שנראה בקטע: הספר (`null` – הספר בכתב המומצא) ושפת ההדפסה. */
export interface ClipObservation {
  storyId: StoryId | null;
  printedLanguage: PrintedLanguage;
}

/**
 * התנאי של המפגש שתועד עם אותו ספר ואותה שפה. `exact` – תנאי אחד בדיוק; `none` –
 * אף תנאי (חריגה מהפרוטוקול, או תנאי שלא תועד); `several` – יותר מאחד. בשני
 * המקרים האחרונים הסוקר/ת בוחר/ת במפורש.
 */
export type ConditionMatch =
  | { kind: 'exact'; condition: ExperimentalCondition }
  | { kind: 'none' }
  | { kind: 'several'; conditions: ExperimentalCondition[] };

export function matchObservedCondition(
  dataset: StudyDataset,
  recording: Recording,
  observation: ClipObservation,
): ConditionMatch {
  const matches = listClassificationTargets(dataset, recording).filter(
    (condition) =>
      condition.printedLanguage === observation.printedLanguage &&
      condition.storyId === observation.storyId,
  );
  const [first] = matches;
  if (matches.length === 1 && first) return { kind: 'exact', condition: first };
  if (matches.length === 0) return { kind: 'none' };
  return { kind: 'several', conditions: matches };
}

export function findClassificationDeviations(
  dataset: StudyDataset,
  recording: Recording,
): ClassificationDeviation[] {
  if (recording.classificationStatus !== 'verified' || recording.conditionId === null) return [];
  const condition = dataset.conditions.find((entry) => entry.id === recording.conditionId);
  if (!condition) return [];
  const deviations: ClassificationDeviation[] = [];
  const languageRecorded = condition.printedLanguage !== null;
  const storyRecorded = condition.type === 'fictional_script' || condition.storyId !== null;
  if (!languageRecorded || !storyRecorded) deviations.push('condition_not_documented');
  if (languageRecorded && condition.printedLanguage !== recording.observedPrintedLanguage) {
    deviations.push('printed_language_differs');
  }
  if (condition.storyId !== null && condition.storyId !== recording.observedStoryId) {
    deviations.push('story_differs');
  }
  if (
    condition.storyId === null &&
    condition.type === 'fictional_script' &&
    recording.observedStoryId !== null
  ) {
    deviations.push('story_differs');
  }
  return deviations;
}

/** מצב הטופס של סקירת הסיווג. מחרוזות, כמו בשאר הטפסים. */
export interface ClassificationDraft {
  status: ClassificationStatus;
  /** `''` – לא נבחר; `FICTIONAL_BOOK`; או מזהה סיפור בקטלוג. */
  book: string;
  /** שפת ההדפסה של ספר סיפור. בספר בכתב המומצא היא אינה נבחרת. */
  printedLanguage: '' | StorybookLanguage;
  /** בחירה מפורשת של תנאי, כשאין התאמה מדויקת אחת. `''` – לא נבחר. */
  conditionId: string;
  qualityFlags: QualityFlag[];
}

export function createClassificationDraft(recording: Recording): ClassificationDraft {
  const verified = recording.classificationStatus === 'verified';
  const language = recording.observedPrintedLanguage;
  return {
    status: recording.classificationStatus,
    book: !verified
      ? ''
      : language === 'fictional_script'
        ? FICTIONAL_BOOK
        : (recording.observedStoryId ?? ''),
    printedLanguage: verified && (language === 'hebrew' || language === 'english') ? language : '',
    conditionId: verified ? (recording.conditionId ?? '') : '',
    // סדר קבוע, כדי שסימון והסרה של אותו דגל לא ייראו כשינוי.
    qualityFlags: QUALITY_FLAGS.filter((flag) => recording.qualityFlags.includes(flag)),
  };
}

/** התצפית שבטופס, או `null` אם הספר או השפה טרם נבחרו. */
export function observationFromDraft(draft: ClassificationDraft): ClipObservation | null {
  if (draft.book === FICTIONAL_BOOK) return { storyId: null, printedLanguage: 'fictional_script' };
  if (draft.book === '' || draft.printedLanguage === '') return null;
  return { storyId: draft.book, printedLanguage: draft.printedLanguage };
}

/**
 * התנאי שאליו תשויך ההקלטה לפי הטופס: ההתאמה המדויקת, ואם אין – הבחירה המפורשת,
 * בתנאי שהיא שייכת למפגש של ההקלטה. `null` – אין עדיין תנאי.
 */
export function resolveDraftCondition(
  dataset: StudyDataset,
  recording: Recording,
  draft: ClassificationDraft,
): { observation: ClipObservation | null; match: ConditionMatch | null; conditionId: string | null } {
  const observation = observationFromDraft(draft);
  if (observation === null) return { observation, match: null, conditionId: null };
  const match = matchObservedCondition(dataset, recording, observation);
  if (match.kind === 'exact') return { observation, match, conditionId: match.condition.id };
  const chosen = listClassificationTargets(dataset, recording).some(
    (condition) => condition.id === draft.conditionId,
  );
  return { observation, match, conditionId: chosen ? draft.conditionId : null };
}

export function validateClassificationDraft(
  dataset: StudyDataset,
  recording: Recording,
  draft: ClassificationDraft,
): ValidationErrors {
  const errors: ValidationErrors = {};
  if (draft.status !== 'verified') return errors;
  if (draft.book === '') {
    errors.book = 'required';
    return errors;
  }
  if (draft.book !== FICTIONAL_BOOK && draft.printedLanguage === '') {
    errors.printedLanguage = 'required';
    return errors;
  }
  if (resolveDraftCondition(dataset, recording, draft).conditionId === null) {
    errors.conditionId = 'required';
  }
  return errors;
}

/** האם השמירה תחזיר קטע מאומת לממתינות (ותבטל את השיוך לתנאי). */
export function isReopening(recording: Recording, draft: ClassificationDraft): boolean {
  return recording.classificationStatus === 'verified' && draft.status === 'pending';
}

/**
 * בונה עדכון אחד של ההקלטה: תוצאת הסקירה, התצפית, השיוך לתנאי ודגלי האיכות יחד,
 * כך שהשמירה היא פעולה אחת עם גרסה אחת. שאר השדות (בקרת איכות, מיפוי, אזורי עניין,
 * משך ומועד ההתחלה) אינם משתנים, ולא נוצרת רשומת הקלטה חדשה.
 *
 * "ממתינה": קטע שאומת וחוזר לממתינות מאבד את השיוך לתנאי (החלטה מפורשת של
 * הסוקר/ת); קטע שכבר המתין שומר את השיוך שהיה לו, כדי ששמירת דגלים לא תמחק אותו.
 */
export function buildClassificationChanges(
  dataset: StudyDataset,
  recording: Recording,
  draft: ClassificationDraft,
): DatasetChanges {
  const qualityFlags = QUALITY_FLAGS.filter((flag) => draft.qualityFlags.includes(flag));
  const base = { ...recording, qualityFlags, classificationStatus: draft.status };
  switch (draft.status) {
    case 'verified': {
      const { observation, conditionId } = resolveDraftCondition(dataset, recording, draft);
      if (observation === null || conditionId === null) {
        throw new RangeError('A verified classification needs a book, a language and a condition');
      }
      return {
        recordings: [
          {
            ...base,
            conditionId,
            observedStoryId: observation.storyId,
            observedPrintedLanguage: observation.printedLanguage,
          },
        ],
      };
    }
    case 'pending':
      return {
        recordings: [
          {
            ...base,
            conditionId: isReopening(recording, draft) ? null : recording.conditionId,
            observedStoryId: null,
            observedPrintedLanguage: null,
          },
        ],
      };
    case 'test_clip':
    case 'cannot_determine':
      return {
        recordings: [
          { ...base, conditionId: null, observedStoryId: null, observedPrintedLanguage: null },
        ],
      };
  }
}

/* ---------- התור "ממתינות לסיווג" ---------- */

/** קטע בתור, עם ההקשר של הילד/ה והמפגש. */
export interface QueueClip {
  recording: Recording;
  /** המקום הכרונולוגי של הקטע במפגש (1, 2, ...), לפי מועד ההתחלה מ-Pupil Cloud. */
  positionInSession: number;
  /** מספר ההקלטות במפגש, בכל הסטטוסים. */
  sessionClipCount: number;
  /** `false` – מועד ההתחלה אינו ידוע, ולכן מקום הקטע אינו כרונולוגי. */
  startKnown: boolean;
}

/** קבוצה בתור: מפגש אחד של ילד/ה אחד/ת. */
export interface QueueGroup {
  sessionId: string;
  childId: string;
  participantCode: string;
  sessionSequence: number;
  experimentDate: IsoDate | null;
  clips: QueueClip[];
}

export interface ClassificationQueue {
  groups: QueueGroup[];
  /** מזהי ההקלטות בסדר התור, לניווט הבאה/הקודמת. */
  order: string[];
  /** מספר ההקלטות בכל סטטוס, בכל המחקר (לא רק בתצוגה). */
  counts: Record<ClassificationStatus, number>;
}

/**
 * הסדר בתוך מפגש: לפי מועד ההתחלה המקורי. קטע שמועדו אינו ידוע מוצב בסוף, בסדר שבו
 * הוא מופיע במערך הנתונים – לעולם לא לפי מזהה, שאינו מעיד על הסדר.
 */
export function sortRecordingsChronologically(recordings: readonly Recording[]): Recording[] {
  return recordings
    .map((recording, index) => ({ recording, index, instant: recordedAtInstant(recording.recordedAt) }))
    .sort((a, b) => {
      if (a.instant !== null && b.instant !== null && a.instant !== b.instant) {
        return a.instant - b.instant;
      }
      if (a.instant === null && b.instant !== null) return 1;
      if (a.instant !== null && b.instant === null) return -1;
      return a.index - b.index;
    })
    .map((entry) => entry.recording);
}

/**
 * בונה את התור לפי ילד/ה ומפגש, ללא נבדקים שהועברו לארכיון. `statuses` – הסטטוסים
 * המוצגים (ברירת המחדל: ממתינות בלבד). קבוצות מסודרות לפי קוד הנבדק/ת (כמחרוזת, ללא
 * פענוח) ומספר המפגש.
 */
export function buildClassificationQueue(
  source: StudyDataset,
  statuses: readonly ClassificationStatus[] = ['pending'],
): ClassificationQueue {
  const dataset = excludeArchived(source);
  const counts: Record<ClassificationStatus, number> = {
    pending: 0,
    verified: 0,
    test_clip: 0,
    cannot_determine: 0,
  };
  const children = new Map(dataset.participants.filter(isChild).map((child) => [child.id, child]));
  const bySession = new Map<string, Recording[]>();
  for (const recording of dataset.recordings) {
    const list = bySession.get(recording.sessionId) ?? [];
    list.push(recording);
    bySession.set(recording.sessionId, list);
  }

  const groups: QueueGroup[] = [];
  for (const session of dataset.sessions) {
    const child = children.get(session.childId);
    const recordings = bySession.get(session.id);
    if (!child || !recordings) continue;
    const ordered = sortRecordingsChronologically(recordings);
    const clips: QueueClip[] = [];
    ordered.forEach((recording, index) => {
      counts[recording.classificationStatus] += 1;
      if (!statuses.includes(recording.classificationStatus)) return;
      clips.push({
        recording,
        positionInSession: index + 1,
        sessionClipCount: ordered.length,
        startKnown: recordedAtInstant(recording.recordedAt) !== null,
      });
    });
    if (clips.length === 0) continue;
    groups.push({
      sessionId: session.id,
      childId: child.id,
      participantCode: child.code,
      sessionSequence: session.sequence,
      experimentDate: deriveExperimentDate(session, recordings).date,
      clips,
    });
  }
  groups.sort(
    (a, b) =>
      (a.participantCode < b.participantCode ? -1 : a.participantCode > b.participantCode ? 1 : 0) ||
      a.sessionSequence - b.sessionSequence,
  );
  return {
    groups,
    order: groups.flatMap((group) => group.clips.map((clip) => clip.recording.id)),
    counts,
  };
}

/**
 * הקטע הבא בתור אחרי `currentId`, לפי סדר התור לפני השמירה. אם הקטע הנוכחי כבר אינו
 * בתור (למשל לאחר שמירה), נבחר הקטע שאחריו ברשימה הקודמת שעדיין בתור.
 */
export function nextInQueue(
  previousOrder: readonly string[],
  currentOrder: readonly string[],
  currentId: string,
): string | null {
  const available = new Set(currentOrder);
  const start = previousOrder.indexOf(currentId);
  for (let index = start + 1; index < previousOrder.length; index += 1) {
    const id = previousOrder[index];
    if (id !== undefined && id !== currentId && available.has(id)) return id;
  }
  // אין קטע אחריו: הראשון שנותר בתור, אם יש.
  return currentOrder.find((id) => id !== currentId) ?? null;
}

/** הקטע הקודם בתור, או `null`. */
export function previousInQueue(order: readonly string[], currentId: string): string | null {
  const index = order.indexOf(currentId);
  return index > 0 ? (order[index - 1] ?? null) : null;
}
