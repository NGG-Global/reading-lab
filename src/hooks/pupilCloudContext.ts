import { createContext } from 'react';
import type { PupilCloudGateway } from '../repositories';

/** השער ל-Pupil Cloud של סביבת העבודה הפעילה. נבחר ב-`App.tsx` בלבד. */
export const PupilCloudContext = createContext<PupilCloudGateway | null>(null);
