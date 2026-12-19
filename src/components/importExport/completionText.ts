import type { Story } from '../../models';
import type { CompletionValue } from '../../services/importReconciliation';
import { formatAgeMonths, formatNumber, MISSING_VALUE } from '../../utils/format';
import { PRINTED_LANGUAGE_LABELS, QUESTIONNAIRE_STATUS_LABELS, SEX_LABELS } from '../../utils/labels';

/**
 * ערך שמור או ערך מהקובץ, כפי שהוא מוצג בהשלמת מידע. מוצגים ערכים מנורמלים של
 * שדות מותרים בלבד – לעולם לא תוכן תא כפי שהופיע בקובץ.
 */
export function describeCompletionValue(value: CompletionValue, stories: readonly Story[]): string {
  switch (value.field) {
    case 'sex':
      return SEX_LABELS[value.value];
    case 'ageMonths':
      return value.value === null ? MISSING_VALUE : formatAgeMonths(value.value);
    case 'questionnaire':
      return value.value === null ? 'אין שאלון' : QUESTIONNAIRE_STATUS_LABELS[value.value];
    case 'firstBook':
    case 'secondBook': {
      const { storyId, printedLanguage, presentationOrder } = value.value;
      if (storyId === null && printedLanguage === null && presentationOrder === null) {
        return MISSING_VALUE;
      }
      const title =
        storyId === null
          ? 'סיפור לא תועד'
          : (stories.find((story) => story.id === storyId)?.titleHe ?? 'ספר לא מזוהה');
      const language =
        printedLanguage === null ? 'שפה לא תועדה' : PRINTED_LANGUAGE_LABELS[printedLanguage];
      const order =
        presentationOrder === null
          ? 'מקום לא תועד'
          : `מקום ${formatNumber(presentationOrder)} בסדר ההצגה`;
      return `${title} · ${language} · ${order}`;
    }
  }
}
