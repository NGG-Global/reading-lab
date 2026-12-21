import type { SessionView } from '../../services/participantTable';
import { formatDate, formatNumber } from '../../utils/format';
import { Field } from '../ui/Field';
import { SelectInput } from '../ui/SelectInput';

interface SessionPickerProps {
  sessions: readonly SessionView[];
  sessionId: string;
  onChange: (sessionId: string) => void;
}

export function getSessionLabel({ session, date }: SessionView): string {
  const status = session.status === 'completed' ? '' : ' · לא התקיים';
  return `מפגש ${formatNumber(session.sequence)} · ${date.date === null ? 'ללא תאריך' : formatDate(date.date)}${status}`;
}

/** בחירת המפגש המוצג, לילדים שנשמרה להם יותר מרשומת מפגש אחת (רשומות ישנות). */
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
