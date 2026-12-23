import { useContext } from 'react';
import { ResearchFilesContext, type ResearchFilesValue } from './researchFilesContext';

/** מאגר קובצי המחקר של סביבת העבודה הפעילה. */
export function useResearchFiles(): ResearchFilesValue {
  const value = useContext(ResearchFilesContext);
  if (!value) throw new Error('useResearchFiles must be used inside ResearchFilesProvider.');
  return value;
}
