import type {
  Recording,
  ReferenceImage,
  SpreadSegment,
  StimulusEdition,
  StudyDataset,
} from '../models';
import { recordedAtInstant } from '../utils/researchTime';
import { sortRecordingsChronologically } from './recordingClassification';
import {
  editionMatchesRecording,
  findSlotOfImage,
  isSupersededImage,
  listEditionSlots,
  type EditionSlot,
} from './stimulusLibrary';

/*
 * ציר הכפולות של הקלטה ושל תנאי (שלב 12).
 *
 * כל מקטע הוא פרק זמן שבו תמונת ייחוס אחת הוצגה באופן יציב בווידאו של הקלטה, במילישניות
 * מתחילת הווידאו. הפער בין מקטעים (בזמן הדפדוף) אינו נשמר ואינו נחשב לבעיה. ממצאים –
 * חפיפה, זמן מעבר לאורך ההקלטה, גרסת תמונה שהוחלפה, מהדורה שאינה תואמת, כפולה שדולגה
 * וסדר קטעים לא ודאי – מוצגים לבדיקה ולעולם אינם מתקנים, מוחקים או מעבירים מקטע.
 * הביקורים נספרים לפי זמן בלבד: הקטעים של התנאי לפי מועד ההתחלה של ההקלטה ואחריו
 * לפי זמן הווידאו – לעולם לא לפי מזהה.
 */

export type SegmentFlag =
  /** חופף למקטע פעיל אחר באותה הקלטה. */
  | 'overlap'
  /** מסתיים אחרי משך ההקלטה הידוע. */
  | 'beyond_recording'
  /** סומן על גרסת תמונה שנשמרה אחריה גרסה חדשה. אינו מועבר לבדו. */
  | 'superseded_revision'
  /** המהדורה אינה של הספר ושפת ההדפסה של ההקלטה. */
  | 'edition_mismatch'
  /** זמנים שאינם תקינים (התחלה שלילית, או סוף שאינו אחרי ההתחלה). */
  | 'invalid_time';

export type TimelineFlag =
  /** מקטעים מיותר ממהדורה אחת. */
  | 'mixed_editions'
  /** כפולה בין הכפולה הראשונה לאחרונה שסומנו, שלא סומנה כלל. */
  | 'skipped_spread'
  /** לפחות לקטע אחד של התנאי אין מועד התחלה ידוע, ולכן סדר הביקורים אינו ודאי. */
  | 'order_uncertain';

export interface TimelineSegment {
  segment: SpreadSegment;
  image: ReferenceImage | null;
  edition: StimulusEdition | null;
  slot: EditionSlot | null;
  /** מספר הביקור במקום זה ברצף (1, 2, ...), לפי הסדר הכרונולוגי בתנאי או בהקלטה. */
  visit: number;
  flags: SegmentFlag[];
}

export interface TimelineGap {
  startMs: number;
  endMs: number;
}

export interface RecordingTimeline {
  recordingId: string;
  /** המקטעים הפעילים, לפי זמן ההתחלה. */
  segments: TimelineSegment[];
  /** הפערים בין מקטעים עוקבים (למשל בזמן הדפדוף). מחושבים לתצוגה בלבד. */
  gaps: TimelineGap[];
  flags: TimelineFlag[];
  /** המקומות ברצף שלא סומנו, בין הראשון לאחרון שסומנו. */
  skippedSlots: EditionSlot[];
  /** מספר המקטעים שהועברו לארכיון (אינם מוצגים בציר). */
  archivedCount: number;
}

export interface ConditionTimeline {
  conditionId: string;
  /** ההקלטות של התנאי בסדר כרונולוגי, עם המקטעים של כל אחת. */
  clips: {
    recording: Recording;
    startKnown: boolean;
    segments: TimelineSegment[];
    gaps: TimelineGap[];
  }[];
  flags: TimelineFlag[];
  skippedSlots: EditionSlot[];
}

function compareSegments(a: SpreadSegment, b: SpreadSegment): number {
  return a.startMs - b.startMs || a.endMs - b.endMs;
}

