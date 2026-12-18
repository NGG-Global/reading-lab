/**
 * השוואת קודים (נבדקים, הקלטות): מספרים לפי ערכם ובלי תלות בגודל האות, כך ש-RL-2
 * קודם ל-RL-10. ההשוואה משמשת למיון בלבד; הקודים עצמם אינם משתנים.
 */
export const codeCollator = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });
