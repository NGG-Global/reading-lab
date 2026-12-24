// Supabase Edge Function: pupil-import-research-data
//
// Passes on the "Timeseries Data" archive of one recording of the authorized project,
// without the scene video, to a researcher or administrator of the study. GET requests
// only. The archive is a bounded stream: it is not opened, stored or logged here.
// JWT verification stays enabled (supabase/config.toml).
// Setup (Hebrew): docs/phase-18d-deployment.md
//
// Dashboard deployment uses the generated single file
// supabase/dashboard/pupil-import-research-data.ts (npm run build:edge-functions).

import { handleRecordingImport } from '../_shared/recordingImport.ts';

Deno.serve((request: Request) =>
  handleRecordingImport(request, {
    env: (name: string) => Deno.env.get(name),
    fetchFn: (url: string, init: RequestInit) => fetch(url, init),
    now: () => new Date(),
  }),
);
