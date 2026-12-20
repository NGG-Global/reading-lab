import { useGazeImport } from '../../hooks/useGazeImport';
import type { GazeLabelAssignment, OnReferenceAssignment, PupilLabelAssignment } from '../../models';
import {
  GAZE_LABEL_ASSIGNMENTS,
  ON_REFERENCE_ASSIGNMENTS,
  PUPIL_LABEL_ASSIGNMENTS,
  unassignedValues,
  type GazeValueCount,
} from '../../services/gazeImport';
import type { PupilLabelSummary } from '../../services/pupilExport';
import { formatNumber } from '../../utils/format';
import {
  GAZE_LABEL_ASSIGNMENT_LABELS,
  ON_REFERENCE_ASSIGNMENT_LABELS,
  PUPIL_LABEL_ASSIGNMENT_LABELS,
} from '../../utils/labels';
import { Card } from '../ui/Card';
import { LtrText } from '../ui/LtrText';
import { SelectInput } from '../ui/SelectInput';

const NOT_ASSIGNED = '' as const;

function ValueTable<T extends string>({
  caption,
  controlPrefix,
  values,
  assignments,
  choices,
  labels,
  onAssign,
}: {
  caption: string;
  /** תחילת השם הנגיש של רשימת השיוך, למשל "שיוך התווית". */
  controlPrefix: string;
  values: readonly GazeValueCount[];
  assignments: Readonly<Record<string, T>>;
  choices: readonly T[];
  labels: Record<T, string>;
  onAssign: (value: string, assignment: T | null) => void;
}) {
  const options: { value: T | typeof NOT_ASSIGNED; label: string }[] = [
    { value: NOT_ASSIGNED, label: 'לא שויך' },
    ...choices.map((choice) => ({ value: choice, label: labels[choice] })),
  ];
  return (
    <div role="region" aria-label={caption} tabIndex={0} className="relative overflow-x-auto rounded-lg border border-line">
      <table className="w-full min-w-[30rem] border-collapse text-sm">
        <caption className="sr-only">{caption}</caption>
        <thead className="border-b border-line-strong bg-surface-sunken text-ink-2">
          <tr>
            {['הערך בקובץ', 'שורות', 'שיוך'].map((heading) => (
              <th key={heading} scope="col" className="px-3 py-2.5 text-start font-semibold">
                {heading}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {values.map((entry) => (
            <tr key={entry.value}>
              <th scope="row" className="px-3 py-2 text-start font-medium text-ink">
                {entry.value === '' ? <span className="text-ink-2">(ריק)</span> : <LtrText mono>{entry.value}</LtrText>}
              </th>
              <td className="px-3 py-2 tabular-nums">{formatNumber(entry.count)}</td>
              <td className="px-3 py-2">
                <SelectInput
                  aria-label={`${controlPrefix} ${entry.value === '' ? '(ריק)' : entry.value}`}
                  value={assignments[entry.value] ?? NOT_ASSIGNED}
                  options={options}
                  onChange={(selected: T | typeof NOT_ASSIGNED) => {
                    onAssign(entry.value, selected === NOT_ASSIGNED ? null : selected);
                  }}
                />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function withAssignment<T>(current: Readonly<Record<string, T>>, value: string, assignment: T | null): Record<string, T> {
  const next = { ...current };
  if (assignment === null) delete next[value];
  else next[value] = assignment;
  return next;
}

/** שיוך מפורש של כל תווית AOI של ייצוא מקורי (לפי `label id`) לקטגוריה. */
function PupilLabelTable({
  labels,
  assignments,
  onAssign,
}: {
  labels: readonly PupilLabelSummary[];
  assignments: Readonly<Record<string, PupilLabelAssignment>>;
  onAssign: (labelId: string, assignment: PupilLabelAssignment | null) => void;
}) {
  const options: { value: PupilLabelAssignment | typeof NOT_ASSIGNED; label: string }[] = [
    { value: NOT_ASSIGNED, label: 'לא שויך' },
    ...PUPIL_LABEL_ASSIGNMENTS.map((choice) => ({ value: choice, label: PUPIL_LABEL_ASSIGNMENT_LABELS[choice] })),
  ];
  return (
    <div
      role="region"
      aria-label="תוויות ה-AOI של הייצוא"
      tabIndex={0}
      className="relative overflow-x-auto rounded-lg border border-line"
    >
      <table className="w-full min-w-[36rem] border-collapse text-sm">
        <caption className="sr-only">תוויות ה-AOI של הייצוא</caption>
        <thead className="border-b border-line-strong bg-surface-sunken text-ink-2">
          <tr>
            {['התווית בייצוא', 'שורות AOI', 'שורות סיכום', 'שיוך'].map((heading) => (
              <th key={heading} scope="col" className="px-3 py-2.5 text-start font-semibold">
                {heading}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {labels.map((label) => {
            const name = label.labelTexts.filter((text) => text !== '').join(' / ') || '(ללא שם)';
            return (
              <tr key={label.labelId}>
                <th scope="row" className="px-3 py-2 text-start font-medium text-ink">
                  <LtrText>{name}</LtrText>
                  <span className="block text-xs font-normal text-ink-3">
                    <LtrText mono className="break-all">
                      {label.labelId}
                    </LtrText>
                  </span>
                  {label.labelTexts.length > 1 ? (
                    <span className="block text-xs font-normal text-warning-ink">לתווית יותר מטקסט אחד בייצוא</span>
                  ) : null}
                </th>
                <td className="px-3 py-2 tabular-nums">{formatNumber(label.aoiRowCount)}</td>
                <td className="px-3 py-2 tabular-nums">{formatNumber(label.metricsRowCount)}</td>
                <td className="px-3 py-2">
                  <SelectInput
                    aria-label={`שיוך תווית הייצוא ${name}`}
                    value={assignments[label.labelId] ?? NOT_ASSIGNED}
                    options={options}
                    onChange={(selected: PupilLabelAssignment | typeof NOT_ASSIGNED) => {
                      onAssign(label.labelId, selected === NOT_ASSIGNED ? null : selected);
                    }}
                  />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/**
 * שיוך מפורש של כל ערך של תווית ה-AOI לקטגוריה, ושל כל ערך בעמודת "על תמונת הייחוס".
 * שורה שהערך שלה לא שויך מוכנסת להסגר; דבר אינו משויך מעצמו. בייצוא מקורי כל תווית
 * משויכת לפי `label id`.
 */
export function GazeValuesCard({
  labelValues,
  onReferenceValues,
  pupilLabels = [],
}: {
  labelValues: readonly GazeValueCount[];
  onReferenceValues: readonly GazeValueCount[];
  pupilLabels?: readonly PupilLabelSummary[];
}) {
  const { settings, updateSettings } = useGazeImport();
  if (labelValues.length === 0 && onReferenceValues.length === 0 && pupilLabels.length === 0) return null;
  const missingLabels = unassignedValues(labelValues, settings.labelAssignments).length;
  const missingOnReference = unassignedValues(onReferenceValues, settings.onReferenceAssignments).length;
  const missingPupil = pupilLabels.filter((label) => settings.pupilLabelAssignments[label.labelId] === undefined).length;

  return (
    <Card
      title="שיוך ערכים לקטגוריות מבט"
      headingId="gaze-values-heading"
      description="רק קיבוע שמשויך לטקסט או לאיור נכנס לחישוב. טקסט מודפס אחר, מבט בעמוד מחוץ ל-AOI מסווג, מבט מחוץ לספר, מבט ללא מיפוי ומבט שקטגוריתו אינה ידועה נספרים בנפרד ואינם נכנסים לחישוב. קיבוע ללא תווית אינו נחשב לאיור."
    >
      <div className="space-y-5">
        {pupilLabels.length > 0 ? (
          <section aria-labelledby="gaze-values-pupil" className="space-y-2">
            <h3 id="gaze-values-pupil" className="text-sm font-semibold text-ink">
              תוויות ה-AOI של הייצוא המקורי
            </h3>
            <p className="text-sm text-ink-2">
              קיבוע בכמה AOI שתוויותיהם משויכות לקטגוריות שונות מוכנס להסגר. תווית ש"אינה קובעת קטגוריה" (למשל AOI
              של עמוד שלם) אינה משפיעה על הסיווג. שינוי שיוך מבטל את תוקף האישור של המקטעים שהוא משנה.
            </p>
            <PupilLabelTable
              labels={pupilLabels}
              assignments={settings.pupilLabelAssignments}
              onAssign={(labelId, assignment) => {
                updateSettings((current) => ({
                  ...current,
                  pupilLabelAssignments: withAssignment(current.pupilLabelAssignments, labelId, assignment),
                }));
              }}
            />
            {missingPupil > 0 ? (
              <p role="status" className="text-sm text-warning-ink">
                {missingPupil === 1 ? 'תווית אחת טרם שויכה.' : `${formatNumber(missingPupil)} תוויות טרם שויכו.`} קיבוע עם
                תווית שלא שויכה מוכנס להסגר.
              </p>
            ) : null}
          </section>
        ) : null}
        {labelValues.length > 0 ? (
          <section aria-labelledby="gaze-values-labels" className="space-y-2">
            <h3 id="gaze-values-labels" className="text-sm font-semibold text-ink">
              ערכי תווית ה-AOI
            </h3>
            <ValueTable<GazeLabelAssignment>
              caption="ערכי תווית ה-AOI"
              controlPrefix="שיוך התווית"
              values={labelValues}
              assignments={settings.labelAssignments}
              choices={GAZE_LABEL_ASSIGNMENTS}
              labels={GAZE_LABEL_ASSIGNMENT_LABELS}
              onAssign={(value, assignment) => {
                updateSettings((current) => ({
                  ...current,
                  labelAssignments: withAssignment(current.labelAssignments, value, assignment),
                }));
              }}
            />
            {missingLabels > 0 ? (
              <p role="status" className="text-sm text-warning-ink">
                {missingLabels === 1 ? 'ערך אחד טרם שויך.' : `${formatNumber(missingLabels)} ערכים טרם שויכו.`} שורות
                עם ערך שלא שויך מוכנסות להסגר.
              </p>
            ) : null}
          </section>
        ) : null}
        {onReferenceValues.length > 0 ? (
          <section aria-labelledby="gaze-values-reference" className="space-y-2">
            <h3 id="gaze-values-reference" className="text-sm font-semibold text-ink">
              ערכי העמודה "על תמונת הייחוס"
            </h3>
            <p className="text-sm text-ink-2">
              כשהעמודה ממופה, היא קובעת אם הקיבוע מחוץ לספר או ללא מיפוי; תווית של טקסט או איור בקיבוע שאינו על
              תמונת הייחוס היא סתירה, והקיבוע מוכנס להסגר.
            </p>
            <ValueTable<OnReferenceAssignment>
              caption="ערכי העמודה על תמונת הייחוס"
              controlPrefix="שיוך ערך המיפוי"
              values={onReferenceValues}
              assignments={settings.onReferenceAssignments}
              choices={ON_REFERENCE_ASSIGNMENTS}
              labels={ON_REFERENCE_ASSIGNMENT_LABELS}
              onAssign={(value, assignment) => {
                updateSettings((current) => ({
                  ...current,
                  onReferenceAssignments: withAssignment(current.onReferenceAssignments, value, assignment),
                }));
              }}
            />
            {missingOnReference > 0 ? (
              <p role="status" className="text-sm text-warning-ink">
                {missingOnReference === 1 ? 'ערך אחד טרם שויך.' : `${formatNumber(missingOnReference)} ערכים טרם שויכו.`}
              </p>
            ) : null}
          </section>
        ) : null}
      </div>
    </Card>
  );
}
