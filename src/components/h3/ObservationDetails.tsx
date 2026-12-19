import type { ReactNode } from 'react';
import type { H3Flag, PageTurnCoding } from '../../models';
import { firstTurnOf, formatRecordingTime } from '../../services/pageTurnCoding';
import { formatDate, formatNumber, MISSING_VALUE } from '../../utils/format';
import {
  FIRST_TURN_LABELS,
  H3_FLAG_LABELS,
  OPEN_AT_MIDDLE_LABELS,
  PAGE_TURN_DIRECTION_LABELS,
  START_CAPTURED_LABELS,
  TURN_ASSISTANCE_LABELS,
} from '../../utils/labels';
import { LtrText } from '../ui/LtrText';

interface ObservationDetailsProps {
  coding: PageTurnCoding;
  /** מקום הקטע בתנאי (מ-1) ומספר הקטעים, כשהם ידועים. */
  clipPosition?: number | null;
  clipCount?: number;
  flags?: readonly H3Flag[];
}

function Row({ term, children }: { term: string; children: ReactNode }) {
  return (
    <>
      <dt className="text-ink-2">{term}</dt>
      <dd className="min-w-0 text-ink">{children}</dd>
    </>
  );
}

/**
 * פרטי תצפית אחת, כפי שנרשמה. מוצגים הנתונים הגולמיים והקוד המוסכם; אין כאן הכרעה
 * ואין ערך לניתוח – אלה נקבעים בהכרעת H3.
 */
export function ObservationDetails({
  coding,
  clipPosition = null,
  clipCount = 0,
  flags = [],
}: ObservationDetailsProps) {
  const isVersionOne = coding.codingVersion === '1';
  return (
    <div className="space-y-2">
      <dl className="grid grid-cols-1 gap-x-4 gap-y-1 text-sm sm:grid-cols-[minmax(8rem,auto)_1fr]">
        <Row term="תנועת הגיליון">{PAGE_TURN_DIRECTION_LABELS[coding.direction]}</Row>
        {isVersionOne ? null : (
          <>
            <Row term="סיוע">
              {coding.assistance === null ? MISSING_VALUE : TURN_ASSISTANCE_LABELS[coding.assistance]}
            </Row>
            <Row term="תחילת ההצגה צולמה">
              {coding.startCaptured === null
                ? MISSING_VALUE
                : START_CAPTURED_LABELS[coding.startCaptured]}
            </Row>
          </>
        )}
        <Row term="הוגש פתוח באמצע">{OPEN_AT_MIDDLE_LABELS[coding.presentedOpenAtMiddle]}</Row>
        <Row term="קוד מוסכם">
          <LtrText mono>{firstTurnOf(coding)}</LtrText> · {FIRST_TURN_LABELS[firstTurnOf(coding)]}
        </Row>
        <Row term="קטע">
          {coding.recordingId === null ? (
            'לא צוין'
          ) : (
            <>
              <LtrText mono className="break-all">
                {coding.recordingId}
              </LtrText>
              {clipPosition !== null && clipCount > 1
                ? ` · קטע ${formatNumber(clipPosition)} מתוך ${formatNumber(clipCount)} בתנאי`
                : null}
            </>
          )}
        </Row>
        <Row term="זמן בווידאו">
          <LtrText mono>
            {coding.firstTurnTimeMs === null
              ? MISSING_VALUE
              : formatRecordingTime(coding.firstTurnTimeMs)}
          </LtrText>
          {coding.firstTurnTimeMs === null ? null : (
            <span className="text-xs text-ink-2"> (זמן הנגן, לא חותמת זמן של משקפי המעקב)</span>
          )}
        </Row>
        <Row term="סוקר/ת">
          <LtrText mono>{coding.coderId}</LtrText> · <LtrText>{formatDate(coding.codedOn)}</LtrText>{' '}
          · גרסת קידוד <LtrText mono>{coding.codingVersion}</LtrText>
        </Row>
      </dl>
      {flags.length > 0 ? (
        <ul className="space-y-1 text-sm text-warning-ink">
          {flags.map((flag) => (
            <li key={flag}>• {H3_FLAG_LABELS[flag]}</li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
