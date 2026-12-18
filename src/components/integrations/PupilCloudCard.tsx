import { CloudDownload, Eye, KeyRound, PlugZap, RefreshCw, ScanSearch } from 'lucide-react';
import { useCallback, useEffect, useId, useMemo, useState, type ReactNode } from 'react';
import { usePupilCloud } from '../../hooks/usePupilCloud';
import { useSaveAction } from '../../hooks/useSaveAction';
import { useStudyData } from '../../hooks/useStudyData';
import { useCanEdit } from '../../hooks/useWorkspace';
import type {
  PupilCloudConnection,
  PupilCloudFailure,
  PupilCloudRecordingCandidate,
  PupilCloudStatus,
  SyncDecision,
} from '../../models';
import { toPupilCloudFailure } from '../../repositories';
import {
  buildSyncChanges,
  buildSyncPreview,
  countByCategory,
  countCloudLinks,
  listApprovedKeys,
  PUPIL_CLOUD_STUDY_LABEL,
  SYNC_PREVIEW_CATEGORIES,
} from '../../services/pupilCloudSync';
import { formatClockTime, formatDateTime, formatNumber, MISSING_VALUE } from '../../utils/format';
import {
  PUPIL_CLOUD_CONNECTION_LABELS,
  PUPIL_CLOUD_FAILURE_MESSAGES,
  PUPIL_CLOUD_WORKSPACE_LABELS,
  SYNC_PREVIEW_CATEGORY_LABELS,
} from '../../utils/labels';
import { Badge, type BadgeTone } from '../ui/Badge';
import { Button } from '../ui/Button';
import { Card } from '../ui/Card';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { LtrText } from '../ui/LtrText';
import { SyncPreviewDialog } from './SyncPreviewDialog';

const CONNECTION_TONES: Record<PupilCloudConnection, BadgeTone> = {
  not_configured: 'neutral',
  simulated: 'warning',
  connected: 'success',
  unavailable: 'danger',
  unauthorized: 'danger',
};

type Loadable<T> =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'ready'; value: T }
  | { status: 'error'; failure: PupilCloudFailure };

/** הודעה שמוצגת לאחר פעולה. אינה מצטטת את השרת ואינה מדווחת הצלחה שלא התרחשה. */
type Notice = { tone: 'info' | 'success' | 'error'; text: string } | null;

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <dt className="text-ink-2">{label}</dt>
      <dd className="min-w-0 text-ink">{children}</dd>
    </>
  );
}

/**
 * כרטיס השילוב עם Pupil Labs (Pupil Cloud): מצב החיבור, ההגדרה והפעולות. כל עוד השירות
 * בצד השרת לא הוגדר, מוצג מצב "לא הוגדר" והפעולות מושבתות. במצב הדגמה הפעולות פועלות
 * מול רשימה סינתטית ומסומנות ככאלה; "מחובר" אינו מוצג לעולם ללא בדיקה אמיתית.
 */
