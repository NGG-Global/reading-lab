import type { GazeReferenceChoice } from '../../services/gazeImport';
import { formatSlotLabel } from '../../utils/labels';

export function referenceChoiceLabel(choice: GazeReferenceChoice): string {
  return `${choice.editionCode} · ${formatSlotLabel(choice.slot)} · גרסה ${String(choice.revision)}${choice.current ? '' : ' (קודמת)'}`;
}
