// Supabase Edge Function: pupil-copy-scene-video
//
// Copies the scene video of one recording of the authorized project into the private
// bucket study-recordings, for a researcher or administrator of the study. Pupil Cloud
// is only read. Off unless the secret PUPIL_VIDEO_COPY_ENABLED is exactly `true` and the
// study's switch video_storage_enabled is on. JWT verification stays enabled
// (supabase/config.toml). Setup (Hebrew): docs/phase-18f-deployment.md
//
// Dashboard deployment uses the generated single file
// supabase/dashboard/pupil-copy-scene-video.ts (npm run build:edge-functions).

import { handleSceneVideoCopy } from '../_shared/sceneVideoCopy.ts';

Deno.serve((request: Request) =>
  handleSceneVideoCopy(request, {
    env: (name: string) => Deno.env.get(name),
    fetchFn: (url: string, init: RequestInit) => fetch(url, init),
    now: () => new Date(),
    newId: () => crypto.randomUUID(),
  }),
);
