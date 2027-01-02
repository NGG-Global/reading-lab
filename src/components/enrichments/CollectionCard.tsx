import { CloudDownload, Pause, Play, RefreshCw, RotateCcw, X } from 'lucide-react';
import { useEffect, useId, useMemo, useState } from 'react';
import { useEnrichmentCollection, type CollectionActionResult } from '../../hooks/enrichmentCollectionContext';
import { useResearchFiles } from '../../hooks/useResearchFiles';
import type { EnrichmentBatch, ResearchFileFailure, ResearchFileSnapshot } from '../../models';
import type { EnrichmentInventoryRow } from '../../services/enrichmentInventory';
import { latestItems, readyToCollect, summarizeBatch, type BatchSummary, type EnrichmentWorkspaceRow } from '../../services/enrichmentWorkspace';
import { formatCount, formatDateTime, formatFileSize, formatNumber, MISSING_VALUE } from '../../utils/format';
import { COLLECTION_PHASE_LABELS } from '../../utils/enrichmentLabels';
import { RESEARCH_FILE_FAILURE_LABELS } from '../../utils/labels';
import { acquisitionProblemText, checkFailureText } from '../files/acquisitionText';
import { Button } from '../ui/Button';
import { Card } from '../ui/Card';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { Field } from '../ui/Field';
import { Meter } from '../ui/Meter';
import { SelectInput } from '../ui/SelectInput';
import { enrichmentTitle } from './enrichmentTitle';

interface CollectionCardProps {
  rows: readonly EnrichmentWorkspaceRow[];
  snapshot: ResearchFileSnapshot;
  inventory: readonly EnrichmentInventoryRow[];
  /** כפולות שתועד שהוצגו ואין להן העשרה, בכל המחקר. */
  missingCount: number;
}

const CREATE_FAILURES: Partial<Record<ResearchFileFailure, string>> = {
  duplicate: 'אחת ההעשרות כבר נמצאת באיסוף פתוח, אולי של חבר/ה אחר/ת. הרשימה עודכנה, ואפשר לנסות שוב.',
};

export function collectionFailureText(reason: ResearchFileFailure): string {
  return CREATE_FAILURES[reason] ?? RESEARCH_FILE_FAILURE_LABELS[reason];
}

function HoldNote({ until }: { until: number }) {
  const [seconds, setSeconds] = useState<number | null>(null);
  useEffect(() => {
    const tick = () => {
      setSeconds(Math.max(Math.ceil((until - Date.now()) / 1000), 0));
    };
    const first = setTimeout(tick, 0);
    const timer = setInterval(tick, 1000);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
    };
  }, [until]);
  return seconds === null || seconds === 0 ? null : (
    <p className="text-warning-ink">{`ההורדות ממתינות ${formatCount(seconds, 'שנייה אחת', 'שניות')} לפני הניסיון הבא.`}</p>
  );
}

function SummaryList({ summary, missingCount }: { summary: BatchSummary; missingCount: number }) {
  const facts: [string, number | null][] = [
    ['נמצאו בפרויקט', summary.discovered],
    ['יובאו', summary.imported],
    ['כבר היו שמורות', summary.alreadyImported],
    ['גרסאות שהשתנו', summary.revisions],
    ['נכשלו', summary.failed],
    ['ממתינות להחלטה', summary.needsReview],
    ['הקלטות שעובדו', summary.recordings],
    ['נבדקים', summary.participants],
    ['כפולות', summary.spreads],
    ['שיוכים פתוחים', summary.unresolved],
    ['העשרות שעדיין חסרות במחקר', missingCount],
  ];
  return (
    <dl className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-3 lg:grid-cols-6" aria-label="סיכום האצווה">
      {facts.map(([label, value]) => (
        <div key={label}>
          <dt className="text-xs text-ink-2">{label}</dt>
          <dd className="text-lg font-semibold text-ink tabular-nums">{value === null ? MISSING_VALUE : formatNumber(value)}</dd>
        </div>
      ))}
    </dl>
  );
}

function batchLabel(batch: EnrichmentBatch): string {
  return `${formatDateTime(batch.startedAt)}${batch.startedBy === null ? '' : ` · ${batch.startedBy}`}${batch.cancelledAt === null ? '' : ' · בוטלה'}`;
}

