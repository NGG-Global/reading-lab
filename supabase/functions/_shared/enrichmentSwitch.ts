// The switch of the enrichment addresses (Phase 18D). They appear in example code that
// Pupil Labs publishes, not in the specification, so they are off unless an
// administrator of the Supabase project sets this secret to exactly `true`. No code
// changes it.

import type { EnvReader } from './pupilSettings.ts';

export const ENRICHMENT_SWITCH_NAME = 'PUPIL_ENRICHMENT_EXPERIMENTAL_ENABLED';

export function isEnrichmentAccessEnabled(env: EnvReader): boolean {
  return env(ENRICHMENT_SWITCH_NAME) === 'true';
}
