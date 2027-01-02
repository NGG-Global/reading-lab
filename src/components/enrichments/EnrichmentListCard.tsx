import { CloudDownload } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useEnrichmentCollection } from '../../hooks/enrichmentCollectionContext';
import { useOpenForMeasurement } from '../../hooks/useOpenForMeasurement';
import { useResearchFiles } from '../../hooks/useResearchFiles';
import type { ResearchFileFailure, StudyDataset } from '../../models';
import {
  bookKeyOf,
  EMPTY_WORKSPACE_QUERY,
  isCollectable,
  queryWorkspace,
  type EnrichmentWorkspaceRow,
  type WorkspaceGrouping,
  type WorkspaceState,
} from '../../services/enrichmentWorkspace';
import { coverageLanguageLabel, ENRICHMENT_APPROVAL_LABELS, ENRICHMENT_VERIFICATION_LABELS, MATCH_BASIS_LABELS, storyLabel } from '../../utils/coverageLabels';
import { COLLECTION_PHASE_LABELS, itemReasonText, READINESS_LABELS, WORKSPACE_STATE_LABELS } from '../../utils/enrichmentLabels';
import { formatDateTime, formatNumber } from '../../utils/format';
import { formatSlotLabel } from '../../utils/labels';
import { OpenedExports } from '../files/OpenedExports';
import { Badge, type BadgeTone } from '../ui/Badge';
import { Button } from '../ui/Button';
import { Card } from '../ui/Card';
import { EmptyState } from '../ui/EmptyState';
import { Field, INPUT_CLASS } from '../ui/Field';
import { LtrText } from '../ui/LtrText';
import { MissingValue } from '../ui/MissingValue';
import { SelectInput } from '../ui/SelectInput';
import { SortableHeader } from '../ui/SortableHeader';
import { collectionFailureText } from './CollectionCard';
import { enrichmentTitle } from './enrichmentTitle';

const STATE_TONES: Record<WorkspaceState, BadgeTone> = {
  not_collected: 'pending',
  downloaded_before: 'pending',
  queued: 'info',
  running: 'info',
  imported: 'success',
  needs_review: 'warning',
  failed: 'danger',
  kept_existing: 'neutral',
};
const STATES = Object.keys(WORKSPACE_STATE_LABELS) as WorkspaceState[];
const HEAD = 'px-3 py-2.5 text-start font-medium whitespace-nowrap';
const CELL = 'border-t border-line px-3 py-2.5 align-top text-[0.8125rem]';
const UNAVAILABLE = 'לא זמין';

interface EnrichmentListCardProps {
  dataset: StudyDataset;
  rows: readonly EnrichmentWorkspaceRow[];
  isCollectionReady: boolean;
}