/** האם שני מקטעים חופפים. מקטע שמתחיל בדיוק בסוף של קודמו אינו חופף. */
export function segmentsOverlap(a: Pick<SpreadSegment, 'startMs' | 'endMs'>, b: Pick<SpreadSegment, 'startMs' | 'endMs'>): boolean {
  return a.startMs < b.endMs && b.startMs < a.endMs;
}

export function hasValidTimes(segment: Pick<SpreadSegment, 'startMs' | 'endMs'>): boolean {
  return (
    Number.isInteger(segment.startMs) &&
    Number.isInteger(segment.endMs) &&
    segment.startMs >= 0 &&
    segment.endMs > segment.startMs
  );
}

export function listActiveSegments(dataset: StudyDataset, recordingId: string): SpreadSegment[] {
  return dataset.spreadSegments
    .filter((segment) => segment.recordingId === recordingId && segment.archivedOn === null)
    .sort(compareSegments);
}

interface SlotLookup {
  image: ReferenceImage | null;
  edition: StimulusEdition | null;
  slot: EditionSlot | null;
}

function createLookup(dataset: StudyDataset): (imageId: string) => SlotLookup {
  const slotsByEdition = new Map<string, EditionSlot[]>();
  return (imageId) => {
    const image = dataset.referenceImages.find((candidate) => candidate.id === imageId) ?? null;
    if (image === null) return { image: null, edition: null, slot: null };
    const edition = dataset.stimulusEditions.find((candidate) => candidate.id === image.editionId) ?? null;
    let slots = slotsByEdition.get(image.editionId);
    if (slots === undefined) {
      slots = listEditionSlots(dataset, image.editionId);
      slotsByEdition.set(image.editionId, slots);
    }
    return { image, edition, slot: findSlotOfImage(slots, image.id) };
  };
}

function segmentFlags(
  dataset: StudyDataset,
  recording: Recording,
  segment: SpreadSegment,
  others: readonly SpreadSegment[],
  lookup: SlotLookup,
): SegmentFlag[] {
  const flags: SegmentFlag[] = [];
  if (!hasValidTimes(segment)) flags.push('invalid_time');
  if (others.some((other) => other.id !== segment.id && segmentsOverlap(segment, other))) flags.push('overlap');
  if (recording.durationSeconds !== null && segment.endMs > Math.round(recording.durationSeconds * 1000)) {
    flags.push('beyond_recording');
  }
  if (lookup.image !== null && isSupersededImage(dataset, lookup.image)) flags.push('superseded_revision');
  if (lookup.edition !== null && !editionMatchesRecording(dataset, lookup.edition, recording)) {
    flags.push('edition_mismatch');
  }
  return flags;
}

function slotKey(lookup: SlotLookup): string | null {
  return lookup.image === null ? null : `${lookup.image.editionId}#${String(lookup.image.sequence)}`;
}

/**
 * כפולות שדולגו: בכל מהדורה, כפולות שמקומן ברצף בין הכפולה הראשונה לאחרונה שסומנו
 * ושלא סומן להן אף מקטע. כריכה ועמוד שער אינם נחשבים. ממצא בלבד.
 */
function findSkippedSlots(dataset: StudyDataset, segments: readonly TimelineSegment[]): EditionSlot[] {
  const visitedByEdition = new Map<string, Set<number>>();
  for (const entry of segments) {
    if (entry.image === null || entry.slot?.kind !== 'spread') continue;
    const set = visitedByEdition.get(entry.image.editionId) ?? new Set<number>();
    set.add(entry.image.sequence);
    visitedByEdition.set(entry.image.editionId, set);
  }
  const skipped: EditionSlot[] = [];
  for (const [editionId, visited] of visitedByEdition) {
    const first = Math.min(...visited);
    const last = Math.max(...visited);
    for (const slot of listEditionSlots(dataset, editionId)) {
      if (slot.kind === 'spread' && slot.sequence > first && slot.sequence < last && !visited.has(slot.sequence)) {
        skipped.push(slot);
      }
    }
  }
  return skipped;
}