/** הפעולות, האצווה הנוכחית והסיכום שלה. */
export function CollectionCard({ rows, snapshot, inventory, missingCount }: CollectionCardProps) {
  const collection = useEnrichmentCollection();
  const { canStore } = useResearchFiles();
  const meterId = useId();
  const { runningBatchId, progress, holdUntil, end } = collection;
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [failure, setFailure] = useState<ResearchFileFailure | null>(null);
  const [isConfirmingCancel, setIsConfirmingCancel] = useState(false);
  const [now, setNow] = useState<number | null>(null);
  const records = snapshot.collection;
  const batches = useMemo(() => [...(records?.batches ?? [])].sort((a, b) => b.startedAt.localeCompare(a.startedAt)), [records]);
  const openBatch = batches.find((batch) => batch.cancelledAt === null && records?.items.some((item) => item.batchId === batch.id && (item.status === 'queued' || item.status === 'running')));
  const batch = batches.find((entry) => entry.id === (runningBatchId ?? selectedId)) ?? openBatch ?? batches[0] ?? null;
  const ready = useMemo(() => readyToCollect(rows), [rows]);

  useEffect(() => {
    // נדרש רק כדי לדעת אם תפיסה של חבר/ה אחר/ת עדיין בתוקף.
    const first = setTimeout(() => { setNow(Date.now()); }, 0);
    return () => { clearTimeout(first); };
  }, [snapshot]);

  const run = (action: Promise<CollectionActionResult>) => {
    setFailure(null);
    void action.then((result) => {
      if (!result.ok) setFailure(result.reason);
    });
  };

  if (records === null) {
    return (
      <Card title="איסוף מרוכז" headingId="enrichments-collection-heading">
        <p className="text-sm text-ink-2">
          האיסוף המרוכז יופעל אחרי הרצת מיגרציה 0022. עד אז אפשר לייבא העשרות ידנית, בכרטיס "ייבוא העשרות" בהמשך העמוד.
        </p>
      </Card>
    );
  }

  const items = batch === null ? [] : records.items.filter((item) => item.batchId === batch.id);
  const latest = latestItems(snapshot);
  const summary = batch === null ? null : summarizeBatch(batch, snapshot, inventory);
  const isRunning = runningBatchId !== null;
  const failed = batch?.cancelledAt !== null ? [] : items.filter((item) => item.status === 'failed' && latest.get(item.pupilEnrichmentId)?.id === item.id);
  const isBusyElsewhere =
    !isRunning && now !== null && items.some((item) => item.status === 'running' && !item.isClaimedByMe && item.claimedUntil !== null && Date.parse(item.claimedUntil) > now);
  const canWork = collection.isOffered && canStore('enrichments');
  const titles = new Map(rows.map((row) => [row.pupilEnrichmentId, enrichmentTitle(row)]));
  const finished = summary === null ? 0 : summary.total - summary.open;

  return (
    <Card
      title="איסוף מרוכז"
      headingId="enrichments-collection-heading"
      description="האיסוף מתבצע בדפדפן הזה, ולכן יש להשאיר את הלשונית פתוחה ומחוברת. כל העשרה נשמרת בנפרד: סגירה או רענון אינם מאבדים מה שהסתיים, ואפשר להמשיך אחר כך גם ממחשב אחר."
    >
      <div className="space-y-4">
        {collection.isOffered ? (
          <div className="flex flex-wrap gap-2">
            <Button
              icon={<RefreshCw size={16} aria-hidden="true" />}
              disabled={collection.isListing}
              onClick={() => void collection.refreshList()}
            >
              {collection.isListing ? 'טוען את הרשימה…' : 'רענון רשימת העשרות'}
            </Button>
            <Button
              variant="primary"
              icon={<CloudDownload size={16} aria-hidden="true" />}
              disabled={!canWork || isRunning || ready.ids.length === 0}
              onClick={() => {
                setSelectedId(null);
                run(collection.collect(ready.ids));
              }}
            >
              {`איסוף כל ההעשרות המוכנות (${collection.list === null ? MISSING_VALUE : formatNumber(ready.ids.length)})`}
            </Button>
          </div>
        ) : (
          <p className="text-sm text-ink-2">איסוף מ-Pupil Cloud זמין לחוקרים ולמנהלי המחקר, במחקר פתוח.</p>
        )}
        {collection.isOffered && !canStore('enrichments') ? (
          <p className="text-sm text-warning-ink">שמירת ייצוא העשרות כבויה במחקר, ולכן האיסוף חסום. מנהל/ת המחקר מפעיל/ה אותה ב-SQL Editor.</p>
        ) : null}
        {collection.listFailure === null ? null : (
          <p role="alert" className="text-sm text-danger-ink">
            {checkFailureText(collection.listFailure)}
          </p>
        )}
        {failure === null ? null : (
          <p role="alert" className="text-sm text-danger-ink">
            {collectionFailureText(failure)}
          </p>
        )}
        {collection.list === null ? (
          collection.isOffered ? <p className="text-sm text-ink-2">הרשימה מ-Pupil Cloud טרם נטענה בביקור זה. מה שכבר נאסף מוצג בהמשך.</p> : null
        ) : (
          <p className="text-sm text-ink-2">
            {`נמצאו ${formatCount(collection.list.total, 'העשרה אחת', 'העשרות')} בפרויקט, נכון ל-${formatDateTime(collection.list.checkedAt)}.`}
            {collection.list.total > collection.list.enrichments.length ? ` התקבלו ${formatNumber(collection.list.enrichments.length)} הראשונות.` : ''}
            {ready.unknownStatus > 0
              ? ` ל-${formatNumber(ready.unknownStatus)} מהן דווח מצב עיבוד שאינו מוכר. הן ייכללו באיסוף, וייצוא שאינו מוכן ייכשל בלי להישמר.`
              : ''}
          </p>
        )}

        {batch === null || summary === null ? null : (
          <section aria-label="אצוות איסוף" className="space-y-4 border-t border-line pt-4">
            <div className="flex flex-wrap items-end gap-3">
              <Field label="אצווה" className="w-72 max-w-full">
                {(control) => (
                  <SelectInput
                    {...control}
                    value={batch.id}
                    disabled={isRunning}
                    options={batches.map((entry) => ({ value: entry.id, label: batchLabel(entry) }))}
                    onChange={setSelectedId}
                  />
                )}
              </Field>
              {isRunning ? (
                <Button icon={<Pause size={16} aria-hidden="true" />} onClick={collection.pause}>
                  השהיה
                </Button>
              ) : summary.open > 0 && batch.cancelledAt === null ? (
                <Button
                  variant="primary"
                  icon={<Play size={16} aria-hidden="true" />}
                  disabled={!canWork || isBusyElsewhere}
                  onClick={() => {
                    setFailure(null);
                    collection.resume(batch.id);
                  }}
                >
                  המשך תהליך
                </Button>
              ) : null}
              {failed.length > 0 ? (
                <Button
                  icon={<RotateCcw size={16} aria-hidden="true" />}
                  disabled={!canWork || isRunning}
                  onClick={() => {
                    run(collection.requeue(failed));
                  }}
                >
                  {`ניסיון חוזר לפריטים שנכשלו (${formatNumber(failed.length)})`}
                </Button>
              ) : null}
              {summary.open > 0 && batch.cancelledAt === null ? (
                <Button
                  variant="danger"
                  icon={<X size={16} aria-hidden="true" />}
                  disabled={!collection.isOffered || collection.isCancelling}
                  onClick={() => {
                    setIsConfirmingCancel(true);
                  }}
                >
                  ביטול תהליך
                </Button>
              ) : null}
            </div>
            <div className="space-y-1.5">
              <p id={meterId} className="text-sm text-ink">
                {`הסתיימו ${formatNumber(finished)} מתוך ${formatNumber(summary.total)}`}
                {summary.cancelled > 0 ? `, מהן ${formatNumber(summary.cancelled)} בוטלו` : ''}
              </p>
              <Meter percent={summary.total === 0 ? 0 : (finished / summary.total) * 100} label="התקדמות האצווה" />
            </div>
            <div role="status" className="space-y-1 text-sm text-ink-2">
              {[...progress].map(([itemId, entry]) => {
                const item = items.find((candidate) => candidate.id === itemId);
                return (
                  <p key={itemId}>
                    {`${titles.get(item?.pupilEnrichmentId ?? null) ?? 'העשרה'}: ${COLLECTION_PHASE_LABELS[entry.phase]}`}
                    {entry.phase === 'downloading' && entry.received > 0
                      ? `, ${formatFileSize(entry.received)}${entry.total === null ? '' : ` מתוך ${formatFileSize(entry.total)}`}`
                      : ''}
                  </p>
                );
              })}
              {holdUntil === null ? null : <HoldNote until={holdUntil} />}
              {isRunning || isBusyElsewhere || end?.batchId !== batch.id ? null : end.status === 'paused' ? (
                <p className="text-danger-ink">{`התהליך נעצר: ${acquisitionProblemText(end.problem)} מה שהסתיים נשמר, והשאר ממתין בתור.`}</p>
              ) : end.status === 'stopped' ? (
                summary.open > 0 ? <p>התהליך הושהה. הפריטים שלא הסתיימו ממתינים בתור.</p> : null
              ) : end.status === 'busy_elsewhere' ? (
                <p>פריטים שנותרו נמצאים בעבודה אצל חבר/ת צוות אחר/ת.</p>
              ) : (
                <p>העיבוד של האצווה הסתיים.</p>
              )}
              {isBusyElsewhere ? <p>חבר/ת צוות אחר/ת מעבד/ת את האצווה כעת. אפשר להמשיך אותה כעשר דקות אחרי שהעבודה שם נפסקה.</p> : null}
            </div>
            <SummaryList summary={summary} missingCount={missingCount} />
          </section>
        )}
      </div>
      {isConfirmingCancel && batch !== null ? (
        <ConfirmDialog
          title="ביטול תהליך האיסוף"
          confirmLabel="ביטול התהליך"
          cancelLabel="חזרה"
          onCancel={() => {
            setIsConfirmingCancel(false);
          }}
          onConfirm={() => {
            setIsConfirmingCancel(false);
            run(collection.cancel(batch.id));
          }}
        >
          {`${formatCount(summary?.open ?? 0, 'פריט אחד שטרם הסתיים ייסגר', 'פריטים שטרם הסתיימו ייסגרו')}. מה שכבר יובא נשאר שמור, ודבר אינו משתנה ב-Pupil Cloud. אי אפשר לחדש אצווה שבוטלה, אבל אפשר לאסוף את ההעשרות באצווה חדשה.`}
        </ConfirmDialog>
      ) : null}
    </Card>
  );
}
