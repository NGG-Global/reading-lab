import type {
  DataEntity,
  DataIssue,
  DataIssueCode,
  LanguageExposure,
  StudyDataset,
} from '../models';
import { isIsoDate } from '../utils/dates';
import { isValidStructure } from './editionStructure';
import { isValidResolution } from './integrityDecisions';
import { isValidSpreadReason } from './spreadDecisions';
import { validateAoiGeometry } from './aoiGeometry';
import { aoiSetGeometry, aoiSetIntegrity } from './aoiSets';
import { buildExperimentDates } from './experimentDate';
import { isChild, listChildren } from './participants';
import { summarizeParticipation } from './sessionConditions';
import {
  EDITION_CODE_PATTERN,
  isSha256Hex,
  MAX_IMAGE_PIXELS,
  MAX_IMAGE_SIDE_PX,
  MAX_SEGMENT_TIME_MS,
  MAX_SEQUENCE_POSITION,
  PAGE_LABEL_PATTERN,
} from './stimulusRules';
import { CONDITION_TYPES } from './studyProtocol';

const PERCENT_TOLERANCE = 0.5;

function isNonNegativeNumber(value: number): boolean {
  return Number.isFinite(value) && value >= 0;
}

/** מנרמל קוד נבדק לצורך השוואה בלבד: ללא אפסים מובילים וללא הבחנה בין אותיות גדולות לקטנות. */
export function normalizeParticipantCode(code: string): string {
  return code
    .trim()
    .toUpperCase()
    .replace(/^0+(?=.)/, '');
}

function findDuplicates(values: readonly string[]): string[] {
  const seen = new Set<string>();
  const duplicates = new Set<string>();
  for (const value of values) {
    if (seen.has(value)) duplicates.add(value);
    seen.add(value);
  }
  return [...duplicates];
}

function validateLanguageExposure(exposure: readonly LanguageExposure[]): string[] {
  const problems: string[] = [];
  if (findDuplicates(exposure.map((entry) => entry.language)).length > 0) {
    problems.push('languageExposure.language');
  }
  const known = exposure
    .map((entry) => entry.percent)
    .filter((percent): percent is number => percent !== null);
  if (known.some((percent) => !Number.isFinite(percent) || percent < 0 || percent > 100)) {
    problems.push('languageExposure.percent');
    return problems;
  }
  const total = known.reduce((sum, percent) => sum + percent, 0);
  const allKnown = known.length === exposure.length && exposure.length > 0;
  if (total > 100 + PERCENT_TOLERANCE || (allKnown && Math.abs(total - 100) > PERCENT_TOLERANCE)) {
    problems.push('languageExposure.total');
  }
  return problems;
}

/**
 * בודק את מבנה הנתונים ואת עקביותם ומחזיר רשימת בעיות.
 *
 * הבדיקה מדווחת בלבד: היא אינה משנה, מתקנת או דוחה רשומות. ערך חסר (`null`)
 * אינו בעיה – רק ערך שגוי, מזהה כפול או הפניה שבורה.
 */
