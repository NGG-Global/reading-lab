import type {
  AoiSet,
  GazeCategory,
  LocalAoiBasis,
  LocalAoiOutcome,
  LocalAoiSectionBlocker,
  LocalAoiSkip,
  StudyDataset,
} from '../models';
import { createAoiClassifier, type AoiPointOutcome } from './aoiGeometry';
import { aoiSetGeometry } from './aoiSets';
import type { GazeAnalysis, GazeSectionSummary } from './gazeImport';
import type { FixationRecord } from './gazeRecords';
import { locateFixation, resolveLocalSetup } from './localMeasurement';

export type { LocalAoiBasis, LocalAoiOutcome, LocalAoiSectionBlocker, LocalAoiSkip } from '../models';

/*
 * סיווג מקומי של קיבועים ממופים מול הגדרת AOI מאושרת, והשוואה לשיוך של Pupil Cloud
 * (שלב 16). הכול בזיכרון ובפונקציות טהורות: ההשוואה אינה משנה את הקטגוריה של Pupil ואינה
 * נשלחת לשום מקום. המדידה הנספרת בריצת `local_aoi` מחושבת ב-`localMeasurement` (שלב 18B),
 * באותם תנאים ובאותו מנוע; כאן אין השפעה על סכומים, אישורים או קבצים. שני המקורות מזוהים בנפרד: `pupil_aoi` – התוויות שבייצוא והשיוך המפורש שלהן;
 * `local_aoi` – גרסת ה-AOI המאושרת (מזהה, מספר גרסה וגיבוב הגאומטריה).
 *
 * הסיווג נעשה רק כשמערכת הצירים זהה בוודאות סבירה: ייצוא Reference/Auto Image Mapper
 * (קואורדינטות בפיקסלים של תמונת הייחוס), תיקייה ששויכה במפורש לגרסת תמונה בספרייה, גרסת
 * AOI מאושרת ושלמה של אותה גרסת תמונה, ותמונת ייחוס בייצוא שמידותיה זהות למידות ההגדרה.
 * תמונה בייצוא שתוכנה זהה לגרסה בספרייה – ההתאמה אומתה בתוכן; תוכן שונה (למשל JPEG מול
 * PNG) – ההתאמה נשענת על השיוך של הסוקר/ת ועל המידות בלבד, ומסומנת.
 *
 * הנחה שטרם נבדקה מול ייצוא אמיתי: `fixation x [px]` ו-`fixation y [px]` נמדדים מהפינה
 * השמאלית העליונה של תמונת הייחוס, ציר y כלפי מטה, באותן יחידות כמו קצוות הפיקסלים של
 * ההגדרה. התיעוד של Pupil Labs אינו מפרט את הראשית.
 */

/** השיוך של Pupil Cloud לקיבוע: קטגוריית המבט שנקבעה מהתוויות, או הסגר. */
export type PupilAoiState = GazeCategory | 'quarantined';

/** שלוש קבוצות שקובעות את יחס הקשב לטקסט: טקסט, איור, וכל השאר. */
export type AttentionClass = 'print' | 'illustration' | 'other';

export interface LocalAoiSetReference {
  source: 'local_aoi';
  setId: string;
  versionNumber: number;
  geometrySha256: string;
}

/** תוצאה של קיבוע אחד בשני המקורות. */
export interface LocalAoiFixationResult {
  fileSha: string;
  line: number;
  fixationId: string;
  durationMs: number | null;
  pupil: { source: 'pupil_aoi'; state: PupilAoiState; labelIds: readonly string[] };
  local: { source: 'local_aoi'; outcome: LocalAoiOutcome | LocalAoiSkip; regionIds: string[] };
}

export interface ComparisonCell {
  count: number;
  /** סכום המשכים, במילישניות. קיבוע ללא משך תקין נספר בלבד. */
  ms: number;
}

export interface AttentionBySource {
  printMs: number;
  illustrationMs: number;
  /** `print / (print + illustration)`; `null` – המכנה אפס. */
  ratio: number | null;
}

