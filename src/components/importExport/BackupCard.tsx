import { ArchiveRestore, CircleCheck, Download } from 'lucide-react';
import { useRef, useState } from 'react';
import { useStudyData } from '../../hooks/useStudyData';
import type { BackupErrorCode, StudyDataset } from '../../models';
import {
  buildBackupExport,
  MAX_BACKUP_LENGTH,
  parseBackup,
  type BackupParseResult,
} from '../../services/backup';
import { listChildren } from '../../services/participants';
import { isIsoDate } from '../../utils/dates';
import { downloadFile } from '../../utils/download';
import { hasFileType, readTextFile } from '../../utils/files';
import { formatDate, formatNumber } from '../../utils/format';
import { BACKUP_ERROR_LABELS } from '../../utils/labels';
import { Button } from '../ui/Button';
import { Card } from '../ui/Card';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { LtrText } from '../ui/LtrText';

type ValidBackup = Extract<BackupParseResult, { ok: true }>;

interface RestoreError {
  code: BackupErrorCode | 'read_failed';
  paths: string[];
}

const READ_FAILED_MESSAGE = 'לא ניתן היה לקרוא את הקובץ. אפשר לנסות שוב.';

interface BackupCardProps {
  dataset: StudyDataset | null;
}

/**
 * גיבוי מלא לקובץ JSON ושחזור ממנו. קובץ שנבחר לשחזור נבדק במלואו מול מבנה
 * הנתונים המותר לפני שמשהו נטען, והנתונים הקיימים מוחלפים רק לאחר אישור.
 */
export function BackupCard({ dataset }: BackupCardProps) {
  const { restoreDataset, markExported, hasUnexportedChanges, isBusy, actionError } =
    useStudyData();
  const inputRef = useRef<HTMLInputElement>(null);
  const [pending, setPending] = useState<ValidBackup | null>(null);
  const [error, setError] = useState<RestoreError | null>(null);
  const [status, setStatus] = useState<string | null>(null);

  const handleFile = async (file: File) => {
    setError(null);
    setStatus(null);
    if (!hasFileType(file, '.json', ['application/json'])) {
      setError({ code: 'not_json', paths: [] });
      return;
    }
    const read = await readTextFile(file, MAX_BACKUP_LENGTH);
    if (!read.ok) {
      setError({ code: read.error === 'too_large' ? 'too_large' : 'read_failed', paths: [] });
      return;
    }
    const parsed = parseBackup(read.text);
    if (parsed.ok) {
      setPending(parsed);
    } else {
      setError({ code: parsed.error, paths: parsed.paths });
    }
  };

  const restore = async (backup: ValidBackup) => {
    setPending(null);
    const restored = await restoreDataset(backup.dataset, 'שחזור מקובץ גיבוי');
    if (restored) {
      setStatus(
        backup.issues.length === 0
          ? 'הגיבוי שוחזר.'
          : `הגיבוי שוחזר. ממצאי עקביות בנתונים: ${formatNumber(backup.issues.length)}. הם מוצגים בלוח הבקרה ולא תוקנו.`,
      );
    }
  };

  const pendingDate = pending ? pending.exportedAt.slice(0, 10) : '';

  return (
    <Card
      headingId="backup-heading"
      title="גיבוי מלא ושחזור"
      description="קובץ JSON שכולל את כל הנתונים המותרים במערכת, עם מספר גרסת מבנה (schemaVersion)."
    >
      <div className="flex flex-wrap items-center gap-3">
        <Button
          variant="primary"
          disabled={!dataset}
          icon={<Download size={16} aria-hidden="true" />}
          onClick={() => {
            if (!dataset) return;
            downloadFile(buildBackupExport(dataset, new Date()));
            markExported();
            setError(null);
            setStatus('קובץ הגיבוי נוצר והועבר להורדה.');
          }}
        >
          הורדת גיבוי מלא
        </Button>
        <input
          ref={inputRef}
          type="file"
          accept=".json,application/json"
          aria-label="קובץ גיבוי לשחזור"
          className="hidden"
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = '';
            if (file) void handleFile(file);
          }}
        />
        <Button
          disabled={isBusy}
          icon={<ArchiveRestore size={16} aria-hidden="true" />}
          onClick={() => inputRef.current?.click()}
        >
          שחזור מקובץ גיבוי
        </Button>
      </div>

      <p className="mt-4 text-sm text-ink-2">
        {dataset
          ? hasUnexportedChanges
            ? 'יש בזיכרון שינויים שלא נכללו בקובץ גיבוי.'
            : 'אין שינויים שלא נכללו בקובץ גיבוי או בנתוני ההדגמה.'
          : 'אין נתונים לגיבוי. אפשר לשחזר קובץ גיבוי קיים.'}{' '}
        קובץ הגיבוי נשמר במכשיר בלבד; האחריות לשמירתו במקום מאובטח היא של המשתמש.
      </p>

      {status ? (
        <p role="status" className="mt-3 flex items-start gap-2 text-sm text-teal-900">
          <CircleCheck size={16} className="mt-0.5 shrink-0 text-accent" aria-hidden="true" />
          {status}
        </p>
      ) : null}

      {error ? (
        <div role="alert" className="mt-3 text-sm text-danger-ink">
          <p>
            {error.code === 'read_failed' ? READ_FAILED_MESSAGE : BACKUP_ERROR_LABELS[error.code]}
          </p>
          {error.paths.length > 0 ? (
            <>
              <p className="mt-1">שדות שנדחו (מיקום בלבד, ללא תוכן):</p>
              <ul className="mt-1 list-disc ps-5">
                {error.paths.map((path) => (
                  <li key={path}>
                    <LtrText>{path}</LtrText>
                  </li>
                ))}
              </ul>
            </>
          ) : null}
        </div>
      ) : null}

      {actionError ? (
        <p role="alert" className="mt-3 text-sm text-danger-ink">
          {actionError}
        </p>
      ) : null}

      {pending ? (
        <ConfirmDialog
          title="שחזור מקובץ גיבוי"
          confirmLabel="החלפת הנתונים ושחזור"
          onCancel={() => {
            setPending(null);
          }}
          onConfirm={() => {
            void restore(pending);
          }}
        >
          <p>
            הקובץ תקין
            {isIsoDate(pendingDate) ? (
              <>
                {' '}
                ונוצר בתאריך <LtrText>{formatDate(pendingDate)}</LtrText>
              </>
            ) : null}
            .
          </p>
          <p className="mt-2">
            תכולת הקובץ – ילדים: {formatNumber(listChildren(pending.dataset.participants).length)},
            רשומות ניסוי: {formatNumber(pending.dataset.sessions.length)}, הפניות להקלטות:{' '}
            {formatNumber(pending.dataset.recordings.length)}, שאלונים:{' '}
            {formatNumber(pending.dataset.questionnaires.length)}.
          </p>
          {pending.issues.length > 0 ? (
            <p className="mt-2">
              ממצאי עקביות בנתונים: {formatNumber(pending.issues.length)}. הם ידווחו בלוח הבקרה ולא
              יתוקנו אוטומטית.
            </p>
          ) : null}
          <p className="mt-2">
            {dataset
              ? hasUnexportedChanges
                ? 'השחזור יחליף את כל הנתונים הנוכחיים, כולל שינויים שלא נכללו בקובץ גיבוי.'
                : 'השחזור יחליף את כל הנתונים הנוכחיים.'
              : 'הנתונים ייטענו לזיכרון הדפדפן בלבד.'}
          </p>
        </ConfirmDialog>
      ) : null}
    </Card>
  );
}
