import { Archive, ArchiveRestore, CircleCheck, ShieldCheck, Wrench } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { useResearchFiles } from '../../hooks/useResearchFiles';
import { useCapabilities } from '../../hooks/useWorkspace';
import type { ResearchFile, ResearchFileFailure, ResearchFileSnapshot, StudyDataset } from '../../models';
import { toResearchFileFailure } from '../../repositories';
import type { FileRow } from '../../services/fileCenter';
import { isAvailableFile, versionChain } from '../../services/researchFiles';
import { formatDateTime, formatFileSize, formatNumber, MISSING_VALUE } from '../../utils/format';
import {
  FILE_CONDITION_LABELS,
  formatSlotLabel,
  RESEARCH_FILE_KIND_LABELS,
  RESEARCH_FILE_PROCESSING_LABELS,
  RESEARCH_FILE_SOURCE_LABELS,
  RESEARCH_FILE_UPLOAD_LABELS,
  RESEARCH_FILE_VALIDATION_LABELS,
} from '../../utils/labels';
import { storedExportName } from '../analysis/pupilGroupName';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { LtrText } from '../ui/LtrText';
import { Modal } from '../ui/Modal';
import { FileFailure } from './FileFailure';
import { FILE_CONDITION_TONES, fileBookTitle } from './fileText';

function Detail({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <dt className="text-ink-2">{label}</dt>
      <dd className="min-w-0 text-ink">{children}</dd>
    </>
  );
}

interface FileDetailDrawerProps {
  dataset: StudyDataset;
  snapshot: ResearchFileSnapshot;
  row: FileRow;
  onSelect: (fileId: string) => void;
  onClose: () => void;
}

