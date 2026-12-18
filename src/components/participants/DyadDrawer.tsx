import { CalendarDays, CircleAlert, Clock3, Video } from 'lucide-react';
import type { ReactNode } from 'react';
import type { DyadOverview, SessionDetail } from '../../services/dyadOverview';
import { WORKFLOW_STAGES } from '../../services/dyadOverview';
import { cn } from '../../utils/cn';
import { formatDate, formatDuration, formatNumber } from '../../utils/format';
import {
  ATTENTION_LABELS,
  MAPPING_STATUS_LABELS,
  QUALITY_REVIEW_LABELS,
  QUESTIONNAIRE_STATUS_LABELS,
  SESSION_STATUS_LABELS,
  WORKFLOW_STAGE_LABELS,
} from '../../utils/labels';
import { Badge, type BadgeTone } from '../ui/Badge';
import { Drawer } from '../ui/Drawer';
import { LtrText } from '../ui/LtrText';
import { StageStateLabel } from '../workflow/StageStateLabel';
import { ParticipantStatusBadge } from './ParticipantStatusBadge';

interface DyadDrawerProps {
  dyad: DyadOverview;
  onClose: () => void;
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="border-b border-line px-5 py-4 last:border-b-0">
      <h3 className="mb-3 text-xs font-semibold tracking-wide text-ink-3">{title}</h3>
      {children}
    </section>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-ink-3">{label}</dt>
      <dd className="mt-0.5 text-sm font-medium text-ink">{children}</dd>
    </div>
  );
}

const SESSION_TONES: Record<SessionDetail['status'], BadgeTone> = {
  completed: 'success',
  scheduled: 'info',
  cancelled: 'danger',
};

const QUALITY_TONES = { pending: 'warning', approved: 'success', rejected: 'danger' } as const;
const MAPPING_TONES = {
  not_started: 'pending',
  in_progress: 'info',
  completed: 'success',
} as const;

function SessionItem({ session }: { session: SessionDetail }) {
  const { recording } = session;
  return (
    <li className="rounded-lg border border-line">
      <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5">
        <p className="flex items-center gap-2 text-sm font-medium text-ink">
          מפגש {formatNumber(session.sequence)}
          <span className="text-ink-3" aria-hidden="true">
            ·
          </span>
          <span className="inline-flex items-center gap-1 font-normal text-ink-2">
            <CalendarDays size={14} className="text-ink-3" aria-hidden="true" />
            <LtrText>{formatDate(session.scheduledOn)}</LtrText>
          </span>
        </p>
        <Badge tone={SESSION_TONES[session.status]} dot>
          {SESSION_STATUS_LABELS[session.status]}
        </Badge>
      </div>
      {session.status === 'completed' ? (
        <div className="border-t border-line bg-surface-sunken px-3.5 py-2.5 text-[0.8125rem]">
          {recording ? (
            <div className="space-y-2">
              <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-ink-2">
                <span className="inline-flex items-center gap-1.5">
                  <Video size={14} className="text-ink-3" aria-hidden="true" />
                  הקלטה <LtrText mono>{recording.id}</LtrText>
                </span>
                <span className="inline-flex items-center gap-1">
                  <Clock3 size={13} className="text-ink-3" aria-hidden="true" />
                  <span className="sr-only">משך:</span>
                  <LtrText>{formatDuration(recording.durationSeconds)}</LtrText>
                </span>
              </p>
              <div className="flex flex-wrap gap-x-4 gap-y-1.5">
                <span className="inline-flex items-center gap-1.5 text-ink-3">
                  בקרת איכות
                  <Badge tone={QUALITY_TONES[recording.qualityReview]}>
                    {QUALITY_REVIEW_LABELS[recording.qualityReview]}
                  </Badge>
                </span>
                {recording.qualityReview === 'approved' ? (
                  <span className="inline-flex items-center gap-1.5 text-ink-3">
                    מיפוי
                    <Badge tone={MAPPING_TONES[recording.mapping]}>
                      {MAPPING_STATUS_LABELS[recording.mapping]}
                    </Badge>
                  </span>
                ) : null}
              </div>
            </div>
          ) : (
            <p className="flex items-center gap-1.5 text-danger-ink">
              <CircleAlert size={14} aria-hidden="true" />
              לא נמצאה הקלטה למפגש זה
            </p>
          )}
        </div>
      ) : null}
    </li>
  );
}

