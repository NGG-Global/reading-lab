import type { PrintedLanguage, ReconciliationCause, ReconciliationStatus, StudyDataset } from '../models';
import { recordingKeyFor, referenceCode, type ChildAnalysis } from './analysisExports';
import type { SavedSection } from './analysisRuns';
import { observationKey, physicalFixationKey, type FixationObservation } from './fixationDataset';
import { PA_LANGUAGES, printAttentionRatio, type CountableSection } from './printAttention';

/*
 * התאמה בין התצפיות לסכומים המאושרים (שלב 18E). הסכומים נבנים מחדש מהתצפיות שסומנו
 * ככלולות, בלי לקרוא את סכומי המקטעים, ומושווים למה שנספר בפועל: לכל מקטע, לכל הקלטה
 * וכפולה ולכל ילד/ה ושפה, ולבסוף ליחס עצמו. פער חוסם ייצוא מאושר של תצפיות. דבר אינו
 * מתוקן כאן: לא התצפיות, לא האישור ולא היחס.
 *
 * דיוק: הסכומים המאושרים מעוגלים ל-0.001 ms, ולכן סכום ששונה מהם בעד 0.001 ms נחשב זהה.
 * הסטייה המותרת ביחס נגזרת מאותו עיגול: מספר המקטעים × 0.001 חלקי המכנה.
 */

export const DURATION_TOLERANCE_MS = 0.001;
const NS_PER_MS = 1_000_000;
/** רעש ייצוג של נקודה צפה ביחס שמעוגל ל-12 ספרות. */
const RATIO_EPSILON = 1e-12;

export interface DurationSums {
  printMs: number;
  illustrationMs: number;
  printCount: number;
  illustrationCount: number;
}

export interface ReconciliationRow {
  level: 'section' | 'spread' | 'participant';
  childId: string;
  participantCode: string;
  recordingKey: string | null;
  referenceCode: string | null;
  printedLanguage: PrintedLanguage | null;
  expected: DurationSums;
  /** `null` – הקבצים של המקטע (או של אחד המקטעים) אינם פתוחים, ואין ממה לבנות מחדש. */
  actual: DurationSums | null;
  /** היחס שחושב והיחס שנבנה מהתצפיות. ברמת הילד/ה בלבד. */
  ratio: { expected: number | null; actual: number | null } | null;
  causes: ReconciliationCause[];
}

export interface FixationReconciliation {
  status: ReconciliationStatus;
  rows: ReconciliationRow[];
  /** שורות עם פער. ריק – אין פער. */
  findings: ReconciliationRow[];
  /** מקטעים שנספרים לפי סכומים שמורים, והקבצים שלהם אינם פתוחים. */
  missingSectionCount: number;
  /** אישורים שמורים שאינם תקפים עוד, ולכן אינם נספרים. */
  outdatedSectionCount: number;
  /** מפתחות התצפיות שאותו קיבוע פיזי נכלל בהן יותר מפעם אחת. */
  doubleCountedKeys: ReadonlySet<string>;
}

interface NsSums {
  printNs: number;
  illustrationNs: number;
  printCount: number;
  illustrationCount: number;
}

const emptySums = (): NsSums => ({ printNs: 0, illustrationNs: 0, printCount: 0, illustrationCount: 0 });

/** המשך בננושניות שלמות: סכום של מספרים שלמים אינו תלוי בסדר השורות. */
function addObservation(sums: NsSums, observation: FixationObservation): void {
  const ns = Math.round((observation.record.durationMs ?? 0) * NS_PER_MS);
  if (observation.category === 'print') {
    sums.printNs += ns;
    sums.printCount += 1;
  } else if (observation.category === 'illustration') {
    sums.illustrationNs += ns;
    sums.illustrationCount += 1;
  }
}

function toDurations(sums: NsSums): DurationSums {
  return {
    printMs: sums.printNs / NS_PER_MS,
    illustrationMs: sums.illustrationNs / NS_PER_MS,
    printCount: sums.printCount,
    illustrationCount: sums.illustrationCount,
  };
}

function expectedOf(sections: readonly CountableSection[]): DurationSums {
  const result: DurationSums = { printMs: 0, illustrationMs: 0, printCount: 0, illustrationCount: 0 };
  for (const { totals } of sections) {
    result.printMs += totals.print.ms;
    result.illustrationMs += totals.illustration.ms;
    result.printCount += totals.print.count;
    result.illustrationCount += totals.illustration.count;
  }
  return result;
}

function causesOf(
  expected: DurationSums,
  actual: DurationSums,
  sectionCount: number,
  doubleCounted: boolean,
): ReconciliationCause[] {
  const causes: ReconciliationCause[] = [];
  if (doubleCounted) causes.push('double_counted');
  for (const [count, ms] of [
    ['printCount', 'printMs'],
    ['illustrationCount', 'illustrationMs'],
  ] as const) {
    if (actual[count] < expected[count]) causes.push('missing_rows');
    else if (actual[count] > expected[count]) causes.push('extra_rows');
    // רעש ייצוג של סכום בנקודה צפה קטן בהרבה מהעיגול, ולכן נוסף לו שוליים של אלפית ממנו.
    else if (Math.abs(actual[ms] - expected[ms]) > DURATION_TOLERANCE_MS * (sectionCount + 0.001)) {
      causes.push('duration_differs');
    }
  }
  return [...new Set(causes)];
}

