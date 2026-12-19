import { CloudDownload, KeyRound, PlugZap, RefreshCw, RotateCw, ScanSearch } from 'lucide-react';
import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { usePupilCloud } from '../../hooks/usePupilCloud';
import { useSaveAction } from '../../hooks/useSaveAction';
import { useStudyData } from '../../hooks/useStudyData';
import { useCapabilities, useWorkspace } from '../../hooks/useWorkspace';
import type {
  DiscoveryProgress,
  OnboardingDecisions,
  PupilCheckOutcome,
  PupilCloudConnection,
  PupilCloudFailure,
  PupilCloudStatus,
  PupilServiceReason,
  RecordingDiscovery,
  StageState,
} from '../../models';
import {
  PUPIL_CONNECTION_CHECKS,
  toPupilCloudFailure,
  toPupilServiceReason,
} from '../../repositories';
import {
  buildOnboardingChanges,
  buildOnboardingPlan,
  buildSyncBatches,
  countUnclassifiedRecordings,
  EMPTY_ONBOARDING_DECISIONS,
  PUPIL_CLOUD_PROJECT_NAME,
} from '../../services/pupilCloudSync';
import { runServerSync, type SyncRunState } from '../../services/recordingSyncRun';
import { formatClockTime, formatDateTime, formatNumber, MISSING_VALUE } from '../../utils/format';
import {
  DISCOVERY_STOP_LABELS,
  PUPIL_CHECK_OUTCOME_LABELS,
  PUPIL_CLOUD_CONNECTION_LABELS,
  PUPIL_CLOUD_FAILURE_MESSAGES,
  PUPIL_CONNECTION_CHECK_LABELS,
  PUPIL_CONNECTION_REASON_MESSAGES,
  PUPIL_SERVICE_REASON_MESSAGES,
  SYNC_STATUS_LABELS,
} from '../../utils/labels';
import { Badge, type BadgeTone } from '../ui/Badge';
import { Button } from '../ui/Button';
import { Card } from '../ui/Card';
import { LtrText } from '../ui/LtrText';
import { Meter } from '../ui/Meter';
import { StageMarker } from '../workflow/StageMarker';
import { IntegrationCounters } from './IntegrationCounters';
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
  | { status: 'loading' }
  | { status: 'ready'; value: T }
  | { status: 'error'; failure: PupilCloudFailure };

type DiscoveryState =
  | { status: 'idle' }
  | { status: 'running'; progress: DiscoveryProgress }
  | { status: 'ready'; value: RecordingDiscovery }
  | {
      status: 'error';
      failure: PupilCloudFailure;
      reason: PupilServiceReason | null;
      retryAfterSeconds: number | null;
    };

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

function failureText(failure: PupilCloudFailure, reason: PupilServiceReason | null): string {
  return reason ? PUPIL_SERVICE_REASON_MESSAGES[reason] : PUPIL_CLOUD_FAILURE_MESSAGES[failure];
}

/**
 * כרטיס השילוב עם Pupil Labs (Pupil Cloud). ארבעה מצבים נפרדים: החיבור למסד הנתונים,
 * החיבור ל-Pupil Cloud, גילוי ההקלטות, והסנכרון האחרון שהצליח.
 *
 * - הדגמה: הפעולות פועלות מול רשימה סינתטית, והייבוא נשמר בזיכרון הדפדפן.
 * - מסד נתונים: בדיקת חיבור – למנהלי המחקר; גילוי וסנכרון – לחוקרים ולמנהלים, דרך
 *   השירותים בצד השרת בלבד. ייבוא למחקר שאינו מסווג "נתוני מחקר" חסום.
 * "מחובר" מוצג רק כאשר השירות בצד השרת אימת גם את פרויקט המחקר. מונה שלא ידוע –
 * משום שהגילוי טרם בוצע או נכשל – מוצג כ"–", לעולם לא כאפס.
 */
