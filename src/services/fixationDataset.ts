import type {
  AnalysisMeasurementSource,
  ConditionType,
  CounterbalancingOrder,
  FixationCategory,
  FixationExclusionReason,
  FixationMappingStatus,
  FixationQualityFlag,
  FixationQuarantineReason,
  GazeCoordinateVerification,
  LocalUnknownReason,
  PrintedLanguage,
  ReferenceImageKind,
  StoryId,
  StudyDataset,
} from '../models';
import { sha256Text } from '../utils/sha256';
import { analysisIdOf, countedSections, recordingKeyFor, referenceCode, type ChildAnalysis } from './analysisExports';
import { toGazeVerification, type SavedSection } from './analysisRuns';
import { excludeArchived } from './archive';
import { quarantineReasonOf, type GazeAnalysis, type GazeSectionSummary, type PupilGroupReport } from './gazeImport';
import type { FixationRecord } from './gazeRecords';
import {
  applicableVerification,
  classifierOf,
  classifyLocally,
  LOCAL_CLASSIFICATION_ALGORITHM,
  resolveLocalSetup,
  verificationSubjectOf,
} from './localMeasurement';
import { findSlotOfImage, listEditionSlots } from './stimulusLibrary';

/*
 * מערך התצפיות ברמת הקיבוע (שלב 18E). פונקציות טהורות מעל הניתוח הקיים: הקריאה, הסיווג,
 * ההסגר, האישורים ובחירת המפגש אינם מחושבים כאן מחדש אלא נלקחים מ-`analyzeGazeImport`,
 * `classifyLocally` ו-`assessAnalysis`. תצפית נכללת ב-PA רק אם המקטע שלה הוא אחד המקטעים
 * שמהם חושב היחס בפועל.
 *
 * תצפית היא שורה אחת בקובץ ייצוא אחד. קיבוע פיזי הוא קיבוע של המשקפיים בהקלטה, והוא יכול
 * להופיע בכמה תצפיות (כל העשרה ממפה מחדש את אותם קיבועים). מזהה הקיבוע אינו גלובלי.
 * תצפיות ממופות (פיקסלים של תמונת הייחוס) ונתונים גולמיים (פיקסלים של מצלמת הסצנה) אינם
 * מתמזגים: הנתונים הגולמיים נקראים בנפרד (`rawEyeTracking.ts`).
 */

/** כל מה שמשותף לתצפיות של מקטע אחד. נשמר פעם אחת, ולא בכל שורה. */
export interface ObservationContext {
  sectionKey: string | null;
  /** מזהה יציב ופסאודונימי של המקטע ושל ההעשרה: קידומת וקטע מגיבוב, בלי מזהה של Pupil Cloud. */
  sectionCode: string | null;
  enrichmentCode: string | null;
  groupId: string | null;
  childId: string | null;
  participantCode: string | null;
  analysisParticipantId: string | null;
  sessionNumber: number | null;
  recordingId: string | null;
  /** מפתח ההקלטה כפי שהוא בקובצי הניתוח, למשל `007-S1-HE-1`. */
  recordingKey: string | null;
  storyId: StoryId | null;
  editionCode: string | null;
  printedLanguage: PrintedLanguage | null;
  conditionType: ConditionType | null;
  presentationOrder: number | null;
  counterbalancingOrder: CounterbalancingOrder | null;
  referenceImageId: string | null;
  referenceCode: string | null;
  imageKind: ReferenceImageKind | null;
  spreadNumber: number | null;
  /** מספר כפולת הסיפור במבנה המחקרי של המהדורה. `null` – לא הוגדר, או שאינה כפולת סיפור. */
  researchSpreadNumber: number | null;
  measurementSource: AnalysisMeasurementSource;
  /** גרסת ה-AOI שלפיה נקבעה הקטגוריה הנבחרת. */
  aoiVersion: string | null;
  algorithm: string | null;
  analysisRunCode: string | null;
  /** יש אימות קואורדינטות תקף לתיקייה ולתמונה. בלעדיו שום קיבוע אינו מצויר על הספר. */
  coordinatesVerified: boolean;
  /** המקטע הוא אחד המקטעים שמהם חושב יחס הקשב לטקסט. */
  countedInAnalysis: boolean;
  /** מדוע המקטע כולו אינו נכלל. `null` – הוא נכלל. */
  sectionReason: FixationExclusionReason | null;
  sectionFlags: readonly FixationQualityFlag[];
  section: GazeSectionSummary | null;
}