export function PupilCloudCard() {
  const gateway = usePupilCloud();
  const { dataset } = useStudyData();
  const canEdit = useCanEdit();
  const { save, failure: syncFailure, clearFailure, isBusy } = useSaveAction();
  const noticeId = useId();

  const [status, setStatus] = useState<Loadable<PupilCloudStatus>>({ status: 'loading' });
  const [isChecking, setIsChecking] = useState(false);
  const [listing, setListing] = useState<Loadable<PupilCloudRecordingCandidate[]>>({
    status: 'idle',
  });
  const [decisions, setDecisions] = useState<ReadonlyMap<string, SyncDecision>>(new Map());
  const [isPreviewOpen, setIsPreviewOpen] = useState(false);
  const [isConfirming, setIsConfirming] = useState(false);
  const [isPreviewOutdated, setIsPreviewOutdated] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);

  const loadStatus = useCallback(() => {
    gateway.getStatus().then(
      (value) => {
        setStatus({ status: 'ready', value });
      },
      (error: unknown) => {
        setStatus({ status: 'error', failure: toPupilCloudFailure(error) });
      },
    );
  }, [gateway]);

  useEffect(() => {
    loadStatus();
  }, [loadStatus]);

  const candidates = listing.status === 'ready' ? listing.value : null;
  const preview = useMemo(
    () => (dataset && candidates ? buildSyncPreview(dataset, candidates) : []),
    [dataset, candidates],
  );
  const approvedKeys = useMemo(() => listApprovedKeys(preview, decisions), [preview, decisions]);
  const links = dataset ? countCloudLinks(dataset) : null;

  const current = status.status === 'ready' ? status.value : null;
  const isSimulated = gateway.mode === 'demo';
  const isConfigured = current !== null && current.connection !== 'not_configured';
  const isWorking = isChecking || listing.status === 'loading' || isBusy;
  const actionsDisabled = !isConfigured || isWorking;

  const checkConnection = () => {
    setIsChecking(true);
    setNotice(null);
    gateway.checkConnection().then(
      (value) => {
        setStatus({ status: 'ready', value });
        setNotice({
          tone: 'info',
          text:
            value.connection === 'simulated'
              ? 'בדיקה מדומה של מצב ההדגמה הושלמה. לא בוצעה פנייה ל-Pupil Cloud.'
              : `תוצאת הבדיקה: ${PUPIL_CLOUD_CONNECTION_LABELS[value.connection]}.`,
        });
        setIsChecking(false);
      },
      (error: unknown) => {
        setNotice({ tone: 'error', text: PUPIL_CLOUD_FAILURE_MESSAGES[toPupilCloudFailure(error)] });
        setIsChecking(false);
      },
    );
  };

  const searchRecordings = (openPreview: boolean) => {
    setListing({ status: 'loading' });
    setNotice(null);
    setIsPreviewOutdated(false);
    clearFailure();
    gateway.listRecordings().then(
      (value) => {
        setListing({ status: 'ready', value });
        setDecisions(new Map());
        if (openPreview) setIsPreviewOpen(true);
      },
      (error: unknown) => {
        const failure = toPupilCloudFailure(error);
        setListing({ status: 'error', failure });
        setNotice({ tone: 'error', text: PUPIL_CLOUD_FAILURE_MESSAGES[failure] });
      },
    );
  };

  const decide = (key: string, decision: SyncDecision | null) => {
    setDecisions((previous) => {
      const next = new Map(previous);
      if (decision === null) next.delete(key);
      else next.set(key, decision);
      return next;
    });
  };

  const synchronize = () => {
    setIsConfirming(false);
    if (!dataset || !candidates) return;
    const plan = buildSyncChanges(dataset, candidates, approvedKeys);
    if (!plan.ok) {
      if (plan.reason === 'preview_outdated') setIsPreviewOutdated(true);
      return;
    }
    void save(
      plan.changes,
      `נוספו ${formatNumber(plan.recordingIds.length)} הפניות להקלטות מ-Pupil Cloud`,
    ).then(async (outcome) => {
      if (!outcome.ok) return;
      setDecisions(new Map());
      setIsPreviewOpen(false);
      setNotice({
        tone: 'success',
        text: `נשמרו ${formatNumber(plan.recordingIds.length)} הפניות חדשות להקלטות. בקרת האיכות שלהן טרם בוצעה.`,
      });
      // תיעוד הסנכרון בשער. ההפניות כבר נשמרו במחקר גם אם התיעוד נכשל.
      await gateway.recordSynchronization(plan.cloudIds).catch(() => undefined);
      loadStatus();
    });
  };

  const summary = candidates ? countByCategory(preview) : null;

  return (
    <Card
      headingId="pupil-cloud-heading"
      title={<LtrText>Pupil Labs · Pupil Cloud</LtrText>}
      description="שיוך הקלטות מעקב העיניים מ-Pupil Cloud לנבדקים, למפגשים ולתנאי הניסוי."
      icon={<PlugZap size={18} aria-hidden="true" />}
      actions={
        current ? (
          <Badge tone={CONNECTION_TONES[current.connection]} dot>
            {PUPIL_CLOUD_CONNECTION_LABELS[current.connection]}
          </Badge>
        ) : null
      }
    >
      <div className="space-y-5">
        {status.status === 'loading' ? (
          <p className="text-sm text-ink-2" role="status">
            טוען את מצב החיבור…
          </p>
        ) : status.status === 'error' ? (
          <p role="alert" className="text-sm text-danger-ink">
            {PUPIL_CLOUD_FAILURE_MESSAGES[status.failure]}
          </p>
        ) : null}

        {current?.connection === 'not_configured' ? (
          <div
            id={noticeId}
            className="rounded-md border border-line bg-surface-sunken px-3 py-2.5 text-sm leading-relaxed text-ink-2"
          >
            <p className="font-medium text-ink">החיבור ל-Pupil Cloud טרם הוגדר.</p>
            <p className="mt-1">
              החיבור יפעל דרך שירות מאובטח בצד השרת (Supabase Edge Function), לאחר סקירת האבטחה
              והאתיקה. עד אז הפעולות מושבתות, ולא נשלחת אף בקשה ל-Pupil Cloud.
            </p>
          </div>
        ) : null}
        {isSimulated ? (
          <div
            id={noticeId}
            className="rounded-md border border-warning-line bg-warning-soft px-3 py-2.5 text-sm leading-relaxed text-warning-ink"
          >
            מצב הדגמה: הפעולות פועלות מול רשימת הקלטות סינתטית שנבנית מנתוני ההדגמה. אין חיבור
            ל-Pupil Cloud, והמצב אינו מוצג כ"מחובר".
          </div>
        ) : null}

        <dl className="grid grid-cols-1 gap-x-6 gap-y-2.5 text-sm sm:grid-cols-[minmax(11rem,auto)_1fr]">
          <Row label="מצב החיבור">
            {current ? PUPIL_CLOUD_CONNECTION_LABELS[current.connection] : MISSING_VALUE}
          </Row>
          <Row label="מחקר מורשה">
            <LtrText>{PUPIL_CLOUD_STUDY_LABEL}</LtrText>
          </Row>
          <Row label="הגדרת סביבת העבודה">
            {current ? PUPIL_CLOUD_WORKSPACE_LABELS[current.workspace] : MISSING_VALUE}
          </Row>
          <Row label="סנכרון אחרון">
            {current?.lastSyncedAt ? (
              <LtrText>{formatDateTime(current.lastSyncedAt)}</LtrText>
            ) : (
              'לא בוצע'
            )}
          </Row>
          <Row label="הקלטות מקושרות">
            {links ? formatNumber(links.linked) : MISSING_VALUE}
          </Row>
          <Row label="הקלטות לא מקושרות">
            {links ? formatNumber(links.unlinked) : MISSING_VALUE}
          </Row>
        </dl>
        <p className="text-xs leading-relaxed text-ink-3">
          המספרים מתייחסים להפניות להקלטות שבמחקר: הפניה מקושרת היא הפניה שמזהה Pupil Cloud שלה
          תועד.
        </p>

        <div className="flex flex-wrap gap-2">
          <Button
            icon={<RefreshCw size={16} aria-hidden="true" />}
            disabled={actionsDisabled}
            aria-describedby={isConfigured ? undefined : noticeId}
            aria-busy={isChecking}
            onClick={checkConnection}
          >
            בדיקת חיבור
          </Button>
          <Button
            icon={<ScanSearch size={16} aria-hidden="true" />}
            disabled={actionsDisabled}
            aria-describedby={isConfigured ? undefined : noticeId}
            aria-busy={listing.status === 'loading'}
            onClick={() => {
              searchRecordings(false);
            }}
          >
            חיפוש הקלטות חדשות
          </Button>
          <Button
            icon={<Eye size={16} aria-hidden="true" />}
            disabled={actionsDisabled}
            aria-describedby={isConfigured ? undefined : noticeId}
            onClick={() => {
              if (candidates) setIsPreviewOpen(true);
              else searchRecordings(true);
            }}
          >
            תצוגה מקדימה
          </Button>
          {canEdit ? (
            <Button
              variant="primary"
              icon={<CloudDownload size={16} aria-hidden="true" />}
              disabled={actionsDisabled || approvedKeys.length === 0}
              aria-describedby={isConfigured ? undefined : noticeId}
              onClick={() => {
                setIsConfirming(true);
              }}
            >
              סנכרון הקלטות
            </Button>
          ) : null}
        </div>
        {isConfigured && canEdit && approvedKeys.length === 0 ? (
          <p className="text-xs text-ink-3">
            הסנכרון שומר רק הקלטות שאושרו בנפרד בתצוגה המקדימה. שיוך אינו נעשה אוטומטית.
          </p>
        ) : null}

        <div aria-live="polite">
          {listing.status === 'loading' ? (
            <p className="text-sm text-ink-2">מחפש הקלטות…</p>
          ) : isChecking ? (
            <p className="text-sm text-ink-2">בודק את החיבור…</p>
          ) : null}
          {summary && listing.status === 'ready' ? (
            <p className="text-sm text-ink-2">
              נמצאו {formatNumber(preview.length)} הקלטות
              {preview.length > 0
                ? `: ${SYNC_PREVIEW_CATEGORIES.filter((category) => summary[category] > 0)
                    .map(
                      (category) =>
                        `${SYNC_PREVIEW_CATEGORY_LABELS[category]} ${formatNumber(summary[category])}`,
                    )
                    .join(', ')}`
                : ''}
              .
            </p>
          ) : null}
        </div>
        {notice ? (
          <p
            role={notice.tone === 'error' ? 'alert' : 'status'}
            className={
              notice.tone === 'error'
                ? 'text-sm text-danger-ink'
                : notice.tone === 'success'
                  ? 'text-sm text-success-ink'
                  : 'text-sm text-ink-2'
            }
          >
            {notice.text}
            {current?.checkedAt && notice.tone === 'info' ? (
              <>
                {' '}
                (<LtrText>{formatClockTime(current.checkedAt)}</LtrText>)
              </>
            ) : null}
          </p>
        ) : null}

        <p className="flex items-start gap-2 border-t border-line pt-4 text-xs leading-relaxed text-ink-3">
          <KeyRound size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
          <span>
            אסימון הגישה ל-Pupil Cloud אינו מוזן בממשק זה ואינו נשמר בדפדפן. הדפדפן אינו פונה
            ל-Pupil Cloud ישירות; החיבור החי יעבור דרך שירות בצד השרת בלבד.
          </span>
        </p>
      </div>

      {isPreviewOpen && dataset && candidates ? (
        <SyncPreviewDialog
          items={preview}
          dataset={dataset}
          decisions={decisions}
          onDecide={decide}
          canDecide={canEdit}
          isSimulated={isSimulated}
          approvedCount={approvedKeys.length}
          onSync={() => {
            setIsConfirming(true);
          }}
          isSyncing={isBusy}
          syncFailure={syncFailure}
          isOutdated={isPreviewOutdated}
          onRefresh={() => {
            searchRecordings(true);
          }}
          onClose={() => {
            setIsPreviewOpen(false);
          }}
        />
      ) : null}

      {isConfirming ? (
        <ConfirmDialog
          title="סנכרון ההקלטות שאושרו"
          confirmLabel={`שמירת ${formatNumber(approvedKeys.length)} הפניות`}
          onCancel={() => {
            setIsConfirming(false);
          }}
          onConfirm={synchronize}
        >
          {`ייווצרו ${formatNumber(approvedKeys.length)} הפניות חדשות להקלטות, כל אחת לנבדק, למפגש ולתנאי שאושרו. ההקלטות יסומנו כזמינות וטרם נבדקו בבקרת איכות. רשומות קיימות אינן משתנות.`}
        </ConfirmDialog>
      ) : null}
    </Card>
  );
}
