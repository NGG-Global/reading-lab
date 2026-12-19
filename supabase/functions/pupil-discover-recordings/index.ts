// Supabase Edge Function: pupil-discover-recordings
//
// Reads the recordings of the authorized Pupil Cloud project ("daniel test"), in
// batches, for study administrators and researchers. Returns allowlisted metadata:
// recording identifier, participant code from the wearer name, start time with the
// local date in Asia/Jerusalem, duration, processing and availability. Reads no
// video, audio, gaze or fixation data and writes nothing. JWT verification stays
// enabled (supabase/config.toml). Setup (Hebrew): docs/pupil-edge-functions-setup.md
//
// Dashboard deployment uses the generated single file
// supabase/dashboard/pupil-discover-recordings.ts (npm run build:edge-functions).

import { handleDiscoverRecordings } from '../_shared/discovery.ts';

Deno.serve((request: Request) =>
  handleDiscoverRecordings(request, {
    env: (name: string) => Deno.env.get(name),
    fetchFn: (url: string, init: RequestInit) => fetch(url, init),
    now: () => new Date(),
  }),
);
