// המימושים מעל Supabase אינם מיוצאים מכאן: הם נטענים בנפרד (`createSupabaseServices`)
// רק כאשר הוגדר חיבור, כדי שספריית Supabase לא תיכלל בטעינה של מצב הדגמה בלבד.
export { AccessError, ReadOnlyRepositoryError } from './AccessError';
export type { AuthRepository, SignInResult } from './AuthRepository';
export type { DatabaseServices } from './DatabaseServices';
export { InMemoryStudyRepository } from './InMemoryStudyRepository';
export { createArchiveInvoker, type ArchiveInvoker, type ArchiveTransfer } from './archiveTransfer';
export {
  EdgeFunctionPupilCloudGateway,
  PUPIL_ASSETS_FUNCTION,
  PUPIL_CONNECTION_TEST_FUNCTION,
  PUPIL_DIAGNOSTICS_FUNCTION,
  PUPIL_DISCOVER_FUNCTION,
  PUPIL_ENRICHMENT_FUNCTION,
  PUPIL_IMPORT_FUNCTION,
  PUPIL_SYNC_FUNCTION,
  type EdgeFunctionInvoker,
} from './EdgeFunctionPupilCloudGateway';
export { MockPupilCloudGateway, type DemoArchives, type SyntheticListingBuilder } from './MockPupilCloudGateway';
export {
  EMPTY_PUPIL_CLOUD_STATUS,
  MAX_ASSET_RECORDINGS,
  NotConfiguredPupilCloudGateway,
  PupilCloudError,
  toPupilCloudFailure,
  toPupilServiceReason,
  type ArchiveOptions,
  type DiscoveryOptions,
  type PupilCloudGateway,
} from './PupilCloudGateway';
export {
  DIAGNOSTIC_CAPABILITIES,
  DIAGNOSTIC_EVIDENCE,
  DIAGNOSTIC_FILE_CATEGORIES,
  DIAGNOSTIC_NOTES,
  DIAGNOSTIC_STATUSES,
  parseDiagnosticsBody,
} from './pupilDiagnosticsResponse';
export {
  ACQUISITION_SERVICE_REASONS,
  ASSET_ISSUES,
  parseAcquisitionFailure,
  parseAssetsBody,
  parseEnrichmentListBody,
} from './pupilAcquisitionResponse';
export {
  DISCOVERY_ISSUES,
  parseDiscoveryBody,
  parseSyncBody,
  SERVICE_REASONS,
} from './pupilServiceResponses';
export {
  interpretConnectionTestResponse,
  parseConnectionTestBody,
  PUPIL_CONNECTION_CHECKS,
  SERVER_CONNECTION_REASONS,
  SERVER_CONNECTION_STATES,
  type EdgeFunctionResponse,
} from './pupilConnectionResponse';
export {
  createDemoResearchFileGateway,
  InMemoryResearchFileGateway,
  ResearchFileMemory,
  type MemoryActor,
} from './InMemoryResearchFileGateway';
export {
  ResearchFileError,
  toResearchFileFailure,
  type ResearchFileGateway,
  type TransferOptions,
} from './ResearchFileGateway';
export {
  SceneVideoError,
  toSceneVideoFailure,
  type CopyOptions,
  type RecordingView,
  type SceneVideoGateway,
  type ViewDataKind,
  type ViewOptions,
} from './SceneVideoGateway';
export { isLocalRepository } from './StudyRepository';
export type {
  LocalStudyRepository,
  SessionScopedStudyRepository,
  StudyRepository,
  Unsubscribe,
} from './StudyRepository';
export type { AccessLostReason, StudyAccessScope } from './SupabaseStudyRepository';
export { WriteError, toWriteFailureReason } from './WriteError';
export { applyDatasetChanges } from './applyChanges';
