import '@testing-library/jest-dom/vitest';
import { cleanup, configure } from '@testing-library/react';
import { afterEach, beforeEach, vi } from 'vitest';
import { resetViewportWidth, installMatchMedia } from './viewport';

// jsdom אינו מממש פריסה, matchMedia או scrollTo; מוגדרים כאן תחליפים מינימליים.
// ResizeObserver אינו מוגדר במכוון: בהיעדרו Recharts אינו מודד את המכל, והתרשים
// עצמו אינו מצויר בבדיקות (הבדיקות מתייחסות לתצוגת הטבלה המקבילה).

// המתנה ארוכה יותר משנייה אחת: כשכל הקבצים רצים יחד המעבד עמוס. אינה משנה מה שנבדק.
configure({ asyncUtilTimeout: 5000 });

beforeEach(() => {
  resetViewportWidth();
  installMatchMedia();
  vi.stubGlobal('scrollTo', vi.fn());
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
