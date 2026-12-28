import type { Recording, StudyDataset } from '../models';
import type { ReadTextFileResult } from '../utils/files';
import { excludeArchived } from './archive';

/*
 * בחירת וידאו סצנה במקבץ (שלב 15), חלופה מקומית לניגון מרחוק מ-Pupil Cloud.
 *
 * הצוות מוריד מ-Pupil Cloud את ההקלטות בפורמט "Timeseries Data + Scene Video" ובוחר את
 * התיקייה במכשיר. לפי התיעוד הרשמי, בייצוא תיקייה לכל הקלטה, ובה `info.json` (עם
 * `recording_id` ו-`duration` בננו-שניות) ווידאו הסצנה בשם
 * `<beginning of section ID>_<section start time>-<section end time>.mp4`
 * (https://docs.pupil-labs.com/neon/data-collection/data-format/, נבדק ב-20.12.2026).
 *
 * השיוך להקלטה נעשה לפי התוכן בלבד: `recording_id` שבקובץ `info.json` מול מזהה Pupil Cloud
 * שנשמר להקלטה במחקר. שם התיקייה (שכולל את שם ההקלטה) אינו נקרא, אינו מוצג ואינו
 * נשמר; הנתיב משמש רק לקיבוץ קבצים לפי תיקייה. מ-`info.json` נקראים שני שדות בלבד, וכל
 * השאר (שם הנבדק, נתוני תבנית, מזהי מכשיר) נזרק מיד. קובצי הווידאו אינם נקראים כלל: רק
 * הידית שלהם נשמרת בזיכרון, והנגן יוצר מהם כתובת `blob:` זמנית בזמן הצפייה.
 */

/**
 * הפער המרבי (בשניות) בין משך הווידאו, או המשך שב-`info.json`, למשך ההקלטה שתועד, שמעבר לו
 * מוצגת אזהרה ונדרש אישור ידני של השיוך. ערך זמני: וידאו הסצנה עשוי להתחיל מעט אחרי
 * תחילת ההקלטה.
 */
export const VIDEO_DURATION_TOLERANCE_SECONDS = 2;

/** מספר הקבצים המרבי בבחירה אחת. בחירה גדולה יותר נדחית ודבר אינו נקרא. */
export const MAX_SCENE_BATCH_ENTRIES = 50_000;
/** מספר תיקיות ההקלטה המרבי בבחירה אחת, כמגבלת ההקלטות בפרויקט. */
export const MAX_SCENE_BATCH_FOLDERS = 2_000;
/** הגודל המרבי של `info.json`. קובץ גדול יותר אינו נקרא. */
export const MAX_RECORDING_INFO_BYTES = 1_048_576;

const INFO_FILE_NAME = 'info.json';
/** שם וידאו הסצנה המתועד. קובץ MP4 בשם אחר (למשל וידאו העין בפורמט המקורי) לעולם אינו נבחר. */
// התיעוד אינו מפרט את יחידת הזמן. בייצואים שפורסמו הזמנים הם שניות עשרוניות (`_0.0-8.235.mp4`).
const SCENE_VIDEO_NAME = /^([0-9a-f]+(?:-[0-9a-f]+)*)_([0-9]+(?:\.[0-9]+)?)-([0-9]+(?:\.[0-9]+)?)\.mp4$/i;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NS_PER_SECOND = 1_000_000_000;
const READ_CONCURRENCY = 8;

/** קובץ מהבחירה, כפי שהדפדפן מסר אותו. */
export interface SceneBatchEntry<H> {
  /** הנתיב היחסי (`webkitRelativePath`). משמש רק לקיבוץ לפי תיקייה; אינו מוצג ואינו נשמר. */
  path: string;
  size: number;
  /** ידית הקובץ, בזיכרון בלבד. */
  handle: H;
  /** קריאת הקובץ כטקסט. נקראת עבור `info.json` בלבד. */
  readText: (maxBytes: number) => Promise<ReadTextFileResult>;
}