export interface FixationObservation {
  record: FixationRecord;
  context: ObservationContext;
  /** המקום הכרונולוגי במקטע, החל מ-1, כולל קיבועים שאינם ממופים. */
  order: number;
  /** הקטגוריה לפי מקור המדידה. `null` – התצפית בהסגר. */
  category: FixationCategory | null;
  quarantine: FixationQuarantineReason | null;
  /** הסיווג המקומי, גם כשמקור המדידה הוא Pupil Cloud. `null` – אין גרסת AOI שניתן להחיל. */
  localCategory: FixationCategory | null;
  localUnknownReason: LocalUnknownReason | null;
  regionIds: readonly string[];
  /** `null` – התצפית נכללת ביחס הקשב לטקסט. */
  exclusion: FixationExclusionReason | null;
  repeated: boolean;
}

export function observationKey(observation: Pick<FixationObservation, 'record'>): string {
  return `${observation.record.fileSha}:${String(observation.record.line)}`;
}

/**
 * הזהות של הקיבוע הפיזי: ההקלטה, המונה ורגע ההתחלה המדויק. `null` – בלי רגע התחלה אי אפשר
 * לקבוע ששתי תצפיות הן אותו קיבוע, ולכן לא נקבע.
 */
export function physicalFixationKey(record: FixationRecord): string | null {
  return record.startNs === null || record.recordingRef === '' || record.fixationId === ''
    ? null
    : `${record.recordingRef}|${record.fixationId}|${record.startNs.toString()}`;
}

export function mappingStatusOf(observation: FixationObservation): FixationMappingStatus {
  const { mapping, origin } = observation.record;
  if (mapping === 'on') return 'mapped';
  if (mapping === 'off') return 'outside_reference';
  if (mapping === 'missing') return 'not_mapped';
  // במיפוי הכללי אין עמודת מיפוי: המצב נגזר מהקטגוריה שהחוקר/ת שייך/ה לערך.
  if (origin === 'mapped' && observation.category !== null) {
    if (observation.category === 'mapping_missing') return 'not_mapped';
    if (observation.category === 'off_book') return 'outside_reference';
    if (observation.category !== 'unknown') return 'mapped';
  }
  return 'unknown';
}

export function isIncluded(observation: FixationObservation): boolean {
  return observation.exclusion === null;
}

export function observationFlags(observation: FixationObservation): FixationQualityFlag[] {
  const flags: FixationQualityFlag[] = [];
  if (observation.quarantine !== null) flags.push(observation.quarantine);
  if (observation.localUnknownReason !== null && observation.context.measurementSource === 'local_aoi') {
    flags.push(observation.localUnknownReason);
  }
  if (observation.repeated) flags.push('repeated_observation');
  flags.push(...observation.context.sectionFlags);
  return flags;
}

function shortCode(prefix: string, value: string): string {
  return `${prefix}_${value.slice(0, 12)}`;
}

/**
 * מדוע מקטע אינו נכלל. הסדר קבוע: זיהוי, דחייה, התנגשות, חסם, אישור שאינו תקף, מקטע שלא
 * אושר, שפה שאינה נספרת, אישור שלא נשמר בריצה, ומפגש שלא נבחר.
 */
function sectionReasonOf(
  section: GazeSectionSummary,
  isCounted: boolean,
  isCountable: boolean,
): FixationExclusionReason | null {
  if (isCounted) return null;
  if (section.recording === null || section.child === null) return 'section_unidentified';
  if (section.review.status === 'rejected') return 'section_rejected';
  if (section.conflicts.length > 0) return 'section_conflict';
  if (section.blockers.length > 0) return 'section_blocked';
  if (section.approvalOutdated) return 'approval_outdated';
  if (section.review.status !== 'approved') return 'section_not_approved';
  if (section.printedLanguage !== 'hebrew' && section.printedLanguage !== 'english') return 'language_not_counted';
  return isCountable ? 'session_not_selected' : 'approval_not_saved';
}

function exclusionOf(
  category: FixationCategory | null,
  sectionReason: FixationExclusionReason | null,
): FixationExclusionReason | null {
  switch (category) {
    case null:
      return 'quarantined';
    case 'mapping_missing':
      return 'mapping_missing';
    case 'off_book':
      return 'outside_reference';
    case 'unknown':
      return 'category_unknown';
    case 'print':
    case 'illustration':
      return sectionReason;
    default:
      return 'category_not_counted';
  }
}

