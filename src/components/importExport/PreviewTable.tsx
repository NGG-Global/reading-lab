import type { ImportedBook, ImportedQuestionnaire, Story } from '../../models';
import type { ImportPreviewRow } from '../../services/importPlan';
import { formatAgeMonths, formatNumber } from '../../utils/format';
import { IMPORT_ISSUE_LABELS, PRINTED_LANGUAGE_LABELS, SEX_LABELS } from '../../utils/labels';
import { LtrText } from '../ui/LtrText';
import { MissingValue } from '../ui/MissingValue';
import { RowStatusBadge } from './RowStatusBadge';

/** מספר השורות המרבי שמוצג בטבלה. הסיכום שמעליה מתייחס לכל שורות הקובץ. */
export const MAX_PREVIEW_ROWS = 200;

const QUESTIONNAIRE_LABELS: Record<ImportedQuestionnaire, string> = {
  completed: 'מולא',
  not_completed: 'לא מולא',
  unknown: 'לא ידוע',
};

const HEADERS = [
  'שורה בקובץ',
  'מספר נבדק',
  'גיל בחודשים',
  'מין',
  'ספר ראשון',
  'ספר שני',
  'שאלון',
  'מה ייווצר',
  'מצב',
  'ממצאים',
];

function describeBook(book: ImportedBook, stories: readonly Story[]) {
  switch (book.kind) {
    case 'empty':
      return <MissingValue label="התא ריק" />;
    case 'dash':
      return 'סומן במקף';
    case 'unrecognized':
      return 'לא זוהה';
    case 'book': {
      const title = stories.find((story) => story.id === book.storyId)?.titleHe ?? 'ספר לא מזוהה';
      const language = book.printedLanguage
        ? PRINTED_LANGUAGE_LABELS[book.printedLanguage]
        : 'שפה לא מזוהה';
      return `${title} (${language})`;
    }
  }
}

function describeOutcome(row: ImportPreviewRow): string {
  if (row.status === 'existing') {
    return row.existingHasSession ? 'לא ייווצר דבר – כבר רשום מפגש' : 'לא ייווצר דבר';
  }
  if (row.status !== 'ready' && row.status !== 'review') return 'לא ייווצר דבר';
  return row.suggestedSession === 'completed'
    ? 'נבדק ומפגש שהתקיים, השתתפות לא ידועה'
    : 'נבדק ומפגש מתוכנן, ללא תאריך';
}

interface PreviewTableProps {
  rows: readonly ImportPreviewRow[];
  stories: readonly Story[];
}

/**
 * טבלת התצוגה המקדימה. מוצגים רק ערכים של שדות מותרים, לאחר נרמול; תוכן של תא
 * שלא זוהה ותוכן של עמודות שאינן ממופות אינם מוצגים.
 */
export function PreviewTable({ rows, stories }: PreviewTableProps) {
  const visibleRows = rows.slice(0, MAX_PREVIEW_ROWS);

  return (
    <div className="space-y-2">
      <div
        role="region"
        aria-label="תצוגה מקדימה של רשומות הקובץ"
        tabIndex={0}
        className="relative overflow-x-auto rounded-lg border border-line bg-white"
      >
        <table className="w-full min-w-[52rem] border-collapse text-sm">
          <thead>
            <tr className="border-b border-line bg-canvas text-start">
              {HEADERS.map((header) => (
                <th
                  key={header}
                  scope="col"
                  className="px-3 py-2.5 text-start font-medium whitespace-nowrap text-navy-900"
                >
                  {header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {visibleRows.map((row) => (
              <tr key={row.lineNumber} className="align-top">
                <td className="px-3 py-2.5 text-slate-600 tabular-nums">
                  {formatNumber(row.lineNumber)}
                </td>
                <th scope="row" className="px-3 py-2.5 text-start font-medium text-navy-900">
                  {row.code === null ? (
                    <MissingValue label="אין מספר נבדק תקין" />
                  ) : (
                    <LtrText>{row.code}</LtrText>
                  )}
                </th>
                <td className="px-3 py-2.5 tabular-nums">
                  {row.ageMonths === null ? (
                    <MissingValue label="הגיל חסר" />
                  ) : (
                    formatAgeMonths(row.ageMonths)
                  )}
                </td>
                <td className="px-3 py-2.5 whitespace-nowrap">{SEX_LABELS[row.sex]}</td>
                <td className="px-3 py-2.5">{describeBook(row.firstBook, stories)}</td>
                <td className="px-3 py-2.5">{describeBook(row.secondBook, stories)}</td>
                <td className="px-3 py-2.5 whitespace-nowrap">
                  {QUESTIONNAIRE_LABELS[row.questionnaire]}
                </td>
                <td className="min-w-40 px-3 py-2.5">{describeOutcome(row)}</td>
                <td className="px-3 py-2.5">
                  <RowStatusBadge status={row.status} />
                </td>
                <td className="min-w-56 px-3 py-2.5">
                  {row.issues.length === 0 ? (
                    <MissingValue label="אין ממצאים" />
                  ) : (
                    <ul className="space-y-1">
                      {row.issues.map((issue) => (
                        <li key={issue}>{IMPORT_ISSUE_LABELS[issue]}</li>
                      ))}
                    </ul>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {rows.length > visibleRows.length ? (
        <p className="text-sm text-slate-600">
          מוצגות {formatNumber(visibleRows.length)} השורות הראשונות מתוך {formatNumber(rows.length)}
          . הסיכום שלמעלה מתייחס לכל השורות.
        </p>
      ) : null}
    </div>
  );
}