/** השדות היחידים שנקראים מ-`info.json`. */
export interface RecordingInfo {
  /** מזהה ההקלטה ב-Pupil Cloud, באותיות קטנות. */
  recordingId: string;
  /** משך ההקלטה בננו-שניות, או `null` כשאינו מספר שלם תקין. */
  durationNs: number | null;
}

/** קובץ וידאו סצנה בשם המתועד. השם מוצג במסך בלבד: קידומת המקטע וזמניו, בלי שם ההקלטה. */
export interface SceneVideoFile<H> {
  name: string;
  size: number;
  handle: H;
}

/** תיקיית הקלטה שזוהתה: `info.json` תקין וקובץ וידאו סצנה אחד לפחות. */
export interface SceneVideoFolder<H> {
  recordingId: string;
  durationNs: number | null;
  /** לפי זמן תחילת המקטע שבשם הקובץ. */
  videos: SceneVideoFile<H>[];
}

export interface SceneBatchCounts {
  /** הקבצים שנבחרו. */
  files: number;
  /** תיקיות שיש בהן `info.json`. */
  infoFolders: number;
  /** `info.json` גדול מהמותר. */
  infoTooLarge: number;
  /** `info.json` שלא ניתן היה לקרוא (קריאה נכשלה או קידוד שאינו UTF-8). */
  infoUnreadable: number;
  /** `info.json` שאינו JSON או שאין בו מזהה הקלטה תקין. */
  infoInvalid: number;
  /**
   * תיקיות שיש בהן יותר מקובץ `info.json` אחד (למשל באותיות גדולות וקטנות). אין דרך לדעת לאיזו
   * הקלטה שייך הווידאו שבהן, ולכן אף אחד מהקבצים אינו נקרא והווידאו אינו משויך.
   */
  infoDuplicate: number;
  /** תיקיות עם `info.json` תקין ובלי וידאו סצנה בשם המתועד. */
  noSceneVideo: number;
  /** קובצי וידאו סצנה בתיקייה שאין בה `info.json`: אין דרך לאמת לאיזו הקלטה הם שייכים. */
  videosWithoutInfo: number;
  /** קובצי MP4 בשם שאינו השם המתועד של וידאו הסצנה. לא נבחרים לעולם. */
  ignoredVideos: number;
}

export type SceneBatchIssue = 'too_many_entries' | 'too_many_folders' | 'nothing_recognised';

export interface SceneVideoBatch<H> {
  folders: SceneVideoFolder<H>[];
  counts: SceneBatchCounts;
  /** בעיה שבגללה דבר לא נקרא, או שלא זוהה דבר. */
  issue: SceneBatchIssue | null;
}

function emptyCounts(files: number): SceneBatchCounts {
  return {
    files,
    infoFolders: 0,
    infoTooLarge: 0,
    infoUnreadable: 0,
    infoInvalid: 0,
    infoDuplicate: 0,
    noSceneVideo: 0,
    videosWithoutInfo: 0,
    ignoredVideos: 0,
  };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * קורא את מזהה ההקלטה ואת משכה מתוכן `info.json`. כל שדה אחר נזרק. `null` כשהתוכן אינו
 * אובייקט JSON או שאין בו `recording_id` בתבנית UUID.
 */
export function parseRecordingInfo(text: string): RecordingInfo | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isPlainObject(parsed)) return null;
  const id = parsed.recording_id;
  if (typeof id !== 'string' || !UUID.test(id)) return null;
  const duration = parsed.duration;
  // משך הקלטה בננו-שניות קטן בהרבה מ-2^53, ולכן מספר שלם בטוח מדויק כאן.
  const durationNs = typeof duration === 'number' && Number.isSafeInteger(duration) && duration >= 0 ? duration : null;
  return { recordingId: id.toLowerCase(), durationNs };
}

/** האם שם הקובץ הוא השם המתועד של וידאו סצנה בייצוא "Timeseries Data + Scene Video". */
export function isDocumentedSceneVideoName(name: string): boolean {
  return SCENE_VIDEO_NAME.test(name);
}

