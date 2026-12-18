import { useEffect, useId } from 'react';
import { useStudyData } from './useStudyData';

/** מדווח על שינויים שלא נשמרו בטופס, כדי שהדפדפן יזהיר לפני סגירת העמוד. */
export function useReportUnsaved(isDirty: boolean): void {
  const formId = useId();
  const { reportUnsavedForm } = useStudyData();
  useEffect(() => {
    reportUnsavedForm(formId, isDirty);
    return () => {
      reportUnsavedForm(formId, false);
    };
  }, [formId, isDirty, reportUnsavedForm]);
}
