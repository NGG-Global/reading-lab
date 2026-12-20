import type {
  ExperimentalCondition,
  IsoDate,
  PrintedLanguage,
  Recording,
  ReferenceImage,
  ReferenceImageKind,
  Session,
  SpreadSegment,
  StimulusEdition,
  StoryId,
} from '../models';
import { sha256HexSync } from '../utils/sha256';
import { addDays } from '../utils/dates';
import { sortRecordingsChronologically } from './recordingClassification';
import { SPREAD_TIMEBASE } from './stimulusRules';
import { buildSyntheticReferencePng, SYNTHETIC_IMAGE_HEIGHT, SYNTHETIC_IMAGE_WIDTH } from './syntheticImages';

/*
 * ספריית גירויים וציר כפולות סינתטיים להדגמה (שלב 12). התמונות הן צורות גאומטריות
 * שנוצרות בקוד (`buildSyntheticReferencePng`) – לא סריקה של ספר. קודי המהדורות מתחילים
 * ב-`DEMO-`, וגם מבנה העימוד בדוי: למהדורה העברית יש עמוד שער ולאנגלית אין, ותוויות
 * העמודים שונות, כדי שההדגמה לא תניח עימוד זהה בין השפות.
 */

interface DemoEditionSpec {
  storyId: StoryId | null;
  printedLanguage: PrintedLanguage;
  editionCode: string;
  hue: number;
  slots: { kind: ReferenceImageKind; pageLabel: string | null }[];
}

function hebrewSlots(spreads: number): DemoEditionSpec['slots'] {
  return [
    { kind: 'cover', pageLabel: null },
    { kind: 'title', pageLabel: '1' },
    ...Array.from({ length: spreads }, (_, index) => ({
      kind: 'spread' as const,
      pageLabel: `${String(2 + index * 2)}-${String(3 + index * 2)}`,
    })),
  ];
}

function englishSlots(spreads: number): DemoEditionSpec['slots'] {
  return [
    { kind: 'cover', pageLabel: null },
    ...Array.from({ length: spreads }, (_, index) => ({
      kind: 'spread' as const,
      pageLabel: index === 0 ? '1' : `${String(index * 2)}-${String(index * 2 + 1)}`,
    })),
  ];
}

const DEMO_EDITIONS: readonly DemoEditionSpec[] = [
  { storyId: 'no_matter_what', printedLanguage: 'hebrew', editionCode: 'DEMO-HE-1', hue: 200, slots: hebrewSlots(12) },
  { storyId: 'no_matter_what', printedLanguage: 'english', editionCode: 'DEMO-EN-1', hue: 20, slots: englishSlots(12) },
  { storyId: 'best_hug', printedLanguage: 'hebrew', editionCode: 'DEMO-HE-1', hue: 140, slots: hebrewSlots(12) },
  { storyId: 'best_hug', printedLanguage: 'english', editionCode: 'DEMO-EN-1', hue: 300, slots: englishSlots(12) },
  {
    storyId: null,
    printedLanguage: 'fictional_script',
    editionCode: 'DEMO-FS-1',
    hue: 50,
    slots: [{ kind: 'cover', pageLabel: null }, ...Array.from({ length: 8 }, () => ({ kind: 'spread' as const, pageLabel: null }))],
  },
];

const PNG_CACHE = new Map<string, { bytes: Uint8Array; sha256: string }>();

function demoSpecOf(edition: Pick<StimulusEdition, 'storyId' | 'printedLanguage' | 'editionCode'>): DemoEditionSpec | null {
  return (
    DEMO_EDITIONS.find(
      (spec) =>
        spec.storyId === edition.storyId &&
        spec.printedLanguage === edition.printedLanguage &&
        spec.editionCode === edition.editionCode,
    ) ?? null
  );
}

/** קובץ ה-PNG הסינתטי של מקום ברצף וגרסה (הגרסה משנה פרט קטן בתמונה). */
function demoPng(spec: DemoEditionSpec, sequence: number, kind: ReferenceImageKind, revision: number) {
  const key = `${spec.editionCode}|${spec.printedLanguage}|${String(spec.storyId)}|${String(sequence)}|${String(revision)}`;
  let cached = PNG_CACHE.get(key);
  if (cached === undefined) {
    const bytes = buildSyntheticReferencePng({
      kind,
      sequence,
      hue: spec.hue,
      linesOnRight: spec.printedLanguage !== 'english',
      variant: revision - 1,
    });
    cached = { bytes, sha256: sha256HexSync(bytes) };
    PNG_CACHE.set(key, cached);
  }
  return cached;
}

