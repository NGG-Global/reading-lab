import type {
  ChildParticipant,
  GazeCategory,
  H1ExclusionReason,
  H2ExclusionReason,
  PrintedLanguage,
  Recording,
  StudyDataset,
} from '../models';
import { excludeArchived } from './archive';
import { toCsv, type CsvCell } from './csv';
import { CSV_MIME_TYPE, type ExportFile } from './exportCsv';
import { GAZE_CATEGORIES, roundMs } from './gazeImport';
import {
  assessH3,
  buildH3ExclusionRows,
  buildH3ExportRows,
  H3_EXCLUSION_HEADERS,
  H3_EXPORT_FILENAME,
  H3_EXPORT_HEADERS,
  type H3ChildAssessment,
} from './h3Assessment';
import { compareKnownFirst, instantOf } from './pageTurnCoding';
import { listChildren } from './participants';
import {
  computePrintAttention,
  roundRatio,
  type ChildPrintAttention,
  type CountableSection,
  type PaLanguageResult,
} from './printAttention';
import { listEditionSlots } from './stimulusLibrary';

/*
 * זכאות לכל השערה וקובצי הניתוח ל-JASP (שלב 13).
 *
 * הזכאות נקבעת בנפרד לכל השערה: ילד/ה שאינו/ה זכאי/ת ל-H1 עשוי/ה להיות זכאי/ת ל-H3, וההפך.
 * H1 דורש שני יחסים תקפים (עברית ואנגלית) מאותו מפגש. H2 דורש בנוסף גיל בחודשים במפגש
 * שנבחר וציון גולמי של אוצר מילים ב-CDI-III – רק לאחר שצוות המחקר אישר במפורש שהשדה
 * `vocabularyScore` הוא ציון אוצר המילים ההבעתי הגולמי ואת פרוטוקול הניקוד. אין חישוב של
 * ציון מתוך השלמת השאלון, אין נורמות ואין שארית (residualisation). H3 – ההערכה הקיימת
 * (`assessH3`) כפי שהיא.
 *
 * כל הקבצים נבנים מאותה הערכה שמוצגת במסך. המזהה בכל הקבצים הוא קוד הנבדק כטקסט. ערך חסר
 * נכתב כתא ריק, יחסים כמספרים בין 0 ל-1 בנקודה עשרונית וללא סימן אחוז. אין כאן מבחן
 * סטטיסטי. הייצוא זמין בהדגמה בלבד (`canExport`).
 */

export type Eligibility<R extends string> = { eligible: true } | { eligible: false; reason: R; details: string[] };

export interface AnalysisOptions {
  /** המפגש שנבחר במפורש לכל ילד/ה (לפי מזהה הילד/ה). */
  sessionSelections: Readonly<Record<string, string>>;
  /**
   * צוות המחקר אישר במפורש ש-`vocabularyScore` הוא ציון אוצר המילים ההבעתי הגולמי של
   * CDI-III ואת פרוטוקול הניקוד. ברירת המחדל: לא אושר, ו-H2 אינו זכאי לאף ילד/ה.
   */
  cdiScoringVerified: boolean;
}

export interface ChildAnalysis {
  child: ChildParticipant;
  pa: ChildPrintAttention;
  /** הגיל בחודשים במפגש שנבחר, כפי שהוזן. `null` – לא הוזן או שלא נבחר מפגש. */
  ageMonths: number | null;
  /** ציון אוצר המילים הגולמי כפי שהוזן, כשיש לילד/ה שאלון CDI-III אחד בדיוק. */
  cdiVocabularyRaw: number | null;
  h1: Eligibility<H1ExclusionReason>;
  h2: Eligibility<H2ExclusionReason>;
  h3: H3ChildAssessment;
}

function languageDetails(prefix: 'he' | 'en', result: PaLanguageResult): string[] {
  return result.status === 'computed' ? [] : [`${prefix}_${result.status}`];
}

function assessH1(pa: ChildPrintAttention): Eligibility<H1ExclusionReason> {
  if (pa.child.status === 'withdrawn') return { eligible: false, reason: 'withdrawn', details: [] };
  if (pa.selectionRequired) {
    return {
      eligible: false,
      reason: 'session_selection_required',
      details: pa.candidateSessions.map((session) => `session_${String(session.sequence)}`),
    };
  }
  if (pa.session === null) return { eligible: false, reason: 'no_approved_gaze_data', details: [] };
  if (pa.hebrew.ratio === null || pa.english.ratio === null) {
    return {
      eligible: false,
      reason: 'pa_missing',
      details: [...languageDetails('he', pa.hebrew), ...languageDetails('en', pa.english)],
    };
  }
  return { eligible: true };
}

function assessH2(
  dataset: StudyDataset,
  pa: ChildPrintAttention,
  h1: Eligibility<H1ExclusionReason>,
  options: AnalysisOptions,
): Eligibility<H2ExclusionReason> {
  if (pa.child.status === 'withdrawn') return { eligible: false, reason: 'withdrawn', details: [] };
  const reasons: string[] = [];
  if (pa.paMean === null) {
    reasons.push('pa_mean_missing');
    if (!h1.eligible) reasons.push(`h1_${h1.reason}`, ...h1.details);
  }
  if (!options.cdiScoringVerified) reasons.push('cdi_scoring_not_verified');
  const questionnaires = dataset.questionnaires.filter(
    (questionnaire) => questionnaire.childId === pa.child.id && questionnaire.type === 'CDI-III',
  );
  const [questionnaire] = questionnaires;
  if (questionnaire === undefined) reasons.push('cdi_missing');
  else if (questionnaires.length > 1) reasons.push('cdi_multiple');
  else if (questionnaire.status !== 'completed') reasons.push('cdi_not_completed');
  else if (questionnaire.vocabularyScore === null) reasons.push('cdi_score_missing');
  if (pa.session?.ageMonths === null) reasons.push('age_missing');

  const [reason, ...details] = reasons;
  if (reason === undefined) return { eligible: true };
  return { eligible: false, reason: reason as H2ExclusionReason, details };
}

/** ההערכה המלאה לכל ילד/ה פעיל/ה: PA, גיל, ציון גולמי וזכאות לכל השערה. */
export function assessAnalysis(
  source: StudyDataset,
  sections: readonly CountableSection[],
  options: AnalysisOptions,
): ChildAnalysis[] {
  const dataset = excludeArchived(source);
  const printAttention = computePrintAttention(dataset, sections, options.sessionSelections);
  const h3ByChild = new Map(assessH3(dataset).map((assessment) => [assessment.child.id, assessment]));
  return printAttention.flatMap((pa) => {
    const h3 = h3ByChild.get(pa.child.id);
    if (h3 === undefined) return [];
    const questionnaires = dataset.questionnaires.filter(
      (questionnaire) => questionnaire.childId === pa.child.id && questionnaire.type === 'CDI-III',
    );
    const [only] = questionnaires;
    const h1 = assessH1(pa);
    return [
      {
        child: pa.child,
        pa,
        ageMonths: pa.session?.ageMonths ?? null,
        cdiVocabularyRaw: questionnaires.length === 1 && only !== undefined ? only.vocabularyScore : null,
        h1,
        h2: assessH2(dataset, pa, h1, options),
        h3,
      },
    ];
  });
}

