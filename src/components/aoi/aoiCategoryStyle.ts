import type { AoiCategory } from '../../models';

/**
 * סימון הקטגוריות בעורך: צבע, דפוס קו ותווית קצרה. הקטגוריה לעולם אינה מוצגת בצבע
 * בלבד – לכל אחת דפוס קו משלה, והתווית מופיעה ליד האזור וברשימות.
 */
export interface AoiCategoryStyle {
  color: string;
  /** `stroke-dasharray` בפיקסלי מסך. */
  dash: string;
  /** תווית קצרה באנגלית, כפי שהקטגוריות מוגדרות במפרט המחקר. */
  code: string;
}

export const AOI_CATEGORY_STYLES: Record<AoiCategory, AoiCategoryStyle> = {
  print: { color: 'var(--dt-aoi-print)', dash: '', code: 'PRINT' },
  illustration: { color: 'var(--dt-aoi-illustration)', dash: '10 5', code: 'ILLUSTRATION' },
  other_print: { color: 'var(--dt-aoi-other-print)', dash: '2 4', code: 'OTHER_PRINT' },
  other_page: { color: 'var(--dt-aoi-other-page)', dash: '12 4 2 4', code: 'OTHER_PAGE' },
  ignore: { color: 'var(--dt-aoi-ignore)', dash: '4 3', code: 'IGNORE' },
};
