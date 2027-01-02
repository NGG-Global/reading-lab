import type {
  DatasetChanges,
  EditionStructure,
  EditionStructureEntry,
  ReferenceImageKind,
  StructureRole,
  StudyDataset,
} from '../models';

/*
 * המבנה המחקרי של מהדורה (שלב 21B): תפקיד כל תמונה, מספר הכפולה במחקר, והאם היא נכללת
 * בכיסוי הנדרש. המבנה הוא שכבה מעל הרצף הפיזי: מספרי הרצף, התמונות, הגיבובים, הגרסאות,
 * אזורי העניין והאישורים אינם משתנים. הכללים זהים לאילוצי המסד (מיגרציה 0021).
 */

export const STRUCTURE_ROLES: readonly StructureRole[] = [
  'front_cover',
  'opening_endpapers',
  'title_page',
  'story_spread',
  'closing_endpapers',
  'back_cover',
  'other',
];

export const MAX_RESEARCH_NUMBER = 999;

/** הגרסה הגבוהה של כל מהדורה. */
export function latestEditionStructures(structures: readonly EditionStructure[] | null): ReadonlyMap<string, EditionStructure> {
  const latest = new Map<string, EditionStructure>();
  for (const entry of structures ?? []) {
    const current = latest.get(entry.editionId);
    if (current === undefined || entry.revision > current.revision) latest.set(entry.editionId, entry);
  }
  return latest;
}

/** מקום אחד בטיוטה. `role` ריק – טרם נקבע; המספר נשמר כטקסט עד לבדיקה. */
export interface StructureDraftEntry {
  sequence: number;
  kind: ReferenceImageKind;
  role: StructureRole | '';
  researchNumber: string;
  isExpected: boolean;
}

export interface StructureSlot {
  sequence: number;
  kind: ReferenceImageKind;
}

/** הטיוטה נפתחת מהמבנה השמור. בלי מבנה שמור דבר אינו מוצע: כל השדות ריקים. */
export function createStructureDraft(slots: readonly StructureSlot[], structure: EditionStructure | null): StructureDraftEntry[] {
  const entries = new Map((structure?.entries ?? []).map((entry) => [entry.sequence, entry]));
  return slots.map(({ sequence, kind }) => {
    const entry = entries.get(sequence);
    return {
      sequence,
      kind,
      role: entry?.role ?? '',
      researchNumber: entry?.researchNumber == null ? '' : String(entry.researchNumber),
      isExpected: entry?.isExpected ?? false,
    };
  });
}

/**
 * הצעה לבדיקה, רק לפי פעולה מפורשת של המשתמש/ת: כריכה ושער לפי הסוג, וכל כפולה ככפולת
 * סיפור במספור רציף. כפולות שאינן חלק מהסיפור (למשל דפי בטנה) יש לתקן לפני השמירה.
 */
export function suggestStructureDraft(slots: readonly StructureSlot[]): StructureDraftEntry[] {
  let next = 0;
  const firstCover = slots.find((slot) => slot.kind === 'cover')?.sequence;
  return slots.map(({ sequence, kind }) => {
    if (kind !== 'spread') {
      const role: StructureRole = kind === 'title' ? 'title_page' : sequence === firstCover ? 'front_cover' : 'back_cover';
      return { sequence, kind, role, researchNumber: '', isExpected: false };
    }
    next += 1;
    return { sequence, kind, role: 'story_spread', researchNumber: String(next), isExpected: true };
  });
}

/** מספור רציף של המקומות שסומנו ככפולת סיפור, לפי הרצף הפיזי. שאר השדות נשארים. */
export function renumberStorySpreads(draft: readonly StructureDraftEntry[]): StructureDraftEntry[] {
  let next = 0;
  return draft.map((entry) => {
    if (entry.role !== 'story_spread') return { ...entry, researchNumber: '', isExpected: false };
    next += 1;
    return { ...entry, researchNumber: String(next) };
  });
}

export type StructureIssue =
  | 'role_missing'
  | 'role_requires_spread'
  | 'number_invalid'
  | 'number_duplicate'
  | 'number_without_story_spread'
  | 'expected_without_number';

export interface StructureValidation {
  issues: ReadonlyMap<number, StructureIssue[]>;
  /** `null` – יש שגיאה, ואין מה לשמור. */
  entries: EditionStructureEntry[] | null;
}

