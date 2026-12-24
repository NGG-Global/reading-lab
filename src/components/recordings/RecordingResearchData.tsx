import { CloudDownload, FileSearch, FolderArchive, RotateCw, ScanEye, SearchCheck } from 'lucide-react';
import { useState } from 'react';
import { useDataAcquisition } from '../../hooks/dataAcquisitionContext';
import { useCanSeeRawFiles } from '../../hooks/useCanSeeRawFiles';
import { useOpenFileCenter } from '../../hooks/useFileCenter';
import { useOpenForMeasurement } from '../../hooks/useOpenForMeasurement';
import { useResearchFiles } from '../../hooks/useResearchFiles';
import type { Recording, StudyDataset } from '../../models';
import {
  acquisitionsOfRecording,
  assessRecordingAssets,
  defaultAcquisitionKinds,
  enrichmentsOfRecording,
  storedKindsOf,
  type AssetRow,
  type CloudAssetState,
  type StoredAssetState,
} from '../../services/dataAcquisition';
import { formatCount, formatDateTime } from '../../utils/format';
import {
  ACQUISITION_OUTCOME_LABELS,
  ASSET_LABELS,
  CLOUD_ASSET_DESCRIPTIONS,
  CLOUD_ASSET_LABELS,
  STORED_ASSET_LABELS,
  UNSUPPORTED_ASSET_REASONS,
} from '../../utils/labels';
import { canRetryJob, jobStatusText } from '../files/acquisitionJobText';
import { checkFailureText } from '../files/acquisitionText';
import { OpenedExports } from '../files/OpenedExports';
import { Badge, type BadgeTone } from '../ui/Badge';
import { Button } from '../ui/Button';
import { AcquisitionDialog } from './AcquisitionDialog';

const CLOUD_TONES: Record<CloudAssetState, BadgeTone> = {
  not_checked: 'neutral',
  available: 'success',
  processing: 'pending',
  requires_mapping: 'warning',
  enrichment_import: 'info',
  manual_export: 'info',
  unsupported: 'neutral',
  denied: 'danger',
  failed: 'warning',
  unknown: 'neutral',
  not_linked: 'neutral',
};
const STORED_TONES: Record<StoredAssetState, BadgeTone> = {
  stored: 'success',
  not_stored: 'neutral',
  incomplete: 'pending',
  invalid: 'danger',
  disabled: 'neutral',
  not_ready: 'neutral',
  hidden: 'neutral',
  unsupported: 'neutral',
};

function explanationOf(row: AssetRow): string | null {
  if (row.key === 'scene_video' || row.key === 'camera_calibration') return UNSUPPORTED_ASSET_REASONS[row.key];
  return row.storage === 'stored' ? null : CLOUD_ASSET_DESCRIPTIONS[row.cloud];
}

interface RecordingResearchDataProps {
  dataset: StudyDataset;
  recording: Recording;
  /** אזהרה לפני יציאה מהחלונית עם טופס שלא נשמר. */
  guard: (action: () => void) => void;
}

