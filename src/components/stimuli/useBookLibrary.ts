import { useMemo } from 'react';
import { useBookUploads } from '../../hooks/useBookUploads';
import { useResearchFiles } from '../../hooks/useResearchFiles';
import type { StudyDataset } from '../../models';
import { summarizeBook, type BookSummary } from '../../services/bookLibrary';

/** כל ספרי המחקר עם מצב הענן שלהם, כולל מהדורות בארכיון. */
export function useBookLibrary(dataset: StudyDataset): BookSummary[] {
  const { snapshot } = useResearchFiles();
  const { stateOfEdition } = useBookUploads();
  return useMemo(
    () => dataset.stimulusEditions.map((edition) => summarizeBook(dataset, edition, snapshot, stateOfEdition(edition.id))),
    [dataset, snapshot, stateOfEdition],
  );
}
