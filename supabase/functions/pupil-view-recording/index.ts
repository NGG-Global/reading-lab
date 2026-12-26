// Supabase Edge Function: pupil-view-recording
//
// Passes on the export of one recording of the authorized project, scene video included,
// to a researcher or administrator who watches it. GET requests only; nothing is opened,
// stored or logged here. Off unless the secret PUPIL_VIDEO_VIEW_ENABLED is exactly
// `true`. JWT verification stays enabled (supabase/config.toml).
// Setup (Hebrew): docs/phase-19b-deployment.md
//
// Dashboard deployment uses the generated single file
// supabase/dashboard/pupil-view-recording.ts (npm run build:edge-functions).

import { handleRecordingView } from '../_shared/recordingView.ts';

Deno.serve((request: Request) =>
  handleRecordingView(request, {
    env: (name: string) => Deno.env.get(name),
    fetchFn: (url: string, init: RequestInit) => fetch(url, init),
    now: () => new Date(),
  }),
);
