import { CloudDownload } from 'lucide-react';
import { useOpenStoredExports } from '../../hooks/useOpenStoredExports';
import { useResearchFiles } from '../../hooks/useResearchFiles';
import type { AnalysisSourceFile } from '../../models';
import { storedEnrichmentOf } from '../../services/pupilStorage';
import { formatCount } from '../../utils/format';
import { Button } from '../ui/Button';
import { OpenedExports } from './OpenedExports';

/** טעינה מהמאגר של הקבצים שרשומים בריצה ולא נבחרו בביקור. */
export function LoadRunFiles({ missing }: { missing: readonly AnalysisSourceFile[] }) {
  const { snapshot } = useResearchFiles();
  const { open, busy, opened } = useOpenStoredExports();
  const groups = [...new Set(missing.flatMap((file) => (file.groupSha256 === null ? [] : [file.groupSha256])))];
  const stored = groups.flatMap((sha256) => storedEnrichmentOf(snapshot, sha256) ?? []);
  if (stored.length === 0 && opened.length === 0) return null;
  return (
    <div className="space-y-2">
      {stored.length > 0 ? (
        <Button
          variant="primary"
          icon={<CloudDownload size={16} aria-hidden="true" />}
          disabled={busy}
          onClick={() => void open(stored)}
        >
          {`טעינה מהמאגר (${formatCount(stored.length, 'ייצוא אחד', 'ייצואים')})`}
        </Button>
      ) : null}
      <OpenedExports opened={opened} busy={busy} />
    </div>
  );
}