/** פרטי קובץ: זיהוי, שיוך, מצב, גרסאות והפעולות שהתפקיד מאפשר. אין מחיקה. */
export function FileDetailDrawer({ dataset, snapshot, row, onSelect, onClose }: FileDetailDrawerProps) {
  const { download, archiveFile, reconcile, isUploading } = useResearchFiles();
  const { canEdit, canArchive } = useCapabilities();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<ResearchFileFailure | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const { file } = row;
  const isArchived = file.archivedAt !== null;
  const chain = versionChain(snapshot.files, file, (entry) => entry.replacesFileId);
  const enrichments = snapshot.enrichments.filter((entry) => row.category === 'enrichments' && entry.fileSha256s.includes(file.sha256));

  const run = (action: () => Promise<string>) => {
    setBusy(true);
    setFailure(null);
    setMessage(null);
    void action()
      .then(setMessage, (error: unknown) => {
        setFailure(toResearchFileFailure(error));
      })
      .then(() => {
        setBusy(false);
      });
  };
  const settle = (outcome: { ok: true } | { ok: false; reason: ResearchFileFailure }, text: string): string => {
    if (outcome.ok) return text;
    setFailure(outcome.reason);
    return '';
  };

  return (
    <Modal
      variant="panel"
      title={RESEARCH_FILE_KIND_LABELS[file.kind]}
      description={
        <>
          גיבוב <LtrText mono>{file.sha256.slice(0, 8)}</LtrText> · גרסה {formatNumber(file.versionNumber)}
        </>
      }
      onClose={onClose}
    >
      <div className="space-y-5">
        <FileFailure failure={failure} />
        <p role="status" className="text-sm text-success-ink">
          {message ? (
            <span className="inline-flex items-center gap-1.5">
              <CircleCheck size={16} aria-hidden="true" />
              {message}
            </span>
          ) : null}
        </p>
        {row.conditions.length > 0 ? (
          <p className="flex flex-wrap gap-1.5">
            {row.conditions.map((condition) => (
              <Badge key={condition} tone={FILE_CONDITION_TONES[condition]}>
                {FILE_CONDITION_LABELS[condition]}
              </Badge>
            ))}
          </p>
        ) : null}
        <dl className="grid grid-cols-1 gap-x-6 gap-y-2.5 text-sm sm:grid-cols-[minmax(9rem,auto)_1fr]">
          <Detail label="מצב ההעלאה">{RESEARCH_FILE_UPLOAD_LABELS[file.uploadStatus]}</Detail>
          <Detail label="בדיקת התוכן">{RESEARCH_FILE_VALIDATION_LABELS[file.validation]}</Detail>
          <Detail label="עיבוד">{RESEARCH_FILE_PROCESSING_LABELS[file.processing]}</Detail>
          <Detail label="מקור">{RESEARCH_FILE_SOURCE_LABELS[file.source]}</Detail>
          <Detail label="גודל">
            {formatFileSize(file.byteSize)}
            {file.rowCount === null ? '' : ` · ${formatNumber(file.rowCount)} שורות`}
            {file.widthPx === null || file.heightPx === null ? null : (
              <>
                {' · '}
                <LtrText>{`${String(file.widthPx)} × ${String(file.heightPx)}`}</LtrText> פיקסלים
              </>
            )}
          </Detail>
          <Detail label="נבדקים">
            {row.participants.length === 0 ? MISSING_VALUE : <LtrText mono>{row.participants.map((entry) => entry.code).join(', ')}</LtrText>}
          </Detail>
          <Detail label="הקלטות">
            {row.recordings.length === 0 ? MISSING_VALUE : <LtrText mono>{row.recordings.map((entry) => entry.id).join(', ')}</LtrText>}
          </Detail>
          <Detail label="ספר">
            {row.books.length === 0 ? MISSING_VALUE : row.books.map((book) => fileBookTitle(book, dataset.stories)).join('; ')}
          </Detail>
          <Detail label="מקום בספר">{row.places.length === 0 ? MISSING_VALUE : row.places.map(formatSlotLabel).join(', ')}</Detail>
          {row.category === 'enrichments' ? (
            <Detail label="ייצוא">
              {enrichments.length === 0 ? MISSING_VALUE : enrichments.map((entry) => storedExportName(entry.groupSha256)).join(', ')}
            </Detail>
          ) : null}
          <Detail label="נרשם">
            {formatDateTime(file.reservedAt)}
            {file.uploadedBy === null ? null : (
              <>
                {' · '}
                <LtrText mono>{file.uploadedBy}</LtrText>
              </>
            )}
          </Detail>
          <Detail label="גיבוב SHA-256">
            <LtrText mono className="text-xs break-all whitespace-normal">
              {file.sha256}
            </LtrText>
          </Detail>
        </dl>

        <section aria-labelledby="file-versions-heading">
          <h3 id="file-versions-heading" className="text-sm font-semibold text-ink">
            היסטוריית הגרסאות
          </h3>
          {file.kind === 'stimulus_image' ? (
            <p className="mt-1 text-xs text-ink-2">הגרסאות של תמונת ייחוס מנוהלות בעמוד "ספרי הניסוי".</p>
          ) : null}
          <ol className="mt-2 divide-y divide-line rounded-md border border-line text-sm">
            {chain.map((entry: ResearchFile) => (
              <li key={entry.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                <span>
                  גרסה {formatNumber(entry.versionNumber)} · <LtrText mono>{entry.sha256.slice(0, 8)}</LtrText> ·{' '}
                  {formatDateTime(entry.reservedAt)}
                </span>
                {entry.id === file.id ? (
                  <Badge tone="info">מוצגת</Badge>
                ) : (
                  <Button
                    size="sm"
                    aria-label={`הצגת גרסה ${String(entry.versionNumber)}`}
                    onClick={() => {
                      onSelect(entry.id);
                    }}
                  >
                    הצגה
                  </Button>
                )}
              </li>
            ))}
          </ol>
        </section>

        <div className="flex flex-wrap gap-2 border-t border-line pt-4">
          {isAvailableFile(file) ? (
            <Button
              icon={<ShieldCheck size={16} aria-hidden="true" />}
              disabled={busy}
              onClick={() => {
                run(async () => {
                  await download(file);
                  return 'הקובץ נמצא במאגר, ותוכנו תואם את הגיבוב הרשום.';
                });
              }}
            >
              בדיקת הקובץ במאגר
            </Button>
          ) : null}
          {file.uploadStatus === 'reserved' && canEdit ? (
            <Button
              icon={<Wrench size={16} aria-hidden="true" />}
              disabled={busy || isUploading}
              onClick={() => {
                run(async () => {
                  const result = await reconcile(file);
                  return settle(
                    result,
                    result.ok && result.outcome === 'completed'
                      ? 'הקובץ נמצא במאגר והרישום הושלם.'
                      : 'הקובץ לא הגיע למאגר. הרישום סומן כבוטל, ואפשר לשמור את הקובץ מחדש.',
                  );
                });
              }}
            >
              יישוב ההעלאה
            </Button>
          ) : null}
          {canArchive && file.uploadStatus !== 'reserved' ? (
            <Button
              icon={isArchived ? <ArchiveRestore size={16} aria-hidden="true" /> : <Archive size={16} aria-hidden="true" />}
              disabled={busy}
              onClick={() => {
                setConfirming(true);
              }}
            >
              {isArchived ? 'החזרה מהארכיון' : 'העברה לארכיון'}
            </Button>
          ) : null}
        </div>
      </div>
      {confirming ? (
        <ConfirmDialog
          title={isArchived ? 'החזרת הקובץ מהארכיון' : 'העברת הקובץ לארכיון'}
          confirmLabel={isArchived ? 'החזרה' : 'העברה לארכיון'}
          onCancel={() => {
            setConfirming(false);
          }}
          onConfirm={() => {
            setConfirming(false);
            run(async () => settle(await archiveFile(file, !isArchived), isArchived ? 'הקובץ הוחזר.' : 'הקובץ הועבר לארכיון.'));
          }}
        >
          {isArchived
            ? 'הקובץ יחזור לשימוש, ואפשר יהיה לפתוח אותו מהמאגר.'
            : 'הקובץ לא ישמש לפתיחה מהמאגר. הוא אינו נמחק ועדיין תופס מקום, ומנהל/ת מחקר יכול/ה להחזיר אותו. המקור ב-Pupil Cloud אינו משתנה.'}
        </ConfirmDialog>
      ) : null}
    </Modal>
  );
}
