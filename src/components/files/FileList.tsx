import { ChevronLeft } from 'lucide-react';
import { useState } from 'react';
import type { StudyDataset } from '../../models';
import type { FileRow } from '../../services/fileCenter';
import { formatDateTime, formatFileSize, formatNumber } from '../../utils/format';
import {
  FILE_CONDITION_LABELS,
  formatSlotLabel,
  RESEARCH_FILE_KIND_LABELS,
  RESEARCH_FILE_UPLOAD_LABELS,
} from '../../utils/labels';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';
import { EmptyState } from '../ui/EmptyState';
import { LtrText } from '../ui/LtrText';
import { FILE_CONDITION_TONES, fileBookTitle } from './fileText';

const PAGE_SIZE = 50;

function FileListRow({ dataset, row, onOpen }: { dataset: StudyDataset; row: FileRow; onOpen: (id: string) => void }) {
  const { file } = row;
  const codes = row.participants.map((entry) => entry.code);
  const details = [
    ...row.books.slice(0, 2).map((book) => fileBookTitle(book, dataset.stories)),
    ...row.places.slice(0, 2).map(formatSlotLabel),
  ];
  return (
    <li className="relative flex items-center gap-3 px-4 py-3 transition-colors duration-150 focus-within:bg-surface-hover hover:bg-surface-hover">
      <div className="grid min-w-0 flex-1 gap-x-4 gap-y-1 md:grid-cols-[minmax(12rem,1.2fr)_minmax(12rem,1.5fr)_auto] md:items-center">
        <div className="min-w-0">
          <button
            type="button"
            onClick={() => {
              onOpen(file.id);
            }}
            className="min-h-6 text-start text-sm font-semibold text-ink after:absolute after:inset-0 focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-accent"
          >
            {RESEARCH_FILE_KIND_LABELS[file.kind]}
            <span className="sr-only"> – פרטי הקובץ</span>
          </button>
          <p className="text-xs text-ink-2">
            <LtrText mono>{file.sha256.slice(0, 8)}</LtrText> · {formatFileSize(file.byteSize)} · גרסה {formatNumber(file.versionNumber)}
          </p>
        </div>
        <div className="min-w-0 text-sm text-ink-2">
          {codes.length > 0 ? (
            <p>
              {'נבדקים: '}
              <LtrText mono className="text-ink">
                {codes.slice(0, 5).join(', ')}
              </LtrText>
              {codes.length > 5 ? ` ועוד ${formatNumber(codes.length - 5)}` : ''}
            </p>
          ) : null}
          {details.length > 0 ? <p>{details.join(' · ')}</p> : null}
          <p className="text-xs text-ink-3">{formatDateTime(file.reservedAt)}</p>
        </div>
        <div className="flex flex-wrap gap-1.5 md:justify-end">
          <Badge tone={file.uploadStatus === 'stored' ? 'success' : file.uploadStatus === 'missing' ? 'danger' : 'pending'} dot>
            {RESEARCH_FILE_UPLOAD_LABELS[file.uploadStatus]}
          </Badge>
          {row.conditions
            .filter((condition) => condition !== 'missing' && condition !== 'incomplete')
            .map((condition) => (
              <Badge key={condition} tone={FILE_CONDITION_TONES[condition]}>
                {FILE_CONDITION_LABELS[condition]}
              </Badge>
            ))}
        </div>
      </div>
      <ChevronLeft size={16} className="shrink-0 text-ink-3" aria-hidden="true" />
    </li>
  );
}

interface FileListProps {
  dataset: StudyDataset;
  rows: readonly FileRow[];
  total: number;
  onOpen: (fileId: string) => void;
  onClear: () => void;
}

/** רשימת הקבצים. בכל רוחב מסך כל קובץ הוא שורה אחת שנפתחת בלחיצה, בלי גלילה לרוחב. */
export function FileList({ dataset, rows, total, onOpen, onClear }: FileListProps) {
  const [limit, setLimit] = useState(PAGE_SIZE);
  return (
    <section aria-labelledby="files-list-heading" className="overflow-hidden rounded-xl border border-line bg-surface shadow-xs">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3">
        <h2 id="files-list-heading" className="text-[0.9375rem] font-semibold text-ink">
          הקבצים
        </h2>
        <p role="status" className="text-sm text-ink-2 tabular-nums">
          {`מוצגים ${formatNumber(rows.length)} מתוך ${formatNumber(total)}`}
        </p>
      </div>
      {rows.length === 0 ? (
        <EmptyState
          compact
          title={total === 0 ? 'אין עדיין קבצים במאגר' : 'אין קבצים שמתאימים לסינון'}
          description={
            total === 0
              ? 'תמונות נשמרות מעמוד "ספרי הניסוי", ייצוא העשרה מעמוד "הכנה לניתוח" ונתונים גולמיים מכרטיס ההוספה שבהמשך העמוד.'
              : 'גרסאות קודמות, קבצים בארכיון והעלאות שבוטלו מוצגים רק כשמסמנים זאת בסינון.'
          }
          action={total === 0 ? undefined : <Button onClick={onClear}>ניקוי הסינון</Button>}
        />
      ) : (
        <ul className="divide-y divide-line">
          {rows.slice(0, limit).map((row) => (
            <FileListRow key={row.file.id} dataset={dataset} row={row} onOpen={onOpen} />
          ))}
        </ul>
      )}
      {rows.length > limit ? (
        <div className="border-t border-line p-3 text-center">
          <Button
            onClick={() => {
              setLimit(limit + PAGE_SIZE);
            }}
          >
            {`הצגת עוד (${formatNumber(rows.length - limit)})`}
          </Button>
        </div>
      ) : null}
    </section>
  );
}