/** התוכן של תמונות ההדגמה שבמערך הנתונים, לטעינה לזיכרון בלחיצה מפורשת (הדגמה בלבד). */
export function buildDemoReferenceImageFiles(
  editions: readonly StimulusEdition[],
  images: readonly ReferenceImage[],
): { sha256: string; bytes: Uint8Array }[] {
  const files: { sha256: string; bytes: Uint8Array }[] = [];
  for (const image of images) {
    const edition = editions.find((entry) => entry.id === image.editionId);
    const spec = edition ? demoSpecOf(edition) : null;
    if (!spec) continue;
    const png = demoPng(spec, image.sequence, image.kind, image.revision);
    // רק תמונה שתוכנה זהה לגרסה השמורה – כמו בבחירה מהמכשיר.
    if (png.sha256 === image.sha256) files.push(png);
  }
  return files;
}

export interface DemoStimulusContext {
  referenceDate: IsoDate;
  sessions: readonly Session[];
  conditions: readonly ExperimentalCondition[];
  recordings: readonly Recording[];
  /** מזהה הילד/ה לפי המספר הסידורי בהדגמה. */
  childIdOf: (index: number) => string;
  idOf: (prefix: string, index: number, width: number) => string;
}

export interface DemoStimulusScenarios {
  /** הקראה שנקטעה: שני קטעים של אותו תנאי, והכפולה האחרונה בראשון נפתחת שוב בשני. */
  interruptedClips: number;
  /** חזרה לכפולה קודמת באותו קטע: שני ביקורים באותה כפולה. */
  revisit: number;
  /** כפולה שדולגה. */
  skipped: number;
  /** מקטע על גרסה קודמת של תמונה שנשמרה לה גרסה חדשה. */
  supersededRevision: number;
}

interface SegmentScript {
  recording: Recording;
  /** מספרי המקומות ברצף לפי סדר הביקור (1 = הראשון במהדורה). */
  slots: number[];
  startMs: number;
  reviewerId: string;
}

/**
 * בונה את ספריית ההדגמה ואת המקטעים המתוסרטים. לא נעשה שימוש במחולל האקראי של
 * ההדגמה, כך שאר הערכים אינם משתנים.
 */