/* ---------- קבצים ---------- */

export const H1_EXPORT_FILENAME = 'H1_Paired_T_Test.csv';
export const H2_EXPORT_FILENAME = 'H2_Multiple_Regression.csv';
export const MASTER_EXPORT_FILENAME = 'Daniel_Test_Master.csv';
export const EXCLUSIONS_EXPORT_FILENAME = 'Exclusions.csv';
export const DICTIONARY_EXPORT_FILENAME = 'Data_Dictionary.csv';
export const RECORDING_METRICS_FILENAME = 'Recording_Metrics.csv';
export const SPREAD_METRICS_FILENAME = 'Spread_Metrics.csv';

/**
 * מזהה ניתוח יציב שאינו מספרי: `P_` ואחריו קוד הנבדק/ת כפי שהוא. מונע מתוכנה
 * סטטיסטית לפרש קוד כמו `007` כמספר. בקובצי ההשערות נשאר `participant_id` בלבד.
 */
export function analysisIdOf(code: string): string {
  return `P_${code}`;
}

const CATEGORY_COLUMNS = GAZE_CATEGORIES.flatMap((category) => [`${category}_ms`, `${category}_count`]);

/** קטגוריות שקיימות במדידה לפי AOI מקומי בלבד (שלב 18B). במקור אחר – תא ריק, לא 0. */
const LOCAL_ONLY_COLUMNS = ['ignore_ms', 'ignore_count', 'outside_all_aois_ms', 'outside_all_aois_count'];
const MAPPING_QUALITY_COLUMNS = ['fixation_rows', 'quarantined_rows', 'mapped_fixation_share'];
const SOURCE_COLUMNS = ['measurement_source', 'aoi_geometry_sha256', 'classification_algorithm'];

export const H1_EXPORT_HEADERS = [
  'participant_id',
  'pa_he',
  'pa_en',
  'pa_he_minus_en',
  'print_ms_he',
  'illustration_ms_he',
  'print_ms_en',
  'illustration_ms_en',
] as const;

export const H2_EXPORT_HEADERS = ['participant_id', 'pa_mean', 'cdi_expressive_vocabulary_raw', 'age_months'] as const;

export const MASTER_EXPORT_HEADERS = [
  'participant_id',
  'analysis_id',
  'sex',
  'participant_status',
  'pa_session_number',
  'pa_session_basis',
  'print_ms_he',
  'illustration_ms_he',
  'sections_he',
  'pa_he',
  'print_ms_en',
  'illustration_ms_en',
  'sections_en',
  'pa_en',
  'pa_mean',
  'pa_he_minus_en',
  'age_months',
  'cdi_vocabulary_score_raw',
  'cdi_scoring_verified',
  'first_turn',
  'hebrew_consistent',
  'eligible_h1',
  'reason_h1',
  'eligible_h2',
  'reason_h2',
  'eligible_h3',
  'reason_h3',
  'gaze_source_sha256',
  'reference_images',
  'aoi_versions',
  'measurement_source',
  'aoi_geometry_sha256',
  'classification_algorithm',
] as const;

export const DICTIONARY_HEADERS = [
  'variable',
  'files',
  'label',
  'label_he',
  'unit',
  'type',
  'allowed_values',
  'missing_meaning',
  'source',
] as const;

function joined(values: Iterable<string>): string | null {
  const list = [...new Set(values)].sort();
  return list.length === 0 ? null : list.join(';');
}

/** קוד קריא של גרסת תמונת ייחוס: מהדורה/מקום/גרסה. */
export function referenceCode(dataset: StudyDataset, imageId: string | null): string | null {
  if (imageId === null) return null;
  const image = dataset.referenceImages.find((entry) => entry.id === imageId);
  if (image === undefined) return null;
  const edition = dataset.stimulusEditions.find((entry) => entry.id === image.editionId);
  return `${edition?.editionCode ?? image.editionId}/${String(image.sequence)}/r${String(image.revision)}`;
}

export function countedSections(analysis: ChildAnalysis): CountableSection[] {
  return [...analysis.pa.hebrew.sections, ...analysis.pa.english.sections];
}

function exclusionRow(
  code: string,
  hypothesis: 'H1' | 'H2',
  eligibility: Eligibility<string>,
): CsvCell[][] {
  return eligibility.eligible
    ? []
    : [[code, hypothesis, eligibility.reason, eligibility.details.length === 0 ? null : eligibility.details.join(';')]];
}

function reasonOf(eligibility: Eligibility<string>): string | null {
  return eligibility.eligible ? null : eligibility.reason;
}

export function buildH1Rows(analyses: readonly ChildAnalysis[]): CsvCell[][] {
  return analyses.flatMap((analysis) =>
    analysis.h1.eligible
      ? [
          [
            analysis.child.code,
            analysis.pa.hebrew.ratio,
            analysis.pa.english.ratio,
            analysis.pa.paDifference,
            analysis.pa.hebrew.printMs,
            analysis.pa.hebrew.illustrationMs,
            analysis.pa.english.printMs,
            analysis.pa.english.illustrationMs,
          ],
        ]
      : [],
  );
}

export function buildH2Rows(analyses: readonly ChildAnalysis[]): CsvCell[][] {
  return analyses.flatMap((analysis) =>
    analysis.h2.eligible ? [[analysis.child.code, analysis.pa.paMean, analysis.cdiVocabularyRaw, analysis.ageMonths]] : [],
  );
}

export function buildMasterRows(
  dataset: StudyDataset,
  analyses: readonly ChildAnalysis[],
  options: AnalysisOptions,
): CsvCell[][] {
  return analyses.map((analysis) => {
    const { pa, h3 } = analysis;
    const sections = countedSections(analysis);
    return [
      analysis.child.code,
      analysisIdOf(analysis.child.code),
      analysis.child.sex,
      analysis.child.status,
      pa.session?.sequence ?? null,
      pa.basis,
      pa.hebrew.printMs,
      pa.hebrew.illustrationMs,
      pa.session === null ? null : pa.hebrew.sections.length,
      pa.hebrew.ratio,
      pa.english.printMs,
      pa.english.illustrationMs,
      pa.session === null ? null : pa.english.sections.length,
      pa.english.ratio,
      pa.paMean,
      pa.paDifference,
      analysis.ageMonths,
      analysis.cdiVocabularyRaw,
      options.cdiScoringVerified ? 1 : 0,
      h3.outcome.status === 'eligible' ? h3.outcome.firstTurn : null,
      h3.outcome.status === 'eligible' ? h3.outcome.hebrewConsistent : null,
      analysis.h1.eligible ? 1 : 0,
      reasonOf(analysis.h1),
      analysis.h2.eligible ? 1 : 0,
      reasonOf(analysis.h2),
      h3.outcome.status === 'eligible' ? 1 : 0,
      h3.outcome.status === 'eligible' ? null : h3.outcome.reason,
      joined(sections.flatMap((section) => section.sourceFileShas)),
      // במיפוי הכללי – מהסקירה של המקטע; בייצוא מקורי – מהשיוך המאושר של התיקייה.
      joined(sections.flatMap((section) => referenceCode(dataset, section.referenceImageId) ?? [])),
      joined(sections.map((section) => section.aoiVersion)),
      ...sourceCells(sections),
    ];
  });
}

