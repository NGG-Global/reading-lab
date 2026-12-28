import type { CoverageLanguage, CoverageRow, StoryId } from '../models';
import type { ReferenceMatchBasis } from './enrichmentInventory';
import { STORY_IDS } from './studyProtocol';

/*
 * עזרה בהתאמת העשרות לפי שם (שלב 21A). שם הוא הצעה בלבד: הוא נקרא מהמסך או מהתיקייה,
 * נשאר בזיכרון, אינו נשמר ולעולם אינו מאשר שיוך. סדר הראיות: תוכן זהה, שיוך שאושר,
 * מהדורה ומידות מתאימות, ורק אז השם.
 */

export interface BookAlias {
  storyId: StoryId;
  /** הקיצור שבשמות ההעשרות, למשל `NMW`. */
  code: string;
}

export const DEFAULT_BOOK_ALIASES: readonly BookAlias[] = [
  { storyId: STORY_IDS.noMatterWhat, code: 'NMW' },
  { storyId: STORY_IDS.secondStory, code: 'HUG' },
];

const LANGUAGE_CODES: Record<string, CoverageLanguage> = { HE: 'hebrew', EN: 'english' };
export const ALIAS_PATTERN = /^[A-Z][A-Z0-9]{1,11}$/;

export interface NameSuggestion {
  storyId: StoryId;
  language: CoverageLanguage;
  ordinal: number;
  /** מה שאחרי המספר, למשל `_V2`. להצגה בלבד. */
  suffix: string;
}

/** `NMW_HE_01`, גם עם סיומת. `null` – השם אינו לפי המוסכמה, וזה תקין. */
export function parseEnrichmentName(name: string | null, aliases: readonly BookAlias[] = DEFAULT_BOOK_ALIASES): NameSuggestion | null {
  const match = /^([A-Za-z][A-Za-z0-9]*)[_\-\s]+(HE|EN)[_\-\s]+0*([1-9]\d{0,2})(?!\d)(.*)$/i.exec((name ?? '').trim());
  if (match === null) return null;
  const [, code = '', languageCode = '', ordinal = '', suffix = ''] = match;
  const owners = aliases.filter((alias) => alias.code === code.toUpperCase());
  const [alias] = owners;
  const language = LANGUAGE_CODES[languageCode.toUpperCase()];
  if (alias === undefined || owners.length > 1 || language === undefined) return null;
  return { storyId: alias.storyId, language, ordinal: Number(ordinal), suffix };
}

/** השם המומלץ להעשרה של כפולה, לפי המוסכמה. `null` – לספר אין קיצור. */
export function enrichmentNameFor(
  target: { storyId: StoryId | null; language: CoverageLanguage; ordinal: number },
  aliases: readonly BookAlias[] = DEFAULT_BOOK_ALIASES,
): string | null {
  const alias = aliases.find((entry) => entry.storyId === target.storyId);
  if (alias === undefined || !ALIAS_PATTERN.test(alias.code)) return null;
  return `${alias.code}_${target.language === 'hebrew' ? 'HE' : 'EN'}_${String(target.ordinal).padStart(2, '0')}`;
}

/** הראיה החזקה ביותר לשיוך. שם או מידות אינם מספיקים לאישור. */
export function strongestEvidence(facts: {
  isExact: boolean;
  isConfirmed: boolean;
  hasCompatibleDimensions: boolean;
  hasName: boolean;
}): ReferenceMatchBasis {
  if (facts.isExact) return 'exact';
  if (facts.isConfirmed) return 'confirmed';
  if (facts.hasCompatibleDimensions) return 'dimensions';
  return facts.hasName ? 'name' : 'none';
}

/** כפולה שתועד שהוצגה ואין לה העשרה, מרוכזת לכל הילדים. */
export interface MissingEnrichmentTarget {
  key: string;
  storyId: StoryId | null;
  language: CoverageLanguage;
  ordinal: number;
  participantCodes: string[];
  suggestedName: string | null;
}

export function missingEnrichmentTargets(rows: readonly CoverageRow[], aliases: readonly BookAlias[]): MissingEnrichmentTarget[] {
  const targets = new Map<string, MissingEnrichmentTarget>();
  for (const row of rows) {
    for (const cell of row.cells) {
      if (cell.status !== 'missing_enrichment') continue;
      const key = `${cell.editionId}|${String(cell.sequence)}`;
      const place = { storyId: row.storyId, language: row.language, ordinal: cell.ordinal };
      const target = targets.get(key) ?? { key, ...place, participantCodes: [], suggestedName: enrichmentNameFor(place, aliases) };
      if (!target.participantCodes.includes(row.child.code)) target.participantCodes.push(row.child.code);
      targets.set(key, target);
    }
  }
  return [...targets.values()].sort(
    (a, b) => (a.storyId ?? '').localeCompare(b.storyId ?? '') || a.language.localeCompare(b.language) || a.ordinal - b.ordinal,
  );
}
