import { useContext } from 'react';
import {
  ParticipantFiltersContext,
  type ParticipantFiltersContextValue,
} from './participantFiltersContext';

/** סינון ומיון של טבלת הנבדקים. המצב נשמר בזיכרון בלבד ואינו מופיע בכתובת העמוד. */
export function useParticipantFilters(): ParticipantFiltersContextValue {
  const value = useContext(ParticipantFiltersContext);
  if (!value) {
    throw new Error('useParticipantFilters must be used inside ParticipantFiltersProvider.');
  }
  return value;
}
