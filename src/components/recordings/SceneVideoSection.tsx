import { BookOpen, CircleAlert, CloudUpload, Play, X } from 'lucide-react';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { useCanSeeRawFiles } from '../../hooks/useCanSeeRawFiles';
import { useEyeTracking } from '../../hooks/useEyeTracking';
import { useRecordingViews } from '../../hooks/useRecordingViews';
import { useSceneVideos } from '../../hooks/useSceneVideos';
import { useCapabilities } from '../../hooks/useWorkspace';
import type { Recording, SceneVideoFailure } from '../../models';
import { formatDateTime, formatFileSize } from '../../utils/format';
import { SCENE_VIDEO_FAILURE_LABELS } from '../../utils/labels';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { LtrText } from '../ui/LtrText';
import { CloudVideoControl } from './CloudVideoControl';
import { LocalVideoPlayer } from './LocalVideoPlayer';

const STATUS_TEXTS = {
  demo: 'שמירה וצפייה בעותק של הווידאו פעילות רק מול מסד הנתונים של המחקר. בהדגמה אין וידאו.',
  hidden: 'וידאו מוצג לחוקרים ולמנהלי המחקר בלבד.',
  loading: 'בודק אם יש עותק שמור…',
  not_ready: 'האחסון של עותקי הווידאו טרם הוגדר במסד (מיגרציה 0018).',
  error: 'לא ניתן היה לבדוק אם יש עותק שמור. שאר פרטי ההקלטה אינם מושפעים.',
} as const;

/**
 * וידאו הסצנה של ההקלטה: צפייה ישירה מ-Pupil Cloud בלי לשמור עותק (שלב 19B), ומתחתיה
 * העותק הפרטי (שלב 18F), שאותו השרת מעתיק לאחסון הפרטי של המחקר כשהצוות הפעיל זאת.
 */
export function SceneVideoSection(props: SceneVideoSectionProps) {
  const { isOffered, viewOf, close } = useRecordingViews();
  const canSeeRaw = useCanSeeRawFiles();
  if (!isOffered) {
    return (
      <div className="space-y-3">
        <StoredCopy {...props} />
        {canSeeRaw ? <OnBookLink recording={props.recording} /> : null}
      </div>
    );
  }
  const { recording, recordingLabel } = props;
  return (
    <div className="space-y-4">
      <CloudVideoControl recording={recording} />
      <OnBookLink recording={recording} />
      {viewOf(recording.id) === null ? null : (
        <div className="space-y-2">
          <LocalVideoPlayer recording={recording} recordingLabel={recordingLabel} only="cloud" />
          <Button
            size="sm"
            variant="ghost"
            icon={<X size={15} aria-hidden="true" />}
            onClick={() => {
              close(recording.id);
            }}
          >
            סגירה והסרה מהזיכרון
          </Button>
        </div>
      )}
      <div className="space-y-2 border-t border-line pt-3">
        <h4 className="text-sm font-semibold text-ink">עותק פרטי באחסון המחקר</h4>
        <StoredCopy {...props} />
      </div>
    </div>
  );
}

/** מעבר לתצוגת הווידאו לצד הספר. ההקלטה נשמרת בזיכרון ואינה מופיעה בכתובת. */
function OnBookLink({ recording }: { recording: Recording }) {
  const { setTab, setReplayRecordingId } = useEyeTracking();
  const navigate = useNavigate();
  return (
    <Button
      size="sm"
      variant="ghost"
      icon={<BookOpen size={15} aria-hidden="true" />}
      onClick={() => {
        setReplayRecordingId(recording.id);
        setTab('replay');
        void navigate('/eye-tracking');
      }}
    >
      קיבועים ומבט על הספר
    </Button>
  );
}

interface SceneVideoSectionProps {
  recording: Recording;
  recordingLabel: string;
}

