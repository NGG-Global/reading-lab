import { useContext } from 'react';
import { AuthContext, type AuthContextValue } from './authContext';

/** מצב האימות והפעולות עליו. יש להשתמש בתוך `AuthProvider`. */
export function useAuth(): AuthContextValue {
  const value = useContext(AuthContext);
  if (!value) {
    throw new Error('useAuth חייב לפעול בתוך AuthProvider.');
  }
  return value;
}