export function validateStructureDraft(draft: readonly StructureDraftEntry[]): StructureValidation {
  const issues = new Map<number, StructureIssue[]>();
  const report = (sequence: number, issue: StructureIssue) => {
    issues.set(sequence, [...(issues.get(sequence) ?? []), issue]);
  };
  const owners = new Map<number, number[]>();
  const entries = draft.flatMap((entry): EditionStructureEntry[] => {
    const text = entry.researchNumber.trim();
    const number = text === '' ? null : /^[1-9]\d{0,2}$/.test(text) ? Number(text) : Number.NaN;
    if (entry.role === '') report(entry.sequence, 'role_missing');
    if (entry.role === 'story_spread' && entry.kind !== 'spread') report(entry.sequence, 'role_requires_spread');
    if (Number.isNaN(number)) report(entry.sequence, 'number_invalid');
    else if (number !== null) {
      owners.set(number, [...(owners.get(number) ?? []), entry.sequence]);
      if (entry.role !== 'story_spread') report(entry.sequence, 'number_without_story_spread');
    }
    if (entry.isExpected && number === null) report(entry.sequence, 'expected_without_number');
    return entry.role === '' ? [] : [{ sequence: entry.sequence, role: entry.role, researchNumber: number, isExpected: entry.isExpected }];
  });
  for (const sequences of owners.values()) {
    if (sequences.length > 1) for (const sequence of sequences) report(sequence, 'number_duplicate');
  }
  return { issues, entries: issues.size === 0 && entries.length > 0 ? entries : null };
}

/** מה ישתנה בשמירה, מקום אחר מקום. `before` ריק – לא היה מבנה שמור. */
export interface StructureChange {
  sequence: number;
  before: EditionStructureEntry | null;
  after: EditionStructureEntry;
}

export function structureChanges(structure: EditionStructure | null, entries: readonly EditionStructureEntry[]): StructureChange[] {
  const previous = new Map((structure?.entries ?? []).map((entry) => [entry.sequence, entry]));
  return entries.flatMap((after) => {
    const before = previous.get(after.sequence) ?? null;
    const isSame =
      before?.role === after.role &&
      before.researchNumber === after.researchNumber &&
      before.isExpected === after.isExpected;
    return isSame ? [] : [{ sequence: after.sequence, before, after }];
  });
}

export function buildStructureChanges(
  editionId: string,
  entries: readonly EditionStructureEntry[],
  baseRevision: number,
  decidedBy: string,
  now: Date,
  newId: () => string = () => crypto.randomUUID(),
): DatasetChanges {
  return {
    editionStructures: [
      {
        id: newId(),
        editionId,
        revision: baseRevision + 1,
        entries: entries.map((entry) => ({ ...entry })),
        decidedBy,
        decidedAt: now.toISOString(),
      },
    ],
  };
}

/** האם הרשומות עומדות בכללים: כל מקום פעם אחת, מספרים ייחודיים, ומספר לכפולת סיפור בלבד. */
export function isValidStructure(slots: readonly StructureSlot[], entries: readonly EditionStructureEntry[]): boolean {
  const kinds = new Map(slots.map((slot) => [slot.sequence, slot.kind]));
  const numbers = entries.flatMap((entry) => entry.researchNumber ?? []);
  return (
    entries.length === kinds.size &&
    new Set(entries.map((entry) => entry.sequence)).size === entries.length &&
    new Set(numbers).size === numbers.length &&
    entries.every(
      (entry) =>
        kinds.has(entry.sequence) &&
        (entry.role !== 'story_spread' || kinds.get(entry.sequence) === 'spread') &&
        (entry.researchNumber === null ||
          (entry.role === 'story_spread' &&
            Number.isInteger(entry.researchNumber) &&
            entry.researchNumber >= 1 &&
            entry.researchNumber <= MAX_RESEARCH_NUMBER)) &&
        (!entry.isExpected || entry.researchNumber !== null),
    )
  );
}

/** בדיקת כתיבה, כמו `private.guard_edition_structure` במסד. `null` – הכתיבה מותרת. */
export function checkEditionStructureWrite(
  dataset: StudyDataset,
  record: EditionStructure,
): 'invalid' | 'duplicate' | 'server_outdated' | null {
  if (dataset.editionStructures === null) return 'server_outdated';
  const slots = new Map<number, StructureSlot>();
  for (const image of dataset.referenceImages) {
    if (image.editionId === record.editionId) slots.set(image.sequence, { sequence: image.sequence, kind: image.kind });
  }
  if (slots.size === 0 || !isValidStructure([...slots.values()], record.entries)) return 'invalid';
  const last = latestEditionStructures(dataset.editionStructures).get(record.editionId);
  return record.revision === (last?.revision ?? 0) + 1 ? null : 'duplicate';
}
