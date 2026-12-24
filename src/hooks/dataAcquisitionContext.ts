import { createContext, useContext } from 'react';
import type { PupilCloudFailure, PupilServiceReason, Recording } from '../models';
import type { CloudCheck } from '../services/dataAcquisition';
import type { AcquisitionPhase, AcquisitionResult } from '../services/recordingAcquisition';
import type { RecordingDataKind } from '../utils/researchFileKinds';

export interface AcquisitionRequest {
  recordingId: string;
  kinds: readonly RecordingDataKind[];
  /** משיכה גם של סוגים שכבר שמורים. תוכן שונה נשמר כגרסה חדשה. */
  refresh: boolean;
}

export type AcquisitionJobStatus = 'waiting' | 'running' | 'finished';

export interface AcquisitionJob extends AcquisitionRequest {
  id: string;
  status: AcquisitionJobStatus;
  phase: AcquisitionPhase | null;
  receivedBytes: number;
  totalBytes: number | null;
  result: AcquisitionResult | null;
  /** הרישום ביומן נכשל. הקבצים שנשמרו אינם מושפעים. */
  historyFailed: boolean;
}

export interface CheckFailure {
  failure: PupilCloudFailure;
  reason: PupilServiceReason | null;
  retryAfterSeconds: number | null;
}

export interface DataAcquisitionValue {
  /** האם מוצעת משיכה: השירות קיים בסביבה הזו והתפקיד מתיר עריכה. */
  isOffered: boolean;
  /** תוצאות הבדיקה בביקור, לפי מזהה ההקלטה במחקר. */
  checks: ReadonlyMap<string, CloudCheck>;
  isChecking: boolean;
  checkFailure: CheckFailure | null;
  checkRecordings: (recordings: readonly Recording[]) => Promise<void>;
  jobs: readonly AcquisitionJob[];
  isRunning: boolean;
  /** התור נעצר בגלל תקלה שתחזור גם בהקלטה הבאה. ההמשך יזום בלבד. */
  isPaused: boolean;
  start: (requests: readonly AcquisitionRequest[]) => void;
  retry: (jobId: string) => void;
  resume: () => void;
  cancel: (jobId: string) => void;
  cancelAll: () => void;
  clearFinished: () => void;
}

export const DataAcquisitionContext = createContext<DataAcquisitionValue | null>(null);

export function useDataAcquisition(): DataAcquisitionValue {
  const value = useContext(DataAcquisitionContext);
  if (value === null) throw new Error('useDataAcquisition must be used inside ResearchApp.');
  return value;
}
