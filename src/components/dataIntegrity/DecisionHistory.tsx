import { useMemo, useState } from 'react';
import type { StudyDataset } from '../../models';
import { listChildren } from '../../services/participants';
import { formatCount, formatDateTime, formatNumber } from '../../utils/format';
import { DECISION_SUBJECT_LABELS, INTEGRITY_REASON_LABELS, INTEGRITY_RESOLUTION_LABELS } from '../../utils/integrityLabels';
import { Button } from '../ui/Button';
import { Card } from '../ui/Card';
import { LtrText } from '../ui/LtrText';

const PAGE_SIZE = 20;

/** כל ההחלטות, מהחדשה לישנה, כולל אלה שהוחלפו או בוטלו. רשומה אינה נמחקת ואינה משתנה. */
export function DecisionHistory({ dataset }: { dataset: StudyDataset }) {
  const [limit, setLimit] = useState(PAGE_SIZE);
  const entries = useMemo(
    () => [...(dataset.integrityDecisions ?? [])].sort((a, b) => b.decidedAt.localeCompare(a.decidedAt) || b.revision - a.revision),
    [dataset.integrityDecisions],
  );
  const codes = useMemo(() => {
    const children = new Map(listChildren(dataset.participants).map((child) => [child.id, child.code]));
    const sessions = new Map(dataset.sessions.map((session) => [session.id, children.get(session.childId) ?? null]));
    return new Map(dataset.conditions.map((condition) => [condition.id, sessions.get(condition.sessionId) ?? null]));
  }, [dataset.participants, dataset.sessions, dataset.conditions]);
  return (
    <Card title="היסטוריית ההחלטות" headingId="integrity-history-heading" description="מי החליט/ה, מתי ומדוע. החלטה חדשה אינה מוחקת את הקודמת.">
      {dataset.integrityDecisions === null ? (
        <p className="text-sm text-ink-2">רישום ההחלטות טרם הוקם במסד הנתונים (מיגרציה 0021).</p>
      ) : entries.length === 0 ? (
        <p className="text-sm text-ink-2">לא נרשמו החלטות.</p>
      ) : (
        <div className="space-y-3">
          <p className="text-sm text-ink-2">{formatCount(entries.length, 'החלטה אחת', 'החלטות')}</p>
          <ol aria-label="החלטות" className="divide-y divide-line border-y border-line">
            {entries.slice(0, limit).map((entry) => {
              const code = entry.conditionId === null ? null : (codes.get(entry.conditionId) ?? null);
              return (
                <li key={entry.id} className="space-y-0.5 py-2.5 text-sm">
                  <p className="text-ink">
                    {DECISION_SUBJECT_LABELS[entry.findingType]}
                    {code === null ? null : (
                      <>
                        {' · '}
                        <LtrText mono>{code}</LtrText>
                      </>
                    )}
                  </p>
                  <p className="text-ink-2">
                    {INTEGRITY_RESOLUTION_LABELS[entry.resolution]}
                    {entry.reason === null ? '' : `: ${INTEGRITY_REASON_LABELS[entry.reason]}`} · <LtrText mono>{entry.decidedBy}</LtrText> ·{' '}
                    {formatDateTime(entry.decidedAt)} · גרסה {formatNumber(entry.revision)}
                  </p>
                </li>
              );
            })}
          </ol>
          {entries.length > limit ? (
            <Button
              size="sm"
              onClick={() => {
                setLimit(limit + PAGE_SIZE);
              }}
            >
              הצגת החלטות נוספות
            </Button>
          ) : null}
        </div>
      )}
    </Card>
  );
}
