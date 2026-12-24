// Supabase Edge Function: pupil-enrichment-import
//
// EXPERIMENTAL and off by default. Lists the enrichments of the authorized project and
// passes on the export of one of them. Both addresses come from example code published
// by Pupil Labs, not from the API specification; an administrator switches them on with
// the secret PUPIL_ENRICHMENT_EXPERIMENTAL_ENABLED. GET requests only; nothing is created,
// changed, stored or logged.
// JWT verification stays enabled (supabase/config.toml).
// Setup (Hebrew): docs/phase-18d-deployment.md
//
// Dashboard deployment uses the generated single file
// supabase/dashboard/pupil-enrichment-import.ts (npm run build:edge-functions).

import { handleEnrichmentImport } from '../_shared/enrichmentImport.ts';

Deno.serve((request: Request) =>
  handleEnrichmentImport(request, {
    env: (name: string) => Deno.env.get(name),
    fetchFn: (url: string, init: RequestInit) => fetch(url, init),
    now: () => new Date(),
  }),
);
