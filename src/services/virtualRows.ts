/*
 * טבלה וירטואלית: רק השורות שבחלון הגלילה מצוירות. מספר השורות בעמוד אחד מוגבל, משום
 * שדפדפנים מגבילים את הגובה המרבי של רכיב (בין כ-17 ל-33 מיליון פיקסלים).
 */

export const ROW_HEIGHT_PX = 44;
export const ROWS_PER_PAGE = 10_000;
const OVERSCAN = 8;

export interface RowWindow {
  /** טווח השורות לציור בתוך העמוד: `start` כולל, `end` לא כולל. */
  start: number;
  end: number;
  paddingTop: number;
  paddingBottom: number;
}

export function rowWindow(rowCount: number, scrollTop: number, viewportHeight: number): RowWindow {
  const first = Math.floor(Math.max(0, scrollTop) / ROW_HEIGHT_PX) - OVERSCAN;
  const visible = Math.ceil(viewportHeight / ROW_HEIGHT_PX) + 2 * OVERSCAN;
  const start = Math.max(0, Math.min(first, rowCount - visible));
  const end = Math.min(rowCount, start + visible);
  return {
    start,
    end,
    paddingTop: start * ROW_HEIGHT_PX,
    paddingBottom: (rowCount - end) * ROW_HEIGHT_PX,
  };
}

export function pageCount(rowCount: number): number {
  return Math.max(1, Math.ceil(rowCount / ROWS_PER_PAGE));
}