export const RECORDING_METRICS_HEADERS: readonly string[] = [
  'participant_id',
  'analysis_id',
  'session_number',
  'printed_language',
  'recording_key',
  'clip_index',
  'recording_duration_s',
  'classification_status',
  'quality_review',
  'section_count',
  ...CATEGORY_COLUMNS,
  ...LOCAL_ONLY_COLUMNS,
  ...MAPPING_QUALITY_COLUMNS,
  'in_selected_session',
  'reference_images',
  'aoi_versions',
  'gaze_source_sha256',
  ...SOURCE_COLUMNS,
];

export const SPREAD_METRICS_HEADERS: readonly string[] = [
  'participant_id',
  'analysis_id',
  'recording_key',
  'session_number',
  'printed_language',
  'edition_code',
  'image_kind',
  'sequence_position',
  'spread_number',
  'research_spread_number',
  'research_role',
  'image_revision',
  'section_count',
  ...CATEGORY_COLUMNS,
  ...LOCAL_ONLY_COLUMNS,
  ...MAPPING_QUALITY_COLUMNS,
  'in_selected_session',
  'aoi_versions',
  'gaze_source_sha256',
  ...SOURCE_COLUMNS,
];

const LANGUAGE_CODES: Record<PrintedLanguage, string> = { hebrew: 'HE', english: 'EN', fictional_script: 'FS' };
const LANGUAGE_ORDER: Record<PrintedLanguage, number> = { hebrew: 0, english: 1, fictional_script: 2 };

/**
 * מספר הקטע של הקלטה בתוך התנאי שלה במפגש: לפי רגע ההקלטה, ולא ידוע בסוף לפי סדר
 * מערך הנתונים – לעולם לא לפי מזהה.
 */
function clipIndexOf(dataset: StudyDataset, recording: Recording): number {
  const siblings = dataset.recordings
    .filter((entry) => entry.sessionId === recording.sessionId && entry.conditionId === recording.conditionId)
    .map((entry, position) => ({ entry, position }))
    .sort(
      (a, b) =>
        compareKnownFirst(instantOf(a.entry.recordedAt), instantOf(b.entry.recordedAt)) || a.position - b.position,
    );
  return siblings.findIndex(({ entry }) => entry.id === recording.id) + 1;
}

/** מפתח קריא של הקלטה: קוד, מפגש, שפה וקטע (למשל `007A-S1-HE-1`). אינו מזהה פנימי. */
function recordingKeyOf(code: string, sessionNumber: number, language: PrintedLanguage | null, clip: number): string {
  return `${code}-S${String(sessionNumber)}-${language === null ? 'NA' : LANGUAGE_CODES[language]}-${String(clip)}`;
}

/** המפתח הקריא של הקלטה, כמו בקובצי הניתוח. `null` – ההקלטה אינה משויכת לילד/ה במחקר. */
export function recordingKeyFor(dataset: StudyDataset, recording: Recording): string | null {
  const session = dataset.sessions.find((entry) => entry.id === recording.sessionId);
  const child = listChildren(dataset.participants).find((entry) => entry.id === session?.childId);
  if (session === undefined || child === undefined) return null;
  const language = dataset.conditions.find((entry) => entry.id === recording.conditionId)?.printedLanguage ?? null;
  return recordingKeyOf(child.code, session.sequence, language, clipIndexOf(dataset, recording));
}

function categoryCells(sections: readonly CountableSection[]): CsvCell[] {
  return GAZE_CATEGORIES.flatMap((category: GazeCategory) => [
    roundMs(sections.reduce((sum, section) => sum + section.totals[category].ms, 0)),
    sections.reduce((sum, section) => sum + section.totals[category].count, 0),
  ]);
}

/** "מתעלמים" ו"מחוץ לכל AOI": נמדדים רק כשכל המקטעים סווגו לפי AOI מקומי. */
function localOnlyCells(sections: readonly CountableSection[]): CsvCell[] {
  const locals = sections.flatMap((section) => (section.local === null ? [] : [section.local]));
  if (locals.length === 0 || locals.length !== sections.length) return LOCAL_ONLY_COLUMNS.map(() => null);
  return (['ignore', 'outsideAllAois'] as const).flatMap((category) => [
    roundMs(locals.reduce((sum, local) => sum + local[category].ms, 0)),
    locals.reduce((sum, local) => sum + local[category].count, 0),
  ]);
}

/** שורות הקיבוע במקטעים, כמה מהן בהסגר, וחלק הקיבועים התקינים שיש להם תוצאת מיפוי. */
function mappingQualityCells(sections: readonly CountableSection[]): CsvCell[] {
  const rows = sections.reduce((sum, section) => sum + section.rowCount, 0);
  const quarantined = sections.reduce((sum, section) => sum + section.quarantinedRowCount, 0);
  const missing = sections.reduce((sum, section) => sum + section.totals.mapping_missing.count, 0);
  const valid = rows - quarantined;
  return [rows, quarantined, valid <= 0 ? null : roundRatio((valid - missing) / valid)];
}

function sourceCells(sections: readonly CountableSection[]): CsvCell[] {
  return [
    joined(sections.map((section) => section.measurementSource)),
    joined(sections.flatMap((section) => section.local?.aoi?.geometrySha256 ?? [])),
    joined(sections.flatMap((section) => section.local?.algorithm ?? [])),
  ];
}

interface RecordingGroup {
  analysis: ChildAnalysis;
  recording: Recording;
  sessionNumber: number;
  language: PrintedLanguage | null;
  clip: number;
  key: string;
  selected: boolean;
  sections: CountableSection[];
}