export function reconcileFixations(
  dataset: StudyDataset,
  observations: readonly FixationObservation[],
  analyses: readonly ChildAnalysis[],
  saved: readonly SavedSection[] | null,
): FixationReconciliation {
  const bySection = new Map<string, NsSums>();
  const included = new Map<string, string>();
  const doubleCountedKeys = new Set<string>();
  const doubleCountedSections = new Set<string>();
  const loadedSections = new Set<string>();
  for (const observation of observations) {
    const { sectionKey } = observation.context;
    if (sectionKey === null) continue;
    loadedSections.add(sectionKey);
    if (observation.exclusion !== null) continue;
    const sums = bySection.get(sectionKey) ?? emptySums();
    addObservation(sums, observation);
    bySection.set(sectionKey, sums);
    // רק קיבוע שמופיע שוב יכול להיספר פעמיים; כך אין צורך במפתח לכל שורה.
    if (!observation.repeated) continue;
    const physical = physicalFixationKey(observation.record);
    if (physical === null) continue;
    const key = observationKey(observation);
    const other = included.get(physical);
    if (other === undefined) included.set(physical, key);
    else {
      doubleCountedKeys.add(other).add(key);
      doubleCountedSections.add(sectionKey);
    }
  }

  const rows: ReconciliationRow[] = [];
  let missingSectionCount = 0;
  const actualOf = (sections: readonly CountableSection[]): DurationSums | null => {
    const sums = emptySums();
    for (const section of sections) {
      if (!loadedSections.has(section.key)) return null;
      const part = bySection.get(section.key);
      if (part === undefined) continue;
      sums.printNs += part.printNs;
      sums.illustrationNs += part.illustrationNs;
      sums.printCount += part.printCount;
      sums.illustrationCount += part.illustrationCount;
    }
    return toDurations(sums);
  };

  for (const { child, pa } of analyses) {
    for (const language of PA_LANGUAGES) {
      const result = pa[language];
      if (result.sections.length === 0) continue;
      const base = { childId: child.id, participantCode: child.code, printedLanguage: language };
      const compare = (
        level: ReconciliationRow['level'],
        sections: readonly CountableSection[],
        recordingKey: string | null,
        reference: string | null,
      ): ReconciliationRow => {
        const expected = expectedOf(sections);
        const actual = actualOf(sections);
        const doubled = sections.some((section) => doubleCountedSections.has(section.key));
        return {
          ...base,
          level,
          recordingKey,
          referenceCode: reference,
          expected,
          actual,
          ratio: null,
          causes: actual === null ? [] : causesOf(expected, actual, sections.length, doubled),
        };
      };

      const spreads = new Map<string, CountableSection[]>();
      for (const section of result.sections) {
        const recordingKey = section.recording === null ? null : recordingKeyFor(dataset, section.recording);
        const reference = referenceCode(dataset, section.referenceImageId);
        rows.push(compare('section', [section], recordingKey, reference));
        if (!loadedSections.has(section.key)) missingSectionCount += 1;
        const spread = JSON.stringify([recordingKey, reference]);
        const list = spreads.get(spread) ?? [];
        list.push(section);
        spreads.set(spread, list);
      }
      for (const [key, sections] of spreads) {
        const [recordingKey, reference] = JSON.parse(key) as [string | null, string | null];
        rows.push(compare('spread', sections, recordingKey, reference));
      }

      const total = compare('participant', result.sections, null, null);
      if (total.actual !== null) {
        const actual = printAttentionRatio(total.actual.printMs, total.actual.illustrationMs);
        const denominator = total.actual.printMs + total.actual.illustrationMs;
        const tolerance =
          denominator === 0 ? 0 : (result.sections.length * DURATION_TOLERANCE_MS) / denominator + RATIO_EPSILON;
        const same =
          actual === null || result.ratio === null
            ? actual === result.ratio
            : Math.abs(actual - result.ratio) <= tolerance;
        total.ratio = { expected: result.ratio, actual };
        if (!same) total.causes.push('ratio_differs');
      } else total.ratio = { expected: result.ratio, actual: null };
      rows.push(total);
    }
  }

  const findings = rows.filter((row) => row.causes.length > 0);
  return {
    status:
      rows.length === 0
        ? 'nothing_counted'
        : findings.length > 0
          ? 'discrepancy'
          : missingSectionCount > 0
            ? 'incomplete'
            : 'reconciled',
    rows,
    findings,
    missingSectionCount,
    outdatedSectionCount: (saved ?? []).filter((entry) => entry.status === 'outdated').length,
    doubleCountedKeys,
  };
}