/** נתוני המחקר של הקלטה: לכל נתון – מה ידוע על המקור ב-Pupil Cloud, ומה שמור במערכת. */
export function RecordingResearchData({ dataset, recording, guard }: RecordingResearchDataProps) {
  const { snapshot, canStore } = useResearchFiles();
  const canSeeRawFiles = useCanSeeRawFiles();
  const { isOffered, checks, isChecking, checkFailure, checkRecordings, jobs, retry, isRunning } = useDataAcquisition();
  const openFileCenter = useOpenFileCenter();
  const { openForMeasurement, busy, opened } = useOpenForMeasurement();
  const [dialog, setDialog] = useState<'all' | 'missing' | null>(null);
  const check = checks.get(recording.id) ?? null;
  const rows = assessRecordingAssets(recording, { snapshot, canSeeRawFiles, check });
  const job = jobs.find((entry) => entry.recordingId === recording.id);
  const isActive = job !== undefined && job.status !== 'finished';
  const [enrichment] = snapshot === null ? [] : enrichmentsOfRecording(snapshot, recording.id);
  const history = acquisitionsOfRecording(snapshot, recording.id).slice(0, 5);
  const canPull = isOffered && snapshot !== null && canStore('eye_tracking') && recording.pupilCloudId !== null;
  const stored = snapshot === null ? new Set() : storedKindsOf(snapshot, recording.id);
  const missing = snapshot === null ? 0 : defaultAcquisitionKinds(snapshot).filter((kind) => !stored.has(kind)).length;

  return (
    <div className="space-y-3">
      {isOffered && recording.pupilCloudId !== null ? (
        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            icon={<SearchCheck size={15} aria-hidden="true" />}
            disabled={isChecking}
            onClick={() => void checkRecordings([recording])}
          >
            {isChecking ? 'בודק ב-Pupil Cloud…' : 'בדיקת נתונים זמינים בענן'}
          </Button>
          {canPull ? (
            <>
              <Button
                size="sm"
                variant="primary"
                icon={<CloudDownload size={15} aria-hidden="true" />}
                disabled={isActive}
                onClick={() => {
                  setDialog('all');
                }}
              >
                משיכת נתונים
              </Button>
              <Button
                size="sm"
                disabled={isActive || missing === 0}
                onClick={() => {
                  setDialog('missing');
                }}
              >
                משיכת נתונים חסרים
              </Button>
            </>
          ) : null}
        </div>
      ) : null}
      {isOffered && recording.pupilCloudId !== null && !canPull ? (
        <p className="text-sm text-ink-2">
          {snapshot === null
            ? 'מאגר הקבצים אינו זמין, ולכן אי אפשר למשוך נתונים.'
            : 'שמירת נתוני מעקב גולמיים כבויה במחקר, ולכן אי אפשר למשוך נתונים. מנהל/ת המחקר מפעיל/ה אותה ב-SQL Editor.'}
        </p>
      ) : null}
      {!isOffered ? <p className="text-sm text-ink-2">משיכה מ-Pupil Cloud אינה זמינה לתפקיד שלך או בסביבה זו.</p> : null}
      {checkFailure === null ? null : (
        <p role="alert" className="text-sm text-danger-ink">
          {checkFailureText(checkFailure)}
        </p>
      )}
      {check === null ? null : <p className="text-xs text-ink-2">{`נבדק ב-Pupil Cloud: ${formatDateTime(check.checkedAt)}`}</p>}
      {job === undefined ? null : (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-line bg-surface-sunken px-3 py-2 text-sm">
          <p role="status" className="min-w-0 flex-1 text-ink">
            {jobStatusText(job)}
          </p>
          {canRetryJob(job) ? (
            <Button
              size="sm"
              disabled={isRunning}
              icon={<RotateCw size={15} aria-hidden="true" />}
              onClick={() => {
                retry(job.id);
              }}
            >
              ניסיון חוזר
            </Button>
          ) : null}
        </div>
      )}

      <ul aria-label={`נתוני המחקר של ${recording.id}`} className="divide-y divide-line rounded-md border border-line">
        {rows.map((row) => {
          const explanation = explanationOf(row);
          const { file } = row;
          return (
            <li key={row.key} className="space-y-1.5 px-3 py-2.5 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
                <span className="font-medium text-ink">{ASSET_LABELS[row.key]}</span>
                <span className="flex flex-wrap gap-1.5">
                  <Badge tone={CLOUD_TONES[row.cloud]} dot>
                    {`מקור: ${CLOUD_ASSET_LABELS[row.cloud]}`}
                  </Badge>
                  <Badge tone={STORED_TONES[row.storage]} dot>
                    {`אחסון: ${STORED_ASSET_LABELS[row.storage]}`}
                  </Badge>
                </span>
              </div>
              {explanation === null ? null : <p className="text-xs leading-relaxed text-ink-2">{explanation}</p>}
              {file === null ? null : (
                <div className="flex flex-wrap gap-2">
                  <Button
                    size="sm"
                    variant="ghost"
                    icon={<FileSearch size={15} aria-hidden="true" />}
                    aria-label={`פתיחת קובץ: ${ASSET_LABELS[row.key]}`}
                    onClick={() => {
                      guard(() => {
                        openFileCenter({ recordingId: recording.id }, file.id);
                      });
                    }}
                  >
                    פתיחת קובץ
                  </Button>
                  {row.key === 'mapped_fixations' && enrichment !== undefined ? (
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={busy}
                      icon={<ScanEye size={15} aria-hidden="true" />}
                      onClick={() => {
                        guard(() => void openForMeasurement(enrichment, { recordingId: recording.id }));
                      }}
                    >
                      צפייה בפיקסציות
                    </Button>
                  ) : null}
                </div>
              )}
            </li>
          );
        })}
      </ul>
      <OpenedExports opened={opened} busy={busy} />
      <Button
        size="sm"
        icon={<FolderArchive size={15} aria-hidden="true" />}
        onClick={() => {
          guard(() => {
            openFileCenter({ recordingId: recording.id });
          });
        }}
      >
        פתיחה במרכז הקבצים
      </Button>
      {history.length === 0 ? null : (
        <div>
          <h4 className="text-xs font-semibold text-ink-2">משיכות קודמות</h4>
          <ul className="mt-1 space-y-0.5 text-xs text-ink-2">
            {history.map((entry) => (
              <li key={entry.id}>
                {`${formatDateTime(entry.acquiredAt)} · ${ACQUISITION_OUTCOME_LABELS[entry.outcome]} · ${formatCount(entry.storedCount, 'נשמר קובץ אחד', 'קבצים נשמרו')}`}
              </li>
            ))}
          </ul>
        </div>
      )}
      {dialog !== null && snapshot !== null ? (
        <AcquisitionDialog
          dataset={dataset}
          snapshot={snapshot}
          recordings={[recording]}
          allowRefresh={dialog === 'all'}
          onClose={() => {
            setDialog(null);
          }}
        />
      ) : null}
    </div>
  );
}