/** חלונית פרטי צמד: המשתתפים, מצב כל שלב, המפגשים וההקלטות, והשאלון. */
export function DyadDrawer({ dyad, onClose }: DyadDrawerProps) {
  const { child, caregiver } = dyad;

  return (
    <Drawer
      label={`פרטי צמד ${dyad.dyadId}`}
      onClose={onClose}
      title={
        <span className="flex items-center gap-2">
          צמד{' '}
          <LtrText mono className="text-[1rem]">
            {dyad.dyadId}
          </LtrText>
        </span>
      }
      headerExtra={
        <div className="flex flex-wrap items-center gap-2 text-xs text-ink-3">
          <ParticipantStatusBadge status={dyad.status} />
          {child ? (
            <span>
              נרשם ב־<LtrText>{formatDate(child.registeredOn)}</LtrText>
            </span>
          ) : null}
        </div>
      }
    >
      <Section title="משתתפים">
        <dl className="grid grid-cols-2 gap-x-4 gap-y-3">
          <Field label="ילד/ה">{child ? <LtrText mono>{child.id}</LtrText> : '—'}</Field>
          <Field label="גיל ברישום">
            {child?.ageMonths == null ? '—' : `${formatNumber(child.ageMonths)} חודשים`}
          </Field>
          <Field label="הורה מלווה">
            {caregiver ? <LtrText mono>{caregiver.id}</LtrText> : '—'}
          </Field>
          <Field label="מפגשים שהתקיימו">{formatNumber(dyad.completedSessions)}</Field>
        </dl>
      </Section>

      {dyad.attention.length > 0 ? (
        <Section title="דורש טיפול">
          <ul className="space-y-1.5">
            {dyad.attention.map((key) => (
              <li
                key={key}
                className="flex items-center gap-2 rounded-md bg-warning-soft px-3 py-2 text-[0.8125rem] text-[#5c3a0a]"
              >
                <span className="size-1.5 shrink-0 rounded-full bg-warning" aria-hidden="true" />
                {ATTENTION_LABELS[key].title}
              </li>
            ))}
          </ul>
        </Section>
      ) : null}

      <Section title="מצב התהליך">
        <ol className="relative space-y-0">
          {WORKFLOW_STAGES.map((stage, index) => (
            <li
              key={stage}
              className={cn(
                'flex items-center justify-between gap-3 py-2 text-sm',
                index > 0 && 'border-t border-dashed border-line',
              )}
            >
              <span className="text-ink-2">{WORKFLOW_STAGE_LABELS[stage]}</span>
              <StageStateLabel
                stage={stage}
                state={dyad.stages[stage]}
                className="text-[0.8125rem]"
              />
            </li>
          ))}
        </ol>
      </Section>

      <Section title="מפגשים והקלטות">
        {dyad.sessions.length > 0 ? (
          <ol className="space-y-2.5">
            {dyad.sessions.map((session) => (
              <SessionItem key={session.id} session={session} />
            ))}
          </ol>
        ) : (
          <p className="text-sm text-ink-3">טרם נקבעו מפגשים לצמד זה.</p>
        )}
      </Section>

      <Section title="שאלון CDI-III">
        {dyad.cdi ? (
          <dl className="grid grid-cols-2 gap-x-4 gap-y-3">
            <Field label="מזהה">
              <LtrText mono>{dyad.cdi.id}</LtrText>
            </Field>
            <Field label="מצב">{QUESTIONNAIRE_STATUS_LABELS[dyad.cdi.status]}</Field>
            {dyad.cdi.completedOn ? (
              <Field label="הושלם בתאריך">
                <LtrText>{formatDate(dyad.cdi.completedOn)}</LtrText>
              </Field>
            ) : null}
          </dl>
        ) : (
          <p className="text-sm text-ink-3">לא קיים שאלון לצמד זה.</p>
        )}
      </Section>
    </Drawer>
  );
}
