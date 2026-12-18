import { Info } from 'lucide-react';
import type { ParticipantTableRow, SessionView } from '../../services/participantTable';
import {
  AOI_ANNOTATION_LABELS,
  CONDITION_TYPE_LABELS,
  MAPPING_STATUS_LABELS,
  QUALITY_REVIEW_LABELS,
  RECORDING_AVAILABILITY_LABELS,
} from '../../utils/labels';
import { LtrText } from '../ui/LtrText';
import { SessionPicker } from './SessionPicker';

interface ProcessingTabProps {
  row: ParticipantTableRow;
  view: SessionView | null;
  onSelectSession: (sessionId: string) => void;
}

/**
 * עיבוד נתונים: מצב המיפוי וסימון אזורי העניין של כל הקלטה.
 * הלשונית מציגה סטטוסים בלבד. מדדי קשב אינם מחושבים ואינם מוצגים.
 */
export function ProcessingTab({ row, view, onSelectSession }: ProcessingTabProps) {
  if (!view) {
    return (
      <p className="rounded-lg border border-dashed border-line-strong px-4 py-8 text-center text-sm text-slate-600">
        לא נרשמו מפגשים, ולכן אין נתוני עיבוד להצגה.
      </p>
    );
  }

  const mappable = view.recordings.filter(
    (recording) => recording.availability === 'available' && recording.mapping !== 'not_applicable',
  );
  const hasStarted = mappable.some((recording) => recording.mapping !== 'not_started');

  return (
    <div className="space-y-5">
      {row.sessions.length > 1 ? (
        <SessionPicker
          sessions={row.sessions}
          sessionId={view.session.id}
          onChange={onSelectSession}
        />
      ) : null}

      <p
        role="status"
        className="rounded-md border border-line bg-canvas px-3 py-2 text-sm font-medium text-navy-900"
      >
        {view.recordings.length === 0
          ? 'אין הקלטות במפגש זה, ולכן המיפוי טרם התחיל.'
          : hasStarted
            ? 'המיפוי התחיל בחלק מההקלטות של מפגש זה. הפירוט מופיע בטבלה.'
            : 'המיפוי טרם התחיל באף אחת מההקלטות של מפגש זה.'}
      </p>

      <div
        role="region"
        aria-label="מצב העיבוד של ההקלטות"
        tabIndex={0}
        className="relative overflow-x-auto rounded-lg border border-line"
      >
        <table className="w-full min-w-[40rem] border-collapse text-sm">
          <thead className="border-b border-line-strong bg-navy-50 text-navy-900">
            <tr>
              {['תנאי', 'הקלטה', 'זמינות', 'בקרת איכות', 'מיפוי', 'סימון אזורי עניין'].map(
                (heading) => (
                  <th key={heading} scope="col" className="px-3 py-2.5 text-start font-semibold">
                    {heading}
                  </th>
                ),
              )}
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {view.slots.flatMap((slot) =>
              slot.recordings.length === 0
                ? [
                    <tr key={slot.type}>
                      <th scope="row" className="px-3 py-2.5 text-start font-medium text-navy-900">
                        {CONDITION_TYPE_LABELS[slot.type]}
                      </th>
                      <td colSpan={5} className="px-3 py-2.5 text-slate-600">
                        אין הקלטה. המיפוי טרם התחיל.
                      </td>
                    </tr>,
                  ]
                : slot.recordings.map((recording) => (
                    <tr key={recording.id}>
                      <th scope="row" className="px-3 py-2.5 text-start font-medium text-navy-900">
                        {CONDITION_TYPE_LABELS[slot.type]}
                      </th>
                      <td className="px-3 py-2.5">
                        <LtrText>{recording.id}</LtrText>
                      </td>
                      <td className="px-3 py-2.5">
                        {RECORDING_AVAILABILITY_LABELS[recording.availability]}
                      </td>
                      <td className="px-3 py-2.5">{QUALITY_REVIEW_LABELS[recording.qualityReview]}</td>
                      <td className="px-3 py-2.5 font-medium text-navy-900">
                        {recording.mapping === 'not_started'
                          ? 'המיפוי טרם התחיל'
                          : MAPPING_STATUS_LABELS[recording.mapping]}
                      </td>
                      <td className="px-3 py-2.5">{AOI_ANNOTATION_LABELS[recording.aoiAnnotation]}</td>
                    </tr>
                  )),
            )}
          </tbody>
        </table>
      </div>

      <p className="flex items-start gap-2 text-sm leading-relaxed text-slate-600">
        <Info size={16} className="mt-0.5 shrink-0 text-navy-600" aria-hidden="true" />
        הלשונית מציגה את מצב העיבוד בלבד. מדדי קשב ומבט אינם מוצגים: המערכת אינה מחזיקה נתוני מבט
        ואינה מחשבת מדדים. עדכון הסטטוסים נעשה בלשונית "הקלטות".
      </p>
    </div>
  );
}
