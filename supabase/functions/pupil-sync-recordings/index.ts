// Supabase Edge Function: pupil-sync-recordings
//
// Saves approved references to recordings of the authorized Pupil Cloud project
// ("daniel test") in the study, for study administrators and researchers. Every
// Pupil Cloud value is read again here; the browser sends only which recording goes
// to which participant and session. Real recordings are refused for a study that is
// not classified as research data. Writes through public.save_study_changes with
// the caller's own JWT. JWT verification stays enabled (supabase/config.toml).
// Setup (Hebrew): docs/pupil-edge-functions-setup.md
//
// Dashboard deployment uses the generated single file
// supabase/dashboard/pupil-sync-recordings.ts (npm run build:edge-functions).

import { handleSyncRecordings } from '../_shared/synchronization.ts';

Deno.serve((request: Request) =>
  handleSyncRecordings(request, {
    env: (name: string) => Deno.env.get(name),
    fetchFn: (url: string, init: RequestInit) => fetch(url, init),
    now: () => new Date(),
    newId: () => crypto.randomUUID(),
  }),
);
