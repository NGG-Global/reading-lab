import { CircleAlert, CircleCheck, CircleDashed } from 'lucide-react';
import type { FixationReconciliation } from '../../services/fixationReconciliation';
import { formatCount, formatNumber } from '../../utils/format';
import { PRINTED_LANGUAGE_LABELS, RECONCILIATION_CAUSE_LABELS, RECONCILIATION_STATUS_LABELS } from '../../utils/labels';
import { LtrText } from '../ui/LtrText';

/** התוצאה של ההתאמה בין התצפיות לסכומים המאושרים. פער חוסם ייצוא מאושר ואינו מתוקן כאן. */
export function ReconciliationNotice({ result }: { result: FixationReconciliation }) {
  const { status, findings, missingSectionCount } = result;
  const tone =
    status === 'discrepancy'
      ? 'border-danger-line bg-danger-soft text-danger-ink'
      : status === 'reconciled'
        ? 'border-line bg-success-soft text-success-ink'
        : 'border-line bg-surface-sunken text-ink-2';
  const Icon = status === 'discrepancy' ? CircleAlert : status === 'reconciled' ? CircleCheck : CircleDashed;
  return (
    <div role={status === 'discrepancy' ? 'alert' : undefined} className={`flex gap-2.5 rounded-lg border px-3 py-2.5 text-sm ${tone}`}>
      <Icon size={18} aria-hidden="true" className="mt-0.5 shrink-0" />
      <div className="min-w-0 space-y-1">
        <p className="font-medium">{RECONCILIATION_STATUS_LABELS[status]}</p>
        {status === 'incomplete' ? (
          <p>
            {formatCount(missingSectionCount, 'מקטע מאושר אחד נספר', 'מקטעים מאושרים נספרים')} לפי הסכומים השמורים, והקבצים
            שלהם אינם פתוחים. ההתאמה תיבדק במלואה אחרי פתיחתם.
          </p>
        ) : null}
        {status === 'discrepancy' ? (
          <>
            <p>הסכומים המאושרים לא שונו. ייצוא של תצפיות מאושרות חסום עד שהסיבה תימצא.</p>
            <ul className="list-disc space-y-0.5 ps-5">
              {findings.slice(0, 10).map((row, index) => (
                <li key={`${row.level}-${String(index)}`}>
                  <LtrText mono>{row.recordingKey ?? row.participantCode}</LtrText>
                  {row.printedLanguage === null ? '' : `, ${PRINTED_LANGUAGE_LABELS[row.printedLanguage]}`}:{' '}
                  {row.causes.map((cause) => RECONCILIATION_CAUSE_LABELS[cause]).join(', ')}
                </li>
              ))}
            </ul>
            {findings.length > 10 ? <p>ועוד {formatNumber(findings.length - 10)} ממצאים.</p> : null}
          </>
        ) : null}
      </div>
    </div>
  );
}
