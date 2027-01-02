import type {
  DatasetChanges,
  EditionStructureEntry,
  ExperimentalCondition,
  PrintedLanguage,
  Recording,
  ReferenceImage,
  ReferenceImageKind,
  StimulusEdition,
  StoryId,
  StudyDataset,
} from '../models';
import { latestEditionStructures } from './editionStructure';
import { createIdAllocator } from './ids';
import type { LoadedReferenceImage } from './stimulusImport';
import { EDITION_CODE_PATTERN } from './stimulusRules';
import type { ValidationErrors } from './validationErrors';

/*
 * ספריית הגירויים (שלב 12): מהדורות, מקומות ברצף וגרסאות של תמונות ייחוס.
 *
 * מבנה המהדורה (אילו מקומות ברצף קיימים ומאיזה סוג) נקבע בייבוא הראשון ואינו משתנה.
 * תמונה שהשתנתה נשמרת כגרסה חדשה של אותו מקום, רק לאחר אישור מפורש; גרסה קודמת
 * אינה נמחקת ואינה משתנה, ומקטעים שסומנו עליה נשארים עליה. התמונות עצמן אינן נשמרות
 * לעולם: נשמרים מטא-נתונים וגיבוב SHA-256 בלבד.
 */

/** מקום אחד ברצף של מהדורה, עם כל גרסאותיו. */
export interface EditionSlot {
  sequence: number;
  kind: ReferenceImageKind;
  /** הגרסאות, מהישנה לחדשה. */
  revisions: ReferenceImage[];
  /** הגרסה העדכנית (המספר הגבוה ביותר). */
  current: ReferenceImage;
  /**
   * מספר התצוגה: כפולות ממוספרות לפי מקומן בין הכפולות בלבד (1, 2, ...). כריכה ועמוד
   * שער ממוספרים רק כשיש יותר מאחד מאותו סוג. מספרי העמודים המודפסים אינם משמשים.
   */
  ordinal: number | null;
  /** התפקיד והמספר המחקרי (שלב 21B). `null` – לא הוגדר מבנה מחקרי למהדורה. */
  research: EditionStructureEntry | null;
}

export function listActiveEditions(dataset: StudyDataset): StimulusEdition[] {
  return dataset.stimulusEditions.filter((edition) => edition.archivedOn === null);
}

/** המקומות ברצף של מהדורה, ממוינים לפי `sequence`. */
export function listEditionSlots(dataset: StudyDataset, editionId: string): EditionSlot[] {
  const bySequence = new Map<number, ReferenceImage[]>();
  for (const image of dataset.referenceImages) {
    if (image.editionId !== editionId) continue;
    const list = bySequence.get(image.sequence) ?? [];
    list.push(image);
    bySequence.set(image.sequence, list);
  }
  const structure = latestEditionStructures(dataset.editionStructures).get(editionId);
  const research = new Map((structure?.entries ?? []).map((entry) => [entry.sequence, entry]));
  const slots: EditionSlot[] = [];
  for (const [sequence, images] of [...bySequence.entries()].sort((a, b) => a[0] - b[0])) {
    const revisions = [...images].sort((a, b) => a.revision - b.revision);
    const current = revisions[revisions.length - 1];
    if (current === undefined) continue;
    slots.push({ sequence, kind: current.kind, revisions, current, ordinal: null, research: research.get(sequence) ?? null });
  }
  const counts: Record<ReferenceImageKind, number> = { cover: 0, title: 0, spread: 0 };
  for (const slot of slots) counts[slot.kind] += 1;
  const seen: Record<ReferenceImageKind, number> = { cover: 0, title: 0, spread: 0 };
  for (const slot of slots) {
    seen[slot.kind] += 1;
    slot.ordinal = slot.kind === 'spread' || counts[slot.kind] > 1 ? seen[slot.kind] : null;
  }
  return slots;
}

/** המקום ברצף שאליו שייכת גרסת תמונה. */
export function findSlotOfImage(slots: readonly EditionSlot[], imageId: string): EditionSlot | null {
  return slots.find((slot) => slot.revisions.some((image) => image.id === imageId)) ?? null;
}