export function PupilCloudCard() {
  const gateway = usePupilCloud();
  const workspace = useWorkspace();
  const { dataset, sync, refresh } = useStudyData();
  const { canEdit, canTestIntegrations } = useCapabilities();
  const { save, isBusy } = useSaveAction();
  const noticeId = useId();

  const [status, setStatus] = useState<Loadable<PupilCloudStatus>>({ status: 'loading' });
  const [isChecking, setIsChecking] = useState(false);
  const [discovery, setDiscovery] = useState<DiscoveryState>({ status: 'idle' });
  const [lastDiscoveredAt, setLastDiscoveredAt] = useState<string | null>(null);
  const [decisions, setDecisions] = useState<OnboardingDecisions>(EMPTY_ONBOARDING_DECISIONS);
  const [isWizardOpen, setIsWizardOpen] = useState(false);
  const [run, setRun] = useState<SyncRunState>({ status: 'idle' });
  const [notice, setNotice] = useState<Notice>(null);
  const abortRef = useRef<AbortController | null>(null);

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

  // גילוי שעדיין רץ כשהמסך נסגר (או ההתחברות הסתיימה) מופסק, ותוצאתו אינה מוצגת.
  useEffect(
    () => () => {
      abortRef.current?.abort();
    },
    [],
  );

  const discovered = discovery.status === 'ready' ? discovery.value : null;
  const plan = useMemo(
    () => (dataset && discovered ? buildOnboardingPlan(dataset, discovered, decisions) : null),
    [dataset, discovered, decisions],
  );
  const unclassified = dataset ? countUnclassifiedRecordings(dataset) : null;

  const current = status.status === 'ready' ? status.value : null;
  const isSimulated = gateway.mode === 'demo';
  const isDiscovering = discovery.status === 'running';
  const isImporting = run.status === 'running';
  const isWorking = isChecking || isDiscovering || isImporting || isBusy;
  const canCheck = gateway.features.connectionTest && canTestIntegrations;
  const canDiscover =
    canEdit &&
    gateway.features.discovery &&
    current !== null &&
    current.connection !== 'not_configured';
  const shownConnection = isChecking ? 'checking' : current?.connection;
  const reasonText = current?.reason ? PUPIL_CONNECTION_REASON_MESSAGES[current.reason] : null;

  const importBlockedReason =
    workspace.kind === 'database' && workspace.study.dataOrigin !== 'study'
      ? PUPIL_SERVICE_REASON_MESSAGES[
          workspace.study.dataOrigin === 'synthetic' ? 'synthetic_study' : 'study_not_authorized'
        ]
      : null;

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

  const discoverRecordings = (openWizard: boolean) => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setDiscovery({ status: 'running', progress: { processed: 0, total: null } });
    setRun({ status: 'idle' });
    setNotice(null);
    gateway
      .discoverRecordings({
        signal: controller.signal,
        onProgress: (progress) => {
          if (!controller.signal.aborted) setDiscovery({ status: 'running', progress });
        },
      })
      .then(
        (value) => {
          if (controller.signal.aborted) return;
          setDiscovery({ status: 'ready', value });
          if (value.complete) setLastDiscoveredAt(value.discoveredAt);
          if (openWizard) setIsWizardOpen(true);
        },
        (error: unknown) => {
          if (controller.signal.aborted) return;
          setDiscovery({
            status: 'error',
            failure: toPupilCloudFailure(error),
            reason: toPupilServiceReason(error),
            retryAfterSeconds:
              error instanceof Error && 'retryAfterSeconds' in error
                ? ((error as { retryAfterSeconds: number | null }).retryAfterSeconds ?? null)
                : null,
          });
        },
      );
  };

  const runImport = async () => {
    if (!dataset || !discovered || !plan || plan.selection.recordings === 0) return;
    if (importBlockedReason !== null) return;
    const total = plan.selection.recordings;
    setRun({ status: 'running', sentRecordings: 0, totalRecordings: total });

    if (gateway.features.serverSync) {
      const report = await runServerSync(buildSyncBatches(dataset, plan), {
        synchronize: (request) => gateway.synchronize(request),
        describeError: (error) => ({
          failure: toPupilCloudFailure(error),
          reason: toPupilServiceReason(error),
        }),
        onProgress: ({ sentRecordings, totalRecordings }) => {
          setRun({ status: 'running', sentRecordings, totalRecordings });
        },
      });
      // מה שנשמר מוצג רק אחרי קריאה חוזרת מהמסד.
      await refresh();
      if (report.status === 'completed') {
        await gateway.recordSynchronization().catch(() => undefined);
        loadStatus();
      }
      setRun({ status: 'done', report });
      return;
    }

    // הדגמה: אצווה אחת במאגר המקומי.
    const changes = buildOnboardingChanges(dataset, plan);
    const created = {
      participants: (changes.participants ?? []).filter((entry) => entry.role === 'child').length,
      sessions: changes.sessions?.length ?? 0,
      recordings: changes.recordings?.length ?? 0,
    };
    const outcome = await save(
      changes,
      `סונכרנו ${formatNumber(created.recordings)} הקלטות מ-Pupil Cloud (הדגמה)`,
    );
    if (outcome.ok) {
      await gateway.recordSynchronization().catch(() => undefined);
      loadStatus();
    }
    setRun({
      status: 'done',
      report: {
        status: outcome.ok ? 'completed' : 'stopped',
        created: outcome.ok ? created : { participants: 0, sessions: 0, recordings: 0 },
        alreadySynced: 0,
        archivedReferences: 0,
        refused: [],
        stopReason: null,
        stopFailure: outcome.ok ? null : 'failed',
        notSaved: outcome.ok ? 0 : total,
      },
    });
  };

  const refreshData = () => {
    setNotice(null);
    void refresh().then(() => {
      loadStatus();
      setNotice({ tone: 'info', text: 'נתוני המחקר נטענו מחדש.' });
    });
  };

  const counters = plan?.counters ?? null;
  // מספר ההקלטות בפרויקט: מהגילוי האחרון, ואם לא בוצע – מבדיקת החיבור האחרונה.
  const discoveryCount = discovered
    ? discovered.projectRecordingCount
    : (current?.projectRecordingCount ?? null);
  const progress = discovery.status === 'running' ? discovery.progress : null;

  const databaseConnection =
    workspace.kind === 'database'
      ? SYNC_STATUS_LABELS[sync.status]
      : 'מצב הדגמה – הנתונים בזיכרון הדפדפן בלבד';

  const discoveryStatus = (() => {
    switch (discovery.status) {
      case 'idle':
        return 'טרם בוצע';
      case 'running':
        return discovery.progress.total === null
          ? 'מחפש הקלטות…'
          : `מחפש הקלטות… נבדקו ${formatNumber(discovery.progress.processed)} מתוך ${formatNumber(discovery.progress.total)}`;
      case 'ready':
        return discovery.value.complete
          ? 'הושלם'
          : `הושלם חלקית – ${discovery.value.stopReason ? DISCOVERY_STOP_LABELS[discovery.value.stopReason] : ''}`;
      case 'error':
        return 'שליפת הנתונים נכשלה';
    }
  })();

  const stateMessage =
    discovery.status === 'error'
      ? `שליפת הנתונים נכשלה. ${failureText(discovery.failure, discovery.reason)}${
          discovery.retryAfterSeconds !== null
            ? ` אפשר לנסות שוב בעוד ${formatNumber(discovery.retryAfterSeconds)} שניות.`
            : ''
        }`
      : discovered?.projectRecordingCount === 0
        ? 'אין הקלטות בפרויקט המחקר.'
        : discovery.status === 'idle' && !current?.lastSyncedAt
          ? 'טרם בוצע סנכרון. מספרי ההקלטות יוצגו לאחר חיפוש הקלטות.'
          : discovery.status === 'idle'
            ? 'מספרי ההקלטות יוצגו לאחר חיפוש הקלטות.'
            : null;

  return (
    <Card
      headingId="pupil-cloud-heading"
      title={<LtrText>Pupil Labs · Pupil Cloud</LtrText>}
      description="גילוי הקלטות מעקב העיניים בפרויקט המחקר ב-Pupil Cloud ושיוכן לנבדקים ולמפגשים. סיווג הספר והשפה נעשה ידנית בעמוד ההקלטות."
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
              החיבור פועל דרך שירותים מאובטחים בצד השרת (Supabase Edge Functions) בלבד, ומופעל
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
              הפעולות מתבצעות בשירותים בצד השרת בלבד. הגילוי קורא מטא־נתונים של ההקלטות בפרויקט
              המחקר בלבד – קוד נבדק/ת משם ה-Wearer, מועד, משך ומצב – ואינו מוריד וידאו, שמע או
              נתוני מבט.
              {canCheck ? '' : ' בדיקת החיבור זמינה למנהלי המחקר בלבד.'}
              {canEdit ? '' : ' גילוי וסנכרון זמינים לחוקרים ולמנהלי המחקר בלבד.'}
            </p>
            {importBlockedReason ? <p className="mt-1 text-ink">{importBlockedReason}</p> : null}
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
          <Row label="חיבור למסד הנתונים">{databaseConnection}</Row>
          <Row label="חיבור ל-Pupil Cloud">
            {shownConnection ? PUPIL_CLOUD_CONNECTION_LABELS[shownConnection] : MISSING_VALUE}
            {current?.checkedAt && !isChecking ? (
              <span className="text-ink-2">
                {' '}
                (נבדק ב-<LtrText>{formatClockTime(current.checkedAt)}</LtrText>)
              </span>
            ) : null}
          </Row>
          <Row label="גילוי הקלטות ב-Pupil Cloud">{discoveryStatus}</Row>
          <Row label="גילוי אחרון שהושלם">
            {lastDiscoveredAt ? <LtrText>{formatDateTime(lastDiscoveredAt)}</LtrText> : 'טרם בוצע'}
          </Row>
          <Row label="סנכרון אחרון שהצליח">
            {current?.lastSyncedAt ? (
              <LtrText>{formatDateTime(current.lastSyncedAt)}</LtrText>
            ) : (
              'טרם בוצע סנכרון'
            )}
          </Row>
          <Row label="פרויקט מחקר">
            <LtrText>{PUPIL_CLOUD_PROJECT_NAME}</LtrText>
          </Row>
          <Row label="אימות הפרויקט">{projectVerification(current, isSimulated)}</Row>
        </dl>
        <p className="text-xs leading-relaxed text-ink-3">
          מועדי הגילוי והסנכרון נשמרים בזיכרון בהפעלה זו בלבד, ומתאפסים בכניסה הבאה.
        </p>

        {current?.checks && !isSimulated ? (
          <section aria-labelledby={`${noticeId}-checks`}>
            <h3 id={`${noticeId}-checks`} className="text-sm font-medium text-ink">
              שלבי בדיקת החיבור האחרונה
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
            disabled={!canCheck || isWorking}
            aria-describedby={canCheck ? undefined : noticeId}
            aria-busy={isChecking}
            onClick={checkConnection}
          >
            בדיקת חיבור
          </Button>
          <Button
            icon={<ScanSearch size={16} aria-hidden="true" />}
            disabled={!canDiscover || isWorking}
            aria-describedby={canDiscover ? undefined : noticeId}
            aria-busy={isDiscovering}
            onClick={() => {
              discoverRecordings(false);
            }}
          >
            חיפוש הקלטות
          </Button>
          {canEdit ? (
            <Button
              variant="primary"
              icon={<CloudDownload size={16} aria-hidden="true" />}
              disabled={!canDiscover || isWorking}
              aria-describedby={canDiscover ? undefined : noticeId}
              onClick={() => {
                if (discovered) setIsWizardOpen(true);
                else discoverRecordings(true);
              }}
            >
              סנכרון הקלטות
            </Button>
          ) : null}
          <Button
            variant="ghost"
            icon={<RotateCw size={16} aria-hidden="true" />}
            disabled={isWorking}
            onClick={refreshData}
          >
            רענון נתונים
          </Button>
        </div>

        <div aria-live="polite" className="space-y-1.5">
          {isChecking ? <p className="text-sm text-ink-2">בודק את החיבור…</p> : null}
          {progress ? (
            <>
              <p className="text-sm text-ink-2">
                {progress.total === null
                  ? 'מאמת את פרויקט המחקר…'
                  : `נבדקו ${formatNumber(progress.processed)} מתוך ${formatNumber(progress.total)} הקלטות`}
              </p>
              <Meter
                percent={
                  progress.total === null || progress.total === 0
                    ? 0
                    : (progress.processed / progress.total) * 100
                }
                label="התקדמות גילוי ההקלטות"
              />
            </>
          ) : null}
        </div>

        {stateMessage ? (
          <p
            role={discovery.status === 'error' ? 'alert' : undefined}
            className={
              discovery.status === 'error' ? 'text-sm text-danger-ink' : 'text-sm text-ink-2'
            }
          >
            {stateMessage}
          </p>
        ) : null}
        {discovered && !discovered.complete ? (
          <p role="alert" className="text-sm text-warning-ink">
            הגילוי חלקי: נבדקו{' '}
            {formatNumber(
              discovered.recordings.filter((entry) => entry.retrieval !== 'not_attempted').length,
            )}{' '}
            מתוך {formatNumber(discovered.projectRecordingCount)} הקלטות.{' '}
            {discovered.stopReason ? DISCOVERY_STOP_LABELS[discovered.stopReason] : ''}
          </p>
        ) : null}

        <IntegrationCounters
          label="מוני הקלטות"
          items={[
            { label: 'הקלטות בפרויקט', value: discoveryCount },
            { label: 'הקלטות חדשות', value: counters?.newRecordings ?? null },
            { label: 'הקלטות שכבר סונכרנו', value: counters?.syncedRecordings ?? null },
            { label: 'הקלטות הממתינות לסיווג', value: unclassified },
            { label: 'נבדקים ללא התאמה', value: counters?.unmatchedParticipants ?? null },
            { label: 'הקלטות הדורשות בירור', value: counters?.needsClarification ?? null },
            { label: 'שגיאות בשליפה', value: counters?.retrievalErrors ?? null },
          ]}
        />
        <p className="text-xs leading-relaxed text-ink-3">
          "הקלטות הממתינות לסיווג" נספרות מתוך נתוני המחקר: הפניות ששויכו לנבדק/ת ולמפגש וטרם
          שויכו לספר. שאר המונים מתעדכנים בכל חיפוש הקלטות.
        </p>

        {run.status === 'done' && !isWizardOpen ? (
          <p
            role={run.report.status === 'completed' ? 'status' : 'alert'}
            className={
              run.report.status === 'completed' ? 'text-sm text-success-ink' : 'text-sm text-danger-ink'
            }
          >
            {run.report.status === 'completed' ? 'הייבוא הושלם' : 'הייבוא נעצר'}: נוצרו{' '}
            {formatNumber(run.report.created.recordings)} הפניות להקלטות,{' '}
            {formatNumber(run.report.created.participants)} נבדקים חדשים ו-
            {formatNumber(run.report.created.sessions)} מפגשים חדשים.
          </p>
        ) : null}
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

      {isWizardOpen && dataset && discovered && plan ? (
        <SyncPreviewDialog
          discovery={discovered}
          plan={plan}
          dataset={dataset}
          decisions={decisions}
          onDecisionsChange={setDecisions}
          canDecide={canEdit}
          isSimulated={isSimulated}
          importBlockedReason={importBlockedReason}
          unclassifiedCount={unclassified ?? 0}
          run={run}
          onImport={() => {
            void runImport();
          }}
          onRediscover={() => {
            setIsWizardOpen(false);
            discoverRecordings(true);
          }}
          onClose={() => {
            setIsWizardOpen(false);
          }}
        />
      ) : null}
    </Card>
  );
}