export function validateDataset(dataset: StudyDataset): DataIssue[] {
  const issues: DataIssue[] = [];
  const report = (
    code: DataIssueCode,
    entity: DataEntity,
    id: string,
    detail: string | null = null,
  ) => {
    issues.push({ code, entity, id, detail });
  };

  // מזהים כפולים בכל אחת מהישויות.
  const collections: readonly (readonly [DataEntity, readonly { id: string }[]])[] = [
    ['story', dataset.stories],
    ['participant', dataset.participants],
    ['session', dataset.sessions],
    ['condition', dataset.conditions],
    ['recording', dataset.recordings],
    ['questionnaire', dataset.questionnaires],
    ['task', dataset.tasks],
    ['page_turn_coding', dataset.pageTurnCodings],
    ['h3_decision', dataset.h3Decisions],
    ['stimulus_edition', dataset.stimulusEditions],
    ['reference_image', dataset.referenceImages],
    ['spread_segment', dataset.spreadSegments],
    ['spread_decision', dataset.spreadDecisions ?? []],
    ['edition_structure', dataset.editionStructures ?? []],
    ['integrity_decision', dataset.integrityDecisions ?? []],
    ['analysis_run', dataset.analysisRuns],
    ['analysis_source_file', dataset.analysisSourceFiles],
    ['analysis_label_assignment', dataset.analysisLabelAssignments],
    ['analysis_reference_confirmation', dataset.analysisReferenceConfirmations],
    ['analysis_coordinate_verification', dataset.analysisCoordinateVerifications],
    ['analysis_aoi_version', dataset.analysisAoiVersions],
    ['analysis_section_review', dataset.analysisSectionReviews],
    ['analysis_session_choice', dataset.analysisSessionChoices],
    ['analysis_export', dataset.analysisExports],
    ['aoi_set', dataset.aoiSets],
  ];
  for (const [entity, records] of collections) {
    for (const id of findDuplicates(records.map((record) => record.id))) {
      report('duplicate_id', entity, id);
    }
  }

  // קודי נבדק: זהים לחלוטין, או זהים עד כדי אפסים מובילים ואותיות גדולות/קטנות.
  const children = listChildren(dataset.participants);
  const exactDuplicates = new Set(findDuplicates(children.map((child) => child.code)));
  for (const code of exactDuplicates) {
    report('duplicate_participant_code', 'participant', code, 'code');
  }
  const byNormalizedCode = new Map<string, Set<string>>();
  for (const child of children) {
    const key = normalizeParticipantCode(child.code);
    byNormalizedCode.set(key, (byNormalizedCode.get(key) ?? new Set()).add(child.code));
  }
  for (const codes of byNormalizedCode.values()) {
    if (codes.size > 1) {
      for (const code of codes) {
        report('ambiguous_participant_code', 'participant', code, 'code');
      }
    }
  }

  for (const participant of dataset.participants) {
    if (participant.registeredOn !== null && !isIsoDate(participant.registeredOn)) {
      report('invalid_value', 'participant', participant.id, 'registeredOn');
    }
    if (participant.archivedOn !== null && !isIsoDate(participant.archivedOn)) {
      report('invalid_value', 'participant', participant.id, 'archivedOn');
    }
    if (isChild(participant)) {
      if (participant.code.trim() === '') {
        report('invalid_value', 'participant', participant.id, 'code');
      }
      for (const detail of validateLanguageExposure(participant.languageExposure)) {
        report('invalid_value', 'participant', participant.id, detail);
      }
    }
  }

  const participantsById = new Map(dataset.participants.map((p) => [p.id, p]));
  const sessionsById = new Map(dataset.sessions.map((session) => [session.id, session]));
  const conditionsById = new Map(dataset.conditions.map((c) => [c.id, c]));

  const checkChildReference = (entity: DataEntity, id: string, childId: string) => {
    const participant = participantsById.get(childId);
    if (!participant) {
      report('missing_reference', entity, id, 'childId');
    } else if (!isChild(participant)) {
      report('caregiver_referenced_as_child', entity, id, 'childId');
    }
  };

  // כל ילד/ה משתתף/ת בניסוי אחד, ותאריך הניסוי הוא תאריך ההקלטה. רשומות קודמות עם
  // כמה מפגשים, הקלטות מכמה תאריכים ותאריך שמור השונה מתאריך ההקלטה מדווחים בלבד.
  const sessionsPerChild = new Map<string, number>();
  for (const session of dataset.sessions) {
    sessionsPerChild.set(session.childId, (sessionsPerChild.get(session.childId) ?? 0) + 1);
  }
  for (const [childId, count] of sessionsPerChild) {
    if (count > 1) report('several_experiments', 'participant', childId, 'sessions');
  }
  for (const [sessionId, date] of buildExperimentDates(dataset)) {
    if (date.recordingDates.length > 1) {
      report('recordings_on_several_dates', 'session', sessionId, 'recordedAt');
    }
    if (date.storedDiffers) report('experiment_date_differs', 'session', sessionId, 'experimentDate');
  }

  for (const session of dataset.sessions) {
    checkChildReference('session', session.id, session.childId);
    if (session.experimentDate !== null && !isIsoDate(session.experimentDate)) {
      report('invalid_value', 'session', session.id, 'experimentDate');
    }
    if (
      session.ageMonths !== null &&
      !(Number.isFinite(session.ageMonths) && session.ageMonths > 0)
    ) {
      report('invalid_value', 'session', session.id, 'ageMonths');
    }
    if (
      session.status !== 'completed' &&
      (session.participation === 'full' || session.participation === 'partial')
    ) {
      report('inconsistent_status', 'session', session.id, 'participation');
    }

    const ownConditions = dataset.conditions.filter(
      (condition) => condition.sessionId === session.id,
    );
    const types = ownConditions.map((condition) => condition.type);
    // מידת ההשתתפות במפגש צריכה להתיישב עם שלושת התנאים, כאשר שניהם תועדו.
    const derived = summarizeParticipation(ownConditions);
    if (
      session.status === 'completed' &&
      ownConditions.length === CONDITION_TYPES.length &&
      session.participation !== 'unknown' &&
      derived !== 'unknown' &&
      derived !== session.participation
    ) {
      report('inconsistent_status', 'session', session.id, 'participation');
    }
    for (const type of CONDITION_TYPES) {
      const count = types.filter((candidate) => candidate === type).length;
      if (count === 0) report('missing_condition_record', 'session', session.id, type);
      if (count > 1) report('duplicate_condition_record', 'session', session.id, type);
    }
  }

  for (const condition of dataset.conditions) {
    if (!sessionsById.has(condition.sessionId)) {
      report('missing_reference', 'condition', condition.id, 'sessionId');
    }
    if (
      condition.presentationOrder !== null &&
      !(Number.isInteger(condition.presentationOrder) &&
        condition.presentationOrder >= 1 &&
        condition.presentationOrder <= CONDITION_TYPES.length)
    ) {
      report('invalid_value', 'condition', condition.id, 'presentationOrder');
    }
    if (
      condition.spreadsPresented !== null &&
      !(Number.isInteger(condition.spreadsPresented) && condition.spreadsPresented >= 0)
    ) {
      report('invalid_value', 'condition', condition.id, 'spreadsPresented');
    }
  }

  for (const recording of dataset.recordings) {
    if (!sessionsById.has(recording.sessionId)) {
      report('missing_reference', 'recording', recording.id, 'sessionId');
    }
    if (recording.conditionId !== null) {
      const condition = conditionsById.get(recording.conditionId);
      if (!condition) {
        report('missing_reference', 'recording', recording.id, 'conditionId');
      } else if (condition.sessionId !== recording.sessionId) {
        report('recording_condition_mismatch', 'recording', recording.id, 'conditionId');
      }
    }
    if (recording.durationSeconds !== null && !isNonNegativeNumber(recording.durationSeconds)) {
      report('invalid_value', 'recording', recording.id, 'durationSeconds');
    }
  }

  for (const questionnaire of dataset.questionnaires) {
    checkChildReference('questionnaire', questionnaire.id, questionnaire.childId);
    if (questionnaire.sessionId !== null) {
      const session = sessionsById.get(questionnaire.sessionId);
      if (!session) {
        report('missing_reference', 'questionnaire', questionnaire.id, 'sessionId');
      } else if (session.childId !== questionnaire.childId) {
        report('questionnaire_session_mismatch', 'questionnaire', questionnaire.id, 'sessionId');
      }
    }
    // שאלון שהושלם ללא תאריך תקין – התאריך אינו ידוע. תאריך מילוי לשאלון שלא הושלם הוא סתירה.
    if (questionnaire.status !== 'completed' && questionnaire.completedOn !== null) {
      report('inconsistent_status', 'questionnaire', questionnaire.id, 'completedOn');
    }
    const scores = [
      ['vocabularyScore', questionnaire.vocabularyScore],
      ['grammaticalComplexityScore', questionnaire.grammaticalComplexityScore],
      ['languageUseScore', questionnaire.languageUseScore],
    ] as const;
    for (const [field, score] of scores) {
      // אפס הוא ציון תקין; רק ערך שלילי או שאינו מספר נחשב שגוי. אין בדיקה של ציון מרבי.
      if (score !== null && !isNonNegativeNumber(score)) {
        report('invalid_value', 'questionnaire', questionnaire.id, field);
      }
    }
  }

  const recordingsById = new Map(dataset.recordings.map((recording) => [recording.id, recording]));
  for (const coding of dataset.pageTurnCodings) {
    const condition = conditionsById.get(coding.conditionId);
    if (!condition) {
      report('missing_reference', 'page_turn_coding', coding.id, 'conditionId');
    } else if (condition.type !== 'fictional_script') {
      report('page_turn_condition_mismatch', 'page_turn_coding', coding.id, 'conditionId');
    }
    if (coding.recordingId !== null) {
      const recording = recordingsById.get(coding.recordingId);
      if (!recording) {
        report('missing_reference', 'page_turn_coding', coding.id, 'recordingId');
      } else if (recording.conditionId !== coding.conditionId) {
        // למשל הקלטה שסווגה מחדש לאחר הקידוד. הקידוד אינו משתנה; הממצא מדווח.
        report('page_turn_recording_mismatch', 'page_turn_coding', coding.id, 'recordingId');
      }
    }
    if (coding.firstTurnTimeMs !== null) {
      if (!(Number.isInteger(coding.firstTurnTimeMs) && coding.firstTurnTimeMs >= 0)) {
        report('invalid_value', 'page_turn_coding', coding.id, 'firstTurnTimeMs');
      } else if (coding.recordingId === null || coding.direction === 'no_turn') {
        report('inconsistent_status', 'page_turn_coding', coding.id, 'firstTurnTimeMs');
      }
    }
    if (coding.coderId.trim() === '') {
      report('invalid_value', 'page_turn_coding', coding.id, 'coderId');
    }
    if (coding.codingVersion.trim() === '') {
      report('invalid_value', 'page_turn_coding', coding.id, 'codingVersion');
    }
    if (!isIsoDate(coding.codedOn)) {
      report('invalid_value', 'page_turn_coding', coding.id, 'codedOn');
    }
    if (coding.archivedOn !== null && !isIsoDate(coding.archivedOn)) {
      report('invalid_value', 'page_turn_coding', coding.id, 'archivedOn');
    }
    // מגרסת קידוד 2 (מיגרציה 0010): תיעוד תחילת ההצגה והסיוע, וכיוון פיזי בלבד.
    if (coding.codingVersion !== '1') {
      if (coding.startCaptured === null) {
        report('inconsistent_status', 'page_turn_coding', coding.id, 'startCaptured');
      }
      if (coding.assistance === null) {
        report('inconsistent_status', 'page_turn_coding', coding.id, 'assistance');
      }
      if (coding.direction === 'assisted') {
        report('inconsistent_status', 'page_turn_coding', coding.id, 'direction');
      }
    }
    if (coding.reviewedAt !== null && Number.isNaN(Date.parse(coding.reviewedAt))) {
      report('invalid_value', 'page_turn_coding', coding.id, 'reviewedAt');
    }
  }

  // הכרעות H3: הילד/ה, התצפית שאושרה והעקביות בין התוצאה לנימוק.
  const codingsById = new Map(dataset.pageTurnCodings.map((coding) => [coding.id, coding]));
  for (const decision of dataset.h3Decisions) {
    const participant = participantsById.get(decision.childId);
    if (!participant) {
      report('missing_reference', 'h3_decision', decision.id, 'childId');
    } else if (participant.role !== 'child') {
      report('caregiver_referenced_as_child', 'h3_decision', decision.id, 'childId');
    }
    if (decision.codingId !== null) {
      const coding = codingsById.get(decision.codingId);
      const condition = coding ? conditionsById.get(coding.conditionId) : undefined;
      const session = condition ? sessionsById.get(condition.sessionId) : undefined;
      if (!coding) {
        report('missing_reference', 'h3_decision', decision.id, 'codingId');
      } else if (condition?.type !== 'fictional_script' || session?.childId !== decision.childId) {
        report('h3_decision_coding_mismatch', 'h3_decision', decision.id, 'codingId');
      }
    }
    const consistent =
      decision.outcome === 'approved'
        ? decision.codingId !== null
        : decision.codingId === null && decision.reason !== null;
    if (!consistent) report('inconsistent_status', 'h3_decision', decision.id, 'outcome');
    if (decision.decidedBy.trim() === '') {
      report('invalid_value', 'h3_decision', decision.id, 'decidedBy');
    }
    if (Number.isNaN(Date.parse(decision.decidedAt))) {
      report('invalid_value', 'h3_decision', decision.id, 'decidedAt');
    }
    if (decision.archivedOn !== null && !isIsoDate(decision.archivedOn)) {
      report('invalid_value', 'h3_decision', decision.id, 'archivedOn');
    }
  }

  // ספריית הגירויים: מהדורות, מקומות ברצף וגרסאות של תמונות ייחוס.
  const editionsById = new Map(dataset.stimulusEditions.map((edition) => [edition.id, edition]));
  for (const edition of dataset.stimulusEditions) {
    if (!EDITION_CODE_PATTERN.test(edition.editionCode)) {
      report('invalid_value', 'stimulus_edition', edition.id, 'editionCode');
    }
    if ((edition.storyId === null) !== (edition.printedLanguage === 'fictional_script')) {
      report('inconsistent_status', 'stimulus_edition', edition.id, 'storyId');
    }
    if (edition.archivedOn !== null && !isIsoDate(edition.archivedOn)) {
      report('invalid_value', 'stimulus_edition', edition.id, 'archivedOn');
    }
  }
  const slotKinds = new Map<string, Set<string>>();
  const slotRevisions = new Map<string, number>();
  for (const image of dataset.referenceImages) {
    if (!editionsById.has(image.editionId)) {
      report('missing_reference', 'reference_image', image.id, 'editionId');
    }
    if (!(Number.isInteger(image.sequence) && image.sequence >= 1 && image.sequence <= MAX_SEQUENCE_POSITION)) {
      report('invalid_value', 'reference_image', image.id, 'sequence');
    }
    if (!(Number.isInteger(image.revision) && image.revision >= 1)) {
      report('invalid_value', 'reference_image', image.id, 'revision');
    }
    if (!isSha256Hex(image.sha256)) report('invalid_value', 'reference_image', image.id, 'sha256');
    if (
      !(Number.isInteger(image.widthPx) && Number.isInteger(image.heightPx)) ||
      image.widthPx < 1 ||
      image.heightPx < 1 ||
      image.widthPx > MAX_IMAGE_SIDE_PX ||
      image.heightPx > MAX_IMAGE_SIDE_PX ||
      image.widthPx * image.heightPx > MAX_IMAGE_PIXELS
    ) {
      report('invalid_value', 'reference_image', image.id, 'dimensions');
    }
    if (image.pageLabel !== null && !PAGE_LABEL_PATTERN.test(image.pageLabel)) {
      report('invalid_value', 'reference_image', image.id, 'pageLabel');
    }
    const slot = `${image.editionId}#${String(image.sequence)}`;
    slotKinds.set(slot, (slotKinds.get(slot) ?? new Set()).add(image.kind));
    const revisionKey = `${slot}#${String(image.revision)}`;
    slotRevisions.set(revisionKey, (slotRevisions.get(revisionKey) ?? 0) + 1);
  }
  for (const image of dataset.referenceImages) {
    const slot = `${image.editionId}#${String(image.sequence)}`;
    if (
      (slotKinds.get(slot)?.size ?? 0) > 1 ||
      (slotRevisions.get(`${slot}#${String(image.revision)}`) ?? 0) > 1
    ) {
      report('reference_image_slot_conflict', 'reference_image', image.id, 'sequence');
    }
  }

  // ציר הכפולות: מקטעים בזמן וידאו של הקלטה, על גרסה של תמונת ייחוס.
  const imagesById = new Set(dataset.referenceImages.map((image) => image.id));
  const conditionIds = new Set(dataset.conditions.map((condition) => condition.id));
  const editionIds = new Set(dataset.stimulusEditions.map((edition) => edition.id));
  for (const entry of dataset.spreadDecisions ?? []) {
    if (!conditionIds.has(entry.conditionId)) {
      report('missing_reference', 'spread_decision', entry.id, 'conditionId');
    }
    if (!editionIds.has(entry.editionId)) {
      report('missing_reference', 'spread_decision', entry.id, 'editionId');
    }
    if (!isValidSpreadReason(entry.decision, entry.reason)) {
      report('invalid_value', 'spread_decision', entry.id, 'reason');
    }
  }

  for (const entry of dataset.editionStructures ?? []) {
    if (!editionIds.has(entry.editionId)) {
      report('missing_reference', 'edition_structure', entry.id, 'editionId');
      continue;
    }
    const slots = new Map(
      dataset.referenceImages
        .filter((image) => image.editionId === entry.editionId)
        .map((image) => [image.sequence, { sequence: image.sequence, kind: image.kind }]),
    );
    if (!isValidStructure([...slots.values()], entry.entries)) {
      report('invalid_value', 'edition_structure', entry.id, 'entries');
    }
  }
  for (const entry of dataset.integrityDecisions ?? []) {
    if (entry.conditionId !== null && !conditionIds.has(entry.conditionId)) {
      report('missing_reference', 'integrity_decision', entry.id, 'conditionId');
    }
    if (entry.recordingId !== null && !recordingsById.has(entry.recordingId)) {
      report('missing_reference', 'integrity_decision', entry.id, 'recordingId');
    }
    if (!isValidResolution(entry.findingType, entry.resolution, entry.reason)) {
      report('invalid_value', 'integrity_decision', entry.id, 'reason');
    }
  }

  for (const segment of dataset.spreadSegments) {
    if (!recordingsById.has(segment.recordingId)) {
      report('missing_reference', 'spread_segment', segment.id, 'recordingId');
    }
    if (!imagesById.has(segment.referenceImageId)) {
      report('missing_reference', 'spread_segment', segment.id, 'referenceImageId');
    }
    if (
      !(Number.isInteger(segment.startMs) && Number.isInteger(segment.endMs)) ||
      segment.startMs < 0 ||
      segment.endMs <= segment.startMs ||
      segment.endMs > MAX_SEGMENT_TIME_MS
    ) {
      report('spread_segment_invalid_time', 'spread_segment', segment.id, 'endMs');
    }
    if (segment.reviewerId.trim() === '') {
      report('invalid_value', 'spread_segment', segment.id, 'reviewerId');
    }
    if (segment.reviewedAt !== null && Number.isNaN(Date.parse(segment.reviewedAt))) {
      report('invalid_value', 'spread_segment', segment.id, 'reviewedAt');
    }
    if (segment.archivedOn !== null && !isIsoDate(segment.archivedOn)) {
      report('invalid_value', 'spread_segment', segment.id, 'archivedOn');
    }
  }

  // סביבת הניתוח (שלב 14): הפניות לריצה, להקלטה, למפגש, לתמונת ייחוס ולגרסת AOI.
  // החלטה על מקטע של הקלטה שהועברה לארכיון נשארת עדות ואינה מדווחת כאן; היא אינה
  // נספרת כי ההקשר שלה אינו תואם עוד.
  const runIds = new Set(dataset.analysisRuns.map((run) => run.id));
  const aoiVersionIds = new Set(dataset.analysisAoiVersions.map((version) => version.id));
  const runRecords: readonly (readonly [DataEntity, readonly { id: string; runId: string }[]])[] = [
    ['analysis_source_file', dataset.analysisSourceFiles],
    ['analysis_label_assignment', dataset.analysisLabelAssignments],
    ['analysis_reference_confirmation', dataset.analysisReferenceConfirmations],
    ['analysis_coordinate_verification', dataset.analysisCoordinateVerifications],
    ['analysis_section_review', dataset.analysisSectionReviews],
    ['analysis_session_choice', dataset.analysisSessionChoices],
    ['analysis_export', dataset.analysisExports],
  ];
  for (const [entity, records] of runRecords) {
    for (const record of records) {
      if (!runIds.has(record.runId)) report('missing_reference', entity, record.id, 'runId');
    }
  }
  for (const version of dataset.analysisAoiVersions) {
    if (!imagesById.has(version.referenceImageId)) {
      report('missing_reference', 'analysis_aoi_version', version.id, 'referenceImageId');
    }
  }
  // אימות קואורדינטות והחלטה מקומית מפנים לתמונה, לגרסת AOI ולאימות שקיימים במערך.
  const verificationIds = new Set(dataset.analysisCoordinateVerifications.map((entry) => entry.id));
  const aoiSetIds = new Set(dataset.aoiSets.map((set) => set.id));
  for (const verification of dataset.analysisCoordinateVerifications) {
    if (!imagesById.has(verification.referenceImageId)) {
      report('missing_reference', 'analysis_coordinate_verification', verification.id, 'referenceImageId');
    }
  }
  const runSources = new Map(dataset.analysisRuns.map((run) => [run.id, run.measurementSource]));
  for (const review of dataset.analysisSectionReviews) {
    if (runSources.has(review.runId) && (runSources.get(review.runId) === 'local_aoi') !== (review.local !== null)) {
      report('inconsistent_status', 'analysis_section_review', review.id, 'measurementSource');
    }
    if (review.local?.aoi && !aoiSetIds.has(review.local.aoi.setId)) {
      report('missing_reference', 'analysis_section_review', review.id, 'aoiSetId');
    }
    if (review.local?.verificationId && !verificationIds.has(review.local.verificationId)) {
      report('missing_reference', 'analysis_section_review', review.id, 'verificationId');
    }
    if (review.referenceImageId !== null && !imagesById.has(review.referenceImageId)) {
      report('missing_reference', 'analysis_section_review', review.id, 'referenceImageId');
    }
    if (review.aoiVersionId !== null && !aoiVersionIds.has(review.aoiVersionId)) {
      report('missing_reference', 'analysis_section_review', review.id, 'aoiVersionId');
    }
  }
  for (const choice of dataset.analysisSessionChoices) {
    if (!participantsById.has(choice.childId)) {
      report('missing_reference', 'analysis_session_choice', choice.id, 'childId');
    }
    if (choice.sessionId !== null && !sessionsById.has(choice.sessionId)) {
      report('missing_reference', 'analysis_session_choice', choice.id, 'sessionId');
    }
  }

  // הגדרות AOI (שלב 16): קשורות לגרסת תמונה בגיבוב ובמידות; גרסה מאושרת אחת ופתוחה
  // אחת לכל היותר לכל תמונה. הבדיקה מדווחת בלבד, כמו כל השאר.
  const imageRecords = new Map(dataset.referenceImages.map((image) => [image.id, image]));
  const aoiSlots = new Map<string, number>();
  for (const set of dataset.aoiSets) {
    const image = imageRecords.get(set.referenceImageId);
    if (!image) {
      report('missing_reference', 'aoi_set', set.id, 'referenceImageId');
    } else if (aoiSetIntegrity(set, image).length > 0) {
      report('aoi_set_image_mismatch', 'aoi_set', set.id, 'imageSha256');
    }
    if (!validateAoiGeometry(aoiSetGeometry(set)).savable) {
      report('invalid_value', 'aoi_set', set.id, 'regions');
    }
    if (set.basedOnSetId !== null && !dataset.aoiSets.some((other) => other.id === set.basedOnSetId)) {
      report('missing_reference', 'aoi_set', set.id, 'basedOnSetId');
    }
    const keys = [`${set.referenceImageId}#v${String(set.versionNumber)}`];
    if (set.status === 'approved') keys.push(`${set.referenceImageId}#approved`);
    if ((set.status === 'draft' || set.status === 'reviewed') && set.archivedOn === null) {
      keys.push(`${set.referenceImageId}#open`);
    }
    for (const key of keys) aoiSlots.set(key, (aoiSlots.get(key) ?? 0) + 1);
  }
  for (const set of dataset.aoiSets) {
    const keys = [
      `${set.referenceImageId}#v${String(set.versionNumber)}`,
      `${set.referenceImageId}#approved`,
      `${set.referenceImageId}#open`,
    ];
    const conflicting =
      (aoiSlots.get(keys[0] ?? '') ?? 0) > 1 ||
      (set.status === 'approved' && (aoiSlots.get(keys[1] ?? '') ?? 0) > 1) ||
      ((set.status === 'draft' || set.status === 'reviewed') &&
        set.archivedOn === null &&
        (aoiSlots.get(keys[2] ?? '') ?? 0) > 1);
    if (conflicting) report('aoi_set_version_conflict', 'aoi_set', set.id, 'status');
  }

  return issues;
}
