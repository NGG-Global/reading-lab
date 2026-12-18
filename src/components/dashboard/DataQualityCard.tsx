import { CircleCheck, TriangleAlert } from 'lucide-react';
import type { DataQualityReport } from '../../services/dataQuality';
import { formatNumber } from '../../utils/format';
import { DATA_ISSUE_LABELS, PROTOCOL_DEVIATION_LABELS } from '../../utils/labels';
import { Card } from '../ui/Card';

interface FindingGroupProps {
  title: string;
  emptyText: string;
  rows: readonly { key: string; label: string; count: number }[];
}

function FindingGroup({ title, emptyText, rows }: FindingGroupProps) {
  return (
    <div className="min-w-0">
      <h3 className="text-sm font-semibold text-ink">{title}</h3>
      {rows.length === 0 ? (
        <p className="mt-2 flex items-start gap-1.5 text-sm text-ink-2">
          <CircleCheck size={16} className="mt-0.5 shrink-0 text-accent" aria-hidden="true" />
          {emptyText}
        </p>
      ) : (
        <ul className="mt-2 divide-y divide-line text-sm">
          {rows.map((row) => (
            <li key={row.key} className="flex items-start justify-between gap-3 py-1.5">
              <span className="flex items-start gap-1.5 text-ink-2">
                <TriangleAlert
                  size={16}
                  className="mt-0.5 shrink-0 text-warning"
                  aria-hidden="true"
                />
                {row.label}
              </span>
              <span className="font-semibold text-ink tabular-nums">
                {formatNumber(row.count)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

interface DataQualityCardProps {
  report: DataQualityReport;
  className?: string;
}

/**
 * ממצאי בקרת הנתונים: חריגות מפרוטוקול הניסוי, הקלטות חסרות ובעיות בתקינות הרשומות.
 * הממצאים מדווחים בלבד – הנתונים שנצפו אינם משתנים ואינם נדחים.
 */
export function DataQualityCard({ report, className }: DataQualityCardProps) {
  const missingRows =
    report.conditionsMissingRecordings > 0
      ? [
          {
            key: 'conditions-missing-recordings',
            label: 'תנאים שהוצגו ואין להם קובץ הקלטה זמין',
            count: report.conditionsMissingRecordings,
          },
        ]
      : [];

  return (
    <Card
      headingId="data-quality-heading"
      title="בקרת נתונים"
      description="הממצאים מוצגים לבדיקה בלבד. הנתונים נשמרים כפי שתועדו."
      {...(className ? { className } : {})}
    >
      <div className="grid gap-x-8 gap-y-5 md:grid-cols-3">
        <FindingGroup
          title="חריגות מפרוטוקול הניסוי"
          emptyText="לא זוהו חריגות."
          rows={report.deviations.map(({ code, count }) => ({
            key: code,
            label: PROTOCOL_DEVIATION_LABELS[code],
            count,
          }))}
        />
        <FindingGroup title="הקלטות חסרות" emptyText="לכל תנאי שהוצג יש הקלטה." rows={missingRows} />
        <FindingGroup
          title="תקינות הרשומות"
          emptyText="לא נמצאו בעיות."
          rows={report.issues.map(({ code, count }) => ({
            key: code,
            label: DATA_ISSUE_LABELS[code],
            count,
          }))}
        />
      </div>
    </Card>
  );
}