function StoredCopy({ recording, recordingLabel }: SceneVideoSectionProps) {
  const { status, enabled, canCopy, job, videoOf, copy, cancelCopy, archive, refresh } = useSceneVideos();
  const { canArchive } = useCapabilities();
  const [isOpen, setIsOpen] = useState(false);
  const [confirm, setConfirm] = useState<'copy' | 'archive' | null>(null);
  const [archiveFailure, setArchiveFailure] = useState<SceneVideoFailure | null>(null);

  if (status !== 'ready') {
    return (
      <div className="space-y-2 text-sm text-ink-2">
        <p>{STATUS_TEXTS[status]}</p>
        {status === 'error' ? (
          <Button size="sm" onClick={() => void refresh()}>
            ניסיון נוסף
          </Button>
        ) : null}
      </div>
    );
  }

  const video = videoOf(recording.id);
  const isStored = video?.status === 'stored';
  const own = job?.recordingId === recording.id ? job : null;
  const isRunning = own?.status === 'running';
  const otherRunning = job?.status === 'running' && !isRunning;
  const failure = archiveFailure ?? (own?.status === 'failed' ? own.failure : null);

  return (
    <div className="space-y-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone={isStored ? 'success' : isRunning ? 'accent' : 'neutral'} dot>
          {isStored ? 'עותק פרטי שמור' : isRunning ? 'בהעתקה' : video === null ? 'אין עותק שמור' : 'העתקה שטרם הושלמה'}
        </Badge>
        {isStored && video.byteSize !== null ? (
          <span className="text-ink-2">
            <LtrText>{formatFileSize(video.byteSize)}</LtrText>
            {video.storedAt === null ? null : <> · נשמר ב-<LtrText>{formatDateTime(video.storedAt)}</LtrText></>}
            {video.copiedBy === null ? null : (
              <>
                {' '}
                על ידי <LtrText mono>{video.copiedBy}</LtrText>
              </>
            )}
          </span>
        ) : null}
      </div>

      {enabled ? null : (
        <p className="text-ink-2">העתקה וצפייה בעותקי וידאו כבויות במחקר. הפעלה דורשת החלטה של הצוות.</p>
      )}

      {isRunning ? (
        <div role="status" className="space-y-2 rounded-md border border-line bg-surface-sunken px-3 py-2">
          <p className="text-ink">
            {own.copiedBytes === 0 ? 'ממתין לייצוא מ-Pupil Cloud…' : <>הועתקו <LtrText>{formatFileSize(own.copiedBytes)}</LtrText></>}
          </p>
          <p className="text-xs text-ink-2">
            ההעתקה מתבצעת בשרת ויכולה להימשך כמה דקות. אפשר להמשיך לעבוד, אבל יש להשאיר את הלשונית פתוחה.
          </p>
          <Button size="sm" variant="ghost" icon={<X size={15} aria-hidden="true" />} onClick={cancelCopy}>
            ביטול ההעתקה
          </Button>
        </div>
      ) : null}
      {own?.status === 'cancelled' ? <p role="status" className="text-ink-2">ההעתקה בוטלה.</p> : null}
      {failure === null ? null : (
        <p role="alert" className="flex items-start gap-2 text-danger-ink">
          <CircleAlert size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
          <span>{SCENE_VIDEO_FAILURE_LABELS[failure]}</span>
        </p>
      )}

      <div className="flex flex-wrap gap-2">
        {isStored && enabled ? (
          <Button
            variant={isOpen ? 'ghost' : 'primary'}
            icon={isOpen ? <X size={16} aria-hidden="true" /> : <Play size={16} aria-hidden="true" />}
            aria-expanded={isOpen}
            onClick={() => {
              setIsOpen((value) => !value);
            }}
          >
            {isOpen ? 'סגירת הנגן' : 'צפייה בווידאו'}
          </Button>
        ) : null}
        {canCopy && !isStored && !isRunning ? (
          <Button
            icon={<CloudUpload size={16} aria-hidden="true" />}
            disabled={recording.pupilCloudId === null || otherRunning}
            onClick={() => {
              setConfirm('copy');
            }}
          >
            העתקת הווידאו לאחסון הפרטי
          </Button>
        ) : null}
        {isStored && canArchive ? (
          <Button
            variant="ghost"
            onClick={() => {
              setConfirm('archive');
            }}
          >
            חסימת הצפייה (ארכיון)
          </Button>
        ) : null}
      </div>
      {otherRunning ? <p className="text-xs text-ink-2">מתבצעת העתקה של הקלטה אחרת. אפשר להעתיק הקלטה אחת בכל פעם.</p> : null}
      {canCopy && recording.pupilCloudId === null ? <p className="text-xs text-ink-2">להקלטה אין מזהה Pupil Cloud, ולכן אין מה להעתיק.</p> : null}

      {isOpen && isStored && enabled ? (
        <LocalVideoPlayer key={video.id} recording={recording} recordingLabel={recordingLabel} only="stored" />
      ) : null}

      {confirm === 'copy' ? (
        <ConfirmDialog
          title="העתקת וידאו הסצנה"
          confirmLabel="העתקה"
          onCancel={() => {
            setConfirm(null);
          }}
          onConfirm={() => {
            setConfirm(null);
            setArchiveFailure(null);
            copy(recording);
          }}
        >
          עותק של וידאו ההקלטה יישמר באחסון הפרטי של המחקר, גלוי לחוקרים ולמנהלי המחקר בלבד. הווידאו מציג
          ילדים. ההקלטה המקורית ב-Pupil Cloud אינה משתנה ואינה נמחקת.
        </ConfirmDialog>
      ) : null}
      {confirm === 'archive' && isStored ? (
        <ConfirmDialog
          title="חסימת הצפייה בעותק"
          confirmLabel="חסימה"
          onCancel={() => {
            setConfirm(null);
          }}
          onConfirm={() => {
            setConfirm(null);
            setIsOpen(false);
            void archive(video).then(setArchiveFailure);
          }}
        >
          העותק לא יהיה זמין עוד לצפייה. הקובץ עצמו אינו נמחק מהאחסון; מחיקה היא פעולה ידנית של הצוות.
        </ConfirmDialog>
      ) : null}
    </div>
  );
}
