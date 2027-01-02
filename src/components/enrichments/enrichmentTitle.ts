import type { EnrichmentWorkspaceRow } from '../../services/enrichmentWorkspace';
import { exportName } from '../analysis/pupilGroupName';

/** השם מ-Pupil Cloud כשהרשימה נטענה, ובלעדיה מזהה קצר. השם אינו נשמר במחקר. */
export function enrichmentTitle(row: EnrichmentWorkspaceRow): string {
  if (row.cloud?.name != null) return row.cloud.name;
  if (row.pupilEnrichmentId !== null) return `העשרה ${row.pupilEnrichmentId.slice(0, 8)}`;
  return row.stored === null ? 'ייצוא' : exportName(row.stored.groupSha256);
}
