import { useState } from 'react';
import { useEnrichmentCollection, type CollectionActionResult } from '../../hooks/enrichmentCollectionContext';
import { useResearchFiles } from '../../hooks/useResearchFiles';
import type { EnrichmentBatchItem, EnrichmentRevisionDecision, ResearchFileFailure, ResearchFileSnapshot } from '../../models';
import type { EnrichmentWorkspaceRow } from '../../services/enrichmentWorkspace';
import { itemReasonText } from '../../utils/enrichmentLabels';
import { formatCount, formatDateTime, formatNumber } from '../../utils/format';
import { exportName } from '../analysis/pupilGroupName';
import { Button } from '../ui/Button';
import { Card } from '../ui/Card';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { collectionFailureText } from './CollectionCard';
import { enrichmentTitle } from './enrichmentTitle';

const REVISIONS = new Set(['changed_revision', 'possible_revision']);

/** פריטים שהאיסוף לא הכריע בהם: שום דבר מהם לא נשמר עד להחלטה. */
export function ReviewQueueCard({ rows, snapshot }: { rows: readonly EnrichmentWorkspaceRow[]; snapshot: ResearchFileSnapshot }) {
  const collection = useEnrichmentCollection();
  const { canStore } = useResearchFiles();
  const [failure, setFailure] = useState<ResearchFileFailure | null>(null);
  const [replacing, setReplacing] = useState<readonly EnrichmentBatchItem[] | null>(null);
  const queue = rows.flatMap((row) => (row.state === 'needs_review' && row.item !== null && !row.isBatchCancelled ? [{ row, item: row.item }] : []));
  if (queue.length === 0) return null;
  const isBusy = !collection.isOffered || !canStore('enrichments') || collection.runningBatchId !== null;
  const run = (action: Promise<CollectionActionResult>) => {
    setFailure(null);
    void action.then((result) => {
      if (!result.ok) setFailure(result.reason);
    });
  };
  const decide = (items: readonly EnrichmentBatchItem[], decision: EnrichmentRevisionDecision) => {
    run(collection.requeue(items, decision));
  };
  // החלטה מרוכזת חלה על פריטים של אצווה אחת, כי האיסוף ממשיך באצווה שלהם.
  const [first] = queue.filter(({ item }) => item.reasonCode === 'changed_revision');
  const changed = queue.flatMap(({ item }) => (item.reasonCode === 'changed_revision' && item.batchId === first?.item.batchId ? [item] : []));
  return (
    <Card
      title={`ממתינות להחלטה (${formatNumber(queue.length)})`}
      headingId="enrichments-review-heading"
      description="התוכן שהורד לא נשמר. אחרי החלטה ההעשרה מורדת שוב, וההחלטה חלה רק אם התוכן לא השתנה בינתיים."
    >
      <div className="space-y-3">
        {failure === null ? null : (
          <p role="alert" className="text-sm text-danger-ink">
            {collectionFailureText(failure)}
          </p>
        )}
        {changed.length > 1 ? (
          <Button
            size="sm"
            disabled={isBusy}
            onClick={() => {
              setReplacing(changed);
            }}
          >
            {`שמירת כל הגרסאות שהשתנו (${formatNumber(changed.length)})`}
          </Button>
        ) : null}
        <ul className="divide-y divide-line border-y border-line" aria-label="העשרות שממתינות להחלטה">
          {queue.map(({ row, item }) => {
            const title = enrichmentTitle(row);
            const candidate = snapshot.enrichments.find((entry) => entry.id === item.candidateEnrichmentId);
            return (
              <li key={item.id} className="flex flex-wrap items-start justify-between gap-3 py-3">
                <div className="min-w-0 flex-1 basis-72 text-sm">
                  <p className="font-medium text-ink">
                    <bdi>{title}</bdi>
                  </p>
                  <p className="leading-relaxed text-ink-2">{itemReasonText(item.reasonCode)}</p>
                  {candidate === undefined ? null : (
                    <p className="text-ink-2">{`הייצוא השמור: ${exportName(candidate.groupSha256)}, גרסה ${formatNumber(candidate.versionNumber)}, ${formatDateTime(candidate.storedAt)}.`}</p>
                  )}
                  {item.unmatchedCount !== null && item.unmatchedCount > 0 ? (
                    <p className="text-ink-2">{`${formatCount(item.unmatchedCount, 'הקלטה אחת אינה רשומה', 'הקלטות אינן רשומות')} במחקר.`}</p>
                  ) : null}
                </div>
                <div className="flex flex-wrap gap-2">
                  {REVISIONS.has(item.reasonCode ?? '') ? (
                    <>
                      <Button
                        size="sm"
                        variant="primary"
                        disabled={isBusy}
                        aria-label={`שמירה כגרסה חדשה: ${title}`}
                        onClick={() => {
                          setReplacing([item]);
                        }}
                      >
                        שמירה כגרסה חדשה
                      </Button>
                      <Button
                        size="sm"
                        disabled={isBusy}
                        aria-label={`שמירה כייצוא נפרד: ${title}`}
                        onClick={() => {
                          decide([item], 'separate');
                        }}
                      >
                        שמירה כייצוא נפרד
                      </Button>
                    </>
                  ) : (
                    <Button
                      size="sm"
                      disabled={isBusy}
                      aria-label={`בדיקה חוזרת: ${title}`}
                      onClick={() => {
                        run(collection.requeue([item]));
                      }}
                    >
                      בדיקה חוזרת
                    </Button>
                  )}
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={isBusy}
                    aria-label={`לא לייבא: ${title}`}
                    onClick={() => {
                      run(collection.dismiss(item));
                    }}
                  >
                    לא לייבא
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
      </div>
      {replacing === null ? null : (
        <ConfirmDialog
          title="שמירה כגרסה חדשה"
          confirmLabel="שמירה כגרסה חדשה"
          onCancel={() => {
            setReplacing(null);
          }}
          onConfirm={() => {
            const items = replacing;
            setReplacing(null);
            decide(items, 'replace');
          }}
        >
          הגרסה הקודמת נשארת שמורה, אבל אישורי המקטעים שניתנו עליה לא ייספרו עד לאישור מחדש על הגרסה החדשה. הרשומות והסכומים
          הקודמים אינם נמחקים.
        </ConfirmDialog>
      )}
    </Card>
  );
}