export interface FixationDatasetInput {
  dataset: StudyDataset;
  analysis: GazeAnalysis;
  /** ההערכה שמוצגת בעמוד ההכנה לניתוח: ממנה נלקחים המקטעים שנספרו בפועל. */
  analyses: readonly ChildAnalysis[];
  /** ההחלטות השמורות של הריצה הפתוחה. `null` – עבודה מקומית. */
  saved: readonly SavedSection[] | null;
  runCode: string | null;
  verifications: Readonly<Record<string, GazeCoordinateVerification>>;
}

/** האימות התקף לתיקייה: של העבודה הנוכחית, או כל אימות שמור שלא בוטל לאותם קבצים ולאותה תמונה. */
export function verificationOfGroup(
  dataset: StudyDataset,
  report: PupilGroupReport,
  verifications: Readonly<Record<string, GazeCoordinateVerification>>,
): GazeCoordinateVerification | null {
  const { group, confirmation } = report;
  const image = dataset.referenceImages.find((entry) => entry.id === confirmation?.imageId) ?? null;
  const subject = verificationSubjectOf(group.id, image, group.referenceImage?.sha256 ?? null);
  const current = applicableVerification(verifications[group.id], subject);
  if (current !== null) return current;
  for (const entry of dataset.analysisCoordinateVerifications) {
    if (entry.withdrawnAt !== null || entry.groupSha256 !== group.id) continue;
    const saved = applicableVerification(toGazeVerification(entry), subject);
    if (saved !== null) return saved;
  }
  return null;
}

function byStart(a: FixationRecord, b: FixationRecord): number {
  if (a.startNs !== null && b.startNs !== null && a.startNs !== b.startNs) return a.startNs < b.startNs ? -1 : 1;
  return a.line - b.line;
}

/** קיבועים פיזיים שמופיעים ביותר מתצפית אחת. נבדקות רק הקלטות שיש להן כמה מקטעים. */
function repeatedFixations(records: readonly FixationRecord[]): ReadonlySet<string> {
  const sectionOf = new Map<string, string | null>();
  const several = new Set<string>();
  for (const record of records) {
    const known = sectionOf.get(record.recordingRef);
    if (known === undefined) sectionOf.set(record.recordingRef, record.sectionKey);
    else if (known !== record.sectionKey) several.add(record.recordingRef);
  }
  const seen = new Set<string>();
  const repeated = new Set<string>();
  for (const record of records) {
    if (!several.has(record.recordingRef)) continue;
    const key = physicalFixationKey(record);
    if (key === null) continue;
    if (seen.has(key)) repeated.add(key);
    else seen.add(key);
  }
  return repeated;
}

