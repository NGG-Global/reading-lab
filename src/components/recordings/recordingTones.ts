import type {
  AoiAnnotationStatus,
  MappingStatus,
  PupilCloudLinkStatus,
  QualityReviewStatus,
  RecordingAvailability,
} from '../../models';
import type { BadgeTone } from '../ui/Badge';

/** גווני התוויות של סטטוסי ההקלטה. המשמעות תמיד בטקסט; הגוון משלים אותה. */
export const AVAILABILITY_TONES: Record<RecordingAvailability, BadgeTone> = {
  available: 'success',
  pending_transfer: 'pending',
  missing: 'danger',
  corrupted: 'danger',
};

export const QUALITY_REVIEW_TONES: Record<QualityReviewStatus, BadgeTone> = {
  not_reviewed: 'neutral',
  requires_review: 'warning',
  approved: 'success',
  unusable: 'danger',
};

export const MAPPING_TONES: Record<MappingStatus, BadgeTone> = {
  not_started: 'neutral',
  in_progress: 'info',
  completed: 'success',
  failed: 'danger',
  not_applicable: 'neutral',
};

export const AOI_TONES: Record<AoiAnnotationStatus, BadgeTone> = {
  not_started: 'neutral',
  in_progress: 'info',
  completed: 'success',
  not_applicable: 'neutral',
};

export const PUPIL_CLOUD_TONES: Record<PupilCloudLinkStatus, BadgeTone> = {
  linked: 'accent',
  not_linked: 'neutral',
};
