import type {
  DatasetChanges,
  NotPresentedReason,
  SpreadDecision,
  SpreadDecisionKind,
  SpreadDecisionReason,
  SpreadExclusionReason,
  StudyDataset,
} from '../models';

/*
 * החלטות כפולה (שלב 21A): תיעוד מפורש שכפולה הוצגה, לא הוצגה או הוחרגה. הכללים זהים
 * לאילוצי המסד (מיגרציה 0020), כדי שההדגמה והמסד יתנהגו באותה צורה.
 */

export const NOT_PRESENTED_REASONS: readonly NotPresentedReason[] = [
  'reading_ended_early',
  'pages_turned_together',
  'spread_skipped',
  'other',
];

export const SPREAD_EXCLUSION_REASONS: readonly SpreadExclusionReason[] = [
  'recording_fault',
  'mapping_not_possible',
  'protocol_deviation',
  'other',
];

/** הסיבות שאפשר לבחור לכל החלטה; רשימה ריקה – ההחלטה אינה נושאת סיבה. */
export function reasonsFor(decision: SpreadDecisionKind): readonly SpreadDecisionReason[] {
  if (decision === 'not_presented') return NOT_PRESENTED_REASONS;
  if (decision === 'excluded') return SPREAD_EXCLUSION_REASONS;
  return [];
}

export function isValidSpreadReason(
  decision: SpreadDecisionKind,
  reason: SpreadDecisionReason | null,
): boolean {
  const allowed = reasonsFor(decision);
  return allowed.length === 0 ? reason === null : reason !== null && allowed.includes(reason);
}

/** מפתח של כפולה אחת בתנאי אחד. */
export function spreadKey(conditionId: string, editionId: string, sequence: number): string {
  return `${conditionId}|${editionId}|${String(sequence)}`;
}

/** הגרסה הגבוהה של כל כפולה, כולל ביטול. */
export function latestSpreadDecisions(
  decisions: readonly SpreadDecision[],
): ReadonlyMap<string, SpreadDecision> {
  const latest = new Map<string, SpreadDecision>();
  for (const entry of decisions) {
    const key = spreadKey(entry.conditionId, entry.editionId, entry.sequence);
    const current = latest.get(key);
    if (current === undefined || entry.revision > current.revision) latest.set(key, entry);
  }
  return latest;
}

/** ההחלטות התקפות: הגרסה הגבוהה של כל כפולה, ללא כפולות שההחלטה עליהן בוטלה. */
export function activeSpreadDecisions(
  decisions: readonly SpreadDecision[],
): ReadonlyMap<string, SpreadDecision> {
  return new Map([...latestSpreadDecisions(decisions)].filter(([, entry]) => entry.decision !== 'withdrawn'));
}

export interface SpreadDecisionTarget {
  conditionId: string;
  editionId: string;
  sequence: number;
  /** הגרסה שהוצגה למחליט/ה; 0 כאשר לא הייתה החלטה. גרסה שנרשמה בינתיים דוחה את השמירה. */
  baseRevision: number;
}

/** רשומות חדשות בלבד: גרסה נוספת לכל כפולה שנבחרה. */
export function buildSpreadDecisionChanges(
  targets: readonly SpreadDecisionTarget[],
  decision: SpreadDecisionKind,
  reason: SpreadDecisionReason | null,
  decidedBy: string,
  now: Date,
  newId: () => string = () => crypto.randomUUID(),
): DatasetChanges {
  return {
    spreadDecisions: targets.map((target) => ({
      id: newId(),
      conditionId: target.conditionId,
      editionId: target.editionId,
      sequence: target.sequence,
      revision: target.baseRevision + 1,
      decision,
      reason,
      decidedBy,
      decidedAt: now.toISOString(),
    })),
  };
}

/** בדיקת כתיבה, כמו `private.guard_spread_decision` במסד. `null` – הכתיבה מותרת. */
export function checkSpreadDecisionWrite(
  dataset: StudyDataset,
  record: SpreadDecision,
): 'invalid' | 'duplicate' | 'server_outdated' | null {
  if (dataset.spreadDecisions === null) return 'server_outdated';
  const condition = dataset.conditions.find((entry) => entry.id === record.conditionId);
  const isSpread = dataset.referenceImages.some(
    (image) =>
      image.editionId === record.editionId && image.sequence === record.sequence && image.kind === 'spread',
  );
  if (!condition || condition.type === 'fictional_script' || !isSpread) return 'invalid';
  if (!isValidSpreadReason(record.decision, record.reason)) return 'invalid';
  const last = latestSpreadDecisions(dataset.spreadDecisions).get(
    spreadKey(record.conditionId, record.editionId, record.sequence),
  );
  if (record.revision !== (last?.revision ?? 0) + 1) return 'duplicate';
  if (record.decision === 'withdrawn' && last === undefined) return 'invalid';
  return null;
}
