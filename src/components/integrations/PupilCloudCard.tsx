import { CloudDownload, Eye, KeyRound, PlugZap, RefreshCw, ScanSearch } from 'lucide-react';
import { useCallback, useEffect, useId, useMemo, useState, type ReactNode } from 'react';
import { usePupilCloud } from '../../hooks/usePupilCloud';
import { useSaveAction } from '../../hooks/useSaveAction';
import { useStudyData } from '../../hooks/useStudyData';
import { useCapabilities } from '../../hooks/useWorkspace';
import type {
  PupilCheckOutcome,
  PupilCloudConnection,
  PupilCloudFailure,
  PupilCloudRecordingCandidate,
  PupilCloudStatus,
  StageState,
  SyncDecision,
} from '../../models';
import { PUPIL_CONNECTION_CHECKS, toPupilCloudFailure } from '../../repositories';
import {
  buildSyncChanges,
  buildSyncPreview,
  countByCategory,
  countCloudLinks,
  listApprovedKeys,
  PUPIL_CLOUD_PROJECT_NAME,
  SYNC_PREVIEW_CATEGORIES,
} from '../../services/pupilCloudSync';
import { formatClockTime, formatDateTime, formatNumber, MISSING_VALUE } from '../../utils/format';
import {
  PUPIL_CHECK_OUTCOME_LABELS,
  PUPIL_CLOUD_CONNECTION_LABELS,
  PUPIL_CLOUD_FAILURE_MESSAGES,
  PUPIL_CONNECTION_CHECK_LABELS,
  PUPIL_CONNECTION_REASON_MESSAGES,
  SYNC_PREVIEW_CATEGORY_LABELS,
} from '../../utils/labels';
import { Badge, type BadgeTone } from '../ui/Badge';
import { Button } from '../ui/Button';
import { Card } from '../ui/Card';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { LtrText } from '../ui/LtrText';
import { StageMarker } from '../workflow/StageMarker';
import { SyncPreviewDialog } from './SyncPreviewDialog';

const CONNECTION_TONES: Record<PupilCloudConnection | 'checking', BadgeTone> = {
  not_checked: 'neutral',
  not_configured: 'neutral',
  checking: 'info',
  simulated: 'warning',
  connected: 'success',
  partial: 'info',
  unauthorized: 'danger',
  project_not_verified: 'danger',
  error: 'danger',
};

/** שלב בבדיקה מוצג בצורה ובמילים, לא בצבע בלבד. */
const CHECK_MARKERS: Record<PupilCheckOutcome, StageState> = {
  passed: 'done',
  failed: 'issue',
  incomplete: 'todo',
  not_run: 'none',
};

/** האם פרויקט המחקר אומת, לפי הבדיקה האחרונה. */
function projectVerification(status: PupilCloudStatus | null, isSimulated: boolean): string {
  if (isSimulated) return 'סימולציה בנתונים סינתטיים – ללא בדיקה מול Pupil Cloud';
  const outcome = status?.checks?.project ?? 'not_run';
  if (outcome === 'passed') return 'אומת בצד השרת';
  if (outcome === 'failed') return 'לא אומת';
  if (outcome === 'incomplete') return 'האימות לא הושלם';
  return 'טרם אומת';
}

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
 * כרטיס השילוב עם Pupil Labs (Pupil Cloud): מצב החיבור, פרויקט המחקר והפעולות.
 *
 * - הדגמה: הפעולות פועלות מול רשימה סינתטית ומסומנות ככאלה.
 * - מסד נתונים: בדיקת חיבור בלבד, למנהלי המחקר, דרך השירות בצד השרת. גילוי הקלטות
 *   וסנכרון אינם פעילים בשלב זה.
 * "מחובר" מוצג רק כאשר השירות בצד השרת אימת גם את פרויקט המחקר.
 */
