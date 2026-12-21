import type { IsoDate, Recording, Session, StudyDataset } from '../models';
import { researchLocalTime } from '../utils/researchTime';

/**
 * מקור תאריך הניסוי המוצג:
 * - `recording` – התאריך המקומי (ירושלים) של ההקלטה המוקדמת של המפגש;
 * - `stored` – אין הקלטה עם מועד ידוע, ובמפגש שמור תאריך שהוזן בעבר (לא אומת בהקלטה);
 * - `none` – אין הקלטה עם מועד ידוע ואין תאריך שמור.
 */
export type ExperimentDateSource = 'recording' | 'stored' | 'none';

export interface ExperimentDate {
  /** תאריך הניסוי. `null` – עדיין לא קושרה הקלטה עם מועד ידוע, ואין תאריך שמור. */
  date: IsoDate | null;
  source: ExperimentDateSource;
  /** התאריכים המקומיים של הקלטות המפגש, ממוינים וללא כפילויות. */
  recordingDates: IsoDate[];
  /** התאריך השמור ברשומת המפגש. */
  storedDate: IsoDate | null;
  /** יש תאריך שמור, והוא שונה מתאריך ההקלטה המוקדמת. */
  storedDiffers: boolean;
}

/**
 * תאריך הניסוי הוא תאריך ההקלטה: כל ניסוי מתקיים במפגש אחד, ותאריכו נגזר מהמועד
 * שבו התחילה ההקלטה המוקדמת שלו (`recordedAt`, בשעון ירושלים). התאריך אינו מוזן ידנית;
 * תאריך שהוזן בעבר מוצג רק כל עוד אין הקלטה עם מועד ידוע, ומסומן ככזה.
 */
export function deriveExperimentDate(
  session: Pick<Session, 'id' | 'experimentDate'>,
  recordings: readonly Recording[],
): ExperimentDate {
  const dates = new Set<IsoDate>();
  for (const recording of recordings) {
    if (recording.sessionId !== session.id) continue;
    const local = researchLocalTime(recording.recordedAt);
    if (local) dates.add(local.date);
  }
  const recordingDates = [...dates].sort();
  const [earliest] = recordingDates;
  const storedDate = session.experimentDate;
  if (earliest !== undefined) {
    return {
      date: earliest,
      source: 'recording',
      recordingDates,
      storedDate,
      storedDiffers: storedDate !== null && storedDate !== earliest,
    };
  }
  return {
    date: storedDate,
    source: storedDate === null ? 'none' : 'stored',
    recordingDates,
    storedDate,
    storedDiffers: false,
  };
}

/** תאריך הניסוי של כל מפגש במערך הנתונים, לפי מזהה המפגש. */
export function buildExperimentDates(
  dataset: Pick<StudyDataset, 'sessions' | 'recordings'>,
): Map<string, ExperimentDate> {
  const bySession = new Map<string, Recording[]>();
  for (const recording of dataset.recordings) {
    const list = bySession.get(recording.sessionId);
    if (list) list.push(recording);
    else bySession.set(recording.sessionId, [recording]);
  }
  return new Map(
    dataset.sessions.map((session) => [
      session.id,
      deriveExperimentDate(session, bySession.get(session.id) ?? []),
    ]),
  );
}
