import {
  CircleAlert,
  CircleCheck,
  Cloud,
  CloudOff,
  RefreshCw,
  type LucideIcon,
} from 'lucide-react';
import { useStudyData } from '../../hooks/useStudyData';
import type { SyncStatus } from '../../models';
import { cn } from '../../utils/cn';
import { formatClockTime } from '../../utils/format';
import { SYNC_STATUS_LABELS } from '../../utils/labels';

/** לכל מצב סמל בצורה שונה, כך שהמצב אינו מועבר בצבע בלבד. */
const STATUS_ICONS: Record<SyncStatus, LucideIcon> = {
  connected: Cloud,
  syncing: RefreshCw,
  saved: CircleCheck,
  save_error: CircleAlert,
  offline: CloudOff,
};

const STATUS_TONES: Record<SyncStatus, string> = {
  connected: 'text-ink-2',
  syncing: 'text-ink-2',
  saved: 'text-success-ink',
  save_error: 'text-danger-ink',
  offline: 'text-danger-ink',
};

/**
 * מצב החיבור למסד הנתונים המשותף: מחובר, מסנכרן, נשמר בהצלחה, שגיאה בשמירה או
 * אין חיבור; מועד הסנכרון האחרון; ורענון ידני. "נשמר בהצלחה" מוצג רק לאחר שמסד
 * הנתונים אישר את השמירה.
 */
export function SyncIndicator() {
  const { storage, sync, refresh, isBusy } = useStudyData();
  if (storage !== 'shared') return null;

  const Icon = STATUS_ICONS[sync.status];
  const label = SYNC_STATUS_LABELS[sync.status];
  const lastSynced = sync.lastSyncedAt ? formatClockTime(sync.lastSyncedAt) : null;
  const isSyncing = sync.status === 'syncing';

  return (
    <div className="flex shrink-0 items-center gap-1">
      <p
        role="status"
        aria-live="polite"
        className={cn(
          'inline-flex h-8 items-center gap-1.5 rounded-md border border-line px-2 text-xs',
          STATUS_TONES[sync.status],
        )}
        title={lastSynced ? `סנכרון אחרון: ${lastSynced}` : undefined}
      >
        <Icon size={14} aria-hidden="true" />
        <span className="sr-only sm:not-sr-only">{label}</span>
        {lastSynced ? (
          // קוראי מסך: "סנכרון אחרון" והשעה תמיד. תצוגה: השעה מרוחב בינוני, המילים ממסך רחב.
          <span className="sr-only md:not-sr-only md:text-ink-3">
            <span className="sr-only">, </span>
            <span aria-hidden="true">{' · '}</span>
            <span className="sr-only xl:not-sr-only">סנכרון אחרון </span>
            <span dir="ltr">{lastSynced}</span>
          </span>
        ) : null}
      </p>
      <button
        type="button"
        onClick={() => {
          void refresh();
        }}
        disabled={isSyncing || isBusy}
        aria-label="רענון הנתונים ממסד הנתונים"
        title="רענון הנתונים ממסד הנתונים"
        className="inline-flex size-10 shrink-0 items-center justify-center rounded-md text-ink-2 transition-colors duration-150 hover:bg-surface-hover hover:text-ink disabled:text-ink-3"
      >
        <RefreshCw size={17} aria-hidden="true" />
      </button>
    </div>
  );
}
