import { useEffect } from 'react';

const APP_NAME = 'Reading Lab';

/** מעדכן את כותרת הלשונית בדפדפן לפי העמוד הנוכחי. */
export function useDocumentTitle(pageTitle: string): void {
  useEffect(() => {
    document.title = `${pageTitle} | ${APP_NAME}`;
  }, [pageTitle]);
}