/** זמן ההתחלה כמספר שלם מדויק, בתשע ספרות אחרי הנקודה. */
function sectionStart(name: string): bigint | null {
  const start = SCENE_VIDEO_NAME.exec(name)?.[2];
  if (start === undefined) return null;
  const [whole = '0', fraction = ''] = start.split('.');
  return BigInt(whole + fraction.slice(0, 9).padEnd(9, '0'));
}

function compareVideos<H>(a: SceneVideoFile<H>, b: SceneVideoFile<H>): number {
  const startA = sectionStart(a.name);
  const startB = sectionStart(b.name);
  if (startA !== null && startB !== null && startA !== startB) return startA < startB ? -1 : 1;
  if (a.name === b.name) return 0;
  return a.name < b.name ? -1 : 1;
}

function splitPath(path: string): { folder: string; name: string } {
  const normalised = path.replaceAll('\\', '/');
  const cut = normalised.lastIndexOf('/');
  return cut < 0 ? { folder: '', name: normalised } : { folder: normalised.slice(0, cut), name: normalised.slice(cut + 1) };
}

interface FolderFiles<H> {
  info: SceneBatchEntry<H> | null;
  /** מספר קובצי `info.json` בתיקייה. רק תיקייה עם קובץ אחד בדיוק משמשת לשיוך. */
  infoCount: number;
  videos: SceneVideoFile<H>[];
}