function timelineFlags(segments: readonly TimelineSegment[], skipped: readonly EditionSlot[]): TimelineFlag[] {
  const flags: TimelineFlag[] = [];
  const editions = new Set(segments.flatMap((entry) => (entry.image === null ? [] : [entry.image.editionId])));
  if (editions.size > 1) flags.push('mixed_editions');
  if (skipped.length > 0) flags.push('skipped_spread');
  return flags;
}

/** הפערים בין מקטעים עוקבים (לפי זמן ההתחלה). מקטעים חופפים אינם יוצרים פער. */
export function findGaps(segments: readonly SpreadSegment[]): TimelineGap[] {
  const gaps: TimelineGap[] = [];
  let reachedMs: number | null = null;
  for (const segment of segments) {
    if (reachedMs !== null && segment.startMs > reachedMs) {
      gaps.push({ startMs: reachedMs, endMs: segment.startMs });
    }
    reachedMs = reachedMs === null ? segment.endMs : Math.max(reachedMs, segment.endMs);
  }
  return gaps;
}

/** בונה את המקטעים של הקלטה אחת, עם מונה ביקורים משותף (לציר של תנאי). */
function buildSegments(
  dataset: StudyDataset,
  recording: Recording,
  lookup: (imageId: string) => SlotLookup,
  visits: Map<string, number>,
): TimelineSegment[] {
  const segments = listActiveSegments(dataset, recording.id);
  return segments.map((segment) => {
    const found = lookup(segment.referenceImageId);
    const key = slotKey(found);
    const visit = key === null ? 1 : (visits.get(key) ?? 0) + 1;
    if (key !== null) visits.set(key, visit);
    return {
      segment,
      ...found,
      visit,
      flags: segmentFlags(dataset, recording, segment, segments, found),
    };
  });
}

/** ציר הכפולות של הקלטה אחת. הביקורים נספרים בתוך ההקלטה בלבד. */
export function buildRecordingTimeline(dataset: StudyDataset, recording: Recording): RecordingTimeline {
  const lookup = createLookup(dataset);
  const segments = buildSegments(dataset, recording, lookup, new Map());
  const skippedSlots = findSkippedSlots(dataset, segments);
  return {
    recordingId: recording.id,
    segments,
    gaps: findGaps(segments.map((entry) => entry.segment)),
    flags: timelineFlags(segments, skippedSlots),
    skippedSlots,
    archivedCount: dataset.spreadSegments.filter(
      (segment) => segment.recordingId === recording.id && segment.archivedOn !== null,
    ).length,
  };
}

/**
 * ציר הכפולות של תנאי: כל ההקלטות המשויכות אליו (למשל קטעים של הקראה שנקטעה), בסדר
 * כרונולוגי לפי מועד ההתחלה המקורי; קטע שמועדו אינו ידוע מוצב בסוף והסדר מסומן
 * כלא ודאי. הביקורים נספרים ברצף על פני כל הקטעים.
 */
export function buildConditionTimeline(dataset: StudyDataset, conditionId: string): ConditionTimeline {
  const recordings = sortRecordingsChronologically(
    dataset.recordings.filter((recording) => recording.conditionId === conditionId),
  );
  const lookup = createLookup(dataset);
  const visits = new Map<string, number>();
  const clips = recordings.map((recording) => {
    const segments = buildSegments(dataset, recording, lookup, visits);
    return {
      recording,
      startKnown: recordedAtInstant(recording.recordedAt) !== null,
      segments,
      gaps: findGaps(segments.map((entry) => entry.segment)),
    };
  });
  const all = clips.flatMap((clip) => clip.segments);
  const skippedSlots = findSkippedSlots(dataset, all);
  const flags = timelineFlags(all, skippedSlots);
  if (clips.length > 1 && clips.some((clip) => !clip.startKnown)) flags.push('order_uncertain');
  return { conditionId, clips, flags, skippedSlots };
}

/** מספר הביקורים בכל מקום ברצף של התנאי, לתצוגה ליד התמונה. */
export function countVisits(timeline: ConditionTimeline): Map<string, number> {
  const counts = new Map<string, number>();
  for (const clip of timeline.clips) {
    for (const entry of clip.segments) {
      if (entry.image === null) continue;
      const key = `${entry.image.editionId}#${String(entry.image.sequence)}`;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  }
  return counts;
}
