import { useContext } from 'react';
import { StudyDataContext, type StudyDataContextValue } from './studyDataContext';

/** גישה לנתוני המחקר ולפעולות עליהם. יש להשתמש בתוך `StudyDataProvider`. */
export function useStudyData(): StudyDataContextValue {
  const value = useContext(StudyDataContext);
  if (!value) {
    throw new Error('useStudyData חייב לפעול בתוך StudyDataProvider.');
  }
  return value;
}
