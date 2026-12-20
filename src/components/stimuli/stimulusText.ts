import type { StimulusEdition, Story } from '../../models';
import { PRINTED_LANGUAGE_LABELS } from '../../utils/labels';

/** שם המהדורה לתצוגה: הספר, שפת ההדפסה וקוד המהדורה. */
export function editionTitle(edition: StimulusEdition, stories: readonly Story[]): string {
  const book =
    edition.storyId === null
      ? 'הספר בכתב המומצא'
      : (stories.find((story) => story.id === edition.storyId)?.titleHe ?? edition.storyId);
  return `${book} · ${PRINTED_LANGUAGE_LABELS[edition.printedLanguage]} · ${edition.editionCode}`;
}
