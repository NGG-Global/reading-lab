import { useState } from 'react';
import { useCapabilities } from '../../hooks/useWorkspace';
import { useGazeImport } from '../../hooks/useGazeImport';
import type { ChildAnalysis, Eligibility } from '../../services/analysisExports';
import type { PaLanguageResult } from '../../services/printAttention';
import { formatAgeMonths, formatNumber, formatRatio } from '../../utils/format';
import {
  H1_EXCLUSION_REASON_LABELS,
  H2_EXCLUSION_REASON_LABELS,
  H3_EXCLUSION_REASON_LABELS,
  PA_RATIO_STATUS_LABELS,
  PA_SESSION_BASIS_LABELS,
} from '../../utils/labels';
import { Badge } from '../ui/Badge';
import { Card } from '../ui/Card';
import { CheckboxField } from '../ui/CheckboxField';
import { Field } from '../ui/Field';
import { LtrText } from '../ui/LtrText';
import { MissingValue } from '../ui/MissingValue';
import { SelectInput } from '../ui/SelectInput';
import { MeasurementSourceNote } from './MeasurementSourceNote';

type ChildFilter = 'with_gaze' | 'all';

const FILTER_OPTIONS: { value: ChildFilter; label: string }[] = [
  { value: 'with_gaze', label: 'ילדים עם נתוני מבט שאושרו' },
  { value: 'all', label: 'כל הילדים' },
];

const NO_SESSION = '' as const;

function Ms({ value, label }: { value: number | null; label: string }) {
  return value === null ? <MissingValue label={label} /> : <span className="tabular-nums">{formatNumber(value)}</span>;
}

function Ratio({ value, label }: { value: number | null; label: string }) {
  return value === null ? (
    <MissingValue label={label} />
  ) : (
    <LtrText className="tabular-nums font-semibold">{formatRatio(value)}</LtrText>
  );
}

function LanguageCells({ result, language }: { result: PaLanguageResult; language: string }) {
  const missing = PA_RATIO_STATUS_LABELS[result.status];
  return (
    <>
      <td className="px-3 py-2 text-end">
        <Ms value={result.printMs} label={`טקסט ב${language}: ${missing}`} />
      </td>
      <td className="px-3 py-2 text-end">
        <Ms value={result.illustrationMs} label={`איור ב${language}: ${missing}`} />
      </td>
      <td className="px-3 py-2 text-end">
        <Ratio value={result.ratio} label={`PA ב${language}: ${missing}`} />
        {result.status === 'zero_denominator' ? (
          <span className="block text-xs text-ink-3">מכנה 0</span>
        ) : null}
      </td>
    </>
  );
}

function EligibilityCell<R extends string>({
  eligibility,
  labels,
}: {
  eligibility: Eligibility<R>;
  labels: Record<R, string>;
}) {
  if (eligibility.eligible) return <Badge tone="success">זכאי/ת</Badge>;
  return <span className="text-xs leading-snug text-ink-2">{labels[eligibility.reason]}</span>;
}

/**
 * הקשב לטקסט (PA) והזכאות לפי השערה, לכל ילד/ה. הערכים מחושבים מהמקטעים שאושרו בלבד,
 * מסכומי משכי הקיבועים ולא מממוצע של יחסים. אין כאן סטטיסטיקה מסכמת ואין מבחן.
 */