export function PupilCloudCard() {
  const gateway = usePupilCloud();
  const { dataset } = useStudyData();
  const { canEdit, canTestIntegrations } = useCapabilities();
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
  const isWorking = isChecking || listing.status === 'loading' || isBusy;
  const canCheck = gateway.features.connectionTest && canTestIntegrations;
  const canDiscover =
    gateway.features.discovery && current !== null && current.connection !== 'not_configured';
  const checkDisabled = !canCheck || isWorking;
  const discoveryDisabled = !canDiscover || isWorking;
  const shownConnection = isChecking ? 'checking' : current?.connection;
  const reasonText = current?.reason ? PUPIL_CONNECTION_REASON_MESSAGES[current.reason] : null;

  const checkConnection = () => {
    setIsChecking(true);
    setNotice(null);
    gateway.checkConnection().then(
      (value) => {
        setStatus({ status: 'ready', value });
        const retry =
          value.retryAfterSeconds !== null
            ? ` אפשר לנסות שוב בעוד ${formatNumber(value.retryAfterSeconds)} שניות.`
            : '';
        // ב"טרם הוגדר" ההסבר מוצג בתיבת ההגדרה, ולכן אינו חוזר כאן.
        const explanation =
          value.reason && value.connection !== 'not_configured'
            ? ` ${PUPIL_CONNECTION_REASON_MESSAGES[value.reason]}`
            : '';
        setNotice({
          tone: value.connection === 'connected' ? 'success' : 'info',
          text:
            value.connection === 'simulated'
              ? 'בדיקה מדומה של מצב ההדגמה הושלמה. לא בוצעה פנייה ל-Pupil Cloud.'
              : value.connection === 'connected'
                ? 'תוצאת הבדיקה: מחובר. אסימון הגישה, סביבת העבודה ופרויקט המחקר אומתו בצד השרת.'
                : `תוצאת הבדיקה: ${PUPIL_CLOUD_CONNECTION_LABELS[value.connection]}.${explanation}${retry}`,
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
        shownConnection ? (
          <Badge tone={CONNECTION_TONES[shownConnection]} dot>
            {PUPIL_CLOUD_CONNECTION_LABELS[shownConnection]}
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
            {reasonText ? <p className="mt-1">{reasonText}</p> : null}
            <p className="mt-1">
              החיבור פועל דרך שירות מאובטח בצד השרת (Supabase Edge Function) בלבד, ומופעל
              לאחר סקירת האבטחה והאתיקה. עד אז לא נשלחת אף בקשה ל-Pupil Cloud.
            </p>
          </div>
        ) : null}
        {!isSimulated && current?.connection !== 'not_configured' ? (
          <div
            id={noticeId}
            className="rounded-md border border-line bg-surface-sunken px-3 py-2.5 text-sm leading-relaxed text-ink-2"
          >
            <p>
              הבדיקה מתבצעת בשירות בצד השרת: היא מאמתת את אסימון הגישה, את סביבת העבודה ואת
              פרויקט המחקר, ואינה מורידה הקלטות או נתונים.
              {canCheck ? '' : ' בדיקת החיבור זמינה למנהלי המחקר בלבד.'}
            </p>
            {gateway.features.discovery ? null : (
              <p className="mt-1">{PUPIL_CLOUD_FAILURE_MESSAGES.not_enabled}</p>
            )}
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
            {shownConnection ? PUPIL_CLOUD_CONNECTION_LABELS[shownConnection] : MISSING_VALUE}
          </Row>
          <Row label="פרויקט מחקר">
            <LtrText>{PUPIL_CLOUD_PROJECT_NAME}</LtrText>
          </Row>
          <Row label="אימות הפרויקט">{projectVerification(current, isSimulated)}</Row>
          {isSimulated ? null : (
            <Row label="הקלטות בפרויקט">
              {current && current.projectRecordingCount !== null
                ? formatNumber(current.projectRecordingCount)
                : MISSING_VALUE}
            </Row>
          )}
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
          ההקלטות המקושרות והלא מקושרות הן הפניות להקלטות שבמחקר: הפניה מקושרת היא הפניה שמזהה
          Pupil Cloud שלה תועד. מספר ההקלטות בפרויקט מתקבל מבדיקת החיבור בלבד.
        </p>

        {current?.checks && !isSimulated ? (
          <section aria-labelledby={`${noticeId}-checks`}>
            <h3 id={`${noticeId}-checks`} className="text-sm font-medium text-ink">
              שלבי הבדיקה האחרונה
            </h3>
            <ul className="mt-2 grid grid-cols-1 gap-x-6 gap-y-1.5 text-sm sm:grid-cols-2">
              {PUPIL_CONNECTION_CHECKS.map((check) => {
                const outcome = current.checks?.[check] ?? 'not_run';
                return (
                  <li key={check} className="flex items-center gap-2">
                    <StageMarker state={CHECK_MARKERS[outcome]} />
                    <span className="text-ink">{PUPIL_CONNECTION_CHECK_LABELS[check]}</span>
                    <span className="text-ink-2">– {PUPIL_CHECK_OUTCOME_LABELS[outcome]}</span>
                  </li>
                );
              })}
            </ul>
          </section>
        ) : null}

        <div className="flex flex-wrap gap-2">
          <Button
            icon={<RefreshCw size={16} aria-hidden="true" />}
            disabled={checkDisabled}
            aria-describedby={canCheck ? undefined : noticeId}
            aria-busy={isChecking}
            onClick={checkConnection}
          >
            בדיקת חיבור
          </Button>
          <Button
            icon={<ScanSearch size={16} aria-hidden="true" />}
            disabled={discoveryDisabled}
            aria-describedby={canDiscover ? undefined : noticeId}
            aria-busy={listing.status === 'loading'}
            onClick={() => {
              searchRecordings(false);
            }}
          >
            חיפוש הקלטות חדשות
          </Button>
          <Button
            icon={<Eye size={16} aria-hidden="true" />}
            disabled={discoveryDisabled}
            aria-describedby={canDiscover ? undefined : noticeId}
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
              disabled={discoveryDisabled || approvedKeys.length === 0}
              aria-describedby={canDiscover ? undefined : noticeId}
              onClick={() => {
                setIsConfirming(true);
              }}
            >
              סנכרון הקלטות
            </Button>
          ) : null}
        </div>
        {canDiscover && canEdit && approvedKeys.length === 0 ? (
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
            {current?.checkedAt && notice.tone !== 'error' ? (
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
            אסימון הגישה ל-Pupil Cloud אינו מוזן בממשק זה ואינו נשמר בדפדפן. סביבת העבודה
            ופרויקט המחקר מוגדרים בצד השרת בלבד, והדפדפן אינו פונה ל-Pupil Cloud ישירות.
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