/** המקטעים שנספרו לפי הקלטה, לכל הילדים הפעילים ולכל המפגשים, בסדר קבוע. */
function recordingGroups(
  dataset: StudyDataset,
  analyses: readonly ChildAnalysis[],
  sections: readonly CountableSection[],
): RecordingGroup[] {
  const byChild = new Map(analyses.map((analysis, index) => [analysis.child.id, { analysis, index }]));
  const groups = new Map<string, RecordingGroup & { order: number }>();
  for (const section of sections) {
    if (!section.counted || section.recording === null || section.session === null || section.child === null) continue;
    const owner = byChild.get(section.child.id);
    if (owner === undefined) continue;
    let group = groups.get(section.recording.id);
    if (group === undefined) {
      const clip = clipIndexOf(dataset, section.recording);
      group = {
        analysis: owner.analysis,
        recording: section.recording,
        sessionNumber: section.session.sequence,
        language: section.printedLanguage,
        clip,
        key: recordingKeyOf(owner.analysis.child.code, section.session.sequence, section.printedLanguage, clip),
        selected: owner.analysis.pa.session?.id === section.session.id,
        sections: [],
        order: owner.index,
      };
      groups.set(section.recording.id, group);
    }
    group.sections.push(section);
  }
  return [...groups.values()].sort(
    (a, b) =>
      a.order - b.order ||
      a.sessionNumber - b.sessionNumber ||
      (a.language === null ? 3 : LANGUAGE_ORDER[a.language]) - (b.language === null ? 3 : LANGUAGE_ORDER[b.language]) ||
      a.clip - b.clip,
  );
}

/** שורה לכל הקלטה שיש בה מקטע שנספר: הסכומים לכל קטגוריית מבט, ללא יחס. */
export function buildRecordingMetricsRows(
  dataset: StudyDataset,
  analyses: readonly ChildAnalysis[],
  sections: readonly CountableSection[],
): CsvCell[][] {
  return recordingGroups(dataset, analyses, sections).map((group) => [
    group.analysis.child.code,
    analysisIdOf(group.analysis.child.code),
    group.sessionNumber,
    group.language,
    group.key,
    group.clip,
    group.recording.durationSeconds,
    group.recording.classificationStatus,
    group.recording.qualityReview,
    group.sections.length,
    ...categoryCells(group.sections),
    ...localOnlyCells(group.sections),
    ...mappingQualityCells(group.sections),
    group.selected ? 1 : 0,
    joined(group.sections.flatMap((section) => referenceCode(dataset, section.referenceImageId) ?? [])),
    joined(group.sections.map((section) => section.aoiVersion)),
    joined(group.sections.flatMap((section) => section.sourceFileShas)),
    ...sourceCells(group.sections),
  ]);
}

/** שורה לכל הקלטה ותמונת ייחוס: הסכומים של המקטעים שמופו לאותה תמונה. */
export function buildSpreadMetricsRows(
  dataset: StudyDataset,
  analyses: readonly ChildAnalysis[],
  sections: readonly CountableSection[],
): CsvCell[][] {
  const slotCache = new Map<string, ReturnType<typeof listEditionSlots>>();
  const slotsOf = (editionId: string) => {
    let slots = slotCache.get(editionId);
    if (slots === undefined) {
      slots = listEditionSlots(dataset, editionId);
      slotCache.set(editionId, slots);
    }
    return slots;
  };
  return recordingGroups(dataset, analyses, sections).flatMap((group) => {
    const byImage = new Map<string, CountableSection[]>();
    for (const section of group.sections) {
      if (section.referenceImageId === null) continue;
      const list = byImage.get(section.referenceImageId) ?? [];
      list.push(section);
      byImage.set(section.referenceImageId, list);
    }
    return [...byImage.entries()]
      .flatMap(([imageId, imageSections]) => {
        const image = dataset.referenceImages.find((entry) => entry.id === imageId);
        return image === undefined ? [] : [{ image, imageSections }];
      })
      .sort((a, b) => a.image.sequence - b.image.sequence || a.image.revision - b.image.revision)
      .map(({ image, imageSections }): CsvCell[] => {
        const edition = dataset.stimulusEditions.find((entry) => entry.id === image.editionId);
        const slot = slotsOf(image.editionId).find((entry) => entry.sequence === image.sequence);
        return [
          group.analysis.child.code,
          analysisIdOf(group.analysis.child.code),
          group.key,
          group.sessionNumber,
          group.language,
          edition?.editionCode ?? null,
          image.kind,
          image.sequence,
          image.kind === 'spread' ? (slot?.ordinal ?? null) : null,
          slot?.research?.researchNumber ?? null,
          slot?.research?.role ?? null,
          image.revision,
          imageSections.length,
          ...categoryCells(imageSections),
          ...localOnlyCells(imageSections),
          ...mappingQualityCells(imageSections),
          group.selected ? 1 : 0,
          joined(imageSections.map((section) => section.aoiVersion)),
          joined(imageSections.flatMap((section) => section.sourceFileShas)),
          ...sourceCells(imageSections),
        ];
      });
  });
}

export function buildExclusionRows(analyses: readonly ChildAnalysis[]): CsvCell[][] {
  return [
    ...analyses.flatMap((analysis) => exclusionRow(analysis.child.code, 'H1', analysis.h1)),
    ...analyses.flatMap((analysis) => exclusionRow(analysis.child.code, 'H2', analysis.h2)),
    ...buildH3ExclusionRows(analyses.map((analysis) => analysis.h3)),
  ];
}

export interface DictionaryEntry {
  variable: string;
  files: readonly string[];
  label: string;
  labelHe: string;
  unit: string | null;
  type: string;
  allowedValues: string | null;
  missing: string | null;
  source: string;
}

const H1 = H1_EXPORT_FILENAME;
const H2 = H2_EXPORT_FILENAME;
const H3 = H3_EXPORT_FILENAME;
const MASTER = MASTER_EXPORT_FILENAME;
const EXCLUSIONS = EXCLUSIONS_EXPORT_FILENAME;
const RECORDINGS = RECORDING_METRICS_FILENAME;
const SPREADS = SPREAD_METRICS_FILENAME;

const CATEGORY_LABELS: Record<GazeCategory, [string, string]> = {
  print: ['print (text AOI)', 'טקסט'],
  illustration: ['illustration AOI', 'איור'],
  other_print: ['other print on the page', 'טקסט אחר בעמוד'],
  other_page: ['other areas of the page', 'אזורים אחרים בעמוד'],
  off_book: ['gaze off the book (mapped, outside the reference image)', 'מבט מחוץ לספר'],
  mapping_missing: ['no mapping to the reference image', 'ללא מיפוי לתמונת הייחוס'],
  unknown: ['unknown category', 'קטגוריה לא ידועה'],
};

const categoryEntries: DictionaryEntry[] = GAZE_CATEGORIES.flatMap((category): DictionaryEntry[] => {
  const [label, labelHe] = CATEGORY_LABELS[category];
  return [
    {
      variable: `${category}_ms`,
      files: [RECORDINGS, SPREADS],
      label: `Sum of fixation durations: ${label}`,
      labelHe: `סכום משכי הקיבועים: ${labelHe}`,
      unit: 'ms',
      type: 'continuous',
      allowedValues: '>= 0 (0 = no fixation of this category in the counted sections)',
      missing: 'Never missing in a row',
      source: 'Approved, non-quarantined fixations of the counted sections (fixation file durations only)',
    },
    {
      variable: `${category}_count`,
      files: [RECORDINGS, SPREADS],
      label: `Number of fixations: ${label}`,
      labelHe: `מספר הקיבועים: ${labelHe}`,
      unit: 'count',
      type: 'count',
      allowedValues: '>= 0',
      missing: 'Never missing in a row',
      source: 'Approved, non-quarantined fixations of the counted sections',
    },
  ];
});

