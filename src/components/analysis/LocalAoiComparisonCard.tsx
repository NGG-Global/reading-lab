import { useMemo } from 'react';
import type { LocalAoiSectionBlocker, StudyDataset } from '../../models';
import type { GazeAnalysis } from '../../services/gazeImport';
import {
  buildLocalAoiComparison,
  LOCAL_AOI_OUTCOMES,
  PUPIL_AOI_STATES,
  type ComparisonCell,
  type LocalAoiOutcome,
  type LocalAoiSkip,
  type PupilAoiState,
} from '../../services/localAoiComparison';
import { formatNumber, formatPercent, formatRatio, MISSING_VALUE } from '../../utils/format';
import {
  GAZE_CATEGORY_LABELS,
  LOCAL_AOI_BASIS_LABELS,
  LOCAL_AOI_BLOCKER_LABELS,
  LOCAL_AOI_OUTCOME_LABELS,
  PRINTED_LANGUAGE_LABELS,
} from '../../utils/labels';
import { Badge } from '../ui/Badge';
import { Card } from '../ui/Card';
import { LtrText } from '../ui/LtrText';

type Matrix = Map<PupilAoiState, Map<LocalAoiOutcome | LocalAoiSkip, ComparisonCell>>;

function pupilStateLabel(state: PupilAoiState): string {
  return state === 'quarantined' ? 'בהסגר' : GAZE_CATEGORY_LABELS[state];
}

function share(part: ComparisonCell, whole: ComparisonCell): number | null {
  return whole.count === 0 ? null : (part.count / whole.count) * 100;
}

function shareMs(part: ComparisonCell, whole: ComparisonCell): number | null {
  return whole.ms === 0 ? null : (part.ms / whole.ms) * 100;
}