/** רשימה אחת של מה שיש ב-Pupil Cloud ומה ששמור, עם חיפוש, סינון, מיון, קיבוץ ובחירה מרובה. */
export function EnrichmentListCard({ dataset, rows, isCollectionReady }: EnrichmentListCardProps) {
  const collection = useEnrichmentCollection();
  const { canStore } = useResearchFiles();
  const { openForMeasurement, busy, opened } = useOpenForMeasurement();
  const [query, setQuery] = useState(EMPTY_WORKSPACE_QUERY);
  const [grouping, setGrouping] = useState<WorkspaceGrouping>('book');
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [failure, setFailure] = useState<ResearchFileFailure | null>(null);

  const bookTitle = (row: EnrichmentWorkspaceRow) =>
    row.book === null
      ? 'הספר טרם נקבע'
      : row.book.language === null
        ? 'הספר בכתב המומצא'
        : `${storyLabel(row.book.storyId, dataset.stories)} · ${coverageLanguageLabel(row.book.language)}`;
  const books = new Map(rows.map((row) => [bookKeyOf(row), bookTitle(row)]));
  const shown = useMemo(() => queryWorkspace(rows, query), [rows, query]);
  const groups = new Map<string, { title: string | null; rows: EnrichmentWorkspaceRow[] }>();
  for (const row of shown) {
    const key = grouping === 'none' ? '' : grouping === 'book' ? bookKeyOf(row) : row.state;
    const title = grouping === 'none' ? null : grouping === 'book' ? bookTitle(row) : WORKSPACE_STATE_LABELS[row.state];
    const group = groups.get(key) ?? { title, rows: [] };
    group.rows.push(row);
    groups.set(key, group);
  }
  const canCollect = collection.isOffered && canStore('enrichments') && isCollectionReady;
  const selectable = shown.filter(isCollectable);
  // רק מה שעדיין אפשר לאסוף נספר, גם אם סומן לפני שהמצב השתנה.
  const chosen = rows.filter((row) => selected.has(row.key) && isCollectable(row));
  const isAllSelected = selectable.length > 0 && selectable.every((row) => selected.has(row.key));
  const sortProps = { sort: query.sort, onSortChange: (sort: typeof query.sort) => { setQuery({ ...query, sort }); } };
  const columns = canCollect ? 13 : 12;

  const renderRow = (row: EnrichmentWorkspaceRow) => {
    const title = enrichmentTitle(row);
    const { cloud, inventory, item, stored } = row;
    const progress = item === null ? undefined : collection.progress.get(item.id);
    return (
      <tr key={row.key} className="bg-surface">
        {canCollect ? (
          <td className={CELL}>
            <input
              type="checkbox"
              className="size-5 accent-[var(--color-teal-700)]"
              aria-label={`בחירת ${title}`}
              checked={selected.has(row.key) && isCollectable(row)}
              disabled={!isCollectable(row)}
              onChange={(event) => {
                const next = new Set(selected);
                if (event.target.checked) next.add(row.key);
                else next.delete(row.key);
                setSelected(next);
              }}
            />
          </td>
        ) : null}
        <th scope="row" className={`${CELL} min-w-44 text-start font-medium text-ink`}>
          <bdi>{title}</bdi>
          {row.pupilEnrichmentId === null ? (
            <span className="block text-xs font-normal text-ink-2">המקור ב-Pupil Cloud אינו ידוע</span>
          ) : (
            <LtrText mono className="block text-xs font-normal break-all text-ink-2">
              {row.pupilEnrichmentId}
            </LtrText>
          )}
        </th>
        <td className={`${CELL} min-w-28 text-ink-2`}>
          {READINESS_LABELS[row.readiness]}
          {row.readiness === 'unknown' ? <LtrText className="block text-xs">{cloud?.reportedStatus ?? UNAVAILABLE}</LtrText> : null}
        </td>
        <td className={`${CELL} whitespace-nowrap text-ink-2`}>{cloud?.reportedCreatedAt == null ? UNAVAILABLE : formatDateTime(cloud.reportedCreatedAt)}</td>
        <td className={`${CELL} whitespace-nowrap text-ink-2`}>
          {cloud?.reportedUpdatedAt == null ? UNAVAILABLE : formatDateTime(cloud.reportedUpdatedAt)}
          {row.hasCloudUpdate ? <span className="block text-xs text-warning-ink">עודכנה אחרי האיסוף</span> : null}
        </td>
        <td className={`${CELL} min-w-40`}>
          {inventory?.place == null ? (
            row.suggestion === null ? (
              <MissingValue label="טרם נקבעה כפולה" />
            ) : (
              <span className="text-ink-2">
                {`${storyLabel(row.suggestion.storyId, dataset.stories)}, ${coverageLanguageLabel(row.suggestion.language)}, כפולה ${formatNumber(row.suggestion.ordinal)}`}
                <span className="block text-xs">לפי השם בלבד</span>
              </span>
            )
          ) : (
            <>
              {bookTitle(row)}
              <span className="block text-xs text-ink-2">{formatSlotLabel(inventory.place.slot)}</span>
            </>
          )}
        </td>
        <td className={`${CELL} min-w-32 text-ink-2`}>{inventory === null ? <MissingValue label="טרם נבדקה" /> : MATCH_BASIS_LABELS[inventory.match]}</td>
        <td className={`${CELL} tabular-nums`}>
          {inventory !== null ? formatNumber(inventory.recordingIds.length) : item?.recordingCount != null ? formatNumber(item.recordingCount) : <MissingValue label="ידוע רק אחרי האיסוף" />}
        </td>
        <td className={`${CELL} tabular-nums`}>{inventory === null ? <MissingValue label="ידוע רק אחרי האיסוף" /> : formatNumber(inventory.participantCodes.length)}</td>
        <td className={`${CELL} min-w-44`}>
          <Badge tone={STATE_TONES[row.state]} dot>
            {progress === undefined ? WORKSPACE_STATE_LABELS[row.state] : COLLECTION_PHASE_LABELS[progress.phase]}
          </Badge>
          {item !== null && ['failed', 'needs_review', 'queued'].includes(item.status) && item.reasonCode !== null ? (
            <span className="mt-1 block max-w-72 text-xs leading-relaxed text-ink-2">{itemReasonText(item.reasonCode)}</span>
          ) : null}
          {row.isBatchCancelled && ['failed', 'needs_review'].includes(row.state) ? (
            <span className="mt-1 block text-xs text-ink-2">האצווה בוטלה. אפשר לסמן ולאסוף שוב.</span>
          ) : null}
        </td>
        <td className={`${CELL} min-w-32 text-ink-2`}>
          {inventory === null ? (
            <MissingValue label="טרם נבדקה" />
          ) : (
            <>
              {ENRICHMENT_APPROVAL_LABELS[inventory.approval]}
              <span className="block text-xs">{ENRICHMENT_VERIFICATION_LABELS[inventory.verification]}</span>
            </>
          )}
        </td>
        <td className={`${CELL} whitespace-nowrap text-ink-2`}>
          {row.lastSyncedAt === null ? <MissingValue label="לא נאספה" /> : formatDateTime(row.lastSyncedAt)}
          {stored === null ? null : <span className="block text-xs">{`גרסה ${formatNumber(stored.versionNumber)}`}</span>}
        </td>
        <td className={CELL}>
          {stored === null ? null : (
            <Button size="sm" disabled={busy} aria-label={`פתיחת ${title} בעמוד הניתוח`} onClick={() => void openForMeasurement(stored, null)}>
              פתיחה לבדיקה
            </Button>
          )}
        </td>
      </tr>
    );
  };

  return (
    <Card
      title="ההעשרות"
      headingId="enrichments-list-heading"
      description="שדה ש-Pupil Cloud לא החזיר מסומן &quot;לא זמין&quot;. ההקלטות, הנבדקים והכפולה נקבעים רק מתוך הייצוא עצמו, ולא לפי השם."
    >
      <div className="space-y-4">
        <div className="flex flex-wrap items-end gap-3">
          <Field label="חיפוש" className="w-64 max-w-full">
            {(control) => (
              <input
                {...control}
                type="search"
                autoComplete="off"
                placeholder="שם, מזהה או קוד נבדק"
                className={INPUT_CLASS}
                value={query.search}
                onChange={(event) => {
                  setQuery({ ...query, search: event.target.value });
                }}
              />
            )}
          </Field>
          <Field label="ספר" className="w-60 max-w-full">
            {(control) => (
              <SelectInput
                {...control}
                value={query.book}
                options={[{ value: '', label: 'כל הספרים' }, ...[...books].map(([value, label]) => ({ value, label }))]}
                onChange={(book) => {
                  setQuery({ ...query, book });
                }}
              />
            )}
          </Field>
          <Field label="מצב" className="w-52 max-w-full">
            {(control) => (
              <SelectInput
                {...control}
                value={query.state}
                options={[{ value: '' as const, label: 'כל המצבים' }, ...STATES.map((value) => ({ value, label: WORKSPACE_STATE_LABELS[value] }))]}
                onChange={(state) => {
                  setQuery({ ...query, state });
                }}
              />
            )}
          </Field>
          <Field label="קיבוץ" className="w-40">
            {(control) => (
              <SelectInput<WorkspaceGrouping>
                {...control}
                value={grouping}
                options={[
                  { value: 'book', label: 'לפי ספר' },
                  { value: 'state', label: 'לפי מצב' },
                  { value: 'none', label: 'ללא קיבוץ' },
                ]}
                onChange={setGrouping}
              />
            )}
          </Field>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {canCollect ? (
            <Button
              variant="primary"
              icon={<CloudDownload size={16} aria-hidden="true" />}
              disabled={chosen.length === 0 || collection.runningBatchId !== null}
              onClick={() => {
                setFailure(null);
                const ids = chosen.flatMap((row) => (row.pupilEnrichmentId === null ? [] : [row.pupilEnrichmentId]));
                void collection.collect(ids).then((result) => {
                  if (result.ok) setSelected(new Set());
                  else setFailure(result.reason);
                });
              }}
            >
              {`הורדת העשרות נבחרות (${formatNumber(chosen.length)})`}
            </Button>
          ) : null}
          <p role="status" className="text-sm text-ink-2">
            {`מוצגות ${formatNumber(shown.length)} מתוך ${formatNumber(rows.length)}`}
          </p>
        </div>
        {failure === null ? null : (
          <p role="alert" className="text-sm text-danger-ink">
            {collectionFailureText(failure)}
          </p>
        )}
        <OpenedExports opened={opened} busy={busy} />
        {rows.length === 0 ? (
          <EmptyState compact title="אין העשרות להצגה" description="רענון הרשימה יציג את ההעשרות של פרויקט המחקר. גם ייצוא שיובא ידנית יופיע כאן." />
        ) : shown.length === 0 ? (
          <p className="text-sm text-ink-2">אין העשרות שמתאימות לחיפוש ולסינון.</p>
        ) : (
          <div className="scroll-thin relative max-h-[70vh] overflow-auto rounded-lg border border-line" tabIndex={0} role="region" aria-label="טבלת ההעשרות">
            <table className="w-full border-separate border-spacing-0">
              <thead className="sticky top-0 z-10 bg-surface-sunken text-xs text-ink-2">
                <tr>
                  {canCollect ? (
                    <th scope="col" className={HEAD}>
                      <input
                        type="checkbox"
                        className="size-5 accent-[var(--color-teal-700)]"
                        aria-label="בחירת כל ההעשרות המוצגות"
                        checked={isAllSelected}
                        disabled={selectable.length === 0}
                        onChange={() => {
                          const next = new Set(selected);
                          for (const row of selectable) {
                            if (isAllSelected) next.delete(row.key);
                            else next.add(row.key);
                          }
                          setSelected(next);
                        }}
                      />
                    </th>
                  ) : null}
                  <SortableHeader label="העשרה" sortKey="name" {...sortProps} />
                  <th scope="col" className={HEAD}>עיבוד ב-Pupil Cloud</th>
                  <SortableHeader label="נוצרה" sortKey="created" {...sortProps} />
                  <SortableHeader label="עודכנה" sortKey="updated" {...sortProps} />
                  <th scope="col" className={HEAD}>ספר וכפולה</th>
                  <th scope="col" className={HEAD}>התאמת התמונה</th>
                  <SortableHeader label="הקלטות" sortKey="recordings" {...sortProps} />
                  <SortableHeader label="נבדקים" sortKey="participants" {...sortProps} />
                  <th scope="col" className={HEAD}>הורדה וייבוא</th>
                  <th scope="col" className={HEAD}>אישור ואימות</th>
                  <SortableHeader label="נאספה לאחרונה" sortKey="synced" {...sortProps} />
                  <th scope="col" className={HEAD}>פעולות</th>
                </tr>
              </thead>
              {[...groups].map(([key, group]) => (
                  <tbody key={key}>
                    {group.title === null ? null : (
                      <tr>
                        <th scope="rowgroup" colSpan={columns} className="border-t border-line bg-surface-sunken px-3 py-2 text-start text-sm font-semibold text-ink">
                          {group.title} <span className="text-xs font-normal text-ink-2">({formatNumber(group.rows.length)})</span>
                        </th>
                      </tr>
                    )}
                    {group.rows.map(renderRow)}
                  </tbody>
                ))}
            </table>
          </div>
        )}
      </div>
    </Card>
  );
}