export function PrintAttentionCard({ analyses }: { analyses: readonly ChildAnalysis[] }) {
  const { canEdit } = useCapabilities();
  const { selectSession, cdiScoringVerified, setCdiScoringVerified, activeRun } = useGazeImport();
  const [filter, setFilter] = useState<ChildFilter>('with_gaze');
  const visible =
    filter === 'all' ? analyses : analyses.filter((analysis) => analysis.pa.candidateSessions.length > 0);

  return (
    <Card
      title="קשב לטקסט וזכאות לפי השערה"
      headingId="print-attention-heading"
      description="לכל ילד/ה, מפגש ושפת הדפסה: סכום משכי הקיבועים על הטקסט ועל האיור, במילישניות, בכל המקטעים שאושרו ונספרים – ורק אז היחס PA = טקסט / (טקסט + איור)."
    >
      <div className="space-y-4">
        <MeasurementSourceNote />
        <ul className="list-disc space-y-1 ps-5 text-sm leading-relaxed text-ink-2">
          <li>מכנה 0 – ערך חסר. טקסט 0 עם איור חיובי – 0, ערך שנצפה.</li>
          <li>
            הממוצע (משקל שווה) וההפרש עברית פחות אנגלית מחושבים רק כששני היחסים קיימים. אין ממוצע בין מפגשים: כשיש
            כמה מפגשים עם נתונים, יש לבחור אחד מהם.
          </li>
          <li>
            הזכאות נקבעת בנפרד לכל השערה. H1 – שני יחסים תקפים. H2 – גם גיל בחודשים במפגש שנבחר וציון גולמי של אוצר
            המילים ב-CDI-III, לאחר אישור מפורש של צוות המחקר. H3 – הכרעת הדפדוף, ללא תלות בנתוני המבט.
          </li>
          <li>אין סף איכות: מקטע נספר רק לאחר אישור מפורש, ושורות בהסגר אינן נספרות.</li>
        </ul>

        <div className="rounded-md border border-line bg-surface-sunken px-3 py-2">
          {canEdit ? (
            <CheckboxField
              checked={cdiScoringVerified}
              onChange={setCdiScoringVerified}
              hint={`${
                activeRun === null
                  ? 'ללא ריצה פתוחה האישור נשמר בזיכרון בלבד ונמחק בטעינה מחדש.'
                  : 'האישור נשמר בריצת הניתוח הפתוחה בשמירה הבאה.'
              } בלעדיו אף ילד/ה אינו/ה זכאי/ת ל-H2. הציון מועבר כפי שהוזן, ללא נורמות, ללא חישוב מתוך השלמת השאלון וללא תיקון לגיל.`}
            >
              צוות המחקר אישר שהשדה &quot;אוצר מילים&quot; בשאלון CDI-III הוא הציון הגולמי של אוצר המילים ההבעתי, לפי
              פרוטוקול הניקוד שנקבע
            </CheckboxField>
          ) : (
            <p className="py-1.5 text-sm text-ink-2">
              ניקוד אוצר המילים ב-CDI-III: {cdiScoringVerified ? 'אושר על ידי צוות המחקר' : 'טרם אושר'}. האישור
              ניתן על ידי חוקר/ת או מנהל/ת.
            </p>
          )}
        </div>

        <Field label="הילדים המוצגים">
          {(control) => <SelectInput {...control} value={filter} options={FILTER_OPTIONS} onChange={setFilter} />}
        </Field>

        {visible.length === 0 ? (
          <p className="rounded-lg border border-dashed border-line-strong bg-surface px-4 py-6 text-center text-sm text-ink-2">
            {filter === 'with_gaze'
              ? 'אין עדיין מקטע שאושר ונספר. לאחר אישור מקטעים יוצגו כאן הערכים.'
              : 'אין ילדים במחקר.'}
          </p>
        ) : (
          <div
            role="region"
            aria-label="קשב לטקסט לפי ילד/ה"
            tabIndex={0}
            className="relative overflow-x-auto rounded-lg border border-line"
          >
            <table className="w-full min-w-[80rem] border-collapse text-[0.8125rem]">
              <caption className="sr-only">
                קשב לטקסט וזכאות לפי השערה. משכים במילישניות; יחסים בין 0 ל-1.
              </caption>
              <thead className="border-b border-line-strong bg-surface-sunken text-ink-2">
                <tr>
                  <th scope="col" className="px-3 py-2 text-start font-medium">
                    קוד
                  </th>
                  <th scope="col" className="px-3 py-2 text-start font-medium">
                    מפגש
                  </th>
                  <th scope="col" className="px-3 py-2 text-end font-medium">
                    טקסט, עברית (ms)
                  </th>
                  <th scope="col" className="px-3 py-2 text-end font-medium">
                    איור, עברית (ms)
                  </th>
                  <th scope="col" className="px-3 py-2 text-end font-medium">
                    PA עברית
                  </th>
                  <th scope="col" className="px-3 py-2 text-end font-medium">
                    טקסט, אנגלית (ms)
                  </th>
                  <th scope="col" className="px-3 py-2 text-end font-medium">
                    איור, אנגלית (ms)
                  </th>
                  <th scope="col" className="px-3 py-2 text-end font-medium">
                    PA אנגלית
                  </th>
                  <th scope="col" className="px-3 py-2 text-end font-medium">
                    ממוצע PA
                  </th>
                  <th scope="col" className="px-3 py-2 text-end font-medium">
                    עברית פחות אנגלית
                  </th>
                  <th scope="col" className="px-3 py-2 text-end font-medium">
                    גיל (חודשים)
                  </th>
                  <th scope="col" className="px-3 py-2 text-end font-medium">
                    אוצר מילים CDI-III (גולמי)
                  </th>
                  <th scope="col" className="px-3 py-2 text-start font-medium">
                    H1
                  </th>
                  <th scope="col" className="px-3 py-2 text-start font-medium">
                    H2
                  </th>
                  <th scope="col" className="px-3 py-2 text-start font-medium">
                    H3
                  </th>
                </tr>
              </thead>
              <tbody>
                {visible.map((analysis) => {
                  const { pa } = analysis;
                  const code = analysis.child.code;
                  return (
                    <tr key={analysis.child.id} className="border-b border-line align-top last:border-b-0">
                      <th scope="row" className="px-3 py-2 text-start font-normal">
                        <LtrText mono>{code}</LtrText>
                      </th>
                      <td className="px-3 py-2">
                        {pa.candidateSessions.length > 1 ? (
                          <SelectInput
                            aria-label={`המפגש לחישוב של ${code}`}
                            value={pa.basis === 'researcher_choice' && pa.session ? pa.session.id : NO_SESSION}
                            disabled={!canEdit}
                            options={[
                              { value: NO_SESSION, label: 'יש לבחור מפגש' },
                              ...pa.candidateSessions.map((session) => ({
                                value: session.id,
                                label: `מפגש ${String(session.sequence)}`,
                              })),
                            ]}
                            onChange={(value) => {
                              selectSession(analysis.child.id, value === NO_SESSION ? null : value);
                            }}
                            className="min-w-[9rem]"
                          />
                        ) : pa.session ? (
                          <span>
                            מפגש {pa.session.sequence}
                            {pa.basis ? (
                              <span className="block text-xs text-ink-3">{PA_SESSION_BASIS_LABELS[pa.basis]}</span>
                            ) : null}
                          </span>
                        ) : (
                          <MissingValue label="אין מפגש עם נתונים שאושרו" />
                        )}
                      </td>
                      <LanguageCells result={pa.hebrew} language="עברית" />
                      <LanguageCells result={pa.english} language="אנגלית" />
                      <td className="px-3 py-2 text-end">
                        <Ratio value={pa.paMean} label="ממוצע חסר: נדרשים שני היחסים" />
                      </td>
                      <td className="px-3 py-2 text-end">
                        <Ratio value={pa.paDifference} label="הפרש חסר: נדרשים שני היחסים" />
                      </td>
                      <td className="px-3 py-2 text-end tabular-nums">
                        {analysis.ageMonths === null ? (
                          <MissingValue label="גיל לא הוזן" />
                        ) : (
                          formatAgeMonths(analysis.ageMonths)
                        )}
                      </td>
                      <td className="px-3 py-2 text-end tabular-nums">
                        {analysis.cdiVocabularyRaw === null ? (
                          <MissingValue label="אין ציון" />
                        ) : (
                          formatNumber(analysis.cdiVocabularyRaw)
                        )}
                      </td>
                      <td className="px-3 py-2">
                        <EligibilityCell eligibility={analysis.h1} labels={H1_EXCLUSION_REASON_LABELS} />
                      </td>
                      <td className="px-3 py-2">
                        <EligibilityCell eligibility={analysis.h2} labels={H2_EXCLUSION_REASON_LABELS} />
                      </td>
                      <td className="px-3 py-2">
                        {analysis.h3.outcome.status === 'eligible' ? (
                          <Badge tone="success">זכאי/ת</Badge>
                        ) : (
                          <span className="text-xs leading-snug text-ink-2">
                            {H3_EXCLUSION_REASON_LABELS[analysis.h3.outcome.reason]}
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </Card>
  );
}
