// Supabase Edge Function: pupil-data-diagnostics
//
// Reports, for one recording an administrator selected, which eye tracking data the
// Pupil Cloud API actually offers: file categories, exports, enrichment results,
// recognised column headers and row counts. Reads the authorized project only
// ("daniel test"), with GET requests only; returns fixed codes, counts and
// documented column names – never gaze rows, media, names, URLs or upstream
// responses – and saves nothing. JWT verification stays enabled
// (supabase/config.toml). Setup (Hebrew): docs/phase-18a-deployment.md
//
// Dashboard deployment uses the generated single file
// supabase/dashboard/pupil-data-diagnostics.ts (npm run build:edge-functions).

import { handleDataDiagnostics } from '../_shared/dataDiagnostics.ts';

Deno.serve((request: Request) =>
  handleDataDiagnostics(request, {
    env: (name: string) => Deno.env.get(name),
    fetchFn: (url: string, init: RequestInit) => fetch(url, init),
    now: () => new Date(),
  }),
);