export interface LocalAoiSectionComparison {
  sectionKey: string;
  section: GazeSectionSummary;
  blockers: LocalAoiSectionBlocker[];
  basis: LocalAoiBasis | null;
  aoiSet: LocalAoiSetReference | null;
  fixations: LocalAoiFixationResult[];
  /** טבלת השוואה: מצב Pupil → תוצאה מקומית → מספר ומשך. רק קיבועים שאינם בהסגר. */
  matrix: Map<PupilAoiState, Map<LocalAoiOutcome | LocalAoiSkip, ComparisonCell>>;
  /** קיבועים שמופו אל התמונה, אינם בהסגר, ויש להם תוצאה מקומית. */
  compared: ComparisonCell;
  /** מתוכם: אותה קבוצה (טקסט, איור או אחר) בשני המקורות. */
  agreeing: ComparisonCell;
  quarantinedCount: number;
  /**
   * האם יש בייצוא שיוך AOI של Pupil Cloud (שלב 18A). בלעדיו אין למה להשוות: `compared`
   * ו-`agreeing` נשארים ריקים, והיחס המקומי מחושב כרגיל.
   */
  hasPupilAssignment: boolean;
  /**
   * היחס המקומי ללא תלות בתוויות של Pupil Cloud: כולל גם קיבועים שהוסגרו רק בגלל
   * התוויות של Pupil Cloud ולא בגלל הקיבוע עצמו. לתצוגה בלבד; אינו נספר ואינו מיוצא.
   */
  independent: { attention: AttentionBySource; labelOnlyQuarantineCount: number } | null;
  attention: { pupil: AttentionBySource; local: AttentionBySource } | null;
}

export interface LocalAoiComparison {
  sections: LocalAoiSectionComparison[];
  /** סיכום על פני המקטעים שסווגו. */
  totals: {
    classifiedSectionCount: number;
    blockedSectionCount: number;
    /** מקטעים שסווגו מקומית ואין להם שיוך AOI של Pupil Cloud: אינם נספרים כיום בניתוח. */
    withoutPupilAssignmentCount: number;
    compared: ComparisonCell;
    agreeing: ComparisonCell;
    matrix: Map<PupilAoiState, Map<LocalAoiOutcome | LocalAoiSkip, ComparisonCell>>;
  };
}

export const LOCAL_AOI_OUTCOMES: readonly (LocalAoiOutcome | LocalAoiSkip)[] = [
  'print',
  'illustration',
  'other_print',
  'other_page',
  'ignored',
  'none',
  'unresolved',
  'outside_image',
  'not_mapped',
  'invalid_coordinates',
];

export const PUPIL_AOI_STATES: readonly PupilAoiState[] = [
  'print',
  'illustration',
  'other_print',
  'other_page',
  'off_book',
  'mapping_missing',
  'unknown',
  'quarantined',
];

/** הקבוצה לחישוב יחס הקשב: רק טקסט ואיור נכנסים ליחס. */
export function attentionClassOf(value: PupilAoiState | LocalAoiOutcome | LocalAoiSkip): AttentionClass {
  if (value === 'print') return 'print';
  if (value === 'illustration') return 'illustration';
  return 'other';
}

function outcomeOf(result: AoiPointOutcome | { kind: LocalAoiSkip }): {
  outcome: LocalAoiOutcome | LocalAoiSkip;
  regionIds: string[];
} {
  switch (result.kind) {
    case 'category':
      return { outcome: result.category, regionIds: result.regionIds };
    case 'ignored':
      return { outcome: 'ignored', regionIds: result.regionIds };
    case 'unresolved':
      return { outcome: 'unresolved', regionIds: result.regionIds };
    case 'none':
      return { outcome: 'none', regionIds: [] };
    case 'outside_image':
    case 'not_mapped':
    case 'invalid_coordinates':
      return { outcome: result.kind, regionIds: [] };
  }
}

function addCell(cell: ComparisonCell, durationMs: number | null): void {
  cell.count += 1;
  if (durationMs !== null) cell.ms += durationMs;
}

function emptyCell(): ComparisonCell {
  return { count: 0, ms: 0 };
}

type Matrix = Map<PupilAoiState, Map<LocalAoiOutcome | LocalAoiSkip, ComparisonCell>>;

function addToMatrix(matrix: Matrix, pupil: PupilAoiState, local: LocalAoiOutcome | LocalAoiSkip, durationMs: number | null) {
  const row = matrix.get(pupil) ?? new Map<LocalAoiOutcome | LocalAoiSkip, ComparisonCell>();
  const cell = row.get(local) ?? emptyCell();
  addCell(cell, durationMs);
  row.set(local, cell);
  matrix.set(pupil, row);
}

function ratioOf(printMs: number, illustrationMs: number): AttentionBySource {
  const denominator = printMs + illustrationMs;
  return { printMs, illustrationMs, ratio: denominator > 0 ? printMs / denominator : null };
}

/** החסמים של מקטע, וההגדרה והבסיס כשאין חסם. */
function sectionSetup(
  dataset: StudyDataset,
  analysis: GazeAnalysis,
  section: GazeSectionSummary,
): { blockers: LocalAoiSectionBlocker[]; set: AoiSet | null; basis: LocalAoiBasis | null } {
  const report =
    section.origin === 'pupil' ? analysis.pupilGroups.find((entry) => entry.group.id === section.groupId) : undefined;
  if (report === undefined) return { blockers: ['not_native_export'], set: null, basis: null };
  return resolveLocalSetup(
    dataset,
    report.analysis.variant,
    report.confirmedChoice?.imageId ?? null,
    report.group.referenceImage,
  );
}

