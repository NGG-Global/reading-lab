import { ChevronLeft } from 'lucide-react';
import { Fragment } from 'react';
import type { Story } from '../../models';
import type { ConditionDraft, SessionDraft } from '../../services/sessionEditing';
import { getPlannedSequence } from '../../services/studyProtocol';
import { cn } from '../../utils/cn';
import {
  CONDITION_TYPE_LABELS,
  COUNTERBALANCING_ORDER_LABELS,
  PRINTED_LANGUAGE_LABELS,
} from '../../utils/labels';
import { ParticipationBadge } from './ParticipationBadge';

interface Step {
  key: string;
  position: string | null;
  title: string;
  story: string | null;
  language: string | null;
  condition: ConditionDraft | null;
}

function storyTitle(stories: readonly Story[], storyId: string | null): string | null {
  if (!storyId) return null;
  return stories.find((story) => story.id === storyId)?.titleHe ?? storyId;
}

interface ExperimentSequenceProps {
  draft: SessionDraft;
  stories: readonly Story[];
}

/**
 * רצף הניסוי: שלושת התנאים לפי סדר ההצגה שתועד. ספר הכתב המומצא מוצג פתוח באמצע.
 * כאשר סדר ההצגה טרם תועד ונבחר סדר ספרים, מוצג הרצף לפי הסדר ומסומן ככזה.
 */
export function ExperimentSequence({ draft, stories }: ExperimentSequenceProps) {
  const hasObservedOrder = draft.conditions.some((c) => c.presentationOrder !== '');
  const isPlanned = !hasObservedOrder && draft.assignedOrder !== '';

  const steps: Step[] = isPlanned && draft.assignedOrder !== ''
    ? getPlannedSequence(draft.assignedOrder).map((planned) => ({
        key: planned.type,
        position: String(planned.presentationOrder),
        title: CONDITION_TYPE_LABELS[planned.type],
        story: storyTitle(stories, planned.storyId),
        language: PRINTED_LANGUAGE_LABELS[planned.printedLanguage],
        condition: null,
      }))
    : [...draft.conditions]
        .sort((a, b) => {
          // תנאים שסדר ההצגה שלהם לא תועד מוצגים בסוף.
          if (a.presentationOrder === '' || b.presentationOrder === '') {
            return Number(a.presentationOrder === '') - Number(b.presentationOrder === '');
          }
          return Number(a.presentationOrder) - Number(b.presentationOrder);
        })
        .map((condition) => ({
          key: condition.type,
          position: condition.presentationOrder === '' ? null : condition.presentationOrder,
          title: CONDITION_TYPE_LABELS[condition.type],
          story: storyTitle(stories, condition.storyId),
          language:
            condition.printedLanguage === ''
              ? null
              : PRINTED_LANGUAGE_LABELS[condition.printedLanguage],
          condition,
        }));

  return (
    <section aria-labelledby="sequence-heading" className="rounded-lg border border-line p-4">
      <h3 id="sequence-heading" className="text-sm font-semibold text-ink">
        רצף הניסוי
      </h3>
      <p className="mt-0.5 text-sm text-ink-2">
        {isPlanned && draft.assignedOrder !== ''
          ? `לפי סדר הספרים שנבחר (${COUNTERBALANCING_ORDER_LABELS[draft.assignedOrder]}). סדר ההצגה בפועל טרם תועד.`
          : hasObservedOrder
            ? 'לפי סדר ההצגה שתועד בניסוי.'
            : 'סדר ההצגה טרם תועד, ולא נבחר סדר ספרים.'}
      </p>
      <ol className="mt-3 flex flex-col gap-2 md:flex-row md:items-stretch">
        {steps.map((step, index) => (
          <Fragment key={step.key}>
            {index > 0 ? (
              <li aria-hidden="true" className="hidden items-center text-ink-3 md:flex">
                <ChevronLeft size={20} />
              </li>
            ) : null}
            <li
              className={cn(
                'flex min-w-0 flex-1 gap-3 rounded-md border p-3',
                isPlanned ? 'border-dashed border-line-strong' : 'border-line bg-surface-sunken',
              )}
            >
              <span
                className="flex size-7 shrink-0 items-center justify-center rounded-full bg-navy-950 text-sm font-semibold text-white"
                aria-hidden="true"
              >
                {step.position ?? '?'}
              </span>
              <div className="min-w-0 space-y-1">
                <p className="text-sm font-semibold text-ink">
                  <span className="sr-only">
                    {step.position ? `מקום ${step.position}: ` : 'מקום לא ידוע: '}
                  </span>
                  {step.title}
                </p>
                <p className="text-xs leading-relaxed text-ink-2">
                  {step.story ? `${step.story} · ` : null}
                  {step.language ? `מודפס ב${step.language}` : 'שפת ההדפסה לא תועדה'}
                  {step.key === 'fictional_script' ? ' · פתוח באמצע' : null}
                </p>
                {step.condition ? (
                  <ParticipationBadge status={step.condition.participation} />
                ) : null}
              </div>
            </li>
          </Fragment>
        ))}
      </ol>
    </section>
  );
}
