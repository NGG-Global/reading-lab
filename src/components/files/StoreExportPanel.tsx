import { CloudUpload } from 'lucide-react';
import { useState } from 'react';
import { useResearchFiles } from '../../hooks/useResearchFiles';
import type { ResearchFileFailure, StudyDataset } from '../../models';
import type { PupilExportGroup } from '../../services/pupilExport';
import { isStoredContent, storableFilesOf, storedEnrichmentOf } from '../../services/pupilStorage';
import { replacedGroupShas } from '../../services/researchFiles';
import { formatNumber } from '../../utils/format';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';
import { FileFailure } from './FileFailure';
import { StoreExportDialog } from './StoreExportDialog';

/** מצב השמירה של תיקיית העשרה במאגר המחקר, ופתיחה של בחירת הקבצים לשמירה. */
export function StoreExportPanel({ dataset, group }: { dataset: StudyDataset; group: PupilExportGroup }) {
  const { snapshot, canStore, isUploading } = useResearchFiles();
  const [open, setOpen] = useState(false);
  const [failure, setFailure] = useState<ResearchFileFailure | null>(null);
  if (snapshot === null) return null;
  const allowed = canStore('enrichments');
  const enrichment = storedEnrichmentOf(snapshot, group.id);
  if (!allowed && enrichment === null) return null;
  const files = storableFilesOf(group);
  const stored = files.filter((file) => isStoredContent(snapshot, file)).length;
  return (
    <div className="space-y-2">
      <h4 className="text-xs font-semibold text-ink-2">שמירה במאגר המחקר</h4>
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone={enrichment === null ? 'neutral' : 'success'} dot>
          {enrichment === null
            ? stored > 0
              ? `הייצוא טרם נרשם (${formatNumber(stored)} קבצים כבר שמורים)`
              : 'לא שמור במאגר'
            : `שמור במאגר: ${formatNumber(enrichment.fileSha256s.length)} קבצים`}
        </Badge>
        {replacedGroupShas(snapshot).has(group.id) ? (
          <Badge tone="warning">הוחלף בגרסה חדשה – המקטעים אינם נספרים</Badge>
        ) : null}
        {allowed && group.source !== 'stored' && files.length > 0 ? (
          <Button
            size="sm"
            icon={<CloudUpload size={15} aria-hidden="true" />}
            disabled={isUploading}
            onClick={() => {
              setFailure(null);
              setOpen(true);
            }}
          >
            {enrichment === null ? 'בחירת קבצים לשמירה…' : 'הוספת קבצים…'}
          </Button>
        ) : null}
      </div>
      <FileFailure failure={failure} />
      {open ? (
        <StoreExportDialog
          dataset={dataset}
          snapshot={snapshot}
          group={group}
          onClose={() => {
            setOpen(false);
          }}
          onResult={setFailure}
        />
      ) : null}
    </div>
  );
}
