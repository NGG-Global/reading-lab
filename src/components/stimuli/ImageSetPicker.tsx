import { FileArchive, FolderOpen, TriangleAlert } from 'lucide-react';
import { useId, useState, type ChangeEvent } from 'react';
import { useStoreStimulusImages } from '../../hooks/useStoreStimulusImages';
import type { ImageSetIssue } from '../../models';
import {
  folderFilesToImageSet,
  readImageSet,
  readImageSetFromZip,
  type ImageSetReadResult,
} from '../../services/stimulusImport';
import { DEFAULT_ZIP_LIMITS } from '../../services/zipArchive';
import { browserDecodesPng, readFileBytes } from '../../utils/files';
import { formatCount, formatNumber } from '../../utils/format';
import { IMAGE_SET_DETAIL_LABELS, IMAGE_SET_ISSUE_LABELS } from '../../utils/labels';
import { LtrText } from '../ui/LtrText';

// מאפייני בחירת תיקייה. אינם חלק מהגדרות הטיפוסים של React, ולכן מועברים כאובייקט.
const DIRECTORY_PICKER_PROPS: Record<string, string> = { webkitdirectory: '', directory: '' };

const PICKER_CLASS =
  'inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-md border border-line-strong bg-surface px-4 text-sm font-medium text-ink shadow-xs transition-colors hover:bg-surface-hover has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-accent has-disabled:cursor-not-allowed has-disabled:opacity-60';

interface ImageSetPickerProps {
  /** נקרא עם תוצאת הקריאה – גם כשנמצאו ממצאים. */
  onLoaded: (result: ImageSetReadResult) => void;
  disabled?: boolean;
}

function IssueLine({ issue }: { issue: ImageSetIssue }) {
  const detail = issue.detail === null ? null : (IMAGE_SET_DETAIL_LABELS[issue.detail] ?? null);
  return (
    <li className="flex items-start gap-2">
      <TriangleAlert size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
      <span>
        {issue.line === null ? null : `שורה ${formatNumber(issue.line)}: `}
        {IMAGE_SET_ISSUE_LABELS[issue.code]}
        {issue.file === null ? null : (
          <>
            {' '}
            (<LtrText mono>{issue.file}</LtrText>)
          </>
        )}
        {detail === null ? null : ` – ${detail}`}
      </span>
    </li>
  );
}

/** רשימת הממצאים של סט תמונות. קודים ושמות קבצים תקינים בלבד – ללא ציטוט מהקובץ. */
export function ImageSetIssues({ issues }: { issues: readonly ImageSetIssue[] }) {
  const shown = issues.slice(0, 12);
  return (
    <div role="alert" className="rounded-md border border-danger-line bg-danger-soft px-3 py-2 text-sm text-danger-ink">
      <p className="font-medium">הסט לא נקרא. יש לתקן את הקבצים ולבחור אותם שוב:</p>
      <ul className="mt-1.5 space-y-1">
        {shown.map((issue, index) => (
          <IssueLine key={`${issue.code}-${String(index)}`} issue={issue} />
        ))}
      </ul>
      {issues.length > shown.length ? (
        <p className="mt-1.5">{`ועוד ${formatCount(issues.length - shown.length, 'ממצא אחד', 'ממצאים')}.`}</p>
      ) : null}
    </div>
  );
}

/**
 * בחירה של סט תמונות ייחוס מהמכשיר: תיקייה או קובץ ZIP, עם `index.csv` ותיקיית
 * `References`. הבחירה והבדיקה מתבצעות בזיכרון הדפדפן; שמירה במאגר היא פעולה נפרדת
 * באישור. תמונת התצוגה המקדימה (`Preview.jpg`) אינה נקראת.
 */
export function ImageSetPicker({ onLoaded, disabled = false }: ImageSetPickerProps) {
  const folderId = useId();
  const zipId = useId();
  const { canStore } = useStoreStimulusImages();
  const [busy, setBusy] = useState(false);

  const finish = (result: ImageSetReadResult) => {
    setBusy(false);
    onLoaded(result);
  };

  const handleFolder = (event: ChangeEvent<HTMLInputElement>) => {
    const files = [...(event.target.files ?? [])];
    event.target.value = '';
    if (files.length === 0) return;
    setBusy(true);
    const set = folderFilesToImageSet(
      files.map((file) => ({
        relativePath: file.webkitRelativePath || file.name,
        size: file.size,
        read: async () => new Uint8Array(await file.arrayBuffer()),
      })),
    );
    void readImageSet(set, { decode: browserDecodesPng }).then(finish);
  };

  const handleZip = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setBusy(true);
    void readFileBytes(file, DEFAULT_ZIP_LIMITS.maxArchiveBytes).then(async (read) => {
      if (!read.ok) {
        finish({
          images: [],
          issues: [{ code: 'archive_rejected', line: null, column: null, file: null, detail: read.error }],
          ignoredFiles: 0,
          previewIgnored: false,
        });
        return;
      }
      finish(await readImageSetFromZip(read.bytes, { decode: browserDecodesPng }));
    });
  };

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2">
        <label htmlFor={folderId} className={PICKER_CLASS}>
          <FolderOpen size={16} aria-hidden="true" />
          בחירת תיקייה
          <input
            id={folderId}
            type="file"
            multiple
            {...DIRECTORY_PICKER_PROPS}
            disabled={disabled || busy}
            className="sr-only"
            onChange={handleFolder}
          />
        </label>
        <label htmlFor={zipId} className={PICKER_CLASS}>
          <FileArchive size={16} aria-hidden="true" />
          בחירת קובץ ZIP
          <input
            id={zipId}
            type="file"
            accept=".zip,application/zip"
            disabled={disabled || busy}
            className="sr-only"
            onChange={handleZip}
          />
        </label>
      </div>
      <p className="text-xs leading-relaxed text-ink-2">
        המבנה: <LtrText mono>index.csv</LtrText> (עמודות <LtrText mono>order,kind,file,page_label</LtrText>)
        ותיקיית <LtrText mono>References</LtrText> עם קובצי PNG. תמונת{' '}
        <LtrText mono>Preview.jpg</LtrText> וקבצים אחרים אינם נקראים. הקבצים נקראים ונבדקים
        בדפדפן.{' '}
        {canStore
          ? 'התמונות נשמרות במאגר המחקר רק לאחר אישור.'
          : 'הם אינם מועלים ואינם נשמרים, ובטעינה מחדש של הדף יש לבחור אותם שוב.'}
      </p>
      {busy ? (
        <p role="status" className="text-sm text-ink-2">
          קורא ובודק את הקבצים…
        </p>
      ) : null}
    </div>
  );
}
