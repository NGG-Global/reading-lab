import { useMemo } from 'react';
import type { StudyDataset } from '../../models';
import { buildParticipantTableRows, listResearcherIds } from '../../services/participantTable';
import { ParticipantDetailPanel } from '../participants/ParticipantDetailPanel';

/** כרטיס הנבדק/ת הקיים, נפתח מתוך עמוד הכיסוי. */
export function ParticipantPanel({ dataset, childId, onClose }: { dataset: StudyDataset; childId: string; onClose: () => void }) {
  const row = useMemo(() => buildParticipantTableRows(dataset).find((entry) => entry.child.id === childId) ?? null, [dataset, childId]);
  const researcherIds = useMemo(() => listResearcherIds(dataset), [dataset]);
  if (row === null) return null;
  return <ParticipantDetailPanel dataset={dataset} row={row} initialSessionId={row.relevantSessionId} researcherIds={researcherIds} onClose={onClose} />;
}
