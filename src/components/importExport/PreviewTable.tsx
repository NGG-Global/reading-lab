import type { ImportedBook, ImportedQuestionnaire, ImportMode, Story } from '../../models';
import type { ImportPreviewRow } from '../../services/importPlan';
import type { ParticipantCompletion } from '../../services/importReconciliation';
import { formatAgeMonths, formatCount, formatNumber } from '../../utils/format';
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

function describeCompletion(completion: ParticipantCompletion | undefined): string {
  if (!completion) return 'אין מידע להשלמה';
  if (completion.notes.includes('participant_archived')) return 'לא יושלם דבר – הנבדק/ת בארכיון';
  const fills = completion.fields.filter((field) => field.kind === 'fill').length;
  const conflicts = completion.fields.length - fills;
  if (fills === 0 && conflicts === 0) return 'אין מידע להשלמה';
  const parts = [
    ...(fills > 0 ? [formatCount(fills, 'שדה אחד להשלמה', 'שדות להשלמה')] : []),
    ...(conflicts > 0 ? [formatCount(conflicts, 'התנגשות אחת להחלטה', 'התנגשויות להחלטה')] : []),
  ];
  return parts.join(', ');
}

function describeOutcome(
  row: ImportPreviewRow,
  mode: ImportMode,
  completions: ReadonlyMap<number, ParticipantCompletion> | undefined,
): string {
  if (row.status === 'existing') {
    if (mode !== 'create') return describeCompletion(completions?.get(row.lineNumber));
    return row.existingHasSession ? 'לא ייווצר דבר – כבר תועד ניסוי' : 'לא ייווצר דבר';
  }
  if (row.status !== 'ready' && row.status !== 'review') return 'לא ייווצר דבר';
  if (mode === 'complete') return 'לא ייווצר דבר – נבחרה השלמה בלבד';
  return row.suggestedSession === 'completed'
    ? 'נבדק וניסוי שהתקיים, השתתפות לא ידועה'
    : 'נבדק בלבד – ללא נתוני ניסוי';
}

interface PreviewTableProps {
  rows: readonly ImportPreviewRow[];
  stories: readonly Story[];
  /** אופן הייבוא שנבחר. ברירת המחדל – יצירת נבדקים חדשים. */
  mode?: ImportMode;
  /** השלמת המידע לנבדקים הקיימים, לפי מספר השורה בקובץ. */
  completions?: ReadonlyMap<number, ParticipantCompletion>;
}

/**
 * טבלת התצוגה המקדימה. מוצגים רק ערכים של שדות מותרים, לאחר נרמול; תוכן של תא
 * שלא זוהה ותוכן של עמודות שאינן ממופות אינם מוצגים.
 */
export function PreviewTable({ rows, stories, mode = 'create', completions }: PreviewTableProps) {
  const visibleRows = rows.slice(0, MAX_PREVIEW_ROWS);

  return (
    <div className="space-y-2">
      <div
        role="region"
        aria-label="תצוגה מקדימה של רשומות הקובץ"
        tabIndex={0}
        className="relative overflow-x-auto rounded-lg border border-line bg-surface"
      >
        <table className="w-full min-w-[52rem] border-collapse text-sm">
          <thead>
            <tr className="border-b border-line bg-surface-sunken text-start">
              {HEADERS.map((header) => (
                <th
                  key={header}
                  scope="col"
                  className="px-3 py-2.5 text-start font-medium whitespace-nowrap text-ink"
                >
                  {header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {visibleRows.map((row) => (
              <tr key={row.lineNumber} className="align-top">
                <td className="px-3 py-2.5 text-ink-2 tabular-nums">
                  {formatNumber(row.lineNumber)}
                </td>
                <th scope="row" className="px-3 py-2.5 text-start font-medium text-ink">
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
                <td className="min-w-40 px-3 py-2.5">
                  {describeOutcome(row, mode, completions)}
                </td>
                <td className="px-3 py-2.5">
                  <RowStatusBadge status={row.status} mode={mode} />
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
        <p className="text-sm text-ink-2">
          מוצגות {formatNumber(visibleRows.length)} השורות הראשונות מתוך {formatNumber(rows.length)}
          . הסיכום שלמעלה מתייחס לכל השורות.
        </p>
      ) : null}
    </div>
  );
}
