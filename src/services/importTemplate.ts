import { toCsv, type CsvCell } from './csv';
import { CSV_MIME_TYPE, type ExportFile } from './exportCsv';
import { TEMPLATE_HEADERS } from './importFields';

/**
 * שורות הדוגמה של התבנית. כל הערכים בדויים. השורות מדגימות תאומים עם סיומת אות
 * ונבדק/ת ששדות הניסוי שלו/ה ריקים.
 */
const TEMPLATE_ROWS: readonly (readonly CsvCell[])[] = [
  ['1', '901', '33.5', 'בת', 'החיבוק הכי שווה (עברית)', 'לא משנה מה (אנגלית)', 'כן'],
  ['2', '902', '36', 'בן', 'לא משנה מה (עברית)', 'החיבוק הכי שווה (אנגלית)', 'לא'],
  ['3', '903a', '31.2', 'בת', 'החיבוק הכי שווה (אנגלית)', 'לא משנה מה (עברית)', 'כן'],
  ['4', '903b', '31.2', 'בן', 'לא משנה מה (אנגלית)', 'החיבוק הכי שווה (עברית)', 'כן'],
  ['5', '904', '', '', '', '', ''],
];

/** תבנית CSV סינתטית במבנה העמודות הצפוי של גיליון המעבדה. */
export function buildImportTemplate(): ExportFile {
  return {
    filename: 'reading-lab-import-template.csv',
    mimeType: CSV_MIME_TYPE,
    content: toCsv(TEMPLATE_HEADERS, TEMPLATE_ROWS),
  };
}