export function buildDemoStimuli(
  context: DemoStimulusContext,
  scenarios: DemoStimulusScenarios,
): { stimulusEditions: StimulusEdition[]; referenceImages: ReferenceImage[]; spreadSegments: SpreadSegment[] } {
  const stimulusEditions: StimulusEdition[] = [];
  const referenceImages: ReferenceImage[] = [];
  DEMO_EDITIONS.forEach((spec, editionIndex) => {
    const edition: StimulusEdition = {
      id: context.idOf('ED', editionIndex + 1, 3),
      storyId: spec.storyId,
      printedLanguage: spec.printedLanguage,
      editionCode: spec.editionCode,
      archivedOn: null,
    };
    stimulusEditions.push(edition);
    spec.slots.forEach((slot, slotIndex) => {
      const sequence = slotIndex + 1;
      const png = demoPng(spec, sequence, slot.kind, 1);
      referenceImages.push({
        id: context.idOf('IMG', referenceImages.length + 1, 4),
        editionId: edition.id,
        sequence,
        kind: slot.kind,
        revision: 1,
        sha256: png.sha256,
        widthPx: SYNTHETIC_IMAGE_WIDTH,
        heightPx: SYNTHETIC_IMAGE_HEIGHT,
        byteSize: png.bytes.length,
        pageLabel: slot.pageLabel,
      });
    });
  });

  const editionFor = (condition: ExperimentalCondition): StimulusEdition | null =>
    stimulusEditions.find(
      (edition) => edition.storyId === condition.storyId && edition.printedLanguage === condition.printedLanguage,
    ) ?? null;

  /** ההקלטות המאומתות של תנאי מסוג נתון במפגש שהושלם של הילד/ה, לפי סדר הזמן. */
  const clipsOf = (childIndex: number, pick: (condition: ExperimentalCondition) => boolean) => {
    const session = context.sessions.find(
      (entry) => entry.childId === context.childIdOf(childIndex) && entry.status === 'completed',
    );
    const condition = session
      ? context.conditions.find((entry) => entry.sessionId === session.id && pick(entry))
      : undefined;
    if (!session || !condition) return null;
    const edition = editionFor(condition);
    const recordings = sortRecordingsChronologically(
      context.recordings.filter(
        (recording) => recording.conditionId === condition.id && recording.classificationStatus === 'verified',
      ),
    );
    return edition && recordings.length > 0 ? { session, edition, recordings } : null;
  };

  const spreadSegments: SpreadSegment[] = [];
  const addSegments = (edition: StimulusEdition, session: Session, script: SegmentScript) => {
    const images = referenceImages.filter((image) => image.editionId === edition.id);
    const limitMs = script.recording.durationSeconds === null ? null : script.recording.durationSeconds * 1000;
    let cursor = script.startMs;
    script.slots.forEach((sequence, index) => {
      const image = images.find((entry) => entry.sequence === sequence && entry.revision === 1);
      if (!image) return;
      // הצגה יציבה של 8–12 שניות, ופער של 1.2–1.8 שניות בזמן הדפדוף.
      const startMs = cursor;
      const endMs = startMs + 8000 + (index % 3) * 1700 + (sequence % 2) * 600;
      if (limitMs !== null && endMs > limitMs) return;
      cursor = endMs + 1200 + (index % 4) * 200;
      const reviewedOn = session.experimentDate === null ? context.referenceDate : addDays(session.experimentDate, 1);
      spreadSegments.push({
        id: context.idOf('SEG', spreadSegments.length + 1, 5),
        recordingId: script.recording.id,
        referenceImageId: image.id,
        startMs,
        endMs,
        timebase: SPREAD_TIMEBASE,
        reviewerId: script.reviewerId,
        reviewedAt: `${reviewedOn > context.referenceDate ? context.referenceDate : reviewedOn}T10:00:00.000Z`,
        archivedOn: null,
      });
    });
  };

  const slotsOfKind = (edition: StimulusEdition) => {
    const images = referenceImages.filter((image) => image.editionId === edition.id);
    const opening = images.filter((image) => image.kind !== 'spread').map((image) => image.sequence);
    const spreads = images.filter((image) => image.kind === 'spread').map((image) => image.sequence);
    return { opening, spreads };
  };

  // הקראה שנקטעה: הקטע הראשון נעצר בכפולה 3, והשני ממשיך ממנה עד הסוף.
  const interrupted = clipsOf(scenarios.interruptedClips, (condition) => condition.presentationOrder === 2);
  const [firstClip, secondClip] = interrupted?.recordings ?? [];
  if (interrupted && firstClip && secondClip) {
    const { opening, spreads } = slotsOfKind(interrupted.edition);
    addSegments(interrupted.edition, interrupted.session, {
      recording: firstClip,
      slots: [...opening, ...spreads.slice(0, 3)],
      startMs: 1500,
      reviewerId: 'RA-01',
    });
    addSegments(interrupted.edition, interrupted.session, {
      recording: secondClip,
      slots: spreads.slice(2),
      startMs: 2000,
      reviewerId: 'RA-01',
    });
  }

  // שני ביקורים באותה כפולה: הילד/ה חזר/ה מכפולה 2 לכפולה 1.
  const revisit = clipsOf(scenarios.revisit, (condition) => condition.type === 'hebrew');
  const revisitClip = revisit?.recordings[0];
  if (revisit && revisitClip) {
    const { opening, spreads } = slotsOfKind(revisit.edition);
    const [s1, s2, ...rest] = spreads;
    if (s1 !== undefined && s2 !== undefined) {
      addSegments(revisit.edition, revisit.session, {
        recording: revisitClip,
        slots: [...opening, s1, s2, s1, s2, ...rest.slice(0, 6)],
        startMs: 1000,
        reviewerId: 'RA-02',
      });
    }
  }

  // כפולה שדולגה: מכפולה 2 עברו ישר לכפולה 4.
  const skipped = clipsOf(scenarios.skipped, (condition) => condition.type === 'english');
  const skippedClip = skipped?.recordings[0];
  if (skipped && skippedClip) {
    const { opening, spreads } = slotsOfKind(skipped.edition);
    addSegments(skipped.edition, skipped.session, {
      recording: skippedClip,
      slots: [...opening, ...spreads.slice(0, 2), ...spreads.slice(3, 7)],
      startMs: 800,
      reviewerId: 'RA-01',
    });
  }

  // גרסה חדשה של כפולה 4 במהדורה שבה כבר סומנו מקטעים: המקטעים נשארים על הגרסה הקודמת.
  const superseded = clipsOf(scenarios.supersededRevision, (condition) => condition.type === 'hebrew');
  if (superseded) {
    const spec = demoSpecOf(superseded.edition);
    const target = referenceImages.find(
      (image) =>
        image.editionId === superseded.edition.id &&
        image.kind === 'spread' &&
        slotsOfKind(superseded.edition).spreads[3] === image.sequence,
    );
    if (spec && target) {
      const png = demoPng(spec, target.sequence, target.kind, 2);
      referenceImages.push({
        ...target,
        id: context.idOf('IMG', referenceImages.length + 1, 4),
        revision: 2,
        sha256: png.sha256,
        byteSize: png.bytes.length,
      });
    }
  }

  return { stimulusEditions, referenceImages, spreadSegments };
}
