// Supabase Edge Function: pupil-recording-assets
//
// Reports, for up to five recordings of the authorized project ("daniel test"), what
// Pupil Cloud holds: processing state, categories and sizes of the listed files, and
// the number of events. GET requests only; returns codes, counts and sizes – never
// names, URLs, media or upstream responses – and saves nothing.
// JWT verification stays enabled (supabase/config.toml).
// Setup (Hebrew): docs/phase-18d-deployment.md
//
// Dashboard deployment uses the generated single file
// supabase/dashboard/pupil-recording-assets.ts (npm run build:edge-functions).

import { handleRecordingAssets } from '../_shared/recordingAssets.ts';

Deno.serve((request: Request) =>
  handleRecordingAssets(request, {
    env: (name: string) => Deno.env.get(name),
    fetchFn: (url: string, init: RequestInit) => fetch(url, init),
    now: () => new Date(),
  }),
);
