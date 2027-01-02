import type {
  DatasetChanges,
  IntegrityDecision,
  IntegrityReason,
  IntegrityResolution,
  KeepReason,
  ResolvableFindingType,
  StudyDataset,
  VisitCoverageReason,
  VisitExclusionReason,
} from '../models';
import { sha256Text } from '../utils/sha256';

/*
 * החלטות על ממצאי תקינות (שלב 21B). החלטה מתעדת מי קבע/ה מה, מתי ומדוע; היא אינה משנה
 * מדידה, אישור, סכום או כשירות. היא חלה רק כל עוד הראיות שלפיהן ניתנה לא השתנו. הכללים
 * זהים לאילוצי המסד (מיגרציה 0021).
 */

const VISIT_REASONS: readonly VisitCoverageReason[] = ['video_compared', 'section_bounds_known', 'other'];
const VISIT_EXCLUSION_REASONS: readonly VisitExclusionReason[] = [
  'recording_fault',
  'mapping_not_possible',
  'protocol_deviation',
  'other',
];
const KEEP_REASONS: readonly KeepReason[] = [
  'distinct_measurements',
  'exclusion_scope_differs',
  'source_checked',
  'protocol_decision',
  'other',
];

export const RESOLVABLE_FINDINGS: readonly ResolvableFindingType[] = [
  'visit_coverage',
  'excluded_but_counted',
  'not_presented_but_counted',
  'excluded_visit_counted',
  'unexpected_but_counted',
  'possible_duplicate_measurement',
  'measurement_outside_spreads',
  'outside_recording',
  'segment_inconsistent',
];

/** הסיבות המותרות לכל הכרעה; רשימה ריקה – ללא סיבה. */
export function integrityReasonsFor(resolution: IntegrityResolution): readonly IntegrityReason[] {
  switch (resolution) {
    case 'visit_complete':
    case 'visit_partial':
      return VISIT_REASONS;
    case 'visit_excluded':
      return VISIT_EXCLUSION_REASONS;
    case 'keep':
      return KEEP_REASONS;
    case 'withdrawn':
      return [];
  }
}

export function isValidResolution(
  findingType: ResolvableFindingType,
  resolution: IntegrityResolution,
  reason: IntegrityReason | null,
): boolean {
  if (resolution === 'withdrawn') return reason === null;
  const isVisit = resolution !== 'keep';
  return isVisit === (findingType === 'visit_coverage') && reason !== null && integrityReasonsFor(resolution).includes(reason);
}

/** זהות קבועה של ממצא: הסוג והרשומות שהוא נוגע להן. */
export function findingSubject(findingType: ResolvableFindingType, parts: readonly string[]): string {
  return sha256Text(JSON.stringify([findingType, ...parts]));
}

/** הראיות שלפיהן הממצא הוצג. הסדר אינו משפיע. */
export function findingEvidence(parts: readonly string[]): string {
  return sha256Text(JSON.stringify([...parts].sort()));
}

export type IntegrityDecisionIndex = ReadonlyMap<string, IntegrityDecision>;

/** הגרסה הגבוהה של כל ממצא, כולל ביטול. */
export function latestIntegrityDecisions(decisions: readonly IntegrityDecision[] | null): IntegrityDecisionIndex {
  const latest = new Map<string, IntegrityDecision>();
  for (const entry of decisions ?? []) {
    const current = latest.get(entry.subjectSha256);
    if (current === undefined || entry.revision > current.revision) latest.set(entry.subjectSha256, entry);
  }
  return latest;
}

export interface AppliedDecision {
  /** ההחלטה התקפה: לא בוטלה, והראיות זהות. */
  active: IntegrityDecision | null;
  /** יש החלטה, אך הראיות השתנו מאז. */
  isOutdated: boolean;
  revision: number;
}

export function applyDecision(latest: IntegrityDecisionIndex, subjectSha256: string, evidenceSha256: string): AppliedDecision {
  const last = latest.get(subjectSha256);
  if (last === undefined) return { active: null, isOutdated: false, revision: 0 };
  if (last.resolution === 'withdrawn') return { active: null, isOutdated: false, revision: last.revision };
  const isSame = last.evidenceSha256 === evidenceSha256;
  return { active: isSame ? last : null, isOutdated: !isSame, revision: last.revision };
}

export interface IntegrityDecisionTarget {
  findingType: ResolvableFindingType;
  subjectSha256: string;
  evidenceSha256: string;
  conditionId: string | null;
  recordingId: string | null;
  runId: string | null;
  /** הגרסה שהוצגה למחליט/ה; 0 – לא הייתה החלטה. */
  baseRevision: number;
}

export function buildIntegrityDecisionChanges(
  targets: readonly IntegrityDecisionTarget[],
  resolution: IntegrityResolution,
  reason: IntegrityReason | null,
  decidedBy: string,
  now: Date,
  newId: () => string = () => crypto.randomUUID(),
): DatasetChanges {
  return {
    integrityDecisions: targets.map(({ baseRevision, ...target }) => ({
      id: newId(),
      ...target,
      revision: baseRevision + 1,
      resolution,
      reason,
      decidedBy,
      decidedAt: now.toISOString(),
    })),
  };
}

/** בדיקת כתיבה, כמו `private.guard_integrity_decision` במסד. `null` – הכתיבה מותרת. */
export function checkIntegrityDecisionWrite(
  dataset: StudyDataset,
  record: IntegrityDecision,
): 'invalid' | 'duplicate' | 'server_outdated' | null {
  if (dataset.integrityDecisions === null) return 'server_outdated';
  const exists = (id: string | null, list: readonly { id: string }[]) => id === null || list.some((entry) => entry.id === id);
  if (
    !isValidResolution(record.findingType, record.resolution, record.reason) ||
    !exists(record.conditionId, dataset.conditions) ||
    !exists(record.recordingId, dataset.recordings) ||
    !exists(record.runId, dataset.analysisRuns)
  ) {
    return 'invalid';
  }
  const last = latestIntegrityDecisions(dataset.integrityDecisions).get(record.subjectSha256);
  if (record.revision !== (last?.revision ?? 0) + 1) return 'duplicate';
  if (last !== undefined && last.findingType !== record.findingType) return 'invalid';
  return record.resolution === 'withdrawn' && last === undefined ? 'invalid' : null;
}
