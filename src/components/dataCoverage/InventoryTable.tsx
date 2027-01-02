import { useMemo } from 'react';
import { useOpenFileCenter } from '../../hooks/useFileCenter';
import type { ResearchEnrichment, StudyDataset } from '../../models';
import { recordingKeyFor } from '../../services/analysisExports';
import type { EnrichmentApproval, EnrichmentInventoryRow } from '../../services/enrichmentInventory';
import {
  COVERAGE_FINDING_LABELS,
  coverageLanguageLabel,
  ENRICHMENT_APPROVAL_LABELS,
  ENRICHMENT_ORIGIN_LABELS,
  ENRICHMENT_VERIFICATION_LABELS,
  MATCH_BASIS_LABELS,
  storyLabel,
} from '../../utils/coverageLabels';
import { formatDateTime, formatNumber } from '../../utils/format';
import { formatSlotLabel } from '../../utils/labels';
import { exportName } from '../analysis/pupilGroupName';
import { Badge, type BadgeTone } from '../ui/Badge';
import { Button } from '../ui/Button';
import { LtrText } from '../ui/LtrText';
import { MissingValue } from '../ui/MissingValue';

const APPROVAL_TONES: Record<EnrichmentApproval, BadgeTone> = {
  approved: 'success',
  partial: 'info',
  pending: 'info',
  needs_review: 'danger',
  rejected: 'neutral',
  unknown: 'pending',
};
const HEAD = 'border-b border-line-strong bg-surface-sunken px-3 py-2.5 text-start text-xs font-medium whitespace-nowrap text-ink-2';
const CELL = 'border-b border-line px-3 py-2.5 align-top text-[0.8125rem]';

interface InventoryTableProps {
  dataset: StudyDataset;
  rows: readonly EnrichmentInventoryRow[];
  isBusy: boolean;
  onReview: (enrichment: ResearchEnrichment | null) => void;
}

