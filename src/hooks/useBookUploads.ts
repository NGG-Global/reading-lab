import { useContext } from 'react';
import { BookUploadsContext, type BookUploadsValue } from './bookUploadsContext';

/** העלאות הספרים של הביקור. */
export function useBookUploads(): BookUploadsValue {
  const value = useContext(BookUploadsContext);
  if (!value) throw new Error('useBookUploads must be used inside BookUploadsProvider.');
  return value;
}
