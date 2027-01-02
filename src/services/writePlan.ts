import type {
  DatasetChanges,
  RecordVersions,
  WritableRecords,
  WriteEntity,
  WriteOperation,
} from '../models';

/** סדר הכתיבה: רשומה נכתבת אחרי הרשומות שהיא מפנה אליהן. */
const ENTITY_LISTS = [
  ['participant', 'participants'],
  ['session', 'sessions'],
  ['condition', 'conditions'],
  ['recording', 'recordings'],
  ['questionnaire', 'questionnaires'],
  ['task', 'tasks'],
  ['pageTurnCoding', 'pageTurnCodings'],
  ['h3Decision', 'h3Decisions'],
  ['stimulusEdition', 'stimulusEditions'],
  ['referenceImage', 'referenceImages'],
  ['spreadSegment', 'spreadSegments'],
  ['analysisRun', 'analysisRuns'],
  ['analysisSourceFile', 'analysisSourceFiles'],
  ['analysisAoiVersion', 'analysisAoiVersions'],
  ['analysisLabelAssignment', 'analysisLabelAssignments'],
  ['analysisReferenceConfirmation', 'analysisReferenceConfirmations'],
  ['analysisCoordinateVerification', 'analysisCoordinateVerifications'],
  ['analysisSectionReview', 'analysisSectionReviews'],
  ['analysisSessionChoice', 'analysisSessionChoices'],
  ['analysisExport', 'analysisExports'],
  ['aoiSet', 'aoiSets'],
  ['spreadDecision', 'spreadDecisions'],
  ['editionStructure', 'editionStructures'],
  ['integrityDecision', 'integrityDecisions'],
] as const satisfies readonly (readonly [WriteEntity, keyof DatasetChanges])[];

/**
 * המספר המרבי של פעולות בשמירה אחת. זהה למגבלה בפונקציית השמירה במסד הנתונים
 * (`save_study_changes`, מיגרציה 0004).
 */
export const MAX_OPERATIONS_PER_SAVE = 2000;

/** אצווה שאי אפשר לתרגם לפעולות כתיבה (שגיאה בקוד, לא בנתונים). */
export class WritePlanError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'WritePlanError';
  }
}

function operationFor<E extends WriteEntity>(
  entity: E,
  record: WritableRecords[E],
  versions: RecordVersions,
): WriteOperation {
  const expectedVersion = versions[record.id];
  return (
    expectedVersion === undefined
      ? { kind: 'create', entity, record }
      : { kind: 'update', entity, record, expectedVersion }
  ) as WriteOperation;
}

/**
 * מתרגם אצוות שינויים לפעולות כתיבה פרטניות: רשומה שגרסתה ידועה מתעדכנת בגרסה
 * זו, ושאר הרשומות נוצרות. הסרת הפניה להקלטה היא העברה לארכיון, ודורשת גרסה.
 * אין כאן החלפה או מחיקה של כלל הנתונים.
 */
export function planWriteOperations(changes: DatasetChanges): WriteOperation[] {
  const versions = changes.expectedVersions ?? {};
  const operations: WriteOperation[] = [];
  const seen = new Set<string>();

  for (const [entity, key] of ENTITY_LISTS) {
    const records = (changes[key] ?? []) as WritableRecords[typeof entity][];
    for (const record of records) {
      if (seen.has(record.id)) {
        throw new WritePlanError('A record appears twice in one change set');
      }
      seen.add(record.id);
      operations.push(operationFor(entity, record, versions));
    }
  }

  for (const id of changes.removedRecordingIds ?? []) {
    const expectedVersion = versions[id];
    if (expectedVersion === undefined) {
      throw new WritePlanError('Removing a recording reference requires its version');
    }
    operations.push({ kind: 'archive', entity: 'recording', id, expectedVersion });
  }
  return operations;
}

/** הגרסאות של הרשומות שצוינו, מתוך תמונת המצב. רשומה ללא גרסה אינה נכללת. */
export function pickVersions(versions: RecordVersions, ids: Iterable<string>): RecordVersions {
  const picked: Record<string, number> = {};
  for (const id of ids) {
    const version = versions[id];
    if (version !== undefined) picked[id] = version;
  }
  return picked;
}

/** מוסיף לאצווה את הגרסאות שעליהן התבססה העריכה. */
export function withExpectedVersions(
  changes: DatasetChanges,
  versions: RecordVersions,
): DatasetChanges {
  return { ...changes, expectedVersions: { ...changes.expectedVersions, ...versions } };
}