/** האם הגרסה אינה העדכנית במקומה – כלומר נשמרה אחריה גרסה חדשה. */
export function isSupersededImage(dataset: StudyDataset, image: ReferenceImage): boolean {
  return dataset.referenceImages.some(
    (other) =>
      other.editionId === image.editionId &&
      other.sequence === image.sequence &&
      other.revision > image.revision,
  );
}

/* ---------- מהדורה חדשה ---------- */

/** ערך הבחירה של הספר בכתב המומצא, כמו בטופס הסיווג. */
export const EDITION_FICTIONAL_BOOK = 'fictional_script';

export interface EditionDraft {
  /** קוד הסיפור, או `fictional_script` לספר בכתב המומצא. */
  book: string;
  printedLanguage: PrintedLanguage | '';
  editionCode: string;
}

export function createEditionDraft(): EditionDraft {
  return { book: '', printedLanguage: '', editionCode: '' };
}

function draftStory(draft: EditionDraft): StoryId | null {
  return draft.book === EDITION_FICTIONAL_BOOK ? null : draft.book;
}

/**
 * בודק את טופס המהדורה. הספר בכתב המומצא מודפס רק בכתב המומצא, וספר סיפור רק בעברית
 * או באנגלית. קוד מהדורה ייחודי לאותו ספר ואותה שפה, ללא תלות באותיות גדולות וקטנות.
 */
export function validateEditionDraft(
  draft: EditionDraft,
  dataset: StudyDataset,
  knownStoryIds: readonly StoryId[],
): ValidationErrors {
  const errors: ValidationErrors = {};
  if (draft.book === '') {
    errors.book = 'required';
  } else if (draft.book !== EDITION_FICTIONAL_BOOK && !knownStoryIds.includes(draft.book)) {
    errors.book = 'invalid_identifier';
  }
  if (draft.printedLanguage === '') {
    errors.printedLanguage = 'required';
  } else if (
    draft.book !== '' &&
    (draft.book === EDITION_FICTIONAL_BOOK) !== (draft.printedLanguage === 'fictional_script')
  ) {
    errors.printedLanguage = 'invalid_identifier';
  }
  const code = draft.editionCode.trim();
  if (code === '') {
    errors.editionCode = 'required';
  } else if (!EDITION_CODE_PATTERN.test(code)) {
    errors.editionCode = 'invalid_identifier';
  } else if (
    draft.book !== '' &&
    draft.printedLanguage !== '' &&
    dataset.stimulusEditions.some(
      (edition) =>
        edition.storyId === draftStory(draft) &&
        edition.printedLanguage === draft.printedLanguage &&
        edition.editionCode.toLowerCase() === code.toLowerCase(),
    )
  ) {
    errors.editionCode = 'duplicate_code';
  }
  return errors;
}

function newImageRecord(
  id: string,
  editionId: string,
  image: LoadedReferenceImage,
  revision: number,
): ReferenceImage {
  return {
    id,
    editionId,
    sequence: image.sequence,
    kind: image.kind,
    revision,
    sha256: image.sha256,
    widthPx: image.widthPx,
    heightPx: image.heightPx,
    byteSize: image.byteSize,
    pageLabel: image.pageLabel,
  };
}

/** מהדורה חדשה עם הגרסה הראשונה של כל תמונה. יש לבדוק את הטופס לפני הקריאה. */
export function buildNewEditionChanges(
  dataset: StudyDataset,
  draft: EditionDraft,
  images: readonly LoadedReferenceImage[],
): DatasetChanges {
  if (draft.printedLanguage === '' || draft.book === '') {
    throw new RangeError('An edition needs a book and a printed language');
  }
  const edition: StimulusEdition = {
    id: createIdAllocator(
      'ED',
      3,
      dataset.stimulusEditions.map((entry) => entry.id),
    )(),
    storyId: draftStory(draft),
    printedLanguage: draft.printedLanguage,
    editionCode: draft.editionCode.trim(),
    archivedOn: null,
  };
  const nextImageId = createIdAllocator(
    'IMG',
    4,
    dataset.referenceImages.map((entry) => entry.id),
  );
  return {
    stimulusEditions: [edition],
    referenceImages: images.map((image) => newImageRecord(nextImageId(), edition.id, image, 1)),
  };
}

