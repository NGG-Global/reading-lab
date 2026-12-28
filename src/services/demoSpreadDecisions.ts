import type { SpreadDecision, SpreadDecisionKind, SpreadDecisionReason, StudyDataset } from '../models';
import { listEditionSlots } from './stimulusLibrary';

/**
 * החלטות כפולה סינתטיות (שלב 21A), על התנאים שיש להם מקטעים מתוסרטים בציר הכפולות. לא
 * נעשה שימוש במחולל האקראי, כך ששאר ערכי ההדגמה אינם משתנים.
 */
export function buildDemoSpreadDecisions(
  dataset: StudyDataset,
  childIdOf: (index: number) => string,
  scenarios: { skipped: number; excluded: number },
): SpreadDecision[] {
  const decisions: SpreadDecision[] = [];
  const add = (conditionId: string, editionId: string, sequence: number, revision: number, decision: SpreadDecisionKind, reason: SpreadDecisionReason | null) => {
    decisions.push({
      id: `RL-SD-${String(decisions.length + 1).padStart(4, '0')}`,
      conditionId,
      editionId,
      sequence,
      revision,
      decision,
      reason,
      decidedBy: 'RA-01',
      decidedAt: `${dataset.asOf}T09:00:00.000Z`,
    });
  };
  /** התנאי המסומן של הילד/ה, והכפולות שלא סומנו בו. */
  const markedCondition = (childIndex: number) => {
    const sessionIds = new Set(dataset.sessions.filter((session) => session.childId === childIdOf(childIndex)).map((session) => session.id));
    const recordings = dataset.recordings.filter((recording) => sessionIds.has(recording.sessionId));
    const segments = dataset.spreadSegments.filter((segment) => recordings.some((recording) => recording.id === segment.recordingId));
    const conditionId = recordings.find((recording) => recording.id === segments[0]?.recordingId)?.conditionId ?? null;
    const image = dataset.referenceImages.find((entry) => entry.id === segments[0]?.referenceImageId);
    if (conditionId === null || image === undefined) return null;
    const marked = new Set(segments.map((segment) => segment.referenceImageId));
    const spreads = listEditionSlots(dataset, image.editionId).filter((slot) => slot.kind === 'spread');
    const isMarked = (index: number) => spreads[index]?.revisions.some((revision) => marked.has(revision.id)) === true;
    return { conditionId, editionId: image.editionId, spreads, isMarked };
  };

  const skipped = markedCondition(scenarios.skipped);
  if (skipped !== null) {
    skipped.spreads.forEach((slot, index) => {
      if (skipped.isMarked(index)) return;
      const hasLater = skipped.spreads.some((_, later) => later > index && skipped.isMarked(later));
      if (hasLater) add(skipped.conditionId, skipped.editionId, slot.sequence, 1, 'not_presented', 'pages_turned_together');
    });
  }
  const excluded = markedCondition(scenarios.excluded);
  const [first, second] = excluded?.spreads ?? [];
  if (excluded !== null && first !== undefined && second !== undefined) {
    add(excluded.conditionId, excluded.editionId, first.sequence, 1, 'excluded', 'recording_fault');
    add(excluded.conditionId, excluded.editionId, second.sequence, 1, 'excluded', 'mapping_not_possible');
    add(excluded.conditionId, excluded.editionId, second.sequence, 2, 'withdrawn', null);
  }
  return decisions;
}
