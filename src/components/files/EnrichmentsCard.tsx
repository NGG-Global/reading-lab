import { useState } from 'react';
import { Link } from 'react-router';
import { useResearchFiles } from '../../hooks/useResearchFiles';
import { useCapabilities } from '../../hooks/useWorkspace';
import type { ResearchEnrichment, ResearchFileFailure, ResearchFileSnapshot, StudyDataset } from '../../models';
import { buildEnrichmentRows, type FileRow } from '../../services/fileCenter';
import { formatCount, formatDateTime, formatNumber } from '../../utils/format';
import { EnrichmentFollowUpPanel } from './EnrichmentFollowUpPanel';
import { storedExportName } from '../analysis/pupilGroupName';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';
import { Card } from '../ui/Card';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { LtrText } from '../ui/LtrText';
import { FileFailure } from './FileFailure';

/** ייצואי ההעשרה הרשומים, גרסאותיהם וההעברה לארכיון. */
export function EnrichmentsCard({
  dataset,
  snapshot,
  rows,
}: {
  dataset: StudyDataset;
  snapshot: ResearchFileSnapshot;
  rows: readonly FileRow[];
}) {
  const { archiveEnrichment } = useResearchFiles();
  const { canArchive } = useCapabilities();
  const [target, setTarget] = useState<ResearchEnrichment | null>(null);
  const [failure, setFailure] = useState<ResearchFileFailure | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const enrichments = buildEnrichmentRows(snapshot, rows);
  const isArchived = target !== null && target.archivedAt !== null;
  return (
    <Card
      title="ייצואי ההעשרה השמורים"
      headingId="files-enrichments-heading"
      description="ייצוא שמור הוא קבוצת הקבצים של תיקיית העשרה אחת, ונפתח כיחידה אחת לחישוב."
    >
      <div className="space-y-3">
        <FileFailure failure={failure} />
        {enrichments.length === 0 ? (
          <p className="text-sm text-ink-2">
            לא נשמרו ייצואים. בוחרים ייצוא ומסמנים את הקבצים לשמירה בעמוד{' '}
            <Link to="/analysis" className="font-medium text-accent-ink underline underline-offset-4">
              הכנה לניתוח
            </Link>
            .
          </p>
        ) : (
          <ul className="divide-y divide-line">
            {enrichments.map(({ enrichment, isReplaced, missingFiles, participantCodes }) => (
              <li key={enrichment.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm">
                <div className="min-w-0">
                  <p className="flex flex-wrap items-center gap-2 font-medium text-ink">
                    {storedExportName(enrichment.groupSha256)}
                    {enrichment.archivedAt !== null ? <Badge>בארכיון</Badge> : null}
                    {isReplaced ? <Badge tone="warning">הוחלף</Badge> : null}
                    {missingFiles > 0 ? (
                      <Badge tone="danger">{formatCount(missingFiles, 'קובץ אחד אינו זמין', 'קבצים אינם זמינים')}</Badge>
                    ) : null}
                  </p>
                  <p className="text-xs text-ink-2">
                    {formatDateTime(enrichment.storedAt)} · {formatCount(enrichment.fileSha256s.length, 'קובץ אחד', 'קבצים')} · גרסה{' '}
                    {formatNumber(enrichment.versionNumber)}
                    {participantCodes.length === 0 ? null : (
                      <>
                        {' · '}
                        <LtrText mono>{participantCodes.slice(0, 6).join(', ')}</LtrText>
                        {participantCodes.length > 6 ? ` ועוד ${formatNumber(participantCodes.length - 6)}` : ''}
                      </>
                    )}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                {enrichment.archivedAt === null ? (
                  <Button
                    size="sm"
                    aria-expanded={openId === enrichment.id}
                    aria-label={`לקראת מדידה: ${storedExportName(enrichment.groupSha256)}`}
                    onClick={() => {
                      setOpenId(openId === enrichment.id ? null : enrichment.id);
                    }}
                  >
                    לקראת מדידה
                  </Button>
                ) : null}
                {canArchive ? (
                  <Button
                    size="sm"
                    disabled={busy}
                    aria-label={`${enrichment.archivedAt === null ? 'העברה לארכיון' : 'החזרה מהארכיון'}: ${storedExportName(enrichment.groupSha256)}`}
                    onClick={() => {
                      setFailure(null);
                      setTarget(enrichment);
                    }}
                  >
                    {enrichment.archivedAt === null ? 'העברה לארכיון' : 'החזרה'}
                  </Button>
                ) : null}
                </div>
                {openId === enrichment.id ? (
                  <EnrichmentFollowUpPanel dataset={dataset} snapshot={snapshot} enrichment={enrichment} />
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </div>
      {target === null ? null : (
        <ConfirmDialog
          title={isArchived ? 'החזרת הייצוא מהארכיון' : 'העברת הייצוא לארכיון'}
          confirmLabel={isArchived ? 'החזרה' : 'העברה לארכיון'}
          onCancel={() => {
            setTarget(null);
          }}
          onConfirm={() => {
            setTarget(null);
            setBusy(true);
            void archiveEnrichment(target, !isArchived).then((outcome) => {
              setFailure(outcome.ok ? null : outcome.reason);
              setBusy(false);
            });
          }}
        >
          {isArchived
            ? 'הייצוא יחזור לרשימת הייצואים לפתיחה. אם הוא החליף ייצוא אחר, האישורים שניתנו על הייצוא הקודם יפסיקו להיספר.'
            : 'הייצוא לא יוצע לפתיחה. הקבצים וההחלטות השמורות אינם נמחקים. אם הוא החליף ייצוא אחר, האישורים שניתנו על הייצוא הקודם יחזרו להיספר כל עוד דבר אחר לא השתנה.'}
        </ConfirmDialog>
      )}
    </Card>
  );
}