const LOCAL_ONLY_LABELS = {
  ignore: ['area marked as not counted (ignore AOI)', 'אזור שאינו נספר'],
  outside_all_aois: ['on the page, outside every AOI (never counted as illustration)', 'על העמוד, מחוץ לכל אזור'],
} as const;

const localOnlyEntries: DictionaryEntry[] = (['ignore', 'outside_all_aois'] as const).flatMap((category) =>
  (['ms', 'count'] as const).map((measure): DictionaryEntry => {
    const [label, labelHe] = LOCAL_ONLY_LABELS[category];
    return {
      variable: `${category}_${measure}`,
      files: [RECORDINGS, SPREADS],
      label: `${measure === 'ms' ? 'Sum of fixation durations' : 'Number of fixations'}: ${label}`,
      labelHe: `${measure === 'ms' ? 'סכום משכי הקיבועים' : 'מספר הקיבועים'}: ${labelHe}`,
      unit: measure,
      type: measure === 'ms' ? 'continuous' : 'count',
      allowedValues: '>= 0',
      missing: 'Not measured: the measurement source is pupil_aoi',
      source: 'Local classification by the approved AOI version; never part of a print-attention ratio',
    };
  }),
);

const RATIO_SOURCE =
  'print_ms / (print_ms + illustration_ms), from sums over approved, non-quarantined sections of the selected session (never an average of per-section ratios)';

const sumEntry = (variable: string, category: string, language: string, languageHe: string, categoryHe: string): DictionaryEntry => ({
  variable,
  files: [H1, MASTER],
  label: `Sum of ${category} fixation durations, ${language} book`,
  labelHe: `סכום משכי קיבועי ה${categoryHe} בספר ה${languageHe}`,
  unit: 'ms',
  type: 'continuous',
  allowedValues: '>= 0',
  missing: 'No approved section in this printed language in the selected session, or no session selected',
  source: 'Gaze fixation file, duration column (single source of time); AOI metrics totals are compared, never added',
});