function MatrixTable({ matrix, caption }: { matrix: Matrix; caption: string }) {
  const rows = PUPIL_AOI_STATES.filter((state) => matrix.has(state));
  const columns = LOCAL_AOI_OUTCOMES.filter((outcome) => rows.some((state) => matrix.get(state)?.has(outcome)));
  if (rows.length === 0) return <p className="text-sm text-ink-2">אין קיבועים להשוואה.</p>;
  return (
    <div className="relative overflow-x-auto rounded-md border border-line">
      <table className="w-full min-w-[36rem] text-sm">
        <caption className="sr-only">{caption}</caption>
        <thead className="bg-canvas text-xs text-ink-2">
          <tr>
            <th scope="col" className="px-3 py-2 text-start font-medium">
              Pupil Cloud ↓ · מקומי ←
            </th>
            {columns.map((outcome) => (
              <th key={outcome} scope="col" className="px-3 py-2 text-start font-medium">
                {LOCAL_AOI_OUTCOME_LABELS[outcome]}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {rows.map((state) => (
            <tr key={state}>
              <th scope="row" className="px-3 py-2 text-start font-medium text-ink">
                {pupilStateLabel(state)}
              </th>
              {columns.map((outcome) => {
                const cell = matrix.get(state)?.get(outcome);
                return (
                  <td key={outcome} className="px-3 py-2 tabular-nums text-ink">
                    {cell === undefined ? (
                      <span className="text-ink-3">{MISSING_VALUE}</span>
                    ) : (
                      <>
                        {formatNumber(cell.count)}
                        <span className="block text-xs text-ink-2">
                          <LtrText>{`${formatNumber(Math.round(cell.ms))} ms`}</LtrText>
                        </span>
                      </>
                    )}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/**
 * השוואה בין שיוך ה-AOI של Pupil Cloud לבין סיווג מקומי של אותם קיבועים מול גרסת AOI
 * מאושרת מספריית הגירויים (שלב 16). להשוואה בלבד, בשני מקורות המדידה: היא אינה משנה
 * את המקטעים שנספרים, את הריצה השמורה או את קובצי הניתוח.
 */
export function LocalAoiComparisonCard({ dataset, analysis }: { dataset: StudyDataset; analysis: GazeAnalysis }) {
  const comparison = useMemo(() => buildLocalAoiComparison(dataset, analysis), [dataset, analysis]);
  if (comparison.sections.length === 0) return null;
  const { totals } = comparison;
  const classified = comparison.sections.filter((entry) => entry.aoiSet !== null);
  const blockerCounts = new Map<LocalAoiSectionBlocker, number>();
  for (const entry of comparison.sections) {
    for (const blocker of entry.blockers) blockerCounts.set(blocker, (blockerCounts.get(blocker) ?? 0) + 1);
  }
  const summary: [string, string][] = [
    ['מקטעים שסווגו מקומית', formatNumber(totals.classifiedSectionCount)],
    ['מקטעים שלא סווגו', formatNumber(totals.blockedSectionCount)],
    ['קיבועים שהושוו', formatNumber(totals.compared.count)],
    ['התאמה (טקסט / איור / אחר), לפי מספר', formatPercent(share(totals.agreeing, totals.compared))],
    ['התאמה, לפי משך', formatPercent(shareMs(totals.agreeing, totals.compared))],
  ];

  return (
    <Card
      title="השוואת AOI: Pupil Cloud מול הגדרה מקומית"
      headingId="local-aoi-heading"
      description="סיווג מקומי של הקיבועים שמופו אל תמונת הייחוס, מול גרסת ה-AOI המאושרת שבספריית הגירויים, לצד השיוך שבייצוא. ההשוואה עצמה אינה משנה את הקטגוריות של Pupil Cloud, את המקטעים שנספרים, את הריצה השמורה או את קובצי הניתוח, ואינה נשלחת לשום מקום; המקור שנספר הוא מקור המדידה שנבחר."
    >
      <div className="space-y-5">
        <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-2 lg:grid-cols-3">
          {summary.map(([label, value]) => (
            <div key={label} className="flex items-baseline justify-between gap-3 border-b border-line pb-1.5">
              <dt className="text-sm text-ink-2">{label}</dt>
              <dd className="text-sm font-semibold tabular-nums text-ink">{value}</dd>
            </div>
          ))}
        </dl>

        <p className="text-sm text-ink-2">
          שני המקורות נשמרים בנפרד: <LtrText mono>pupil_aoi</LtrText> – התוויות שבקובץ{' '}
          <LtrText mono>aoi_fixations.csv</LtrText> והשיוך המפורש שלהן; <LtrText mono>local_aoi</LtrText> – גרסת
          ה-AOI המאושרת (מספר גרסה וגיבוב הגיאומטריה). קיבוע שאינו בשום אזור מקומי נשאר "מחוץ לכל אזור" ואינו
          נחשב איור. ההנחה שהקואורדינטות שבייצוא נמדדות מהפינה השמאלית העליונה של תמונת הייחוס טרם נבדקה מול ייצוא
          אמיתי.
        </p>

        {totals.withoutPupilAssignmentCount === 0 || analysis.measurementSource === 'local_aoi' ? null : (
          <p className="rounded-md border border-warning-line bg-warning-soft px-3 py-2.5 text-sm text-warning-ink">
            ב-{formatNumber(totals.withoutPupilAssignmentCount)} מהמקטעים שסווגו אין בייצוא שיוך AOI של Pupil Cloud.
            הקיבועים שלהם מסומנים "לא ידוע" ואינם נכנסים ליחס הקשב לטקסט ולקובצי הניתוח. היחס המקומי מחושב כאן
            מההגדרה המאושרת, לבדיקה בלבד; כדי למדוד לפיו יש לבחור במפורש את מקור המדידה "AOI מקומי מאושר".
          </p>
        )}

        {blockerCounts.size === 0 ? null : (
          <section aria-labelledby="local-aoi-blockers" className="space-y-2">
            <h3 id="local-aoi-blockers" className="text-sm font-semibold text-ink">
              מקטעים שלא סווגו מקומית
            </h3>
            <ul className="space-y-1.5 text-sm text-ink">
              {[...blockerCounts.entries()].map(([blocker, count]) => (
                <li key={blocker} className="flex gap-2">
                  <span className="tabular-nums font-semibold">{formatNumber(count)}</span>
                  <span>{LOCAL_AOI_BLOCKER_LABELS[blocker]}</span>
                </li>
              ))}
            </ul>
          </section>
        )}

        {classified.length === 0 ? null : (
          <>
            <section aria-labelledby="local-aoi-matrix" className="space-y-2">
              <h3 id="local-aoi-matrix" className="text-sm font-semibold text-ink">
                טבלת ההשוואה (כל המקטעים שסווגו)
              </h3>
              <p className="text-xs text-ink-2">
                שורות – השיוך של Pupil Cloud; עמודות – הסיווג המקומי. בכל תא: מספר הקיבועים וסכום המשכים. שורות
                בהסגר אינן נכללות.
              </p>
              <MatrixTable matrix={totals.matrix} caption="מספר הקיבועים ומשכם לפי השיוך של Pupil Cloud והסיווג המקומי" />
            </section>

            <section aria-labelledby="local-aoi-sections" className="space-y-2">
              <h3 id="local-aoi-sections" className="text-sm font-semibold text-ink">
                לפי מקטע
              </h3>
              <div className="relative overflow-x-auto rounded-md border border-line">
                <table className="w-full min-w-[52rem] text-sm">
                  <caption className="sr-only">השוואה לפי מקטע: גרסת ה-AOI, ההתאמה ויחס הקשב לטקסט בשני המקורות</caption>
                  <thead className="bg-canvas text-xs text-ink-2">
                    <tr>
                      <th scope="col" className="px-3 py-2 text-start font-medium">ילד/ה</th>
                      <th scope="col" className="px-3 py-2 text-start font-medium">גרסת AOI</th>
                      <th scope="col" className="px-3 py-2 text-start font-medium">קיבועים שהושוו</th>
                      <th scope="col" className="px-3 py-2 text-start font-medium">התאמה</th>
                      <th scope="col" className="px-3 py-2 text-start font-medium">יחס טקסט – Pupil</th>
                      <th scope="col" className="px-3 py-2 text-start font-medium">יחס טקסט – מקומי</th>
                      <th scope="col" className="px-3 py-2 text-start font-medium">יחס מקומי, ללא תלות בתוויות Pupil</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {classified.map((entry) => {
                      const section = entry.section;
                      return (
                        <tr key={entry.sectionKey} className="align-top">
                          <th scope="row" className="px-3 py-2 text-start font-medium text-ink">
                            {section.child === null ? MISSING_VALUE : <LtrText mono>{section.child.code}</LtrText>}
                            <span className="block text-xs font-normal text-ink-2">
                              מפגש {String(section.session?.sequence ?? MISSING_VALUE)} ·{' '}
                              {section.printedLanguage === null ? MISSING_VALUE : PRINTED_LANGUAGE_LABELS[section.printedLanguage]}
                            </span>
                          </th>
                          <td className="px-3 py-2">
                            {entry.aoiSet === null ? null : (
                              <>
                                גרסה {formatNumber(entry.aoiSet.versionNumber)}
                                <span className="block text-xs text-ink-2">
                                  <LtrText mono>{entry.aoiSet.geometrySha256.slice(0, 12)}</LtrText>
                                </span>
                              </>
                            )}
                            {entry.basis === 'confirmed_dimensions' ? (
                              <Badge tone="warning" className="mt-1" dot>
                                התוכן לא אומת
                              </Badge>
                            ) : null}
                            {entry.basis === null ? null : <span className="sr-only">{LOCAL_AOI_BASIS_LABELS[entry.basis]}</span>}
                          </td>
                          <td className="px-3 py-2 tabular-nums">
                            {formatNumber(entry.compared.count)}
                            {entry.quarantinedCount > 0 ? (
                              <span className="block text-xs text-ink-2">ועוד {formatNumber(entry.quarantinedCount)} בהסגר</span>
                            ) : null}
                          </td>
                          <td className="px-3 py-2 tabular-nums">{formatPercent(share(entry.agreeing, entry.compared))}</td>
                          <td className="px-3 py-2 tabular-nums">
                            <LtrText>{formatRatio(entry.attention?.pupil.ratio ?? null)}</LtrText>
                          </td>
                          <td className="px-3 py-2 tabular-nums">
                            <LtrText>{formatRatio(entry.attention?.local.ratio ?? null)}</LtrText>
                          </td>
                          <td className="px-3 py-2 tabular-nums">
                            <LtrText>{formatRatio(entry.independent?.attention.ratio ?? null)}</LtrText>
                            {(entry.independent?.labelOnlyQuarantineCount ?? 0) > 0 ? (
                              <span className="block text-xs text-ink-2">
                                כולל {formatNumber(entry.independent?.labelOnlyQuarantineCount ?? 0)} שהוסגרו בגלל תווית
                              </span>
                            ) : null}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              {classified.some((entry) => entry.basis === 'confirmed_dimensions') ? (
                <p className="text-xs text-ink-2">
                  "התוכן לא אומת": {LOCAL_AOI_BASIS_LABELS.confirmed_dimensions}.
                </p>
              ) : null}
            </section>
          </>
        )}
      </div>
    </Card>
  );
}
