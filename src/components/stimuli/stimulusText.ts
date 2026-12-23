import type { ReferenceImageKind, StimulusEdition, Story } from '../../models';
import { formatSlotLabel, PRINTED_LANGUAGE_LABELS } from '../../utils/labels';

/** שם המהדורה לתצוגה: הספר, שפת ההדפסה וקוד המהדורה. */
export function editionTitle(edition: StimulusEdition, stories: readonly Story[]): string {
  const book =
    edition.storyId === null
      ? 'הספר בכתב המומצא'
      : (stories.find((story) => story.id === edition.storyId)?.titleHe ?? edition.storyId);
  return `${book} · ${PRINTED_LANGUAGE_LABELS[edition.printedLanguage]} · ${edition.editionCode}`;
}

/** תיאורי התמונות של סט חדש, לתור ההעלאה: "כריכה", "כפולה 1". אינם שמות הקבצים. */
export function newImageLabels(images: readonly { kind: ReferenceImageKind }[]): string[] {
  let spreads = 0;
  return images.map((image) => {
    if (image.kind === 'spread') spreads += 1;
    return formatSlotLabel({ kind: image.kind, ordinal: image.kind === 'spread' ? spreads : null });
  });
}