/** מילון המשתנים של כל הקבצים. */
export const DATA_DICTIONARY: readonly DictionaryEntry[] = [
  {
    variable: 'participant_id',
    files: [H1, H2, H3, MASTER, EXCLUSIONS, RECORDINGS, SPREADS],
    label: 'Participant code',
    labelHe: 'קוד הנבדק/ת',
    unit: null,
    type: 'nominal text',
    allowedValues: 'Exactly as stored; leading zeros and letter suffixes are significant',
    missing: 'Never missing',
    source: 'ChildParticipant.code',
  },
  {
    variable: 'analysis_id',
    files: [MASTER, RECORDINGS, SPREADS],
    label: 'Stable non-numeric analysis identifier',
    labelHe: 'מזהה ניתוח יציב שאינו מספרי',
    unit: null,
    type: 'nominal text',
    allowedValues: 'P_ followed by participant_id exactly as stored',
    missing: 'Never missing',
    source: "'P_' + ChildParticipant.code; prevents statistical software from reading codes such as 007 as numbers",
  },
  {
    variable: 'pa_he',
    files: [H1, MASTER],
    label: 'Print attention, Hebrew book',
    labelHe: 'קשב לטקסט בספר העברי',
    unit: 'ratio',
    type: 'continuous',
    allowedValues: '0 to 1 (0 = print 0 with illustration > 0)',
    missing: 'No approved section, zero denominator (print + illustration = 0) or no session selected',
    source: RATIO_SOURCE,
  },
  {
    variable: 'pa_en',
    files: [H1, MASTER],
    label: 'Print attention, English book',
    labelHe: 'קשב לטקסט בספר האנגלי',
    unit: 'ratio',
    type: 'continuous',
    allowedValues: '0 to 1 (0 = print 0 with illustration > 0)',
    missing: 'No approved section, zero denominator (print + illustration = 0) or no session selected',
    source: RATIO_SOURCE,
  },
  {
    variable: 'pa_he_minus_en',
    files: [H1, MASTER],
    label: 'Print attention, Hebrew minus English',
    labelHe: 'הפרש הקשב לטקסט: עברית פחות אנגלית',
    unit: 'ratio difference',
    type: 'continuous',
    allowedValues: '-1 to 1',
    missing: 'pa_he or pa_en missing',
    source: 'pa_he - pa_en, only when both exist',
  },
  sumEntry('print_ms_he', 'print', 'Hebrew', 'עברי', 'טקסט'),
  sumEntry('illustration_ms_he', 'illustration', 'Hebrew', 'עברי', 'איור'),
  sumEntry('print_ms_en', 'print', 'English', 'אנגלי', 'טקסט'),
  sumEntry('illustration_ms_en', 'illustration', 'English', 'אנגלי', 'איור'),
  {
    variable: 'pa_mean',
    files: [H2, MASTER],
    label: 'Mean print attention (equal weight)',
    labelHe: 'ממוצע הקשב לטקסט (משקל שווה)',
    unit: 'ratio',
    type: 'continuous',
    allowedValues: '0 to 1',
    missing: 'pa_he or pa_en missing (no single-language substitute)',
    source: '(pa_he + pa_en) / 2, only when both exist',
  },
  {
    variable: 'cdi_expressive_vocabulary_raw',
    files: [H2],
    label: 'CDI-III expressive vocabulary, raw score as entered',
    labelHe: 'CDI-III אוצר מילים הבעתי, ציון גולמי כפי שהוזן',
    unit: 'raw score',
    type: 'continuous',
    allowedValues: 'As entered; no norms, percentiles or scoring rules',
    missing: 'Not exported: the child is excluded from H2 (see Exclusions.csv)',
    source: 'Questionnaire.vocabularyScore, after the research team verified this field and its scoring protocol',
  },
  {
    variable: 'age_months',
    files: [H2, MASTER],
    label: 'Age in months at the selected session',
    labelHe: 'גיל בחודשים במפגש שנבחר',
    unit: 'months',
    type: 'continuous',
    allowedValues: 'As entered; not rounded, centred or residualised',
    missing: 'Not entered, or no session selected',
    source: 'Session.ageMonths of the session the print-attention values come from',
  },
  {
    variable: 'sex',
    files: [MASTER],
    label: 'Sex as entered',
    labelHe: 'מין כפי שהוזן',
    unit: null,
    type: 'nominal',
    allowedValues: 'female; male; unknown',
    missing: 'unknown is a value, not a missing cell',
    source: 'ChildParticipant.sex',
  },
  {
    variable: 'participant_status',
    files: [MASTER],
    label: 'Participant status',
    labelHe: 'סטטוס הנבדק/ת',
    unit: null,
    type: 'nominal',
    allowedValues: 'registered; active; completed; withdrawn',
    missing: 'Never missing',
    source: 'ChildParticipant.status',
  },
  {
    variable: 'pa_session_number',
    files: [MASTER],
    label: 'Session the print-attention values come from',
    labelHe: 'המפגש שממנו נלקחו ערכי הקשב לטקסט',
    unit: null,
    type: 'ordinal',
    allowedValues: 'Session sequence number',
    missing: 'No approved gaze data, or several sessions and none selected',
    source: 'Session.sequence',
  },
  {
    variable: 'pa_session_basis',
    files: [MASTER],
    label: 'How the session was selected',
    labelHe: 'אופן בחירת המפגש',
    unit: null,
    type: 'nominal',
    allowedValues: 'only_session_with_data; researcher_choice',
    missing: 'No session selected',
    source: 'Analysis page; values are never averaged across sessions',
  },
  {
    variable: 'sections_he',
    files: [MASTER],
    label: 'Approved sections counted, Hebrew book',
    labelHe: 'מספר המקטעים שנספרו בספר העברי',
    unit: 'count',
    type: 'count',
    allowedValues: '>= 0',
    missing: 'No session selected',
    source: 'Approved, non-quarantined mapped sections',
  },
  {
    variable: 'sections_en',
    files: [MASTER],
    label: 'Approved sections counted, English book',
    labelHe: 'מספר המקטעים שנספרו בספר האנגלי',
    unit: 'count',
    type: 'count',
    allowedValues: '>= 0',
    missing: 'No session selected',
    source: 'Approved, non-quarantined mapped sections',
  },
  {
    variable: 'cdi_vocabulary_score_raw',
    files: [MASTER],
    label: 'CDI-III vocabulary score as entered',
    labelHe: 'ציון אוצר המילים ב-CDI-III כפי שהוזן',
    unit: 'raw score',
    type: 'continuous',
    allowedValues: 'As entered',
    missing: 'Not entered, no questionnaire, or more than one CDI-III questionnaire',
    source: 'Questionnaire.vocabularyScore (no inference from completion)',
  },
  {
    variable: 'cdi_scoring_verified',
    files: [MASTER],
    label: 'Research team verified the CDI-III expressive vocabulary field',
    labelHe: 'צוות המחקר אישר את שדה אוצר המילים ההבעתי',
    unit: null,
    type: 'binary',
    allowedValues: '1 = verified; 0 = not verified',
    missing: 'Never missing',
    source: 'Explicit confirmation on the analysis page (not stored)',
  },
  {
    variable: 'first_turn',
    files: [H3, MASTER],
    label: 'First independent page-turn direction (physical, child viewpoint)',
    labelHe: 'כיוון הדפדוף העצמאי הראשון (פיזי, מנקודת המבט של הילד/ה)',
    unit: null,
    type: 'nominal',
    allowedValues: 'left_to_right; right_to_left',
    missing: 'Not eligible for H3',
    source: 'Approved H3 observation (Phase 10C)',
  },
  {
    variable: 'hebrew_consistent',
    files: [H3, MASTER],
    label: 'First turn consistent with Hebrew reading direction',
    labelHe: 'הדפדוף הראשון תואם את כיוון הקריאה בעברית',
    unit: null,
    type: 'binary',
    allowedValues: '1 = left_to_right; 0 = right_to_left',
    missing: 'Not eligible for H3',
    source: 'Derived from first_turn under the coding convention',
  },
  ...(['h1', 'h2', 'h3'] as const).flatMap((hypothesis): DictionaryEntry[] => [
    {
      variable: `eligible_${hypothesis}`,
      files: [MASTER],
      label: `Eligible for ${hypothesis.toUpperCase()}`,
      labelHe: `זכאות ל-${hypothesis.toUpperCase()}`,
      unit: null,
      type: 'binary',
      allowedValues: '1 = eligible; 0 = not eligible',
      missing: 'Never missing',
      source: 'Per-hypothesis eligibility rules',
    },
    {
      variable: `reason_${hypothesis}`,
      files: [MASTER],
      label: `Reason code when not eligible for ${hypothesis.toUpperCase()}`,
      labelHe: `קוד הסיבה לאי-זכאות ל-${hypothesis.toUpperCase()}`,
      unit: null,
      type: 'nominal',
      allowedValues: 'See Exclusions.csv reason_code',
      missing: 'Eligible',
      source: 'Per-hypothesis eligibility rules',
    },
  ]),
  {
    variable: 'gaze_source_sha256',
    files: [MASTER, RECORDINGS, SPREADS],
    label: 'SHA-256 of the source files of the counted sections (the fixation file; for a native Pupil Cloud export also the AOI file, or, for local_aoi, the reference image of the export)',
    labelHe: 'גיבוב SHA-256 של קובצי המקור של המקטעים שנספרו (קובץ הקיבועים; בייצוא Pupil Cloud מקורי גם קובץ ה-AOI, ובמדידה לפי AOI מקומי תמונת הייחוס שבייצוא)',
    unit: null,
    type: 'text',
    allowedValues: 'Semicolon-separated hexadecimal hashes',
    missing: 'No counted section',
    source: 'Content hash of the local files (the files are not stored)',
  },
  {
    variable: 'reference_images',
    files: [MASTER, RECORDINGS],
    label: 'Reference image revisions of the counted sections',
    labelHe: 'גרסאות תמונות הייחוס של המקטעים שנספרו',
    unit: null,
    type: 'text',
    allowedValues: 'edition_code/sequence/revision, semicolon-separated',
    missing: 'No counted section',
    source: 'Section review (generic mapping) or the confirmed folder association (native export) on the analysis page',
  },
  {
    variable: 'aoi_versions',
    files: [MASTER, RECORDINGS, SPREADS],
    label: 'AOI definition versions of the counted sections',
    labelHe: 'גרסאות הגדרת ה-AOI של המקטעים שנספרו',
    unit: null,
    type: 'text',
    allowedValues: 'Semicolon-separated version codes; local-v<version>-<first 12 characters of the geometry hash> for local_aoi',
    missing: 'No counted section',
    source: 'Section review on the analysis page (pupil_aoi) or the approved AOI version of the reference image (local_aoi)',
  },
  {
    variable: 'measurement_source',
    files: [MASTER, RECORDINGS, SPREADS],
    label: 'Source of the category of every fixation in the counted sections',
    labelHe: 'המקור שלפיו נקבעה הקטגוריה של כל קיבוע במקטעים שנספרו',
    unit: null,
    type: 'nominal',
    allowedValues:
      'pupil_aoi = AOI labels of the Pupil Cloud export (or the mapped generic file); local_aoi = approved AOI version of Daniel Test applied to the mapped coordinates',
    missing: 'No counted section',
    source: 'Fixed when the analysis run is created; the two sources are never mixed in a run',
  },
  {
    variable: 'aoi_geometry_sha256',
    files: [MASTER, RECORDINGS, SPREADS],
    label: 'SHA-256 of the approved AOI geometry used for the classification',
    labelHe: 'גיבוב SHA-256 של גאומטריית ה-AOI המאושרת ששימשה לסיווג',
    unit: null,
    type: 'text',
    allowedValues: 'Semicolon-separated hexadecimal hashes',
    missing: 'measurement_source is pupil_aoi, or no counted section',
    source: 'Approved AOI version of the stimulus library',
  },
  {
    variable: 'classification_algorithm',
    files: [MASTER, RECORDINGS, SPREADS],
    label: 'Version of the local classification algorithm',
    labelHe: 'גרסת אלגוריתם הסיווג המקומי',
    unit: null,
    type: 'nominal',
    allowedValues: 'aoi-half-open-1',
    missing: 'measurement_source is pupil_aoi, or no counted section',
    source: 'Point-in-region rule with half-open boundaries, exact arithmetic',
  },
  {
    variable: 'fixation_rows',
    files: [RECORDINGS, SPREADS],
    label: 'Fixation rows of the counted sections, including quarantined rows',
    labelHe: 'שורות הקיבוע במקטעים שנספרו, כולל שורות בהסגר',
    unit: 'count',
    type: 'count',
    allowedValues: '>= 0',
    missing: 'Never missing in a row',
    source: 'Gaze fixation file',
  },
  {
    variable: 'quarantined_rows',
    files: [RECORDINGS, SPREADS],
    label: 'Fixation rows kept out of every sum',
    labelHe: 'שורות קיבוע בהסגר, שאינן נכללות באף סכום',
    unit: 'count',
    type: 'count',
    allowedValues: '>= 0',
    missing: 'Never missing in a row',
    source: 'Import checks (duplicates, invalid values, inconsistent data)',
  },
  {
    variable: 'mapped_fixation_share',
    files: [RECORDINGS, SPREADS],
    label: 'Share of non-quarantined fixations that have a mapping result (on or off the reference image)',
    labelHe: 'חלק הקיבועים שאינם בהסגר שיש להם תוצאת מיפוי (על תמונת הייחוס או מחוצה לה)',
    unit: 'ratio',
    type: 'continuous',
    allowedValues: '0 to 1; descriptive, no cutoff is applied',
    missing: 'No non-quarantined fixation',
    source: '(fixation_rows - quarantined_rows - mapping_missing_count) / (fixation_rows - quarantined_rows)',
  },
  {
    variable: 'hypothesis',
    files: [EXCLUSIONS],
    label: 'Hypothesis the exclusion applies to',
    labelHe: 'ההשערה שאליה מתייחסת ההחרגה',
    unit: null,
    type: 'nominal',
    allowedValues: 'H1; H2; H3',
    missing: 'Never missing',
    source: 'Per-hypothesis eligibility',
  },
  {
    variable: 'reason_code',
    files: [EXCLUSIONS],
    label: 'Main reason for the exclusion',
    labelHe: 'הסיבה העיקרית להחרגה',
    unit: null,
    type: 'nominal',
    allowedValues:
      'H1: withdrawn; no_approved_gaze_data; session_selection_required; pa_missing. H2: withdrawn; pa_mean_missing; cdi_scoring_not_verified; cdi_missing; cdi_multiple; cdi_not_completed; cdi_score_missing; age_missing. H3: see the H3 adjudication',
    missing: 'Never missing',
    source: 'Per-hypothesis eligibility',
  },
  {
    variable: 'detail_codes',
    files: [EXCLUSIONS],
    label: 'Further reasons and details, semicolon-separated',
    labelHe: 'סיבות ופרטים נוספים, מופרדים בנקודה-פסיק',
    unit: null,
    type: 'text',
    allowedValues: 'Codes such as he_no_approved_sections, en_zero_denominator, session_2, age_missing',
    missing: 'No further detail',
    source: 'Per-hypothesis eligibility',
  },
  {
    variable: 'session_number',
    files: [RECORDINGS, SPREADS],
    label: 'Session of the recording',
    labelHe: 'המפגש של ההקלטה',
    unit: null,
    type: 'ordinal',
    allowedValues: 'Session sequence number',
    missing: 'Never missing in a row',
    source: 'Session.sequence',
  },
  {
    variable: 'printed_language',
    files: [RECORDINGS, SPREADS],
    label: 'Printed language of the condition the recording is classified to',
    labelHe: 'שפת ההדפסה של התנאי שאליו סווגה ההקלטה',
    unit: null,
    type: 'nominal',
    allowedValues: 'hebrew; english; fictional_script',
    missing: 'Printed language of the condition not recorded',
    source: 'ExperimentalCondition.printedLanguage',
  },
  {
    variable: 'recording_key',
    files: [RECORDINGS, SPREADS],
    label: 'Readable recording key: participant, session, language and clip',
    labelHe: 'מפתח קריא של ההקלטה: נבדק/ת, מפגש, שפה וקטע',
    unit: null,
    type: 'nominal text',
    allowedValues: 'participant_id-S<session>-<HE|EN|FS|NA>-<clip>',
    missing: 'Never missing',
    source: 'Built from the participant code, session number, printed language and clip_index; not an internal or Pupil Cloud identifier',
  },
  {
    variable: 'clip_index',
    files: [RECORDINGS],
    label: 'Position of the recording among the recordings of its condition in the session',
    labelHe: 'מקום ההקלטה בין הקלטות התנאי במפגש',
    unit: null,
    type: 'ordinal',
    allowedValues: '>= 1, by recording start; unknown start times last',
    missing: 'Never missing',
    source: 'Recording.recordedAt order (never by identifier)',
  },
  {
    variable: 'recording_duration_s',
    files: [RECORDINGS],
    label: 'Recording duration as synchronised',
    labelHe: 'משך ההקלטה כפי שסונכרן',
    unit: 's',
    type: 'continuous',
    allowedValues: '>= 0',
    missing: 'Duration not known',
    source: 'Recording.durationSeconds',
  },
  {
    variable: 'classification_status',
    files: [RECORDINGS],
    label: 'Post-session classification review status of the recording',
    labelHe: 'מצב סקירת הסיווג של ההקלטה',
    unit: null,
    type: 'nominal',
    allowedValues: 'pending; verified; test_clip; cannot_determine',
    missing: 'Never missing',
    source: 'Recording.classificationStatus (a finding, not an exclusion)',
  },
  {
    variable: 'quality_review',
    files: [RECORDINGS],
    label: 'Quality review status of the recording',
    labelHe: 'מצב סקירת האיכות של ההקלטה',
    unit: null,
    type: 'nominal',
    allowedValues: 'not_reviewed; approved; requires_review; unusable',
    missing: 'Never missing',
    source: 'Recording.qualityReview (a finding, never an automatic exclusion)',
  },
  {
    variable: 'section_count',
    files: [RECORDINGS, SPREADS],
    label: 'Number of counted sections in the row',
    labelHe: 'מספר המקטעים שנספרו בשורה',
    unit: 'count',
    type: 'count',
    allowedValues: '>= 1',
    missing: 'Never missing',
    source: 'Approved sections that count (verified with the files, or by their stored totals)',
  },
  {
    variable: 'in_selected_session',
    files: [RECORDINGS, SPREADS],
    label: 'The recording belongs to the session the print-attention values come from',
    labelHe: 'ההקלטה שייכת למפגש שממנו נלקחו ערכי הקשב לטקסט',
    unit: null,
    type: 'binary',
    allowedValues: '1 = selected session; 0 = another session',
    missing: 'Never missing',
    source: 'Session selection on the analysis page; rows of other sessions never enter a ratio',
  },
  {
    variable: 'edition_code',
    files: [SPREADS],
    label: 'Printed edition of the book',
    labelHe: 'המהדורה המודפסת של הספר',
    unit: null,
    type: 'nominal text',
    allowedValues: 'As defined in the stimulus library',
    missing: 'Edition not found',
    source: 'StimulusEdition.editionCode',
  },
  {
    variable: 'image_kind',
    files: [SPREADS],
    label: 'Kind of reference image',
    labelHe: 'סוג תמונת הייחוס',
    unit: null,
    type: 'nominal',
    allowedValues: 'cover; title; spread',
    missing: 'Never missing',
    source: 'ReferenceImage.kind',
  },
  {
    variable: 'sequence_position',
    files: [SPREADS],
    label: 'Position of the image in the sequence the child meets the images',
    labelHe: 'מקום התמונה ברצף שבו הילד/ה פוגש/ת את התמונות',
    unit: null,
    type: 'ordinal',
    allowedValues: '>= 1',
    missing: 'Never missing',
    source: 'ReferenceImage.sequence',
  },
  {
    variable: 'spread_number',
    files: [SPREADS],
    label: 'Spread number among the spreads of the edition',
    labelHe: 'מספר הכפולה בין הכפולות של המהדורה',
    unit: null,
    type: 'ordinal',
    allowedValues: '>= 1; cover and title page are never counted among the spreads',
    missing: 'Cover or title page',
    source: 'Position among the spreads of the edition (a printed page label orders nothing)',
  },
  {
    variable: 'research_spread_number',
    files: [SPREADS],
    label: 'Story spread number assigned by the research team in the research structure of the edition',
    labelHe: 'מספר כפולת הסיפור שנקבע במבנה המחקרי של המהדורה',
    unit: null,
    type: 'ordinal',
    allowedValues: '1-999; unique within an edition',
    missing: 'No research structure is defined for the edition, or the image is not a numbered story spread',
    source: 'EditionStructure.entries.researchNumber (latest revision)',
  },
  {
    variable: 'research_role',
    files: [SPREADS],
    label: 'Role of the image in the research structure of the edition',
    labelHe: 'תפקיד התמונה במבנה המחקרי של המהדורה',
    unit: null,
    type: 'nominal',
    allowedValues: 'front_cover, opening_endpapers, title_page, story_spread, closing_endpapers, back_cover, other',
    missing: 'No research structure is defined for the edition',
    source: 'EditionStructure.entries.role (latest revision)',
  },
  {
    variable: 'image_revision',
    files: [SPREADS],
    label: 'Revision of the reference image',
    labelHe: 'גרסת תמונת הייחוס',
    unit: null,
    type: 'ordinal',
    allowedValues: '>= 1',
    missing: 'Never missing',
    source: 'ReferenceImage.revision',
  },
  ...categoryEntries,
  ...localOnlyEntries,
];