async function mapWithConcurrency<T, R>(items: readonly T[], limit: number, task: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next;
      next += 1;
      const item = items[index] as T;
      results[index] = await task(item);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

/**
 * מקבץ את הקבצים שנבחרו לפי תיקייה, קורא את `info.json` של כל תיקייה ומאתר את וידאו
 * הסצנה בשם המתועד. פונקציה טהורה מעבר לקריאת `info.json`: אינה יוצרת כתובות, אינה שומרת
 * ואינה שולחת דבר.
 */
export async function readSceneVideoBatch<H>(entries: readonly SceneBatchEntry<H>[]): Promise<SceneVideoBatch<H>> {
  const counts = emptyCounts(entries.length);
  if (entries.length > MAX_SCENE_BATCH_ENTRIES) return { folders: [], counts, issue: 'too_many_entries' };

  const byFolder = new Map<string, FolderFiles<H>>();
  for (const entry of entries) {
    const { folder, name } = splitPath(entry.path);
    let files = byFolder.get(folder);
    if (!files) {
      files = { info: null, infoCount: 0, videos: [] };
      byFolder.set(folder, files);
    }
    if (name.toLowerCase() === INFO_FILE_NAME) {
      files.info = entry;
      files.infoCount += 1;
    } else if (isDocumentedSceneVideoName(name)) {
      files.videos.push({ name, size: entry.size, handle: entry.handle });
    } else if (name.toLowerCase().endsWith('.mp4')) {
      counts.ignoredVideos += 1;
    }
  }

  const withInfo = [...byFolder.values()].filter((files) => files.infoCount === 1);
  counts.infoFolders = withInfo.length;
  for (const files of byFolder.values()) {
    if (files.infoCount === 0) counts.videosWithoutInfo += files.videos.length;
    else if (files.infoCount > 1) counts.infoDuplicate += 1;
  }
  if (withInfo.length + counts.infoDuplicate > MAX_SCENE_BATCH_FOLDERS) {
    return { folders: [], counts, issue: 'too_many_folders' };
  }

  const read = await mapWithConcurrency(withInfo, READ_CONCURRENCY, async (files) => {
    const info = files.info;
    if (info === null) return null;
    const text = await info.readText(MAX_RECORDING_INFO_BYTES);
    return { files, text };
  });

  const folders: SceneVideoFolder<H>[] = [];
  for (const result of read) {
    if (result === null) continue;
    const { files, text } = result;
    if (!text.ok) {
      if (text.error === 'too_large') counts.infoTooLarge += 1;
      else counts.infoUnreadable += 1;
      continue;
    }
    const info = parseRecordingInfo(text.text);
    if (info === null) {
      counts.infoInvalid += 1;
      continue;
    }
    if (files.videos.length === 0) {
      counts.noSceneVideo += 1;
      continue;
    }
    folders.push({ ...info, videos: [...files.videos].sort(compareVideos) });
  }

  const recognised = counts.infoFolders > 0 || counts.videosWithoutInfo > 0 || counts.infoDuplicate > 0;
  return { folders, counts, issue: recognised ? null : 'nothing_recognised' };
}

/** וידאו סצנה ששויך להקלטה של המחקר לפי מזהה ההקלטה שב-`info.json`. */
export interface SceneVideoMatch<H> {
  /** המזהה הפנימי של ההקלטה במחקר. */
  recordingId: string;
  videos: SceneVideoFile<H>[];
  /** המשך שב-`info.json`, בשניות, או `null`. */
  infoDurationSeconds: number | null;
  /** המשך שב-`info.json` שונה מהמשך שתועד להקלטה ביותר מהסף. */
  durationMismatch: boolean;
}

export interface SceneMatchSummary {
  /** הקלטות במחקר שנמצא להן וידאו. */
  matched: number;
  /** תיקיות של הקלטות שאינן בין ההקלטות הפעילות של המחקר (מחקר אחר, פרויקט אחר, טרם סונכרנו, או של ילד/ה בארכיון). */
  notInStudy: number;
  /** הקלטות שכמה תיקיות מצביעות עליהן, או שמזהה ה-Pupil Cloud שלהן משותף לכמה רשומות. לא שויכו. */
  ambiguous: number;
}

export interface SceneMatchResult<H> {
  matches: ReadonlyMap<string, SceneVideoMatch<H>>;
  summary: SceneMatchSummary;
}

/**
 * משייך את תיקיות הייצוא להקלטות הפעילות של המחקר, לפי זהות מדויקת של מזהה Pupil Cloud
 * (ללא תלות באותיות גדולות וקטנות). שום שיוך אינו נגזר משם קובץ, משם תיקייה, ממשך או
 * מסדר. מזהה שמופיע בכמה תיקיות, או שמשותף לכמה הקלטות, אינו משויך כלל.
 */
export function matchSceneVideos<H>(batch: SceneVideoBatch<H>, dataset: StudyDataset): SceneMatchResult<H> {
  const byCloudId = new Map<string, Recording[]>();
  for (const recording of excludeArchived(dataset).recordings) {
    if (recording.pupilCloudId === null) continue;
    const key = recording.pupilCloudId.toLowerCase();
    byCloudId.set(key, [...(byCloudId.get(key) ?? []), recording]);
  }
  const foldersById = new Map<string, SceneVideoFolder<H>[]>();
  for (const folder of batch.folders) {
    foldersById.set(folder.recordingId, [...(foldersById.get(folder.recordingId) ?? []), folder]);
  }

  const matches = new Map<string, SceneVideoMatch<H>>();
  const summary: SceneMatchSummary = { matched: 0, notInStudy: 0, ambiguous: 0 };
  for (const [cloudId, folders] of foldersById) {
    const candidates = byCloudId.get(cloudId) ?? [];
    if (candidates.length === 0) {
      summary.notInStudy += folders.length;
      continue;
    }
    const [folder] = folders;
    const [recording] = candidates;
    if (folders.length > 1 || candidates.length > 1 || !folder || !recording) {
      summary.ambiguous += 1;
      continue;
    }
    const infoDurationSeconds = folder.durationNs === null ? null : folder.durationNs / NS_PER_SECOND;
    const durationMismatch =
      infoDurationSeconds !== null &&
      recording.durationSeconds !== null &&
      Math.abs(infoDurationSeconds - recording.durationSeconds) > VIDEO_DURATION_TOLERANCE_SECONDS;
    matches.set(recording.id, { recordingId: recording.id, videos: folder.videos, infoDurationSeconds, durationMismatch });
    summary.matched += 1;
  }
  return { matches, summary };
}
