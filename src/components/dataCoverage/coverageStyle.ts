import {
  CircleCheck,
  CircleDashed,
  CloudOff,
  CircleSlash,
  Contrast,
  CopyX,
  Crosshair,
  EyeOff,
  Hourglass,
  Lock,
  Minus,
  Shapes,
  TriangleAlert,
  VideoOff,
  type LucideIcon,
} from 'lucide-react';
import type { CoverageStatus, CoverageTone, IssueSeverity, ReadinessStatus } from '../../models';
import type { BadgeTone } from '../ui/Badge';

/** סמל שונה לכל סטטוס, כדי שהמשמעות לא תישען על הצבע. */
export const STATUS_ICONS: Record<CoverageStatus, LucideIcon> = {
  approved: CircleCheck,
  partially_complete: Contrast,
  mapped_pending_review: Hourglass,
  awaiting_coordinate_verification: Crosshair,
  missing_enrichment: CloudOff,
  missing_aoi: Shapes,
  missing_recording: VideoOff,
  no_valid_fixations: EyeOff,
  mapping_problem: TriangleAlert,
  conflict: CopyX,
  presentation_unknown: CircleDashed,
  enrichment_unknown: Lock,
  not_presented: Minus,
  excluded: CircleSlash,
};

export const TONE_CLASSES: Record<CoverageTone, string> = {
  approved: 'border-transparent bg-success-soft text-success-ink',
  data: 'border-transparent bg-info-soft text-info-ink',
  review: 'border-warning-line bg-warning-soft text-warning-ink',
  blocking: 'border-danger-line bg-danger-soft text-danger-ink',
  missing: 'border-dashed border-line-strong bg-surface text-ink-3',
  none: 'border-transparent bg-transparent text-ink-3',
};

export const BADGE_TONES: Record<CoverageTone, BadgeTone> = {
  approved: 'success',
  data: 'info',
  review: 'warning',
  blocking: 'danger',
  missing: 'pending',
  none: 'neutral',
};

export const READINESS_TONES: Record<ReadinessStatus, BadgeTone> = {
  ready: 'success',
  missing: 'pending',
  awaiting_approval: 'info',
  needs_review: 'warning',
  not_included: 'neutral',
  undetermined: 'pending',
};

export const SEVERITY_TONES: Record<IssueSeverity, BadgeTone> = {
  blocking: 'danger',
  review: 'warning',
  info: 'pending',
};

/** העוגן של בורר הריצה בראש העמוד; פעולת "בחירת ריצה" מעבירה אליו את המיקוד. */
export const RUN_SELECTOR_ID = 'coverage-run';
