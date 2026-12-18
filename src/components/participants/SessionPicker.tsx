import type { SessionView } from '../../services/participantTable';
import { formatDate, formatNumber } from '../../utils/format';
import { SESSION_STATUS_LABELS } from '../../utils/labels';
import { Field } from '../ui/Field';
import { SelectInput } from '../ui/SelectInput';

interface SessionPickerProps {
  sessions: readonly SessionView[];
  sessionId: string;
  onChange: (sessionId: string) => void;
}

export function getSessionLabel({ session }: SessionView): string {
  return `מפגש ${formatNumber(session.sequence)} · ${session.experimentDate === null ? 'ללא תאריך' : formatDate(session.experimentDate)} · ${SESSION_STATUS_LABELS[session.status]}`;
}

/** בחירת המפגש המוצג, לילדים שיש להם יותר ממפגש אחד. */
export function SessionPicker({ sessions, sessionId, onChange }: SessionPickerProps) {
  return (
    <Field label="מפגש" className="max-w-sm">
      {(control) => (
        <SelectInput
          {...control}
          value={sessionId}
          options={sessions.map((view) => ({
            value: view.session.id,
            label: getSessionLabel(view),
          }))}
          onChange={onChange}
        />
      )}
    </Field>
  );
}
