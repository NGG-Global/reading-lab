import { RefreshCw } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useCanSeeRawFiles } from '../../hooks/useCanSeeRawFiles';
import { useFileCenterFilters } from '../../hooks/useFileCenter';
import { useResearchFiles } from '../../hooks/useResearchFiles';
import type { ResearchFileCategory, StudyDataset } from '../../models';
import { buildFileRows, EMPTY_FILE_FILTERS, filterFileRows, summarizeFiles } from '../../services/fileCenter';
import { RESEARCH_FILE_CATEGORY_LABELS } from '../../utils/labels';
import { FixationLoader } from '../brand/FixationLoader';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';
import { BookStorageCard } from './BookStorageCard';
import { EnrichmentsCard } from './EnrichmentsCard';
import { EnrichmentImportCard } from './EnrichmentImportCard';
import { FileCenterSummaryCards } from './FileCenterSummaryCards';
import { FileDetailDrawer } from './FileDetailDrawer';
import { FileFailure } from './FileFailure';
import { FileFiltersPanel } from './FileFiltersPanel';
import { FileList } from './FileList';
import { RawExportCard } from './RawExportCard';
import { SeedDemoFilesButton } from './SeedDemoFilesButton';

const CATEGORIES: readonly ResearchFileCategory[] = ['stimuli', 'enrichments', 'eye_tracking'];

/** סביבת העבודה של מרכז הקבצים: מצב המאגר, מונים, סינון, רשימה, ייצואים והוספה. */
export function FileCenter({ dataset }: { dataset: StudyDataset }) {
  const { status, snapshot, failure, refresh, storage } = useResearchFiles();
  const canSeeRaw = useCanSeeRawFiles();
  const { filters, setFilters, openFileId: openId, setOpenFileId: setOpenId } = useFileCenterFilters();
  const [refreshing, setRefreshing] = useState(false);
  const rows = useMemo(() => (snapshot === null ? [] : buildFileRows(dataset, snapshot)), [dataset, snapshot]);
  const shown = useMemo(() => filterFileRows(dataset, rows, filters), [dataset, rows, filters]);
  const summary = useMemo(
    () => (snapshot === null ? null : summarizeFiles(dataset, snapshot, rows, canSeeRaw)),
    [dataset, snapshot, rows, canSeeRaw],
  );

  const reload = () => {
    setRefreshing(true);
    void refresh().then(() => {
      setRefreshing(false);
    });
  };

  if (snapshot === null || summary === null) {
    if (status === 'loading') return <FixationLoader className="py-16" />;
    return (
      <div className="space-y-3">
        <FileFailure failure={failure ?? 'failed'} />
        <Button disabled={refreshing} icon={<RefreshCw size={16} aria-hidden="true" />} onClick={reload}>
          ניסיון חוזר
        </Button>
      </div>
    );
  }

  const openRow = rows.find((row) => row.file.id === openId) ?? null;
  return (
    <div className="space-y-5 md:space-y-6">
      <FileFailure failure={failure} />
      <section aria-label="מצב המאגר" className="flex flex-wrap items-center justify-between gap-3">
        <ul className="flex flex-wrap gap-2">
          {CATEGORIES.map((category) => (
            <li key={category}>
              <Badge tone={snapshot.enabled[category] ? 'success' : 'neutral'} dot>
                {`${RESEARCH_FILE_CATEGORY_LABELS[category]}: ${snapshot.enabled[category] ? 'השמירה מופעלת' : 'השמירה כבויה'}`}
              </Badge>
            </li>
          ))}
          <li>
            <Badge dot>עותקי וידאו: מוצגים בפרטי ההקלטה</Badge>
          </li>
        </ul>
        <div className="flex flex-wrap gap-2">
          {storage === 'memory' ? <SeedDemoFilesButton dataset={dataset} /> : null}
          <Button size="sm" disabled={refreshing} icon={<RefreshCw size={15} aria-hidden="true" />} onClick={reload}>
            רענון הרשימה
          </Button>
        </div>
      </section>
      {storage === 'memory' ? (
        <p className="text-sm text-ink-2">הדגמה: הקבצים סינתטיים, נשמרים בזיכרון הדפדפן בלבד ונעלמים בטעינה מחדש.</p>
      ) : null}

      <FileCenterSummaryCards
        summary={summary}
        onSelect={(patch) => {
          setFilters({ ...EMPTY_FILE_FILTERS, ...patch });
        }}
      />
      <FileFiltersPanel dataset={dataset} rows={rows} />
      <FileList
        dataset={dataset}
        rows={shown}
        total={rows.length}
        onOpen={setOpenId}
        onClear={() => {
          setFilters(EMPTY_FILE_FILTERS);
        }}
      />
      <BookStorageCard dataset={dataset} snapshot={snapshot} />
      <EnrichmentImportCard dataset={dataset} snapshot={snapshot} />
      {canSeeRaw ? <EnrichmentsCard dataset={dataset} snapshot={snapshot} rows={rows} /> : null}
      <RawExportCard dataset={dataset} snapshot={snapshot} />
      {openRow === null ? null : (
        <FileDetailDrawer
          key={openRow.file.id}
          dataset={dataset}
          snapshot={snapshot}
          row={openRow}
          onSelect={setOpenId}
          onClose={() => {
            setOpenId(null);
          }}
        />
      )}
    </div>
  );
}
