import type { Story } from '../../models';
import type { FileBook, FileCondition } from '../../services/fileCenter';
import { PRINTED_LANGUAGE_LABELS } from '../../utils/labels';
import type { BadgeTone } from '../ui/Badge';

/** שם הספר ושפת ההדפסה, לתצוגה. */
export function fileBookTitle(book: FileBook, stories: readonly Story[]): string {
  const language = PRINTED_LANGUAGE_LABELS[book.printedLanguage];
  if (book.printedLanguage === 'fictional_script') return 'הספר בכתב המומצא';
  return `${stories.find((story) => story.id === book.storyId)?.titleHe ?? 'ספר לא ידוע'} · ${language}`;
}

export const FILE_CONDITION_TONES: Record<FileCondition, BadgeTone> = {
  incomplete: 'pending',
  missing: 'danger',
  unmatched: 'warning',
  error: 'danger',
  duplicate: 'warning',
  replaced: 'neutral',
  archived: 'neutral',
};
