import { useDeferredValue, useMemo } from 'react';
import { Link } from 'react-router';
import { useEnrichmentCollection } from '../../hooks/enrichmentCollectionContext';
import { useCoverageState, useCoverageView } from '../../hooks/useCoverage';
import { useResearchFiles } from '../../hooks/useResearchFiles';
import type { ResearchFileSnapshot, StudyDataset } from '../../models';
import { participatingRows } from '../../services/coverage';
import { missingEnrichmentTargets } from '../../services/enrichmentNames';
import { buildWorkspaceRows, pendingReferences } from '../../services/enrichmentWorkspace';
import { AliasEditor } from '../dataCoverage/AliasEditor';
import { EnrichmentImportCard } from '../files/EnrichmentImportCard';
import { Button } from '../ui/Button';
import { Card } from '../ui/Card';
import { CollectionCard } from './CollectionCard';
import { EnrichmentListCard } from './EnrichmentListCard';
import { ReferenceQueueCard } from './ReferenceQueueCard';
import { ReviewQueueCard } from './ReviewQueueCard';

function Workspace({ dataset, snapshot }: { dataset: StudyDataset; snapshot: ResearchFileSnapshot }) {
  const { inventory, model } = useCoverageState(dataset);
  const { aliases } = useCoverageView();
  const { list } = useEnrichmentCollection();
  const rows = useMemo(
    () => buildWorkspaceRows({ cloud: list?.enrichments ?? null, snapshot, inventory, aliases }),
    [list, snapshot, inventory, aliases],
  );
  const references = useMemo(() => pendingReferences(snapshot, inventory), [snapshot, inventory]);
  const missingCount = useMemo(() => missingEnrichmentTargets(participatingRows(model.rows), aliases).length, [model.rows, aliases]);
  return (
    <>
      <CollectionCard rows={rows} snapshot={snapshot} inventory={inventory} missingCount={missingCount} />
      <ReviewQueueCard rows={rows} snapshot={snapshot} />
      <ReferenceQueueCard dataset={dataset} snapshot={snapshot} pending={references} />
      <EnrichmentListCard dataset={dataset} rows={rows} isCollectionReady={snapshot.collection !== null} />
      <EnrichmentImportCard dataset={dataset} snapshot={snapshot} />
      <Card title="שמות ההעשרות" headingId="enrichments-aliases-heading">
        <AliasEditor stories={dataset.stories} />
      </Card>
      <p className="text-sm text-ink-2">
        הכיסוי והתקינות מתעדכנים אחרי כל ייבוא:{' '}
        <Link to="/coverage" className="text-accent-ink underline underline-offset-2">
          כיסוי נתוני המחקר
        </Link>
        {' · '}
        <Link to="/integrity" className="text-accent-ink underline underline-offset-2">
          תקינות נתוני המחקר
        </Link>
      </p>
    </>
  );
}

export function EnrichmentsWorkspace({ dataset }: { dataset: StudyDataset }) {
  const { status, snapshot, refresh } = useResearchFiles();
  // החישוב נדחה עד שהעמוד מוצג, כמו בעמוד הכיסוי.
  const ready = useDeferredValue<StudyDataset | null>(dataset, null);
  if (snapshot === null && status !== 'loading') {
    return (
      <Card title="ההעשרות אינן זמינות" headingId="enrichments-unavailable-heading">
        <div className="flex flex-wrap items-center gap-3 text-sm text-ink-2">
          <p>{status === 'not_ready' ? 'מאגר הקבצים טרם הוקם במחקר (מיגרציה 0015).' : 'קריאת מאגר הקבצים נכשלה. היעדר רשימה אינו אומר שאין העשרות.'}</p>
          <Button size="sm" onClick={() => void refresh()}>
            ניסיון חוזר
          </Button>
        </div>
      </Card>
    );
  }
  if (snapshot === null || ready === null) {
    return (
      <p role="status" className="text-sm text-ink-2">
        טוען את ההעשרות…
      </p>
    );
  }
  return <Workspace dataset={ready} snapshot={snapshot} />;
}