function pupilStateOf(record: FixationRecord): PupilAoiState {
  if (record.quarantine !== null || record.category === null) return 'quarantined';
  return record.category;
}

/**
 * מסווג מקומית את הקיבועים של כל מקטע בייצוא המקורי ומשווה לשיוך של Pupil Cloud. מקטע
 * שאינו עומד בתנאים מקבל את החסמים שלו ואינו מסווג. פונקציה טהורה.
 */
export function buildLocalAoiComparison(dataset: StudyDataset, analysis: GazeAnalysis): LocalAoiComparison {
  const recordsBySection = new Map<string, FixationRecord[]>();
  for (const record of analysis.fixations) {
    if (record.sectionKey === null) continue;
    const list = recordsBySection.get(record.sectionKey) ?? [];
    list.push(record);
    recordsBySection.set(record.sectionKey, list);
  }
  const totals: LocalAoiComparison['totals'] = {
    classifiedSectionCount: 0,
    blockedSectionCount: 0,
    withoutPupilAssignmentCount: 0,
    compared: emptyCell(),
    agreeing: emptyCell(),
    matrix: new Map(),
  };
  const sections: LocalAoiSectionComparison[] = [];
  for (const section of analysis.sections) {
    if (section.origin !== 'pupil') continue;
    const { blockers, set, basis } = sectionSetup(dataset, analysis, section);
    const comparison: LocalAoiSectionComparison = {
      sectionKey: section.key,
      section,
      blockers,
      basis,
      aoiSet:
        set === null
          ? null
          : { source: 'local_aoi', setId: set.id, versionNumber: set.versionNumber, geometrySha256: set.geometrySha256 },
      fixations: [],
      matrix: new Map(),
      compared: emptyCell(),
      agreeing: emptyCell(),
      quarantinedCount: 0,
      hasPupilAssignment: analysis.pupilGroups.some(
        (entry) => entry.group.id === section.groupId && entry.analysis.hasAoiFile,
      ),
      independent: null,
      attention: null,
    };
    sections.push(comparison);
    if (set === null) {
      totals.blockedSectionCount += 1;
      continue;
    }
    totals.classifiedSectionCount += 1;
    if (!comparison.hasPupilAssignment) totals.withoutPupilAssignmentCount += 1;
    const classifier = createAoiClassifier(aoiSetGeometry(set));
    let pupilPrint = 0;
    let pupilIllustration = 0;
    let localPrint = 0;
    let localIllustration = 0;
    let labelOnlyPrint = 0;
    let labelOnlyIllustration = 0;
    let labelOnlyQuarantineCount = 0;
    for (const record of recordsBySection.get(section.key) ?? []) {
      const pupilState = pupilStateOf(record);
      const local = outcomeOf(locateFixation(record, classifier));
      comparison.fixations.push({
        fileSha: record.fileSha,
        line: record.line,
        fixationId: record.fixationId,
        durationMs: record.durationMs,
        pupil: { source: 'pupil_aoi', state: pupilState, labelIds: record.labelIds },
        local: { source: 'local_aoi', outcome: local.outcome, regionIds: local.regionIds },
      });
      if (pupilState === 'quarantined') {
        comparison.quarantinedCount += 1;
        if (record.fundamentalQuarantine === null) {
          labelOnlyQuarantineCount += 1;
          if (local.outcome === 'print') labelOnlyPrint += record.durationMs ?? 0;
          if (local.outcome === 'illustration') labelOnlyIllustration += record.durationMs ?? 0;
        }
        continue;
      }
      addToMatrix(comparison.matrix, pupilState, local.outcome, record.durationMs);
      addToMatrix(totals.matrix, pupilState, local.outcome, record.durationMs);
      const duration = record.durationMs ?? 0;
      if (pupilState === 'print') pupilPrint += duration;
      if (pupilState === 'illustration') pupilIllustration += duration;
      if (local.outcome === 'print') localPrint += duration;
      if (local.outcome === 'illustration') localIllustration += duration;
      if (!comparison.hasPupilAssignment) continue;
      if (local.outcome === 'not_mapped' || local.outcome === 'invalid_coordinates') continue;
      addCell(comparison.compared, record.durationMs);
      addCell(totals.compared, record.durationMs);
      if (attentionClassOf(pupilState) === attentionClassOf(local.outcome)) {
        addCell(comparison.agreeing, record.durationMs);
        addCell(totals.agreeing, record.durationMs);
      }
    }
    comparison.independent = {
      attention: ratioOf(localPrint + labelOnlyPrint, localIllustration + labelOnlyIllustration),
      labelOnlyQuarantineCount,
    };
    comparison.attention = {
      pupil: ratioOf(pupilPrint, pupilIllustration),
      local: ratioOf(localPrint, localIllustration),
    };
  }
  return { sections, totals };
}