/** כל התצפיות של הקבצים הפתוחים, לפי סדר המקטעים בניתוח ובתוך מקטע לפי הזמן. */
export function buildFixationDataset(input: FixationDatasetInput): FixationObservation[] {
  const { analysis, analyses, saved, runCode, verifications } = input;
  const dataset = excludeArchived(input.dataset);
  const isLocal = analysis.measurementSource === 'local_aoi';
  const countedKeys = new Set(analyses.flatMap((entry) => countedSections(entry).map((section) => section.key)));
  const countableKeys = new Set(
    saved === null
      ? analysis.sections.filter((section) => section.counted).map((section) => section.key)
      : saved.flatMap((entry) => (entry.countable === null ? [] : [entry.countable.key])),
  );
  const sections = new Map(analysis.sections.map((section) => [section.key, section]));

  const groups = new Map(
    analysis.pupilGroups.map((report) => {
      const setup = resolveLocalSetup(
        dataset,
        report.analysis.variant,
        report.confirmation?.imageId ?? null,
        report.group.referenceImage,
      );
      return [
        report.group.id,
        { classifier: classifierOf(setup.set), verified: verificationOfGroup(dataset, report, verifications) !== null },
      ];
    }),
  );
  const slots = new Map<string, ReturnType<typeof listEditionSlots>>();
  const slotsOf = (editionId: string) => {
    let list = slots.get(editionId);
    if (list === undefined) {
      list = listEditionSlots(dataset, editionId);
      slots.set(editionId, list);
    }
    return list;
  };
  const recordingKeys = new Map<string, string | null>();

  const contextOf = (record: FixationRecord): ObservationContext => {
    const section = record.sectionKey === null ? null : (sections.get(record.sectionKey) ?? null);
    const { recording = null, session = null, condition = null, child = null } = section ?? {};
    const image = dataset.referenceImages.find((entry) => entry.id === section?.referenceImageId) ?? null;
    const slot = image === null ? null : findSlotOfImage(slotsOf(image.editionId), image.id);
    let recordingKey: string | null = null;
    if (recording !== null) {
      recordingKey = recordingKeys.get(recording.id) ?? recordingKeyFor(dataset, recording);
      recordingKeys.set(recording.id, recordingKey);
    }
    const verified = record.groupId !== null && groups.get(record.groupId)?.verified === true;
    const flags: FixationQualityFlag[] = [];
    if (section !== null && section.conflicts.length > 0) flags.push('section_in_conflict');
    if (record.origin === 'pupil' && !verified) flags.push('coordinates_not_verified');
    if (section?.flags.includes('reference_hash_differs') === true) flags.push('reference_hash_differs');
    if (section?.approvalOutdated === true) flags.push('approval_outdated');
    const counted = record.sectionKey !== null && countedKeys.has(record.sectionKey);
    return {
      sectionKey: record.sectionKey,
      sectionCode: record.sectionKey === null ? null : shortCode('S', sha256Text(record.sectionKey)),
      enrichmentCode:
        record.groupId !== null
          ? shortCode('E', record.groupId)
          : record.enrichmentId === null || record.enrichmentId === ''
            ? null
            : shortCode('E', sha256Text(record.enrichmentId)),
      groupId: record.groupId,
      childId: child?.id ?? null,
      participantCode: child?.code ?? null,
      analysisParticipantId: child === null ? null : analysisIdOf(child.code),
      sessionNumber: session?.sequence ?? null,
      recordingId: recording?.id ?? null,
      recordingKey,
      storyId: condition?.storyId ?? null,
      editionCode: dataset.stimulusEditions.find((entry) => entry.id === image?.editionId)?.editionCode ?? null,
      printedLanguage: section?.printedLanguage ?? null,
      conditionType: condition?.type ?? null,
      presentationOrder: condition?.presentationOrder ?? null,
      counterbalancingOrder: session?.assignedOrder ?? null,
      referenceImageId: image?.id ?? null,
      referenceCode: referenceCode(dataset, image?.id ?? null),
      imageKind: image?.kind ?? null,
      spreadNumber: image?.kind === 'spread' ? (slot?.ordinal ?? null) : null,
      researchSpreadNumber: slot?.research?.researchNumber ?? null,
      measurementSource: analysis.measurementSource,
      aoiVersion: section === null || section.aoiVersion === '' ? null : section.aoiVersion,
      algorithm: isLocal ? LOCAL_CLASSIFICATION_ALGORITHM : null,
      analysisRunCode: runCode,
      coordinatesVerified: verified,
      countedInAnalysis: counted,
      sectionReason:
        section === null
          ? 'section_unidentified'
          : sectionReasonOf(section, counted, countableKeys.has(section.key)),
      sectionFlags: flags,
      section,
    };
  };

  const repeated = repeatedFixations(analysis.fixations);
  // סדר המקטעים הוא סדר הניתוח, ולא סדר ההופעה בקבצים. שורות בלי מפתח באות בסוף.
  const bySection = new Map<string, FixationRecord[]>(analysis.sections.map((section) => [section.key, []]));
  for (const record of analysis.fixations) {
    const key = record.sectionKey ?? `missing:${record.fileSha}`;
    const list = bySection.get(key);
    if (list === undefined) bySection.set(key, [record]);
    else list.push(record);
  }

  const observations: FixationObservation[] = [];
  for (const records of bySection.values()) {
    const [first] = records;
    if (first === undefined) continue;
    const context = contextOf(first);
    const classifier = context.groupId === null ? null : (groups.get(context.groupId)?.classifier ?? null);
    records.sort(byStart);
    records.forEach((record, index) => {
      const local = classifyLocally(record, classifier);
      const category = isLocal ? local.category : record.quarantine === null ? record.category : null;
      const physical = repeated.size === 0 ? null : physicalFixationKey(record);
      observations.push({
        record,
        context,
        order: index + 1,
        category,
        quarantine: quarantineReasonOf(analysis.measurementSource, record),
        localCategory: classifier === null && record.mapping === 'on' ? null : local.category,
        localUnknownReason: local.unknownReason,
        regionIds: local.regionIds,
        exclusion: exclusionOf(category, context.sectionReason),
        repeated: physical !== null && repeated.has(physical),
      });
    });
  }
  return observations;
}