/**
 * מהדורות (גם בארכיון) שכל תמונותיהן זהות בתוכנן ובמקומן לסט שנבחר. משמש כדי למנוע
 * יצירה בטעות של אותה מהדורה פעם שנייה.
 */
export function findEditionsWithSameImages(
  dataset: StudyDataset,
  images: readonly Pick<LoadedReferenceImage, 'sequence' | 'sha256'>[],
): StimulusEdition[] {
  if (images.length === 0) return [];
  const wanted = new Map(images.map((image) => [image.sequence, image.sha256]));
  return dataset.stimulusEditions.filter((edition) => {
    const slots = listEditionSlots(dataset, edition.id);
    return (
      slots.length === wanted.size &&
      slots.every((slot) => slot.revisions.some((image) => image.sha256 === wanted.get(slot.sequence)))
    );
  });
}

/* ---------- בחירה מחדש של התמונות ---------- */

export type SlotMatch =
  /** אותו תוכן בדיוק כמו הגרסה העדכנית. */
  | { status: 'match'; slot: EditionSlot; image: LoadedReferenceImage; revision: ReferenceImage }
  /** אותו תוכן כמו גרסה קודמת של המקום, ולא כמו העדכנית. */
  | {
      status: 'matches_earlier_revision';
      slot: EditionSlot;
      image: LoadedReferenceImage;
      revision: ReferenceImage;
    }
  /** תוכן שלא נשמר עד כה במקום זה: יישמר כגרסה חדשה רק לאחר אישור מפורש. */
  | { status: 'changed'; slot: EditionSlot; image: LoadedReferenceImage };

export type StructureDifference =
  | { kind: 'missing_slot'; sequence: number }
  | { kind: 'extra_slot'; sequence: number }
  | { kind: 'kind_changed'; sequence: number };

export type ReselectionPlan =
  | { ok: true; matches: SlotMatch[] }
  | { ok: false; reason: 'structure_changed'; differences: StructureDifference[] }
  | { ok: false; reason: 'edition_empty' };

/**
 * משווה סט תמונות שנבחר מחדש למהדורה שמורה, מקום אחר מקום, לפי גיבוב התוכן בלבד.
 * מבנה שונה (מקום חסר, מקום נוסף או סוג אחר) נדחה: מהדורה שהמבנה שלה השתנה היא
 * מהדורה חדשה, והמקטעים אינם מועברים אליה.
 */
export function planReselection(
  dataset: StudyDataset,
  editionId: string,
  images: readonly LoadedReferenceImage[],
): ReselectionPlan {
  const slots = listEditionSlots(dataset, editionId);
  if (slots.length === 0) return { ok: false, reason: 'edition_empty' };

  const differences: StructureDifference[] = [];
  const loaded = new Map(images.map((image) => [image.sequence, image]));
  for (const slot of slots) {
    const image = loaded.get(slot.sequence);
    if (image === undefined) differences.push({ kind: 'missing_slot', sequence: slot.sequence });
    else if (image.kind !== slot.kind) differences.push({ kind: 'kind_changed', sequence: slot.sequence });
  }
  for (const image of images) {
    if (!slots.some((slot) => slot.sequence === image.sequence)) {
      differences.push({ kind: 'extra_slot', sequence: image.sequence });
    }
  }
  if (differences.length > 0) {
    differences.sort((a, b) => a.sequence - b.sequence);
    return { ok: false, reason: 'structure_changed', differences };
  }

  const matches = slots.map((slot): SlotMatch => {
    const image = loaded.get(slot.sequence);
    if (image === undefined) throw new RangeError('Structure was checked above');
    return matchSlot(slot, image);
  });
  return { ok: true, matches };
}

