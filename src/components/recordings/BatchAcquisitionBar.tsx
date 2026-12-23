import { CloudDownload } from 'lucide-react';
import { useState } from 'react';
import { useResearchFiles } from '../../hooks/useResearchFiles';
import type { StudyDataset } from '../../models';
import { formatNumber } from '../../utils/format';
import { Button } from '../ui/Button';
import { AcquisitionDialog } from './AcquisitionDialog';

interface BatchAcquisitionBarProps {
  dataset: StudyDataset;
  visibleIds: readonly string[];
  selected: ReadonlySet<string>;
  onChange: (selected: ReadonlySet<string>) => void;
}

/** בחירה של כמה הקלטות מהטבלה למשיכה אחת. */
export function BatchAcquisitionBar({ dataset, visibleIds, selected, onChange }: BatchAcquisitionBarProps) {
  const { snapshot } = useResearchFiles();
  const [open, setOpen] = useState(false);
  if (snapshot === null) return null;
  const recordings = dataset.recordings.filter((entry) => selected.has(entry.id));
  const visible = new Set(visibleIds);
  const hidden = recordings.filter((entry) => !visible.has(entry.id)).length;
  const allVisible = visibleIds.length > 0 && visibleIds.every((id) => selected.has(id));
  return (
    <div role="group" aria-label="משיכת נתונים לכמה הקלטות" className="flex flex-wrap items-center gap-3">
      <Button
        size="sm"
        disabled={visibleIds.length === 0}
        onClick={() => {
          onChange(allVisible ? new Set([...selected].filter((id) => !visible.has(id))) : new Set([...selected, ...visibleIds]));
        }}
      >
        {allVisible ? 'ביטול הבחירה של ההקלטות המוצגות' : `בחירת כל ההקלטות המוצגות (${formatNumber(visibleIds.length)})`}
      </Button>
      <Button
        size="sm"
        variant="primary"
        icon={<CloudDownload size={15} aria-hidden="true" />}
        disabled={recordings.length === 0}
        onClick={() => {
          setOpen(true);
        }}
      >
        {`משיכת נתונים להקלטות שנבחרו (${formatNumber(recordings.length)})`}
      </Button>
      {hidden > 0 ? <p className="text-sm text-warning-ink">{`מתוכן ${formatNumber(hidden)} אינן מוצגות בסינון הנוכחי.`}</p> : null}
      {open ? (
        <AcquisitionDialog
          dataset={dataset}
          snapshot={snapshot}
          recordings={recordings}
          allowRefresh
          onClose={() => {
            setOpen(false);
          }}
        />
      ) : null}
    </div>
  );
}
