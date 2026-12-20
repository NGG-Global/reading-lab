import { useContext } from 'react';
import { GazeImportContext, type GazeImportValue } from './gazeImportContext';

/** ייבוא נתוני המבט של הביקור הנוכחי (בזיכרון בלבד). */
export function useGazeImport(): GazeImportValue {
  const value = useContext(GazeImportContext);
  if (!value) throw new Error('useGazeImport must be used inside GazeImportProvider.');
  return value;
}