/** משווה תמונה אחת לגרסאות של מקום אחד ברצף, לפי גיבוב התוכן בלבד. */
export function matchSlot(slot: EditionSlot, image: LoadedReferenceImage): SlotMatch {
  if (slot.current.sha256 === image.sha256) return { status: 'match', slot, image, revision: slot.current };
  const earlier = [...slot.revisions].reverse().find((revision) => revision.sha256 === image.sha256);
  if (earlier !== undefined) return { status: 'matches_earlier_revision', slot, image, revision: earlier };
  return { status: 'changed', slot, image };
}

/**
 * גרסה חדשה לכל מקום שתוכנו השתנה. המקטעים הקיימים נשארים על הגרסאות הקודמות ומסומנים
 * לבדיקה; שום מקטע אינו מועבר. יש לקרוא רק לאחר אישור מפורש של המשתמש/ת.
 */
export function buildNewRevisionChanges(
  dataset: StudyDataset,
  editionId: string,
  matches: readonly SlotMatch[],
): DatasetChanges {
  const edition = dataset.stimulusEditions.find((entry) => entry.id === editionId);
  if (edition?.archivedOn !== null) {
    throw new RangeError('New revisions need an active edition');
  }
  const nextImageId = createIdAllocator(
    'IMG',
    4,
    dataset.referenceImages.map((entry) => entry.id),
  );
  const created: ReferenceImage[] = [];
  for (const match of matches) {
    if (match.status !== 'changed') continue;
    const latest = Math.max(...match.slot.revisions.map((revision) => revision.revision));
    created.push(newImageRecord(nextImageId(), editionId, match.image, latest + 1));
  }
  return { referenceImages: created };
}

/** העברה של מהדורה לארכיון (מנהלי מחקר). התמונות והמקטעים שלה נשארים. */
export function buildEditionArchiveChanges(edition: StimulusEdition, today: string): DatasetChanges {
  return { stimulusEditions: [{ ...edition, archivedOn: today }] };
}

/* ---------- מהדורה להקלטה ---------- */

/**
 * הספר ושפת ההדפסה של הקלטה: מה שהסוקר/ת ראה/תה בווידאו כשהקטע אומת, ואחרת מה
 * שתועד בתנאי. `null` – לא ידוע.
 */
export function recordingBook(
  dataset: StudyDataset,
  recording: Recording,
): { storyId: StoryId | null; printedLanguage: PrintedLanguage } | null {
  if (recording.classificationStatus === 'verified' && recording.observedPrintedLanguage !== null) {
    return { storyId: recording.observedStoryId, printedLanguage: recording.observedPrintedLanguage };
  }
  const condition: ExperimentalCondition | undefined =
    recording.conditionId === null
      ? undefined
      : dataset.conditions.find((entry) => entry.id === recording.conditionId);
  if (condition?.printedLanguage == null) return null;
  if (condition.type !== 'fictional_script' && condition.storyId === null) return null;
  return { storyId: condition.storyId, printedLanguage: condition.printedLanguage };
}

/** האם המהדורה היא של הספר ושפת ההדפסה של ההקלטה. */
export function editionMatchesRecording(
  dataset: StudyDataset,
  edition: StimulusEdition,
  recording: Recording,
): boolean {
  const book = recordingBook(dataset, recording);
  return book?.printedLanguage === edition.printedLanguage && book.storyId === edition.storyId;
}

/**
 * המהדורות הפעילות שמתאימות להקלטה. המהדורה נבחרת מראש רק כשיש התאמה אחת בדיוק;
 * אחרת המשתמש/ת בוחר/ת.
 */
export function editionsForRecording(
  dataset: StudyDataset,
  recording: Recording,
): { matching: StimulusEdition[]; preselected: StimulusEdition | null } {
  const matching = listActiveEditions(dataset).filter((edition) =>
    editionMatchesRecording(dataset, edition, recording),
  );
  const [only] = matching;
  return { matching, preselected: matching.length === 1 && only !== undefined ? only : null };
}