export function buildDictionaryRows(): CsvCell[][] {
  return DATA_DICTIONARY.map((entry) => [
    entry.variable,
    entry.files.join(';'),
    entry.label,
    entry.labelHe,
    entry.unit,
    entry.type,
    entry.allowedValues,
    entry.missing,
    entry.source,
  ]);
}

/** קובץ ניתוח לפני הכתיבה ל-CSV: הכותרות והשורות, לתצוגה המקדימה ולקובץ עצמו. */
export interface AnalysisExportTable {
  filename: string;
  headers: readonly string[];
  rows: CsvCell[][];
}

/**
 * ששת קובצי הניתוח, מאותה הערכה שמוצגת במסך: H1, H2, H3 (בנוי בדיוק כמו בשלב 10C),
 * קובץ האב, ההחרגות של שלוש ההשערות ומילון המשתנים.
 */
export function buildAnalysisExportTables(
  dataset: StudyDataset,
  analyses: readonly ChildAnalysis[],
  options: AnalysisOptions,
  /** המקטעים שנספרים, לקובצי ההקלטות והכפולות. */
  sections: readonly CountableSection[] = [],
): AnalysisExportTable[] {
  return [
    { filename: H1_EXPORT_FILENAME, headers: H1_EXPORT_HEADERS, rows: buildH1Rows(analyses) },
    { filename: H2_EXPORT_FILENAME, headers: H2_EXPORT_HEADERS, rows: buildH2Rows(analyses) },
    {
      filename: H3_EXPORT_FILENAME,
      headers: H3_EXPORT_HEADERS,
      rows: buildH3ExportRows(analyses.map((analysis) => analysis.h3)),
    },
    {
      filename: MASTER_EXPORT_FILENAME,
      headers: MASTER_EXPORT_HEADERS,
      rows: buildMasterRows(dataset, analyses, options),
    },
    { filename: EXCLUSIONS_EXPORT_FILENAME, headers: H3_EXCLUSION_HEADERS, rows: buildExclusionRows(analyses) },
    {
      filename: RECORDING_METRICS_FILENAME,
      headers: RECORDING_METRICS_HEADERS,
      rows: buildRecordingMetricsRows(dataset, analyses, sections),
    },
    {
      filename: SPREAD_METRICS_FILENAME,
      headers: SPREAD_METRICS_HEADERS,
      rows: buildSpreadMetricsRows(dataset, analyses, sections),
    },
    { filename: DICTIONARY_EXPORT_FILENAME, headers: DICTIONARY_HEADERS, rows: buildDictionaryRows() },
  ];
}

/** טבלה לקובץ CSV דרך `toCsv` בלבד (UTF-8 עם BOM, CRLF, נטרול נוסחאות, תא ריק לחסר). */
export function toExportFile(table: AnalysisExportTable): ExportFile {
  return { filename: table.filename, mimeType: CSV_MIME_TYPE, content: toCsv(table.headers, table.rows) };
}

/** ששת הקבצים כפי שהם יורדו. */
export function buildAnalysisExports(
  dataset: StudyDataset,
  analyses: readonly ChildAnalysis[],
  options: AnalysisOptions,
  sections: readonly CountableSection[] = [],
): ExportFile[] {
  return buildAnalysisExportTables(dataset, analyses, options, sections).map(toExportFile);
}