/** שורה לכל ייצוא, בקבוצות של ספר ושפה. שם ההעשרה ב-Pupil Cloud אינו נשמר ולכן אינו מוצג. */
export function InventoryTable({ dataset, rows, isBusy, onReview }: InventoryTableProps) {
  const openFiles = useOpenFileCenter();
  const recordings = useMemo(() => new Map(dataset.recordings.map((recording) => [recording.id, recording])), [dataset.recordings]);
  const groups = useMemo(() => {
    const result = new Map<string, { title: string; rows: EnrichmentInventoryRow[] }>();
    for (const row of rows) {
      const { place } = row;
      const key = place === null ? '' : `${place.storyId ?? ''}|${place.language ?? ''}`;
      const title =
        place === null
          ? 'טרם שויכו לכפולה'
          : place.language === null
            ? 'הספר בכתב המומצא'
            : `${storyLabel(place.storyId, dataset.stories)} · ${coverageLanguageLabel(place.language)}`;
      const group = result.get(key) ?? { title, rows: [] };
      group.rows.push(row);
      result.set(key, group);
    }
    return [...result].sort(([a], [b]) => Number(a === '') - Number(b === '') || (a < b ? -1 : 1));
  }, [rows, dataset.stories]);
  return (
    <div className="scroll-thin relative max-h-[60vh] overflow-auto rounded-lg border border-line" tabIndex={0} role="region" aria-label="טבלת ההעשרות">
      <table className="w-full border-separate border-spacing-0">
        <thead className="sticky top-0 z-10">
          <tr>
            {['ייצוא', 'כפולה', 'התאמת התמונה', 'הקלטות', 'נבדקים', 'אימות', 'אישור', 'נשמר', 'ממצאים', 'פעולות'].map((label) => (
              <th key={label} scope="col" className={HEAD}>
                {label}
              </th>
            ))}
          </tr>
        </thead>
        {groups.map(([key, group]) => (
          <tbody key={key}>
            <tr>
              <th scope="rowgroup" colSpan={10} className="border-b border-line bg-surface-sunken px-3 py-2 text-start text-sm font-semibold text-ink">
                {group.title} <span className="text-xs font-normal text-ink-2">({formatNumber(group.rows.length)})</span>
              </th>
            </tr>
            {group.rows.map((row) => {
              const name = exportName(row.groupSha256);
              return (
                <tr key={row.groupSha256} className="bg-surface">
                  <th scope="row" className={`${CELL} min-w-44 text-start font-medium text-ink`}>
                    {name}
                    <span className="block text-xs font-normal text-ink-2">
                      {ENRICHMENT_ORIGIN_LABELS[row.origin]}
                      {row.isOpen && row.origin === 'stored' ? ', פתוחה בביקור' : ''}
                      {row.versionNumber === null ? '' : ` · גרסה ${formatNumber(row.versionNumber)}`}
                      {row.isReplaced ? ' · הוחלפה בגרסה חדשה' : row.isArchived ? ' · בארכיון' : ''}
                    </span>
                    {row.missingFiles > 0 ? <span className="block text-xs font-normal text-danger-ink">{`${formatNumber(row.missingFiles)} קבצים אינם זמינים`}</span> : null}
                  </th>
                  <td className={`${CELL} whitespace-nowrap`}>
                    {row.place === null ? (
                      <MissingValue label="טרם שויכה" />
                    ) : (
                      <>
                        {formatSlotLabel(row.place.slot)}
                        <LtrText className="block text-xs text-ink-2">{`${row.place.editionCode} r${String(row.place.revision)}`}</LtrText>
                      </>
                    )}
                  </td>
                  <td className={`${CELL} min-w-36 text-ink-2`}>{MATCH_BASIS_LABELS[row.match]}</td>
                  <td className={`${CELL} min-w-28`}>
                    {row.recordingIds.map((id) => {
                      const recording = recordings.get(id);
                      return (
                        <LtrText key={id} mono className="block">
                          {recording === undefined ? '–' : (recordingKeyFor(dataset, recording) ?? 'טרם סווגה')}
                        </LtrText>
                      );
                    })}
                  </td>
                  <td className={CELL}>
                    {row.participantCodes.length === 0 ? <MissingValue label="לא ידוע" /> : <LtrText mono>{row.participantCodes.join(', ')}</LtrText>}
                  </td>
                  <td className={`${CELL} min-w-28 text-ink-2`}>{ENRICHMENT_VERIFICATION_LABELS[row.verification]}</td>
                  <td className={`${CELL} min-w-32`}>
                    <Badge tone={APPROVAL_TONES[row.approval]}>{ENRICHMENT_APPROVAL_LABELS[row.approval]}</Badge>
                    {row.sectionCount === 0 ? null : (
                      <span className="mt-1 block text-xs text-ink-2 tabular-nums">{`${formatNumber(row.countedSectionCount)} מתוך ${formatNumber(row.sectionCount)} מקטעים`}</span>
                    )}
                  </td>
                  <td className={`${CELL} whitespace-nowrap text-ink-2`}>
                    {row.storedAt === null ? <MissingValue label="לא נשמרה" /> : formatDateTime(row.storedAt)}
                  </td>
                  <td className={`${CELL} min-w-44 text-ink-2`}>
                    {row.findings.length === 0 ? '–' : row.findings.map((finding) => COVERAGE_FINDING_LABELS[finding]).join(' · ')}
                  </td>
                  <td className={CELL}>
                    <div className="flex gap-2">
                      {row.origin === 'run_only' ? null : (
                        <Button
                          size="sm"
                          disabled={isBusy}
                          aria-label={`סקירה של ${name}`}
                          onClick={() => {
                            onReview(row.isOpen ? null : row.enrichment);
                          }}
                        >
                          סקירה
                        </Button>
                      )}
                      {row.origin === 'stored' ? (
                        <Button
                          size="sm"
                          variant="ghost"
                          aria-label={`הקבצים של ${name}`}
                          onClick={() => {
                            openFiles({});
                          }}
                        >
                          קבצים
                        </Button>
                      ) : null}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        ))}
      </table>
    </div>
  );
}
